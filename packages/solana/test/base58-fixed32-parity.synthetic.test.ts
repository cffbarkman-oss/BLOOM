import assert from "node:assert/strict";
import { test } from "node:test";
import { Base58Error, decodeBase58, encodeBase58 } from "../src/base58.js";

// Differential tests of the fixed-width base58 paths. `oldEncode` and `oldDecode` are test-local
// copies of the BigInt-only functions, so each result is compared with the first version. All bytes
// are synthetic and seeded: no key, network, environment or file is read.

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const CHUNK = 58n ** 5n;
const TOO_BIG = 2n ** 256n;
/** The first value that does not fit a 64-byte signature. */
const TOO_BIG_64 = 2n ** 512n;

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

/** The value as a big-endian 64-byte signature. */
function signature64(value: bigint): Uint8Array {
  assert.ok(value >= 0n && value < TOO_BIG_64);
  return new Uint8Array(Buffer.from(value.toString(16).padStart(128, "0"), "hex"));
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

function randomSignature(next: (bound: number) => number): Uint8Array {
  return Uint8Array.from({ length: 64 }, () => next(256));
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

test("a 64-byte signature is encoded and decoded without BigInt", () => {
  const next = seededInt(10);
  for (const bytes of [new Uint8Array(64), new Uint8Array(64).fill(255), randomSignature(next), randomSignature(next)]) {
    const text = oldEncode(bytes);
    assert.equal(bigIntCalls(() => encodeBase58(bytes)), 0);
    assert.equal(bigIntCalls(() => decodeBase58(text)), 0);
  }
  for (let length = 64; length <= 88; length += 1) {
    assert.equal(bigIntCalls(() => decodeBase58("1" + "z".repeat(length - 1))), 0, String(length));
  }
});

test("other sizes and larger values still take the BigInt path", () => {
  for (const length of [1, 31, 33, 63, 65]) {
    const bytes = new Uint8Array(length).fill(7);
    assert.equal(bigIntCalls(() => encodeBase58(bytes)), length);
  }
  for (const length of [31, 45, 63, 89]) assert.equal(bigIntCalls(() => decodeBase58("2".repeat(length))), length);
  assert.equal(bigIntCalls(() => decodeBase58("1".repeat(13) + "2".repeat(32))), 32);
  assert.equal(bigIntCalls(() => decodeBase58("z".repeat(44))), 44);
  assert.equal(bigIntCalls(() => decodeBase58("z".repeat(88))), 88);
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

test("all-zero and all-0xff signatures match", () => {
  assertKeyParity(new Uint8Array(64), "all zero");
  assert.equal(encodeBase58(new Uint8Array(64)), "1".repeat(64));
  assertKeyParity(new Uint8Array(64).fill(255), "all 0xff");
  assert.equal(encodeBase58(new Uint8Array(64).fill(255)).length, 88);
});

test("each count of leading zero bytes in a signature, 0 to 64, becomes as many ones", () => {
  const next = seededInt(11);
  for (let zeros = 0; zeros <= 64; zeros += 1) {
    for (const first of [1, 57, 58, 255]) {
      const bytes = randomSignature(next).fill(0, 0, zeros);
      if (zeros < 64) bytes[zeros] = first;
      assertKeyParity(bytes, zeros + " zero bytes then " + first);
      const text = encodeBase58(bytes);
      assert.equal(text.length - text.replace(/^1+/, "").length, zeros);
    }
  }
});

test("limb, byte and five-digit chunk boundaries of a signature match", () => {
  const values = new Set<bigint>();
  const add = (value: bigint): void => {
    for (const near of [value - 1n, value, value + 1n]) if (near >= 0n && near < TOO_BIG_64) values.add(near);
  };
  for (let bits = 0n; bits <= 512n; bits += 1n) add(2n ** bits);
  for (let digits = 0n; digits <= 87n; digits += 1n) {
    add(58n ** digits);
    add(57n * 58n ** digits);
  }
  for (let high = 1n; high <= 17n; high += 1n) {
    for (let low = 0n; low < high; low += 1n) add(3n * CHUNK ** high + 5n * CHUNK ** low);
  }
  assert.ok(values.size > 2_000, String(values.size));
  for (const value of values) assertKeyParity(signature64(value), value.toString(16));
});

test("22,000 seeded random signatures match", () => {
  const next = seededInt(12);
  for (let i = 0; i < 20_000; i += 1) assertKeyParity(randomSignature(next), "random " + i);
  for (let i = 0; i < 2_000; i += 1) {
    const bytes = Uint8Array.from({ length: 64 }, () => [0, 255, next(256)][next(3)] as number);
    assertKeyParity(bytes, "extreme " + i);
  }
});

test("text of 86 to 89 characters around 2^512 gives the same bytes or the same error", () => {
  assert.equal(assertTextParity(digitsOf(TOO_BIG_64 - 1n), "largest signature"), 64);
  assert.equal(assertTextParity(digitsOf(TOO_BIG_64), "2^512"), 65);
  assert.equal(assertTextParity(digitsOf(TOO_BIG_64 + 1n), "2^512 + 1"), 65);
  assert.equal(digitsOf(TOO_BIG_64).length, 88);
  const next = seededInt(13);
  const lengths = new Set<number>();
  for (let length = 86; length <= 89; length += 1) {
    lengths.add(assertTextParity("z".repeat(length), length + " times z"));
    lengths.add(assertTextParity("2" + "1".repeat(length - 1), "smallest of " + length));
    for (let i = 0; i < 500; i += 1) {
      const text = Array.from({ length }, () => ALPHABET[next(58)]).join("");
      lengths.add(assertTextParity(text, length + " characters, text " + i));
      const at = next(length);
      assertSameError(text.slice(0, at) + "0OIl"[next(4)] + text.slice(at + 1), length + " characters, bad at " + at);
    }
  }
  for (const length of [63, 64, 65]) assert.ok(lengths.has(length), String(length));
  // Close to the limit, where only the last limbs differ.
  for (let i = 0; i < 500; i += 1) {
    const distance = valueOf32(randomKey(next)) >> BigInt(next(256));
    assert.equal(assertTextParity(digitsOf(TOO_BIG_64 - 1n - distance), "below 2^512 " + i), 64);
    assert.equal(assertTextParity(digitsOf(TOO_BIG_64 + distance), "above 2^512 " + i), 65);
  }
});

test("text of 63 to 89 characters keeps its own decoded length", () => {
  const next = seededInt(14);
  const lengths = new Set<number>();
  for (let length = 63; length <= 89; length += 1) {
    for (let ones = 0; ones <= length; ones += 1) {
      for (const first of ["2", "z"]) {
        const tail = Array.from({ length: Math.max(0, length - ones - 1) }, () => ALPHABET[next(58)]).join("");
        const text = "1".repeat(ones) + (ones < length ? first : "") + tail;
        assert.equal(text.length, length);
        lengths.add(assertTextParity(text, length + " characters, " + ones + " ones, then " + first));
      }
    }
  }
  // Never padded or cut to 64 bytes.
  assert.equal(decodeBase58("1".repeat(88)).length, 88);
  assert.equal(decodeBase58("2".repeat(64)).length, 47);
  for (const length of [47, 63, 64, 65, 88]) assert.ok(lengths.has(length), String(length));
});

test("a bad character at every position of a signature throws the same error", () => {
  const next = seededInt(15);
  const bad = ["0", "O", "I", "l", " ", "\u0000", "\u0080", "\u00b1", "\u0131", "\uffff", "\ud83d", "\u{1F436}"];
  const texts = ["1".repeat(64), "z".repeat(88), encodeBase58(randomSignature(next))];
  for (const text of texts) {
    for (let at = 0; at < text.length; at += 1) {
      for (const char of bad) {
        assertSameError(text.slice(0, at) + char + text.slice(at + 1), JSON.stringify(char) + " at " + at + " of " + text.length);
      }
    }
  }
  assert.equal(errorOf(() => decodeBase58("2".repeat(50) + "l" + "2".repeat(30) + "O")).message, "Invalid base58 character: l");
});

test("a signature cut out of a transaction matches, and nothing is changed or remembered", () => {
  // The transport encodes bytes 1 to 65 of a signed packet, which is a view at an odd offset.
  const bytes = randomSignature(seededInt(16));
  const packet = new Uint8Array(200).fill(9);
  packet.set(bytes, 1);
  const before = hexOf(packet);
  for (const view of [bytes, Buffer.from(bytes), packet.subarray(1, 65)]) assert.equal(encodeBase58(view), oldEncode(bytes));
  assert.equal(hexOf(packet), before);

  const text = encodeBase58(bytes);
  decodeBase58(text).fill(0);
  assert.equal(hexOf(decodeBase58(text)), hexOf(bytes));
  bytes[63] = (bytes[63] as number) ^ 1;
  assert.notEqual(encodeBase58(bytes), text);
  assert.equal(encodeBase58(bytes), oldEncode(bytes));
});

test("an array that claims more bytes than it holds is refused, never filled up with zeros", () => {
  for (const [held, claimed] of [[20, 32], [31, 32], [40, 64], [63, 64], [0, 64]] as const) {
    for (const fill of [0, 7]) {
      const bytes = Object.defineProperty(new Uint8Array(held).fill(fill), "length", { value: claimed });
      let want: unknown;
      try { oldEncode(bytes); } catch (error) { want = error; }
      assert.ok(want instanceof TypeError);
      assert.throws(() => encodeBase58(bytes), { name: "TypeError", message: want.message }, held + " as " + claimed);
    }
  }
});

test("64-long values of the wrong type are refused", () => {
  for (const value of [new Array(64).fill("1"), { length: 64 }, new String("1".repeat(64)), new Uint8Array(64)]) {
    assert.throws(() => decodeBase58(value as unknown as string), TypeError);
  }
  for (const value of [new Array(64).fill(1), { length: 64 }, new Uint8ClampedArray(64), "1".repeat(64)]) {
    assert.throws(() => encodeBase58(value as unknown as Uint8Array), TypeError);
  }
});

test("50,000 signature decodes stay within the latency budget: p99 under 100 microseconds", () => {
  const next = seededInt(17);
  const texts = Array.from({ length: 1_000 }, () => oldEncode(randomSignature(next)));
  let bytes = 0;
  for (let i = 0; i < 5_000; i += 1) bytes += decodeBase58(texts[i % texts.length] as string).length;
  const samples = new Float64Array(50_000);
  for (let i = 0; i < samples.length; i += 1) {
    const text = texts[i % texts.length] as string;
    const start = process.hrtime.bigint();
    bytes += decodeBase58(text).length;
    samples[i] = Number(process.hrtime.bigint() - start);
  }
  assert.equal(bytes, 55_000 * 64);
  const p99 = samples.sort()[Math.floor(samples.length * 0.99)] as number;
  assert.ok(p99 < 100_000, "p99 was " + p99 + " ns");
});
