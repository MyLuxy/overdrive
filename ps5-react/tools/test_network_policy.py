#!/usr/bin/env python3
"""Check the exact host policy used by the native range scheduler without network access."""
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SOURCE = r'''
#include "network.cpp"
#include <cassert>
int main() {
  static_assert(network::max_connections == 64);
  static_assert(network::receive_window == 2 * 1024 * 1024);
  for (const char* host : {"tb-cdn.io", "node.tb-cdn.io", "node.tb-cdn.st", "nexus.latm.tb-cdn.cx", "nexus.erth.tb-cdn.earth", "cdn.torbox.app"}) {
    const std::string url = std::string("https://") + host + "/file";
    assert(network::connection_limit(url, 64) == 8);
    assert(network::connection_limit(url, 2) == 2);
    assert(network::debrid_cdn(url));
  }
  assert(network::connection_limit("https://node.real-debrid.com/file", 64) == 8);
  assert(network::initial_connections(64, true) == 8);
  assert(network::initial_connections(2, true) == 2);
  assert(network::initial_connections(16, false) == 16);
  assert(network::connection_limit("https://node.premiumize.me/file", 64) == 8);
  assert(network::connection_limit("https://edge.fetchio.cc/file", 64) == 16);
  for (const char* host : {"tb-cdn.io.evil.example", "nottb-cdn.io", "github.com"})
    assert(network::connection_limit(std::string("https://") + host + "/file", 64) == 64);
  // A program of this console that is not running is answered at once; any other host, and any file
  // being saved, keeps its tries.
  auto job = std::make_shared<network::Job>(network::Request{}, 1);
  network::Transfer transfer;
  transfer.job = job;
  transfer.result = CURLE_COULDNT_CONNECT;
  job->request.url = "http://127.0.0.1:51393/control/secret/ping";
  assert(network::attempt_limit(transfer) == 0);
  transfer.result = CURLE_RECV_ERROR;
  assert(network::attempt_limit(transfer) == 8);
  transfer.result = CURLE_COULDNT_CONNECT;
  job->request.destination = "/data/file";
  assert(network::attempt_limit(transfer) == 8);
  job->request.destination.clear();
  for (const char* url : {"https://github.com/file", "http://127.0.0.1.evil.example/file"}) {
    job->request.url = url;
    assert(network::attempt_limit(transfer) == 8);
  }
}
'''

with tempfile.TemporaryDirectory(prefix="ps5-react-network-policy-") as tmp:
    source, binary = Path(tmp) / "policy.cpp", Path(tmp) / "policy"
    source.write_text(SOURCE)
    for mode in [[], ["-DPS5_REACT_HEADLESS=1"]]:
        subprocess.run(["clang++", "-std=c++20", "-O2", "-Wall", "-Wextra", "-Werror", "-pthread", *mode,
                        "-I", str(ROOT / "native/shared"), str(source),
                        str(ROOT / "tools/tests/network_test_platform.cpp"),
                        "-lcurl", *([] if sys.platform == "darwin" else ["-lcrypto"]), "-o", str(binary)], check=True)
        subprocess.run([str(binary)], check=True)
print("Native policy: restored foreground/background budgets, host caps and domain boundaries passed.")
