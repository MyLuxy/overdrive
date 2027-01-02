// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

// The structured clone between a page and its workers, as JSON: page.js and worker.js both start with this.
// Plain values stand for themselves; everything else is an array that starts with what it is.
function cloning({toBase64, fromBase64, Failure, moduleBytes, makeModule}) {
  const {isArray} = Array, {isView} = ArrayBuffer, {toString} = Object.prototype;
  const kViews = new Set(['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array',
    'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'DataView']);
  const kErrors = new Set(['Error', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError']);
  const kindOf = value => toString.call(value).slice(8, -1);

  function encode(root) {
    const seen = new Map();
    const refuse = what => { throw new Failure(`${what} could not be cloned.`, 'DataCloneError'); };
    const each = object => Object.keys(object).flatMap(key => [key, visit(object[key])]);
    function visit(value) {
      switch (typeof value) {
        case 'string': case 'boolean': return value;
        case 'number': return Number.isFinite(value) && !Object.is(value, -0) ? value : ['n', Object.is(value, -0) ? '-0' : String(value)];
        case 'undefined': return ['u'];
        case 'bigint': return ['i', String(value)];
        case 'object': break;
        default: refuse(typeof value === 'symbol' ? 'A symbol' : `${String(value).slice(0, 60)}`);
      }
      if (value === null) return null;
      if (seen.has(value)) return ['r', seen.get(value)];
      seen.set(value, seen.size);
      const module = moduleBytes(value);
      if (module) return ['w', toBase64(module)];
      if (isArray(value)) return ['a', value.length, each(value)];
      const kind = kindOf(value);
      if (isView(value)) {
        const name = kViews.has(kind) ? kind : refuse(`#<${kind}>`);
        return ['v', name, visit(value.buffer), value.byteOffset, name === 'DataView' ? value.byteLength : value.length];
      }
      if (value instanceof ArrayBuffer) return ['b', toBase64(new Uint8Array(value))];
      if (value instanceof Date) return ['d', visit(value.getTime())];
      if (value instanceof RegExp) return ['x', value.source, value.flags];
      if (value instanceof Map) return ['m', [...value].flatMap(([key, item]) => [visit(key), visit(item)])];
      if (value instanceof Set) return ['s', [...value].map(visit)];
      if (value instanceof Error) return ['e', kErrors.has(value.name) ? value.name : 'Error', String(value.message), typeof value.stack === 'string' ? value.stack : ''];
      if (value instanceof Boolean || value instanceof Number || value instanceof String) return ['p', visit(value.valueOf())];
      if (kind !== 'Object') refuse(`#<${kind}>`);
      return ['o', each(value)];
    }
    return JSON.stringify(visit(root));
  }

  function decode(text) {
    const seen = [];
    const keep = value => { seen.push(value); return value; };
    const fill = (object, items) => {
      for (let i = 0; i < items.length; i += 2) Object.defineProperty(object, items[i], {value: visit(items[i + 1]), writable: true, enumerable: true, configurable: true});
      return object;
    };
    function visit(item) {
      if (!isArray(item)) return item;
      const [what, one, two, three, four] = item;
      switch (what) {
        case 'n': return Number(one);
        case 'u': return undefined;
        case 'i': return BigInt(one);
        case 'r': return seen[one];
        case 'w': return keep(makeModule(fromBase64(one)));
        case 'a': { const out = keep([]); out.length = one; return fill(out, two); }
        case 'v': {
          const at = seen.length;
          seen.push(undefined);
          return seen[at] = new globalThis[one](visit(two), three, four);
        }
        case 'b': return keep(fromBase64(one).buffer);
        case 'd': return keep(new Date(visit(one)));
        case 'x': return keep(new RegExp(one, two));
        case 'm': { const out = keep(new Map()); for (let i = 0; i < one.length; i += 2) out.set(visit(one[i]), visit(one[i + 1])); return out; }
        case 's': { const out = keep(new Set()); for (const value of one) out.add(visit(value)); return out; }
        case 'e': {
          const out = keep(new globalThis[one](two));
          Object.defineProperty(out, 'stack', {value: three, writable: true, configurable: true});
          return out;
        }
        case 'p': return keep(Object(one));
        default: return fill(keep({}), one);
      }
    }
    return visit(JSON.parse(text));
  }
  return {encode, decode};
}
