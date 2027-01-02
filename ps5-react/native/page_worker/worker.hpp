// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once
#include <functional>
#include <memory>
#include <string>

// One worker of a web page: a thread of its own with a JavaScript engine and WebAssembly.
class PageWorker {
public:
  // What a worker sends, from its thread: a line of JSON for the page, or (`log`) one for the log.
  using Output = std::function<void(bool log, const std::string& text)>;
  // `environment`: JSON with the worker's id, name, location, origin and navigator, as worker.js reads it.
  PageWorker(std::string id, std::string source, std::string environment, Output output);
  // Stops whatever runs in it, and waits for its thread.
  ~PageWorker();
  PageWorker(const PageWorker&) = delete;
  PageWorker& operator=(const PageWorker&) = delete;
  bool start(); // false: no thread
  void post(std::string data);
  void stop(); // does not wait
  bool ended() const;
private:
  struct State;
  std::unique_ptr<State> state_;
};
