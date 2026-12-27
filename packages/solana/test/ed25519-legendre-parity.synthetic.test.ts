import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { isOnCurve } from "../src/ed25519.js";
import { MAX_SEED_LENGTH, PDA_MARKER, PdaNotFoundError, createProgramAddress, findProgramAddress } from "../src/pda.js";
import { PublicKey } from "../src/public-key.js";

// Differential tests of the curve check and the program address search. All inputs are synthetic and
// seeded. Three answers to "is this y on the curve" are compared, each by a different method:
// - src/ed25519.ts: the Jacobi symbol of u * v;
// - `oldIsOnCurve`: the first version, a field inverse and Euler's criterion by square and multiply;
// - `chainIsOnCurve`: Euler's criterion on u * v by one fixed addition chain.
// The chain is an oracle here and not the shipped code, because the Jacobi loop is several times faster.

const P = 2n ** 255n - 19n;
const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
const LOW_255_BITS = 2n ** 255n - 1n;

function mod(value: bigint): bigint {
  const result = value % P;
  return result >= 0n ? result : result + P;
}

function readY(bytes: Uint8Array): bigint {
  let y = 0n;
  for (let i = 31; i >= 0; i -= 1) {
    const byte = i === 31 ? (bytes[31] as number) & 0x7f : (bytes[i] as number);
    y = (y << 8n) | BigInt(byte);
  }
  return y;
}

function modInverse(value: bigint): bigint {
  let oldR = mod(value);
  let r = P;
  let oldS = 1n;
  let s = 0n;
  while (r !== 0n) {
    const quotient = oldR / r;
    [oldR, r] = [r, oldR - quotient * r];
    [oldS, s] = [s, oldS - quotient * s];
  }
  assert.equal(oldR, 1n);
  return mod(oldS);
}

function modPow(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  let b = mod(base);
  for (let e = exponent; e > 0n; e >>= 1n) {
    if ((e & 1n) === 1n) result = (result * b) % P;
    b = (b * b) % P;
  }
  return result;
}

/** The curve check as first shipped, input rules included. */
function oldIsOnCurve(bytes: Uint8Array): boolean {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError("isOnCurve expects a Uint8Array, got " + (bytes === null ? "null" : typeof bytes));
  }
  if (bytes.length !== 32) return false;
  const y = readY(bytes);
  if (y >= P) return false;
  const ySquared = (y * y) % P;
  const u = mod(ySquared - 1n);
  const v = mod(D * ySquared + 1n);
  const xSquared = (u * modInverse(v)) % P;
  return xSquared === 0n || modPow(xSquared, (P - 1n) / 2n) === 1n;
}

/**
 * z^((p-1)/2) by a fixed chain, where eN is z^(2^N - 1). Square and multiply are parameters, so the
 * same steps can run on exponents. That shows exactly which power they reach.
 */
function halfOrderPower(z: bigint, square: (x: bigint) => bigint, multiply: (a: bigint, b: bigint) => bigint): bigint {
  const squareTimes = (x: bigint, times: number): bigint => {
    let result = x;
    for (let i = 0; i < times; i += 1) result = square(result);
    return result;
  };
  const e2 = multiply(squareTimes(z, 1), z);
  const e3 = multiply(squareTimes(e2, 1), z);
  const e5 = multiply(squareTimes(e3, 2), e2);
  const e10 = multiply(squareTimes(e5, 5), e5);
  const e20 = multiply(squareTimes(e10, 10), e10);
  const e40 = multiply(squareTimes(e20, 20), e20);
  const e50 = multiply(squareTimes(e40, 10), e10);
  const e100 = multiply(squareTimes(e50, 50), e50);
  const e200 = multiply(squareTimes(e100, 100), e100);
  const e250 = multiply(squareTimes(e200, 50), e50);
  return multiply(squareTimes(e250, 4), squareTimes(e2, 1));
}

/** 2^255 = 19 mod p, so the high bits fold onto the low ones. Two folds take 512 bits below 2^256. */
function fold(value: bigint): bigint {
  const once = (value & LOW_255_BITS) + 19n * (value >> 255n);
  return (once & LOW_255_BITS) + 19n * (once >> 255n);
}

function chainIsOnCurve(bytes: Uint8Array): boolean {
  const y = readY(bytes);
  if (y >= P) return false;
  const ySquared = (y * y) % P;
  const uv = mod((ySquared - 1n) * (D * ySquared + 1n));
  if (uv === 0n) return true;
  return halfOrderPower(uv, (x) => fold(x * x), (a, b) => fold(a * b)) % P === 1n;
}

