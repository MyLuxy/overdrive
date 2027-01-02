// Copyright (C) 2026 Overdrive contributors
// SPDX-License-Identifier: GPL-3.0-or-later
#include "platform.hpp"
#include "resource_io.hpp"
#include "host_api.hpp"
#include "network.hpp"
#include "archives.hpp"
#include "packages.hpp"
#include "browser_capture.hpp"
#include "removals.hpp"
#include "lan.hpp"
#include "worker_thread.hpp"
#include "service.generated.hpp"
#include "title_folder.hpp"
#include <sys/file.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <chrono>
#include <csignal>
#include <cstdio>
#include <cstring>
#include <map>
#include <vector>
#include <algorithm>
#include <poll.h>
#include <cerrno>
#include <cstdlib>
#include <mutex>
#include <string_view>
#ifdef __PROSPERO__
#include <sys/types.h>
#include <sys/sysctl.h>
#include <sys/syscall.h>
#include <sys/user.h>
// libkernel's answer for one process, as the payload managers read it.
struct AppInfo {std::uint32_t app_id;std::uint64_t unknown;char title_id[14];char rest[0x3c];};
extern "C" int sceKernelGetAppInfo(pid_t pid,AppInfo* info);
#endif

namespace service {
bool prepare_resource(const std::string& name,bool list_directory) {
  static std::mutex guard;
  std::lock_guard lock(guard);
  for(const auto& asset:kServiceAssets){
    const std::string_view key=asset.name;
    if(!list_directory&&!name.empty()&&key.starts_with(name+"/"))return resource_directory(resources+"/"+name);
    if(key==name||(list_directory&&(name.empty()||key.starts_with(name+"/"))))
      if(!materialize_resource(resources,asset.name,kServiceData+asset.offset,asset.size))return false;
  }
  return true;
}
}

