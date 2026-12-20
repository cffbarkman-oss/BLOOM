import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { ByteReader, bytesEqual, concatBytes, fromHex, toHex, utf8 } from "../src/bytes.js";

// Synthetic inputs only: every value below is made up, and nothing is read from a chain.

/** Pass a deliberately mistyped value through the typed signatures. */
const bad = (value: unknown): never => value as never;

const VIEW = "typed array or DataView of another type or realm";

/** Values that are not a Uint8Array of this realm, with the kind the error text names. */
const NOT_BYTES: Array<[unknown, string]> = [
  [[1, 2], "array"],
  ["ab", "string"],
  [null, "null"],
  [undefined, "undefined"],
  [7, "number"],
  [7n, "bigint"],
  [true, "boolean"],
  [Symbol("s"), "symbol"],
  [() => 0, "function"],
  [new ArrayBuffer(2), "ArrayBuffer"],
  [new Uint16Array(2), VIEW],
  [new Int8Array(2), VIEW],
  [new Uint8ClampedArray(2), VIEW],
  [new DataView(new ArrayBuffer(2)), VIEW],
  [{ length: 2, 0: 1, 1: 2 }, "object"],
  [Object.create(Uint8Array.prototype), "object"],
];

const refused = (what: string, kind: string) => ({
  name: "TypeError",
  message: what + " must be a Uint8Array, got " + kind,
});

test("Uint8Array and Buffer inputs, views included, keep working", () => {
  const backing = Uint8Array.of(9, 1, 2, 3, 9);
  const view = backing.subarray(1, 4); // byteOffset 1: only [1, 2, 3] is visible
  assert.deepEqual([...concatBytes(Uint8Array.of(0), Buffer.from([4, 5]), new Uint8Array(0), view)], [0, 4, 5, 1, 2, 3]);
  assert.deepEqual([...concatBytes()], []);
  assert.equal(bytesEqual(view, Buffer.from([1, 2, 3])), true);
  assert.equal(bytesEqual(view, Uint8Array.of(1, 2, 4)), false);
  assert.equal(bytesEqual(view, Uint8Array.of(1, 2)), false);
  assert.equal(bytesEqual(new Uint8Array(0), Buffer.alloc(0)), true);
  assert.equal(toHex(view), "010203");
  assert.equal(toHex(Buffer.from([0, 15, 16, 255])), "000f10ff");
  assert.equal(toHex(new Uint8Array(0)), "");
  const reader = new ByteReader(view);
  assert.equal(reader.u8(), 1);
  assert.deepEqual([...reader.rest()], [2, 3]);
  assert.equal(new ByteReader(Buffer.from([7])).u8(), 7);
});

test("non-Uint8Array inputs are refused with a TypeError naming the kind", () => {
  const ok = Uint8Array.of(1);
  for (const [value, kind] of NOT_BYTES) {
    assert.throws(() => concatBytes(ok, bad(value)), refused("concatBytes: part 1", kind), kind);
    assert.throws(() => concatBytes(bad(value), ok), refused("concatBytes: part 0", kind), kind);
    assert.throws(() => bytesEqual(bad(value), ok), refused("bytesEqual: a", kind), kind);
    assert.throws(() => bytesEqual(ok, bad(value)), refused("bytesEqual: b", kind), kind);
    assert.throws(() => toHex(bad(value)), refused("toHex: bytes", kind), kind);
    assert.throws(() => new ByteReader(bad(value)), refused("ByteReader: data", kind), kind);
  }
});

test("values once read silently as bytes now throw", () => {
  // Each line returned a value before this change.
  assert.throws(() => bytesEqual(bad([1, 2]), Uint8Array.of(1, 2)), TypeError); // was true
  assert.throws(() => bytesEqual(bad({}), bad({})), TypeError); // was true: both lengths undefined
  assert.throws(() => bytesEqual(bad(Uint16Array.of(1)), Uint8Array.of(1)), TypeError); // was true
  assert.throws(() => toHex(bad("ab")), TypeError); // was "0a0b"
  assert.throws(() => toHex(bad([256])), TypeError); // was "100", an odd-length hex string
  assert.throws(() => concatBytes(bad("ab")), TypeError); // was two zero bytes
  assert.throws(() => new ByteReader(bad("\u0001")), TypeError); // u8() returned a string
});

