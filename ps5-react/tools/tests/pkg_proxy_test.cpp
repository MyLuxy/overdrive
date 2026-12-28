// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
#include "pkg_http.hpp"
#include "pkg_proxy.hpp"
#include "network.hpp"
#include <curl/curl.h>
#include <cassert>
#include <iostream>

namespace network {
bool configure_transport(void* handle, const std::string& url, bool redirects) {
  auto* curl = static_cast<CURL*>(handle);
  return curl_easy_setopt(curl, CURLOPT_URL, url.c_str()) == CURLE_OK &&
    curl_easy_setopt(curl, CURLOPT_FOLLOWLOCATION, redirects ? 1L : 0L) == CURLE_OK &&
    curl_easy_setopt(curl, CURLOPT_TIMEOUT, 30L) == CURLE_OK &&
    curl_easy_setopt(curl, CURLOPT_NOSIGNAL, 1L) == CURLE_OK;
}
#ifdef TEST_LOG
void platform_log(const char* line) { std::cerr << line << std::endl; }
#else
void platform_log(const char*) {}
#endif
}

int main(int argc, char** argv) {
  pkg_http::Response response;
  response.header("HTTP/1.1 206 Partial Content\r\n");
  response.header("Content-Range: bytes 10-19/100\r\n");
  response.header("Content-Length: 10\r\n");
  assert(response.matches(10, 19, 100));
  assert(!response.matches(0, 9, 100));
  assert(!response.matches(10, 19, 101));
  response.header("Content-Encoding: gzip\r\n");
  assert(!response.matches(10, 19, 100));
  response.header("HTTP/1.1 200 OK\r\n");
  response.header("Content-Length: 100\r\n");
  assert(response.matches(0, 99, 100));
  assert(!response.matches(1, 99, 100));
  response.header("Content-Length: 100\r\n");
  assert(!response.matches(0, 99, 100));
  pkg_http::Coverage coverage;
  coverage.add(10, 20); coverage.add(10, 20); coverage.add(15, 25);
  assert(coverage.bytes == 15);
  coverage.add(0, 10); coverage.add(25, 100);
  assert(coverage.bytes == 100 && coverage.spans.size() == 1);
  std::vector<std::string> headers;
  assert(pkg_http::headers("Cookie: session=1\nReferer: https://example.com/\n", headers));
  assert(headers.size() == 2);
  assert(!pkg_http::headers("Cookie: a\rHost: evil\n", headers));
  assert(!pkg_http::headers("Range: bytes=0-9\n", headers));
  assert(!pkg_http::headers("Host: evil\n", headers));

  curl_global_init(CURL_GLOBAL_DEFAULT);
  std::uint16_t port = 0;
  std::string error;
  assert(pkg_proxy::start(0, "test-secret-with-more-than-sixteen-bytes", port, error));
  std::cout << port << std::endl;
  if (argc == 4) {
    const std::string file = argv[1], folder = argv[2];
    const std::uint64_t size = std::stoull(argv[3]);
    pkg_proxy::Request request;
    request.total = size;
    request.file = "game.pkg";
    pkg_proxy::Served served;
    request.path = file;
    request.total = size + 1;
    assert(!pkg_proxy::serve(request, served, error) && !error.empty());
    request.total = size;
    for (const std::string& refused : {std::string("game.pkg"), folder + "/../" + file.substr(file.rfind('/') + 1),
                                       folder + "//" + file.substr(file.rfind('/') + 1), folder, folder + "/missing.pkg"}) {
      request.path = refused;
      error.clear();
      assert(!pkg_proxy::serve(request, served, error) && !error.empty());
    }
    request.path = file;
    assert(pkg_proxy::serve(request, served, error));
    std::cout << served.local_url << std::endl;
  }
  std::string stop;
  std::getline(std::cin, stop);
  pkg_proxy::stop();
  curl_global_cleanup();
  return 0;
}