namespace {
volatile std::sig_atomic_t stopping=0;
struct Timer {JSValue callback;std::vector<JSValue> args;std::int64_t due,interval;};
std::map<int,Timer> timers;
int next_timer=1;
bool standalone=true;
bool startup_channel=true;
std::int64_t startup_started=0;
std::int64_t clock_ms(){return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();}
void stage(const char* name,int result=0) {
  char line[256];
  std::snprintf(line,sizeof line,"[service-native] stage=%s elapsed_ms=%lld result=%d errno=%d",name,static_cast<long long>(clock_ms()-startup_started),result,errno);
  service::log(line);
  if(startup_channel){const std::string text=std::string("log ")+line+"\n";(void)write(STDOUT_FILENO,text.data(),text.size());}
}
void startup_failure(const char* reason) {
  stage("startup.failed");
  if(startup_channel){const std::string text=std::string("fail ")+reason+"\n";(void)write(STDOUT_FILENO,text.data(),text.size());startup_channel=false;}
}
void report_exception(JSContext* ctx) {
  JSValue exception=JS_GetException(ctx);
  const char* message=JS_ToCString(ctx,exception);
  if(message){service::log(message);JS_FreeCString(ctx,message);}
  JSValue stack=JS_GetPropertyStr(ctx,exception,"stack");
  if(JS_IsString(stack)){const char* trace=JS_ToCString(ctx,stack);if(trace){service::log(trace);JS_FreeCString(ctx,trace);}}
  JS_FreeValue(ctx,stack);JS_FreeValue(ctx,exception);
}
JSValue timer(JSContext* ctx,JSValueConst,int argc,JSValueConst* argv,int repeating) {
  if(argc<1||!JS_IsFunction(ctx,argv[0]))return JS_ThrowTypeError(ctx,"Timer needs a callback.");
  if(timers.size()>=256)return JS_ThrowRangeError(ctx,"Too many service timers.");
  double delay=0;if(argc>1&&JS_ToFloat64(ctx,&delay,argv[1]))return JS_EXCEPTION;
  const auto duration=static_cast<std::int64_t>(std::clamp(delay,1.0,2147483647.0));
  Timer item{JS_DupValue(ctx,argv[0]),{},clock_ms()+duration,repeating?duration:0};
  for(int i=2;i<argc;i++)item.args.push_back(JS_DupValue(ctx,argv[i]));
  const int id=next_timer++;timers.emplace(id,std::move(item));return JS_NewInt32(ctx,id);
}
void free_timer(JSContext* ctx,Timer& t){JS_FreeValue(ctx,t.callback);for(auto arg:t.args)JS_FreeValue(ctx,arg);}
JSValue clear_timer(JSContext* ctx,JSValueConst,int argc,JSValueConst* argv) {
  int id=0;if(argc&&JS_ToInt32(ctx,&id,argv[0]))return JS_EXCEPTION;
  auto found=timers.find(id);if(found!=timers.end()){free_timer(ctx,found->second);timers.erase(found);}return JS_UNDEFINED;
}
JSValue print(JSContext* ctx,JSValueConst,int argc,JSValueConst* argv) {
  std::string line;
  for(int i=0;i<argc;i++){const char* text=JS_ToCString(ctx,argv[i]);if(text){if(i)line+=' ';line.append(text,std::min<std::size_t>(std::strlen(text),512));JS_FreeCString(ctx,text);}}
  service::log(line.c_str());return JS_UNDEFINED;
}
// The loader names every payload "payload.elf". The kernel keeps 19 characters, too few for the file name
// with its extension.
void name_process() {
#ifdef __PROSPERO__
  (void)syscall(SYS_thr_set_name,-1,"overdrive-service");
#endif
}
// Whether the Overdrive title runs: 1 or 0, -1 when the console did not tell.
int app_open() {
#ifdef __PROSPERO__
  int mib[4]={CTL_KERN,KERN_PROC,KERN_PROC_PROC,0};
  std::size_t size=0;
  if(sysctl(mib,4,nullptr,&size,nullptr,0)||!size||size>16*1024*1024)return -1;
  // Processes may start between the two calls.
  std::vector<unsigned char> list(size+16*1024);size=list.size();
  if(sysctl(mib,4,list.data(),&size,nullptr,0)||size>list.size())return -1;
  constexpr std::size_t needed=offsetof(kinfo_proc,ki_pid)+sizeof(pid_t);
  int answered=0;
  for(std::size_t at=0;at<size;) {
    int length=0;if(size-at<sizeof length)return -1;
    std::memcpy(&length,list.data()+at,sizeof length);
    if(length<static_cast<int>(needed)||static_cast<std::size_t>(length)>size-at)return -1;
    pid_t pid=0;std::memcpy(&pid,list.data()+at+offsetof(kinfo_proc,ki_pid),sizeof pid);at+=static_cast<std::size_t>(length);
    // A process of no title answers with an error or an empty ID.
    AppInfo info{};if(pid<=0||sceKernelGetAppInfo(pid,&info))continue;
    info.title_id[sizeof info.title_id-1]=0;
    if(info.title_id[0])answered++;
    if(!std::strcmp(info.title_id,"PPSA99058"))return 1;
  }
  // The system's own titles always answer: none at all means the call does not work here.
  return answered?0:-1;
#else
  return -1;
#endif
}
JSValue app_open(JSContext* ctx,JSValueConst,int,JSValueConst*) {
  const int open=app_open();return open<0?JS_NULL:JS_NewBool(ctx,open);
}
// Shared with the app, which may run as another user. Only a folder made here is changed.
bool open_directory(const std::string& path) {
  if(mkdir(path.c_str(),0777))return errno==EEXIST;
  (void)chmod(path.c_str(),0777);return true;
}
bool directory(const std::string& path) {
  for(std::size_t at=1;(at=path.find('/',at))!=std::string::npos;at++)if(!open_directory(path.substr(0,at)))return false;
  return open_directory(path);
}
bool extract() {
  service::resources=service::data+"/runtime-"+kServiceIdentity;
  if(service::resource_marker_matches((service::resources+"/.bootstrap-complete").c_str(),kServiceIdentity)&&
     service::readable_resource((service::resources+"/certs/cacert.pem").c_str())){stage("resources.cached");return true;}
  // Thousands of metadata files and payloads stay embedded until first use.
  if(!service::prepare_resource("certs/cacert.pem")||!service::prepare_resource("i18n/locales/en.json")){
    stage("resources.write_failed");return false;
  }
  // Preserve virtual directory existence without writing every child at startup.
  for(const char* name:{"data/releases","data/pages","notices"})
    if(!directory(service::resources+"/"+name))return false;
  stage("resources.bootstrap_ready",2);
  FILE* done=std::fopen((service::resources+"/.bootstrap-complete").c_str(),"w");if(!done)return false;
  std::fputs(kServiceIdentity,done);return std::fclose(done)==0;
}
void* run(void*) {
  stage("resources.started");
  if(!extract()){startup_failure("Cannot prepare service resources. Check free space and permissions.");return nullptr;}
  stage("resources.ready");
  directory(service::data+"/data");directory(service::data+"/tmp");
  if(!network::start()){
    const auto reason=network::startup_error();
    startup_failure(reason.empty()?"Cannot initialize service networking.":reason.c_str());return nullptr;
  }
  stage("network.ready");
  JSRuntime* runtime=JS_NewRuntime();
  if(!runtime){startup_failure("Cannot allocate the service JavaScript runtime.");network::stop();return nullptr;}
  JS_SetMemoryLimit(runtime,96*1024*1024);JS_SetMaxStackSize(runtime,4*1024*1024);
  JSContext* ctx=JS_NewContext(runtime);
  if(!ctx){startup_failure("Cannot allocate the service JavaScript context.");JS_FreeRuntime(runtime);network::stop();return nullptr;}
  ps5_react_install_host_api(ctx);
  JSValue global=JS_GetGlobalObject(ctx),console=JS_NewObject(ctx);
  JS_SetPropertyStr(ctx,global,"__overdriveServiceIdentity",JS_NewString(ctx,kServiceIdentity));
  JS_SetPropertyStr(ctx,global,"__overdriveStandalone",JS_NewBool(ctx,standalone));
  JS_SetPropertyStr(ctx,global,"__overdriveAppOpen",JS_NewCFunction(ctx,app_open,"__overdriveAppOpen",0));
  for(const char* name:{"log","warn","error"})JS_SetPropertyStr(ctx,console,name,JS_NewCFunction(ctx,print,name,1));
  JS_SetPropertyStr(ctx,global,"console",console);
  JS_SetPropertyStr(ctx,global,"setTimeout",JS_NewCFunctionMagic(ctx,timer,"setTimeout",2,JS_CFUNC_generic_magic,0));
  JS_SetPropertyStr(ctx,global,"setInterval",JS_NewCFunctionMagic(ctx,timer,"setInterval",2,JS_CFUNC_generic_magic,1));
  for(const char* name:{"clearTimeout","clearInterval"})JS_SetPropertyStr(ctx,global,name,JS_NewCFunction(ctx,clear_timer,name,1));
  JS_FreeValue(ctx,global);
  stage("javascript.started");
  JSValue loaded=JS_Eval(ctx,kServiceBundle,sizeof kServiceBundle-1,"overdrive-service.js",JS_EVAL_TYPE_GLOBAL);
  bool ok=!JS_IsException(loaded);JS_FreeValue(ctx,loaded);
  if(ok){stage("javascript.ready");const char ready[]="ready 0\n";const auto sent=write(STDOUT_FILENO,ready,sizeof ready-1);startup_channel=false;stage(sent==sizeof ready-1?"handshake.ready":"handshake.write_failed");}
  else {startup_failure("Service JavaScript initialization failed.");report_exception(ctx);}
  std::int64_t last_gc=clock_ms();
  while(ok&&!stopping&&!ps5_react_exit_requested()) {
    const auto now=clock_ms();std::vector<int> due;
    for(const auto& [id,t]:timers)if(t.due<=now)due.push_back(id);
    for(int id:due) {
      auto found=timers.find(id);if(found==timers.end())continue;
      // Remove before calling: callbacks can cancel themselves or replace other timers.
      Timer t=std::move(found->second);timers.erase(found);
      if(t.interval){Timer next{JS_DupValue(ctx,t.callback),{},now+t.interval,t.interval};for(auto arg:t.args)next.args.push_back(JS_DupValue(ctx,arg));timers.emplace(id,std::move(next));}
      JSValue result=JS_Call(ctx,t.callback,JS_UNDEFINED,static_cast<int>(t.args.size()),t.args.data());
      if(JS_IsException(result)){service::log("Service timer failed; shutting down safely.");report_exception(ctx);ok=false;}
      JS_FreeValue(ctx,result);free_timer(ctx,t);if(!ok)break;
    }
    JSContext* pending=nullptr;for(int i=0;i<128&&JS_IsJobPending(runtime);i++)if(JS_ExecutePendingJob(runtime,&pending)<0){service::log("Service promise failed.");if(pending)report_exception(pending);ok=false;break;}
    service::tick();if(now-last_gc>10000){JS_RunGC(runtime);last_gc=now;}
    usleep(10000);
  }
  // Stop native workers before freeing callbacks and the one JS runtime they report into.
  stage(ok?"shutdown.requested":"shutdown.failed");
  browser_capture::stop();archives::stop();packages::stop();removals::stop();lan::stop();network::stop();
  for(auto& [id,t]:timers)free_timer(ctx,t);timers.clear();
  if(!ok){JSValue exception=JS_GetException(ctx);JS_FreeValue(ctx,exception);}
  JS_FreeContext(ctx);JS_FreeRuntime(runtime);return nullptr;
}
}
int main() {
  startup_started=clock_ms();std::signal(SIGPIPE,SIG_IGN);name_process();
  char header[5]{};std::size_t received=0;
  const auto deadline=clock_ms()+1000;
  while(received<sizeof header&&clock_ms()<deadline){
    pollfd input{STDIN_FILENO,POLLIN,0};if(poll(&input,1,100)<=0)continue;
    const auto size=read(STDIN_FILENO,header+received,sizeof header-received);
    if(size<=0)break;received+=static_cast<std::size_t>(size);
  }
  if(received==sizeof header&&!std::memcmp(header,"ODS1\n",5))standalone=false;
  service::data="/data/ps5-react/PPSA99058/service";
#ifndef __PROSPERO__
  if(const char* root=std::getenv("OVERDRIVE_SERVICE_DATA"))service::data=root;
#endif
#ifdef __PROSPERO__
  title_folder::open_permissions("/data/ps5-react/PPSA99058");
  title_folder::share_drives();
#endif
  if(!directory(service::data)){startup_failure("Cannot create service storage. Check free space and permissions.");return 1;}
  char identity[128];std::snprintf(identity,sizeof identity,"[service-native] identity=%.12s pid=%d standalone=%d",kServiceIdentity,static_cast<int>(getpid()),standalone?1:0);service::log(identity);
  stage("storage.ready");
  // Lifetime ownership is an OS lock, not a stale heartbeat or PID file. The kernel
  // releases it on crash/exit, including a loader disconnect. A second ELF does no I/O.
  const int lock=open((service::data+"/owner.lock").c_str(),O_CREAT|O_RDWR,0666);
  if(lock<0){
    const int reason=errno;struct stat folder{};(void)stat(service::data.c_str(),&folder);
    char text[256];std::snprintf(text,sizeof text,"Cannot open the service ownership lock (errno %d, uid %d, folder uid %d mode %o) in %s.",reason,static_cast<int>(getuid()),static_cast<int>(folder.st_uid),static_cast<unsigned>(folder.st_mode&0777),service::data.c_str());
    startup_failure(text);return 1;
  }
  (void)chmod((service::data+"/owner.lock").c_str(),0666);
  if(flock(lock,LOCK_EX|LOCK_NB)){
    const bool already_running=errno==EWOULDBLOCK||errno==EAGAIN;
    if(already_running){stage("owner.already_running");const char line[]="ready 0\n";(void)write(STDOUT_FILENO,line,sizeof line-1);}
    else startup_failure("Cannot acquire the service ownership lock.");
    close(lock);return already_running?0:1;
  }
  stage("owner.acquired");
  std::signal(SIGTERM,[](int){stopping=1;});std::signal(SIGINT,[](int){stopping=1;});std::signal(SIGPIPE,SIG_IGN);
  WorkerThread worker;
  if(!worker.start([]{run(nullptr);},8*1024*1024)){startup_failure("Cannot start the service worker thread.");close(lock);return 1;}
  worker.join();close(lock);return 0;
}
