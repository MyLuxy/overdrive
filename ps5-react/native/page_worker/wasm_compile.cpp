// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#include "wasm_ops.hpp"
#include <algorithm>
#include <cstring>
#include <set>

namespace wasm {
namespace {
using u8 = std::uint8_t; using u32 = std::uint32_t; using u64 = std::uint64_t;
constexpr u32 kMaxLocals = 50'000, kMaxSlots = 0xfff0, kMaxItems = 10'000'000;

[[noreturn]] void fail(const std::string& why) { throw CompileError(why); }

class Reader {
public:
  Reader(const u8* begin, const u8* end) : at_(begin), end_(end) {}
  bool done() const { return at_ == end_; }
  std::size_t left() const { return static_cast<std::size_t>(end_ - at_); }
  u8 byte() { if (at_ == end_) fail("unexpected end"); return *at_++; }
  u8 peek() const { if (at_ == end_) fail("unexpected end"); return *at_; }
  const u8* skip(std::size_t count) { if (left() < count) fail("unexpected end"); const u8* const from = at_; at_ += count; return from; }
  u32 number() { return static_cast<u32>(unsigned_leb(32)); }
  std::int32_t signed32() { return static_cast<std::int32_t>(signed_leb(32)); }
  std::int64_t signed64() { return signed_leb(64); }
  std::int64_t signed33() { return signed_leb(33); }
  template <class T> T fixed() { T out; std::memcpy(&out, skip(sizeof out), sizeof out); return out; }
  Reader part(std::size_t size) { const u8* const from = skip(size); return {from, from + size}; }
  // A list's length: each of its items takes a byte at least.
  u32 count() { const u32 out = number(); if (out > left()) fail("length out of bounds"); return out; }
  std::string name() {
    const u32 size = number();
    const u8* const from = skip(size);
    if (!utf8(from, size)) fail("malformed UTF-8 encoding");
    return {reinterpret_cast<const char*>(from), size};
  }
  Type value_type() {
    const u8 code = byte();
    if (code < 0x7c && code != 0x70 && code != 0x6f) fail(code == 0x7b ? "SIMD is not supported" : "malformed value type");
    if (code > 0x7f) fail("malformed value type");
    return static_cast<Type>(code);
  }
  Type ref_type() { const Type type = value_type(); if (!is_ref(type)) fail("malformed reference type"); return type; }

private:
  u64 unsigned_leb(int bits) {
    u64 out = 0;
    for (int shift = 0;; shift += 7) {
      const u8 part = byte();
      if (shift + 7 > bits && (part >> (bits - shift)) != 0) fail(part & 0x80 ? "integer representation too long" : "integer too large");
      out |= u64{part & 0x7fu} << shift;
      if (!(part & 0x80)) return out;
    }
  }
  std::int64_t signed_leb(int bits) {
    u64 out = 0;
    for (int shift = 0;; shift += 7) {
      const u8 part = byte();
      const int room = bits - shift;
      if (room < 7) {
        // The unused bits repeat the sign.
        const u8 rest = static_cast<u8>((part & 0x7f) >> (room - 1)), ones = static_cast<u8>(0x7f >> (room - 1));
        if ((part & 0x80) || (rest != 0 && rest != ones)) fail(part & 0x80 ? "integer representation too long" : "integer too large");
      }
      out |= u64{part & 0x7fu} << shift;
      if (part & 0x80) continue;
      if (shift + 7 < 64 && (part & 0x40)) out |= ~u64{0} << (shift + 7);
      return static_cast<std::int64_t>(out);
    }
  }
  static bool utf8(const u8* at, std::size_t size) {
    const u8* const end = at + size;
    while (at < end) {
      const u8 lead = *at++;
      if (lead < 0x80) continue;
      const int more = lead >= 0xf0 ? 3 : lead >= 0xe0 ? 2 : 1;
      if (lead < 0xc2 || lead > 0xf4 || end - at < more) return false;
      u32 point = lead & (0x3f >> more);
      for (int i = 0; i < more; ++i) {
        if ((*at & 0xc0) != 0x80) return false;
        point = point << 6 | (*at++ & 0x3f);
      }
      if (point < (more == 3 ? 0x10000u : more == 2 ? 0x800u : 0x80u) || point > 0x10ffff || (point >= 0xd800 && point < 0xe000)) return false;
    }
    return true;
  }
  const u8 *at_, *end_;
};

// Constant expressions may read any immutable global defined before them, as engines now allow, and not only
// the imported ones.
// ---- one function: checks it as the specification does and writes its register code in the same pass ----
class FunctionCompiler {
public:
  FunctionCompiler(const Module& module, const std::set<u32>& declared, bool counted_data, u32 type, Reader body)
      : module_(module), declared_(declared), counted_data_(counted_data), type_(module.types[type]), in_(body), ops_(other()) {}

  Code run() {
    locals_ = type_.params;
    const u32 groups = in_.count();
    for (u32 i = 0; i < groups; ++i) {
      const u32 count = in_.number();
      const Type type = in_.value_type();
      if (count > kMaxLocals || locals_.size() + count > kMaxLocals) fail("too many locals");
      locals_.insert(locals_.end(), count, type);
    }
    control_.push_back({.opcode = 0, .start = {}, .end = type_.results, .height = 0});
    while (!control_.empty()) operation();
    if (!in_.done()) fail("operators remaining after end of function");
    Code out;
    if (locals_.size() + deepest_ + 1 > kMaxSlots) fail("the function is too large");
    out.words = std::move(words_);
    out.words.shrink_to_fit();
    out.params = static_cast<u32>(type_.params.size());
    out.locals = static_cast<u32>(locals_.size() - type_.params.size());
    out.frame = static_cast<u32>(std::max(locals_.size() + deepest_ + 1, type_.results.size()));
    return out;
  }

private:
  // Where a value on the operand stack is now. Reading a local or a constant writes no code until something
  // uses it; `home` is the slot its place on the stack owns.
  struct Entry {
    Type type = Type::Unknown;
    enum At : u8 { Home, Local, Constant, Register } at = Home;
    u32 slot = 0, home = 0;
    Bits value = 0;
  };
  // `from`: the operation the distance is counted from; `word`: where it goes, alone (a table's) or in a Jump.
  struct Patch { std::size_t from, word; bool alone; };
  struct Control {
    u8 opcode;
    std::vector<Type> start, end;
    std::size_t height;
    bool unreachable = false, dead = false; // dead: entered from code that never runs
    std::size_t begins = 0;                 // a loop's first word
    std::vector<Patch> leaves = {};
    std::vector<Patch> otherwise = {};      // an if's jump to its else
  };
  // The last operation written, while its result is only in the accumulator and nothing followed it: it can
  // still be told to write a slot too, or be merged with the operation that uses it.
  struct Pending {
    bool valid = false;
    std::size_t at = 0;
    Handler writes = nullptr, writes_two = nullptr;
    enum Shape : u8 { Any, Two, Index, Zero, Read } shape = Any; // Two: `opcode` on a and b; Index: masked_index; Zero: test
    unsigned opcode = 0;
    int a = 0, b = 0;
    Operands operands{};
    Bits value = 0;
    Address address = Plain; // Read
    u64 end = 0;
    bool nonzero = false;    // Zero
  };

