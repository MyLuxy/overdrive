// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#include "wasm_ops.hpp"
#include <algorithm>
#include <array>
#include <bit>
#include <csetjmp>
#include <csignal>
#include <cstddef>
#include <cstdio>
#include <cstring>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <unordered_map>
#ifdef _WIN32 // tests only
#include <windows.h>
#undef min
#undef max
#undef far
#else
#include <cerrno>
#include <sys/mman.h>
#include <unistd.h>
#endif
#ifdef __PROSPERO__
// Weak: without them on some firmware the program still starts, and interprets.
extern "C" {
[[gnu::weak]] int sceKernelJitCreateSharedMemory(int unused, std::size_t size, int protection, int* handle);
[[gnu::weak]] int sceKernelJitCreateAliasOfSharedMemory(int handle, int protection, int* alias);
[[gnu::weak]] int sceKernelJitMapSharedMemory(int handle, int protection, void** address);
}
#endif

// Register code (wasm_ops.hpp) as x86-64 code. Each function's most used slots get a processor register for
// the whole of it, the others stay in its frame; the accumulator is rax. Whatever is not worth a translation
// of its own is done by its interpreter's handler, one operation at a time, and a function that is mostly
// that stays interpreted. Calls go through the machine, so either kind of function can call the other.
namespace wasm {
namespace {
using u8 = std::uint8_t; using u16 = std::uint16_t; using u32 = std::uint32_t; using u64 = std::uint64_t;
using s8 = std::int8_t; using s32 = std::int32_t; using s64 = std::int64_t;

// ---- memory for code ----
// One region, mapped twice where the system never gives memory that is both written and run.
constexpr std::size_t kRegion = 8u << 20, kAlign = 64;
class Region {
public:
  u8 *write = nullptr, *run = nullptr;
  std::size_t used = 0, most = 0;
  // Where in the region; kRegion when there is no room.
  std::size_t take(std::size_t size) {
    std::lock_guard lock(mutex_);
    size = (size + kAlign - 1) & ~(kAlign - 1);
    for (auto it = free_.begin(); it != free_.end(); ++it) {
      if (it->second < size) continue;
      const auto [at, room] = *it;
      free_.erase(it);
      if (room > size) free_[at + size] = room - size;
      most = std::max(most, used += size);
      return at;
    }
    return kRegion;
  }
  void give(std::size_t at, std::size_t size) {
    std::lock_guard lock(mutex_);
    size = (size + kAlign - 1) & ~(kAlign - 1);
    used -= size;
    auto it = free_.emplace(at, size).first;
    if (const auto next = std::next(it); next != free_.end() && at + size == next->first) { it->second += next->second; free_.erase(next); }
    if (it != free_.begin()) if (const auto before = std::prev(it); before->first + before->second == at) { before->second += it->second; free_.erase(it); }
  }
private:
  std::mutex mutex_;
  std::map<std::size_t, std::size_t> free_{{0, kRegion}};
};
Region region;
bool ready = false;

// Written by this thread, maybe run by it next: the processor must not go on with what it had read there.
void serialize() {
  u32 a = 0, b, c = 0, d;
  __asm__ volatile("cpuid" : "+a"(a), "=b"(b), "+c"(c), "=d"(d) : : "memory");
}

// Runs a function of the region that gives a number back; -1 when the system refuses.
#ifdef _WIN32
int attempt() { return reinterpret_cast<int (*)()>(region.run)(); }
#else
sigjmp_buf refused;
int attempt() {
  struct sigaction now{}, before[3];
  static constexpr int kSignals[] = {SIGSEGV, SIGBUS, SIGILL};
  now.sa_handler = [](int) { siglongjmp(refused, 1); };
  sigemptyset(&now.sa_mask);
  for (int i = 0; i < 3; ++i) sigaction(kSignals[i], &now, &before[i]);
  volatile int got = -1;
  if (!sigsetjmp(refused, 1)) got = reinterpret_cast<int (*)()>(region.run)();
  for (int i = 0; i < 3; ++i) sigaction(kSignals[i], &before[i], nullptr);
  return got;
}
#endif
bool works() {
  // Twice, with another number: what is written must be what runs.
  for (const u8 number : {42, 7}) {
    const u8 code[] = {0xb8, number, 0, 0, 0, 0xc3}; // mov eax, number; ret
    std::memcpy(region.write, code, sizeof code);
    serialize();
    if (attempt() != number) return false;
  }
  return true;
}
}

namespace native {
bool start(std::string& how) {
  if (ready) return true;
  char line[160];
#ifdef _WIN32
  region.write = region.run = static_cast<u8*>(VirtualAlloc(nullptr, kRegion, MEM_RESERVE | MEM_COMMIT, PAGE_EXECUTE_READWRITE));
  ready = region.run && works();
  std::snprintf(line, sizeof line, "%s", ready ? "one mapping" : "refused");
#else
  constexpr int kWrite = PROT_READ | PROT_WRITE, kRun = PROT_READ | PROT_EXEC;
  const auto shared = [&](int handle, int alias) {
    void* const run = mmap(nullptr, kRegion, kRun, MAP_SHARED, handle, 0);
    void* const write = mmap(nullptr, kRegion, kWrite, MAP_SHARED, alias, 0);
    if (run != MAP_FAILED && write != MAP_FAILED) {
      region.run = static_cast<u8*>(run);
      region.write = static_cast<u8*>(write);
      if (works()) return true;
    }
    if (run != MAP_FAILED) munmap(run, kRegion);
    if (write != MAP_FAILED) munmap(write, kRegion);
    return false;
  };
#ifdef __PROSPERO__
  int handle = -1, alias = -1;
  const bool there = sceKernelJitCreateSharedMemory && sceKernelJitCreateAliasOfSharedMemory && sceKernelJitMapSharedMemory;
  const int made = there ? sceKernelJitCreateSharedMemory(0, kRegion, kWrite | PROT_EXEC, &handle) : -1;
  const int aliased = made ? -1 : sceKernelJitCreateAliasOfSharedMemory(handle, kWrite, &alias);
  void *run = nullptr, *write = nullptr;
  const int runs = aliased ? -1 : sceKernelJitMapSharedMemory(handle, kRun, &run), writes = runs ? -1 : sceKernelJitMapSharedMemory(alias, kWrite, &write);
  if (!writes) {
    region.run = static_cast<u8*>(run);
    region.write = static_cast<u8*>(write);
    ready = works();
  }
  const char* kind = "the console's mapping";
  if (!ready && !aliased) { ready = shared(handle, alias); kind = "a shared mapping"; }
  std::snprintf(line, sizeof line, "%s (0x%x 0x%x 0x%x 0x%x)", ready ? kind : "refused", static_cast<unsigned>(made), static_cast<unsigned>(aliased),
                static_cast<unsigned>(runs), static_cast<unsigned>(writes));
#else
  const int file = memfd_create("code", 0);
  ready = file >= 0 && !ftruncate(file, kRegion) && shared(file, file);
  if (file >= 0) close(file);
  std::snprintf(line, sizeof line, "%s", ready ? "a shared mapping" : "refused");
#endif
  if (!ready) {
    void* const plain = mmap(nullptr, kRegion, kWrite, MAP_PRIVATE | MAP_ANON, -1, 0);
    const int changed = plain == MAP_FAILED || mprotect(plain, kRegion, kWrite | PROT_EXEC) ? errno : 0;
    region.run = region.write = plain == MAP_FAILED ? nullptr : static_cast<u8*>(plain);
    ready = !changed && works();
    std::snprintf(line + std::strlen(line), sizeof line - std::strlen(line), ready ? ", one mapping" : ", and plain memory too (%d)", changed);
  }
#endif
  if (!ready) region.run = region.write = nullptr;
  how = line;
  return ready;
}
std::size_t most_used() { return region.most; }
bool everything = false;
}

namespace {
// ---- what each handler does ----
struct Shape {
  enum Kind : u8 {
    Unknown, Two, TwoBranch, One, Read, Write, WithImmediate, ThenShift, MaskedIndex, Tests, TestBranch, ReadThen, StoreMany, Copy, Constant,
    Keep, Go, GoIf, GoTable, ReturnNone, ReturnOne, ReturnMany, Call, CallIndirect, Select, GlobalGet, GlobalSet, MemorySize, Unreachable, Step
  } kind = Unknown;
  u16 first = 0, second = 0; // opcodes
  u8 a = Slot, b = Slot, writes = 0, when = 0, words = 2;
  Address address = Plain;
  bool reversed = false, wide = false, nonzero = false;
  Handler plain = nullptr; // TwoBranch: the handler that gives the comparison's outcome instead
};
using Shapes = std::unordered_map<Handler, Shape>;
Shapes describe() {
  Shapes out;
  const auto add = [&](Handler handler, Shape shape) { if (handler) out.emplace(handler, shape); };
  const auto immediate = [](int b) { return static_cast<u8>(b == Imm); };
  for (u16 opcode = 0; opcode < 256; ++opcode) {
    if (const Binary* const op = binary(opcode)) for (u8 a : {Slot, Acc}) for (u8 b : {Slot, Acc, Imm}) {
      for (u8 writes : {0, 1, 2}) add(op->run[a][b][writes], {.kind = Shape::Two, .first = opcode, .a = a, .b = b, .writes = writes, .words = u8(2 + immediate(b))});
      for (u8 when : {0, 1}) add(op->branch[a][b][when], {.kind = Shape::TwoBranch, .first = opcode, .a = a, .b = b, .when = when, .words = u8(2 + immediate(b)), .plain = op->run[a][b][0]});
    }
    if (const Load* const op = load(opcode)) for (u8 mode = 0; mode < kAddresses; ++mode) for (u8 a : {Slot, Acc}) for (u8 b : {Slot, Acc, Imm}) for (u8 writes : {0, 1})
      add(op->run[mode][a][b][writes], {.kind = Shape::Read, .first = opcode, .a = a, .b = b, .writes = writes, .words = u8(3 + immediate(b)), .address = static_cast<Address>(mode)});
    if (const Store* const op = store(opcode)) for (u8 a : {Slot, Acc}) for (u8 b : {Slot, Acc})
      add(op->run[a][b], {.kind = Shape::Write, .first = opcode, .a = a, .b = b, .words = 3});
  }
  for (u16 opcode = 0; opcode < 0x108; ++opcode) if (const Unary* const op = unary(opcode)) for (u8 a : {Slot, Acc}) for (u8 writes : {0, 1})
    add(op->run[a][writes], {.kind = Shape::One, .first = opcode, .a = a, .writes = writes});
  for (const bool wide : {false, true}) {
    const u16 base = wide ? 0x7c : 0x6a;
    for (u16 i = 0; i < 15; ++i) for (u16 j = 0; j < 15; ++j) {
      const u16 first = base + i, second = base + j;
      for (u8 a : {Slot, Acc}) {
        for (const bool reversed : {false, true}) if (const Handler* const all = with_immediate(first, second, reversed, a)) for (u8 writes : {0, 1})
          add(all[writes], {.kind = Shape::WithImmediate, .first = first, .second = second, .a = a, .b = Imm, .writes = writes, .words = 3, .reversed = reversed, .wide = wide});
        if (const Handler* const all = then_shift(first, second, a)) for (u8 writes : {0, 1, 2})
          add(all[writes], {.kind = Shape::ThenShift, .first = first, .second = second, .a = a, .writes = writes, .words = 3, .wide = wide});
      }
    }
    const u16 whole = wide ? 0x29 : 0x28;
    for (u16 j = 0; j < 15; ++j) for (const bool reversed : {false, true}) for (u8 mode = 0; mode < kAddresses; ++mode) for (u8 a : {Slot, Acc}) for (u8 b : {Slot, Acc, Imm})
      if (const Handler* const all = load_then(whole, base + j, reversed, static_cast<Address>(mode), a, b)) for (u8 writes : {0, 1})
        add(all[writes], {.kind = Shape::ReadThen, .first = whole, .second = u16(base + j), .a = a, .b = b, .writes = writes, .words = u8(4 + immediate(b)), .address = static_cast<Address>(mode), .reversed = reversed, .wide = wide});
    for (u8 a : {Slot, Acc}) for (u8 b : {Slot, Imm}) for (const bool nonzero : {false, true}) {
      const Test& all = test(wide, a, b, nonzero);
      for (u8 writes : {0, 1}) add(all.run[writes], {.kind = Shape::Tests, .a = a, .b = b, .writes = writes, .words = u8(2 + immediate(b)), .wide = wide, .nonzero = nonzero});
      for (u8 when : {0, 1}) add(all.branch[when], {.kind = Shape::TestBranch, .a = a, .b = b, .when = when, .words = u8(2 + immediate(b)), .wide = wide, .nonzero = nonzero});
    }
  }
  for (u8 a : {Slot, Acc}) for (u8 b : {Slot, Imm}) for (u8 writes : {0, 1}) add(masked_index(a, b)[writes], {.kind = Shape::MaskedIndex, .a = a, .b = b, .writes = writes, .words = u8(2 + immediate(b))});
  const Other& ops = other();
  for (u16 i = 0; i < 4; ++i) add(ops.store_many[i], {.kind = Shape::StoreMany, .first = i});
  add(ops.copy, {.kind = Shape::Copy, .writes = 1});
  add(ops.constant, {.kind = Shape::Constant, .writes = 1, .words = 3});
  add(ops.keep, {.kind = Shape::Keep, .a = Acc, .writes = 1});
  add(ops.jump, {.kind = Shape::Go});
  for (u8 a : {Slot, Acc}) for (u8 when : {0, 1}) add(ops.jump_if[a][when], {.kind = Shape::GoIf, .a = a, .when = when});
  for (u8 a : {Slot, Acc}) add(ops.jump_table[a], {.kind = Shape::GoTable, .a = a});
  add(ops.return_none, {.kind = Shape::ReturnNone, .words = 1});
  for (u8 a : {Slot, Acc, Imm}) add(ops.return_one[a], {.kind = Shape::ReturnOne, .a = a, .words = u8(2 + immediate(a))});
  add(ops.return_many, {.kind = Shape::ReturnMany});
  add(ops.call, {.kind = Shape::Call});
  add(ops.call_indirect, {.kind = Shape::CallIndirect, .words = 3});
  for (u8 a : {Slot, Acc}) {
    for (u8 writes : {0, 1}) add(ops.select[a][writes], {.kind = Shape::Select, .a = a, .writes = writes});
    add(ops.global_set[a], {.kind = Shape::GlobalSet, .a = a, .words = 3});
  }
  for (u8 writes : {0, 1}) {
    add(ops.global_get[writes], {.kind = Shape::GlobalGet, .writes = writes, .words = 3});
    add(ops.memory_size[writes], {.kind = Shape::MemorySize, .writes = writes});
  }
  add(ops.unreachable, {.kind = Shape::Unreachable, .words = 1});
  for (const Handler handler : {ops.memory_grow, ops.memory_copy, ops.memory_fill, ops.memory_init, ops.data_drop, ops.table_get, ops.table_set, ops.table_size,
                                ops.table_grow, ops.table_fill, ops.element_drop, ops.function_reference}) add(handler, {.kind = Shape::Step});
  for (const Handler handler : {ops.table_copy, ops.table_init}) add(handler, {.kind = Shape::Step, .words = 3});
  return out;
}

// ---- x86-64 ----
enum Reg : u8 { RAX, RCX, RDX, RBX, RSP, RBP, RSI, RDI, R8, R9, R10, R11, R12, R13, R14, R15, None = 0xff };
// The conditions of a jump, as the processor numbers them; the lowest bit turns one around.
enum Condition : u8 { Below = 2, AboveEqual, Equal, NotEqual, BelowEqual, Above, Less = 12, GreaterEqual, LessEqual, Greater };
Condition opposite(Condition condition) { return static_cast<Condition>(condition ^ 1); }
struct Rm { // a register, or memory at base + index * scale + by
  bool memory = false;
  Reg base = RAX, index = None;
  s32 by = 0;
  u8 scale = 0; // log2
};
Rm in(Reg reg) { return {.base = reg}; }
Rm at(Reg base, s32 by) { return {.memory = true, .base = base, .by = by}; }
bool fits(u64 value) { return static_cast<s64>(value) == static_cast<s32>(value); }

class Assembler {
public:
  std::vector<u8> out;
  void byte(unsigned value) { out.push_back(static_cast<u8>(value)); }
  template <class T> void raw(T value) { const std::size_t from = out.size(); out.resize(from + sizeof value); std::memcpy(&out[from], &value, sizeof value); }
  // An instruction with a ModRM byte. `opcode` from 0x100 on is one of the 0x0f page. `bytes`: the operands are single bytes.
  void op(bool wide, unsigned opcode, unsigned reg, const Rm& rm, bool bytes = false, unsigned prefix = 0) {
    if (prefix) byte(prefix);
    const unsigned rex = (wide ? 8 : 0) | (reg >= 8 ? 4 : 0) | (rm.memory && rm.index != None && rm.index >= 8 ? 2 : 0) | (rm.base >= 8 ? 1 : 0);
    if (rex || (bytes && (reg >= 4 || (!rm.memory && rm.base >= 4)))) byte(0x40 | rex);
    if (opcode >= 0x100) byte(0x0f);
    byte(opcode);
    modrm(reg, rm);
  }
  void modrm(unsigned reg, const Rm& rm) {
    const unsigned middle = (reg & 7) << 3, base = rm.base & 7;
    if (!rm.memory) return byte(0xc0 | middle | base);
    const unsigned mode = rm.by == 0 && base != 5 ? 0 : rm.by == static_cast<s8>(rm.by) ? 0x40 : 0x80;
    if (rm.index == None && base != 4) byte(mode | middle | base);
    else { byte(mode | middle | 4); byte(rm.scale << 6 | (rm.index == None ? 4 : rm.index & 7) << 3 | base); }
    if (mode == 0x40) byte(static_cast<unsigned>(rm.by)); else if (mode) raw(rm.by);
  }
  void move(Reg to, const Rm& from, bool wide = true) { op(wide, 0x8b, to, from); }
  void move(const Rm& to, Reg from) { op(true, 0x89, from, to); }
  void constant(Reg to, u64 value) {
    if (value <= 0xffffffffu) { if (to >= 8) byte(0x41); byte(0xb8 | (to & 7)); return raw(static_cast<u32>(value)); }
    if (fits(value)) { op(true, 0xc7, 0, in(to)); return raw(static_cast<s32>(value)); }
    byte(to >= 8 ? 0x49 : 0x48);
    byte(0xb8 | (to & 7));
    raw(value);
  }
  // add 0, or 1, and 4, sub 5, xor 6, cmp 7
  void alu(unsigned which, bool wide, Reg to, const Rm& from) { op(wide, which * 8 + 3, to, from); }
  void alu(unsigned which, bool wide, const Rm& to, s32 value) {
    const bool small = value == static_cast<s8>(value);
    op(wide, small ? 0x83 : 0x81, which, to);
    if (small) byte(static_cast<unsigned>(value)); else raw(value);
  }
  void push(Reg reg) { if (reg >= 8) byte(0x41); byte(0x50 | (reg & 7)); }
  void pop(Reg reg) { if (reg >= 8) byte(0x41); byte(0x58 | (reg & 7)); }
  void call(const void* function) { constant(RAX, reinterpret_cast<u64>(function)); op(false, 0xff, 2, in(RAX)); }
  // Jumps over a few instructions: give the place to land().
  std::size_t hop(int condition) { byte(condition < 0 ? 0xeb : 0x70 | condition); byte(0); return out.size(); }
  void land(std::size_t from) { out[from - 1] = static_cast<u8>(out.size() - from); }
};

// The offsets compiled code finds things at.
#ifdef __clang__
#pragma clang diagnostic ignored "-Winvalid-offsetof"
#endif
constexpr s32 kInstance = offsetof(Machine, instance), kMemory = offsetof(Machine, mem), kSize = offsetof(Machine, size), kAcc = offsetof(Machine, acc),
              kInterrupted = offsetof(Machine, interrupted), kCells = offsetof(Instance, cell);
static_assert(sizeof(std::atomic<bool>) == 1);

// What a module's code needs as long as it can run.
struct Compiled {
  std::size_t at = kRegion, size = 0;
  std::vector<std::unique_ptr<u64[]>> data; // jump tables, and the operations done by handlers
  ~Compiled() { if (at != kRegion) region.give(at, size); }
};

constexpr Reg kFrame = RBX, kMem = R15;                                         // the function's slots; the memory's bytes
constexpr std::array kPool{RSI, RDI, R8, R9, R10, R11, RBP, R12, R13, R14};     // for slots; rax, rcx and rdx are for passing use
constexpr s32 kMachineAt = 0, kSizeAt = 8, kKeptAt = 16;                        // on the stack: the machine, the memory's size, room for the accumulator

class Translator {
public:
  Translator(const Shapes& shapes, const Code& code, Compiled& made) : shapes_(shapes), code_(code), words_(code.words), made_(made) {}

