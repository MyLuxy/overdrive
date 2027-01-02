// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#include "wasm_ops.hpp"
#include <algorithm>
#include <bit>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <new>
#include <utility>
#ifndef _WIN32
#include <sys/mman.h>
#endif

namespace wasm {
namespace {
using u8 = std::uint8_t; using u16 = std::uint16_t; using u32 = std::uint32_t; using u64 = std::uint64_t;
using s8 = std::int8_t; using s16 = std::int16_t; using s32 = std::int32_t; using s64 = std::int64_t;

// Every handler ends in a jump to the next one, never a call: the C++ stack does not grow with the code.
#define GO(at) do { pc = (at); [[clang::musttail]] return reinterpret_cast<Handler>(*pc)(pc, fp, mem, size, m, acc); } while (0)
#define NEXT(words) GO(pc + (words))
#define TRAP(what) return Trap::what
#define UNLIKELY(x) __builtin_expect(!!(x), 0)

template <class T> [[gnu::always_inline]] inline T take(const void* from) { T out; std::memcpy(&out, from, sizeof out); return out; }
template <class T> [[gnu::always_inline]] inline void put(void* to, T value) { std::memcpy(to, &value, sizeof value); }

template <class T> [[gnu::always_inline]] inline T as(Bits bits) {
  if constexpr (std::is_same_v<T, float>) return std::bit_cast<float>(static_cast<u32>(bits));
  else if constexpr (std::is_same_v<T, double>) return std::bit_cast<double>(bits);
  else return static_cast<T>(bits);
}
template <class T> [[gnu::always_inline]] inline Bits bits(T value) {
  if constexpr (std::is_same_v<T, float>) return std::bit_cast<u32>(value);
  else if constexpr (std::is_same_v<T, double>) return std::bit_cast<u64>(value);
  else if constexpr (std::is_same_v<T, bool>) return value;
  else return static_cast<std::make_unsigned_t<T>>(value); // an i32 is zero-extended
}
template <class T> constexpr Type type_of() {
  if constexpr (std::is_same_v<T, float>) return Type::F32;
  else if constexpr (std::is_same_v<T, double>) return Type::F64;
  else return sizeof(T) == 8 ? Type::I64 : Type::I32; // comparisons give a bool, which is an i32
}

// The slots an operation names, each read by itself: that is less work than taking one word apart.
struct Slots {
  const Word* pc;
  template <int At> [[gnu::always_inline]] u16 read() const { return take<u16>(reinterpret_cast<const char*>(pc + 1) + 2 * At); }
  [[gnu::always_inline]] u16 a() const { return read<0>(); }
  [[gnu::always_inline]] u16 b() const { return read<1>(); }
  [[gnu::always_inline]] u16 d() const { return read<2>(); }
  [[gnu::always_inline]] u16 x() const { return read<3>(); }
  [[gnu::always_inline]] std::int32_t by() const { return take<std::int32_t>(reinterpret_cast<const char*>(pc + 1) + 4); } // Jump's
};
template <int F> [[gnu::always_inline]] inline Bits operand(u16 slot, const Word* immediate, const Bits* fp, Bits acc) {
  if constexpr (F == Slot) return fp[slot];
  else if constexpr (F == Acc) return acc;
  else return *immediate;
}

// ---- numbers ----
#define FN2(name, expression) struct name { template <class T> [[gnu::always_inline]] auto operator()(T a, T b) const { return expression; } }
#define FN1(name, expression) struct name { template <class T> [[gnu::always_inline]] auto operator()(T a) const { return expression; } }
FN2(Eq, a == b); FN2(Ne, a != b); FN2(Lt, a < b); FN2(Gt, a > b); FN2(Le, a <= b); FN2(Ge, a >= b);
FN2(Add, static_cast<T>(a + b)); FN2(Sub, static_cast<T>(a - b)); FN2(Mul, static_cast<T>(a * b)); FN2(FDiv, a / b);
FN2(And, static_cast<T>(a & b)); FN2(Or, static_cast<T>(a | b)); FN2(Xor, static_cast<T>(a ^ b));
FN2(Shl, static_cast<T>(a << (b & (sizeof(T) * 8 - 1)))); FN2(Shr, static_cast<T>(a >> (b & T(sizeof(T) * 8 - 1))));
FN2(Rotl, std::rotl(a, static_cast<int>(b & (sizeof(T) * 8 - 1)))); FN2(Rotr, std::rotr(a, static_cast<int>(b & (sizeof(T) * 8 - 1))));
struct Div { template <class T> bool operator()(T a, T b, T& out) const {
  if constexpr (std::is_signed_v<T>) if (b == -1 && a == std::numeric_limits<T>::min()) return false;
  out = a / b;
  return true;
} };
struct Rem { template <class T> bool operator()(T a, T b, T& out) const {
  if constexpr (std::is_signed_v<T>) if (b == -1) { out = 0; return true; }
  out = a % b;
  return true;
} };
struct Min { template <class T> T operator()(T a, T b) const {
  if (std::isnan(a) || std::isnan(b)) return a + b;
  if (a == b) return std::signbit(a) ? a : b;
  return a < b ? a : b;
} };
struct Max { template <class T> T operator()(T a, T b) const {
  if (std::isnan(a) || std::isnan(b)) return a + b;
  if (a == b) return std::signbit(a) ? b : a;
  return a > b ? a : b;
} };
FN1(Clz, static_cast<T>(std::countl_zero(a))); FN1(Ctz, static_cast<T>(std::countr_zero(a))); FN1(Popcnt, static_cast<T>(std::popcount(a)));
FN1(Eqz, a == 0); FN1(Ceil, std::ceil(a)); FN1(Floor, std::floor(a)); FN1(Trunc, std::trunc(a)); FN1(Nearest, std::nearbyint(a)); FN1(Sqrt, std::sqrt(a));
template <class To> struct Convert { template <class T> To operator()(T a) const { return static_cast<To>(a); } };
// The sign is a bit like any other: these three never touch a NaN's payload.
template <class U> constexpr U kSign = U(1) << (sizeof(U) * 8 - 1);
FN1(Abs, static_cast<T>(a & ~kSign<T>)); FN1(Neg, static_cast<T>(a ^ kSign<T>)); FN2(Copysign, static_cast<T>((a & ~kSign<T>) | (b & kSign<T>)));
// The same as Shr, under a name that says its operands are signed.
struct SignedShr : Shr {};
struct SignedFirst { template <class T> [[gnu::always_inline]] T operator()(T a, T b) const { return static_cast<T>(Shr{}(static_cast<std::make_signed_t<T>>(a), static_cast<std::make_signed_t<T>>(b))); } };

template <class T, class Out, class Fn, int A, int B, int D> WASM_ABI Trap run_binary(WASM_ARGS) {
  const Slots at{pc};
  acc = bits<Out>(Fn{}(as<T>(operand<A>(at.a(), pc + 2, fp, acc)), as<T>(operand<B>(at.b(), pc + 2, fp, acc))));
  if constexpr (D) fp[at.d()] = acc;
  if constexpr (D == 2) fp[at.x()] = acc;
  NEXT(B == Imm ? 3 : 2);
}
template <class T, class Fn, int A, int B, int D> WASM_ABI Trap run_divide(WASM_ARGS) {
  const Slots at{pc};
  const T a = as<T>(operand<A>(at.a(), pc + 2, fp, acc)), b = as<T>(operand<B>(at.b(), pc + 2, fp, acc));
  if (UNLIKELY(!b)) TRAP(DivideByZero);
  T out;
  if (UNLIKELY(!Fn{}(a, b, out))) TRAP(IntegerOverflow);
  acc = bits<T>(out);
  if constexpr (D) fp[at.d()] = acc;
  if constexpr (D == 2) fp[at.x()] = acc;
  NEXT(B == Imm ? 3 : 2);
}
#define JUMP(by) do { \
    const std::int32_t distance = (by); \
    if (distance <= 0 && UNLIKELY(m->interrupted.load(std::memory_order_relaxed))) TRAP(Interrupted); \
    NEXT(distance); \
  } while (0)
template <class T, class Fn, int A, int B, int When> WASM_ABI Trap run_branch(WASM_ARGS) {
  const Slots at{pc};
  if (Fn{}(as<T>(operand<A>(at.a(), pc + 2, fp, acc)), as<T>(operand<B>(at.b(), pc + 2, fp, acc))) == bool(When)) JUMP(at.by());
  NEXT(B == Imm ? 3 : 2);
}
template <class T, class First, class Second, bool Reversed, int A, int D> WASM_ABI Trap run_with_immediate(WASM_ARGS) {
  const Slots at{pc};
  const T first = First{}(as<T>(operand<A>(at.a(), nullptr, fp, acc)), as<T>(pc[2])), other = as<T>(fp[at.b()]);
  acc = bits<T>(Reversed ? Second{}(other, first) : Second{}(first, other));
  if constexpr (D) fp[at.d()] = acc;
  NEXT(3);
}
template <class T, class First, class Second, int A, int D> WASM_ABI Trap run_then_shift(WASM_ARGS) {
  using Shifted = std::conditional_t<std::is_same_v<Second, SignedShr>, std::make_signed_t<T>, T>;
  const Slots at{pc};
  acc = bits<Shifted>(Second{}(static_cast<Shifted>(First{}(as<T>(operand<A>(at.a(), nullptr, fp, acc)), as<T>(fp[at.b()]))), as<Shifted>(pc[2])));
  if constexpr (D) fp[at.d()] = acc;
  if constexpr (D == 2) fp[at.x()] = acc;
  NEXT(3);
}
template <int A, int B, int D> WASM_ABI Trap run_masked_index(WASM_ARGS) {
  const Slots at{pc};
  acc = static_cast<u32>((operand<A>(at.a(), nullptr, fp, acc) & operand<B>(at.b(), pc + 2, fp, acc)) + fp[at.x()]);
  if constexpr (D) fp[at.d()] = acc;
  NEXT(B == Imm ? 3 : 2);
}
template <class T, bool Nonzero, int A, int B, int D> WASM_ABI Trap run_test(WASM_ARGS) {
  const Slots at{pc};
  acc = (static_cast<T>(operand<A>(at.a(), nullptr, fp, acc) & operand<B>(at.b(), pc + 2, fp, acc)) != 0) == Nonzero;
  if constexpr (D) fp[at.d()] = acc;
  NEXT(B == Imm ? 3 : 2);
}
template <class T, bool Nonzero, int A, int B, int When> WASM_ABI Trap run_test_branch(WASM_ARGS) {
  const Slots at{pc};
  if (((static_cast<T>(operand<A>(at.a(), nullptr, fp, acc) & operand<B>(at.b(), pc + 2, fp, acc)) != 0) == Nonzero) == bool(When)) JUMP(at.by());
  NEXT(B == Imm ? 3 : 2);
}
template <class T, class Out, class Fn, int A, int D> WASM_ABI Trap run_unary(WASM_ARGS) {
  const Slots at{pc};
  acc = bits<Out>(Fn{}(as<T>(operand<A>(at.a(), nullptr, fp, acc))));
  if constexpr (D) fp[at.d()] = acc;
  NEXT(2);
}
template <class T, class Out, bool Saturate, int A, int D> WASM_ABI Trap run_truncate(WASM_ARGS) {
  const Slots at{pc};
  const T value = as<T>(operand<A>(at.a(), nullptr, fp, acc));
  using Range = std::numeric_limits<Out>;
  // 2^bits is exact in both float types, unlike the largest integer below it.
  const T limit = static_cast<T>(Range::max() / 2 + 1) * T(2), least = static_cast<T>(Range::min());
  Out out;
  if (UNLIKELY(std::isnan(value))) {
    if (!Saturate) TRAP(InvalidConversion);
    out = 0;
  } else if (UNLIKELY(value >= limit)) {
    if (!Saturate) TRAP(IntegerOverflow);
    out = Range::max();
  } else if (UNLIKELY(std::is_signed_v<Out> ? std::trunc(value) < least : value <= T(-1))) {
    if (!Saturate) TRAP(IntegerOverflow);
    out = Range::min();
  } else out = static_cast<Out>(value);
  acc = bits<Out>(out);
  if constexpr (D) fp[at.d()] = acc;
  NEXT(2);
}

// ---- memory ----
// What a load reads, with the offset checked against the memory; false: out of bounds.
template <class T, Address Mode, int A, int B> [[gnu::always_inline]] inline bool fetch(const Word* pc, const Bits* fp, const std::uint8_t* mem, Word size, Bits acc, T& out) {
  const Slots at{pc};
  u32 base = static_cast<u32>(operand<A>(at.a(), nullptr, fp, acc));
  if constexpr (Mode == Added) base += static_cast<u32>(operand<B>(at.b(), pc + 2, fp, acc));
  if constexpr (Mode == Masked || Mode == Indexed) base &= static_cast<u32>(operand<B>(at.b(), pc + 2, fp, acc));
  if constexpr (Mode == Indexed) base += static_cast<u32>(fp[at.x()]);
  const Word end = base + pc[B == Imm ? 3 : 2];
  if (UNLIKELY(end > size)) return false;
  out = take<T>(mem + end - sizeof(T));
  return true;
}
template <class T, class Out, Address Mode, int A, int B, int D> WASM_ABI Trap run_load(WASM_ARGS) {
  T value;
  if (UNLIKELY(!(fetch<T, Mode, A, B>(pc, fp, mem, size, acc, value)))) TRAP(MemoryBounds);
  acc = bits<Out>(static_cast<Out>(value));
  if constexpr (D) fp[Slots{pc}.d()] = acc;
  NEXT(B == Imm ? 4 : 3);
}
template <class T, class Fn, bool Reversed, Address Mode, int A, int B, int D> WASM_ABI Trap run_load_then(WASM_ARGS) {
  T value;
  if (UNLIKELY(!(fetch<T, Mode, A, B>(pc, fp, mem, size, acc, value)))) TRAP(MemoryBounds);
  const T other = as<T>(fp[static_cast<u16>(pc[B == Imm ? 4 : 3])]);
  acc = bits<T>(Reversed ? Fn{}(other, value) : Fn{}(value, other));
  if constexpr (D) fp[Slots{pc}.d()] = acc;
  NEXT(B == Imm ? 5 : 4);
}
template <class T> WASM_ABI Trap run_store_many(WASM_ARGS) {
  const Slots at{pc};
  const Word base = static_cast<u32>(fp[at.a()]);
  const Word* const after = pc + 2 + at.b();
  for (pc += 2; pc != after; ++pc) {
    const Word end = base + take<u32>(pc) + sizeof(T);
    if (UNLIKELY(end > size)) TRAP(MemoryBounds);
    put(mem + end - sizeof(T), static_cast<T>(fp[take<u32>(reinterpret_cast<const char*>(pc) + 4)]));
  }
  GO(pc);
}
template <class T, int A, int V> WASM_ABI Trap run_store(WASM_ARGS) {
  const Slots at{pc};
  const Word end = static_cast<u32>(operand<A>(at.a(), nullptr, fp, acc)) + pc[2];
  if (UNLIKELY(end > size)) TRAP(MemoryBounds);
  put(mem + end - sizeof(T), static_cast<T>(operand<V>(at.b(), nullptr, fp, acc)));
  NEXT(3);
}
#define RELOAD() do { \
    Memory* const now = m->instance ? m->instance->memory.get() : nullptr; \
    mem = now ? now->data : nullptr; size = now ? now->size : 0; \
  } while (0)
