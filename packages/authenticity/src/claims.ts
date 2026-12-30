/**
 * Creator-signed authenticity claims.
 *
 * The map's gap (F19) was that a lookalike detector can flag a copy but nobody can prove which token
 * is the original. The fix is not a bigger detector - it is a claim the creator signs with the key
 * that launched the token, which anyone can verify against the mint.
 *
 * The signing primitive already existed: @bark/txbuilder has ed25519 over raw bytes. This module
 * defines what gets signed and what verification means, and refuses to be clever about either.
 *
 * A version 1 claim names no network, so `verifyClaim` cannot tell a devnet claim from any other.
 * `gateSignedCreator` (gate-signed-creators.ts) checks a version 2 claim, which is bound to one
 * network, mint and period. Neither function accepts the other's version.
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
  /** A field of the claim is missing or is not of its type (a `signedAt` that is not whole seconds, for one). */
  | "missing-field"
  | "malformed-signature"
  | "creator-unpinned"
  /** `version` is not 1: no other payload has a defined meaning. */
  | "unsupported-version"
  /** The verifier's own `now` or `maxAgeSeconds` is not whole seconds, so the claim's age cannot be checked. */
  | "invalid-clock";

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

/**
 * Signs a claim as its creator.
 *
 * `claim.creator` must be the address of the key `seed` holds. Any other address, or text
 * that is no address, throws a TypeError and nothing is signed. `verifyClaim` would refuse such a
 * claim too, but only later, far from the mistake. The creator is never rewritten to fit the
 * seed: that would turn one wallet's statement into another's.
 *
 * Each signed field is read once, and those values are checked, signed and returned. So a field that
 * reads differently the second time cannot be checked as one creator and signed as another. The
 * reads follow the order of `claimMessage`, not that of the claim's own keys. One getter may
 * prepare what a later one returns. In any other order a different website could be signed without
 * a word. The errors do not repeat the creator, because a seed pasted there by mistake would leak.
 */
export function signClaim(claim: Omit<CreatorClaim, "signature">, seed: Uint8Array): CreatorClaim {
  const keypair = keypairFromSeed(seed);
  const { version, mint, creator, name, symbol, website, signedAt } = claim ?? {};
  let creatorKey: Uint8Array;
  try {
    creatorKey = pubkeyBytes(creator);
  } catch {
    throw new TypeError("cannot sign: claim.creator is not a base58 public key");
  }
  if (!Buffer.from(creatorKey).equals(keypair.publicKey)) {
    throw new TypeError("cannot sign: claim.creator is not the public key of this seed");
  }
  const read = { version, mint, creator, name, symbol, website, signedAt };
  const signature = Buffer.from(keypair.sign(claimMessage(read))).toString("base64");

  // Any other field a spread would copy is returned as well. A rest pattern above is not safe here.
  // V8 can run the getter of a field that the pattern leaves out a second time.
  const spread = Reflect.ownKeys(claim).filter((key) => Object.prototype.propertyIsEnumerable.call(claim, key));
  const others = spread.filter((key) => !Object.hasOwn(read, key));
  const extras = Object.fromEntries(others.map((key) => [key, claim[key as keyof typeof claim]]));
  const signed: CreatorClaim = { ...read, ...extras, signature };
  // A website that is not there stays absent.
  if ((website ?? null) === null && !spread.includes("website")) delete signed.website;
  return signed;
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
 *
 * Nothing is compared before it is known to be of its type (CLAUDE-wallet-authority-005). The two
 * staleness comparisons are false for NaN, so a `signedAt`, `now` or `maxAgeSeconds` that is not a
 * number used to mean "never expires": each must be whole Unix seconds, or the claim is refused.
 * `version` must be 1. A missing or mistyped field returns a reason instead of throwing. The
 * signature must be the canonical base64 of 64 bytes, because the lenient decoder reads many
 * different strings (unpadded, with junk characters, with other trailing bits) as the same bytes.
 */
export function verifyClaim(
  claim: CreatorClaim,
  options: { expectedCreator?: string; now: number; maxAgeSeconds?: number } = { now: Math.floor(Date.now() / 1000) },
): Verification {
  const isText = (value: unknown): value is string => typeof value === "string";
  const isSeconds = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
  if (typeof claim !== "object" || claim === null) {
    return { valid: false, reason: "missing-field" };
  }
  if (!isText(claim.mint) || !isText(claim.creator) || !isText(claim.name) ||
      claim.mint.length === 0 || claim.creator.length === 0 || claim.name.length === 0) {
    return { valid: false, reason: "missing-field" };
  }
  if (!isText(claim.symbol) || (claim.website !== undefined && !isText(claim.website)) ||
      !isSeconds(claim.signedAt) || claim.signature === undefined || claim.signature === null) {
    return { valid: false, reason: "missing-field" };
  }
  if (claim.version !== 1) {
    return { valid: false, reason: "unsupported-version" };
  }
  if (!isText(claim.signature)) {
    return { valid: false, reason: "malformed-signature" };
  }
  const signature = Buffer.from(claim.signature, "base64");
  if (signature.length !== 64 || signature.toString("base64") !== claim.signature) {
    return { valid: false, reason: "malformed-signature" };
  }
  // The caller's clock is checked before anything is decided with it. An options object with no
  // numeric `now` is refused; it does not fall back to the system clock or to "no age limit".
  if (typeof options !== "object" || options === null || !isSeconds(options.now) ||
      (options.maxAgeSeconds !== undefined && !isSeconds(options.maxAgeSeconds))) {
    return { valid: false, reason: "invalid-clock" };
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
