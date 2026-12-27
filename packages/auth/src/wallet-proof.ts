/**
 * Proving a wallet owns a chat, without asking it to sign a transaction.
 *
 * The flow is a signed nonce: the bot issues a challenge naming the wallet and a nonce, the wallet signs the
 * canonical message, and the bot verifies the ed25519 signature against the wallet public key. The message is
 * separate from any transaction on purpose - a wallet that signs a binding message has authorised nothing on chain.
 *
 * This module verifies; it never signs, never stores keys and never touches the network.
 */

import { createPublicKey, verify } from "node:crypto";
import { Base58Error, decodeBase58 } from "@bark/solana";

const ED25519_SPKI_PREFIX = "302a300506032b6570032100";

export interface BindingChallenge {
  wallet: string;
  nonce: string;
  chatId?: string;
  issuanceId?: string;
  /** Unix seconds. */
  issuedAt: number;
  /** Unix seconds. */
  expiresAt: number;
}

export type BindingFailure = "bad-wallet" | "bad-nonce" | "expired" | "bad-signature" | "bad-public-key";

// A 32-byte key is at most 44 base58 characters. Longer input is refused before the shared decoder,
// which has no length bound and whose BigInt loop costs the square of the length
// (CLAUDE-wallet-authority-007). The bound stays here, in front of every decode of chat input.
const MAX_ADDRESS_LENGTH = 44;

// Runtime types are checked here, as in @bark/solana's base58, because a caller may pass JSON-decoded
// values. Anything but a primitive string is refused, never coerced.
function decodeAddress(value: string): Uint8Array | null {
  if (typeof value !== "string" || value.length > MAX_ADDRESS_LENGTH) return null;
  try {
    return decodeBase58(value);
  } catch (error) {
    if (error instanceof Base58Error) return null;
    throw error;
  }
}

// Module-private copy of isOnCurve from packages/solana/src/ed25519.ts (only base58 decoding is
// shared so far). Returns true when the 32 bytes decode to a point on ed25519, with y < p.
const FIELD = 2n ** 255n - 19n;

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
  if (oldR !== 1n) throw new Error("Value is not invertible modulo the ed25519 field");
  return mod(oldS, modulus);
}

function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  let b = mod(base, modulus);
  let e = exponent;
  while (e > 0n) {
    if ((e & 1n) === 1n) result = (result * b) % modulus;
    b = (b * b) % modulus;
    e >>= 1n;
  }
  return result;
}

const CURVE_D = mod(-121665n * modInverse(121666n, FIELD), FIELD);

function isOnCurve(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) return false;
  let y = 0n;
  for (let i = 31; i >= 0; i -= 1) y = (y << 8n) | BigInt(i === 31 ? (bytes[31] as number) & 0x7f : (bytes[i] as number));
  if (y >= FIELD) return false;
  const ySquared = (y * y) % FIELD;
  const u = mod(ySquared - 1n, FIELD);
  const v = mod(CURVE_D * ySquared + 1n, FIELD);
  const xSquared = (u * modInverse(v, FIELD)) % FIELD;
  if (xSquared === 0n) return true;
  return modPow(xSquared, (FIELD - 1n) / 2n, FIELD) === 1n;
}

// Module-private copy of signingPoint from packages/frontier-wallet/src/proof.ts, which that package
// does not export (CLAUDE-wallet-authority-006). Node's verify accepts keyless signatures under a
// small-order key, so such a key (the System Program id is one) is never a wallet here.
// Reject points of order dividing eight, including the identity. Double
// twice using projective Edwards y-coordinates and test 4P for y = +/-1.
function signingPoint(bytes: Uint8Array): boolean {
  if (bytes.length !== 32 || !isOnCurve(bytes)) return false;
  const prime = (1n << 255n) - 19n;
  const d = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
  const encoded = Buffer.from(bytes);
  encoded[31] &= 127;
  let y = BigInt("0x" + encoded.reverse().toString("hex")), z = 1n;
  for (let i = 0; i < 2; i++) {
    const yy = y * y % prime, zz = z * z % prime;
    const mixed = 2n * yy * zz, fourth = d * yy * yy;
    y = (fourth + mixed - zz * zz) % prime;
    z = (zz * zz + d * mixed - fourth) % prime;
  }
  return z !== 0n && (y - z) % prime !== 0n && (y + z) % prime !== 0n;
}