template <int D> WASM_ABI Trap run_memory_size(WASM_ARGS) {
  acc = size / kPageBytes;
  if constexpr (D) fp[Slots{pc}.d()] = acc;
  NEXT(2);
}
WASM_ABI Trap run_memory_grow(WASM_ARGS) {
  Bits& value = fp[Slots{pc}.a()];
  value = static_cast<u32>(m->instance->memory->grow(static_cast<u32>(value)));
  RELOAD();
  NEXT(2);
}
bool within(u64 start, u64 count, u64 limit) { return start <= limit && count <= limit - start; }
// Three values from slot a on: destination, source or value, count.
#define THREE() const Slots at{pc}; \
  const u32 to = static_cast<u32>(fp[at.a()]), from = static_cast<u32>(fp[at.a() + 1]), count = static_cast<u32>(fp[at.a() + 2])
WASM_ABI Trap run_memory_copy(WASM_ARGS) {
  THREE();
  if (!within(to, count, size) || !within(from, count, size)) TRAP(MemoryBounds);
  if (count) std::memmove(mem + to, mem + from, count);
  NEXT(2);
}
WASM_ABI Trap run_memory_fill(WASM_ARGS) {
  THREE();
  if (!within(to, count, size)) TRAP(MemoryBounds);
  if (count) std::memset(mem + to, static_cast<int>(from & 0xff), count);
  NEXT(2);
}
Trap init_memory(Instance& instance, u32 index, u32 to, u32 from, u32 count) {
  const auto& bytes = instance.module->data[index].bytes;
  if (!within(from, count, instance.dropped_data[index] ? 0 : bytes.size()) || !within(to, count, instance.memory->size)) TRAP(MemoryBounds);
  if (count) std::memcpy(instance.memory->data + to, bytes.data() + from, count);
  return Trap::None;
}
WASM_ABI Trap run_memory_init(WASM_ARGS) {
  THREE();
  if (const Trap trap = init_memory(*m->instance, static_cast<u32>(at.by()), to, from, count); trap != Trap::None) return trap;
  NEXT(2);
}
WASM_ABI Trap run_data_drop(WASM_ARGS) {
  m->instance->dropped_data[static_cast<u32>(Slots{pc}.by())] = true;
  NEXT(2);
}