test("a Proxy claiming the Uint8Array prototype is refused", () => {
  let gets = 0;
  const forged = new Proxy(Uint8Array.of(1, 2), {
    get(_target, key) {
      gets += 1;
      return key === "length" ? 2 : 300;
    },
    getPrototypeOf: () => Uint8Array.prototype,
  });
  assert.equal(forged instanceof Uint8Array, true);
  assert.throws(() => new ByteReader(forged), refused("ByteReader: data", "object")); // u8() read 300
  assert.throws(() => toHex(forged), refused("toHex: bytes", "object"));
  assert.throws(() => bytesEqual(forged, Uint8Array.of(44, 44)), refused("bytesEqual: a", "object"));
  assert.throws(() => concatBytes(forged), refused("concatBytes: part 0", "object"));
  assert.equal(gets, 0, "a forged length or byte value is never read");
});

test("a Uint8Array from another realm is refused until copied", () => {
  const foreign: unknown = runInNewContext("new Uint8Array([1, 2])");
  assert.equal(foreign instanceof Uint8Array, false);
  assert.throws(() => toHex(bad(foreign)), refused("toHex: bytes", VIEW));
  assert.throws(() => new ByteReader(bad(foreign)), refused("ByteReader: data", VIEW));
  const copy = new Uint8Array(bad(foreign));
  assert.equal(toHex(copy), "0102");
  assert.equal(new ByteReader(copy).u16(), 0x0201);
});

test("fromHex refuses non-string input before reading it", () => {
  const cases: Array<[unknown, string]> = [
    [123, "number"],
    [null, "null"],
    [undefined, "undefined"],
    [["ab"], "array"],
    [new String("ab"), "object"], // decoded to [0xab] before this change
    [Uint8Array.of(0xab), "Uint8Array"],
    [0xabn, "bigint"],
  ];
  for (const [value, kind] of cases) {
    assert.throws(() => fromHex(bad(value)), { name: "TypeError", message: "fromHex: hex must be a string, got " + kind }, kind);
  }
  assert.deepEqual(fromHex("0xAb01"), Uint8Array.of(0xab, 0x01));
  assert.deepEqual(fromHex("0x"), Uint8Array.of());
  assert.deepEqual(fromHex("00ff"), Uint8Array.of(0, 255));
});

test("utf8 refuses non-string values without coercing them", () => {
  let toStringCalls = 0;
  const coercible = { toString: () => { toStringCalls += 1; return "x"; } };
  const cases: Array<[unknown, string]> = [
    [123, "number"], // encoded as "123" before this change
    [0, "number"],
    [null, "null"],
    [undefined, "undefined"],
    [true, "boolean"],
    [1n, "bigint"],
    [Symbol("s"), "symbol"],
    [new String("a"), "object"],
    [["a"], "array"],
    [Uint8Array.of(0x61), "Uint8Array"],
    [coercible, "object"],
  ];
  for (const [value, kind] of cases) {
    assert.throws(() => utf8(bad(value)), { name: "TypeError", message: "utf8: value must be a string, got " + kind }, kind);
  }
  assert.equal(toStringCalls, 0);
});

test("utf8 refuses lone surrogates and reports their index", () => {
  // Before this change each one encoded as EF BF BD, the bytes of U+FFFD.
  const cases: Array<[string, number]> = [
    ["\uD800", 0],
    ["\uDBFF", 0],
    ["\uDC00", 0],
    ["\uDFFF", 0],
    ["a\uD800b", 1],
    ["ab\uD83D", 2], // high surrogate cut off at the end
    ["\uDE00x", 0], // low surrogate with no high before it
    ["\uDC00\uD800", 0], // a pair in the wrong order
    ["\uD800\uD800\uDC00", 0], // the first high has no low; the second pair is valid
    ["\uD83D\uDE00\uD83D", 2], // a valid pair, then a lone high
  ];
  for (const [value, at] of cases) {
    assert.throws(
      () => utf8(value),
      { name: "TypeError", message: "utf8: lone UTF-16 surrogate at index " + at + " has no UTF-8 encoding" },
      JSON.stringify(value),
    );
  }
});

