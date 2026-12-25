import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { decodeBase58, encodeBase58, isBase58 } from "../src/base58.js";
import { isOnCurve, isSquareModP } from "../src/ed25519.js";
import * as solana from "../src/index.js";
import { createProgramAddress, findAssociatedTokenAddress, findProgramAddress, type ProgramAddress } from "../src/pda.js";
import { PublicKey, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM } from "../src/public-key.js";
import { jacobiModP } from "../vendor/libsecp256k1/jacobi.js";

// Differential tests: the fast curve test, PDA search and base58 codec against the BigInt code they
// replaced, copied into `reference` below with only its comments removed. All random inputs are
// synthetic and seeded; the addresses in the "recorded" test are the real ones already recorded in
// this repository.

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

  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const BASE = 58n;

  const INDEX: Record<string, number> = Object.create(null);
  for (let i = 0; i < ALPHABET.length; i += 1) {
    INDEX[ALPHABET[i] as string] = i;
  }

  class Base58Error extends Error {
    public override readonly name = "Base58Error";
    public readonly input: string;

    constructor(message: string, input: string) {
      super(message);
      this.input = input;
    }
  }

  function receivedType(value: unknown): string {
    if (value === null) {
      return "null";
    }
    return Array.isArray(value) ? "array" : typeof value;
  }

  function encodeBase58(bytes: Uint8Array): string {
    if (!(bytes instanceof Uint8Array)) {
      throw new TypeError("encodeBase58 expects a Uint8Array, received " + receivedType(bytes));
    }
    let leadingZeros = 0;
    while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
      leadingZeros += 1;
    }

    let value = 0n;
    for (let i = leadingZeros; i < bytes.length; i += 1) {
      value = (value << 8n) | BigInt(bytes[i] as number);
    }

    let encoded = "";
    while (value > 0n) {
      const remainder = Number(value % BASE);
      encoded = (ALPHABET[remainder] as string) + encoded;
      value /= BASE;
    }

    return "1".repeat(leadingZeros) + encoded;
  }

  function decodeBase58(value: string): Uint8Array {
    if (typeof value !== "string") {
      throw new TypeError("decodeBase58 expects a string, received " + receivedType(value));
    }
    if (value.length === 0) {
      return new Uint8Array(0);
    }

    let leadingZeros = 0;
    while (leadingZeros < value.length && value[leadingZeros] === "1") {
      leadingZeros += 1;
    }

    let decoded = 0n;
    for (let i = leadingZeros; i < value.length; i += 1) {
      const char = value[i] as string;
      const digit = INDEX[char];
      if (digit === undefined) {
        throw new Base58Error("Invalid base58 character: " + char, value);
      }
      decoded = decoded * BASE + BigInt(digit);
    }

    let hex = decoded === 0n ? "" : decoded.toString(16);
    if (hex.length % 2 === 1) {
      hex = "0" + hex;
    }

    const body = new Uint8Array(hex.length / 2);
    for (let i = 0; i < body.length; i += 1) {
      body[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }

    const out = new Uint8Array(leadingZeros + body.length);
    out.set(body, leadingZeros);
    return out;
  }

  function isBase58(value: string): boolean {
    if (typeof value !== "string" || value.length === 0) {
      return false;
    }
    for (const char of value) {
      if (INDEX[char] === undefined) {
        return false;
      }
    }
    return true;
  }

  class PdaNotFoundError extends Error {
    public override readonly name = "PdaNotFoundError";
  }

  function seedBytes(seed: Uint8Array | string): Uint8Array {
    const bytes = typeof seed === "string" ? new TextEncoder().encode(seed) : seed;
    if (bytes.length > 32) {
      throw new Error("Seed is longer than " + 32 + " bytes");
    }
    return bytes;
  }

  function hashCandidate(seeds: Uint8Array[], programId: PublicKey): Uint8Array {
    const hasher = createHash("sha256");
    for (const seed of seeds) {
      hasher.update(seed);
    }
    hasher.update(programId.toBytes());
    hasher.update(new TextEncoder().encode("ProgramDerivedAddress"));
    return new Uint8Array(hasher.digest());
  }

  function createProgramAddress(
    seeds: Array<Uint8Array | string>,
    programId: PublicKey,
  ): PublicKey {
    const candidate = hashCandidate(seeds.map(seedBytes), programId);
    if (isOnCurve(candidate)) {
      throw new Error("Address derived from seeds is on the ed25519 curve");
    }
    return new PublicKey(candidate);
  }

  function findProgramAddress(
    seeds: Array<Uint8Array | string>,
    programId: PublicKey,
  ): ProgramAddress {
    const encoded = seeds.map(seedBytes);
    for (let bump = 255; bump >= 0; bump -= 1) {
      try {
        const address = createProgramAddress([...encoded, new Uint8Array([bump])], programId);
        return { address, bump };
      } catch {
        continue;
      }
    }
    throw new PdaNotFoundError("Unable to find a viable program address bump");
  }

  return { isOnCurve, encodeBase58, decodeBase58, isBase58, createProgramAddress, findProgramAddress };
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

/** A call's result, or everything a caller can see of its error. */
function outcome(call: () => unknown): unknown {
  try {
    const value = call();
    if (value instanceof Uint8Array) return { type: value.constructor.name, hex: hex(value), backing: value.buffer.byteLength };
    if (value instanceof PublicKey) return { address: hex(value.toBytes()) };
    if (typeof value === "object" && value !== null && "bump" in value) {
      const found = value as ProgramAddress;
      return { address: hex(found.address.toBytes()), bump: found.bump };
    }
    return value;
  } catch (error) {
    const seen = error as Error & { input?: unknown };
    return { name: seen.name, message: seen.message, input: seen.input, typeError: error instanceof TypeError };
  }
}

test("curve test equals the reference on every edge encoding, under both sign bits", () => {
  const ys = new Set<bigint>();
  for (let k = 0n; k < 40n; k += 1n) ys.add(k).add(P - 1n - k);
  // All 19 non-canonical values, p <= y < 2^255.
  for (let y = P; y < 2n ** 255n; y += 1n) ys.add(y);
  // Powers of two and their neighbours, so every limb and word boundary is crossed.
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

test("square test is right on boundary values, on built squares and through its fallback", () => {
  const euler = (a: bigint): boolean => isSquareModP(a, 0); // no batches: always the fallback
  const edges: bigint[] = [];
  for (let k = 1n; k <= 40n; k += 1n) edges.push(k, P - k);
  for (let bit = 6n; bit < 255n; bit += 1n) edges.push(2n ** bit, 2n ** bit - 1n, P - 2n ** bit);
  let undecided = 0;
  for (const a of edges) {
    const expected = euler(a);
    assert.equal(isSquareModP(a), expected, "a = " + a);
    // The symbol may stay undecided (p - 8 does) but is never wrong.
    const symbol = jacobiModP(a);
    if (symbol === 0) undecided += 1;
    else assert.equal(symbol, expected ? 1 : -1, "a = " + a);
  }
  assert.equal(jacobiModP(P - 8n), 0, "p - 8 takes the fallback");
  assert.ok(undecided < 10, "undecided " + undecided + " of " + edges.length);

  // Random values must settle: a 0 here would mean the fast path silently gave up.
  // No second implementation needed: x^2 is a square and, as p = 5 mod 8, 2 is not, so 2 * x^2 is not.
  const random = seeded(2);
  for (let i = 0; i < 3000; i += 1) {
    const x = BigInt("0x" + hex(randomBytes(random, 32))) % (P - 1n) + 1n;
    const square = (x * x) % P;
    const nonSquare = (2n * square) % P;
    assert.equal(jacobiModP(square), 1, "x = " + x);
    assert.equal(jacobiModP(nonSquare), -1, "x = " + x);
    if (i < 60) {
      // Stopping early at any point must give the same answers, by the fallback.
      for (const batches of [0, 1, 20, 28, 30]) {
        assert.equal(isSquareModP(square, batches), true, "x = " + x + ", batches " + batches);
        assert.equal(isSquareModP(nonSquare, batches), false, "x = " + x + ", batches " + batches);
      }
    }
  }
  assert.equal("isSquareModP" in solana || "jacobiModP" in solana, false, "both stay inside the package");
});

test("curve test is right on 32-byte inputs that need the fallback", () => {
  const d = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
  // y chosen so that u * v is a value the symbol loop leaves undecided. One point on each side, so a
  // fallback that always says yes, or always no, fails here.
  const rare: Array<[string, bigint, boolean]> = [
    ["63d130f23ac832b58033f99a0a1327c53da1ba4351dfda0ee420faf7149ff012", P - 29n, false],
    ["92e575e2eb0bf44282386132b3353e8b41d4541bbe7e5b603d7643f4d9425726", 950n, true],
  ];
  for (const [text, uv, expected] of rare) {
    const bytes = Uint8Array.from(Buffer.from(text, "hex"));
    const y = BigInt("0x" + hex(bytes.slice().reverse()));
    assert.equal((((y * y - 1n) * (d * y * y + 1n)) % P + P) % P, uv, text);
    assert.equal(jacobiModP(uv), 0, "the loop leaves u * v = " + uv + " undecided");
    assert.equal(reference.isOnCurve(bytes), expected, text);
    assert.equal(isOnCurve(bytes), expected, text);
  }
});

test("recorded addresses are reproduced", () => {
  const pump = new PublicKey("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
  const seedFor = (seed: string, key: string): Array<Uint8Array | string> => [seed, new PublicKey(key).toBytes()];
  // packages/pumpfun fixtures (the recorded launch) and creator-vault.test.ts, whose vectors come from a
  // separate Python implementation. Bumps below 255 mean earlier candidates were on the curve.
  const recorded: Array<[string, string, string, number]> = [
    ["bonding-curve", "GT3gDL4ZQUX3gxeXpg1jHN6PjcPyioqR7ZxxgLnKpump", "A1EEHmwKiF95BPZpeRnG1udU6cwFrLZbuXuUPRFdathJ", 255],
    ["creator-vault", "GPapF9HDwQbieFBx9Hdp9ibpg8oPZwcR9u1RTsLkuZxm", "2YsXzneqBCko4sWr1sNWSb8JPZDquZTpWaeKvz81pL77", 254],
    ["creator-vault", "4sx4AcnbZzZEZC1azTpH3FhCNYio2NLcyC3tvn5ob3p2", "G53qK2K3iNtcTKKurfatUDhngkSMy2fAngyGN2MBHtHM", 254],
    ["creator-vault", SYSTEM_PROGRAM.toBase58(), "2DR3iqRPVThyRLVJnwjPW1qiGWrp8RUFfHVjMbZyhdNc", 255],
  ];
  for (const [seed, key, address, bump] of recorded) {
    const found = findProgramAddress(seedFor(seed, key), pump);
    assert.equal(found.address.toBase58(), address);
    assert.equal(found.bump, bump);
    assert.deepEqual(outcome(() => found), outcome(() => reference.findProgramAddress(seedFor(seed, key), pump)));
  }
  const ata = findAssociatedTokenAddress(
    new PublicKey("HMjMJZsQp6ykQyNSk8ZdmcJnNg5w9tRdU3q1DG3sW4ag"),
    new PublicKey("C6CSnQBoSQG8ShsHjAuVHFK7DusAfA4iJbKLJeMbpump"),
    TOKEN_2022_PROGRAM,
  );
  assert.equal(ata.address.toBase58(), "5m2VhMMi7i15ReNSVs9PfK44YbV46jLp5Gku2eEsf2bM");
});

test("program address search equals the reference, errors included", () => {
  const random = seeded(3);
  const bumps = new Set<number>();
  for (let i = 0; i < 300; i += 1) {
    // Lengths up to 33: a seed one byte too long must fail the same way.
    const seeds = Array.from({ length: random(5) }, () => (random(4) === 0 ? "creator-vault" : randomBytes(random, random(34))));
    const program = new PublicKey(randomBytes(random, 32));
    const expected = outcome(() => reference.findProgramAddress(seeds, program));
    assert.deepEqual(outcome(() => findProgramAddress(seeds, program)), expected);
    assert.deepEqual(outcome(() => createProgramAddress(seeds, program)), outcome(() => reference.createProgramAddress(seeds, program)));
    bumps.add((expected as { bump: number }).bump);
  }
  assert.ok(bumps.has(255) && bumps.has(254) && bumps.has(253) && bumps.has(undefined as never), "bumps " + [...bumps]);

  const program = new PublicKey(randomBytes(random, 32));
  const sparse: unknown[] = ["a"];
  sparse[2] = "b";
  const odd: Array<[string, unknown, unknown]> = [
    ["33-character string", ["x".repeat(33)], program],
    ["32 bytes in 16 characters", ["\u00e9".repeat(16)], program],
    ["33 bytes in 17 characters", ["\u00e9".repeat(16) + "x"], program],
    ["number array", [[1, 2, 3]], program],
    ["number", [7], program],
    ["null", [null], program],
    ["undefined", [undefined], program],
    ["hole", sparse, program],
    ["array-like", [{ length: 4 }], program],
    ["Uint16Array", [new Uint16Array([1, 2, 3])], program],
    ["DataView", [new DataView(new ArrayBuffer(5))], program],
    ["no seed list", undefined, program],
    ["no program", ["a"], undefined],
    ["program as text", ["a"], program.toBase58()],
    ["program of three bytes", ["a"], { toBytes: () => new Uint8Array(3) }],
    ["program with number array", ["a"], { toBytes: () => [1, 2] }],
  ];
  for (const [label, seeds, owner] of odd) {
    const args = [seeds, owner] as [Uint8Array[], PublicKey];
    assert.deepEqual(outcome(() => findProgramAddress(...args)), outcome(() => reference.findProgramAddress(...args)), label);
    assert.deepEqual(outcome(() => createProgramAddress(...args)), outcome(() => reference.createProgramAddress(...args)), label);
  }
});

test("base58 encoding equals the reference and round-trips", () => {
  const random = seeded(4);
  const inputs: Uint8Array[] = [];
  for (let length = 0; length <= 70; length += 1) {
    inputs.push(new Uint8Array(length), new Uint8Array(length).fill(0xff), randomBytes(random, length));
    // One low byte behind zeros, and one high byte in front of them.
    inputs.push(Uint8Array.from({ length }, (_, i) => (i === length - 1 ? 1 : 0)), Uint8Array.from({ length }, (_, i) => (i === 0 ? 1 : 0)));
  }
  // Powers of 58 and their neighbours: runs of zero digits and of the last digit "z".
  for (let power = 1; power <= 45; power += 1) {
    for (const value of [58n ** BigInt(power) - 1n, 58n ** BigInt(power), 58n ** BigInt(power) + 1n]) {
      const text = value.toString(16);
      inputs.push(Uint8Array.from(Buffer.from(text.length % 2 === 0 ? text : "0" + text, "hex")));
    }
  }
  for (let i = 0; i < 2000; i += 1) {
    const bytes = randomBytes(random, i % 2 === 0 ? 32 : random(100));
    if (i % 5 === 0) bytes.fill(0, 0, random(bytes.length + 1));
    inputs.push(bytes);
  }
  for (const length of [400, 1232, 1233]) inputs.push(randomBytes(random, length));
  for (const bytes of inputs) {
    const before = hex(bytes);
    const text = encodeBase58(bytes);
    assert.equal(text, reference.encodeBase58(bytes), before);
    assert.equal(hex(bytes), before, "input must not change");
    assert.deepEqual(outcome(() => decodeBase58(text)), outcome(() => reference.decodeBase58(text)), text);
    assert.equal(hex(decodeBase58(text)), before);
  }
  const backing = randomBytes(random, 48);
  assert.equal(encodeBase58(backing.subarray(5, 37)), reference.encodeBase58(backing.subarray(5, 37)));
  assert.equal(encodeBase58(Buffer.from(backing)), reference.encodeBase58(backing));
});

test("base58 decoding equals the reference on valid, invalid and non-string input", () => {
  const random = seeded(5);
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const invalid = ["0", "O", "I", "l", " ", "+", "\n", "\u0000", "\u007f", "\u00e9", "\u0131", "\ud83d\ude00", "\ud83d", "\uff11"];
  const texts = ["", "1", "11", "z", "1".repeat(32), "z".repeat(44), "1".repeat(100) + "2", "__proto__", "constructor", "toString", ...invalid];
  for (let i = 0; i < 3000; i += 1) {
    let text = "1".repeat(random(3) === 0 ? random(6) : 0);
    for (let left = random(i % 50 === 0 ? 700 : 70); left > 0; left -= 1) text += alphabet[random(58)];
    if (i % 3 === 0) {
      // One or two bad characters: the first one must be the one named.
      for (let bad = 1 + random(2); bad > 0; bad -= 1) {
        const at = random(text.length + 1);
        text = text.slice(0, at) + invalid[random(invalid.length)] + text.slice(at);
      }
    }
    texts.push(text);
  }
  for (const text of texts) {
    assert.deepEqual(outcome(() => decodeBase58(text)), outcome(() => reference.decodeBase58(text)), JSON.stringify(text));
    assert.equal(isBase58(text), reference.isBase58(text));
  }
  const others: unknown[] = [null, undefined, 1, 1n, true, Symbol("s"), {}, [], ["1", "2"], new String("11"), new Uint8Array([49]),
    new Uint16Array(2), new Uint8ClampedArray(2), new ArrayBuffer(2), () => "1"];
  for (const value of others) {
    assert.deepEqual(outcome(() => decodeBase58(value as string)), outcome(() => reference.decodeBase58(value as string)));
    assert.deepEqual(outcome(() => encodeBase58(value as Uint8Array)), outcome(() => reference.encodeBase58(value as Uint8Array)));
    assert.equal(isBase58(value as string), reference.isBase58(value as string));
  }
});
