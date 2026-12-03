// Desktop integration host only. It exercises real native transfers and in-process
// archives; console-only payload execution remains unavailable and fails explicitly.
#include "payload_loader.hpp"
namespace payload_loader {
int send(const char*,const std::string&,int,const char*,std::string& error){error="Console payload execution requires PS5 hardware.";return -1;}
int receive(int,char*,std::size_t){return -1;}
bool write(int,const char*,std::size_t){return false;}
void receive_timeout(int,int){}
void close(int){}
}
