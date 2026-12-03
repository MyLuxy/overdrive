#include "resource_io.hpp"
#include <cassert>
#include <filesystem>
#include <fstream>
#include <string>
#include <sys/stat.h>
#include <unistd.h>

int main() {
  char pattern[]="/tmp/overdrive-resource-probe-XXXXXX";
  const char* created=mkdtemp(pattern);assert(created);
  const std::filesystem::path directory=created;
  const std::string ca=(directory/"ca.pem").string(),marker=(directory/".complete").string();
  const std::string identity(64,'a');
  {std::ofstream file(ca);file<<"certificate fixture";}
  {std::ofstream file(marker);file<<identity;}
  assert(chmod(created,0700)==0);assert(chmod(ca.c_str(),0600)==0);assert(chmod(marker.c_str(),0600)==0);
  assert(service::readable_resource(ca.c_str()));
  assert(service::resource_marker_matches(marker.c_str(),identity.c_str()));
  const unsigned char metadata[]="{\"title\":\"fixture\"}";
  const auto runtime=(directory/"runtime").string();
  assert(service::materialize_resource(runtime,"data/releases/game.json",metadata,sizeof(metadata)-1));
  const auto game=runtime+"/data/releases/game.json";
  assert(service::readable_resource(game.c_str()));
  struct stat before{},after{};assert(stat(game.c_str(),&before)==0);
  assert((before.st_mode&0777)==0600);
  assert(service::materialize_resource(runtime,"data/releases/game.json",metadata,sizeof(metadata)-1));
  assert(stat(game.c_str(),&after)==0&&before.st_ino==after.st_ino);
  {std::ofstream partial(game,std::ios::trunc);partial<<"broken";}
  assert(service::materialize_resource(runtime,"data/releases/game.json",metadata,sizeof(metadata)-1));
  {std::ifstream actual(game);std::string value((std::istreambuf_iterator<char>(actual)),{});assert(value==reinterpret_cast<const char*>(metadata));}
  assert(!std::filesystem::exists(runtime+"/data/pages/unused.json"));
  assert(!service::resource_marker_matches(marker.c_str(),"wrong-identity"));
  if(getuid()==0&&geteuid()==0) {
    // Controlled disposable fixture: reproduce real/effective credential mismatch.
    assert(setreuid(1000,0)==0);
    assert(access(ca.c_str(),R_OK)!=0&&errno==EACCES);
    assert(service::readable_resource(ca.c_str()));
    assert(service::resource_marker_matches(marker.c_str(),identity.c_str()));
    assert(setreuid(0,0)==0);
  }
  {std::ofstream empty(ca,std::ios::trunc);}
  assert(!service::readable_resource(ca.c_str()));
  assert(!service::readable_resource((directory/"missing.pem").c_str()));
  std::filesystem::remove_all(directory);
}
