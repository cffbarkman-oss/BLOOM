import assert from "node:assert/strict";
import { createHash, createPrivateKey, createPublicKey } from "node:crypto";
import { test } from "node:test";
import { PublicKey, SYSTEM_PROGRAM, isOnCurve } from "../src/index.js";

// Synthetic, offline checks of isOnCurve. The oracle below follows RFC 8032
// section 5.1.3 (square root by exponentiation), not the Euler criterion
// used in src/ed25519.ts, so the two can disagree if either is wrong.

const P = 2n ** 255n - 19n;
const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;

function powMod(base: bigint, exponent: bigint): bigint {
  // Left-to-right square and multiply over the exponent's binary digits.
  let result = 1n;
  for (const digit of exponent.toString(2)) {
    result = (result * result) % P;
    if (digit === "1") result = (result * base) % P;
  }
  return result;
}

const SQRT_M1 = powMod(2n, (P - 1n) / 4n);

/** RFC 8032 decoding steps 1-3 for y alone: x when a root exists, else undefined. */
function recoverX(y: bigint): bigint | undefined {
  if (y >= P) return undefined;
  const yy = (y * y) % P;
  const u = (yy - 1n + P) % P;
  const v = (D * yy + 1n) % P;
  const v3 = (((v * v) % P) * v) % P;
  const v7 = (((v3 * v3) % P) * v) % P;
  const x = (((u * v3) % P) * powMod((u * v7) % P, (P - 5n) / 8n)) % P;
  const vxx = (((v * x) % P) * x) % P;
  if (vxx === u) return x;
  if (vxx === (P - u) % P) return (x * SQRT_M1) % P;
  return undefined;
}

/** -x^2 + y^2 = 1 + d x^2 y^2 (mod p): the curve equation itself. */
function satisfiesCurve(x: bigint, y: bigint): boolean {
  const xx = (x * x) % P;
  const yy = (y * y) % P;
  return (yy - xx + P) % P === (1n + ((D * xx) % P) * yy) % P;
}

