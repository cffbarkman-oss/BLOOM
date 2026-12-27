// Synthetic, offline checks of the runtime type guards in base58.ts.
// Each rejected value notes what the unguarded codec did with it, so a reader
// can see why the guard exists. Values reach these functions from JSON and
// `as any` casts, so the TypeScript signature alone protects nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Base58Error, decodeBase58, encodeBase58, isBase58 } from "../src/base58.js";

/** Calls a codec function with a value its signature forbids. */
const loose = <T>(fn: (value: T) => unknown) => (value: unknown) => fn(value as T);
const encodeLoose = loose(encodeBase58);
const decodeLoose = loose(decodeBase58);
const isBase58Loose = loose(isBase58);

/** Records every proxy trap, to prove a guard rejects without touching the value. */
function recordingProxy(target: object): { proxy: object; touched: string[] } {
  const touched: string[] = [];
  const proxy = new Proxy(target, {
    get(t, key, receiver) { touched.push("get " + String(key)); return Reflect.get(t, key, receiver); },
    has(t, key) { touched.push("has " + String(key)); return Reflect.has(t, key); },
    ownKeys(t) { touched.push("ownKeys"); return Reflect.ownKeys(t); },
    getOwnPropertyDescriptor(t, key) { touched.push("descriptor " + String(key)); return Reflect.getOwnPropertyDescriptor(t, key); },
  });
  return { proxy, touched };
}

// Unguarded: arrays of digit strings were walked like text, and a Set was iterated.
const digitIterables: [string, unknown][] = [
  ["array of two digit strings", ["1", "2"]],
  ["array of one digit string", ["z"]],
  ["array-like with digit strings", { length: 2, 0: "1", 1: "2" }],
  ["boxed string", new String("11111111111111111111111111111111")],
  ["set of digit strings", new Set(["1", "2"])],
];
// Unguarded: results varied, from empty bytes to unrelated errors to an accidental false.
const otherNonStrings: [string, unknown][] = [
  ["empty array", []],
  ["number", 58],
  ["bigint", 58n],
  ["boolean", true],
  ["null", null],
  ["undefined", undefined],
  ["symbol", Symbol("base58")],
  ["plain object", {}],
  ["function", () => "1"],
  ["byte array", new Uint8Array([49, 50])],
];

test("isBase58 returns false for every non-string input instead of iterating or throwing", () => {
  for (const [label, value] of [...digitIterables, ...otherNonStrings]) {
    assert.equal(isBase58Loose(value), false, label);
  }
});

test("decodeBase58 throws TypeError naming the received type for every non-string", () => {
  const expected: Record<string, string> = {
    "array of two digit strings": "array", "array of one digit string": "array", "empty array": "array",
    "array-like with digit strings": "object", "boxed string": "object", "set of digit strings": "object",
    "plain object": "object", "byte array": "object", number: "number", bigint: "bigint",
    boolean: "boolean", null: "null", undefined: "undefined", symbol: "symbol", function: "function",
  };
  for (const [label, value] of [...digitIterables, ...otherNonStrings]) {
    assert.throws(() => decodeLoose(value), {
      name: "TypeError",
      message: "decodeBase58 expects a string, received " + expected[label],
    }, label);
  }
});

test("decodeBase58 no longer turns an array or a number into bytes", () => {
  // Unguarded results: ["1", "2"] gave bytes [0, 1]; [] and 58 gave zero bytes.
  for (const value of [["1", "2"], [], 58]) {
    assert.throws(() => decodeLoose(value), TypeError);
  }
});

test("encodeBase58 throws TypeError for every value that is not a Uint8Array instance", () => {
  const rejected: [string, unknown, string][] = [
    // Unguarded: encoded as if each element were a byte.
    ["number array", [1, 2, 3], "array"],
    ["array-like of bytes", { length: 2, 0: 7, 1: 9 }, "object"],
    // Unguarded: values over 255 were ORed in unmasked, so outputs collided with other inputs.
    ["out-of-range number array", [256], "array"],
    ["Uint16Array", new Uint16Array([65535]), "object"],
    // Unguarded: negative words produced an empty string.
    ["Int8Array", new Int8Array([-1]), "object"],
    // Unguarded: no length, so these encoded silently to the empty string.
    ["ArrayBuffer", new ArrayBuffer(4), "object"],
    ["DataView", new DataView(new ArrayBuffer(4)), "object"],
    ["plain object", {}, "object"],
    // Unguarded: each digit character was read as a byte value.
    ["digit string", "123", "string"],
    ["Uint8ClampedArray", new Uint8ClampedArray([1, 2]), "object"],
    ["number", 0, "number"],
    ["null", null, "null"],
    ["undefined", undefined, "undefined"],
  ];
  for (const [label, value, received] of rejected) {
    assert.throws(() => encodeLoose(value), {
      name: "TypeError",
      message: "encodeBase58 expects a Uint8Array, received " + received,
    }, label);
  }
});

test("type errors never echo the rejected value and are not Base58Error", () => {
  const marker = "SecretMarker";
  for (const call of [() => decodeLoose([marker]), () => encodeLoose([marker]), () => encodeLoose(marker)]) {
    assert.throws(call, (error: unknown) => {
      assert.ok(error instanceof TypeError);
      assert.ok(!(error instanceof Base58Error));
      assert.ok(!error.message.includes(marker), error.message);
      return true;
    });
  }
});

test("decodeBase58 and isBase58 reject a non-string before reading any of its properties", () => {
  const forDecode = recordingProxy({ length: 1, 0: "1" });
  assert.throws(() => decodeLoose(forDecode.proxy), TypeError);
  assert.deepEqual(forDecode.touched, []);

  const forCheck = recordingProxy(["1"]);
  assert.equal(isBase58Loose(forCheck.proxy), false);
  assert.deepEqual(forCheck.touched, []);
});

test("encodeBase58 still accepts Buffer, offset views and subclasses with identical output", () => {
  const raw = Uint8Array.from([0, 0, 9, 128, 255, 1]);
  const expected = encodeBase58(raw);
  assert.equal(expected.startsWith("11"), true);
  assert.equal(encodeBase58(Buffer.from(raw)), expected);

  const padded = new Uint8Array(raw.length + 3);
  padded.set(raw, 2);
  const view = padded.subarray(2, 2 + raw.length);
  assert.equal(view.byteOffset, 2);
  assert.equal(encodeBase58(view), expected);

  class TaggedBytes extends Uint8Array {}
  assert.equal(encodeBase58(TaggedBytes.from(raw)), expected);
  assert.deepEqual(decodeBase58(expected), raw);
});

test("string inputs keep their behaviour, including Base58Error on bad characters", () => {
  assert.equal(encodeBase58(new Uint8Array(0)), "");
  assert.deepEqual(decodeBase58(""), new Uint8Array(0));
  assert.equal(isBase58(""), false);
  assert.equal(isBase58("1"), true);
  assert.equal(isBase58("1O"), false);
  assert.equal(isBase58("\u{1F436}"), false);
  assert.throws(() => decodeBase58("1O"), (error: unknown) => {
    assert.ok(error instanceof Base58Error);
    assert.equal(error.input, "1O");
    assert.equal(error.message, "Invalid base58 character: O");
    return true;
  });
});
