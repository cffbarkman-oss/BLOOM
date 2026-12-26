/**
 * Minimal ed25519 helpers needed for on-chain address derivation.
 *
 * A program-derived address is only valid when the hashed candidate is NOT a
 * point on the ed25519 curve. That single check is why PDA derivation cannot
 * be done with a hash alone, and why every PDA implementation carries a curve
 * test. This module implements exactly that test - nothing else - using
 * BigInt math over the field p = 2^255 - 19.
 */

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

/**
 * True when value is a square mod P, for 0 < value < P: the Jacobi symbol (value / P), which for a
 * prime P is 1 exactly when value is a square (Euler's criterion answers the same question, slower).
 *
 * The textbook algorithm, with (a / n) = the answer, negated when `square` is false, at every step:
 * - halving a negates the symbol when n is 3 or 5 mod 8;
 * - swapping odd a and n negates it when both are 3 mod 4 (quadratic reciprocity);
 * - a % n leaves it unchanged.
 * The steps are Euclid's, so they end with n = gcd(value, P) = 1, where the symbol is 1.
 */
function isSquare(value: bigint): boolean {
  let a = value;
  let n = P;
  let square = true;
  while (a !== 0n) {
    while ((a & 1n) === 0n) {
      a >>= 1n;
      const low = n & 7n;
      if (low === 3n || low === 5n) square = !square;
    }
    [a, n] = [n, a];
    if ((a & 3n) === 3n && (n & 3n) === 3n) square = !square;
    a %= n;
  }
  return square;
}

/** Edwards curve constant d = -121665/121666 mod p. */
const D = mod(-121665n * modInverse(121666n, P), P);

/**
 * Read the compressed point's y-coordinate (little endian, top bit dropped).
 */
function decompressY(bytes: Uint8Array): bigint {
  let y = 0n;
  for (let i = 31; i >= 0; i -= 1) {
    const byte = i === 31 ? (bytes[31] as number) & 0x7f : (bytes[i] as number);
    y = (y << 8n) | BigInt(byte);
  }
  return y;
}

/**
 * Returns true when the 32 bytes decode to a point on ed25519.
 *
 * A point needs x^2 = u / v with u = y^2 - 1 and v = d * y^2 + 1. v is never 0: that needs
 * y^2 = -1 / d, but -1 is a square mod p and d is not. So u / v = (u * v) / v^2 is a square
 * exactly when u * v is, and no field inverse is needed.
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
  const u = mod(ySquared - 1n, P);
  const v = mod(D * ySquared + 1n, P);
  const uv = (u * v) % P;
  return uv === 0n || isSquare(uv);
}