/** Little-endian 32-byte encoding of y with the sign bit in the top bit of byte 31. */
function encodeY(y: bigint, signBit: 0 | 1 = 0): Uint8Array {
  assert.ok(y >= 0n && y < 2n ** 255n, "encodeY needs 0 <= y < 2^255");
  const bytes = new Uint8Array(32);
  let rest = y;
  for (let i = 0; i < 32; i += 1) {
    bytes[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  if (signBit === 1) bytes[31] = (bytes[31] as number) | 0x80;
  return bytes;
}

/** y as the oracle reads it: big-endian hex of the reversed bytes, top bit cleared. */
function yOf(bytes: Uint8Array): bigint {
  return BigInt("0x" + Buffer.from(bytes).reverse().toString("hex")) & (2n ** 255n - 1n);
}

function withSignFlipped(bytes: Uint8Array): Uint8Array {
  const copy = Uint8Array.from(bytes);
  copy[31] = (copy[31] as number) ^ 0x80;
  return copy;
}

function expectedFor(bytes: Uint8Array): boolean {
  const y = yOf(bytes);
  const x = recoverX(y);
  if (x === undefined) return false;
  assert.ok(satisfiesCurve(x, y), "oracle root must satisfy the curve equation");
  return true;
}

// The ed25519 base point B (y = 4/5), RFC 8032 section 5.1.
const BASE_POINT = encodeY((4n * powMod(5n, P - 2n)) % P);
// From pda.test.ts: an observed wallet and the associated token account derived for it.
const OBSERVED_WALLET = "HMjMJZsQp6ykQyNSk8ZdmcJnNg5w9tRdU3q1DG3sW4ag";
const OBSERVED_ATA = "5m2VhMMi7i15ReNSVs9PfK44YbV46jLp5Gku2eEsf2bM";

// PKCS#8 DER header of a raw ed25519 private scalar (RFC 8410).
const PKCS8_ED25519_HEADER = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);

/** Public point that OpenSSL derives from a synthetic scalar of 32 equal bytes. */
function opensslPublicPoint(fill: number): Uint8Array {
  const der = Buffer.concat([PKCS8_ED25519_HEADER, Buffer.alloc(32, fill)]);
  const spki = createPublicKey(createPrivateKey({ key: der, format: "der", type: "pkcs8" })).export({ format: "der", type: "spki" });
  assert.equal(spki.length, 44);
  return new Uint8Array(spki.subarray(12));
}

test("the test oracle itself agrees with the RFC 8032 constants", () => {
  assert.equal((SQRT_M1 * SQRT_M1) % P, P - 1n);
  assert.equal((D * 121666n + 121665n) % P, 0n);
  const x = recoverX(yOf(BASE_POINT));
  assert.notEqual(x, undefined);
  assert.equal(satisfiesCurve(x as bigint, yOf(BASE_POINT)), true);
  assert.equal(satisfiesCurve(1n, yOf(BASE_POINT)), false);
});

test("non-Uint8Array inputs throw TypeError instead of being read by index", () => {
  const fake = Object.create(Uint8Array.prototype) as Uint8Array;
  const inputs: Array<[string, unknown]> = [
    ["array of 32 numbers holding the base point", Array.from(BASE_POINT)],
    ["array of 32 zeros", new Array(32).fill(0)],
    ["32-char letter string", "a".repeat(32)],
    ["32-char digit string", "0".repeat(32)],
    ["null", null],
    ["undefined", undefined],
    ["number", 32],
    ["bigint", 32n],
    ["array-like object", { length: 32 }],
    ["ArrayBuffer", new ArrayBuffer(32)],
    ["DataView", new DataView(new ArrayBuffer(32))],
    ["Uint8ClampedArray", new Uint8ClampedArray(32)],
    ["Int8Array", new Int8Array(32)],
    ["Uint16Array of 32 bytes", new Uint16Array(16)],
    ["object with the Uint8Array prototype only", fake],
  ];
  for (const [label, value] of inputs) {
    assert.throws(() => isOnCurve(value as Uint8Array), TypeError, label);
  }
  assert.throws(() => isOnCurve("a".repeat(32) as unknown as Uint8Array), /expects a Uint8Array, got string/);
  assert.throws(() => isOnCurve(null as unknown as Uint8Array), /expects a Uint8Array, got null/);
  assert.throws(() => isOnCurve([] as unknown as Uint8Array), /expects a Uint8Array, got object/);
});

test("a Uint8Array of any length other than 32 returns false", () => {
  for (const length of [0, 1, 16, 31, 33, 64]) {
    // All-zero bytes would be a point (y = 0) at length 32.
    assert.equal(isOnCurve(new Uint8Array(length)), false, "zeros of length " + length);
  }
  assert.equal(isOnCurve(BASE_POINT.subarray(0, 31)), false);
  assert.equal(isOnCurve(Uint8Array.from([...BASE_POINT, 0])), false);
  assert.equal(isOnCurve(new Uint8Array(32)), true);
});

test("Uint8Array subclasses and offset views are read through the view", () => {
  assert.equal(isOnCurve(Buffer.from(BASE_POINT)), true);
  const backing = new Uint8Array(40).fill(0xff);
  backing.set(BASE_POINT, 3);
  assert.equal(isOnCurve(backing.subarray(3, 35)), true);
  assert.equal(isOnCurve(new Uint8Array(backing.buffer, 3, 32)), true);
  // The same backing read from offset 0 is 0xff-led garbage: y above p.
  assert.equal(isOnCurve(backing.subarray(0, 32)), false);
  const ata = new PublicKey(OBSERVED_ATA).toBytes();
  backing.set(ata, 5);
  assert.equal(isOnCurve(backing.subarray(5, 37)), false);
});

test("values y >= p are refused under either sign bit", () => {
  // The runtime reduces these modulo p instead, and two of them land on points:
  // p itself becomes y = 0 and p + 1 becomes y = 1.
  assert.notEqual(recoverX(0n), undefined);
  assert.notEqual(recoverX(1n), undefined);
  for (let y = P; y < 2n ** 255n; y += 1n) {
    assert.equal(isOnCurve(encodeY(y, 0)), false, "y = p + " + (y - P));
    assert.equal(isOnCurve(encodeY(y, 1)), false, "y = p + " + (y - P) + ", sign bit set");
  }
  // 32 bytes of 0xff: y = 2^255 - 1 with the sign bit set.
  assert.equal(isOnCurve(new Uint8Array(32).fill(0xff)), false);
  assert.equal(isOnCurve(encodeY(P - 1n)), true);
});

test("the identity and the order-two point have x squared zero", () => {
  // y = 1 is the identity (0, 1); y = p - 1 is (0, -1). Both give u = y^2 - 1 = 0.
  for (const y of [1n, P - 1n]) {
    assert.equal(recoverX(y), 0n);
    assert.equal(isOnCurve(encodeY(y, 0)), true, "y = " + y);
    // Negative zero: x = 0 with the sign bit set, accepted like the runtime does.
    assert.equal(isOnCurve(encodeY(y, 1)), true, "y = " + y + ", sign bit set");
  }
  // Neighbours of the x = 0 points are not special-cased.
  for (const y of [2n, P - 2n]) assert.equal(isOnCurve(encodeY(y)), expectedFor(encodeY(y)), "y = " + y);
});

test("the sign bit never changes the answer and the input is not mutated", () => {
  const vectors = [
    BASE_POINT,
    new Uint8Array(32),
    new PublicKey(OBSERVED_WALLET).toBytes(),
    new PublicKey(OBSERVED_ATA).toBytes(),
    encodeY(1n),
    encodeY(P - 1n),
    encodeY(P),
    encodeY(2n ** 255n - 1n),
    ...Array.from({ length: 32 }, (_, i) => new Uint8Array(createHash("sha256").update("bark-sign-bit:" + i).digest())),
  ];
  let onCurve = 0;
  for (const bytes of vectors) {
    const flipped = withSignFlipped(bytes);
    const before = Uint8Array.from(bytes);
    const answer = isOnCurve(bytes);
    assert.equal(isOnCurve(flipped), answer);
    assert.deepEqual(bytes, before);
    assert.equal(answer, expectedFor(bytes));
    if (answer) onCurve += 1;
  }
  assert.ok(onCurve > 0 && onCurve < vectors.length, "vectors must hold both points and non-points");
});

test("known points: base point, System Program id, observed wallet, Node-generated keys", () => {
  assert.equal(isOnCurve(BASE_POINT), true);
  // The System Program id is 32 zero bytes: y = 0, a point of order four.
  assert.equal(isOnCurve(SYSTEM_PROGRAM.toBytes()), true);
  assert.equal(isOnCurve(new PublicKey(OBSERVED_WALLET).toBytes()), true);
  for (let fill = 0; fill < 16; fill += 1) {
    const point = opensslPublicPoint(fill * 17);
    assert.equal(isOnCurve(point), true, "OpenSSL point for fill " + fill * 17);
    assert.equal(isOnCurve(withSignFlipped(point)), true);
  }
});

test("observed program-derived addresses are off the curve", () => {
  const ata = new PublicKey(OBSERVED_ATA).toBytes();
  assert.equal(expectedFor(ata), false);
  assert.equal(isOnCurve(ata), false);
  assert.equal(isOnCurve(withSignFlipped(ata)), false);
});

test("matches an independent RFC 8032 decoder on boundary y values", () => {
  const ys: bigint[] = [];
  for (let k = 0n; k < 256n; k += 1n) ys.push(k, P - 256n + k);
  for (let y = P; y < 2n ** 255n; y += 1n) ys.push(y);
  let onCurve = 0;
  for (const y of ys) {
    const expected = recoverX(y) !== undefined;
    assert.equal(isOnCurve(encodeY(y, 0)), expected, "y = " + y);
    assert.equal(isOnCurve(encodeY(y, 1)), expected, "y = " + y + ", sign bit set");
    if (expected) onCurve += 1;
  }
  // About half of all y values are points; both outcomes must occur.
  assert.ok(onCurve > 100 && onCurve < ys.length - 100, "on-curve count " + onCurve + " of " + ys.length);
});

test("matches the RFC 8032 decoder on 256 SHA-256 outputs", () => {
  // PDA derivation feeds isOnCurve exactly this kind of input.
  let onCurve = 0;
  for (let i = 0; i < 256; i += 1) {
    const digest = new Uint8Array(createHash("sha256").update("bark-ed25519-sweep:" + i).digest());
    const expected = expectedFor(digest);
    assert.equal(isOnCurve(digest), expected, "digest " + i);
    if (expected) onCurve += 1;
  }
  assert.ok(onCurve > 64 && onCurve < 192, "on-curve count " + onCurve + " of 256");
});