/** The bytes the runtime hashes for one candidate. */
function oldHash(seeds: readonly unknown[], programId: PublicKey): Uint8Array {
  const hasher = createHash("sha256");
  for (const seed of seeds) hasher.update(seed as Uint8Array);
  hasher.update(programId.toBytes());
  hasher.update(new TextEncoder().encode(PDA_MARKER));
  return new Uint8Array(hasher.digest());
}

function oldSeedBytes(seed: Uint8Array | string): Uint8Array {
  const bytes = typeof seed === "string" ? new TextEncoder().encode(seed) : seed;
  if (bytes.length > MAX_SEED_LENGTH) throw new Error("Seed is longer than " + MAX_SEED_LENGTH + " bytes");
  return bytes;
}

function oldCreate(seeds: Array<Uint8Array | string>, programId: PublicKey): PublicKey {
  const candidate = oldHash(seeds.map(oldSeedBytes), programId);
  if (oldIsOnCurve(candidate)) throw new Error("Address derived from seeds is on the ed25519 curve");
  return new PublicKey(candidate);
}

/** The search as first shipped: a throw per rejected candidate drives the loop. */
function oldFind(seeds: Array<Uint8Array | string>, programId: PublicKey): { address: PublicKey; bump: number } {
  const encoded = seeds.map(oldSeedBytes);
  for (let bump = 255; bump >= 0; bump -= 1) {
    try {
      return { address: oldCreate([...encoded, new Uint8Array([bump])], programId), bump };
    } catch {
      continue;
    }
  }
  throw new PdaNotFoundError("Unable to find a viable program address bump");
}

const digest = (label: string): Uint8Array => new Uint8Array(createHash("sha256").update(label).digest());
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

function encodedY(y: bigint, signBit: 0 | 1): Uint8Array {
  const bytes = Uint8Array.from({ length: 32 }, (_, i) => Number((y >> BigInt(8 * i)) & 0xffn));
  bytes[31] = (bytes[31] as number) | (signBit << 7);
  return bytes;
}

/** What a call did: its value, or the class and message of what it threw. */
function outcome(run: () => unknown): unknown {
  try {
    return { returned: run() };
  } catch (error) {
    assert.ok(error instanceof Error);
    return { threw: error.constructor, name: error.name, message: error.message };
  }
}

const found = (result: { address: PublicKey; bump: number }): string => hex(result.address.toBytes()) + "/" + result.bump;

/** A one-seed search whose first `rejected` candidates are on the curve, found by the old check. */
function searchWithRejections(rejected: number): { seed: Uint8Array; program: PublicKey } {
  const program = new PublicKey(digest("bark-parity-program"));
  for (let i = 0; i < 1000; i += 1) {
    const seed = digest("bark-parity-rejections:" + i);
    if (oldFind([seed], program).bump === 255 - rejected) return { seed, program };
  }
  throw new Error("no synthetic seed has " + rejected + " rejected candidates");
}

test("the oracle chain reaches exactly the Euler exponent", () => {
  // Over exponents a square doubles and a product adds. Starting at 1 returns the power itself.
  const power = halfOrderPower(1n, (x) => 2n * x, (a, b) => a + b);
  assert.equal(power, (P - 1n) / 2n);
  assert.equal(power, 2n ** 254n - 10n);
  assert.equal((D * 121666n + 121665n) % P, 0n);
  // The fold bound the chain relies on, at the largest input it may get.
  assert.ok(fold(2n ** 512n - 1n) < 2n ** 256n);
  assert.equal(fold(2n ** 512n - 1n) % P, (2n ** 512n - 1n) % P);
});

test("the denominator v is never zero", () => {
  const minusOneOverD = mod(-modInverse(D));
  assert.equal(modPow(minusOneOverD, (P - 1n) / 2n), P - 1n);
});

test("curve check equals both oracles on 2,000 SHA-256 outputs", () => {
  let onCurve = 0;
  for (let i = 0; i < 2000; i += 1) {
    const bytes = digest("bark-legendre-parity:" + i);
    const expected = oldIsOnCurve(bytes);
    assert.equal(isOnCurve(bytes), expected, hex(bytes));
    assert.equal(chainIsOnCurve(bytes), expected, hex(bytes));
    bytes[31] = (bytes[31] as number) ^ 0x80;
    assert.equal(isOnCurve(bytes), expected, hex(bytes) + ", sign bit flipped");
    if (expected) onCurve += 1;
  }
  assert.ok(onCurve > 850 && onCurve < 1150, "on-curve count " + onCurve + " of 2000");
});