  // ---- words ----
  template <class T> static u64 packed(T value) { u64 out; std::memcpy(&out, &value, sizeof out); return out; }
  // Nothing written from here on may change what is already there.
  void seal() { pending_.valid = false; written_.second = nullptr; stores_.count = 0; }
  std::size_t begin(Handler handler) {
    seal();
    words_.push_back(reinterpret_cast<u64>(handler));
    return words_.size() - 1;
  }
  static Operands pack(u32 a, u32 b = 0, u32 d = 0, u32 x = 0) {
    return {static_cast<std::uint16_t>(a), static_cast<std::uint16_t>(b), static_cast<std::uint16_t>(d), static_cast<std::uint16_t>(x)};
  }
  void word(Operands operands) { words_.push_back(packed(operands)); }
  void word(Jump jump) { words_.push_back(packed(jump)); }
  void word(u64 value) { words_.push_back(value); }
  u32 home(std::size_t index) const { return static_cast<u32>(locals_.size() + index); }
  // A slot was written by something that left the accumulator alone.
  void wrote(u32 slot) { if (held_ == static_cast<std::int64_t>(slot)) held_ = -1; }

  void write_copy(u32 to, u32 from) {
    if (to == from) return;
    if (held_ == static_cast<std::int64_t>(from)) {
      if (written_.second) return write_twice(to);
      begin(ops_.keep);
    } else begin(ops_.copy);
    word(pack(from, 0, to));
    wrote(to);
  }
  void write_constant(u32 to, Bits value) { begin(ops_.constant); word(pack(0, 0, to)); word(value); wrote(to); }
  void change(std::size_t at, Handler handler, std::uint16_t Operands::*field, u32 slot) {
    words_[at] = reinterpret_cast<u64>(handler);
    Operands operands;
    std::memcpy(&operands, &words_[at + 1], sizeof operands);
    operands.*field = static_cast<std::uint16_t>(slot);
    words_[at + 1] = packed(operands);
  }
  // The operation that just wrote its result to one slot writes it to another too.
  void write_twice(u32 to) {
    change(written_.first, written_.second, &Operands::x, to);
    seal();
    wrote(to);
  }
  // The accumulator's value goes to a slot too.
  void write_register(u32 to) {
    if (pending_.valid) {
      change(pending_.at, pending_.writes, &Operands::d, to);
      const std::pair<std::size_t, Handler> again{pending_.at, pending_.writes_two};
      seal();
      written_ = again;
    } else {
      begin(ops_.keep);
      word(pack(0, 0, to));
    }
    held_ = to;
  }

  // ---- the operand stack ----
  void push(Entry entry) {
    entry.home = home(stack_.size());
    if (entry.at == Entry::Home) entry.slot = entry.home;
    if (entry.at == Entry::Register) in_register_ = static_cast<std::int64_t>(stack_.size());
    stack_.push_back(entry);
    deepest_ = std::max(deepest_, stack_.size());
    if (deepest_ > kMaxSlots) fail("the function is too large");
  }
  void push(Type type) { push(Entry{.type = type}); }
  Entry pop(Type wanted = Type::Unknown) {
    const Control& block = control_.back();
    if (stack_.size() == block.height) {
      if (!block.unreachable) fail("type mismatch: nothing on the stack");
      return {.home = home(stack_.size())}; // of any type: nothing gets here
    }
    Entry out = stack_.back();
    stack_.pop_back();
    if (in_register_ == static_cast<std::int64_t>(stack_.size())) in_register_ = -1;
    if (wanted != Type::Unknown && out.type != Type::Unknown && out.type != wanted)
      fail(std::string("type mismatch: expected ") + type_name(wanted) + ", found " + type_name(out.type));
    return out;
  }
  std::vector<Entry> pop(const std::vector<Type>& types) {
    std::vector<Entry> out(types.size());
    for (std::size_t i = types.size(); i--;) { out[i] = pop(types[i]); out[i].type = types[i]; }
    return out;
  }
  void push(const std::vector<Entry>& entries) { for (const Entry& entry : entries) push(entry); }
  void push(const std::vector<Type>& types) { for (const Type type : types) push(type); }

  // Puts a value in the slot its place on the stack owns.
  void settle(Entry& entry) {
    if (entry.at == Entry::Home) return;
    if (entry.at == Entry::Local) write_copy(entry.home, entry.slot);
    if (entry.at == Entry::Constant) write_constant(entry.home, entry.value);
    if (entry.at == Entry::Register) write_register(entry.home);
    entry.at = Entry::Home;
    entry.slot = entry.home;
  }
  void settle(std::vector<Entry>& entries) {
    for (Entry& entry : entries) if (entry.at == Entry::Register) settle(entry); // while it is pending
    for (Entry& entry : entries) settle(entry);
  }
  // The value left on the stack in the accumulator, before something else goes there.
  void spill() {
    if (in_register_ < 0) return;
    settle(stack_[static_cast<std::size_t>(in_register_)]);
    in_register_ = -1;
  }
  // Before a block: what is under it must be the same whichever way the block is left. Constants stay.
  void settle_stack() {
    spill();
    for (Entry& entry : stack_) if (entry.at == Entry::Local) settle(entry);
  }
  int form(const Entry& entry) const {
    return entry.at == Entry::Register || held_ == static_cast<std::int64_t>(entry.slot) ? Acc : Slot;
  }
  // The same, for an operation without an immediate form.
  int form_of(Entry& entry) { if (entry.at == Entry::Constant) settle(entry); return form(entry); }
  std::size_t begin_value(Type type, Handler plain, Handler writes) {
    spill();
    const std::size_t at = begin(plain);
    held_ = -1;
    pending_ = {};
    pending_.valid = true;
    pending_.at = at;
    pending_.writes = writes;
    push(Entry{.type = type, .at = Entry::Register});
    return at;
  }
  bool live() const { return !control_.back().unreachable && !control_.back().dead; }

