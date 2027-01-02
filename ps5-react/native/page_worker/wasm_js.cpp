// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#include "wasm_js.hpp"
#include <algorithm>
#include <cstring>
#include <unordered_map>
#include <unordered_set>
#include <utility>

// Who keeps what. An instance belongs to one JavaScript object, its anchor, which also owns the values the
// instance imports; exported functions refer to the anchor. JavaScript's collector so sees every reference
// and frees cycles. An instance whose functions can get into tables or globals (Module::shares_functions)
// stays until the end. Memories, tables and globals are shared pointers, and have at most one JavaScript
// object each, found again through `objects`.
namespace wasm {
using u32 = std::uint32_t;

struct JsBinding::State {
  JSContext* context;
  JSRuntime* runtime;
  Machine machine;
  JSClassID module_class = 0, anchor_class = 0, function_class = 0, memory_class = 0, table_class = 0, global_class = 0;
  JSValue prototypes[3] = {JS_UNDEFINED, JS_UNDEFINED, JS_UNDEFINED}; // Memory, Table, Global
  JSValue errors[3] = {JS_UNDEFINED, JS_UNDEFINED, JS_UNDEFINED};     // CompileError, LinkError, RuntimeError
  std::unordered_map<const void*, void*> objects;       // a Func, Memory, Table or Global -> its object, not owned
  std::unordered_map<const void*, Func*> exported;      // a function object -> what it calls
  std::unordered_set<const void*> buffers;              // the ArrayBuffer objects of memories
  std::vector<JSValue> pinned;
  // References of the host's own kind (externref): each value has a number for as long as the worker lives.
  std::vector<JSValue> externals{JS_NULL};
  struct Key { std::int64_t tag; std::uint64_t bits; bool operator==(const Key&) const = default; };
  struct Hash { std::size_t operator()(const Key& key) const { return std::hash<std::uint64_t>{}(key.bits * 31 + static_cast<std::uint64_t>(key.tag)); } };
  std::unordered_map<Key, Bits, Hash> numbers;
};
using State = JsBinding::State;

namespace {
struct ModuleObject { std::shared_ptr<const Module> module; std::vector<std::uint8_t> bytes; };
struct Anchor {
  std::shared_ptr<Instance> instance;
  std::deque<Func> hosts;      // the imported JavaScript functions
  std::vector<JSValue> values; // those functions, and the anchors of other instances' ones
};
struct FunctionObject { State* state; Func* function; void* object; JSValue anchor; };
template <class T> struct Shared { State* state; std::shared_ptr<T> item; };
struct Buffer { std::shared_ptr<Memory> memory; State* state; void* object; };

State* state_of(JSContext* context) { return static_cast<State*>(JS_GetContextOpaque(context)); }
JSValue object_value(void* object) { return JS_MKPTR(JS_TAG_OBJECT, object); }

enum { kCompileError, kLinkError, kRuntimeError };
JSValue throw_error(State& state, int kind, const char* message) {
  JSValue text = JS_NewString(state.context, message);
  JSValue error = JS_CallConstructor(state.context, state.errors[kind], 1, &text);
  JS_FreeValue(state.context, text);
  return JS_IsException(error) ? error : JS_Throw(state.context, error);
}
JSValue throw_trap(State& state, Trap trap) {
  if (trap == Trap::Host) return JS_EXCEPTION; // the host's own is pending
  if (trap == Trap::StackExhausted) return JS_ThrowRangeError(state.context, "Maximum call stack size exceeded");
  if (trap != Trap::Interrupted) return throw_error(state, kRuntimeError, trap_text(trap));
  JS_ThrowInternalError(state.context, "interrupted");
  JSValue error = JS_GetException(state.context);
  JS_SetUncatchableError(state.context, error);
  return JS_Throw(state.context, error);
}
// No C++ exception goes through JavaScript's frames.
template <class Fn> JSValue guarded(JSContext* context, Fn&& fn) {
  try { return fn(*state_of(context)); }
  catch (const CompileError& error) { return throw_error(*state_of(context), kCompileError, error.what()); }
  catch (const LinkError& error) { return throw_error(*state_of(context), kLinkError, error.what()); }
  catch (const std::bad_alloc&) { return JS_ThrowRangeError(context, "WebAssembly: out of memory"); }
  catch (const std::exception& error) { return JS_ThrowInternalError(context, "%s", error.what()); }
}

// ---- values ----
JSValue to_js(State& state, Type type, Bits bits);
bool to_wasm(State& state, Type type, JSValueConst value, Bits& out) {
  JSContext* const context = state.context;
  switch (type) {
    case Type::I32: { std::int32_t number; if (JS_ToInt32(context, &number, value)) return false; out = static_cast<u32>(number); return true; }
    case Type::I64: { std::int64_t number; if (JS_ToBigInt64(context, &number, value)) return false; out = static_cast<Bits>(number); return true; }
    case Type::F32: { double number; if (JS_ToFloat64(context, &number, value)) return false; const float narrow = static_cast<float>(number); out = 0; std::memcpy(&out, &narrow, sizeof narrow); return true; }
    case Type::F64: { double number; if (JS_ToFloat64(context, &number, value)) return false; std::memcpy(&out, &number, sizeof number); return true; }
    case Type::FuncRef: {
      if (JS_IsNull(value)) { out = 0; return true; }
      const auto known = JS_IsObject(value) ? state.exported.find(JS_VALUE_GET_PTR(value)) : state.exported.end();
      if (known == state.exported.end()) { JS_ThrowTypeError(context, "WebAssembly objects are opaque: a funcref must be null or an exported function"); return false; }
      // It can be put anywhere from now on.
      if (Instance* const instance = known->second->instance; !instance || !instance->module->shares_functions) {
        JSValue function = JS_DupValue(context, value);
        try { state.pinned.push_back(function); } catch (...) { JS_FreeValue(context, function); throw; }
      }
      out = reinterpret_cast<Bits>(known->second);
      return true;
    }
    default: {
      if (JS_IsNull(value)) { out = 0; return true; }
      const State::Key key{JS_VALUE_GET_NORM_TAG(value), JS_VALUE_HAS_REF_COUNT(value) ? reinterpret_cast<std::uint64_t>(JS_VALUE_GET_PTR(value))
          : JS_TAG_IS_FLOAT64(JS_VALUE_GET_TAG(value)) ? std::bit_cast<std::uint64_t>(JS_VALUE_GET_FLOAT64(value)) : static_cast<std::uint64_t>(JS_VALUE_GET_INT(value))};
      const auto [at, fresh] = state.numbers.try_emplace(key, state.externals.size());
      if (fresh) state.externals.push_back(JS_DupValue(context, value));
      out = at->second;
      return true;
    }
  }
}

// ---- functions ----
JSValue call_exported(JSContext* context, JSValueConst, int count, JSValueConst* values, int, JSValueConst* data) {
  return guarded(context, [&](State& state) -> JSValue {
    Func* const function = static_cast<FunctionObject*>(JS_GetOpaque(data[0], state.function_class))->function;
    const FuncType& type = *function->type;
    const std::size_t given = type.params.size(), wanted = type.results.size();
    Bits few[24];
    std::vector<Bits> many;
    Bits* io = few;
    if (given + wanted > std::size(few)) { many.resize(given + wanted); io = many.data(); }
    for (std::size_t i = 0; i < given; ++i)
      if (!to_wasm(state, type.params[i], static_cast<int>(i) < count ? values[i] : JS_UNDEFINED, io[i])) return JS_EXCEPTION;
    JSValue running = JS_DupValue(context, data[0]); // what runs stays, whatever it does
    const Trap trap = state.machine.invoke(function, io, io + given);
    JSValue out = JS_UNDEFINED;
    if (trap != Trap::None) out = throw_trap(state, trap);
    else if (wanted == 1) out = to_js(state, type.results[0], io[given]);
    else if (wanted) {
      out = JS_NewArray(context);
      for (std::size_t i = 0; i < wanted && !JS_IsException(out); ++i) JS_SetPropertyUint32(context, out, static_cast<u32>(i), to_js(state, type.results[i], io[given + i]));
    }
    JS_FreeValue(context, running);
    return out;
  });
}
JSValue function_object(State& state, Func* function, JSValueConst anchor) {
  if (const auto known = state.objects.find(function); known != state.objects.end()) return JS_DupValue(state.context, object_value(known->second));
  auto item = std::make_unique<FunctionObject>(FunctionObject{&state, function, nullptr, JS_UNDEFINED});
  JSValue holder = JS_NewObjectProtoClass(state.context, JS_NULL, state.function_class);
  if (JS_IsException(holder)) return holder;
  item->anchor = JS_DupValue(state.context, anchor);
  FunctionObject* const kept = item.release();
  JS_SetOpaque(holder, kept);
  std::string name = "0";
  if (const Instance* const instance = function->instance ? function->instance : static_cast<Anchor*>(JS_GetOpaque(anchor, state.anchor_class))->instance.get())
    name = std::to_string(std::find(instance->functions.begin(), instance->functions.end(), function) - instance->functions.begin());
  JSValue out = JS_NewCFunctionData2(state.context, call_exported, name.c_str(), static_cast<int>(function->type->params.size()), 0, 1, &holder);
  JS_FreeValue(state.context, holder);
  if (JS_IsException(out)) return out;
  kept->object = JS_VALUE_GET_PTR(out);
  state.objects[function] = kept->object;
  state.exported[kept->object] = function;
  return out;
}
JSValue to_js(State& state, Type type, Bits bits) {
  JSContext* const context = state.context;
  switch (type) {
    case Type::I32: return JS_NewInt32(context, static_cast<std::int32_t>(bits));
    case Type::I64: return JS_NewBigInt64(context, static_cast<std::int64_t>(bits));
    case Type::F32: return JS_NewFloat64(context, std::bit_cast<float>(static_cast<u32>(bits)));
    case Type::F64: return JS_NewFloat64(context, std::bit_cast<double>(bits));
    case Type::FuncRef: {
      if (!bits) return JS_NULL;
      Func* const function = reinterpret_cast<Func*>(bits);
      if (const auto known = state.objects.find(function); known != state.objects.end()) return JS_DupValue(context, object_value(known->second));
      // One that never was an export: its instance is pinned.
      for (JSValueConst anchor : state.pinned)
        if (auto* const item = static_cast<Anchor*>(JS_GetOpaque(anchor, state.anchor_class)))
          if (item->instance.get() == function->instance || (!function->instance && std::any_of(item->hosts.begin(), item->hosts.end(), [&](const Func& host) { return &host == function; })))
            return function_object(state, function, anchor);
      return JS_ThrowInternalError(context, "WebAssembly: unknown function");
    }
    default: return JS_DupValue(context, state.externals[bits]);
  }
}
// A JavaScript function called from WebAssembly.
bool call_js(State& state, const FuncType& type, JSValueConst function, Bits* io) {
  JSContext* const context = state.context;
  try {
    const std::size_t given = type.params.size(), wanted = type.results.size();
    JSValue few[16];
    std::vector<JSValue> many;
    JSValue* values = few;
    if (given > std::size(few)) { many.resize(given); values = many.data(); }
    std::size_t made = 0;
    bool ok = true;
    for (; made < given && ok; ++made) ok = !JS_IsException(values[made] = to_js(state, type.params[made], io[made]));
    JSValue result = ok ? JS_Call(context, function, JS_UNDEFINED, static_cast<int>(given), values) : JS_EXCEPTION;
    while (made) JS_FreeValue(context, values[--made]);
    if (JS_IsException(result)) return false;
    if (wanted == 1) ok = to_wasm(state, type.results[0], result, io[0]);
    if (wanted > 1) {
      // Any iterable, as many values as results.
      JSValue global = JS_GetGlobalObject(context), array = JS_GetPropertyStr(context, global, "Array"), from = JS_GetPropertyStr(context, array, "from");
      JSValue list = JS_Call(context, from, array, 1, &result);
      for (JSValue value : {global, array, from}) JS_FreeValue(context, value);
      std::int64_t length = 0;
      ok = !JS_IsException(list) && !JS_GetLength(context, list, &length);
      if (ok && static_cast<std::size_t>(length) != wanted) { JS_ThrowTypeError(context, "WebAssembly: the imported function returned %d values, not %d", static_cast<int>(length), static_cast<int>(wanted)); ok = false; }
      for (std::size_t i = 0; i < wanted && ok; ++i) {
        JSValue value = JS_GetPropertyUint32(context, list, static_cast<u32>(i));
        ok = !JS_IsException(value) && to_wasm(state, type.results[i], value, io[i]);
        JS_FreeValue(context, value);
      }
      JS_FreeValue(context, list);
    }
    JS_FreeValue(context, result);
    return ok;
  } catch (const std::bad_alloc&) { JS_ThrowOutOfMemory(context); return false; }
}

// ---- memories, tables, globals ----
template <class T> void finalize_shared(JSRuntime*, JSValueConst value) {
  JSClassID id;
  auto* const item = static_cast<Shared<T>*>(JS_GetAnyOpaque(value, &id));
  if (!item) return;
  const auto at = item->state->objects.find(item->item.get());
  if (at != item->state->objects.end() && at->second == JS_VALUE_GET_PTR(value)) item->state->objects.erase(at);
  delete item;
}
template <class T> JSValue shared_object(State& state, JSClassID id, JSValueConst prototype, const std::shared_ptr<T>& item) {
  if (const auto known = state.objects.find(item.get()); known != state.objects.end()) return JS_DupValue(state.context, object_value(known->second));
  auto held = std::make_unique<Shared<T>>(Shared<T>{&state, item});
  JSValue out = JS_NewObjectProtoClass(state.context, prototype, id);
  if (JS_IsException(out)) return out;
  JS_SetOpaque(out, held.release());
  state.objects[item.get()] = JS_VALUE_GET_PTR(out);
  return out;
}
template <class T> T* shared(JSContext* context, JSValueConst value, JSClassID id) {
  auto* const item = static_cast<Shared<T>*>(JS_GetOpaque2(context, value, id));
  return item ? item->item.get() : nullptr;
}
void free_buffer(JSRuntime*, void* opaque, void* bytes) {
  if (!bytes) return; // a detached buffer is finalized later, with nothing left to free
  auto* const buffer = static_cast<Buffer*>(opaque);
  buffer->memory->moving = nullptr;
  buffer->memory->watcher = nullptr;
  buffer->state->buffers.erase(buffer->object);
  delete buffer;
}
void detach(Memory& memory) {
  auto* const buffer = static_cast<Buffer*>(memory.watcher);
  JS_DetachArrayBuffer(buffer->state->context, object_value(buffer->object)); // ends in free_buffer
}
// A memory's bytes as an ArrayBuffer: the same one until the memory grows.
JSValue buffer_of(State& state, const std::shared_ptr<Memory>& memory) {
  if (memory->watcher) return JS_DupValue(state.context, object_value(static_cast<Buffer*>(memory->watcher)->object));
  static std::uint8_t nothing;
  auto held = std::make_unique<Buffer>(Buffer{memory, &state, nullptr});
  Buffer* const buffer = held.get();
  JSValue out = JS_NewArrayBuffer(state.context, memory->data ? memory->data : &nothing, memory->size, free_buffer, buffer, false);
  if (JS_IsException(out)) return out;
  held.release();
  buffer->object = JS_VALUE_GET_PTR(out);
  state.buffers.insert(buffer->object);
  memory->watcher = buffer;
  memory->moving = detach;
  return out;
}

// ---- what worker.js calls ----
#define NATIVE(name) JSValue name([[maybe_unused]] JSContext* context, JSValueConst, [[maybe_unused]] int count, [[maybe_unused]] JSValueConst* values)
Type type_named(JSContext* context, JSValueConst value) {
  std::size_t size;
  const char* const text = JS_ToCStringLen(context, &size, value);
  if (!text) return Type::Unknown;
  const std::string_view name(text, size); // a name may hold a zero
  Type out = Type::Unknown;
  for (const Type type : {Type::I32, Type::I64, Type::F32, Type::F64, Type::ExternRef}) // "funcref" is only the format's name
    if (name == type_name(type)) out = type;
  if (name == "anyfunc") out = Type::FuncRef;
  if (out == Type::Unknown) JS_ThrowTypeError(context, "WebAssembly: unknown value type '%s'", text);
  JS_FreeCString(context, text);
  return out;
}
// (prototypes of Memory, Table, Global, then CompileError, LinkError, RuntimeError)
NATIVE(setup) {
  State& state = *state_of(context);
  for (int i = 0; i < 3; ++i) {
    state.prototypes[i] = JS_DupValue(context, values[i]);
    state.errors[i] = JS_DupValue(context, values[3 + i]);
  }
  return JS_UNDEFINED;
}
// (Uint8Array, prototype)
NATIVE(module_new) {
  return guarded(context, [&](State& state) -> JSValue {
    std::size_t size;
    const std::uint8_t* const bytes = JS_GetUint8Array(context, &size, values[0]);
    if (!bytes && size) return JS_EXCEPTION;
    auto item = std::make_unique<ModuleObject>(ModuleObject{compile({bytes, size}), {bytes, bytes + size}});
    JSValue out = JS_NewObjectProtoClass(context, values[1], state.module_class);
    if (!JS_IsException(out)) JS_SetOpaque(out, item.release());
    return out;
  });
}
ModuleObject* module_of(JSContext* context, JSValueConst value) { return static_cast<ModuleObject*>(JS_GetOpaque2(context, value, state_of(context)->module_class)); }
NATIVE(module_bytes) {
  const ModuleObject* const module = module_of(context, values[0]);
  return module ? JS_NewArrayBufferCopy(context, module->bytes.data(), module->bytes.size()) : JS_EXCEPTION;
}
NATIVE(is_module) { return JS_NewBool(context, JS_GetOpaque(values[0], state_of(context)->module_class) != nullptr); }
const char* kind_name(Kind kind) { static constexpr const char* kNames[] = {"function", "table", "memory", "global"}; return kNames[static_cast<int>(kind)]; }
JSValue described(JSContext* context, const std::string* module, const std::string& name, Kind kind) {
  JSValue out = JS_NewObject(context);
  if (module) JS_DefinePropertyValueStr(context, out, "module", JS_NewStringLen(context, module->data(), module->size()), JS_PROP_C_W_E);
  JS_DefinePropertyValueStr(context, out, "name", JS_NewStringLen(context, name.data(), name.size()), JS_PROP_C_W_E);
  JS_DefinePropertyValueStr(context, out, "kind", JS_NewString(context, kind_name(kind)), JS_PROP_C_W_E);
  return out;
}
NATIVE(module_imports) {
  const ModuleObject* const module = module_of(context, values[0]);
  if (!module) return JS_EXCEPTION;
  JSValue out = JS_NewArray(context);
  u32 i = 0;
  for (const Import& item : module->module->imports) JS_DefinePropertyValueUint32(context, out, i++, described(context, &item.module, item.name, item.kind), JS_PROP_C_W_E);
  return out;
}
NATIVE(module_exports) {
  const ModuleObject* const module = module_of(context, values[0]);
  if (!module) return JS_EXCEPTION;
  JSValue out = JS_NewArray(context);
  u32 i = 0;
  for (const Export& item : module->module->exports) JS_DefinePropertyValueUint32(context, out, i++, described(context, nullptr, item.name, item.kind), JS_PROP_C_W_E);
  return out;
}
// (module, name)
NATIVE(module_sections) {
  const ModuleObject* const module = module_of(context, values[0]);
  if (!module) return JS_EXCEPTION;
  std::size_t size;
  const char* const name = JS_ToCStringLen(context, &size, values[1]);
  if (!name) return JS_EXCEPTION;
  JSValue out = JS_NewArray(context);
  u32 i = 0;
  for (const auto& [title, bytes] : module->module->custom)
    if (title == std::string_view(name, size)) JS_DefinePropertyValueUint32(context, out, i++, JS_NewArrayBufferCopy(context, bytes.data(), bytes.size()), JS_PROP_C_W_E);
  JS_FreeCString(context, name);
  return out;
}
std::string named(const Import& item) { return "WebAssembly.Instance(): import \"" + item.module + "\" \"" + item.name + "\""; }
// (module, imports): the exports object. Reads the imports in the module's order, as pages can tell.
NATIVE(instantiate_module) {
  return guarded(context, [&](State& state) -> JSValue {
    const ModuleObject* const object = module_of(context, values[0]);
    if (!object) return JS_EXCEPTION;
    const std::shared_ptr<const Module> module = object->module;
    if (!module->imports.empty() && !JS_IsObject(values[1])) return JS_ThrowTypeError(context, "WebAssembly.Instance(): the module has imports: the second argument must be an object");
    JSValue holder = JS_NewObjectProtoClass(context, JS_NULL, state.anchor_class);
    if (JS_IsException(holder)) return holder;
    struct Free { JSContext* context; JSValue value; ~Free() { JS_FreeValue(context, value); } } freed{context, holder};
    auto* const anchor = new Anchor;
    JS_SetOpaque(holder, anchor);
    Imports imports;
    for (const Import& item : module->imports) {
      JSValue space = JS_GetPropertyStr(context, values[1], item.module.c_str());
      if (JS_IsException(space)) return space;
      if (!JS_IsObject(space)) { JS_FreeValue(context, space); return JS_ThrowTypeError(context, "%s: the module is not an object", named(item).c_str()); }
      const JSAtom name = JS_NewAtomLen(context, item.name.data(), item.name.size());
      Free value{context, JS_GetProperty(context, space, name)};
      JS_FreeAtom(context, name);
      JS_FreeValue(context, space);
      if (JS_IsException(value.value)) return JS_EXCEPTION;
      if (item.kind == Kind::Func) {
        if (!JS_IsFunction(context, value.value)) throw LinkError(named(item) + ": function import requires a callable");
        if (const auto known = state.exported.find(JS_VALUE_GET_PTR(value.value)); known != state.exported.end()) {
          imports.functions.push_back(known->second);
          anchor->values.reserve(anchor->values.size() + 1);
          anchor->values.push_back(JS_DupValue(context, value.value));
          continue;
        }
        const FuncType& type = module->types[item.type];
        anchor->values.reserve(anchor->values.size() + 1);
        anchor->values.push_back(JS_DupValue(context, value.value));
        anchor->hosts.push_back({&type, nullptr, nullptr, [&state, &type, function = value.value](Machine&, Bits* io) { return call_js(state, type, function, io); }});
        imports.functions.push_back(&anchor->hosts.back());
      } else if (item.kind == Kind::Table) {
        auto* const table = static_cast<Shared<Table>*>(JS_GetOpaque(value.value, state.table_class));
        if (!table) throw LinkError(named(item) + ": table import requires a WebAssembly.Table");
        imports.tables.push_back(table->item);
      } else if (item.kind == Kind::Memory) {
        auto* const memory = static_cast<Shared<Memory>*>(JS_GetOpaque(value.value, state.memory_class));
        if (!memory) throw LinkError(named(item) + ": memory import must be a WebAssembly.Memory object");
        imports.memories.push_back(memory->item);
      } else if (auto* const global = static_cast<Shared<Global>*>(JS_GetOpaque(value.value, state.global_class))) imports.globals.push_back(global->item);
      else {
        const Type type = item.global.type;
        const bool number = JS_IsNumber(value.value), big = JS_IsBigInt(value.value);
        if (item.global.is_mutable) throw LinkError(named(item) + ": imported mutable global must be a WebAssembly.Global object");
        if (!is_ref(type) && !(type == Type::I64 ? big : number)) throw LinkError(named(item) + (type == Type::I64 ? ": global import must be a BigInt" : ": global import must be a number"));
        Bits bits;
        if (type == Type::FuncRef && !JS_IsNull(value.value) && !(JS_IsObject(value.value) && state.exported.contains(JS_VALUE_GET_PTR(value.value))))
          throw LinkError(named(item) + ": imported funcref global must be null or a WebAssembly function");
        if (!to_wasm(state, type, value.value, bits)) return JS_EXCEPTION;
        imports.globals.push_back(std::make_shared<Global>(Global{item.global, bits}));
      }
    }
    Trap trap;
    anchor->instance = instantiate(module, std::move(imports), trap);
    if (module->shares_functions) {
      state.pinned.reserve(state.pinned.size() + 1);
      state.pinned.push_back(JS_DupValue(context, holder));
    }
    if (trap != Trap::None) return throw_trap(state, trap);
    Instance& instance = *anchor->instance;
    JSValue exports = JS_NewObjectProto(context, JS_NULL);
    for (const Export& item : module->exports) {
      JSValue value;
      switch (item.kind) {
        case Kind::Func: value = function_object(state, instance.functions[item.index], holder); break;
        case Kind::Table: value = shared_object(state, state.table_class, state.prototypes[1], instance.tables[item.index]); break;
        case Kind::Memory: value = shared_object(state, state.memory_class, state.prototypes[0], instance.memory); break;
        default: value = shared_object(state, state.global_class, state.prototypes[2], instance.globals[item.index]); break;
      }
      const JSAtom name = JS_NewAtomLen(context, item.name.data(), item.name.size());
      const int defined = JS_IsException(value) ? -1 : JS_DefinePropertyValue(context, exports, name, value, JS_PROP_ENUMERABLE);
      JS_FreeAtom(context, name);
      if (defined < 0) { JS_FreeValue(context, exports); return JS_EXCEPTION; }
    }
    JS_PreventExtensions(context, exports);
    if (module->start >= 0)
      if ((trap = state.machine.invoke(instance.functions[static_cast<std::size_t>(module->start)], nullptr, nullptr)) != Trap::None) { JS_FreeValue(context, exports); return throw_trap(state, trap); }
    return exports;
  });
}
u32 number(JSContext* context, JSValueConst value) { u32 out = 0; JS_ToUint32(context, &out, value); return out; }
Limits limits(JSContext* context, JSValueConst minimum, JSValueConst maximum) { return {number(context, minimum), JS_IsUndefined(maximum) ? kNoMaximum : number(context, maximum)}; }
// (minimum, maximum, prototype); worker.js has checked the numbers.
NATIVE(memory_new) {
  return guarded(context, [&](State& state) { return shared_object(state, state.memory_class, values[2], std::make_shared<Memory>(limits(context, values[0], values[1]))); });
}
NATIVE(memory_grow) {
  return guarded(context, [&](State& state) -> JSValue {
    Memory* const memory = shared<Memory>(context, values[0], state.memory_class);
    if (!memory) return JS_EXCEPTION;
    const std::int64_t before = memory->grow(number(context, values[1]));
    return before < 0 ? JS_ThrowRangeError(context, "WebAssembly.Memory.grow(): maximum memory size exceeded") : JS_NewInt64(context, before);
  });
}
NATIVE(memory_buffer) {
  return guarded(context, [&](State& state) -> JSValue {
    auto* const item = static_cast<Shared<Memory>*>(JS_GetOpaque2(context, values[0], state.memory_class));
    return item ? buffer_of(state, item->item) : JS_EXCEPTION;
  });
}
// The value given for a table or a global, or its type's default when there is none.
bool initial(State& state, Type type, bool given, JSValueConst value, Bits& bits) {
  if (given) return to_wasm(state, type, value, bits);
  bits = 0;
  return type != Type::ExternRef || to_wasm(state, type, JS_UNDEFINED, bits);
}
// (type, minimum, maximum, prototype[, value])
NATIVE(table_new) {
  return guarded(context, [&](State& state) -> JSValue {
    const Type type = type_named(context, values[0]);
    if (type == Type::Unknown) return JS_EXCEPTION;
    if (!is_ref(type)) return JS_ThrowTypeError(context, "WebAssembly.Table(): the element must be a reference type");
    Bits bits;
    if (!initial(state, type, count > 4, values[4], bits)) return JS_EXCEPTION;
    auto table = std::make_shared<Table>();
    table->type = {type, limits(context, values[1], values[2])};
    if (table->type.limits.minimum > 10'000'000) throw std::bad_alloc();
    table->items.resize(table->type.limits.minimum, bits);
    return shared_object(state, state.table_class, values[3], table);
  });
}
NATIVE(table_length) {
  const Table* const table = shared<Table>(context, values[0], state_of(context)->table_class);
  return table ? JS_NewInt64(context, static_cast<std::int64_t>(table->items.size())) : JS_EXCEPTION;
}
NATIVE(table_get) {
  return guarded(context, [&](State& state) -> JSValue {
    const Table* const table = shared<Table>(context, values[0], state.table_class);
    if (!table) return JS_EXCEPTION;
    const u32 index = number(context, values[1]);
    return index < table->items.size() ? to_js(state, table->type.element, table->items[index]) : JS_ThrowRangeError(context, "WebAssembly.Table.get(): invalid address %u", index);
  });
}
// (table, index[, value])
NATIVE(table_set) {
  return guarded(context, [&](State& state) -> JSValue {
    Table* const table = shared<Table>(context, values[0], state.table_class);
    Bits bits;
    if (!table || !initial(state, table->type.element, count > 2, values[2], bits)) return JS_EXCEPTION;
    const u32 index = number(context, values[1]);
    if (index >= table->items.size()) return JS_ThrowRangeError(context, "WebAssembly.Table.set(): invalid address %u", index);
    table->items[index] = bits;
    return JS_UNDEFINED;
  });
}
NATIVE(table_grow) {
  return guarded(context, [&](State& state) -> JSValue {
    Table* const table = shared<Table>(context, values[0], state.table_class);
    Bits bits;
    if (!table || !initial(state, table->type.element, count > 2, values[2], bits)) return JS_EXCEPTION;
    const std::int64_t before = table->grow(number(context, values[1]), bits);
    return before < 0 ? JS_ThrowRangeError(context, "WebAssembly.Table.grow(): failed to grow table") : JS_NewInt64(context, before);
  });
}
// (type, mutable, prototype[, value])
NATIVE(global_new) {
  return guarded(context, [&](State& state) -> JSValue {
    const Type type = type_named(context, values[0]);
    if (type == Type::Unknown) return JS_EXCEPTION;
    Bits bits;
    // Here undefined counts as left out, except where it is a value itself.
    const bool given = count > 3 && (is_ref(type) || !JS_IsUndefined(values[3]));
    if (!initial(state, type, given, values[3], bits)) return JS_EXCEPTION;
    return shared_object(state, state.global_class, values[2], std::make_shared<Global>(Global{{type, JS_ToBool(context, values[1]) == 1}, bits}));
  });
}
NATIVE(global_get) {
  return guarded(context, [&](State& state) -> JSValue {
    const Global* const global = shared<Global>(context, values[0], state.global_class);
    return global ? to_js(state, global->type.type, global->value) : JS_EXCEPTION;
  });
}
NATIVE(global_set) {
  return guarded(context, [&](State& state) -> JSValue {
    Global* const global = shared<Global>(context, values[0], state.global_class);
    if (!global) return JS_EXCEPTION;
    if (!global->type.is_mutable) return JS_ThrowTypeError(context, "WebAssembly.Global: can't set the value of an immutable global");
    Bits bits;
    if (!to_wasm(state, global->type.type, values[1], bits)) return JS_EXCEPTION;
    global->value = bits;
    return JS_UNDEFINED;
  });
}
// Empties an ArrayBuffer that was handed over; a memory's own cannot be.
NATIVE(detach_buffer) {
  return guarded(context, [&](State& state) -> JSValue {
    if (JS_IsObject(values[0]) && state.buffers.contains(JS_VALUE_GET_PTR(values[0]))) return JS_ThrowTypeError(context, "a WebAssembly.Memory's buffer cannot be transferred");
    JS_DetachArrayBuffer(context, values[0]);
    return JS_UNDEFINED;
  });
}
const JSCFunctionListEntry kFunctions[] = {
    JS_CFUNC_DEF("setup", 6, setup),
    JS_CFUNC_DEF("moduleNew", 2, module_new), JS_CFUNC_DEF("moduleBytes", 1, module_bytes), JS_CFUNC_DEF("isModule", 1, is_module),
    JS_CFUNC_DEF("moduleImports", 1, module_imports), JS_CFUNC_DEF("moduleExports", 1, module_exports), JS_CFUNC_DEF("moduleSections", 2, module_sections),
    JS_CFUNC_DEF("instantiate", 2, instantiate_module),
    JS_CFUNC_DEF("memoryNew", 3, memory_new), JS_CFUNC_DEF("memoryGrow", 2, memory_grow), JS_CFUNC_DEF("memoryBuffer", 1, memory_buffer),
    JS_CFUNC_DEF("tableNew", 5, table_new), JS_CFUNC_DEF("tableLength", 1, table_length), JS_CFUNC_DEF("tableGet", 2, table_get),
    JS_CFUNC_DEF("tableSet", 3, table_set), JS_CFUNC_DEF("tableGrow", 3, table_grow),
    JS_CFUNC_DEF("globalNew", 4, global_new), JS_CFUNC_DEF("globalGet", 1, global_get), JS_CFUNC_DEF("globalSet", 2, global_set),
    JS_CFUNC_DEF("detach", 1, detach_buffer),
};

// ---- the classes behind them ----
void free_module(JSRuntime*, JSValueConst value) { JSClassID id; delete static_cast<ModuleObject*>(JS_GetAnyOpaque(value, &id)); }
void free_anchor(JSRuntime* runtime, JSValueConst value) {
  JSClassID id;
  auto* const anchor = static_cast<Anchor*>(JS_GetAnyOpaque(value, &id));
  if (!anchor) return;
  for (JSValue one : anchor->values) JS_FreeValueRT(runtime, one);
  delete anchor;
}
void mark_anchor(JSRuntime* runtime, JSValueConst value, JS_MarkFunc* mark) {
  JSClassID id;
  if (auto* const anchor = static_cast<Anchor*>(JS_GetAnyOpaque(value, &id))) for (JSValueConst one : anchor->values) JS_MarkValue(runtime, one, mark);
}
void free_function(JSRuntime* runtime, JSValueConst value) {
  JSClassID id;
  auto* const item = static_cast<FunctionObject*>(JS_GetAnyOpaque(value, &id));
  if (!item) return;
  if (item->object) {
    item->state->objects.erase(item->function);
    item->state->exported.erase(item->object);
  }
  JS_FreeValueRT(runtime, item->anchor);
  delete item;
}
void mark_function(JSRuntime* runtime, JSValueConst value, JS_MarkFunc* mark) {
  JSClassID id;
  if (auto* const item = static_cast<FunctionObject*>(JS_GetAnyOpaque(value, &id))) JS_MarkValue(runtime, item->anchor, mark);
}
}

JsBinding::JsBinding(JSContext* context) : state_(std::make_unique<State>()) {
  State& state = *state_;
  state.context = context;
  state.runtime = JS_GetRuntime(context);
  JS_SetContextOpaque(context, &state);
  const auto add = [&](JSClassID& id, const char* name, JSClassFinalizer* finalizer, JSClassGCMark* mark = nullptr) {
    JS_NewClassID(state.runtime, &id);
    JSClassDef definition{};
    definition.class_name = name;
    definition.finalizer = finalizer;
    definition.gc_mark = mark;
    if (JS_NewClass(state.runtime, id, &definition)) throw std::bad_alloc();
  };
  add(state.module_class, "WebAssembly.Module", free_module);
  add(state.anchor_class, "WebAssembly.Instance", free_anchor, mark_anchor);
  add(state.function_class, "WebAssembly function", free_function, mark_function);
  add(state.memory_class, "WebAssembly.Memory", finalize_shared<Memory>);
  add(state.table_class, "WebAssembly.Table", finalize_shared<Table>);
  add(state.global_class, "WebAssembly.Global", finalize_shared<Global>);
}
void JsBinding::release() {
  State& state = *state_;
  for (std::vector<JSValue>* list : {&state.pinned, &state.externals}) {
    for (JSValue value : *list) JS_FreeValue(state.context, value);
    list->clear();
  }
  for (JSValue& value : state.prototypes) JS_FreeValue(state.context, std::exchange(value, JS_UNDEFINED));
  for (JSValue& value : state.errors) JS_FreeValue(state.context, std::exchange(value, JS_UNDEFINED));
}
JsBinding::~JsBinding() = default;
JSValue JsBinding::functions() {
  JSValue out = JS_NewObject(state_->context);
  JS_SetPropertyFunctionList(state_->context, out, kFunctions, static_cast<int>(std::size(kFunctions)));
  return out;
}
void JsBinding::interrupt() { state_->machine.interrupted.store(true, std::memory_order_relaxed); }
}