// ---- tables ----
Bits evaluate(const Instance& instance, const ConstExpr& value) {
  switch (value.op) {
    case ConstExpr::GlobalGet: return instance.globals[value.index]->value;
    case ConstExpr::RefFunc: return reinterpret_cast<Bits>(instance.functions[value.index]);
    default: return value.value;
  }
}
Trap init_table(Instance& instance, u32 table_index, u32 index, u32 to, u32 from, u32 count) {
  Table& table = *instance.tables[table_index];
  const auto& items = instance.module->elements[index].items;
  if (!within(from, count, instance.dropped_elements[index] ? 0 : items.size()) || !within(to, count, table.items.size())) TRAP(TableBounds);
  for (u32 i = 0; i < count; ++i) table.items[to + i] = evaluate(instance, items[from + i]);
  return Trap::None;
}
WASM_ABI Trap run_table_get(WASM_ARGS) {
  const Slots at{pc};
  const auto& items = m->instance->tables[static_cast<u32>(at.by())]->items;
  const u32 index = static_cast<u32>(fp[at.a()]);
  if (index >= items.size()) TRAP(TableBounds);
  fp[at.a()] = items[index];
  NEXT(2);
}
WASM_ABI Trap run_table_set(WASM_ARGS) {
  const Slots at{pc};
  auto& items = m->instance->tables[static_cast<u32>(at.by())]->items;
  const u32 index = static_cast<u32>(fp[at.a()]);
  if (index >= items.size()) TRAP(TableBounds);
  items[index] = fp[at.a() + 1];
  NEXT(2);
}
WASM_ABI Trap run_table_size(WASM_ARGS) {
  const Slots at{pc};
  fp[at.a()] = m->instance->tables[static_cast<u32>(at.by())]->items.size();
  NEXT(2);
}
WASM_ABI Trap run_table_grow(WASM_ARGS) {
  const Slots at{pc};
  fp[at.a()] = static_cast<u32>(m->instance->tables[static_cast<u32>(at.by())]->grow(static_cast<u32>(fp[at.a() + 1]), fp[at.a()]));
  NEXT(2);
}
WASM_ABI Trap run_table_fill(WASM_ARGS) {
  const Slots at{pc};
  auto& items = m->instance->tables[static_cast<u32>(at.by())]->items;
  const u32 to = static_cast<u32>(fp[at.a()]), count = static_cast<u32>(fp[at.a() + 2]);
  if (!within(to, count, items.size())) TRAP(TableBounds);
  std::fill_n(items.begin() + to, count, fp[at.a() + 1]);
  NEXT(2);
}
WASM_ABI Trap run_table_copy(WASM_ARGS) {
  THREE();
  auto& target = m->instance->tables[static_cast<u32>(at.by())]->items;
  auto& source = m->instance->tables[static_cast<u32>(pc[2])]->items;
  if (!within(to, count, target.size()) || !within(from, count, source.size())) TRAP(TableBounds);
  if (count) std::memmove(target.data() + to, source.data() + from, count * sizeof(Bits));
  NEXT(3);
}
WASM_ABI Trap run_table_init(WASM_ARGS) {
  THREE();
  if (const Trap trap = init_table(*m->instance, static_cast<u32>(at.by()), static_cast<u32>(pc[2]), to, from, count); trap != Trap::None) return trap;
  NEXT(3);
}
WASM_ABI Trap run_element_drop(WASM_ARGS) {
  m->instance->dropped_elements[static_cast<u32>(Slots{pc}.by())] = true;
  NEXT(2);
}
WASM_ABI Trap run_function_reference(WASM_ARGS) {
  const Slots at{pc};
  fp[at.a()] = reinterpret_cast<Bits>(m->instance->functions[static_cast<u32>(at.by())]);
  NEXT(2);
}

// ---- values that move ----
WASM_ABI Trap run_copy(WASM_ARGS) { const Slots at{pc}; fp[at.d()] = fp[at.a()]; NEXT(2); }
WASM_ABI Trap run_constant(WASM_ARGS) { fp[Slots{pc}.d()] = pc[2]; NEXT(3); }
WASM_ABI Trap run_keep(WASM_ARGS) { fp[Slots{pc}.d()] = acc; NEXT(2); }
template <int C, int D> WASM_ABI Trap run_select(WASM_ARGS) {
  const Slots at{pc};
  acc = static_cast<u32>(operand<C>(at.x(), nullptr, fp, acc)) ? fp[at.a()] : fp[at.b()];
  if constexpr (D) fp[at.d()] = acc;
  NEXT(2);
}
template <int D> WASM_ABI Trap run_global_get(WASM_ARGS) {
  acc = m->instance->globals[pc[2]]->value;
  if constexpr (D) fp[Slots{pc}.d()] = acc;
  NEXT(3);
}
template <int A> WASM_ABI Trap run_global_set(WASM_ARGS) {
  m->instance->globals[pc[2]]->value = operand<A>(Slots{pc}.a(), nullptr, fp, acc);
  NEXT(3);
}

