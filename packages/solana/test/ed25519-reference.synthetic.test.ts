import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { isOnCurve } from "../src/ed25519.js";
import { findProgramAddress } from "../src/pda.js";
import { PublicKey } from "../src/public-key.js";

// Differential tests: the curve test against the code it replaced (a field inverse and Euler's
// criterion), copied into `reference` with only its comments removed. All random inputs are synthetic
// and seeded.

const reference = (() => {
  const P = 2n ** 255n - 19n;

  function mod(value: bigint, modulus: bigint): bigint {
    const result = value % modulus;
    return result >= 0n ? result : result + modulus;
  }

  function modInverse(value: bigint, modulus: bigint): bigint {
    let oldR = mod(value, modulus);
    let r = modulus;
    let oldS = 1n;
    let s = 0n;

    while (r !== 0n) {
      const quotient = oldR / r;
      const nextR = oldR - quotient * r;
      oldR = r;
      r = nextR;
      const nextS = oldS - quotient * s;
      oldS = s;
      s = nextS;
    }

    if (oldR !== 1n) {
      throw new Error("Value is not invertible modulo the ed25519 field");
    }
    return mod(oldS, modulus);
  }

  function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
    let result = 1n;
    let b = mod(base, modulus);
    let e = exponent;
    while (e > 0n) {
      if ((e & 1n) === 1n) {
        result = (result * b) % modulus;
      }
      b = (b * b) % modulus;
      e >>= 1n;
    }
    return result;
  }

  const D = mod(-121665n * modInverse(121666n, P), P);

  function decompressY(bytes: Uint8Array): bigint {
    let y = 0n;
    for (let i = 31; i >= 0; i -= 1) {
      const byte = i === 31 ? (bytes[31] as number) & 0x7f : (bytes[i] as number);
      y = (y << 8n) | BigInt(byte);
    }
    return y;
  }

  function isOnCurve(bytes: Uint8Array): boolean {
    if (!(bytes instanceof Uint8Array)) {
      throw new TypeError("isOnCurve expects a Uint8Array, got " + (bytes === null ? "null" : typeof bytes));
    }
    if (bytes.length !== 32) {
      return false;
    }

    const y = decompressY(bytes);
    if (y >= P) {
      return false;
    }

    const ySquared = (y * y) % P;
    const u = mod(ySquared - 1n, P);
    const v = mod(D * ySquared + 1n, P);
    const xSquared = (u * modInverse(v, P)) % P;

    if (xSquared === 0n) {
      return true;
    }

    return modPow(xSquared, (P - 1n) / 2n, P) === 1n;
  }

  return { isOnCurve };
})();

const P = 2n ** 255n - 19n;

/** mulberry32: a small seeded generator, so a failure repeats. */
function seeded(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}
const randomBytes = (random: (below: number) => number, length: number): Uint8Array =>
  Uint8Array.from({ length }, () => random(256));

function littleEndian(value: bigint, signBit = 0): Uint8Array {
  const bytes = Uint8Array.from({ length: 32 }, (_, i) => Number((value >> BigInt(8 * i)) & 0xffn));
  bytes[31] = (bytes[31] as number) | (signBit << 7);
  return bytes;
}
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

test("curve test equals the reference on every edge encoding, under both sign bits", () => {
  const ys = new Set<bigint>();
  for (let k = 0n; k < 40n; k += 1n) ys.add(k).add(P - 1n - k);
  // All 19 non-canonical values, p <= y < 2^255.
  for (let y = P; y < 2n ** 255n; y += 1n) ys.add(y);
  // Powers of two and their neighbours, so every bit length is covered.
  for (let bit = 5n; bit < 255n; bit += 1n) ys.add(2n ** bit).add(2n ** bit - 1n);
  const answers = new Map<bigint, boolean>();
  for (const y of ys) {
    const expected = reference.isOnCurve(littleEndian(y));
    answers.set(y, expected);
    assert.equal(isOnCurve(littleEndian(y, 0)), expected, "y = " + y);
    assert.equal(isOnCurve(littleEndian(y, 1)), expected, "y = " + y + ", sign bit set");
  }
  // y = 1 and p - 1 have x = 0; y = 0 has order four; p and above are refused.
  for (const y of [0n, 1n, P - 1n]) assert.equal(answers.get(y), true, "y = " + y);
  for (let y = P; y < 2n ** 255n; y += 1n) assert.equal(answers.get(y), false, "y = " + y);
  // The two y values of the order-eight points complete the small-order set.
  for (const point of ["26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05", "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a"]) {
    const bytes = Uint8Array.from(Buffer.from(point, "hex"));
    assert.equal(isOnCurve(bytes), true, point);
    assert.equal(reference.isOnCurve(bytes), true, point);
    bytes[31] = (bytes[31] as number) | 0x80;
    assert.equal(isOnCurve(bytes), true, point + ", sign bit set");
  }
});

test("curve test equals the reference on 1,500 seeded random inputs", () => {
  const random = seeded(1);
  let onCurve = 0;
  for (let i = 0; i < 1500; i += 1) {
    const bytes = randomBytes(random, 32);
    const expected = reference.isOnCurve(bytes);
    assert.equal(isOnCurve(bytes), expected, hex(bytes));
    if (expected) onCurve += 1;
  }
  assert.ok(onCurve > 600 && onCurve < 900, "on-curve count " + onCurve);
});

test("curve test equals the reference where u * v is a special value", () => {
  // y solved so that u * v is p - 29, 950 and 1444: next to p, or very small.
  const special: Array<[string, boolean]> = [
    ["63d130f23ac832b58033f99a0a1327c53da1ba4351dfda0ee420faf7149ff012", false],
    ["92e575e2eb0bf44282386132b3353e8b41d4541bbe7e5b603d7643f4d9425726", true],
    ["ba18c1cd0b15ffce3779eeafe59a31b863adbc6ed3500688462118a00d313b0a", true],
  ];
  for (const [text, expected] of special) {
    // As a view into a larger buffer: the bytes outside the view must not matter.
    const backing = new Uint8Array(40).fill(0xff);
    backing.set(Buffer.from(text, "hex"), 5);
    const bytes = backing.subarray(5, 37);
    assert.equal(reference.isOnCurve(bytes), expected, text);
    assert.equal(isOnCurve(bytes), expected, text);
  }
});

test("program address search agrees with the reference on address and bump", () => {
  const random = seeded(3);
  const bumps = new Set<number>();
  for (let i = 0; i < 200; i += 1) {
    const seed = randomBytes(random, 32);
    const program = randomBytes(random, 32);
    let bump = 255;
    let candidate: Uint8Array;
    for (;;) {
      const hash = createHash("sha256").update(seed).update(Uint8Array.of(bump)).update(program).update("ProgramDerivedAddress");
      candidate = new Uint8Array(hash.digest());
      if (!reference.isOnCurve(candidate)) break;
      bump -= 1;
    }
    const found = findProgramAddress([seed], new PublicKey(program));
    assert.equal(hex(found.address.toBytes()), hex(candidate));
    assert.equal(found.bump, bump);
    bumps.add(bump);
  }
  assert.ok(bumps.has(255) && bumps.has(254) && bumps.has(253), "bumps " + [...bumps]);
});
