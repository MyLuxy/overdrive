// Copyright (C) 2026 Overdrive contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// A renderer-free host for the existing native I/O APIs. All JS runs on one service thread.
#include "platform.hpp"
#include "resource_io.hpp"
#include "host_api.hpp"
#include "network.hpp"
#include "archives.hpp"
#include "payload_loader.hpp"
#include "async_log.hpp"
#include "storage_stats.hpp"
#include <sys/stat.h>
#include <dirent.h>
#include <unistd.h>
#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <cerrno>
#include <ctime>
#include <atomic>
#include <mutex>
#ifdef __PROSPERO__
#include <sys/mount.h>
#include <dlfcn.h>
extern "C" int sceSystemServiceLaunchWebBrowser(const char*,void*);
extern "C" int sceSystemServicePowerTick();
extern "C" int sceSystemServiceRequestPowerOff();
extern "C" int sceKernelSendNotificationRequest(int,void*,std::size_t,int);
extern "C" int sceNetInit();
extern "C" int sceNetTerm();
extern "C" int sceNetPoolCreate(const char*,int,int);
extern "C" int sceNetPoolDestroy(int);
extern "C" int sceNetShutdown(int,int);
#else
#include <sys/statvfs.h>
#endif

namespace service {
std::string resources,data;
namespace {std::mutex logging;bool awake=false;std::time_t last_tick=0;int last_tick_result=-1;}
void log(const char* line) {
  std::lock_guard lock(logging);
  std::string safe=line;
  // Provider links may contain credentials/signatures. Keep useful state transitions, not URLs.
  for(std::size_t pos=0;(pos=safe.find("http",pos))!=std::string::npos;) {
    if(safe.compare(pos,7,"http://") && safe.compare(pos,8,"https://")){pos+=4;continue;}
    auto end=safe.find_first_of(" \t\r\n\"'",pos);if(end==std::string::npos)end=safe.size();
    safe.replace(pos,end-pos,"[link]");pos+=6;
  }
  for(const char* marker:{"Bearer ","token=","password=","grant=","claim="}){
    for(std::size_t pos=0;(pos=safe.find(marker,pos))!=std::string::npos;){
      pos+=std::strlen(marker);auto end=safe.find_first_of(" \t\r\n\"&,}",pos);if(end==std::string::npos)end=safe.size();
      safe.replace(pos,end-pos,"[redacted]");pos+=10;
    }
  }
  if(safe.size()>4096)safe.resize(4096);
  const std::string path=data+"/service.log";
  struct stat st{};bool truncate=stat(path.c_str(),&st)==0&&st.st_size>512*1024;
  if(truncate){(void)std::rename(path.c_str(),(path+".1").c_str());(void)chmod((path+".1").c_str(),0666);}
  if(FILE* file=std::fopen(path.c_str(),"a")) {
    (void)chmod(path.c_str(),0666);
    // A blank line after each entry: the lines are long and wrap, so without it they run together.
    std::fprintf(file,"%lld %s\n\n",static_cast<long long>(std::time(nullptr)),safe.c_str());std::fclose(file);
  }
}
void tick() {
#ifdef __PROSPERO__
  const auto now=std::time(nullptr);
  if(!awake||now==last_tick)return;
  last_tick=now;
  const int result=sceSystemServicePowerTick();
  // Logged on a change only: a refusal here is why a console went to rest with a download waiting.
  if(result==last_tick_result)return;
  last_tick_result=result;
  char line[96];std::snprintf(line,sizeof line,"[service-native] power_tick=0x%08x",static_cast<unsigned>(result));
  log(line);
#endif
}
}
namespace host {
const char* platform_name(){return "ps5";}
bool resolve_path(const char* path,char* out,std::size_t capacity) {
  if(!path||*path!='/')return false;
  const std::string input=path;
  if(input.find('\\')!=std::string::npos||input.find("/../")!=std::string::npos||input.ends_with("/..")||input.find("/./")!=std::string::npos)return false;
  std::string real;
  const auto under=[&](const char* prefix){const std::string p=prefix;return input==p||input.starts_with(p+"/");};
  if(under("/app0")){
    const auto relative=input.size()>6?input.substr(6):std::string();
    if(!service::prepare_resource(relative))return false;
    real=service::resources+input.substr(5);
  }
  else if(under("/download0"))real=service::data+"/data"+input.substr(10);
  else if(under("/temp0"))real=service::data+"/tmp"+input.substr(6);
  else if(under("/data")||input.starts_with("/mnt/usb")||input.starts_with("/mnt/ext"))real=input;
  else return false;
  if(real.size()>=capacity)return false;std::memcpy(out,real.c_str(),real.size()+1);return true;
}
bool read_dir(const char* path,void(*visit)(const char*,void*),void* user) {
  const std::string value=path,prefix=service::resources+"/";
  if(value==service::resources||value.starts_with(prefix)){
    const auto relative=value==service::resources?std::string():value.substr(prefix.size());
    if(!service::prepare_resource(relative,true))return false;
  }
  DIR* dir=opendir(path);if(!dir)return false;
  while(auto* entry=readdir(dir))if(std::strcmp(entry->d_name,".")&&std::strcmp(entry->d_name,".."))visit(entry->d_name,user);
  closedir(dir);return true;
}
int list_mounts(MountEntry* mounts,int max) {
  int count=0;
  const auto add=[&](const std::string& path){
    if(count>=max)return;
#ifdef __PROSPERO__
    struct statfs info{};
    if(statfs(path.c_str(),&info)||!info.f_blocks)return;
    // An empty /mnt/usbN directory still reports the parent filesystem. Only
    // kernel mount records establish that a storage device is actually mounted.
    MountEntry entry{};
    std::snprintf(entry.path,sizeof entry.path,"%.*s",static_cast<int>(sizeof info.f_mntonname),info.f_mntonname);
    std::snprintf(entry.device,sizeof entry.device,"%.*s",static_cast<int>(sizeof info.f_mntfromname),info.f_mntfromname);
    std::snprintf(entry.type,sizeof entry.type,"%.*s",static_cast<int>(sizeof info.f_fstypename),info.f_fstypename);
    if(path!=entry.path)return;
    storage::append_unique(mounts,max,count,entry);
#else
    struct stat st{},parent{};
    if(stat(path.c_str(),&st)||!S_ISDIR(st.st_mode))return;
    if(path!="/data"&&(stat("/mnt",&parent)||parent.st_dev==st.st_dev))return;
    std::snprintf(mounts[count].path,sizeof mounts[count].path,"%s",path.c_str());
    std::snprintf(mounts[count].device,sizeof mounts[count].device,"%llu",static_cast<unsigned long long>(st.st_dev));count++;
#endif
  };
  add("/data");for(int i=0;i<8;i++){add("/mnt/usb"+std::to_string(i));add("/mnt/ext"+std::to_string(i));}return count;
}
bool disk_usage(const char* path,double& total,double& free) {
#ifdef __PROSPERO__
  struct statfs st{};if(statfs(path,&st))return false;
#else
  struct statvfs st{};if(statvfs(path,&st))return false;
#endif
  return storage::disk_bytes(st.f_bsize,st.f_blocks,static_cast<std::int64_t>(st.f_bavail),total,free);
}
void trace(const char*){}
bool arrange_relaunch(char* error,std::size_t size){std::snprintf(error,size,"Restart the service through your ELF loader.");return false;}
void device_info(DeviceInfo&){}
bool foreground_user(User&){return false;}
int logged_in_users(User*,int){return 0;}
bool notify(const char* message,const char* sub) {
#ifdef __PROSPERO__
  struct Request{unsigned char prefix[45];char message[3075];} request{};
  // Same notification layout used by the app host (message at offset 45).
  std::snprintf(request.message,sizeof request.message,"%s\n%s",message,sub);
  return sceKernelSendNotificationRequest(0,&request,sizeof request,0)==0;
#else
  (void)message;(void)sub;return true;
#endif
}
bool open_url(const char* url) {
  if(std::strncmp(url,"https://",8)&&std::strncmp(url,"http://",7))return false;
#ifdef __PROSPERO__
  return sceSystemServiceLaunchWebBrowser(url,nullptr)==0;
#else
  return false;
#endif
}
void set_light_bar(std::uint8_t,std::uint8_t,std::uint8_t){}
void reset_light_bar(){}
void vibrate(float,float){}
void set_trigger_effect(unsigned,int,const std::uint8_t*,std::size_t){}
void keep_awake(bool enabled){service::awake=enabled;}
bool turn_off() {
#ifdef __PROSPERO__
  // The request goes through the console's power button, which enters rest mode on a console set to it:
  // the state manager turns it off. Looked up, and called with a 0 it may ignore, as ps5upload does.
  int result;
  if(void* found=dlsym(RTLD_DEFAULT,"sceSystemStateMgrTurnOff"))result=reinterpret_cast<int(*)(int)>(found)(0);
  else result=sceSystemServiceRequestPowerOff();
  char status[96];std::snprintf(status,sizeof status,"[service-native] stage=power.off result=0x%08x",static_cast<unsigned>(result));service::log(status);
  return result==0;
#else
  service::log("[service-native] stage=power.off desktop");return false;
#endif
}
}
namespace network {
namespace {int pool=-1;bool initialized=false;std::string ca;}
bool platform_start(std::string& error) {
  ca=service::resources+"/certs/cacert.pem";
  if(!service::readable_resource(ca.c_str())){
    char status[128];std::snprintf(status,sizeof status,"[service-native] stage=certificates.open_failed errno=%d",errno);service::log(status);
    error="Cannot read the service certificate bundle. Check service storage permissions.";return false;
  }
#ifdef __PROSPERO__
  const int initialized_result=sceNetInit();initialized=initialized_result==0;pool=sceNetPoolCreate("overdrive-service",1024*1024,0);
  char status[160];std::snprintf(status,sizeof status,"[service-native] network_init=%d pool=%d errno=%d",initialized_result,pool,errno);service::log(status);
  if(pool<0){error="Cannot initialize the service network pool.";return false;}
  service::log("[service-native] network_limits connections_per_pool=64 receive_window=2MiB queue_connections=host_policy pkg_read_ahead=8 profile=1.1.5-test");
#endif
  return true;
}
void platform_stop(){
#ifdef __PROSPERO__
  if(pool>=0)sceNetPoolDestroy(pool);if(initialized)sceNetTerm();pool=-1;initialized=false;
#endif
}
const char* ca_path(){return ca.empty()?nullptr:ca.c_str();}
void platform_log(const char* line){service::log(line);}
}
namespace archives {
bool list_directory(const char* path,void(*visit)(const char*,void*),void* user){return host::read_dir(path,visit,user);}
void trace(const char* step,const char*){service::log(step);}
std::size_t pipeline_bytes(std::uint64_t,bool){return 2*1024*1024;}
bool hold_memory(bool hold,std::uint64_t decoder,bool measured){
  static std::atomic<bool> held{false};
  if(!hold){held=false;return true;}
  // Bigger 7z dictionaries use the existing independent extraction worker.
  if(measured&&decoder>96*1024*1024)return false;
  bool expected=false;return held.compare_exchange_strong(expected,true);
}
bool downloading(){return network::downloading();}
int start_rar_worker(const std::string& request,std::string& error){const int stream=payload_loader::send("rar-extract.elf",request,30000000,"Archives.extract",error);if(stream>=0)payload_loader::receive_timeout(stream,250000);return stream;}
long read_rar_worker(int stream,char* data,std::size_t size){return payload_loader::receive(stream,data,size);}
void cancel_rar_worker(int stream){
#ifdef __PROSPERO__
  sceNetShutdown(stream,2);
#else
  (void)stream;
#endif
}
void close_rar_worker(int stream){payload_loader::close(stream);}
}
namespace async_log {
bool start(){return true;}void stop(){}
void write(const char* format,...){char text[512];va_list args;va_start(args,format);std::vsnprintf(text,sizeof text,format,args);va_end(args);service::log(text);}
}