// ---- control ----
WASM_ABI Trap run_unreachable(WASM_ARGS) { TRAP(Unreachable); }
WASM_ABI Trap run_done(WASM_ARGS) { TRAP(Done); }
WASM_ABI Trap run_jump(WASM_ARGS) { JUMP(Slots{pc}.by()); }
template <int A, int When> WASM_ABI Trap run_jump_if(WASM_ARGS) {
  const Slots at{pc};
  if ((static_cast<u32>(operand<A>(at.a(), nullptr, fp, acc)) != 0) == bool(When)) JUMP(at.by());
  NEXT(2);
}
template <int A> WASM_ABI Trap run_jump_table(WASM_ARGS) {
  const Slots at{pc};
  const u32 index = std::min(static_cast<u32>(operand<A>(at.a(), nullptr, fp, acc)), static_cast<u32>(at.by()));
  JUMP(static_cast<std::int32_t>(pc[2 + index]));
}
#define LEAVE() do { \
    const Machine::Frame from = *m->frame--; \
    fp = from.fp; \
    if (from.instance != m->instance) { m->instance = from.instance; RELOAD(); } \
    GO(from.pc); \
  } while (0)
WASM_ABI Trap run_return_none(WASM_ARGS) { LEAVE(); }
template <int A> WASM_ABI Trap run_return_one(WASM_ARGS) {
  fp[0] = operand<A>(Slots{pc}.a(), pc + 2, fp, acc);
  LEAVE();
}
WASM_ABI Trap run_return_many(WASM_ARGS) {
  const Slots at{pc};
  std::memmove(fp, fp + at.a(), static_cast<u32>(at.by()) * sizeof(Bits));
  LEAVE();
}

[[gnu::noinline]] Trap call_host(Machine* m, Func* function, Bits* io) {
  const std::size_t room = std::max(function->type->params.size(), function->type->results.size());
  if (io + room > m->stack_end) TRAP(StackExhausted);
  Bits* const top = m->top;
  m->top = io + room;
  const bool ok = function->host(*m, io);
  m->top = top;
  return ok ? Trap::None : Trap::Host;
}
// Runs a function's compiled code on the thread's own stack. Trap::Done: there is no room left for that.
[[gnu::noinline]] Trap enter_native(Machine* m, Func* function, Bits* io) {
  const Code* const code = function->code;
  if (static_cast<const char*>(__builtin_frame_address(0)) < m->floor) return Trap::Done;
  if (m->frame + 1 == m->frames_end || io + code->frame > m->stack_end) TRAP(StackExhausted);
  if (m->interrupted.load(std::memory_order_relaxed)) TRAP(Interrupted);
  ++m->frame; // counted only: recursion ends as deep as it does interpreted
  if (code->locals) std::memset(io + code->params, 0, code->locals * sizeof(Bits));
  Instance* const caller = m->instance;
  m->instance = function->instance;
  Memory* const memory = m->instance->memory.get();
  const Trap trap = code->native(m, io, memory ? memory->data : nullptr, memory ? memory->size : 0);
  m->instance = caller;
  --m->frame;
  return trap;
}
#define ENTER(function, arguments, next) do { \
    Func* const callee = (function); \
    Bits* const io = (arguments); \
    const Code* const code = callee->code; \
    if (UNLIKELY(!code)) { \
      if (const Trap trap = call_host(m, callee, io); trap != Trap::None) return trap; \
      RELOAD(); \
      NEXT(next); \
    } \
    if (code->native) { \
      const Trap trap = enter_native(m, callee, io); \
      if (trap == Trap::None) { RELOAD(); NEXT(next); } \
      if (trap != Trap::Done) return trap; \
    } \
    if (UNLIKELY(m->frame + 1 == m->frames_end || io + code->frame > m->stack_end)) TRAP(StackExhausted); \
    if (UNLIKELY(m->interrupted.load(std::memory_order_relaxed))) TRAP(Interrupted); \
    *++m->frame = {pc + (next), fp, m->instance}; \
    if (code->locals) std::memset(io + code->params, 0, code->locals * sizeof(Bits)); \
    fp = io; \
    if (callee->instance != m->instance) { m->instance = callee->instance; RELOAD(); } \
    GO(code->words.data()); \
  } while (0)
// The function in a table that call_indirect names.
[[gnu::always_inline]] inline Trap pick(Machine* m, u32 table, u32 index, u32 type, Func*& function) {
  const auto& items = m->instance->tables[table]->items;
  if (UNLIKELY(index >= items.size())) TRAP(UndefinedElement);
  function = reinterpret_cast<Func*>(items[index]);
  if (UNLIKELY(!function)) TRAP(UninitializedElement);
  const FuncType& wanted = m->instance->module->types[type];
  if (UNLIKELY(function->type != &wanted && !(*function->type == wanted))) TRAP(IndirectCallType);
  return Trap::None;
}
WASM_ABI Trap run_call(WASM_ARGS) {
  const Slots at{pc};
  ENTER(m->instance->functions[static_cast<u32>(at.by())], fp + at.a(), 2);
}
WASM_ABI Trap run_call_indirect(WASM_ARGS) {
  const Slots at{pc}; // a: the arguments; b: the index; by: the type
  Func* function;
  if (const Trap trap = pick(m, static_cast<u32>(pc[2]), static_cast<u32>(fp[at.b()]), static_cast<u32>(at.by()), function); UNLIKELY(trap != Trap::None)) return trap;
  ENTER(function, fp + at.a(), 3);
}

// ---- which handler does what ----
template <class T, class Fn> Binary make_binary() {
  using Out = decltype(Fn{}(T{}, T{}));
  Binary out;
  out.in = type_of<T>();
  out.out = type_of<Out>();
  const auto fill = [&]<int A, int B>() {
    out.run[A][B][0] = run_binary<T, Out, Fn, A, B, 0>;
    out.run[A][B][1] = run_binary<T, Out, Fn, A, B, 1>;
    out.run[A][B][2] = run_binary<T, Out, Fn, A, B, 2>;
    if constexpr (std::is_same_v<Out, bool>) {
      out.branch[A][B][0] = run_branch<T, Fn, A, B, 0>;
      out.branch[A][B][1] = run_branch<T, Fn, A, B, 1>;
    }
  };
  fill.template operator()<Slot, Slot>(); fill.template operator()<Slot, Acc>(); fill.template operator()<Slot, Imm>();
  fill.template operator()<Acc, Slot>(); fill.template operator()<Acc, Acc>(); fill.template operator()<Acc, Imm>();
  return out;
}
template <class T, class Fn> Binary make_divide() {
  Binary out;
  out.in = out.out = type_of<T>();
  const auto fill = [&]<int A, int B>() {
    out.run[A][B][0] = run_divide<T, Fn, A, B, 0>;
    out.run[A][B][1] = run_divide<T, Fn, A, B, 1>;
    out.run[A][B][2] = run_divide<T, Fn, A, B, 2>;
  };
  fill.template operator()<Slot, Slot>(); fill.template operator()<Slot, Acc>(); fill.template operator()<Slot, Imm>();
  fill.template operator()<Acc, Slot>(); fill.template operator()<Acc, Acc>(); fill.template operator()<Acc, Imm>();
  return out;
}
template <class T, class Fn> Unary make_unary() {
  using Out = decltype(Fn{}(T{}));
  return {type_of<T>(), type_of<Out>(), {{run_unary<T, Out, Fn, Slot, 0>, run_unary<T, Out, Fn, Slot, 1>}, {run_unary<T, Out, Fn, Acc, 0>, run_unary<T, Out, Fn, Acc, 1>}}};
}
template <class T, class Out, bool Saturate> Unary make_truncate() {
  return {type_of<T>(), type_of<Out>(), {{run_truncate<T, Out, Saturate, Slot, 0>, run_truncate<T, Out, Saturate, Slot, 1>},
                                         {run_truncate<T, Out, Saturate, Acc, 0>, run_truncate<T, Out, Saturate, Acc, 1>}}};
}
// Every way to name an address that a load has a handler for.
template <class Fill> void addresses(const Fill& fill) {
  const auto forms = [&]<int A>() {
    fill.template operator()<Plain, A, Slot>();
    fill.template operator()<Added, A, Slot>(); fill.template operator()<Added, A, Acc>(); fill.template operator()<Added, A, Imm>();
    fill.template operator()<Masked, A, Imm>();
    fill.template operator()<Indexed, A, Slot>(); fill.template operator()<Indexed, A, Imm>();
  };
  forms.template operator()<Slot>();
  forms.template operator()<Acc>();
}
template <class T, class Out> Load make_load(Type type) {
  Load out;
  out.out = type;
  out.align = std::countr_zero(sizeof(T));
  const auto fill = [&]<Address Mode, int A, int B>() {
    out.run[Mode][A][B][0] = run_load<T, Out, Mode, A, B, 0>;
    out.run[Mode][A][B][1] = run_load<T, Out, Mode, A, B, 1>;
  };
  addresses(fill);
  return out;
}
template <class T> Store make_store(Type type) {
  return {type, static_cast<u32>(std::countr_zero(sizeof(T))), {{run_store<T, Slot, Slot>, run_store<T, Slot, Acc>}, {run_store<T, Acc, Slot>, run_store<T, Acc, Acc>}}};
}