  // False: better interpreted.
  bool run() {
    if (!decode()) return false;
    weigh();
    if (!native::everything && handled_ * 10 > all_) return false;
    follow();
    prologue();
    for (now_ = 0; now_ < items_.size(); ++now_) {
      where_[now_] = static_cast<u32>(x_.out.size());
      emit(*items_[now_].shape);
    }
    for (std::size_t i = 0; i < slow_.size(); ++i) { now_ = slow_[i].item; here(slow_[i].from); store_each(); }
    epilogue();
    for (const Patch& patch : jumps_) put(patch.at, static_cast<s32>(where_[patch.item]) - static_cast<s32>(patch.at + 4));
    return true;
  }
  std::vector<u8>& bytes() { return x_.out; }
  // The jump tables hold addresses, known once the code has its place.
  void place(const u8* code) const { for (const auto& [table, targets] : tables_) for (std::size_t i = 0; i < targets.size(); ++i) table[i] = reinterpret_cast<u64>(code + where_[targets[i]]); }

private:
  struct Item { u32 at; const Shape* shape; };
  struct Patch { std::size_t at; u32 item; };
  struct Slow { std::size_t from; u32 item; };
  // Where a value is: a register, memory, or known.
  struct Place { Rm rm; bool known = false; Bits value = 0; bool is(Reg reg) const { return !known && !rm.memory && rm.base == reg; } bool held() const { return !known && !rm.memory; } };

