/**
 * Minimal ed25519 helpers needed for on-chain address derivation.
 *
 * A program-derived address is only valid when the hashed candidate is NOT a
 * point on the ed25519 curve. That single check is why PDA derivation cannot
 * be done with a hash alone, and why every PDA implementation carries a curve
 * test. This module implements exactly that test - nothing else - over the
 * field p = 2^255 - 19.
 *
 * The Jacobi symbol loop behind isSquareModP is adapted from libsecp256k1;
 * its source, licence and changes are in ../vendor/README.md.
 */

import { jacobiModP } from "../vendor/libsecp256k1/jacobi.js";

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

/** Edwards curve constant d = -121665/121666 mod p. */
const D = mod(-121665n * modInverse(121666n, P), P);

/** The 32 bytes as a little-endian integer with the top (sign) bit dropped: the compressed point's y. */
function decompressY(bytes: Uint8Array): bigint {
  const view = new DataView(bytes.buffer, bytes.byteOffset, 32);
  return BigInt.asUintN(255,
    (view.getBigUint64(24, true) << 192n) | (view.getBigUint64(16, true) << 128n) |
    (view.getBigUint64(8, true) << 64n) | view.getBigUint64(0, true));
}

/**
 * True when 0 < a < p is a square mod p. The fallback is Euler's criterion, a^((p-1)/2) = 1; the tests
 * reach it with a small `maxBatches`.
 */
export function isSquareModP(a: bigint, maxBatches?: number): boolean {
  const symbol = jacobiModP(a, maxBatches);
  return symbol === 0 ? modPow(a, (P - 1n) / 2n, P) === 1n : symbol === 1;
}

/**
 * Returns true when the 32 bytes decode to a point on ed25519.
 *
 * A point needs x^2 = u / v mod p with u = y^2 - 1 and v = d * y^2 + 1. v is never 0: that needs
 * y^2 = -1 / d, but -1 is a square mod p and d is not. So u / v = (u * v) / v^2 is 0 or a non-zero square
 * exactly when u * v is, and no field inverse is needed. The Jacobi symbol of u * v then says which;
 * Euler's criterion, the slower test of the same thing, is its fallback.
 *
 * Input contract:
 * - Anything that is not a Uint8Array (a number array, a string, null, an
 *   ArrayBuffer, another typed array) throws TypeError. Reading such a value
 *   by index would either crash inside BigInt or, for a string of digits,
 *   silently answer for the wrong bytes.
 * - A Uint8Array whose length is not 32 is not a point: returns false.
 * - The sign bit (top bit of byte 31) only selects x, so it never changes
 *   the answer. Negative zero (x = 0, sign bit set) is accepted, as the
 *   Solana runtime's curve25519-dalek decompression does.
 * - y must be canonical (y < p). The runtime instead reduces the 19
 *   non-canonical values p <= y < 2^255 modulo p, so for those 38 encodings
 *   (either sign bit) this check can be stricter than the runtime. A 32-byte
 *   hash output lands on one of those encodings with probability near 2^-250.
 */
export function isOnCurve(bytes: Uint8Array): boolean {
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
  const uv = mod((ySquared - 1n) * (((D * ySquared) % P) + 1n), P);
  return uv === 0n || isSquareModP(uv);
}