// The operations in sequences, by their place in the specification's list: add, sub, mul, and four that divide,
// then and, or, xor, shl, shr_s, shr_u, rotl, rotr.
constexpr int kArithmetic = 15;
struct Sequences {
  Handler immediate[kArithmetic][kArithmetic][2][2][2] = {}; // [first][second][reversed][a][d written]
  Handler shift[kArithmetic][kArithmetic][2][3] = {};        // [first][second][a][slots written]
  Handler load[kArithmetic][2][kAddresses][2][3][2] = {};    // [second][reversed][address][a][b][d written]
  Test tests[2][3][2] = {};                                  // [a][b][nonzero]

  // Runs `use` with the type and the place of each operation a sequence may end with, or start from.
  template <class Use> static void combining(const Use& use) {
    use.template operator()<Add, 0>(); use.template operator()<Sub, 1>(); use.template operator()<Mul, 2>();
    use.template operator()<And, 7>(); use.template operator()<Or, 8>(); use.template operator()<Xor, 9>();
  }
  template <class Use> static void shifting(const Use& use) {
    use.template operator()<Shl, 10>(); use.template operator()<SignedShr, 11>(); use.template operator()<Shr, 12>();
    use.template operator()<Rotl, 13>(); use.template operator()<Rotr, 14>();
  }
  template <class T> void fill() {
    combining([&]<class Second, int J>() {
      const auto after = [&]<class First, int I>() {
        // The first of the pair works on signed numbers only when it is a signed shift.
        using Real = std::conditional_t<std::is_same_v<First, SignedShr>, SignedFirst, First>;
        immediate[I][J][0][Slot][0] = run_with_immediate<T, Real, Second, false, Slot, 0>; immediate[I][J][0][Slot][1] = run_with_immediate<T, Real, Second, false, Slot, 1>;
        immediate[I][J][0][Acc][0] = run_with_immediate<T, Real, Second, false, Acc, 0>; immediate[I][J][0][Acc][1] = run_with_immediate<T, Real, Second, false, Acc, 1>;
        immediate[I][J][1][Slot][0] = run_with_immediate<T, Real, Second, true, Slot, 0>; immediate[I][J][1][Slot][1] = run_with_immediate<T, Real, Second, true, Slot, 1>;
        immediate[I][J][1][Acc][0] = run_with_immediate<T, Real, Second, true, Acc, 0>; immediate[I][J][1][Acc][1] = run_with_immediate<T, Real, Second, true, Acc, 1>;
      };
      combining(after);
      shifting(after);
      addresses([&]<Address Mode, int A, int B>() {
        load[J][0][Mode][A][B][0] = run_load_then<T, Second, false, Mode, A, B, 0>; load[J][0][Mode][A][B][1] = run_load_then<T, Second, false, Mode, A, B, 1>;
        load[J][1][Mode][A][B][0] = run_load_then<T, Second, true, Mode, A, B, 0>; load[J][1][Mode][A][B][1] = run_load_then<T, Second, true, Mode, A, B, 1>;
      });
      shifting([&]<class Last, int K>() {
        shift[J][K][Slot][0] = run_then_shift<T, Second, Last, Slot, 0>; shift[J][K][Slot][1] = run_then_shift<T, Second, Last, Slot, 1>; shift[J][K][Slot][2] = run_then_shift<T, Second, Last, Slot, 2>;
        shift[J][K][Acc][0] = run_then_shift<T, Second, Last, Acc, 0>; shift[J][K][Acc][1] = run_then_shift<T, Second, Last, Acc, 1>; shift[J][K][Acc][2] = run_then_shift<T, Second, Last, Acc, 2>;
      });
    });
    const auto forms = [&]<int A, int B, bool Nonzero>() {
      tests[A][B][Nonzero] = {{run_test<T, Nonzero, A, B, 0>, run_test<T, Nonzero, A, B, 1>}, {run_test_branch<T, Nonzero, A, B, 0>, run_test_branch<T, Nonzero, A, B, 1>}};
    };
    forms.template operator()<Slot, Slot, false>(); forms.template operator()<Slot, Slot, true>(); forms.template operator()<Slot, Imm, false>(); forms.template operator()<Slot, Imm, true>();
    forms.template operator()<Acc, Slot, false>(); forms.template operator()<Acc, Slot, true>(); forms.template operator()<Acc, Imm, false>(); forms.template operator()<Acc, Imm, true>();
  }
};