  // ---- the code as a list ----
  const Operands& operands() const { return *reinterpret_cast<const Operands*>(&words_[items_[now_].at + 1]); }
  template <class T> static T part(const Word& word) { T out; std::memcpy(&out, &word, sizeof out); return out; }
  Word word(u32 i) const { return words_[items_[now_].at + i]; }
  u32 target(const Item& item, s64 by) const { return index_[static_cast<std::size_t>(item.at + by)]; }
  static u32 length(const Shape& shape, Word second) {
    if (shape.kind == Shape::StoreMany) return 2 + part<Operands>(second).b;
    if (shape.kind == Shape::GoTable) return 3 + static_cast<u32>(part<Jump>(second).by);
    return shape.words;
  }
  bool decode() {
    index_.assign(words_.size() + 1, ~0u);
    for (std::size_t at = 0; at < words_.size();) {
      const auto found = shapes_.find(reinterpret_cast<Handler>(words_[at]));
      if (found == shapes_.end()) return false;
      index_[at] = static_cast<u32>(items_.size());
      items_.push_back({static_cast<u32>(at), &found->second});
      at += length(found->second, at + 1 < words_.size() ? words_[at + 1] : 0);
    }
    where_.resize(items_.size());
    return true;
  }
  template <class Use> void targets(const Item& item, const Use& use) const {
    switch (item.shape->kind) {
      case Shape::Go: case Shape::GoIf: case Shape::TwoBranch: case Shape::TestBranch: return use(target(item, part<Jump>(words_[item.at + 1]).by));
      case Shape::GoTable: for (u32 i = 0, count = static_cast<u32>(part<Jump>(words_[item.at + 1]).by); i <= count; ++i) use(target(item, static_cast<s64>(words_[item.at + 2 + i]))); return;
      default: return;
    }
  }
  // The slots an operation names by itself.
  template <class Use> void slots(const Item& item, const Use& use) const {
    const Shape& shape = *item.shape;
    const Word second = shape.words > 1 ? words_[item.at + 1] : 0;
    const Operands o = part<Operands>(second);
    const auto written = [&] { if (shape.writes) use(o.d); if (shape.writes == 2) use(o.x); };
    switch (shape.kind) {
      case Shape::Two: if (shape.a == Slot) use(o.a); if (shape.b == Slot) use(o.b); return written();
      case Shape::TwoBranch: case Shape::Tests: case Shape::TestBranch: if (shape.a == Slot) use(o.a); if (shape.b == Slot) use(o.b); if (shape.kind == Shape::Tests) written(); return;
      case Shape::One: if (shape.a == Slot) use(o.a); return written();
      case Shape::Read: case Shape::ReadThen:
        if (shape.a == Slot) use(o.a);
        if (shape.address != Plain && shape.b == Slot) use(o.b);
        if (shape.address == Indexed) use(o.x);
        if (shape.kind == Shape::ReadThen) use(static_cast<u16>(words_[item.at + (shape.b == Imm ? 4 : 3)]));
        return written();
      case Shape::Write: if (shape.a == Slot) use(o.a); if (shape.b == Slot) use(o.b); return;
      case Shape::WithImmediate: case Shape::ThenShift: if (shape.a == Slot) use(o.a); use(o.b); return written();
      case Shape::MaskedIndex: if (shape.a == Slot) use(o.a); if (shape.b == Slot) use(o.b); use(o.x); return written();
      case Shape::StoreMany: use(o.a); for (u32 i = 0; i < o.b; ++i) use(static_cast<u32>(words_[item.at + 2 + i] >> 32)); return;
      case Shape::Copy: use(o.a); return use(o.d);
      case Shape::Constant: case Shape::Keep: return use(o.d);
      case Shape::GoIf: case Shape::GoTable: case Shape::ReturnOne: case Shape::GlobalSet: if (shape.a == Slot) use(o.a); return;
      case Shape::Select: use(o.a); use(o.b); if (shape.a == Slot) use(o.x); return written();
      case Shape::GlobalGet: case Shape::MemorySize: return written();
      default: return;
    }
  }
  bool stepped(const Shape& shape) const {
    const auto integer = [](u16 opcode) { return (opcode >= 0x46 && opcode <= 0x5a) || (opcode >= 0x67 && opcode <= 0x8a); };
    switch (shape.kind) {
      case Shape::Step: return true;
      case Shape::Two: case Shape::TwoBranch: return !integer(shape.first);
      case Shape::One: return !(integer(shape.first) && shape.first >= 0x67) && shape.first != 0xac && shape.first != 0xad && !(shape.first >= 0xc0 && shape.first <= 0xc4);
      default: return false;
    }
  }
  // Which slots get a register: the most used ones, where a loop inside another counts for more.
  void weigh() {
    std::vector<s32> depth(items_.size() + 1);
    std::unordered_map<u32, u32> loops; // first item, last
    for (u32 i = 0; i < items_.size(); ++i) targets(items_[i], [&](u32 to) { if (to <= i) loops[to] = i; });
    for (const auto& [from, to] : loops) { ++depth[from]; --depth[to + 1]; }
    std::vector<double> uses(code_.frame);
    s32 deep = 0;
    for (u32 i = 0; i < items_.size(); ++i) {
      deep += depth[i];
      const double weight = static_cast<double>(u64{1} << std::min(deep * 3, 30));
      all_ += weight;
      if (stepped(*items_[i].shape)) handled_ += weight;
      slots(items_[i], [&](u32 slot) { uses[slot] += weight; });
    }
    std::vector<u32> best;
    for (u32 slot = 0; slot < uses.size(); ++slot) if (uses[slot] >= 2) best.push_back(slot);
    const std::size_t count = std::min(best.size(), kPool.size());
    std::partial_sort(best.begin(), best.begin() + static_cast<std::ptrdiff_t>(count), best.end(), [&](u32 a, u32 b) { return uses[a] != uses[b] ? uses[a] > uses[b] : a < b; });
    registers_.assign(code_.frame, None);
    for (std::size_t i = 0; i < count; ++i) { registers_[best[i]] = kPool[i]; kept_.push_back({best[i], kPool[i]}); }
  }
  static bool takes_accumulator(const Shape& shape) {
    switch (shape.kind) {
      case Shape::Two: case Shape::TwoBranch: case Shape::Write: return shape.a == Acc || shape.b == Acc;
      case Shape::Read: case Shape::ReadThen: return shape.a == Acc || (shape.address != Plain && shape.b == Acc);
      case Shape::Step: return true; // the handler hands on what it was given
      default: return shape.a == Acc;
    }
  }
  static bool gives_accumulator(const Shape& shape) {
    switch (shape.kind) {
      case Shape::Two: case Shape::One: case Shape::Read: case Shape::WithImmediate: case Shape::ThenShift: case Shape::MaskedIndex: case Shape::Tests: case Shape::ReadThen:
      case Shape::Select: case Shape::GlobalGet: case Shape::MemorySize: return true;
      case Shape::Call: case Shape::CallIndirect: return true; // nothing reads the old one after a call
      default: return false;
    }
  }
  // After which operations something still reads the accumulator.
  void follow() {
    std::vector<bool> before(items_.size() + 1);
    wanted_.assign(items_.size(), false);
    for (bool changed = true; changed;) {
      changed = false;
      for (u32 i = static_cast<u32>(items_.size()); i--;) {
        const Shape& shape = *items_[i].shape;
        bool after = false;
        targets(items_[i], [&](u32 to) { after = after || before[to]; });
        const bool ends = shape.kind == Shape::Go || shape.kind == Shape::GoTable || shape.kind == Shape::Unreachable || (shape.kind >= Shape::ReturnNone && shape.kind <= Shape::ReturnMany);
        if (!ends) after = after || before[i + 1];
        wanted_[i] = after;
        const bool now = takes_accumulator(shape) || (after && !gives_accumulator(shape));
        if (now != before[i]) { before[i] = now; changed = true; }
      }
    }
  }

