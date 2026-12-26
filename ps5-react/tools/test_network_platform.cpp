// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
// The console's network start on the Mac: which certificate store curl gets, with and without console
// filesystem elevation. tools/test_network_platform.py builds it with stand-in headers and runs each
// case in its own process (the store is the file's state). Paths live under TEST_ROOT.
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <sys/stat.h>
#include <unistd.h>

std::string logged;
bool elevated = false;
int pool_result = 7;

#include "../native/ps5/network_platform.cpp"

extern "C" {
int sceNetInit(void) { return 0; }
int sceNetTerm(void) { return 0; }
int sceNetPoolCreate(const char*, int, int) { return pool_result; }
int sceNetPoolDestroy(int) { return 0; }
void hui_heap_stats(std::size_t*, std::size_t*, std::size_t*, std::size_t*) {}
void hui_heap_capacity(std::size_t*, std::size_t*, std::size_t*) {}
}
namespace images { Memory memory() { return {}; } }

bool console_filesystem_accessible() { return elevated; }
// The sandbox's /app0 and /cache0, under the test's folder.
bool resolve_filesystem_path(const char* path, char* out, std::size_t size) {
  const int n = std::snprintf(out, size, "%s%s", TEST_ROOT, path);
  return n > 0 && static_cast<std::size_t>(n) < size;
}

namespace {
const std::string root = TEST_ROOT;
const std::string bundle = root + "/app0/certs/cacert.pem", system_store = PS5_REACT_SYSTEM_CA_STORE,
                  merged = root + "/cache0/ca-bundle.pem";
const char* const kBundle = "-----BEGIN CERTIFICATE-----\nbundle\n-----END CERTIFICATE-----\n";
const char* const kSystem = "-----BEGIN CERTIFICATE-----\nsystem\n-----END CERTIFICATE-----";

void put(const std::string& path, const char* text) {
  FILE* file = std::fopen(path.c_str(), "wb");
  if (!file || std::fputs(text, file) < 0 || std::fclose(file) != 0) { std::perror(path.c_str()); std::exit(2); }
}
std::string get(const std::string& path) {
  std::string out;
  return network::read_file(path.c_str(), out) ? out : "<unreadable>";
}
int failures = 0;
void expect(bool ok, const char* what, const std::string& detail = "") {
  if (ok) return;
  ++failures;
  std::fprintf(stderr, "FAIL %s %s\nlog:\n%s", what, detail.c_str(), logged.c_str());
}
}

int main(int argc, char** argv) {
  if (argc != 2) return 2;
  const std::string scenario = argv[1];
  mkdir((root + "/app0").c_str(), 0755); mkdir((root + "/app0/certs").c_str(), 0755); mkdir((root + "/cache0").c_str(), 0755);
  unlink(bundle.c_str()); unlink(system_store.c_str()); unlink(merged.c_str());
  std::string error;
  if (scenario == "elevated-merges") {
    elevated = true; put(bundle, kBundle); put(system_store, kSystem);
    expect(network::platform_start(error), "start", error);
    expect(network::ca_path() == merged, "merged store", network::ca_path());
    expect(get(merged) == std::string(kSystem) + "\n" + kBundle, "merged text", get(merged));
  } else if (scenario == "elevated-without-system-store") {
    elevated = true; put(bundle, kBundle);
    expect(network::platform_start(error), "start", error);
    expect(network::ca_path() == bundle, "bundle store", network::ca_path());
    expect(logged.find("bundle alone (the system store is unreadable)") != std::string::npos, "log line");
  } else if (scenario == "sandboxed-bundle") {
    put(bundle, kBundle); put(system_store, kSystem);   // the sandbox can't read it on a console; unused here
    expect(network::platform_start(error), "start", error);
    expect(network::ca_path() == bundle, "bundle store", network::ca_path());
    expect(logged.find("bundle alone (no console filesystem elevation)") != std::string::npos, "log line");
    expect(access(merged.c_str(), F_OK) != 0, "no merged file written without elevation");
  } else if (scenario == "sandboxed-without-bundle") {
    expect(!network::platform_start(error), "refused");
    expect(error == "native networking requires successful console filesystem elevation", "old error", error);
  } else if (scenario == "sandboxed-bundle-not-pem") {
    put(bundle, "not a certificate\n");
    expect(!network::platform_start(error), "refused");
    expect(error == "native networking requires successful console filesystem elevation", "old error", error);
  } else if (scenario == "elevated-without-any-store") {
    elevated = true;
    expect(!network::platform_start(error), "refused");
    expect(error == "native networking cannot read the system certificate store", "old error", error);
  } else if (scenario == "sandboxed-pool-fails") {
    put(bundle, kBundle); pool_result = -1;
    expect(!network::platform_start(error), "refused");
    expect(error == "native networking could not create its libSceNet pool", "pool error", error);
  } else {
    std::fprintf(stderr, "unknown scenario %s\n", scenario.c_str());
    return 2;
  }
  network::platform_stop();
  return failures ? 1 : 0;
}
