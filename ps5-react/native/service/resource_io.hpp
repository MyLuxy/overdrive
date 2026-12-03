// Copyright (C) 2026 Overdrive contributors
// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include <cerrno>
#include <cstdio>
#include <cstring>
#include <string>
#include <sys/stat.h>

namespace service {
inline bool resource_directory(const std::string& path) {
  for(std::size_t at=1;(at=path.find('/',at))!=std::string::npos;at++)
    if(mkdir(path.substr(0,at).c_str(),0700)&&errno!=EEXIST)return false;
  return mkdir(path.c_str(),0700)==0||errno==EEXIST;
}
// Called only for build-generated asset names inside the private runtime directory.
inline bool materialize_resource(const std::string& root,const char* name,const unsigned char* data,std::size_t size) {
  const std::string path=root+"/"+name;
  struct stat st{};
  if(stat(path.c_str(),&st)==0&&S_ISREG(st.st_mode)&&static_cast<std::size_t>(st.st_size)==size)return true;
  if(!resource_directory(path.substr(0,path.find_last_of('/'))))return false;
  const std::string temporary=path+".tmp";
  FILE* file=std::fopen(temporary.c_str(),"wb");if(!file)return false;
  const bool written=std::fwrite(data,1,size,file)==size;
  const bool closed=std::fclose(file)==0;
  if(!written||!closed||chmod(temporary.c_str(),0600)||std::rename(temporary.c_str(),path.c_str())){
    std::remove(temporary.c_str());return false;
  }
  return true;
}
// Test the operation the service will actually perform. access(R_OK) checks real
// IDs and can deny a private file that fopen can read with the process's effective
// credentials. No permissions or credentials are changed here.
inline bool readable_resource(const char* path) {
  FILE* file=std::fopen(path,"rb");if(!file)return false;
  const int first=std::fgetc(file);
  const int read_error=first==EOF?(std::ferror(file)?errno:EINVAL):0;
  const bool closed=std::fclose(file)==0;
  if(first==EOF||!closed){if(read_error)errno=read_error;return false;}
  return true;
}
inline bool resource_marker_matches(const char* path,const char* identity) {
  const auto length=std::strlen(identity);
  if(length>=128)return false;
  FILE* file=std::fopen(path,"rb");if(!file)return false;
  char text[128];const auto count=std::fread(text,1,length+1,file);
  const bool valid=!std::ferror(file)&&count==length&&!std::memcmp(text,identity,length);
  const bool closed=std::fclose(file)==0;
  return valid&&closed;
}
}