  // ---- values ----
  Place slot(u32 slot) const { const Reg reg = registers_[slot]; return {.rm = reg == None ? at(kFrame, static_cast<s32>(slot * 8)) : in(reg)}; }
  Place operand(u8 form, u32 number, u32 immediate = 2) const {
    if (form == Acc) return {.rm = in(RAX)};
    if (form == Imm) return {.known = true, .value = word(immediate)};
    return slot(number);
  }
  static Place held(Reg reg) { return {.rm = in(reg)}; }
  static Place known(Bits value) { return {.known = true, .value = value}; }
  void load(Reg to, const Place& from, bool wide = true) {
    if (from.known) return x_.constant(to, wide ? from.value : static_cast<u32>(from.value));
    if (!from.is(to)) x_.move(to, from.rm, wide);
  }
  // An i32 whose upper half is zero, as an address needs it.
  void extended(Reg to, const Place& from) { if (from.known) x_.constant(to, static_cast<u32>(from.value)); else x_.move(to, from.rm, false); }
  void save(const Place& to, const Place& from, Reg by = RDX) {
    if (to.held()) return load(to.rm.base, from);
    if (from.known && fits(from.value)) { x_.op(true, 0xc7, 0, to.rm); return x_.raw(static_cast<s32>(from.value)); }
    if (!from.held()) { load(by, from); return x_.move(to.rm, by); }
    x_.move(to.rm, from.rm.base);
  }
  // The register an operation's result is made in.
  Reg goal() const { const Shape& shape = *items_[now_].shape; if (!shape.writes) return RAX; const Reg reg = registers_[operands().d]; return reg == None ? RAX : reg; }
  // The result, in `from`, goes where the operation wants it.
  void finish(Reg from) {
    const Shape& shape = *items_[now_].shape;
    if (shape.writes) save(slot(operands().d), held(from));
    if (shape.writes == 2) save(slot(operands().x), held(from));
    if (wanted_[now_] && from != RAX) x_.move(RAX, in(from));
  }