struct Tables {
  Sequences sequences[2]; // i32, i64
  Binary binaries[256];
  Unary unaries[0x108];
  Load loads[256];
  Store stores[256];
  Other others;
  template <class S, class U> void integers(int compare, int arithmetic) {
    binaries[compare + 0] = make_binary<U, Eq>(); binaries[compare + 1] = make_binary<U, Ne>();
    binaries[compare + 2] = make_binary<S, Lt>(); binaries[compare + 3] = make_binary<U, Lt>();
    binaries[compare + 4] = make_binary<S, Gt>(); binaries[compare + 5] = make_binary<U, Gt>();
    binaries[compare + 6] = make_binary<S, Le>(); binaries[compare + 7] = make_binary<U, Le>();
    binaries[compare + 8] = make_binary<S, Ge>(); binaries[compare + 9] = make_binary<U, Ge>();
    static constexpr u8 negated[] = {1, 0, 8, 9, 6, 7, 4, 5, 2, 3}, swapped[] = {0, 1, 4, 5, 2, 3, 8, 9, 6, 7};
    for (int i = 0; i < 10; ++i) {
      binaries[compare + i].negated = static_cast<u8>(compare + negated[i]);
      binaries[compare + i].swapped = static_cast<u8>(compare + swapped[i]);
    }
    unaries[compare - 1] = make_unary<U, Eqz>();
    unaries[arithmetic - 3] = make_unary<U, Clz>(); unaries[arithmetic - 2] = make_unary<U, Ctz>(); unaries[arithmetic - 1] = make_unary<U, Popcnt>();
    binaries[arithmetic + 0] = make_binary<U, Add>(); binaries[arithmetic + 1] = make_binary<U, Sub>(); binaries[arithmetic + 2] = make_binary<U, Mul>();
    binaries[arithmetic + 3] = make_divide<S, Div>(); binaries[arithmetic + 4] = make_divide<U, Div>();
    binaries[arithmetic + 5] = make_divide<S, Rem>(); binaries[arithmetic + 6] = make_divide<U, Rem>();
    binaries[arithmetic + 7] = make_binary<U, And>(); binaries[arithmetic + 8] = make_binary<U, Or>(); binaries[arithmetic + 9] = make_binary<U, Xor>();
    binaries[arithmetic + 10] = make_binary<U, Shl>(); binaries[arithmetic + 11] = make_binary<S, Shr>(); binaries[arithmetic + 12] = make_binary<U, Shr>();
    binaries[arithmetic + 13] = make_binary<U, Rotl>(); binaries[arithmetic + 14] = make_binary<U, Rotr>();
    for (int i : {0, 2, 7, 8, 9}) binaries[arithmetic + i].swapped = static_cast<u8>(arithmetic + i);
  }
  template <class F, class U> void floats(int compare, int arithmetic) {
    binaries[compare + 0] = make_binary<F, Eq>(); binaries[compare + 1] = make_binary<F, Ne>(); binaries[compare + 2] = make_binary<F, Lt>();
    binaries[compare + 3] = make_binary<F, Gt>(); binaries[compare + 4] = make_binary<F, Le>(); binaries[compare + 5] = make_binary<F, Ge>();
    unaries[arithmetic + 0] = make_unary<U, Abs>(); unaries[arithmetic + 1] = make_unary<U, Neg>(); unaries[arithmetic + 2] = make_unary<F, Ceil>();
    unaries[arithmetic + 3] = make_unary<F, Floor>(); unaries[arithmetic + 4] = make_unary<F, Trunc>(); unaries[arithmetic + 5] = make_unary<F, Nearest>();
    unaries[arithmetic + 6] = make_unary<F, Sqrt>();
    binaries[arithmetic + 7] = make_binary<F, Add>(); binaries[arithmetic + 8] = make_binary<F, Sub>(); binaries[arithmetic + 9] = make_binary<F, Mul>();
    binaries[arithmetic + 10] = make_binary<F, FDiv>(); binaries[arithmetic + 11] = make_binary<F, Min>(); binaries[arithmetic + 12] = make_binary<F, Max>();
    binaries[arithmetic + 13] = make_binary<U, Copysign>();
    // Written for the bits, these take and give the float type all the same.
    for (int i : {0, 1}) unaries[arithmetic + i].in = unaries[arithmetic + i].out = type_of<F>();
    binaries[arithmetic + 13].in = binaries[arithmetic + 13].out = type_of<F>();
  }
  Tables() {
    integers<s32, u32>(0x46, 0x6a);
    integers<s64, u64>(0x51, 0x7c);
    floats<float, u32>(0x5b, 0x8b);
    floats<double, u64>(0x61, 0x99);
    unaries[0xa8] = make_truncate<float, s32, false>(); unaries[0xa9] = make_truncate<float, u32, false>();
    unaries[0xaa] = make_truncate<double, s32, false>(); unaries[0xab] = make_truncate<double, u32, false>();
    unaries[0xac] = make_unary<s32, Convert<s64>>(); unaries[0xad] = make_unary<u32, Convert<u64>>();
    unaries[0xae] = make_truncate<float, s64, false>(); unaries[0xaf] = make_truncate<float, u64, false>();
    unaries[0xb0] = make_truncate<double, s64, false>(); unaries[0xb1] = make_truncate<double, u64, false>();
    unaries[0xb2] = make_unary<s32, Convert<float>>(); unaries[0xb3] = make_unary<u32, Convert<float>>();
    unaries[0xb4] = make_unary<s64, Convert<float>>(); unaries[0xb5] = make_unary<u64, Convert<float>>(); unaries[0xb6] = make_unary<double, Convert<float>>();
    unaries[0xb7] = make_unary<s32, Convert<double>>(); unaries[0xb8] = make_unary<u32, Convert<double>>();
    unaries[0xb9] = make_unary<s64, Convert<double>>(); unaries[0xba] = make_unary<u64, Convert<double>>(); unaries[0xbb] = make_unary<float, Convert<double>>();
    struct Extend8 { u32 operator()(u32 a) const { return static_cast<u32>(static_cast<s8>(a)); } u64 operator()(u64 a) const { return static_cast<u64>(static_cast<s8>(a)); } };
    struct Extend16 { u32 operator()(u32 a) const { return static_cast<u32>(static_cast<s16>(a)); } u64 operator()(u64 a) const { return static_cast<u64>(static_cast<s16>(a)); } };
    struct Extend32 { u64 operator()(u64 a) const { return static_cast<u64>(static_cast<s32>(a)); } };
    unaries[0xc0] = make_unary<u32, Extend8>(); unaries[0xc1] = make_unary<u32, Extend16>();
    unaries[0xc2] = make_unary<u64, Extend8>(); unaries[0xc3] = make_unary<u64, Extend16>(); unaries[0xc4] = make_unary<u64, Extend32>();
    unaries[0x100] = make_truncate<float, s32, true>(); unaries[0x101] = make_truncate<float, u32, true>();
    unaries[0x102] = make_truncate<double, s32, true>(); unaries[0x103] = make_truncate<double, u32, true>();
    unaries[0x104] = make_truncate<float, s64, true>(); unaries[0x105] = make_truncate<float, u64, true>();
    unaries[0x106] = make_truncate<double, s64, true>(); unaries[0x107] = make_truncate<double, u64, true>();

    loads[0x28] = make_load<u32, u32>(Type::I32); loads[0x29] = make_load<u64, u64>(Type::I64);
    loads[0x2a] = make_load<u32, u32>(Type::F32); loads[0x2b] = make_load<u64, u64>(Type::F64);
    loads[0x2c] = make_load<s8, s32>(Type::I32); loads[0x2d] = make_load<u8, u32>(Type::I32); loads[0x2e] = make_load<s16, s32>(Type::I32); loads[0x2f] = make_load<u16, u32>(Type::I32);
    loads[0x30] = make_load<s8, s64>(Type::I64); loads[0x31] = make_load<u8, u64>(Type::I64); loads[0x32] = make_load<s16, s64>(Type::I64); loads[0x33] = make_load<u16, u64>(Type::I64);
    loads[0x34] = make_load<s32, s64>(Type::I64); loads[0x35] = make_load<u32, u64>(Type::I64);
    stores[0x36] = make_store<u32>(Type::I32); stores[0x37] = make_store<u64>(Type::I64); stores[0x38] = make_store<u32>(Type::F32); stores[0x39] = make_store<u64>(Type::F64);
    stores[0x3a] = make_store<u8>(Type::I32); stores[0x3b] = make_store<u16>(Type::I32);
    stores[0x3c] = make_store<u8>(Type::I64); stores[0x3d] = make_store<u16>(Type::I64); stores[0x3e] = make_store<u32>(Type::I64);

    sequences[0].fill<u32>();
    sequences[1].fill<u64>();
    others = {.store_many = {run_store_many<u8>, run_store_many<u16>, run_store_many<u32>, run_store_many<u64>}, .copy = run_copy, .constant = run_constant, .keep = run_keep, .jump = run_jump,
              .jump_if = {{run_jump_if<Slot, 0>, run_jump_if<Slot, 1>}, {run_jump_if<Acc, 0>, run_jump_if<Acc, 1>}},
              .jump_table = {run_jump_table<Slot>, run_jump_table<Acc>},
              .return_none = run_return_none, .return_one = {run_return_one<Slot>, run_return_one<Acc>, run_return_one<Imm>}, .return_many = run_return_many,
              .call = run_call, .call_indirect = run_call_indirect,
              .select = {{run_select<Slot, 0>, run_select<Slot, 1>}, {run_select<Acc, 0>, run_select<Acc, 1>}},
              .global_get = {run_global_get<0>, run_global_get<1>}, .global_set = {run_global_set<Slot>, run_global_set<Acc>},
              .memory_size = {run_memory_size<0>, run_memory_size<1>}, .memory_grow = run_memory_grow, .memory_copy = run_memory_copy,
              .memory_fill = run_memory_fill, .memory_init = run_memory_init, .data_drop = run_data_drop,
              .table_get = run_table_get, .table_set = run_table_set, .table_size = run_table_size, .table_grow = run_table_grow,
              .table_fill = run_table_fill, .table_copy = run_table_copy, .table_init = run_table_init, .element_drop = run_element_drop,
              .function_reference = run_function_reference, .unreachable = run_unreachable};
  }
};
const Tables& tables() { static const Tables all; return all; }
}

