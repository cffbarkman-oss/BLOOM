/**
 * Base58 codec using the Bitcoin / Solana alphabet.
 *
 * Contract:
 *   decodeBase58(encodeBase58(x)) deep-equals x for every byte string.
 *   Leading zero bytes round-trip as leading "1" characters.
 *
 * Correct for any input length and quadratic in it, tuned for the 32-byte keys that dominate
 * Solana traffic. Encoding works on 16-bit words and five digits at a time: every intermediate
 * value stays below 2^46, so plain number arithmetic is exact. Decoding uses BigInt.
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
const BASE = 58;
const CHUNK_DIGITS = 5;
const CHUNK = BASE ** CHUNK_DIGITS;
const WORD = 2 ** 16;

const INDEX: Record<string, number> = Object.create(null);
for (let i = 0; i < ALPHABET.length; i += 1) {
  INDEX[ALPHABET[i] as string] = i;
}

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

export function encodeBase58(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError("encodeBase58 expects a Uint8Array, received " + receivedType(bytes));
  }
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
    leadingZeros += 1;
  }

  // Big-endian 16-bit words; an odd length puts a single byte in the first word.
  const words: number[] = [];
  let at = leadingZeros;
  if ((bytes.length - leadingZeros) % 2 === 1) {
    words.push(bytes[at] as number);
    at += 1;
  }
  for (; at < bytes.length; at += 2) {
    words.push(((bytes[at] as number) << 8) | (bytes[at + 1] as number));
  }

  let encoded = "";
  let first = 0;
  while (first < words.length) {
    // Divide by 58^5; the remainder holds the next five digits, lowest first.
    let remainder = 0;
    for (let i = first; i < words.length; i += 1) {
      const current = remainder * WORD + (words[i] as number);
      const quotient = Math.floor(current / CHUNK);
      words[i] = quotient;
      remainder = current - quotient * CHUNK;
    }
    while (first < words.length && words[first] === 0) {
      first += 1;
    }
    // Every chunk but the last (most significant) keeps its zero digits.
    for (let i = 0; i < CHUNK_DIGITS && (remainder > 0 || first < words.length); i += 1) {
      const quotient = Math.floor(remainder / BASE);
      encoded = (ALPHABET[remainder - quotient * BASE] as string) + encoded;
      remainder = quotient;
    }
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

  let decoded = 0n;
  for (let i = leadingZeros; i < value.length; i += 1) {
    const char = value[i] as string;
    const digit = INDEX[char];
    if (digit === undefined) {
      throw new Base58Error("Invalid base58 character: " + char, value);
    }
    decoded = decoded * 58n + BigInt(digit);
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
