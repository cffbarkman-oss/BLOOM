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

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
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

function decodeBase58(value: string): Buffer | null {
  let n = 0n;
  for (const character of value) {
    const digit = ALPHABET.indexOf(character);
    if (digit < 0) return null;
    n = n * 58n + BigInt(digit);
  }
  const leadingZeros = value.length - value.replace(/^1+/, "").length;
  const hex = n === 0n ? "" : n.toString(16).padStart(2, "0");
  const bytes = hex.length === 0 ? Buffer.alloc(0) : Buffer.from(hex.length % 2 === 0 ? hex : "0" + hex, "hex");
  return Buffer.concat([Buffer.alloc(leadingZeros), bytes]);
}

export function isWalletAddress(value: string): boolean {
  const decoded = decodeBase58(value);
  return decoded !== null && decoded.length === 32;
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
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(options.nonce)) throw new Error("nonce must be 16-64 URL-safe characters");
  const ttl = options.ttlSeconds ?? 300;
  if (!Number.isInteger(ttl) || ttl <= 0 || ttl > 3600) throw new Error("ttl must be an integer between 1 and 3600 seconds");
  if (!validBindingWindow(options.now, options.now + ttl)) throw new Error("invalid issuance clock");
  return { wallet, nonce: options.nonce, issuedAt: options.now, expiresAt: options.now + ttl };
}

export function verifyBindingProof(
  challenge: BindingChallenge,
  signatureBase64: string,
  now: number,
): { ok: true } | { ok: false; reason: BindingFailure } {
  if (!isWalletAddress(challenge.wallet)) return { ok: false, reason: "bad-wallet" };
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(challenge.nonce)) return { ok: false, reason: "bad-nonce" };
  if (!validBindingWindow(challenge.issuedAt, challenge.expiresAt) || !Number.isSafeInteger(now)
    || now < challenge.issuedAt || now >= challenge.expiresAt) return { ok: false, reason: "expired" };
  const publicKeyBytes = decodeBase58(challenge.wallet);
  if (publicKeyBytes === null || publicKeyBytes.length !== 32) return { ok: false, reason: "bad-public-key" };
  let signature: Buffer;
  try { signature = Buffer.from(signatureBase64, "base64"); } catch { return { ok: false, reason: "bad-signature" }; }
  if (signature.length !== 64) return { ok: false, reason: "bad-signature" };
  try {
    const key = createPublicKey({ key: Buffer.concat([Buffer.from(ED25519_SPKI_PREFIX, "hex"), publicKeyBytes]), format: "der", type: "spki" });
    return verify(null, Buffer.from(bindingMessage(challenge), "utf8"), key, signature) ? { ok: true } : { ok: false, reason: "bad-signature" };
  } catch {
    return { ok: false, reason: "bad-public-key" };
  }
}
