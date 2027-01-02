import assert from "node:assert/strict";
import { test } from "node:test";
import { Base58Error, decodeBase58, encodeBase58 } from "../src/base58.js";

// Differential tests of the fixed-width base58 paths. `oldEncode` and `oldDecode` are test-local
// copies of the BigInt-only functions, so each result is compared with the first version. All bytes
// are synthetic and seeded: no key, network, environment or file is read.

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const CHUNK = 58n ** 5n;
const TOO_BIG = 2n ** 256n;

function oldEncode(bytes: Uint8Array): string {
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) leadingZeros += 1;
  let value = 0n;
  for (let i = leadingZeros; i < bytes.length; i += 1) value = (value << 8n) | BigInt(bytes[i] as number);
  let encoded = "";
  while (value > 0n) {
    encoded = (ALPHABET[Number(value % 58n)] as string) + encoded;
    value /= 58n;
  }
  return "1".repeat(leadingZeros) + encoded;
}

function oldDecode(value: string): Uint8Array {
  let leadingZeros = 0;
  while (leadingZeros < value.length && value[leadingZeros] === "1") leadingZeros += 1;
  let decoded = 0n;
  for (let i = leadingZeros; i < value.length; i += 1) {
    const char = value[i] as string;
    const digit = ALPHABET.indexOf(char);
    if (digit === -1) throw new Base58Error("Invalid base58 character: " + char, value);
    decoded = decoded * 58n + BigInt(digit);
  }
  let hex = decoded === 0n ? "" : decoded.toString(16);
  if (hex.length % 2 === 1) hex = "0" + hex;
  const body = new Uint8Array(hex.length / 2);
  for (let i = 0; i < body.length; i += 1) body[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const out = new Uint8Array(leadingZeros + body.length);
  out.set(body, leadingZeros);
  return out;
}

/** Seeded mulberry32: the same whole numbers in [0, bound) on every run. */
function seededInt(seed: number): (bound: number) => number {
  let state = seed;
  return (bound) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * bound);
  };
}

const hexOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

/** The value as a big-endian 32-byte key. */
function key32(value: bigint): Uint8Array {
  assert.ok(value >= 0n && value < TOO_BIG);
  return new Uint8Array(Buffer.from(value.toString(16).padStart(64, "0"), "hex"));
}

function valueOf32(bytes: Uint8Array): bigint {
  return BigInt("0x" + hexOf(bytes));
}

/** The value in base58 digits, without leading "1" characters. */
function digitsOf(value: bigint): string {
  let text = "";
  for (let rest = value; rest > 0n; rest /= 58n) text = (ALPHABET[Number(rest % 58n)] as string) + text;
  return text;
}

function randomKey(next: (bound: number) => number): Uint8Array {
  return Uint8Array.from({ length: 32 }, () => next(256));
}

/** Checks both directions of one input against the old functions. */
function assertKeyParity(bytes: Uint8Array, label: string): void {
  const text = encodeBase58(bytes);
  assert.equal(text, oldEncode(bytes), label + " encode");
  assert.equal(hexOf(decodeBase58(text)), hexOf(bytes), label + " round trip");
  assert.equal(hexOf(oldDecode(text)), hexOf(bytes), label + " old decode");
}

function assertTextParity(text: string, label: string): number {
  const got = decodeBase58(text);
  assert.ok(got instanceof Uint8Array, label);
  assert.equal(hexOf(got), hexOf(oldDecode(text)), label);
  return got.length;
}

function errorOf(run: () => unknown): Base58Error {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Base58Error, String(error));
    return error;
  }
  return assert.fail("expected a Base58Error");
}

function assertSameError(text: string, label: string): void {
  const got = errorOf(() => decodeBase58(text));
  const want = errorOf(() => oldDecode(text));
  assert.equal(got.message, want.message, label);
  assert.equal(got.input, text, label);
  assert.equal(want.input, text, label);
}

/** Counts BigInt(...) calls: the BigInt path makes one per byte or digit, the fixed paths none. */
function bigIntCalls(run: () => unknown): number {
  const original = globalThis.BigInt;
  let calls = 0;
  globalThis.BigInt = new Proxy(original, {
    apply(target, self, args) {
      calls += 1;
      return Reflect.apply(target, self, args);
    },
  });
  try {
    run();
  } finally {
    globalThis.BigInt = original;
  }
  return calls;
}

