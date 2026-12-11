/**
 * Creator-signed authenticity claims.
 *
 * The map's gap (F19) was that a lookalike detector can flag a copy but nobody can prove which token
 * is the original. The fix is not a bigger detector - it is a claim the creator signs with the key
 * that launched the token, which anyone can verify against the mint.
 *
 * The signing primitive already existed: @bark/txbuilder has ed25519 over raw bytes. This module
 * defines what gets signed and what verification means, and refuses to be clever about either.
 */

import { keypairFromSeed, pubkeyBytes, verifySignature } from "@bark/txbuilder";

export interface CreatorClaim {
  /** Bumped when the signed payload changes, so old signatures cannot be replayed into new meaning. */
  version: 1;
  mint: string;
  /** The wallet asserting ownership, base58. */
  creator: string;
  name: string;
  symbol: string;
  /** Optional canonical site; omitted fields are absent from the signed message, not empty strings. */
  website?: string;
  /** Unix seconds. */
  signedAt: number;
  /** base64 of the 64-byte ed25519 signature over the canonical message. */
  signature: string;
}

export type ClaimFailure =
  | "bad-signature"
  | "wrong-creator"
  | "expired"
  | "future-dated"
  | "missing-field"
  | "malformed-signature"
  | "creator-unpinned";

export type Verification = { valid: true } | { valid: false; reason: ClaimFailure };

/**
 * The bytes a creator signs.
 *
 * A JSON array with a domain prefix, not a joined string: a separator inside a field makes two
 * different claims sign identically, which is the bug that bit the embed contract in round 24.
 * The prefix stops a Bark claim from being valid as any other kind of signature.
 */
export function claimMessage(claim: Omit<CreatorClaim, "signature">): Uint8Array {
  const fields: Array<string | number | null> = [
    "bark-claim:v1",
    claim.version,
    claim.mint,
    claim.creator,
    claim.name,
    claim.symbol,
    claim.website ?? null,
    claim.signedAt,
  ];
  return new TextEncoder().encode(JSON.stringify(fields));
}

export function signClaim(claim: Omit<CreatorClaim, "signature">, seed: Uint8Array): CreatorClaim {
  const keypair = keypairFromSeed(seed);
  const signature = keypair.sign(claimMessage(claim));
  return { ...claim, signature: Buffer.from(signature).toString("base64") };
}

/**
 * Verifies a claim.
 *
 * The signature is checked against the claim's own creator field, so a valid signature by the wrong
 * wallet is a failure rather than a curiosity. That field is chosen by whoever wrote the claim, so a
 * good signature alone says only that somebody signed this text about some mint. `valid: true`
 * therefore requires `expectedCreator`: the wallet that launched the mint, taken from the launch
 * record and never from the claim itself. Without that pin a well-signed, in-date claim is
 * reported as "creator-unpinned", not as valid.
 */
export function verifyClaim(
  claim: CreatorClaim,
  options: { expectedCreator?: string; now: number; maxAgeSeconds?: number } = { now: Math.floor(Date.now() / 1000) },
): Verification {
  if (claim.mint.length === 0 || claim.creator.length === 0 || claim.name.length === 0) {
    return { valid: false, reason: "missing-field" };
  }
  const signature = Buffer.from(claim.signature, "base64");
  if (signature.length !== 64) {
    return { valid: false, reason: "malformed-signature" };
  }
  if (options.expectedCreator !== undefined && claim.creator !== options.expectedCreator) {
    return { valid: false, reason: "wrong-creator" };
  }

  const message = claimMessage({
    version: claim.version,
    mint: claim.mint,
    creator: claim.creator,
    name: claim.name,
    symbol: claim.symbol,
    website: claim.website,
    signedAt: claim.signedAt,
  });

  let publicKey: Uint8Array;
  try {
    publicKey = pubkeyBytes(claim.creator);
  } catch {
    return { valid: false, reason: "wrong-creator" };
  }

  // CLAUDE-wallet-authority-006: under a public key of small order (the System Program id, 32 zero
  // bytes, is one) ed25519 verification accepts signatures that need no private key, so such a
  // creator proves nothing. A signature whose R has small order is refused as well; a signer that
  // follows the standard never produces one. These are the seven encodings libsodium refuses,
  // including the non-canonical p and p + 1, compared as bytes with the sign bit cleared (which
  // covers both signs of each). The list is kept inside this function so that it is part of the
  // protected region.
  const smallOrder = [
    "00".repeat(32),
    "01" + "00".repeat(31),
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
    "ec" + "ff".repeat(30) + "7f",
    "ed" + "ff".repeat(30) + "7f",
    "ee" + "ff".repeat(30) + "7f",
  ];
  for (const point of [Buffer.from(publicKey), Buffer.from(signature.subarray(0, 32))]) {
    // Both buffers are copies, so clearing the sign bit leaves the key and the signature as given.
    point[31] = (point[31] as number) & 0x7f;
    if (smallOrder.some((encoding) => Buffer.from(encoding, "hex").equals(point))) {
      return { valid: false, reason: "bad-signature" };
    }
  }

  if (!verifySignature(message, Uint8Array.from(signature), publicKey)) {
    return { valid: false, reason: "bad-signature" };
  }
  if (claim.signedAt > options.now + 60) {
    return { valid: false, reason: "future-dated" };
  }
  const maxAge = options.maxAgeSeconds ?? 365 * 86_400;
  if (options.now - claim.signedAt > maxAge) {
    return { valid: false, reason: "expired" };
  }
  // A supplied pin was compared before the signature check, so only a missing pin reaches here.
  if (options.expectedCreator === undefined) {
    return { valid: false, reason: "creator-unpinned" };
  }
  return { valid: true };
}