  // ---- operations ----
  void two(unsigned opcode) {
    const Binary* op = binary(opcode);
    Entry b = pop(op->in), a = pop(op->in);
    if (!live()) return push(op->out);
    two(opcode, a, b);
  }
  void two(unsigned opcode, Entry a, Entry b) {
    const Binary* op = binary(opcode);
    if (a.at == Entry::Constant) {
      if (b.at != Entry::Constant && op->swapped) {
        std::swap(a, b);
        op = binary(opcode = op->swapped);
      } else settle(a);
    }
    if (op->swapped && b.at != Entry::Constant && form(b) == Acc) {
      std::swap(a, b); // fewer cases for what follows
      op = binary(opcode = op->swapped);
    }
    if (join(opcode, a, b)) return;
    const int fa = form(a), fb = b.at == Entry::Constant ? Imm : form(b);
    const Operands operands = pack(a.slot, b.slot);
    begin_value(op->out, op->run[fa][fb][0], op->run[fa][fb][1]);
    word(operands);
    if (fb == Imm) word(b.value);
    pending_.writes_two = op->run[fa][fb][2];
    describe(Pending::Two, opcode, fa, fb, operands, b.value);
  }
  void describe(Pending::Shape shape, unsigned opcode, int a, int b, Operands operands, Bits value) {
    pending_.shape = shape;
    pending_.opcode = opcode;
    pending_.a = a;
    pending_.b = b;
    pending_.operands = operands;
    pending_.value = value;
  }
  // Puts `handlers` in the place of the operation just written, whose result it goes on from.
  void replace(const Pending& made, Type type, const Handler* handlers, Operands operands) {
    words_.resize(made.at);
    begin_value(type, handlers[0], handlers[1]);
    word(operands);
    if (made.b == Imm) word(made.value);
  }
  // One operation for the last one and this one, when there is a handler for the two.
  bool join(unsigned opcode, const Entry& a, const Entry& b) {
    const Pending made = pending_;
    const bool reversed = b.at == Entry::Register;
    if (!made.valid || (a.at != Entry::Register && !reversed)) return false;
    const Entry& other = reversed ? a : b;
    const Type type = binary(opcode)->in;
    const bool masks = made.shape == Pending::Two && (made.opcode == 0x71 || made.opcode == 0x83) && made.b != Acc;
    Operands operands = made.operands;
    if (other.at == Entry::Constant) {
      const bool equal = opcode == 0x46 || opcode == 0x51, differs = opcode == 0x47 || opcode == 0x52;
      if (masks && (equal || differs) && other.value == 0) {
        replace(made, Type::I32, test(type == Type::I64, made.a, made.b, differs).run, operands);
        describe(Pending::Zero, opcode, made.a, made.b, operands, made.value);
        pending_.nonzero = differs;
        return true;
      }
      const Handler* const shift = made.shape == Pending::Two && made.b == Slot ? then_shift(made.opcode, opcode, made.a) : nullptr;
      if (!shift) return false;
      replace(made, type, shift, operands);
      word(other.value);
      pending_.writes_two = shift[2];
      return true;
    }
    if (masks && opcode == 0x6a) {
      operands.x = static_cast<std::uint16_t>(other.slot);
      replace(made, type, masked_index(made.a, made.b), operands);
      describe(Pending::Index, opcode, made.a, made.b, operands, made.value);
      return true;
    }
    if (made.shape == Pending::Two && made.b == Imm) {
      const Handler* const both = with_immediate(made.opcode, opcode, reversed, made.a);
      if (!both) return false;
      operands.b = static_cast<std::uint16_t>(other.slot);
      replace(made, type, both, operands);
      return true;
    }
    if (made.shape == Pending::Read) {
      const Handler* const both = load_then(made.opcode, opcode, reversed, made.address, made.a, made.b);
      if (!both) return false;
      replace(made, type, both, operands);
      word(made.end);
      word(u64{other.slot});
      return true;
    }
    return false;
  }
  void one(unsigned opcode) {
    const Unary* op = unary(opcode);
    Entry a = pop(op->in);
    if (!live()) return push(op->out);
    const int fa = form_of(a);
    begin_value(op->out, op->run[fa][0], op->run[fa][1]);
    word(pack(a.slot));
  }
  void zero(unsigned opcode) { // eqz
    const bool wide = opcode == 0x50;
    Entry a = pop(wide ? Type::I64 : Type::I32);
    if (!live()) return push(Type::I32);
    if (!wide && a.at == Entry::Register && pending_.valid && (pending_.shape == Pending::Zero || (pending_.shape == Pending::Two && binary(pending_.opcode)->negated))) {
      // The opposite comparison, in the place of the one just written.
      const Handler* handlers;
      if (pending_.shape == Pending::Zero) handlers = test(pending_.opcode >= 0x51, pending_.a, pending_.b, pending_.nonzero = !pending_.nonzero).run;
      else {
        pending_.opcode = binary(pending_.opcode)->negated;
        handlers = binary(pending_.opcode)->run[pending_.a][pending_.b];
        pending_.writes_two = handlers[2];
      }
      words_[pending_.at] = reinterpret_cast<u64>(handlers[0]);
      pending_.writes = handlers[1];
      a.type = Type::I32;
      return push(a);
    }
    if (a.at == Entry::Constant) settle(a);
    two(wide ? 0x51 : 0x46, a, Entry{.type = a.type, .at = Entry::Constant, .value = 0});
  }
  // The same bits under another type.
  void relabel(Type from, Type to) {
    Entry a = pop(from);
    a.type = to;
    if (to == Type::I32) a.value = static_cast<u32>(a.value);
    push(a);
  }
  u32 offset(u32 natural) {
    if (module_.memories.empty()) fail("unknown memory 0");
    const u32 align = in_.number();
    if (align > 31) fail("malformed memory operation flags");
    if (align > natural) fail("alignment must not be larger than natural");
    return in_.number();
  }
  void read(unsigned opcode) {
    const Load* const op = load(opcode);
    const u32 at = offset(op->align);
    Entry a = pop(Type::I32);
    if (!live()) return push(op->out);
    // An address that was just added up or masked is worked out by the load itself.
    if (a.at == Entry::Register && pending_.valid) {
      const Pending made = pending_;
      Address address = Plain;
      if (made.shape == Pending::Index) address = Indexed;
      if (made.shape == Pending::Two && (made.opcode == 0x6a || made.opcode == 0x7c)) address = Added;
      if (made.shape == Pending::Two && (made.opcode == 0x71 || made.opcode == 0x83) && made.b == Imm) address = Masked;
      if (address != Plain) {
        replace(made, op->out, op->run[address][made.a][made.b], made.operands);
        return loaded(opcode, address, made.a, made.b, made.operands, made.value, u64{at} + (u64{1} << op->align));
      }
    }
    const int fa = form_of(a);
    const Operands operands = pack(a.slot);
    begin_value(op->out, op->run[Plain][fa][Slot][0], op->run[Plain][fa][Slot][1]);
    word(operands);
    loaded(opcode, Plain, fa, Slot, operands, 0, u64{at} + (u64{1} << op->align));
  }
  void loaded(unsigned opcode, Address address, int a, int b, Operands operands, Bits value, u64 end) {
    word(end);
    describe(Pending::Read, opcode, a, b, operands, value);
    pending_.address = address;
    pending_.end = end;
  }
  void write(unsigned opcode) {
    const Store* const op = store(opcode);
    const u32 at = offset(op->align);
    Entry value = pop(op->in), a = pop(Type::I32);
    if (!live()) return;
    if (value.at == Entry::Constant) settle(value);
    if (a.at == Entry::Constant) settle(a);
    const u64 item = u64{value.slot} << 32 | at;
    const bool slots = a.at != Entry::Register && value.at != Entry::Register;
    if (slots && stores_.count && stores_.align == op->align && stores_.base == a.slot && stores_.count < 0xffff) {
      const Stores before = stores_;
      if (before.count == 1) {
        words_.resize(before.at);
        begin(ops_.store_many[op->align]);
        word(pack(a.slot, 2));
        word(before.item);
      } else words_[before.at + 1] = packed(pack(a.slot, before.count + 1));
      word(item);
      stores_ = before;
      ++stores_.count;
      return;
    }
    const int fa = form(a), fv = form(value);
    const std::size_t written = begin(op->run[fa][fv]);
    word(pack(a.slot, value.slot));
    word(u64{at} + (u64{1} << op->align));
    if (slots) stores_ = {written, a.slot, op->align, 1, item};
  }
  // Operations on tables and memory: operands from slot a on, results in their place.
  void in_place(Handler handler, const std::vector<Type>& takes, const std::vector<Type>& gives, u32 index, std::int64_t extra = -1) {
    std::vector<Entry> values = pop(takes);
    if (live()) {
      settle(values);
      const u32 a = home(stack_.size());
      begin(handler);
      word(Jump{static_cast<std::uint16_t>(a), 0, static_cast<std::int32_t>(index)});
      if (extra >= 0) word(static_cast<u64>(extra));
      if (held_ >= a) held_ = -1;
    }
    push(gives);
  }

