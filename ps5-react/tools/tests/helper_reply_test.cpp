#include "helper_reply.hpp"
#include <cassert>
#include <string>
#include <vector>

int main() {
  std::vector<std::string> diagnostics;
  auto read=[&](const std::string& stream) {
    std::size_t offset=0;
    return packages::read_helper_reply([&](char* byte) {
      if(offset==stream.size())return 0;
      *byte=stream[offset++];return 1;
    },[&](const std::string& line){diagnostics.push_back(line);});
  };
  auto reply=read("[SceLncUtil] /system/common/lib/libSceSystemService.sprx\nlog extracting resources\nready 0\n");
  assert(reply.ready && reply.port==0 && diagnostics.size()==2);
  assert(diagnostics[0].starts_with("[SceLncUtil]"));
  assert(diagnostics[1]=="extracting resources");
  reply=read("[SceLncUtil] loaded\r\nready 42000\r\n");
  assert(reply.ready && reply.port==42000);
  reply=read("[SceLncUtil] loaded\nfail Cannot initialize service networking.\n");
  assert(!reply.ready && reply.error=="Cannot initialize service networking.");
  reply=read("[SceLncUtil] loaded\n");assert(!reply.ready && !reply.error.empty());
  reply=read("ready 0");assert(!reply.ready);
  reply=read("ready 70000\nready -1\nready 0oops\nready 0\n");assert(reply.ready && reply.port==0);
  reply=read("ready "+std::string(600,'0')+"\nready 0\n");assert(reply.ready);
  std::string flood;for(int i=0;i<257;++i)flood+="[SceLncUtil] diagnostic\n";
  reply=read(flood);assert(!reply.ready && reply.error.find("too many")!=std::string::npos);
}
