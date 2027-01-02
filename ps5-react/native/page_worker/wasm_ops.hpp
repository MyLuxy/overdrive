// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once
#include "wasm.hpp"

// The register code between wasm_compile.cpp, which writes it, and wasm_run.cpp, which runs it.
//
// Code is a row of 64-bit words. Each operation starts with its handler's address; the next word packs its
// operands (Operands, or Jump for one that may branch), and immediates follow. A function's parameters,
// locals and operand stack are numbered slots of its frame. The last computed value also travels in a
// register, the accumulator: an operand names a slot, the accumulator or an immediate, and there is one
// handler for each combination, so that a chain of operations seldom goes through memory.
namespace wasm {
using Word = std::uint64_t;
#define WASM_ARGS [[maybe_unused]] const Word *pc, [[maybe_unused]] Bits *fp, [[maybe_unused]] std::uint8_t *mem, \
  [[maybe_unused]] Word size, [[maybe_unused]] Machine *m, [[maybe_unused]] Bits acc
using Handler = Trap (WASM_ABI*)(WASM_ARGS);

struct Operands { std::uint16_t a, b, d, x; };
struct Jump { std::uint16_t a, b; std::int32_t by; }; // `by` counts words from the operation's first
static_assert(sizeof(Operands) == 8 && sizeof(Jump) == 8);

constexpr int Slot = 0, Acc = 1, Imm = 2;

// [a][b][how many slots the result is also written to: d, then x]
struct Binary {
  Type in = Type::Unknown, out = Type::Unknown;
  Handler run[2][3][3] = {};
  Handler branch[2][3][2] = {}; // comparisons: [a][b][the outcome that jumps]
  std::uint8_t negated = 0;     // integer comparisons: the opposite one's opcode
  std::uint8_t swapped = 0;     // the opcode that gives the same with a and b exchanged
};
struct Unary { Type in = Type::Unknown, out = Type::Unknown; Handler run[2][2] = {}; };
// The address: a, a + b, a & b with b immediate, or (a & b) + x. The next word is the offset where the bytes end.
enum Address { Plain, Added, Masked, Indexed, kAddresses };
struct Load {
  Type out = Type::Unknown;
  std::uint32_t align = 0; // log2
  Handler run[kAddresses][2][3][2] = {}; // [address][a][b, Slot where there is none][d written]
};
struct Store { Type in = Type::Unknown; std::uint32_t align = 0; Handler run[2][2] = {}; }; // [address][value]

// Null when `opcode` is not of that kind. 0xfc-prefixed conversions are at 0x100 + their number.
const Binary* binary(unsigned opcode);
const Unary* unary(unsigned opcode);
const Load* load(unsigned opcode);
const Store* store(unsigned opcode);

// Short sequences of the operations above that compiled code is full of, each done by one handler: what an
// interpreter spends is mostly the way from one operation to the next. Null when there is none for the case.
// (a first immediate) second b, or b second (...) when `reversed`: [d written]
const Handler* with_immediate(unsigned first, unsigned second, bool reversed, int a);
// (a first b) second immediate, where `second` shifts or rotates: [slots written]
const Handler* then_shift(unsigned first, unsigned second, int a);
// (a & b) + x, on 32 bits: [d written]
const Handler* masked_index(int a, int b);
// Whether a & b is zero, or is not.
struct Test { Handler run[2]; Handler branch[2]; }; // [d written], [the outcome that jumps]
const Test& test(bool wide, int a, int b, bool nonzero);
// loaded second e, or e second loaded when `reversed`; e's slot is in the word after the offset: [d written]
const Handler* load_then(unsigned load, unsigned second, bool reversed, Address address, int a, int b);

struct Other {
  // The same store again and again on one address: a the address, b how many, then the slot (high half) and
  // the offset of each. [log2 of the size]
  Handler store_many[4];
  Handler copy, constant, keep;           // d = a; d = immediate; d = accumulator: the accumulator stays
  Handler jump, jump_if[2][2];            // [a][the outcome that jumps]
  Handler jump_table[2];                  // [a]: count in `by`, then the targets
  Handler return_none, return_one[3], return_many;
  Handler call, call_indirect;
  Handler select[2][2];                   // [the condition's form][d written]
  Handler global_get[2], global_set[2];
  Handler memory_size[2], memory_grow, memory_copy, memory_fill, memory_init, data_drop;
  Handler table_get, table_set, table_size, table_grow, table_fill, table_copy, table_init, element_drop;
  Handler function_reference;
  Handler unreachable;
};
const Other& other();

// For compiled code: the end of an operation done by its handler alone, which hands everything back through
// the machine (Trap::Done), and its calls, with the arguments in place and the results in theirs.
WASM_ABI Trap run_stop(WASM_ARGS);
WASM_ABI Trap call_from_native(Machine* m, Bits* io, Word index);
WASM_ABI Trap call_indirect_from_native(Machine* m, Bits* io, Word index, Word type_and_table);
}