  // ---- arithmetic ----
  // The specification's order, from add on: 0 add, 1 sub, 2 mul, 3 to 6 divide, 7 and, 8 or, 9 xor, 10 shl, 11 shr_s, 12 shr_u, 13 rotl, 14 rotr.
  // Gives a op b in `to`. Only rcx and rdx are lost; a may be rcx, except for shifts.
  void combine(unsigned which, bool wide, Reg to, Place a, Place b) {
    if (which >= 10) return shift(which, wide, to, a, b);
    if (b.is(to) && !a.is(to)) {
      if (which != 1) std::swap(a, b);
      else { x_.move(RDX, in(to)); b = held(RDX); }
    }
    if (b.known && !wide) b.value = static_cast<u64>(static_cast<s64>(static_cast<s32>(static_cast<u32>(b.value))));
    if (b.known && !fits(b.value)) { x_.constant(RDX, b.value); b = held(RDX); }
    const s32 value = static_cast<s32>(b.value);
    if (which == 2) {
      if (b.known) { x_.op(wide, 0x69, to, a.rm); return x_.raw(value); }
      load(to, a, wide);
      return x_.op(wide, 0x1af, to, b.rm);
    }
    if (b.known && which <= 1 && a.held() && !a.is(to) && value != std::numeric_limits<s32>::min()) return x_.op(wide, 0x8d, to, at(a.rm.base, which ? -value : value));
    load(to, a, wide);
    static constexpr u8 kAlu[] = {0, 5, 0, 0, 0, 0, 0, 4, 1, 6};
    if (b.known) x_.alu(kAlu[which], wide, in(to), value); else x_.alu(kAlu[which], wide, to, b.rm);
  }
  void shift(unsigned which, bool wide, Reg to, const Place& a, const Place& b) {
    static constexpr u8 kShift[] = {4, 7, 5, 0, 1}; // shl, sar, shr, rol, ror
    if (b.known) {
      load(to, a, wide);
      x_.op(wide, 0xc1, kShift[which - 10], in(to));
      return x_.byte(static_cast<unsigned>(b.value) & (wide ? 63 : 31));
    }
    load(RCX, b, false);
    load(to, a, wide);
    x_.op(wide, 0xd3, kShift[which - 10], in(to));
  }
  void divide(unsigned which, bool wide, const Place& a, const Place& b) {
    const bool is_signed = which == 3 || which == 5, remainder = which >= 5;
    load(RCX, b, wide);
    load(RAX, a, wide);
    x_.op(wide, 0x85, RCX, in(RCX));
    trap(Trap::DivideByZero, Equal);
    std::size_t done = 0;
    if (is_signed) {
      // The one case the processor has no answer for.
      x_.alu(7, wide, in(RCX), -1);
      const std::size_t usual = x_.hop(NotEqual);
      if (remainder) {
        x_.constant(RDX, 0);
        done = x_.hop(-1);
      } else {
        x_.constant(RDX, wide ? u64{1} << 63 : u64{1} << 31);
        x_.alu(7, wide, RAX, in(RDX));
        trap(Trap::IntegerOverflow, Equal);
      }
      x_.land(usual);
      if (wide) x_.byte(0x48);
      x_.byte(0x99); // the sign goes through rdx
    } else x_.constant(RDX, 0);
    x_.op(wide, 0xf7, is_signed ? 7 : 6, in(RCX));
    if (done) x_.land(done);
    const Reg to = goal();
    load(to, held(remainder ? RDX : RAX));
    finish(to);
  }
  Condition compare(unsigned which, bool wide, Place a, Place b) {
    static constexpr Condition kConditions[] = {Equal, NotEqual, Less, Below, Greater, Above, LessEqual, BelowEqual, GreaterEqual, AboveEqual};
    if (!a.held()) { load(RCX, a, wide); a = held(RCX); }
    if (b.known && !wide) b.value = static_cast<u64>(static_cast<s64>(static_cast<s32>(static_cast<u32>(b.value))));
    if (b.known && !b.value) x_.op(wide, 0x85, a.rm.base, a.rm);
    else if (b.known && fits(b.value)) x_.alu(7, wide, a.rm, static_cast<s32>(b.value));
    else {
      if (b.known) { x_.constant(RDX, b.value); b = held(RDX); }
      x_.alu(7, wide, a.rm.base, b.rm);
    }
    return kConditions[which];
  }
  // Whether a & b has a bit: not equal when it does.
  void compare_bits(bool wide, Place a, Place b) {
    if (!a.held()) { load(RCX, a, wide); a = held(RCX); }
    if (b.known && !wide) b.value = static_cast<u64>(static_cast<s64>(static_cast<s32>(static_cast<u32>(b.value))));
    if (b.known && fits(b.value)) { x_.op(wide, 0xf7, 0, a.rm); return x_.raw(static_cast<s32>(b.value)); }
    if (b.known) { x_.constant(RDX, b.value); b = held(RDX); }
    x_.op(wide, 0x85, a.rm.base, b.rm);
  }
  void outcome(Condition condition) {
    const Reg to = goal();
    x_.op(false, 0x190 | condition, 0, in(to), true);
    x_.op(false, 0x1b6, to, in(to), true);
    finish(to);
  }