const Binary* binary(unsigned opcode) { return opcode < 256 && tables().binaries[opcode].run[0][0][0] ? &tables().binaries[opcode] : nullptr; }
const Unary* unary(unsigned opcode) { return opcode < 0x108 && tables().unaries[opcode].run[0][0] ? &tables().unaries[opcode] : nullptr; }
const Load* load(unsigned opcode) { return opcode < 256 && tables().loads[opcode].run[Plain][Slot][Slot][0] ? &tables().loads[opcode] : nullptr; }
const Store* store(unsigned opcode) { return opcode < 256 && tables().stores[opcode].run[0][0] ? &tables().stores[opcode] : nullptr; }
const Other& other() { return tables().others; }

namespace {
// Where an operation is in Sequences, for its own width; -1 when it is not one of them.
int place(unsigned opcode, bool wide) { const unsigned first = wide ? 0x7c : 0x6a; return opcode >= first && opcode < first + kArithmetic ? static_cast<int>(opcode - first) : -1; }
const Handler* known(const Handler* handlers) { return handlers[0] ? handlers : nullptr; }
}
const Handler* with_immediate(unsigned first, unsigned second, bool reversed, int a) {
  const bool wide = second >= 0x7c;
  const int i = place(first, wide), j = place(second, wide);
  return i < 0 || j < 0 ? nullptr : known(tables().sequences[wide].immediate[i][j][reversed][a]);
}
const Handler* then_shift(unsigned first, unsigned second, int a) {
  const bool wide = second >= 0x7c;
  const int i = place(first, wide), j = place(second, wide);
  return i < 0 || j < 0 ? nullptr : known(tables().sequences[wide].shift[i][j][a]);
}
const Handler* masked_index(int a, int b) {
  static constexpr Handler all[2][3][2] = {{{run_masked_index<Slot, Slot, 0>, run_masked_index<Slot, Slot, 1>}, {}, {run_masked_index<Slot, Imm, 0>, run_masked_index<Slot, Imm, 1>}},
                                           {{run_masked_index<Acc, Slot, 0>, run_masked_index<Acc, Slot, 1>}, {}, {run_masked_index<Acc, Imm, 0>, run_masked_index<Acc, Imm, 1>}}};
  return all[a][b];
}
const Test& test(bool wide, int a, int b, bool nonzero) { return tables().sequences[wide].tests[a][b][nonzero]; }
const Handler* load_then(unsigned load, unsigned second, bool reversed, Address address, int a, int b) {
  if (load != 0x28 && load != 0x29) return nullptr; // whole ones only
  const int j = place(second, load == 0x29);
  return j < 0 ? nullptr : known(tables().sequences[load == 0x29].load[j][reversed][address][a][b]);
}

const char* trap_text(Trap trap) {
  switch (trap) {
    case Trap::Unreachable: return "unreachable";
    case Trap::MemoryBounds: return "out of bounds memory access";
    case Trap::TableBounds: return "out of bounds table access";
    case Trap::DivideByZero: return "integer divide by zero";
    case Trap::IntegerOverflow: return "integer overflow";
    case Trap::InvalidConversion: return "invalid conversion to integer";
    case Trap::UndefinedElement: return "undefined element";
    case Trap::UninitializedElement: return "uninitialized element";
    case Trap::IndirectCallType: return "indirect call type mismatch";
    case Trap::StackExhausted: return "call stack exhausted";
    case Trap::Interrupted: return "interrupted";
    default: return "error";
  }
}