test("a 32-byte key is encoded and decoded without BigInt", () => {
  const next = seededInt(1);
  for (const bytes of [new Uint8Array(32), new Uint8Array(32).fill(255), randomKey(next), randomKey(next)]) {
    const text = oldEncode(bytes);
    assert.equal(bigIntCalls(() => encodeBase58(bytes)), 0);
    assert.equal(bigIntCalls(() => decodeBase58(text)), 0);
  }
  for (let length = 32; length <= 44; length += 1) {
    assert.equal(bigIntCalls(() => decodeBase58("1" + "z".repeat(length - 1))), 0, String(length));
  }
});

test("other sizes and larger values still take the BigInt path", () => {
  for (const length of [1, 31, 33, 64]) {
    const bytes = new Uint8Array(length).fill(7);
    assert.equal(bigIntCalls(() => encodeBase58(bytes)), length);
  }
  for (const length of [31, 45]) assert.equal(bigIntCalls(() => decodeBase58("2".repeat(length))), length);
  assert.equal(bigIntCalls(() => decodeBase58("1".repeat(13) + "2".repeat(32))), 32);
  assert.equal(bigIntCalls(() => decodeBase58("z".repeat(44))), 44);
});

test("all-zero and all-0xff keys match", () => {
  assertKeyParity(new Uint8Array(32), "all zero");
  assert.equal(encodeBase58(new Uint8Array(32)), "1".repeat(32));
  assertKeyParity(new Uint8Array(32).fill(255), "all 0xff");
  assert.equal(encodeBase58(new Uint8Array(32).fill(255)).length, 44);
});

test("each count of leading zero bytes, 0 to 32, becomes as many ones", () => {
  const next = seededInt(2);
  for (let zeros = 0; zeros <= 32; zeros += 1) {
    for (const first of [1, 57, 58, 255]) {
      const bytes = randomKey(next).fill(0, 0, zeros);
      if (zeros < 32) bytes[zeros] = first;
      assertKeyParity(bytes, zeros + " zero bytes then " + first);
      const text = encodeBase58(bytes);
      assert.equal(text.length - text.replace(/^1+/, "").length, zeros);
    }
  }
});

test("limb, byte and five-digit chunk boundaries match", () => {
  const values = new Set<bigint>();
  const add = (value: bigint): void => {
    for (const near of [value - 1n, value, value + 1n]) if (near >= 0n && near < TOO_BIG) values.add(near);
  };
  for (let bits = 0n; bits <= 256n; bits += 1n) add(2n ** bits);
  for (let digits = 0n; digits <= 43n; digits += 1n) {
    add(58n ** digits);
    add(57n * 58n ** digits);
  }
  // Chunks that are all zero inside the value must keep their five "1" digits.
  for (let high = 1n; high <= 8n; high += 1n) {
    for (let low = 0n; low < high; low += 1n) add(3n * CHUNK ** high + 5n * CHUNK ** low);
  }
  assert.ok(values.size > 900, String(values.size));
  for (const value of values) assertKeyParity(key32(value), value.toString(16));
});

test("6,000 seeded random keys match", () => {
  const next = seededInt(3);
  for (let i = 0; i < 5_000; i += 1) assertKeyParity(randomKey(next), "random " + i);
  // Mostly 0x00 and 0xff bytes, which reach the largest and smallest limbs and remainders.
  for (let i = 0; i < 1_000; i += 1) {
    const bytes = Uint8Array.from({ length: 32 }, () => [0, 255, next(256)][next(3)] as number);
    assertKeyParity(bytes, "extreme " + i);
  }
});

test("44-character values around and above 2^256 match", () => {
  assert.equal(assertTextParity(digitsOf(TOO_BIG - 1n), "largest key"), 32);
  assert.equal(assertTextParity(digitsOf(TOO_BIG), "2^256"), 33);
  assert.equal(assertTextParity(digitsOf(TOO_BIG + 1n), "2^256 + 1"), 33);
  assert.equal(assertTextParity("z".repeat(44), "largest text"), 33);
  const next = seededInt(4);
  const span = 58n ** 44n - TOO_BIG;
  for (let i = 0; i < 500; i += 1) {
    const text = digitsOf(TOO_BIG + (valueOf32(randomKey(next)) * span) / TOO_BIG);
    assert.equal(text.length, 44);
    assert.equal(assertTextParity(text, "above 2^256 " + i), 33);
  }
});