  // ---- memory ----
  // Checks an access whose address starts in rcx and ends `end` bytes further, and says where it is. rdx is lost.
  Rm reach(u64 end, u32 size) {
    if (end <= 0x7fffffffu) {
      x_.op(true, 0x8d, RDX, at(RCX, static_cast<s32>(end)));
      x_.alu(7, true, RDX, at(RSP, kSizeAt));
      trap(Trap::MemoryBounds, Above);
      return {.memory = true, .base = kMem, .index = RCX, .by = static_cast<s32>(end - size)};
    }
    x_.constant(RDX, end);
    x_.alu(0, true, RCX, in(RDX));
    x_.alu(7, true, RCX, at(RSP, kSizeAt));
    trap(Trap::MemoryBounds, Above);
    return {.memory = true, .base = kMem, .index = RCX, .by = -static_cast<s32>(size)};
  }
  Rm address(const Shape& shape, u32 size) {
    const Operands o = operands();
    const Place a = operand(shape.a, o.a), b = shape.address == Plain ? Place{} : operand(shape.b, o.b);
    extended(RCX, a);
    if (shape.address != Plain) combine(shape.address == Added ? 0 : 7, false, RCX, held(RCX), b);
    if (shape.address == Indexed) combine(0, false, RCX, held(RCX), slot(o.x));
    return reach(word(shape.b == Imm ? 3 : 2), size);
  }
  static u32 size_of(u16 opcode) {
    static constexpr u8 kLoads[] = {4, 8, 4, 8, 1, 1, 2, 2, 1, 1, 2, 2, 4, 4}, kStores[] = {4, 8, 4, 8, 1, 2, 1, 2, 4};
    return opcode < 0x36 ? kLoads[opcode - 0x28] : kStores[opcode - 0x36];
  }
  void read(u16 opcode, Reg to, const Rm& from) {
    switch (opcode) {
      case 0x29: case 0x2b: return x_.move(to, from);
      case 0x2c: case 0x30: return x_.op(opcode == 0x30, 0x1be, to, from);
      case 0x2d: case 0x31: return x_.op(false, 0x1b6, to, from);
      case 0x2e: case 0x32: return x_.op(opcode == 0x32, 0x1bf, to, from);
      case 0x2f: case 0x33: return x_.op(false, 0x1b7, to, from);
      case 0x34: return x_.op(true, 0x63, to, from);
      default: return x_.move(to, from, false);
    }
  }
  void write(u32 size, const Rm& to, Place value) {
    if (!value.held()) { load(RDX, value); value = held(RDX); }
    if (size == 1) return x_.op(false, 0x88, value.rm.base, to, true);
    x_.op(size == 8, 0x89, value.rm.base, to, false, size == 2 ? 0x66 : 0);
  }
  // Several stores on one address: one check when all of them fit, and only else each its own, which ends in
  // the trap after the ones before it are done.
  void store_many() {
    const Operands o = operands();
    const u32 size = 1u << items_[now_].shape->first;
    u64 last = 0;
    for (u32 i = 0; i < o.b; ++i) last = std::max<u64>(last, static_cast<u32>(word(2 + i)));
    if (last + size > 0x7fffffffu) return store_each();
    extended(RCX, slot(o.a));
    x_.op(true, 0x8d, RDX, at(RCX, static_cast<s32>(last + size)));
    x_.alu(7, true, RDX, at(RSP, kSizeAt));
    slow_.push_back({far(Above), now_});
    for (u32 i = 0; i < o.b; ++i) write(size, {.memory = true, .base = kMem, .index = RCX, .by = static_cast<s32>(static_cast<u32>(word(2 + i)))}, slot(static_cast<u32>(word(2 + i) >> 32)));
  }
  void store_each() {
    const Operands o = operands();
    const u32 size = 1u << items_[now_].shape->first;
    for (u32 i = 0; i < o.b; ++i) {
      extended(RCX, slot(o.a));
      write(size, reach(u64{static_cast<u32>(word(2 + i))} + size, size), slot(static_cast<u32>(word(2 + i) >> 32)));
    }
    if (now_ + 1 < items_.size()) jumps_.push_back({far(-1), now_ + 1});
  }

