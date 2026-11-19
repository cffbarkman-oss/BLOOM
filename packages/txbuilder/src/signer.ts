/**
 * Ed25519 signing without an SDK.
 *
 * Solana uses ed25519 over the raw message bytes, and Node exposes ed25519 through node:crypto if
 * the 32-byte seed is wrapped in a PKCS8 envelope. That is the whole trick: no dependency, no
 * keychain, and a signature the tests can verify offline.
 *
 * The private key material here is a seed passed by the caller. Nothing in this module generates,
 * stores or logs a key.
 */

import { createPrivateKey, createPublicKey, sign as cryptoSign, verify as cryptoVerify } from "node:crypto";

const PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

export interface LocalKeypair {
  publicKey: Uint8Array;
  sign(message: Uint8Array): Uint8Array;
}

/** Derives a keypair from a 32-byte ed25519 seed. */
export function keypairFromSeed(seed: Uint8Array): LocalKeypair {
  if (seed.length !== 32) throw new Error("an ed25519 seed must be 32 bytes");
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, Buffer.from(seed)]),
    format: "der",
    type: "pkcs8",
  });
  const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" });
  const publicKey = Uint8Array.from(spki.subarray(spki.length - 32));
  return {
    publicKey,
    sign: (message: Uint8Array): Uint8Array => Uint8Array.from(cryptoSign(null, message, privateKey)),
  };
}

/** Verifies a signature against a public key, used by tests and by the validator harness. */
export function verifySignature(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean {
  const key = createPublicKey({
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(publicKey)]),
    format: "der",
    type: "spki",
  });
  return cryptoVerify(null, message, key, Buffer.from(signature));
}

/**
 * Assembles the wire transaction: a signature count, the signatures, then the message.
 *
 * Signatures are ordered to match the message's required signers; this helper takes them in that
 * order and refuses a mismatch rather than producing a transaction that fails on chain.
 */
export function assembleTransaction(message: Uint8Array, signatures: Uint8Array[], required: number): Uint8Array {
  if (signatures.length !== required) {
    throw new Error("expected " + required + " signatures, got " + signatures.length);
  }
  const parts: number[] = [signatures.length];
  for (const signature of signatures) {
    if (signature.length !== 64) throw new Error("an ed25519 signature is 64 bytes");
    parts.push(...signature);
  }
  parts.push(...message);
  return Uint8Array.from(parts);
}