test("text of 31 to 45 characters keeps its own decoded length", () => {
  const next = seededInt(5);
  const lengths = new Set<number>();
  for (let length = 31; length <= 45; length += 1) {
    for (let ones = 0; ones <= length; ones += 1) {
      for (const first of ["2", "z"]) {
        const tail = Array.from({ length: Math.max(0, length - ones - 1) }, () => ALPHABET[next(58)]).join("");
        const text = "1".repeat(ones) + (ones < length ? first : "") + tail;
        assert.equal(text.length, length);
        lengths.add(assertTextParity(text, length + " characters, " + ones + " ones, then " + first));
      }
    }
  }
  // Never padded or cut to 32 bytes.
  assert.equal(decodeBase58("1".repeat(44)).length, 44);
  assert.equal(decodeBase58("2".repeat(32)).length, 23);
  for (const length of [23, 31, 32, 33, 44]) assert.ok(lengths.has(length), String(length));
});

test("a bad character at every position throws the same error", () => {
  const next = seededInt(6);
  // U+00B1 and U+0131 equal "1" when cut to seven or eight bits. The last two are half a pair and a pair.
  const bad = [
    "0", "O", "I", "l", " ", "\u0000", "\u007f", "\u0080", "\u00b1", "\u0131", "\uffff", "\ud83d", "\u{1F436}",
  ];
  const texts = [
    "1".repeat(32), "z".repeat(44), encodeBase58(new Uint8Array(32).fill(255)), encodeBase58(randomKey(next)),
    "1".repeat(5) + "2".repeat(33),
  ];
  let cases = 0;
  for (const text of texts) {
    for (let at = 0; at < text.length; at += 1) {
      for (const char of bad) {
        const broken = text.slice(0, at) + char + text.slice(at + 1);
        assertSameError(broken, JSON.stringify(char) + " at " + at + " of " + text.length);
        cases += 1;
      }
    }
  }
  assert.ok(cases > 2_000, String(cases));
  assert.equal(errorOf(() => decodeBase58("2".repeat(20) + "0" + "2".repeat(10) + "O")).message, "Invalid base58 character: 0");
});

test("input lengths 0, 1, 31, 33 and 64 match", () => {
  const next = seededInt(7);
  for (const length of [0, 1, 31, 33, 64]) {
    for (const fill of [0, 1, 255]) assertKeyParity(new Uint8Array(length).fill(fill), length + " bytes of " + fill);
    for (let i = 0; i < 50; i += 1) {
      assertKeyParity(Uint8Array.from({ length }, () => next(256)), length + " random bytes");
    }
  }
});

test("a Buffer and an odd-offset view match and stay unchanged", () => {
  const bytes = randomKey(seededInt(8));
  const before = hexOf(bytes);
  const padded = new Uint8Array(40).fill(9);
  padded.set(bytes, 3);
  for (const view of [bytes, Buffer.from(bytes), padded.subarray(3, 35)]) {
    assert.equal(encodeBase58(view), oldEncode(bytes));
    assert.equal(hexOf(view), before);
  }
});

test("results are fresh: no input or output is remembered", () => {
  const bytes = randomKey(seededInt(9));
  const text = encodeBase58(bytes);
  const first = decodeBase58(text);
  const before = hexOf(first);
  first.fill(0);
  assert.equal(hexOf(decodeBase58(text)), before);
  bytes[31] = (bytes[31] as number) ^ 1;
  assert.notEqual(encodeBase58(bytes), text);
  assert.equal(encodeBase58(bytes), oldEncode(bytes));
});

test("32-long values of the wrong type are refused before any property is read", () => {
  const touched: string[] = [];
  const watch = (target: object): string => new Proxy(target, {
    get(t, key, receiver) {
      touched.push(String(key));
      return Reflect.get(t, key, receiver);
    },
  }) as unknown as string;
  for (const value of [watch(new Array(32).fill("1")), watch({ length: 32 }), watch(new String("1".repeat(32)))]) {
    assert.throws(() => decodeBase58(value), TypeError);
  }
  assert.deepEqual(touched, []);
  for (const value of [new Array(32).fill(1), { length: 32 }, new Uint8ClampedArray(32), "1".repeat(32)]) {
    assert.throws(() => encodeBase58(value as unknown as Uint8Array), TypeError);
  }
});
