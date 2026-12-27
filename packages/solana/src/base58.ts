/**
 * Base58 codec using the Bitcoin / Solana alphabet.
 *
 * Contract:
 *   decodeBase58(encodeBase58(x)) deep-equals x for every byte string.
 *   Leading zero bytes round-trip as leading "1" characters.
 *
 * Two paths give the same results. The BigInt path handles any length but does one
 * BigInt operation per character: about 5 microseconds per 32-byte key, so
 * 5 ms for 1,000 keys. Such keys dominate Solana traffic, so encode32 and
 * decode32 handle that size with plain numbers, which measured about 5 times
 * faster to encode and 10 times faster to decode. Neither path caches anything:
 * inputs and outputs can be key material.
 *
 * Runtime types are checked, not trusted from the TypeScript signature, because
 * callers pass JSON-decoded and `as any` values:
 *   encodeBase58 throws TypeError unless given a Uint8Array (a Buffer is one).
 *   decodeBase58 throws TypeError unless given a primitive string.
 *   isBase58 returns false for anything but a primitive string.
 * Without these checks an array of digit strings passed isBase58, and an array,
 * number or object decoded to empty bytes instead of failing.
 */

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE = 58n;

/** Digit value by ASCII code, for decode32. Codes outside the alphabet hold NOT_A_DIGIT. */
const NOT_A_DIGIT = 255;
const DIGIT_BY_CODE = new Uint8Array(128).fill(NOT_A_DIGIT);

const INDEX: Record<string, number> = Object.create(null);
for (let i = 0; i < ALPHABET.length; i += 1) {
  INDEX[ALPHABET[i] as string] = i;
  DIGIT_BY_CODE[ALPHABET.charCodeAt(i)] = i;
}

/*
 * encode32 and decode32 hold a 256-bit value as 16 limbs of 16 bits and move it
 * five base58 digits (one chunk, 58^5 values) at a time.
 *
 * Exactness: a limb is at most 2^16 - 1, and a remainder or carry is always below
 * CHUNK. So the largest intermediate is the same in both directions:
 *   encode32: (CHUNK - 1) * 2^16 + (2^16 - 1) = CHUNK * 2^16 - 1 < 2^46
 *   decode32: (2^16 - 1) * CHUNK + (CHUNK - 1) = CHUNK * 2^16 - 1 < 2^46
 * Number integers are exact up to 2^53. Math.floor(current / CHUNK) is exact too:
 * the true quotient is below 2^16, so rounding moves it by at most 2^-38, while a
 * quotient that is not whole lies at least 1 / CHUNK > 2^-30 below the next integer.
 */
const LIMBS = 16;
const LIMB_BASE = 65_536;
const CHUNK_DIGITS = 5;
const CHUNK = 656_356_768;

export class Base58Error extends Error {
  public override readonly name = "Base58Error";
  public readonly input: string;

  constructor(message: string, input: string) {
    super(message);
    this.input = input;
  }
}

/** Names a rejected argument's type without echoing its value, which may be key material. */
function receivedType(value: unknown): string {
  if (value === null) {
    return "null";
  }
  return Array.isArray(value) ? "array" : typeof value;
}

/** Encodes exactly 32 bytes, without the "1" characters that stand for leading zero bytes. */
function encode32(bytes: Uint8Array): string {
  // Most significant limb first.
  const limbs = new Uint16Array(LIMBS);
  for (let i = 0; i < LIMBS; i += 1) {
    limbs[i] = (bytes[i * 2] as number) * 256 + (bytes[i * 2 + 1] as number);
  }

  let encoded = "";
  let top = 0;
  while (top < LIMBS && limbs[top] === 0) {
    top += 1;
  }
  while (top < LIMBS) {
    // Divide the whole value by CHUNK; the remainder is the next five digits.
    let remainder = 0;
    for (let i = top; i < LIMBS; i += 1) {
      const current = remainder * LIMB_BASE + (limbs[i] as number);
      const quotient = Math.floor(current / CHUNK);
      limbs[i] = quotient;
      remainder = current - quotient * CHUNK;
    }
    while (top < LIMBS && limbs[top] === 0) {
      top += 1;
    }
    // Only the most significant chunk drops its leading zero digits.
    const isLastChunk = top === LIMBS;
    for (let i = 0; i < CHUNK_DIGITS && !(isLastChunk && remainder === 0); i += 1) {
      const quotient = Math.floor(remainder / 58);
      encoded = (ALPHABET[remainder - quotient * 58] as string) + encoded;
      remainder = quotient;
    }
  }
  return encoded;
}

/**
 * Decodes text whose value fits 32 bytes. Returns undefined when it does not fit
 * or holds a character outside the alphabet, so the BigInt path decides both.
 */
function decode32(value: string, leadingZeros: number): Uint8Array | undefined {
  // Least significant limb first; limbs[used - 1] is the highest one that is not zero.
  const limbs = new Uint16Array(LIMBS);
  let used = 0;

  // The first chunk takes the odd digits (maybe none), so every later one is a full chunk.
  let start = leadingZeros;
  let end = start + (value.length - start) % CHUNK_DIGITS;
  while (start < value.length) {
    let carry = 0;
    for (let i = start; i < end; i += 1) {
      const digit = DIGIT_BY_CODE[value.charCodeAt(i)];
      if (digit === undefined || digit === NOT_A_DIGIT) {
        return undefined;
      }
      carry = carry * 58 + digit;
    }
    for (let i = 0; i < used; i += 1) {
      const current = (limbs[i] as number) * CHUNK + carry;
      carry = Math.floor(current / LIMB_BASE);
      limbs[i] = current - carry * LIMB_BASE;
    }
    while (carry > 0) {
      if (used === LIMBS) {
        return undefined;
      }
      const high = Math.floor(carry / LIMB_BASE);
      limbs[used] = carry - high * LIMB_BASE;
      used += 1;
      carry = high;
    }
    start = end;
    end += CHUNK_DIGITS;
  }

  // The body is minimal: a top limb below 256 fills one byte, not two.
  const bodyLength = used === 0 ? 0 : used * 2 - ((limbs[used - 1] as number) < 256 ? 1 : 0);
  const out = new Uint8Array(leadingZeros + bodyLength);
  for (let i = 0; i < bodyLength; i += 1) {
    const limb = limbs[i >> 1] as number;
    out[out.length - 1 - i] = i % 2 === 0 ? limb & 0xff : limb >> 8;
  }
  return out;
}

export function encodeBase58(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError("encodeBase58 expects a Uint8Array, received " + receivedType(bytes));
  }
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
    leadingZeros += 1;
  }
  if (bytes.length === 32) {
    return "1".repeat(leadingZeros) + encode32(bytes);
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

export function decodeBase58(value: string): Uint8Array {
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
  // 32 bytes always encode to 32-44 characters, but such text can also decode to another length.
  if (value.length >= 32 && value.length <= 44) {
    const fixed = decode32(value, leadingZeros);
    if (fixed !== undefined) {
      return fixed;
    }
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

export function isBase58(value: string): boolean {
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
