// SPDX-License-Identifier: GPL-3.0-or-later
#include "torrent_engine.hpp"
#include <chrono>
#include <iostream>
#include <string>
#include <string_view>
#include <thread>

int main(int argc, char** argv) {
  using torrent_engine::Action;
  using namespace std::chrono_literals;
  if (argc != 2) return 2;
  const std::string root = argv[1];
  for (std::string line; std::getline(std::cin, line);) {
    const auto word = std::string_view(line).substr(0, line.find(' '));
    if (word == "quit") break;
    if (word == "snapshot") {
      std::cout << torrent_engine::snapshot().json << std::endl;
      continue;
    }
    if (word == "files") {
      std::cout << torrent_engine::snapshot().preview << std::endl;
      continue;
    }
    Action action;
    if (word == "open") action = Action::Open;
    else if (word == "add") action = Action::Add;
    else if (word == "pause") action = Action::Pause;
    else if (word == "resume") action = Action::Resume;
    else if (word == "preview") action = Action::Preview;
    else if (word == "cancel") action = Action::CancelPreview;
    else if (word == "download") action = Action::DownloadPreview;
    else return 2;
    auto value = word.size() < line.size() ? line.substr(word.size() + 1) : std::string();
    std::string error;
    if (torrent_engine::submit(action, std::move(value), root, {}, error)) {
      const auto deadline = std::chrono::steady_clock::now() + 8s;
      while (std::chrono::steady_clock::now() < deadline && torrent_engine::snapshot().busy)
        std::this_thread::sleep_for(10ms);
      const auto state = torrent_engine::snapshot();
      error = state.busy ? "Timed out waiting for the native command" : state.error;
    }
    std::cout << (error.empty() ? "ok" : "error: " + error) << std::endl;
  }
  torrent_engine::stop();
}