  // ---- control ----
  void put(std::size_t at, s32 value) { std::memcpy(&x_.out[at], &value, sizeof value); }
  void here(std::size_t from) { put(from, static_cast<s32>(x_.out.size() - from - 4)); }
  // A jump whose distance is filled in later, and where that goes; -1: always taken.
  std::size_t far(int condition) {
    if (condition < 0) x_.byte(0xe9); else { x_.byte(0x0f); x_.byte(0x80 | condition); }
    x_.raw(s32{0});
    return x_.out.size() - 4;
  }
  void trap(Trap kind, int condition) { traps_.push_back({far(condition), static_cast<u32>(kind)}); }
  void look_up() { // whether somebody wants this stopped
    x_.move(RCX, at(RSP, kMachineAt));
    x_.op(false, 0x80, 7, at(RCX, kInterrupted));
    x_.byte(0);
    trap(Trap::Interrupted, NotEqual);
  }
  void go(u32 to, int condition) {
    if (to > now_) return jumps_.push_back({far(condition), to});
    const std::size_t over = condition < 0 ? 0 : x_.hop(opposite(static_cast<Condition>(condition)));
    look_up();
    jumps_.push_back({far(-1), to});
    if (over) x_.land(over);
  }
  u32 destination() const { return target(items_[now_], part<Jump>(word(1)).by); }
  void whether(const Place& value) { // not equal when an i32 is not zero
    if (value.held()) x_.op(false, 0x85, value.rm.base, value.rm);
    else x_.alu(7, false, value.rm, 0);
  }
  void table(const Shape& shape) {
    const Jump jump = part<Jump>(word(1));
    std::vector<u32> all;
    targets(items_[now_], [&](u32 to) { all.push_back(to); });
    if (std::any_of(all.begin(), all.end(), [&](u32 to) { return to <= now_; })) look_up();
    extended(RCX, operand(shape.a, jump.a));
    x_.constant(RDX, static_cast<u32>(jump.by));
    x_.alu(7, false, RCX, in(RDX));
    x_.op(false, 0x147, RCX, in(RDX)); // the last one is for everything above
    u64* const addresses = made_.data.emplace_back(std::make_unique<u64[]>(all.size())).get();
    x_.constant(RDX, reinterpret_cast<u64>(addresses));
    x_.op(false, 0xff, 4, {.memory = true, .base = RDX, .index = RCX, .scale = 3});
    tables_.emplace_back(addresses, std::move(all));
  }
  // The registers' slots go to the frame, for code that reads them there, and come back.
  void spill() { for (const auto& [slot, reg] : kept_) x_.move(at(kFrame, static_cast<s32>(slot * 8)), reg); }
  void reload() { for (const auto& [slot, reg] : kept_) x_.move(reg, at(kFrame, static_cast<s32>(slot * 8))); }
  // The memory may have moved and grown; rcx has the machine.
  void memory_again() {
    x_.move(kMem, at(RCX, kMemory));
    x_.move(RDX, at(RCX, kSize));
    x_.move(at(RSP, kSizeAt), RDX);
  }
  void after_call() {
    x_.op(false, 0x85, RAX, in(RAX));
    leaves_.push_back(far(NotEqual));
    x_.move(RCX, at(RSP, kMachineAt));
    memory_again();
    reload();
  }
  // The handler does it: on the frame, with the accumulator, and then a stop.
  void step(Handler handler, u32 words) {
    u64* const copy = made_.data.emplace_back(std::make_unique<u64[]>(words + 1)).get();
    for (u32 i = 1; i < words; ++i) copy[i] = word(i);
    copy[0] = reinterpret_cast<u64>(handler);
    copy[words] = reinterpret_cast<u64>(static_cast<Handler>(run_stop));
    spill();
    x_.constant(RDI, reinterpret_cast<u64>(copy));
    x_.move(RSI, in(kFrame));
    x_.move(RDX, in(kMem));
    x_.move(RCX, at(RSP, kSizeAt));
    x_.move(R8, at(RSP, kMachineAt));
    x_.move(R9, in(RAX));
    x_.call(reinterpret_cast<const void*>(handler));
    x_.alu(7, false, in(RAX), static_cast<s32>(Trap::Done));
    leaves_.push_back(far(NotEqual));
    x_.move(RCX, at(RSP, kMachineAt));
    x_.move(RAX, at(RCX, kAcc));
    memory_again();
    reload();
  }
  void cell(Word index) { // rcx: where a global's value is
    x_.move(RCX, at(RSP, kMachineAt));
    x_.move(RCX, at(RCX, kInstance));
    x_.move(RCX, at(RCX, kCells));
    x_.move(RCX, at(RCX, static_cast<s32>(index * 8)));
  }

  void prologue() {
    for (const Reg reg : {RBX, RBP, R12, R13, R14, R15})
      if (reg == kFrame || reg == kMem || std::any_of(kept_.begin(), kept_.end(), [&](const auto& item) { return item.second == reg; })) saved_.push_back(reg);
    for (const Reg reg : saved_) x_.push(reg);
    room_ = saved_.size() % 2 ? 32 : 24; // calls want the stack at a multiple of 16, and this one's return address is on it
    x_.alu(5, true, in(RSP), room_);
    x_.move(at(RSP, kMachineAt), RDI);
    x_.move(at(RSP, kSizeAt), RCX);
    x_.move(kFrame, in(RSI));
    x_.move(kMem, in(RDX));
    for (const auto& [slot, reg] : kept_) if (slot < code_.params + code_.locals) x_.move(reg, at(kFrame, static_cast<s32>(slot * 8)));
  }
  void epilogue() {
    for (const std::size_t from : returns_) here(from);
    x_.constant(RAX, 0);
    const std::size_t leave = x_.out.size(); // with what eax says
    for (const std::size_t from : leaves_) here(from);
    x_.alu(0, true, in(RSP), room_);
    for (std::size_t i = saved_.size(); i--;) x_.pop(saved_[i]);
    x_.byte(0xc3);
    for (u32 kind = 0; kind <= static_cast<u32>(Trap::Host); ++kind) {
      bool any = false;
      for (const Patch& patch : traps_) if (patch.item == kind) { here(patch.at); any = true; }
      if (!any) continue;
      x_.constant(RAX, kind);
      const std::size_t from = far(-1);
      put(from, static_cast<s32>(leave) - static_cast<s32>(from + 4));
    }
  }

