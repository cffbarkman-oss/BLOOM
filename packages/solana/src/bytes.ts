/**
 * Small, allocation-explicit byte helpers. Everything here returns new
 * arrays rather than aliasing caller memory, which keeps decoder output
 * immutable from the caller's point of view.
 *
 * Inputs are checked at run time, not only by the TypeScript signature:
 * JavaScript callers and values from untyped sources can reach these
 * helpers, and a plain array, a string or an ArrayBuffer would otherwise be
 * read as garbage (or as zero bytes) instead of failing. Each helper throws
 * a `TypeError` naming the argument and the kind of value it received. A
 * byte or string argument is never echoed in the message, because a
 * mistaken argument may be key material.
 */

/**
 * A real `Uint8Array` (a `Buffer` included): the typed-array internal slot
 * AND the `Uint8Array` prototype chain. `ArrayBuffer.isView` goes first and
 * reads nothing from the value, so a `Proxy` whose prototype claims
 * `Uint8Array` (and whose `get` trap could invent a length or byte values
 * above 255) is refused before `instanceof` asks it anything. Uint8Arrays
 * from another realm (`node:vm`) fail too: copy them with
 * `new Uint8Array(value)` first.
 */
function requireBytes(value: unknown, what: string): asserts value is Uint8Array {
  if (!ArrayBuffer.isView(value) || !(value instanceof Uint8Array)) {
    throw new TypeError(what + " must be a Uint8Array, got " + kindOf(value));
  }
}

/** A coarse kind for error text. It never includes the value itself. */
function kindOf(value: unknown): string {
  if (value === null) return "null";
  if (typeof value !== "object") return typeof value;
  if (ArrayBuffer.isView(value)) {
    // Reached with a Uint8Array only from the string checks (fromHex, utf8).
    return value instanceof Uint8Array ? "Uint8Array" : "typed array or DataView of another type or realm";
  }
  if (Array.isArray(value)) return "array";
  return value instanceof ArrayBuffer ? "ArrayBuffer" : "object";
}