// ---- memory ----
namespace {
// Fresh pages come from the system: a memory of many megabytes costs only the pages that are used.
#if defined(_WIN32) || defined(WASM_PLAIN_MEMORY) // tests only; plain memory lets the sanitizers watch it
#define WASM_CALLOC
#endif
u8* map(u64 bytes) {
  if (!bytes) return nullptr;
#ifdef WASM_CALLOC
  return static_cast<u8*>(std::calloc(bytes, 1));
#else
  void* const at = mmap(nullptr, bytes, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
  return at == MAP_FAILED ? nullptr : static_cast<u8*>(at);
#endif
}
void unmap(u8* at, u64 bytes) {
  if (!at) return;
#ifdef WASM_CALLOC
  static_cast<void>(bytes);
  std::free(at);
#else
  munmap(at, bytes);
#endif
}
// What one memory may take, whatever a page asks for.
constexpr u64 kMemoryBudget = 256ull << 20;
}

Memory::Memory(Limits asked) : limits(asked) {
  size = u64{asked.minimum} * kPageBytes;
  if (size > kMemoryBudget || (size && !(data = map(size)))) throw std::bad_alloc();
}
Memory::~Memory() { unmap(data, size); }
std::int64_t Memory::grow(u32 by) {
  const u64 before = pages(), after = before + by;
  if (after > std::min(limits.maximum, kMaxPages) || after * kPageBytes > kMemoryBudget) return -1;
  u8* fresh = data;
  if (by) {
    if (!(fresh = map(after * kPageBytes))) return -1;
    if (size) std::memcpy(fresh, data, size);
  }
  if (moving) moving(*this); // growing by nothing also gives the page a new buffer
  if (by) unmap(data, size);
  data = fresh;
  size = after * kPageBytes;
  return static_cast<std::int64_t>(before);
}
std::int64_t Table::grow(u32 by, Bits value) {
  const u64 before = items.size(), after = before + by;
  if (after > std::min(type.limits.maximum, 10'000'000u)) return -1;
  try { items.resize(after, value); } catch (const std::bad_alloc&) { return -1; }
  return static_cast<std::int64_t>(before);
}

// ---- instances ----
std::shared_ptr<Instance> instantiate(std::shared_ptr<const Module> module, Imports imports, Trap& trap) {
  auto out = std::make_shared<Instance>();
  out->module = module;
  out->functions = std::move(imports.functions);
  out->tables = std::move(imports.tables);
  out->globals = std::move(imports.globals);
  out->keep = std::move(imports.keep);
  if (!imports.memories.empty()) out->memory = imports.memories.front();
  std::size_t functions = 0, tables = 0, memories = 0, globals = 0;
  const auto fits = [](u64 now, const Limits& has, const Limits& wants) {
    return now >= wants.minimum && (wants.maximum == kNoMaximum || (has.maximum != kNoMaximum && has.maximum <= wants.maximum));
  };
  for (const Import& item : module->imports) {
    bool ok = false;
    if (item.kind == Kind::Func) ok = functions < out->functions.size() && *out->functions[functions]->type == module->types[item.type], ++functions;
    if (item.kind == Kind::Table) {
      ok = tables < out->tables.size() && out->tables[tables]->type.element == item.table.element &&
           fits(out->tables[tables]->items.size(), out->tables[tables]->type.limits, item.table.limits);
      ++tables;
    }
    if (item.kind == Kind::Memory) ok = out->memory && fits(out->memory->pages(), out->memory->limits, item.memory), ++memories;
    if (item.kind == Kind::Global) {
      ok = globals < out->globals.size() && out->globals[globals]->type.type == item.global.type && out->globals[globals]->type.is_mutable == item.global.is_mutable;
      ++globals;
    }
    if (!ok) throw LinkError("import " + item.module + "." + item.name + ": incompatible import type");
  }
  const auto& types = module->functions;
  for (std::size_t i = module->imported_functions; i < types.size(); ++i) {
    out->own.push_back({&module->types[types[i]], out.get(), &module->codes[i - module->imported_functions], {}});
    out->functions.push_back(&out->own.back());
  }
  for (std::size_t i = globals; i < module->globals.size(); ++i)
    out->globals.push_back(std::make_shared<Global>(Global{module->globals[i], evaluate(*out, module->global_values[i - globals])}));
  for (std::size_t i = tables; i < module->tables.size(); ++i) {
    auto table = std::make_shared<Table>();
    table->type = module->tables[i];
    if (table->type.limits.minimum > 10'000'000u) throw std::bad_alloc();
    table->items.resize(table->type.limits.minimum);
    out->tables.push_back(std::move(table));
  }
  if (!module->memories.empty() && !memories) out->memory = std::make_shared<Memory>(module->memories.front());
  for (const auto& global : out->globals) out->cells.push_back(&global->value);
  out->cell = out->cells.data();
  out->dropped_elements.resize(module->elements.size());
  out->dropped_data.resize(module->data.size());
  // What an earlier segment wrote stays when a later one does not fit, as the specification has it.
  trap = Trap::None;
  for (std::size_t i = 0; i < module->elements.size() && trap == Trap::None; ++i) {
    const Segment& segment = module->elements[i];
    if (segment.mode == Segment::Active)
      trap = init_table(*out, segment.target, static_cast<u32>(i), static_cast<u32>(evaluate(*out, segment.offset)), 0, static_cast<u32>(segment.items.size()));
    if (segment.mode != Segment::Passive) out->dropped_elements[i] = true;
  }
  for (std::size_t i = 0; i < module->data.size() && trap == Trap::None; ++i) {
    const Segment& segment = module->data[i];
    if (segment.mode != Segment::Active) continue;
    trap = init_memory(*out, static_cast<u32>(i), static_cast<u32>(evaluate(*out, segment.offset)), 0, static_cast<u32>(segment.bytes.size()));
    out->dropped_data[i] = true;
  }
  return out;
}

// ---- the machine ----
namespace {
constexpr std::size_t kStackSlots = 1 << 19, kFrames = 1 << 15;
// Of the thread's own stack, for compiled code; page_worker's threads have it beside what scripts may use.
constexpr std::size_t kNativeStack = 256 << 10;

Trap interpret(Machine* m, Func* function, Bits* base) {
  static const Word done[1] = {reinterpret_cast<Word>(static_cast<Handler>(run_done))};
  const Code& code = *function->code;
  if (m->frame + 1 == m->frames_end || base + code.frame > m->stack_end) return Trap::StackExhausted;
  Machine::Frame* const entered = m->frame;
  Instance* const caller = m->instance;
  *++m->frame = {done, base, caller};
  if (code.locals) std::memset(base + code.params, 0, code.locals * sizeof(Bits));
  m->instance = function->instance;
  Memory* const memory = m->instance->memory.get();
  const Word* const pc = code.words.data();
  const Trap trap = reinterpret_cast<Handler>(*pc)(pc, base, memory ? memory->data : nullptr, memory ? memory->size : 0, m, 0);
  m->frame = entered;
  m->instance = caller;
  return trap == Trap::Done ? Trap::None : trap;
}
Trap enter(Machine* m, Func* function, Bits* io) {
  if (!function->code) return call_host(m, function, io);
  if (function->code->native) if (const Trap trap = enter_native(m, function, io); trap != Trap::Done) return trap;
  return interpret(m, function, io);
}
}
WASM_ABI Trap run_stop(WASM_ARGS) { m->mem = mem; m->size = size; m->acc = acc; TRAP(Done); }
WASM_ABI Trap call_from_native(Machine* m, Bits* io, Word index) {
  Trap trap;
  // Compiled code has no unwind tables.
  try { trap = enter(m, m->instance->functions[index], io); } catch (...) { m->thrown = std::current_exception(); return Trap::Host; }
  Memory* const memory = m->instance->memory.get();
  m->mem = memory ? memory->data : nullptr;
  m->size = memory ? memory->size : 0;
  return trap;
}
WASM_ABI Trap call_indirect_from_native(Machine* m, Bits* io, Word index, Word type_and_table) {
  Func* function;
  if (const Trap trap = pick(m, static_cast<u32>(type_and_table), static_cast<u32>(index), static_cast<u32>(type_and_table >> 32), function); trap != Trap::None) return trap;
  Trap trap;
  try { trap = enter(m, function, io); } catch (...) { m->thrown = std::current_exception(); return Trap::Host; }
  Memory* const memory = m->instance->memory.get();
  m->mem = memory ? memory->data : nullptr;
  m->size = memory ? memory->size : 0;
  return trap;
}
Machine::Machine() {
  stack = static_cast<Bits*>(std::malloc(kStackSlots * sizeof(Bits)));
  frames = static_cast<Frame*>(std::malloc(kFrames * sizeof(Frame)));
  if (!stack || !frames) { std::free(stack); std::free(frames); throw std::bad_alloc(); }
  top = stack;
  stack_end = stack + kStackSlots;
  frame = frames; // the first one is never used
  frames_end = frames + kFrames;
}
Machine::~Machine() { std::free(stack); std::free(frames); }

Trap Machine::invoke(Func* function, const Bits* arguments, Bits* results) {
  const std::size_t given = function->type->params.size(), wanted = function->type->results.size();
  Bits* const base = top;
  if (base + std::max(given, wanted) > stack_end) return Trap::StackExhausted;
  if (given) std::memcpy(base, arguments, given * sizeof(Bits));
  // As it was, also when a host function throws.
  const struct Kept {
    Machine& m;
    Frame* const frame = m.frame;
    Instance* const instance = m.instance;
    Bits* const top = m.top;
    const char* const floor = m.floor;
    ~Kept() { m.frame = frame; m.instance = instance; m.top = top; m.floor = floor; }
  } kept{*this};
  if (!floor) floor = static_cast<const char*>(__builtin_frame_address(0)) - kNativeStack;
  const Trap trap = enter(this, function, base);
  if (thrown) std::rethrow_exception(std::exchange(thrown, nullptr));
  if (trap == Trap::None && wanted) std::memcpy(results, base, wanted * sizeof(Bits));
  return trap;
}
}