  u32 local() { const u32 index = in_.number(); if (index >= locals_.size()) fail("unknown local"); return index; }
  void set_local(bool tee) {
    const u32 index = local();
    Entry value = pop(locals_[index]);
    value.type = locals_[index];
    if (live()) {
      // Whoever read this local before keeps what it read.
      for (Entry& entry : stack_) if (entry.at == Entry::Local && entry.slot == index) settle(entry);
      if (value.at == Entry::Register) write_register(index);
      else if (value.at == Entry::Constant) write_constant(index, value.value);
      else write_copy(index, value.slot);
      if (tee && value.at != Entry::Constant) { value.at = Entry::Local; value.slot = index; }
    }
    if (tee) push(value);
  }

  // ---- control ----
  std::pair<std::vector<Type>, std::vector<Type>> block_type() {
    const u8 code = in_.peek();
    if (code == 0x40) { in_.byte(); return {}; }
    if (code & 0x40 && !(code & 0x80)) return {{}, {in_.value_type()}};
    const std::int64_t index = in_.signed33();
    if (index < 0 || static_cast<u64>(index) >= module_.types.size()) fail("unknown type");
    return {module_.types[static_cast<std::size_t>(index)].params, module_.types[static_cast<std::size_t>(index)].results};
  }
  void patch(const Patch& at) {
    const auto distance = static_cast<std::int32_t>(static_cast<std::int64_t>(words_.size()) - static_cast<std::int64_t>(at.from));
    patch(at, distance);
  }
  void patch(const Patch& at, std::int32_t distance) {
    if (at.alone) { words_[at.word] = static_cast<u64>(static_cast<std::int64_t>(distance)); return; }
    Jump jump;
    std::memcpy(&jump, &words_[at.word], sizeof jump);
    jump.by = distance;
    words_[at.word] = packed(jump);
  }
  // Code arrives here from more than one place.
  void meet() { seal(); held_ = -1; }
  void bind(std::vector<Patch>& all) {
    for (const Patch& at : all) patch(at);
    if (!all.empty()) meet();
    all.clear();
  }
  // Writes a jump taken when `condition` is `when`.
  Patch jump_if(Entry condition, bool when) {
    const bool compares = pending_.shape == Pending::Two && binary(pending_.opcode)->branch[0][0][0];
    if (condition.at == Entry::Register && pending_.valid && (compares || pending_.shape == Pending::Zero)) {
      const Pending made = pending_;
      words_.resize(made.at);
      const std::size_t at = begin(compares ? binary(made.opcode)->branch[made.a][made.b][when] : test(made.opcode >= 0x51, made.a, made.b, made.nonzero).branch[when]);
      word(Jump{made.operands.a, made.operands.b, 0});
      if (made.b == Imm) word(made.value);
      return {at, at + 1, false};
    }
    const int f = form_of(condition);
    const std::size_t at = begin(ops_.jump_if[f][when]);
    word(Jump{static_cast<std::uint16_t>(condition.slot), 0, 0});
    return {at, at + 1, false};
  }
  Control& target(u32 depth) { if (depth >= control_.size()) fail("unknown label"); return control_[control_.size() - 1 - depth]; }
  static const std::vector<Type>& label(const Control& block) { return block.opcode == 0x03 ? block.start : block.end; }
  void leave(Control& block, Patch at) {
    if (block.opcode == 0x03) patch(at, static_cast<std::int32_t>(static_cast<std::int64_t>(block.begins) - static_cast<std::int64_t>(at.from)));
    else block.leaves.push_back(at);
  }
  // `count` settled values from the top of the stack go where the label wants them, then the jump.
  void go(Control& block, std::size_t count) {
    const std::size_t from = stack_.size() - count;
    for (std::size_t i = 0; i < count; ++i) write_copy(home(block.height + i), home(from + i));
    const std::size_t at = begin(ops_.jump);
    word(Jump{});
    leave(block, {at, at + 1, false});
  }
  void never() {
    Control& block = control_.back();
    stack_.resize(block.height);
    in_register_ = -1;
    block.unreachable = true;
    seal();
  }
  void enter(u8 opcode) {
    auto [start, end] = block_type();
    Entry condition;
    if (opcode == 0x04) condition = pop(Type::I32);
    std::vector<Entry> given = pop(start);
    Control block{.opcode = opcode, .start = start, .end = std::move(end), .height = stack_.size(), .dead = !live()};
    if (!block.dead) {
      settle(given);
      // The condition may be in the accumulator: nothing written here replaces it.
      settle_stack();
      if (opcode == 0x04) block.otherwise.push_back(jump_if(condition, false));
      if (opcode == 0x03) { meet(); block.begins = words_.size(); }
    }
    control_.push_back(std::move(block));
    push(start);
  }
  void write_return(std::vector<Entry>& values) {
    if (values.empty()) { begin(ops_.return_none); return; }
    if (values.size() == 1) {
      const Entry& value = values.front();
      const int f = value.at == Entry::Constant ? Imm : form(value);
      begin(ops_.return_one[f]);
      word(pack(value.slot));
      if (f == Imm) word(value.value);
      return;
    }
    settle(values);
    begin(ops_.return_many);
    word(Jump{static_cast<std::uint16_t>(values.front().slot), 0, static_cast<std::int32_t>(values.size())});
  }
  void otherwise() {
    Control& block = control_.back();
    if (block.opcode != 0x04) fail("else without if");
    std::vector<Entry> values = pop(block.end);
    if (stack_.size() != block.height) fail("type mismatch: values remaining on the stack at the end of the block");
    if (live()) {
      settle(values);
      const std::size_t at = begin(ops_.jump);
      word(Jump{});
      block.leaves.push_back({at, at + 1, false});
    }
    block.opcode = 0x05;
    block.unreachable = false;
    if (!block.dead) bind(block.otherwise);
    push(block.start);
  }
  void end() {
    Control& block = control_.back();
    if (block.opcode == 0x04 && block.start != block.end) fail("type mismatch: an if without an else must leave what it takes");
    std::vector<Entry> values = pop(block.end);
    if (stack_.size() != block.height) fail("type mismatch: values remaining on the stack at the end of the block");
    if (block.opcode == 0) {
      if (live() && !block.leaves.empty()) settle(values);
      if (!block.leaves.empty()) {
        bind(block.leaves);
        for (std::size_t i = 0; i < values.size(); ++i) values[i] = {.type = values[i].type, .slot = home(i), .home = home(i)};
      }
      write_return(values);
      control_.pop_back();
      return;
    }
    if (live()) settle(values);
    if (!block.dead) { bind(block.leaves); bind(block.otherwise); }
    const std::vector<Type> results = std::move(block.end);
    control_.pop_back();
    push(results);
  }
  void branch(bool conditional) {
    Entry condition;
    const u32 depth = in_.number();
    if (conditional) condition = pop(Type::I32);
    Control& block = target(depth);
    const std::vector<Type> types = label(block);
    std::vector<Entry> values = pop(types);
    if (live()) {
      settle(values);
      const bool there = values.empty() || stack_.size() == block.height;
      if (conditional && there) leave(block, jump_if(condition, true));
      else {
        std::vector<Patch> over;
        if (conditional) over.push_back(jump_if(condition, false));
        push(values);
        go(block, values.size());
        pop(types);
        for (const Patch& at : over) patch(at); // the accumulator is the same on both ways here
        seal();
      }
    }
    if (conditional) push(values); else never();
  }
  void branch_table() {
    const u32 count = in_.count();
    std::vector<u32> depths(std::size_t{count} + 1);
    for (u32& depth : depths) depth = in_.number();
    Entry index = pop(Type::I32);
    const std::size_t arity = label(target(depths.back())).size();
    std::vector<Entry> values;
    for (const u32 depth : depths) {
      const std::vector<Type>& types = label(target(depth));
      if (types.size() != arity) fail("type mismatch: a br_table's labels differ");
      std::vector<Entry> now;
      for (std::size_t i = types.size(); i--;) now.insert(now.begin(), pop(types[i]));
      push(now);
      values = std::move(now);
    }
    for (std::size_t i = 0; i < arity; ++i) pop();
    if (live()) {
      settle(values);
      const int f = form_of(index);
      const std::size_t at = begin(ops_.jump_table[f]);
      word(Jump{static_cast<std::uint16_t>(index.slot), 0, static_cast<std::int32_t>(count)});
      const std::size_t first = words_.size();
      words_.resize(first + depths.size());
      push(values);
      std::vector<std::pair<u32, std::size_t>> stubs; // depth, first word
      for (std::size_t i = 0; i < depths.size(); ++i) {
        Control& block = target(depths[i]);
        const Patch slot{at, first + i, true};
        if (!arity || stack_.size() - arity == block.height) { leave(block, slot); continue; }
        auto stub = std::find_if(stubs.begin(), stubs.end(), [&](const auto& item) { return item.first == depths[i]; });
        if (stub == stubs.end()) {
          stubs.emplace_back(depths[i], words_.size());
          stub = stubs.end() - 1;
          held_ = -1;
          go(block, arity);
        }
        patch(slot, static_cast<std::int32_t>(static_cast<std::int64_t>(stub->second) - static_cast<std::int64_t>(at)));
      }
    }
    never();
  }
  void call(const FuncType& type, bool indirect, u32 index, u32 table) {
    Entry which;
    if (indirect) which = pop(Type::I32);
    std::vector<Entry> values = pop(type.params);
    if (live()) {
      if (indirect && which.at != Entry::Local) settle(which);
      settle(values);
      spill();
      const auto a = static_cast<std::uint16_t>(home(stack_.size()));
      if (indirect) {
        begin(ops_.call_indirect);
        word(Jump{a, static_cast<std::uint16_t>(which.slot), static_cast<std::int32_t>(index)});
        word(u64{table});
      } else {
        begin(ops_.call);
        word(Jump{a, 0, static_cast<std::int32_t>(index)});
      }
      held_ = -1;
    }
    push(type.results);
  }
  void select(const Type* given) {
    Entry condition = pop(Type::I32), b = given ? pop(*given) : pop(), a = given ? pop(*given) : pop();
    const Type type = given ? *given : a.type != Type::Unknown ? a.type : b.type;
    if (!given) {
      if (is_ref(a.type) || is_ref(b.type)) fail("type mismatch: select needs its type for references");
      if (a.type != Type::Unknown && b.type != Type::Unknown && a.type != b.type) fail("type mismatch: select between two types");
    }
    if (!live()) return push(type);
    for (Entry* entry : {&a, &b}) if (entry->at == Entry::Register) settle(*entry);
    for (Entry* entry : {&a, &b}) if (entry->at == Entry::Constant) settle(*entry);
    const int f = form_of(condition);
    begin_value(type, ops_.select[f][0], ops_.select[f][1]);
    word(pack(a.slot, b.slot, 0, condition.slot));
  }
  u32 table() { const u32 index = in_.number(); if (index >= module_.tables.size()) fail("unknown table"); return index; }
  void memory() { if (in_.byte() != 0) fail("zero byte expected"); if (module_.memories.empty()) fail("unknown memory 0"); }

