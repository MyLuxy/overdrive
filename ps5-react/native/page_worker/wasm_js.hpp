// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once
#include "wasm.hpp"
#include <memory>
#include <quickjs.h>

// The native half of the WebAssembly JavaScript interface; worker.js builds the objects a page sees on it.
namespace wasm {
class JsBinding {
public:
  explicit JsBinding(JSContext* context); // throws std::bad_alloc
  // To be called while the context is still there, once nothing will run in it again.
  void release();
  ~JsBinding();
  JsBinding(const JsBinding&) = delete;
  JsBinding& operator=(const JsBinding&) = delete;
  // The object with the native functions.
  JSValue functions();
  // From another thread: whatever runs stops.
  void interrupt();
  struct State;
private:
  std::unique_ptr<State> state_;
};
}