test("curve check equals both oracles at the field edges and on every y from p up", () => {
  const edges: Array<[bigint, boolean]> = [[0n, true], [1n, true], [P - 1n, true]];
  for (let y = P; y <= LOW_255_BITS; y += 1n) edges.push([y, false]);
  assert.equal(edges.length, 3 + 19);
  for (const [y, expected] of edges) {
    for (const signBit of [0, 1] as const) {
      const bytes = encodedY(y, signBit);
      const label = "y = " + y + ", sign bit " + signBit;
      assert.equal(isOnCurve(bytes), expected, label);
      assert.equal(oldIsOnCurve(bytes), expected, label);
      assert.equal(chainIsOnCurve(bytes), expected, label);
    }
  }
});

test("wrong lengths are false and other types throw the same TypeError as before", () => {
  for (const length of [0, 1, 31, 33, 64]) {
    assert.equal(isOnCurve(new Uint8Array(length)), false, "length " + length);
    assert.equal(oldIsOnCurve(new Uint8Array(length)), false, "length " + length);
  }
  const others: Array<[unknown, string]> = [
    [null, "null"],
    [undefined, "undefined"],
    [32, "number"],
    [32n, "bigint"],
    ["1".repeat(32), "string"],
    [new Array(32).fill(0), "object"],
    [new ArrayBuffer(32), "object"],
    [new Uint8ClampedArray(32), "object"],
    [() => 32, "function"],
  ];
  for (const [value, kind] of others) {
    const actual = outcome(() => isOnCurve(value as Uint8Array));
    assert.deepEqual(actual, { threw: TypeError, name: "TypeError", message: "isOnCurve expects a Uint8Array, got " + kind });
    assert.deepEqual(actual, outcome(() => oldIsOnCurve(value as Uint8Array)));
  }
});

test("address search equals the old loop on address and bump", () => {
  const bumps = new Set<number>();
  for (let i = 0; i < 300; i += 1) {
    const program = new PublicKey(digest("bark-parity-program:" + i));
    const first = digest("bark-parity-seed-a:" + i);
    const second = digest("bark-parity-seed-b:" + i);
    const shapes: Array<Array<Uint8Array | string>> = [
      [],
      [first],
      ["pool", first, second],
      ["", first.subarray(0, i % 33), new Uint8Array(0)],
      ["\u00e9".repeat(16), second],
    ];
    const seeds = shapes[i % shapes.length] as Array<Uint8Array | string>;
    const expected = oldFind(seeds, program);
    const actual = findProgramAddress(seeds, program);
    assert.equal(found(actual), found(expected), "case " + i);
    assert.equal(hex(createProgramAddress([...seeds, Uint8Array.of(actual.bump)], program).toBytes()), hex(expected.address.toBytes()));
    bumps.add(actual.bump);
  }
  assert.ok(bumps.has(255) && bumps.has(254) && bumps.has(253) && bumps.has(252), "bumps " + [...bumps]);
});

test("an over-long seed throws its own error before the search", () => {
  const program = new PublicKey(digest("bark-parity-program"));
  const expected = { threw: Error, name: "Error", message: "Seed is longer than 32 bytes" };
  // The third seed is 17 characters and 34 bytes: the limit counts bytes.
  for (const seed of [new Uint8Array(33), "a".repeat(33), "\u00e9".repeat(17)]) {
    for (const seeds of [[seed], ["ok", seed]]) {
      assert.deepEqual(outcome(() => findProgramAddress(seeds, program)), expected);
      assert.deepEqual(outcome(() => oldFind(seeds, program)), expected);
      // The seed is refused first even when the program id is broken too.
      assert.deepEqual(outcome(() => findProgramAddress(seeds, null as unknown as PublicKey)), expected);
      assert.deepEqual(outcome(() => createProgramAddress(seeds, program)), expected);
    }
  }
  assert.equal(found(findProgramAddress(["a".repeat(32)], program)), found(oldFind(["a".repeat(32)], program)));
});