/**
 * A lone UTF-16 surrogate only: with the u flag a valid pair reads as one code
 * point above U+FFFF, outside this range. Same answer as ES2024
 * `String.prototype.isWellFormed` (the repo's TypeScript lib is ES2022).
 */
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  // Check every part before allocating, so a bad part never yields a partial result.
  for (let i = 0; i < parts.length; i += 1) {
    requireBytes(parts[i], "concatBytes: part " + i);
  }
  let total = 0;
  for (const part of parts) {
    total += part.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  // Both sides are checked: a non-byte value must never compare equal (two
  // empty plain objects share `length === undefined` and no indexed values).
  requireBytes(a, "bytesEqual: a");
  requireBytes(b, "bytesEqual: b");
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

export function toHex(bytes: Uint8Array): string {
  requireBytes(bytes, "toHex: bytes");
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

export function fromHex(hex: string): Uint8Array {
  if (typeof hex !== "string") {
    throw new TypeError("fromHex: hex must be a string, got " + kindOf(hex));
  }
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) {
    throw new Error("Hex string must have an even length");
  }
  if (/[^0-9a-fA-F]/.test(clean)) {
    throw new TypeError("Invalid hex string");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Strict UTF-8 encoding of a well-formed string. `TextEncoder` alone would
 * coerce a number or object to its string form and turn a lone surrogate
 * into the bytes of U+FFFD, so two different inputs (for example two PDA
 * seeds) could encode to the same bytes. Both are refused with a `TypeError`.
 */
export function utf8(value: string): Uint8Array {
  if (typeof value !== "string") {
    throw new TypeError("utf8: value must be a string, got " + kindOf(value));
  }
  const at = value.search(LONE_SURROGATE);
  if (at !== -1) {
    throw new TypeError("utf8: lone UTF-16 surrogate at index " + at + " has no UTF-8 encoding");
  }
  return new TextEncoder().encode(value);
}

const TWO_POW_32 = 1n << 32n;
const TWO_POW_64 = 1n << 64n;

/**
 * Bounds-checked sequential reader over a byte buffer.
 *
 * Decoders built on this throw a descriptive error instead of silently
 * reading past the end of a truncated account, which is the failure mode
 * that produces phantom tokens in naive indexers.
 */
export class ByteReader {
  private readonly data: Uint8Array;
  private offset: number;

  constructor(data: Uint8Array) {
    requireBytes(data, "ByteReader: data");
    this.data = data;
    this.offset = 0;
  }

  get position(): number {
    return this.offset;
  }

  get remaining(): number {
    return this.data.length - this.offset;
  }

  /**
   * Also guards `bytes(length)` and `skip(length)`: a negative length would
   * move the cursor back over bytes already read, and a fractional, NaN or
   * string length would leave a cursor that reads `undefined` as a byte.
   */
  private require(length: number): void {
    if (typeof length !== "number") {
      throw new TypeError("ByteReader: length must be a number, got " + kindOf(length));
    }
    if (!Number.isSafeInteger(length) || length < 0) {
      throw new RangeError("ByteReader: length must be a non-negative safe integer, got " + length);
    }
    if (this.offset + length > this.data.length) {
      throw new RangeError(
        "Buffer underflow: need " + length + " byte(s) at offset " + this.offset +
          ", have " + (this.data.length - this.offset),
      );
    }
  }

  u8(): number {
    this.require(1);
    const value = this.data[this.offset] as number;
    this.offset += 1;
    return value;
  }

  bool(): boolean {
    return this.u8() !== 0;
  }

  u16(): number {
    this.require(2);
    const value = (this.data[this.offset] as number) | ((this.data[this.offset + 1] as number) << 8);
    this.offset += 2;
    return value;
  }

  u32(): number {
    this.require(4);
    let value = 0;
    for (let i = 0; i < 4; i += 1) {
      value += (this.data[this.offset + i] as number) * 2 ** (8 * i);
    }
    this.offset += 4;
    return value;
  }

  /**
   * The little-endian 32-bit word at `at`, which the caller has checked with
   * `require`. A forged `length` can pass that check with a byte missing. It
   * stays a `TypeError`, because decoders report a `RangeError` as a short
   * payload.
   */
  private word(at: number): number {
    const top = this.data[at + 3];
    if (top === undefined) {
      throw new TypeError("ByteReader: no byte at offset " + (at + 3));
    }
    return (this.data[at] as number) + (this.data[at + 1] as number) * 0x100
      + (this.data[at + 2] as number) * 0x1_0000 + top * 0x100_0000;
  }

  /**
   * The little-endian 64-bit integer at `at`, from two words and not from eight
   * separate bytes that are shifted in. Each word is exact as a number, and only the sum is a
   * bigint, so no value is rounded. A signed high word (`| 0`) gives the
   * two's-complement value: `high * 2^32 + low` holds for both signs.
   */
  private wide(at: number, signed: boolean): bigint {
    const high = this.word(at + 4);
    return BigInt(signed ? high | 0 : high) * TWO_POW_32 + BigInt(this.word(at));
  }

  u64(): bigint {
    this.require(8);
    const value = this.wide(this.offset, false);
    this.offset += 8;
    return value;
  }

  i64(): bigint {
    this.require(8);
    const value = this.wide(this.offset, true);
    this.offset += 8;
    return value;
  }

  /** Signed 128-bit little-endian integer (used by AMM virtual reserves). */
  i128(): bigint {
    this.require(16);
    const value = this.wide(this.offset + 8, true) * TWO_POW_64 + this.wide(this.offset, false);
    this.offset += 16;
    return value;
  }

  bytes(length: number): Uint8Array {
    this.require(length);
    // Buffer.slice returns a view, so explicitly copy for all Uint8Array inputs.
    const view = this.data.subarray(this.offset, this.offset + length);
    const slice = Buffer.isBuffer(this.data) ? Buffer.from(view) : new Uint8Array(view);
    this.offset += length;
    return slice;
  }

  rest(): Uint8Array {
    const view = this.data.subarray(this.offset);
    const slice = Buffer.isBuffer(this.data) ? Buffer.from(view) : new Uint8Array(view);
    this.offset = this.data.length;
    return slice;
  }

  skip(length: number): void {
    this.require(length);
    this.offset += length;
  }
}
