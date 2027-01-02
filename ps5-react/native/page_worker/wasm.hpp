// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <exception>
#include <functional>
#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <vector>

// A WebAssembly 2.0 interpreter without SIMD. The console's WebKit is built without a JIT, and so without
// WebAssembly (Source/cmake/OptionsPlayStation.cmake); page_worker.cpp gives pages' workers this one.
// A module is validated whole and translated to register code before anything in it runs (wasm_compile.cpp);
// the code then runs as threaded handlers (wasm_run.cpp), or, where the system lets a program make code, as
// code for the processor itself (wasm_native.cpp), several times faster. Every memory access is checked.
// Calls between the interpreter and compiled code: all arguments in registers, which on Windows (tests only)
// has to be asked for.
#ifdef _WIN32
#define WASM_ABI __attribute__((sysv_abi))
#else
#define WASM_ABI
#endif
namespace wasm {
class Machine;
// A value: i32 and f32 use the low half, whose upper half is undefined; funcref is a Func*, externref is
// the host's own number, and 0 is the null reference.
using Bits = std::uint64_t;
enum class Type : std::uint8_t { Unknown = 0, ExternRef = 0x6f, FuncRef = 0x70, F64 = 0x7c, F32 = 0x7d, I64 = 0x7e, I32 = 0x7f };
inline bool is_ref(Type type) { return type == Type::FuncRef || type == Type::ExternRef; }
const char* type_name(Type type);

struct CompileError : std::runtime_error { using runtime_error::runtime_error; };
struct LinkError : std::runtime_error { using runtime_error::runtime_error; };

enum class Trap : std::uint32_t {
  None, Done, Unreachable, MemoryBounds, TableBounds, DivideByZero, IntegerOverflow, InvalidConversion,
  UndefinedElement, UninitializedElement, IndirectCallType, StackExhausted, Interrupted, Host
};
const char* trap_text(Trap trap);

constexpr std::uint32_t kPageBytes = 65536, kMaxPages = 65536, kNoMaximum = 0xffffffffu;

struct FuncType {
  std::vector<Type> params, results;
  bool operator==(const FuncType&) const = default;
};
struct Limits { std::uint32_t minimum = 0, maximum = kNoMaximum; };
struct TableType { Type element = Type::FuncRef; Limits limits; };
struct GlobalType { Type type = Type::I32; bool is_mutable = false; };
enum class Kind : std::uint8_t { Func, Table, Memory, Global };

struct Import {
  std::string module, name;
  Kind kind = Kind::Func;
  std::uint32_t type = 0; // Func
  TableType table;
  Limits memory;
  GlobalType global;
};
struct Export { std::string name; Kind kind; std::uint32_t index; };
struct ConstExpr {
  enum Op : std::uint8_t { Value, GlobalGet, RefFunc } op = Value;
  Bits value = 0;
  std::uint32_t index = 0;
};
struct Segment {
  enum Mode : std::uint8_t { Passive, Active, Declarative } mode = Passive;
  std::uint32_t target = 0; // the table of an active element segment
  Type element = Type::FuncRef;
  ConstExpr offset;
  std::vector<ConstExpr> items;     // element segments
  std::vector<std::uint8_t> bytes;  // data segments
};
struct Code {
  std::vector<std::uint64_t> words;
  std::uint32_t frame = 0;         // slots the function uses, its parameters included
  std::uint32_t params = 0, locals = 0; // the locals after the parameters start at zero
  using Native = Trap (WASM_ABI*)(Machine*, Bits* slots, std::uint8_t* memory, std::uint64_t size);
  Native native = nullptr;              // the same for the processor, where there is some
};

struct Module {
  std::vector<FuncType> types;
  std::vector<Import> imports;
  std::vector<std::uint32_t> functions; // type of each, the imported first; the same for the lists below
  std::vector<TableType> tables;
  std::vector<Limits> memories;
  std::vector<GlobalType> globals;
  std::vector<ConstExpr> global_values; // of the module's own
  std::vector<Export> exports;
  std::vector<Segment> elements, data;
  std::vector<Code> codes; // of the module's own functions
  std::int64_t start = -1;
  std::vector<std::pair<std::string, std::vector<std::uint8_t>>> custom;
  std::uint32_t imported_functions = 0, imported_globals = 0;
  // Its functions may end up in a table or a global of another instance, which does not keep them: whoever
  // instantiates such a module must keep the instance as long as anything can run.
  bool shares_functions = false;
  std::shared_ptr<void> native; // keeps the code of `codes`
};
// Throws CompileError.
std::shared_ptr<const Module> compile(std::span<const std::uint8_t> bytes);

// Code for the processor itself.
namespace native {
// Asks the system for memory that code runs from and tries it out; before any module. False: all is
// interpreted. `how`: for the log.
bool start(std::string& how);
void translate(Module& module); // compile() calls it
std::size_t most_used();        // bytes, at the most so far
extern bool everything;         // for tests: also what runs as fast interpreted
}

struct Instance;
// Reads its arguments from `io` and writes its results there. False: the host has an error of its own to report.
using HostCall = std::function<bool(Machine&, Bits* io)>;
struct Func {
  const FuncType* type = nullptr;
  Instance* instance = nullptr; // null: a host function
  const Code* code = nullptr;
  HostCall host;
};

class Memory {
public:
  explicit Memory(Limits limits); // throws std::bad_alloc
  ~Memory();
  Memory(const Memory&) = delete;
  Memory& operator=(const Memory&) = delete;
  std::uint8_t* data = nullptr;
  std::uint64_t size = 0; // bytes
  Limits limits;
  std::uint32_t pages() const { return static_cast<std::uint32_t>(size / kPageBytes); }
  // The size before, or -1. `moving` hears it while the old bytes are still there, for whoever points into them.
  std::int64_t grow(std::uint32_t by);
  void (*moving)(Memory& memory) = nullptr;
  void* watcher = nullptr; // for `moving`
};
struct Table {
  TableType type;
  std::vector<Bits> items;
  std::int64_t grow(std::uint32_t by, Bits value);
};
struct Global { GlobalType type; Bits value = 0; };

struct Instance {
  std::shared_ptr<const Module> module;
  std::deque<Func> own;
  std::vector<Func*> functions;
  std::vector<std::shared_ptr<Table>> tables;
  std::vector<std::shared_ptr<Global>> globals;
  std::shared_ptr<Memory> memory;
  std::vector<Bits*> cells; // where each global's value is
  Bits** cell = nullptr;    // the same, for compiled code
  std::vector<bool> dropped_elements, dropped_data;
  std::vector<std::shared_ptr<void>> keep; // whatever the imports belong to
};
struct Imports {
  std::vector<Func*> functions;
  std::vector<std::shared_ptr<Table>> tables;
  std::vector<std::shared_ptr<Memory>> memories;
  std::vector<std::shared_ptr<Global>> globals;
  std::vector<std::shared_ptr<void>> keep;
};
// Checks the imports, which follow the module's own order kind by kind (throws LinkError), and fills the
// tables and the memory. The start function is left to the caller. A segment that does not fit is a trap;
// the instance is still given, for what the segments before it may have put in a table.
std::shared_ptr<Instance> instantiate(std::shared_ptr<const Module> module, Imports imports, Trap& trap);

// One thread's stacks. A host function may call back into the machine that called it.
class Machine {
public:
  Machine();
  ~Machine();
  Machine(const Machine&) = delete;
  Machine& operator=(const Machine&) = delete;
  Trap invoke(Func* function, const Bits* arguments, Bits* results);
  // Set from another thread: loops and calls stop with Trap::Interrupted.
  std::atomic<bool> interrupted{false};

  struct Frame { const std::uint64_t* pc; Bits* fp; Instance* instance; };
  Bits *stack, *stack_end, *top;
  Frame *frames, *frames_end, *frame;
  Instance* instance = nullptr;
  // What a handler or a call leaves for the compiled code that made it.
  std::uint8_t* mem = nullptr;
  std::uint64_t size = 0;
  Bits acc = 0;
  // Compiled code uses the thread's own stack: below this its calls are interpreted, which does not.
  const char* floor = nullptr;
  std::exception_ptr thrown; // a host function's, on its way around compiled code
};
}
