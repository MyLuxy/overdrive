#pragma once
#include <string>
namespace service {
extern std::string resources, data;
void log(const char* line);
void tick();
bool prepare_resource(const std::string& name,bool directory=false);
}