  void operation() {
    const u8 opcode = in_.byte();
    if (binary(opcode)) return two(opcode);
    if (load(opcode)) return read(opcode);
    if (store(opcode)) return write(opcode);
    switch (opcode) {
      case 0x00: if (live()) begin(ops_.unreachable); return never();
      case 0x01: return;
      case 0x02: case 0x03: case 0x04: return enter(opcode);
      case 0x05: return otherwise();
      case 0x0b: return end();
      case 0x0c: return branch(false);
      case 0x0d: return branch(true);
      case 0x0e: return branch_table();
      case 0x0f: {
        std::vector<Entry> values = pop(type_.results);
        if (live()) write_return(values);
        return never();
      }
      case 0x10: {
        const u32 index = in_.number();
        if (index >= module_.functions.size()) fail("unknown function");
        return call(module_.types[module_.functions[index]], false, index, 0);
      }
      case 0x11: {
        const u32 type = in_.number(), index = table();
        if (type >= module_.types.size()) fail("unknown type");
        if (module_.tables[index].element != Type::FuncRef) fail("type mismatch: call_indirect through a table of references");
        return call(module_.types[type], true, type, index);
      }
      case 0x1a: pop(); return;
      case 0x1b: return select(nullptr);
      case 0x1c: {
        if (in_.number() != 1) fail("invalid result arity");
        const Type type = in_.value_type();
        return select(&type);
      }
      case 0x20: { const u32 index = local(); return push(Entry{.type = locals_[index], .at = live() ? Entry::Local : Entry::Home, .slot = index}); }
      case 0x21: return set_local(false);
      case 0x22: return set_local(true);
      case 0x23: {
        const u32 index = in_.number();
        if (index >= module_.globals.size()) fail("unknown global");
        if (!live()) return push(module_.globals[index].type);
        begin_value(module_.globals[index].type, ops_.global_get[0], ops_.global_get[1]);
        word(pack(0));
        return word(u64{index});
      }
      case 0x24: {
        const u32 index = in_.number();
        if (index >= module_.globals.size()) fail("unknown global");
        if (!module_.globals[index].is_mutable) fail("global is immutable");
        Entry value = pop(module_.globals[index].type);
        if (!live()) return;
        const int f = form_of(value);
        begin(ops_.global_set[f]);
        word(pack(value.slot));
        return word(u64{index});
      }
      case 0x25: { const u32 index = table(); return in_place(ops_.table_get, {Type::I32}, {module_.tables[index].element}, index); }
      case 0x26: { const u32 index = table(); return in_place(ops_.table_set, {Type::I32, module_.tables[index].element}, {}, index); }
      case 0x3f: {
        memory();
        if (!live()) return push(Type::I32);
        begin_value(Type::I32, ops_.memory_size[0], ops_.memory_size[1]);
        return word(pack(0));
      }
      case 0x40: memory(); return in_place(ops_.memory_grow, {Type::I32}, {Type::I32}, 0);
      case 0x41: return push(Entry{.type = Type::I32, .at = Entry::Constant, .value = static_cast<u32>(in_.signed32())});
      case 0x42: return push(Entry{.type = Type::I64, .at = Entry::Constant, .value = static_cast<u64>(in_.signed64())});
      case 0x43: return push(Entry{.type = Type::F32, .at = Entry::Constant, .value = in_.fixed<u32>()});
      case 0x44: return push(Entry{.type = Type::F64, .at = Entry::Constant, .value = in_.fixed<u64>()});
      case 0x45: case 0x50: return zero(opcode);
      case 0xa7: return relabel(Type::I64, Type::I32);
      case 0xbc: return relabel(Type::F32, Type::I32);
      case 0xbd: return relabel(Type::F64, Type::I64);
      case 0xbe: return relabel(Type::I32, Type::F32);
      case 0xbf: return relabel(Type::I64, Type::F64);
      case 0xd0: return push(Entry{.type = in_.ref_type(), .at = Entry::Constant});
      case 0xd1: {
        Entry value = pop();
        if (value.type != Type::Unknown && !is_ref(value.type)) fail("type mismatch: ref.is_null of a number");
        if (!live()) return push(Type::I32);
        if (value.at == Entry::Constant) settle(value);
        return two(0x51, value, Entry{.type = Type::I64, .at = Entry::Constant});
      }
      case 0xd2: {
        const u32 index = in_.number();
        if (index >= module_.functions.size()) fail("unknown function");
        if (!declared_.contains(index)) fail("undeclared function reference");
        return in_place(ops_.function_reference, {}, {Type::FuncRef}, index);
      }
      case 0xfc: return prefixed(in_.number());
      case 0xfd: fail("SIMD is not supported");
      default: break;
    }
    if (unary(opcode)) return one(opcode);
    fail("illegal opcode");
  }
  void prefixed(u32 opcode) {
    if (opcode < 8) return one(0x100 + opcode);
    const std::vector<Type> three{Type::I32, Type::I32, Type::I32};
    switch (opcode) {
      case 8: {
        const u32 index = in_.number();
        memory();
        if (!counted_data_) fail("data count section required");
        if (index >= module_.data.size()) fail("unknown data segment");
        return in_place(ops_.memory_init, three, {}, index);
      }
      case 9: {
        const u32 index = in_.number();
        if (!counted_data_) fail("data count section required");
        if (index >= module_.data.size()) fail("unknown data segment");
        return in_place(ops_.data_drop, {}, {}, index);
      }
      case 10: memory(); memory(); return in_place(ops_.memory_copy, three, {}, 0);
      case 11: memory(); return in_place(ops_.memory_fill, three, {}, 0);
      case 12: {
        const u32 index = in_.number(), to = table();
        if (index >= module_.elements.size()) fail("unknown elem segment");
        if (module_.elements[index].element != module_.tables[to].element) fail("type mismatch: table.init");
        return in_place(ops_.table_init, three, {}, to, index);
      }
      case 13: {
        const u32 index = in_.number();
        if (index >= module_.elements.size()) fail("unknown elem segment");
        return in_place(ops_.element_drop, {}, {}, index);
      }
      case 14: {
        const u32 to = table(), from = table();
        if (module_.tables[to].element != module_.tables[from].element) fail("type mismatch: table.copy");
        return in_place(ops_.table_copy, three, {}, to, from);
      }
      case 15: { const u32 index = table(); return in_place(ops_.table_grow, {module_.tables[index].element, Type::I32}, {Type::I32}, index); }
      case 16: { const u32 index = table(); return in_place(ops_.table_size, {}, {Type::I32}, index); }
      case 17: { const u32 index = table(); return in_place(ops_.table_fill, {Type::I32, module_.tables[index].element, Type::I32}, {}, index); }
      default: fail("illegal opcode");
    }
  }