test("utf8 encodes well-formed text byte for byte", () => {
  const cases: Array<[string, number[]]> = [
    ["", []],
    ["\u0000", [0x00]],
    ["A", [0x41]],
    ["\u007F", [0x7f]],
    ["\u0080", [0xc2, 0x80]],
    ["\u07FF", [0xdf, 0xbf]],
    ["\u0800", [0xe0, 0xa0, 0x80]],
    ["\uD7FF", [0xed, 0x9f, 0xbf]], // just below the surrogate block
    ["\uE000", [0xee, 0x80, 0x80]], // just above it
    ["\uFFFD", [0xef, 0xbf, 0xbd]], // a real U+FFFD still encodes
    ["\uFFFF", [0xef, 0xbf, 0xbf]],
    ["\uD800\uDC00", [0xf0, 0x90, 0x80, 0x80]], // U+10000
    ["\uD83D\uDE00", [0xf0, 0x9f, 0x98, 0x80]],
    ["\uDBFF\uDFFF", [0xf4, 0x8f, 0xbf, 0xbf]], // U+10FFFF
    ["metadata", [0x6d, 0x65, 0x74, 0x61, 0x64, 0x61, 0x74, 0x61]],
  ];
  for (const [value, bytes] of cases) {
    assert.deepEqual([...utf8(value)], bytes, JSON.stringify(value));
  }
});

test("utf8 matches an independent encoder over every BMP code unit", () => {
  let refusedUnits = 0;
  for (let unit = 0; unit <= 0xffff; unit += 1) {
    const value = String.fromCharCode(unit);
    if (unit >= 0xd800 && unit <= 0xdfff) {
      assert.throws(() => utf8(value), TypeError, unit.toString(16));
      refusedUnits += 1;
    } else if (!bytesEqual(utf8(value), Buffer.from(value, "utf8"))) {
      assert.fail("utf8 differs from Buffer at U+" + unit.toString(16));
    }
  }
  assert.equal(refusedUnits, 0x800);
});

test("ByteReader refuses invalid lengths without moving the cursor", () => {
  const reader = new ByteReader(Uint8Array.of(1, 2, 3, 4));
  assert.equal(reader.u8(), 1);
  // skip(-1) moved the cursor back to 0 before this change, so byte 1 could be read twice.
  for (const length of [-1, -4, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 2 ** 53]) {
    const message = "ByteReader: length must be a non-negative safe integer, got " + String(length);
    assert.throws(() => reader.skip(length), { name: "RangeError", message }, String(length));
    assert.throws(() => reader.bytes(length), { name: "RangeError", message }, String(length));
  }
  for (const [length, kind] of [["2", "string"], [2n, "bigint"], [null, "null"], [undefined, "undefined"]] as const) {
    const message = "ByteReader: length must be a number, got " + kind;
    assert.throws(() => reader.skip(bad(length)), { name: "TypeError", message }, kind);
    assert.throws(() => reader.bytes(bad(length)), { name: "TypeError", message }, kind);
  }
  assert.equal(reader.position, 1);
  assert.equal(reader.remaining, 3);
  assert.deepEqual([...reader.bytes(0)], []);
  reader.skip(0);
  assert.deepEqual([...reader.bytes(3)], [2, 3, 4]);
  assert.equal(reader.remaining, 0);
  assert.throws(() => reader.skip(1), { name: "RangeError", message: "Buffer underflow: need 1 byte(s) at offset 4, have 0" });
});

test("error text names the kind, never the value", () => {
  const marker = "do-not-echo-this-value";
  for (const run of [
    () => toHex(bad(marker)),
    () => new ByteReader(bad(marker)),
    () => concatBytes(bad(marker)),
    () => bytesEqual(bad(marker), Uint8Array.of()),
    () => fromHex(bad([marker])),
    () => utf8(bad([marker])),
    () => utf8(marker + "\uD800"),
  ]) {
    assert.throws(run, (error: unknown) => error instanceof TypeError && !error.message.includes("echo"));
  }
});