// RegExp.test converts its argument to text. Without the type check, a 16-digit number or a
// one-element array would pass as a nonce.
function isNonce(value: string): boolean {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value);
}

/**
 * True for an address that can sign a control proof: at most 44 base58 characters decoding to an
 * ed25519 point of large order. Off-curve addresses (PDAs) and small-order keys are refused.
 */
export function isWalletAddress(value: string): boolean {
  const decoded = decodeAddress(value);
  return decoded !== null && decoded.length === 32 && signingPoint(decoded);
}

export function bindingMessage(challenge: BindingChallenge): string {
  return JSON.stringify(["bark-recon:solana:telegram-bind:v2", challenge.chatId ?? null,
    challenge.wallet, challenge.nonce, challenge.issuedAt, challenge.expiresAt, challenge.issuanceId ?? null]);
}

export function validBindingWindow(issuedAt: number, expiresAt: number): boolean {
  return Number.isSafeInteger(issuedAt) && issuedAt >= 0 && Number.isSafeInteger(expiresAt)
    && expiresAt > issuedAt && expiresAt - issuedAt <= 3600;
}

export function createBindingChallenge(wallet: string, options: { nonce: string; now: number; ttlSeconds?: number }): BindingChallenge {
  if (!isWalletAddress(wallet)) throw new Error("not a Solana wallet address");
  if (!isNonce(options.nonce)) throw new Error("nonce must be 16-64 URL-safe characters");
  const ttl = options.ttlSeconds ?? 300;
  if (!Number.isInteger(ttl) || ttl <= 0 || ttl > 3600) throw new Error("ttl must be an integer between 1 and 3600 seconds");
  if (!validBindingWindow(options.now, options.now + ttl)) throw new Error("invalid issuance clock");
  return { wallet, nonce: options.nonce, issuedAt: options.now, expiresAt: options.now + ttl };
}

/**
 * Checks a signed challenge at `now` (Unix seconds). The first failing check names the reason, in this
 * order: wallet, nonce, window, public key, signature. The signature is the padded standard base64 of
 * exactly 64 bytes, as verifyClaim in @bark/authenticity requires: one signature has one accepted text.
 */
export function verifyBindingProof(
  challenge: BindingChallenge,
  signatureBase64: string,
  now: number,
): { ok: true } | { ok: false; reason: BindingFailure } {
  if (!isWalletAddress(challenge.wallet)) return { ok: false, reason: "bad-wallet" };
  if (!isNonce(challenge.nonce)) return { ok: false, reason: "bad-nonce" };
  if (!validBindingWindow(challenge.issuedAt, challenge.expiresAt) || !Number.isSafeInteger(now)
    || now < challenge.issuedAt || now >= challenge.expiresAt) return { ok: false, reason: "expired" };
  const publicKeyBytes = decodeAddress(challenge.wallet);
  if (publicKeyBytes === null || publicKeyBytes.length !== 32) return { ok: false, reason: "bad-public-key" };
  // Buffer.from accepts arrays, and in text it skips every character outside the alphabet. Check both
  // the type and the round trip.
  if (typeof signatureBase64 !== "string") return { ok: false, reason: "bad-signature" };
  const signature = Buffer.from(signatureBase64, "base64");
  if (signature.length !== 64 || signature.toString("base64") !== signatureBase64) return { ok: false, reason: "bad-signature" };
  // As in frontier-wallet: a small-order or off-curve R is never part of a genuine signature.
  if (!signingPoint(signature.subarray(0, 32))) return { ok: false, reason: "bad-signature" };
  try {
    const key = createPublicKey({ key: Buffer.concat([Buffer.from(ED25519_SPKI_PREFIX, "hex"), publicKeyBytes]), format: "der", type: "spki" });
    return verify(null, Buffer.from(bindingMessage(challenge), "utf8"), key, signature) ? { ok: true } : { ok: false, reason: "bad-signature" };
  } catch {
    return { ok: false, reason: "bad-public-key" };
  }
}