  void emit(const Shape& shape) {
    if (stepped(shape)) {
      if (shape.kind != Shape::TwoBranch) return step(reinterpret_cast<Handler>(words_[items_[now_].at]), length(shape, word(1)));
      // A comparison of floats and its jump: the accumulator is what it was before.
      x_.move(at(RSP, kKeptAt), RAX);
      step(shape.plain, shape.words);
      x_.move(RCX, in(RAX));
      x_.move(RAX, at(RSP, kKeptAt));
      whether(held(RCX));
      return go(destination(), shape.when ? NotEqual : Equal);
    }
    const Operands o = shape.words > 1 ? operands() : Operands{};
    switch (shape.kind) {
      case Shape::Two: {
        const Place a = operand(shape.a, o.a), b = operand(shape.b, o.b);
        const bool wide = shape.first >= 0x7c || (shape.first >= 0x51 && shape.first <= 0x5a);
        if (shape.first <= 0x5a) return outcome(compare(shape.first - (wide ? 0x51 : 0x46), wide, a, b));
        const unsigned which = shape.first - (wide ? 0x7c : 0x6a);
        if (which >= 3 && which <= 6) return divide(which, wide, a, b);
        const Reg to = goal();
        combine(which, wide, to, a, b);
        return finish(to);
      }
      case Shape::TwoBranch: {
        const bool wide = shape.first >= 0x51;
        const Condition condition = compare(shape.first - (wide ? 0x51 : 0x46), wide, operand(shape.a, o.a), operand(shape.b, o.b));
        return go(destination(), shape.when ? condition : opposite(condition));
      }
      case Shape::One: {
        const Reg to = goal();
        const Rm a = operand(shape.a, o.a).rm;
        switch (shape.first) {
          case 0x67: case 0x79: x_.op(shape.first == 0x79, 0x1bd, to, a, false, 0xf3); break;
          case 0x68: case 0x7a: x_.op(shape.first == 0x7a, 0x1bc, to, a, false, 0xf3); break;
          case 0x69: case 0x7b: x_.op(shape.first == 0x7b, 0x1b8, to, a, false, 0xf3); break;
          case 0xac: case 0xc4: x_.op(true, 0x63, to, a); break;
          case 0xad: x_.move(to, a, false); break;
          case 0xc0: case 0xc2: x_.op(shape.first == 0xc2, 0x1be, to, a, true); break;
          default: x_.op(shape.first == 0xc3, 0x1bf, to, a); break;
        }
        return finish(to);
      }
      case Shape::Read: {
        const Rm from = address(shape, size_of(shape.first));
        const Reg to = goal();
        read(shape.first, to, from);
        return finish(to);
      }
      case Shape::ReadThen: {
        const Place other = slot(static_cast<u16>(word(shape.b == Imm ? 4 : 3))), value{.rm = address(shape, shape.wide ? 8 : 4)};
        const unsigned which = shape.second - (shape.wide ? 0x7c : 0x6a);
        const Reg to = goal();
        // The value is an operand where it is, except when it is what something is taken from.
        if (which == 1 && !shape.reversed) { x_.move(RCX, value.rm, shape.wide); combine(which, shape.wide, to, held(RCX), other); }
        else combine(which, shape.wide, to, other, value);
        return finish(to);
      }
      case Shape::Write: {
        const u32 size = size_of(shape.first);
        extended(RCX, operand(shape.a, o.a));
        return write(size, reach(word(2), size), operand(shape.b, o.b));
      }
      case Shape::WithImmediate: {
        const unsigned base = shape.wide ? 0x7c : 0x6a, second = shape.second - base;
        const Place other = slot(o.b);
        const Reg to = goal(), half = other.is(to) || (shape.reversed && second == 1) ? RAX : to;
        combine(shape.first - base, shape.wide, half, operand(shape.a, o.a), known(word(2)));
        if (shape.reversed) combine(second, shape.wide, to, other, held(half)); else combine(second, shape.wide, to, held(half), other);
        return finish(to);
      }
      case Shape::ThenShift: {
        const unsigned base = shape.wide ? 0x7c : 0x6a;
        const Reg to = goal();
        combine(shape.first - base, shape.wide, to, operand(shape.a, o.a), slot(o.b));
        combine(shape.second - base, shape.wide, to, held(to), known(word(2)));
        return finish(to);
      }
      case Shape::MaskedIndex: {
        const Reg to = goal();
        combine(7, false, RCX, operand(shape.a, o.a), operand(shape.b, o.b));
        combine(0, false, to, held(RCX), slot(o.x));
        return finish(to);
      }
      case Shape::Tests: compare_bits(shape.wide, operand(shape.a, o.a), operand(shape.b, o.b)); return outcome(shape.nonzero ? NotEqual : Equal);
      case Shape::TestBranch:
        compare_bits(shape.wide, operand(shape.a, o.a), operand(shape.b, o.b));
        return go(destination(), shape.nonzero == bool(shape.when) ? NotEqual : Equal);
      case Shape::StoreMany: return store_many();
      case Shape::Copy: return save(slot(o.d), slot(o.a));
      case Shape::Constant: return save(slot(o.d), known(word(2)));
      case Shape::Keep: return save(slot(o.d), held(RAX));
      case Shape::Go: return go(destination(), -1);
      case Shape::GoIf: whether(operand(shape.a, o.a)); return go(destination(), shape.when ? NotEqual : Equal);
      case Shape::GoTable: return table(shape);
      case Shape::ReturnNone: return returns_.push_back(far(-1));
      case Shape::ReturnOne: save({.rm = at(kFrame, 0)}, operand(shape.a, o.a)); return returns_.push_back(far(-1));
      case Shape::ReturnMany: {
        const Jump jump = part<Jump>(word(1));
        for (s32 i = 0; i < jump.by; ++i) save({.rm = at(kFrame, i * 8)}, slot(static_cast<u32>(jump.a + i)));
        return returns_.push_back(far(-1));
      }
      case Shape::Call: case Shape::CallIndirect: {
        const Jump jump = part<Jump>(word(1));
        const bool indirect = shape.kind == Shape::CallIndirect;
        spill();
        x_.move(RDI, at(RSP, kMachineAt));
        x_.op(true, 0x8d, RSI, at(kFrame, jump.a * 8));
        if (indirect) {
          x_.move(RDX, at(kFrame, jump.b * 8), false);
          x_.constant(RCX, u64{static_cast<u32>(jump.by)} << 32 | static_cast<u32>(word(2)));
        } else x_.constant(RDX, static_cast<u32>(jump.by));
        x_.call(indirect ? reinterpret_cast<const void*>(&call_indirect_from_native) : reinterpret_cast<const void*>(&call_from_native));
        return after_call();
      }
      case Shape::Select: {
        load(RCX, slot(o.b));
        whether(operand(shape.a, o.x));
        x_.op(true, 0x145, RCX, slot(o.a).rm);
        const Reg to = goal();
        x_.move(to, in(RCX));
        return finish(to);
      }
      case Shape::GlobalGet: { cell(word(2)); const Reg to = goal(); x_.move(to, at(RCX, 0)); return finish(to); }
      case Shape::GlobalSet: cell(word(2)); return save({.rm = at(RCX, 0)}, operand(shape.a, o.a));
      case Shape::MemorySize: {
        const Reg to = goal();
        x_.move(to, at(RSP, kSizeAt));
        x_.op(true, 0xc1, 5, in(to));
        x_.byte(std::countr_zero(kPageBytes));
        return finish(to);
      }
      case Shape::Unreachable: return trap(Trap::Unreachable, -1);
      default: return;
    }
  }

  const Shapes& shapes_;
  const Code& code_;
  const std::vector<Word>& words_;
  Compiled& made_;
  Assembler x_;
  std::vector<Item> items_;
  std::vector<u32> index_, where_; // of each word its item; of each item its first byte
  std::vector<Reg> registers_, saved_;
  std::vector<std::pair<u32, Reg>> kept_; // the slots with a register
  std::vector<bool> wanted_;
  std::vector<Patch> jumps_, traps_;      // to an item; to a trap
  std::vector<Slow> slow_;
  std::vector<std::size_t> returns_, leaves_;
  std::vector<std::pair<u64*, std::vector<u32>>> tables_;
  double all_ = 0, handled_ = 0;
  s32 room_ = 0;
  u32 now_ = 0;
};
}

namespace native {
void translate(Module& module) {
  if (!ready) return;
  static const Shapes shapes = describe();
  auto made = std::make_shared<Compiled>();
  std::vector<std::pair<Code*, std::unique_ptr<Translator>>> all;
  std::size_t size = 0;
  for (Code& code : module.codes) {
    auto one = std::make_unique<Translator>(shapes, code, *made);
    if (!one->run()) continue;
    size += (one->bytes().size() + 15) & ~std::size_t{15};
    all.emplace_back(&code, std::move(one));
    if (size > kRegion) return;
  }
  if (!size || (made->at = region.take(made->size = size)) == kRegion) return;
  std::size_t at = made->at;
  for (const auto& [code, one] : all) {
    const std::vector<u8>& bytes = one->bytes();
    std::memcpy(region.write + at, bytes.data(), bytes.size());
    one->place(region.run + at);
    code->native = reinterpret_cast<Code::Native>(region.run + at);
    at += (bytes.size() + 15) & ~std::size_t{15};
  }
  serialize();
  module.native = std::move(made);
}
}
}