  const Module& module_;
  const std::set<u32>& declared_;
  const bool counted_data_;
  const FuncType& type_;
  Reader in_;
  const Other& ops_;
  std::vector<Type> locals_;
  std::vector<Entry> stack_;
  std::vector<Control> control_;
  std::vector<u64> words_;
  std::size_t deepest_ = 0;
  Pending pending_;
  std::pair<std::size_t, Handler> written_{}; // the last operation, and its handler for one more slot
  // Stores to one address that nothing has come after.
  struct Stores { std::size_t at = 0; u32 base = 0, align = 0, count = 0; u64 item = 0; } stores_;
  std::int64_t in_register_ = -1; // the entry of stack_ that is only in the accumulator
  std::int64_t held_ = -1;        // a slot whose value the accumulator also has
};

// ---- the module around them ----
Limits limits(Reader& in, u64 most, const char* what) {
  const u8 flags = in.byte();
  if (flags > 1) fail(flags == 3 ? "shared memory is not supported" : "malformed limits flags");
  Limits out;
  out.minimum = in.number();
  if (flags & 1) out.maximum = in.number();
  if (out.minimum > most || ((flags & 1) && out.maximum > most)) fail(std::string(what) + " size must be at most " + std::to_string(most));
  if ((flags & 1) && out.minimum > out.maximum) fail("size minimum must not be greater than maximum");
  return out;
}
TableType table_type(Reader& in) {
  const Type element = in.ref_type();
  return {element, limits(in, 0xffffffffull, "table")};
}
GlobalType global_type(Reader& in) {
  const Type type = in.value_type();
  const u8 is_mutable = in.byte();
  if (is_mutable > 1) fail("malformed mutability");
  return {type, is_mutable == 1};
}

class ModuleCompiler {
public:
  explicit ModuleCompiler(std::span<const u8> bytes) : in_(bytes.data(), bytes.data() + bytes.size()) {}
  std::shared_ptr<const Module> run() {
    if (in_.left() < 4 || std::memcmp(in_.skip(4), "\0asm", 4)) fail("magic header not detected");
    if (in_.left() < 4 || std::memcmp(in_.skip(4), "\1\0\0\0", 4)) fail("unknown binary version");
    // The order sections come in; the data count (12) goes before the code (10).
    static constexpr int kOrder[] = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 10};
    int last = 0;
    while (!in_.done()) {
      const u8 id = in_.byte();
      Reader section = in_.part(in_.number());
      if (id == 0) {
        std::string name = section.name();
        const std::size_t size = section.left();
        const u8* const from = section.skip(size);
        out_.custom.emplace_back(std::move(name), std::vector<u8>(from, from + size));
        continue;
      }
      if (id > 12) fail("malformed section id");
      if (kOrder[id] <= last) fail("unexpected content after last section");
      last = kOrder[id];
      (this->*kSections[id])(section);
      if (!section.done()) fail("section size mismatch");
    }
    if (bodies_.size() != out_.functions.size() - out_.imported_functions) fail("function and code section have inconsistent lengths");
    if (counted_data_ && data_count_ != out_.data.size()) fail("data count and data section have inconsistent lengths");
    // Bodies come before the data they may name: all is known only now.
    for (std::size_t i = 0; i < bodies_.size(); ++i)
      out_.codes.push_back(FunctionCompiler(out_, declared_, counted_data_, out_.functions[out_.imported_functions + i], bodies_[i]).run());
    const auto function = [](Type type) { return type == Type::FuncRef; };
    out_.shares_functions = !out_.tables.empty() || std::any_of(out_.globals.begin(), out_.globals.end(), [&](const GlobalType& item) { return function(item.type); }) ||
        std::any_of(out_.types.begin(), out_.types.end(), [&](const FuncType& item) {
          return std::any_of(item.params.begin(), item.params.end(), function) || std::any_of(item.results.begin(), item.results.end(), function);
        });
    auto made = std::make_shared<Module>(std::move(out_));
    native::translate(*made);
    return made;
  }

private:
  u32 type_index(Reader& in) { const u32 index = in.number(); if (index >= out_.types.size()) fail("unknown type"); return index; }
  void types(Reader& in) {
    for (u32 count = in.count(); count--;) {
      if (in.byte() != 0x60) fail("malformed type");
      FuncType type;
      for (u32 i = in.count(); i--;) type.params.push_back(in.value_type());
      for (u32 i = in.count(); i--;) type.results.push_back(in.value_type());
      if (type.params.size() > 1000 || type.results.size() > 1000) fail("too many parameters or results");
      out_.types.push_back(std::move(type));
    }
  }
  void imports(Reader& in) {
    for (u32 count = in.count(); count--;) {
      Import item;
      item.module = in.name();
      item.name = in.name();
      const u8 kind = in.byte();
      if (kind > 3) fail("malformed import kind");
      item.kind = static_cast<Kind>(kind);
      switch (item.kind) {
        case Kind::Func: item.type = type_index(in); out_.functions.push_back(item.type); ++out_.imported_functions; break;
        case Kind::Table: item.table = table_type(in); out_.tables.push_back(item.table); break;
        case Kind::Memory: item.memory = limits(in, kMaxPages, "memory"); out_.memories.push_back(item.memory); break;
        case Kind::Global: item.global = global_type(in); out_.globals.push_back(item.global); ++out_.imported_globals; break;
      }
      out_.imports.push_back(std::move(item));
    }
    if (out_.memories.size() > 1) fail("multiple memories");
  }
  void functions(Reader& in) { for (u32 count = in.count(); count--;) out_.functions.push_back(type_index(in)); }
  void tables(Reader& in) { for (u32 count = in.count(); count--;) out_.tables.push_back(table_type(in)); }
  void memories(Reader& in) {
    for (u32 count = in.count(); count--;) out_.memories.push_back(limits(in, kMaxPages, "memory"));
    if (out_.memories.size() > 1) fail("multiple memories");
  }
  ConstExpr constant(Reader& in, Type wanted) {
    ConstExpr out;
    Type type = Type::Unknown;
    for (bool any = false;; any = true) {
      const u8 opcode = in.byte();
      if (opcode == 0x0b) { if (!any) fail("type mismatch: an empty constant expression"); break; }
      switch (opcode) {
        case 0x41: out.value = static_cast<u32>(in.signed32()); type = any ? Type::Unknown : Type::I32; break;
        case 0x42: out.value = static_cast<u64>(in.signed64()); type = any ? Type::Unknown : Type::I64; break;
        case 0x43: out.value = in.fixed<u32>(); type = any ? Type::Unknown : Type::F32; break;
        case 0x44: out.value = in.fixed<u64>(); type = any ? Type::Unknown : Type::F64; break;
        case 0xd0: type = in.ref_type(); if (any) type = Type::Unknown; break;
        case 0xd2:
          out = {ConstExpr::RefFunc, 0, in.number()};
          if (out.index >= out_.functions.size()) fail("unknown function");
          declared_.insert(out.index);
          type = any ? Type::Unknown : Type::FuncRef;
          break;
        case 0x23:
          out = {ConstExpr::GlobalGet, 0, in.number()};
          if (out.index >= out_.globals.size()) fail("unknown global");
          if (out_.globals[out.index].is_mutable) fail("constant expression required");
          type = any ? Type::Unknown : out_.globals[out.index].type;
          break;
        default: fail("constant expression required");
      }
    }
    if (type != wanted) fail("type mismatch: constant expression");
    return out;
  }
  void globals(Reader& in) {
    for (u32 count = in.count(); count--;) {
      const GlobalType type = global_type(in);
      out_.global_values.push_back(constant(in, type.type));
      out_.globals.push_back(type);
    }
  }
  void exports(Reader& in) {
    std::set<std::string> names;
    for (u32 count = in.count(); count--;) {
      Export item;
      item.name = in.name();
      const u8 kind = in.byte();
      if (kind > 3) fail("malformed export kind");
      item.kind = static_cast<Kind>(kind);
      item.index = in.number();
      const std::size_t known[] = {out_.functions.size(), out_.tables.size(), out_.memories.size(), out_.globals.size()};
      if (item.index >= known[kind]) fail("unknown export");
      if (!names.insert(item.name).second) fail("duplicate export name");
      if (item.kind == Kind::Func) declared_.insert(item.index);
      out_.exports.push_back(std::move(item));
    }
  }
  void start(Reader& in) {
    out_.start = in.number();
    if (static_cast<u64>(out_.start) >= out_.functions.size()) fail("unknown function");
    const FuncType& type = out_.types[out_.functions[static_cast<std::size_t>(out_.start)]];
    if (!type.params.empty() || !type.results.empty()) fail("start function");
  }
  void elements(Reader& in) {
    for (u32 count = in.count(); count--;) {
      const u32 flags = in.number();
      if (flags > 7) fail("malformed elements segment kind");
      Segment out;
      out.mode = !(flags & 1) ? Segment::Active : flags & 2 ? Segment::Declarative : Segment::Passive;
      const bool expressions = flags & 4;
      if (out.mode == Segment::Active) {
        if (flags & 2) out.target = in.number();
        if (out.target >= out_.tables.size()) fail("unknown table");
        out.offset = constant(in, Type::I32);
      }
      if (flags & 3) {
        if (expressions) out.element = in.ref_type();
        else if (in.byte() != 0) fail("malformed element kind");
      }
      if (out.mode == Segment::Active && out_.tables[out.target].element != out.element) fail("type mismatch: element segment");
      for (u32 items = in.count(); items--;) {
        if (expressions) { out.items.push_back(constant(in, out.element)); continue; }
        const u32 index = in.number();
        if (index >= out_.functions.size()) fail("unknown function");
        declared_.insert(index);
        out.items.push_back({ConstExpr::RefFunc, 0, index});
      }
      if (out.items.size() > kMaxItems) fail("too many elements");
      out_.elements.push_back(std::move(out));
    }
  }
  void data_count(Reader& in) { data_count_ = in.number(); counted_data_ = true; }
  void code(Reader& in) { for (u32 count = in.count(); count--;) bodies_.push_back(in.part(in.number())); }
  void data(Reader& in) {
    for (u32 count = in.count(); count--;) {
      const u32 flags = in.number();
      if (flags > 2) fail("malformed data segment kind");
      Segment out;
      if (flags == 2 && in.number() != 0) fail("unknown memory");
      if (flags != 1) {
        out.mode = Segment::Active;
        if (out_.memories.empty()) fail("unknown memory 0");
        out.offset = constant(in, Type::I32);
      }
      const u32 size = in.number();
      const u8* const from = in.skip(size);
      out.bytes.assign(from, from + size);
      out_.data.push_back(std::move(out));
    }
  }
  static constexpr void (ModuleCompiler::*kSections[])(Reader&) = {
      nullptr, &ModuleCompiler::types, &ModuleCompiler::imports, &ModuleCompiler::functions, &ModuleCompiler::tables, &ModuleCompiler::memories,
      &ModuleCompiler::globals, &ModuleCompiler::exports, &ModuleCompiler::start, &ModuleCompiler::elements, &ModuleCompiler::code,
      &ModuleCompiler::data, &ModuleCompiler::data_count};

  Reader in_;
  Module out_;
  std::vector<Reader> bodies_;
  std::set<u32> declared_; // functions ref.func may name
  bool counted_data_ = false;
  u32 data_count_ = 0;
};
}

const char* type_name(Type type) {
  switch (type) {
    case Type::I32: return "i32";
    case Type::I64: return "i64";
    case Type::F32: return "f32";
    case Type::F64: return "f64";
    case Type::FuncRef: return "funcref";
    case Type::ExternRef: return "externref";
    default: return "unknown";
  }
}
std::shared_ptr<const Module> compile(std::span<const std::uint8_t> bytes) { return ModuleCompiler(bytes).run(); }
}