test("errors inside the search still end as PdaNotFoundError", () => {
  const program = new PublicKey(digest("bark-parity-program"));
  const seed = digest("bark-parity-seed");
  const expected = { threw: PdaNotFoundError, name: "PdaNotFoundError", message: "Unable to find a viable program address bump" };
  const broken: Array<[string, unknown[], unknown]> = [
    ["null program id", [seed], null],
    ["undefined program id", [seed], undefined],
    ["base58 text instead of a PublicKey", [seed], program.toBase58()],
    ["raw bytes instead of a PublicKey", [seed], program.toBytes()],
    ["toBytes returns a number", [seed], { toBytes: () => 7 }],
    ["toBytes throws", [seed], { toBytes: () => { throw new RangeError("synthetic"); } }],
    ["number as a seed", [7], program],
    ["number array as a seed", [[1, 2, 3]], program],
    ["hole in the seeds", new Array(1), program],
  ];
  for (const [label, seeds, programId] of broken) {
    const run = (search: typeof findProgramAddress) => outcome(() => search(seeds as Uint8Array[], programId as PublicKey));
    assert.deepEqual(run(findProgramAddress), expected, label);
    assert.deepEqual(run(oldFind), expected, label);
  }
  // A null seed fails earlier, while the seeds are checked, and its own TypeError comes out.
  const nullSeed = (search: typeof findProgramAddress) => outcome(() => search([null as unknown as Uint8Array], program));
  assert.deepEqual(nullSeed(findProgramAddress), nullSeed(oldFind));
  assert.throws(() => findProgramAddress([null as unknown as Uint8Array], program), TypeError);
});

test("a program id that fails for some bumps skips only those", () => {
  const program = new PublicKey(digest("bark-parity-program"));
  const seed = digest("bark-parity-seed");
  const flaky = (failures: number): PublicKey => {
    let calls = 0;
    const toBytes = (): Uint8Array => {
      calls += 1;
      if (calls <= failures) throw new Error("synthetic");
      return program.toBytes();
    };
    return { toBytes } as unknown as PublicKey;
  };
  for (const failures of [1, 3, 200]) {
    const actual = findProgramAddress([seed], flaky(failures));
    assert.ok(actual.bump <= 255 - failures);
    assert.equal(found(actual), found(oldFind([seed], flaky(failures))), failures + " failures");
  }
});

test("createProgramAddress still throws on every candidate the search rejects", () => {
  const { seed, program } = searchWithRejections(3);
  const expected = { threw: Error, name: "Error", message: "Address derived from seeds is on the ed25519 curve" };
  for (const bump of [255, 254, 253]) {
    assert.deepEqual(outcome(() => createProgramAddress([seed, Uint8Array.of(bump)], program)), expected, "bump " + bump);
    assert.deepEqual(outcome(() => oldCreate([seed, Uint8Array.of(bump)], program)), expected, "bump " + bump);
  }
  assert.equal(hex(createProgramAddress([seed, Uint8Array.of(252)], program).toBytes()), hex(findProgramAddress([seed], program).address.toBytes()));
});

test("the search builds no error for the candidates it rejects", () => {
  const { seed, program } = searchWithRejections(3);
  const RealError = globalThis.Error;
  let built = 0;
  class CountedError extends RealError {
    constructor(message?: string) {
      super(message);
      built += 1;
    }
  }
  let bump: number;
  let control: number;
  globalThis.Error = CountedError as unknown as ErrorConstructor;
  try {
    bump = findProgramAddress([seed], program).bump;
    control = built;
    // The counter does see the error that createProgramAddress builds for the same candidate.
    assert.throws(() => createProgramAddress([seed, Uint8Array.of(255)], program), /is on the ed25519 curve/);
  } finally {
    globalThis.Error = RealError;
  }
  assert.equal(bump, 252);
  assert.equal(control, 0);
  assert.equal(built, 1);
});

test("the search checks each seed once and encodes no marker", (t) => {
  const { seed, program } = searchWithRejections(3);
  let lengthReads = 0;
  class CountedSeed extends Uint8Array {
    override get length(): number {
      lengthReads += 1;
      return super.length;
    }
  }
  const counted = new CountedSeed([...seed]);
  lengthReads = 0;
  const encode = t.mock.method(TextEncoder.prototype, "encode");
  assert.equal(findProgramAddress([counted], program).bump, 252);
  assert.equal(lengthReads, 1);
  assert.equal(encode.mock.callCount(), 0);
  // A text seed is encoded once for all bumps.
  findProgramAddress(["pool", counted], program);
  assert.deepEqual(encode.mock.calls.map((call) => call.arguments[0]), ["pool"]);
});
