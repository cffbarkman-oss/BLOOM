/**
 * The gate for creator claims that are bound to one network, one mint and one period.
 *
 * A version 1 claim (claims.ts) names a mint and a creator, but no network. The same keypairs give
 * the same addresses on every Solana cluster. So a claim made while testing on devnet also verifies
 * for any token at the same mint address elsewhere. It has no end date of its own either.
 *
 * Version 2 signs these too: a network, its genesis hash and an end date. The gate compares the
 * claim with what the caller knows from its own sources. It refuses a claim that differs.
 *
 * This module only verifies. It never makes, stores or uses a signing key. Creators sign the bytes
 * of `networkClaimMessage` in their own wallet.
 */

import { pubkeyBytes, verifySignature } from "@bark/txbuilder";
import type { ClaimFailure } from "./claims.js";

/**
 * Every network a claim can be bound to.
 *
 * Mainnet is left out on purpose. Bark stays on devnet and localnet until the outside audit and the
 * owner's approval, so a claim for mainnet is refused like one for an unknown network.
 */
export type ClaimNetwork = "solana-devnet" | "solana-localnet";

/** A creator's signed statement about one mint, on one network, for a limited time. */
export interface NetworkClaim {
  version: 2;
  /** Written out so that the creator can read in the wallet prompt which network this is for. */
  network: ClaimNetwork;
  /** The cluster's genesis hash, base58. Two local validators share the label but never this. */
  genesisHash: string;
  mint: string;
  /** The wallet asserting ownership, base58. */
  creator: string;
  name: string;
  symbol: string;
  /** Optional canonical site. When absent, null is signed in its place. */
  website?: string;
  /** Unix seconds. */
  signedAt: number;
  /** Unix seconds. At this second the claim no longer holds. */
  expiresAt: number;
  /** base64 of the 64-byte ed25519 signature over `networkClaimMessage`. */
  signature: string;
}

/** The gate refuses a claim beyond these limits. Lengths are in UTF-16 units. */
export const NETWORK_CLAIM_LIMITS = Object.freeze({
  nameLength: 128,
  symbolLength: 64,
  websiteLength: 2_048,
  /** One year, like the default age limit of `verifyClaim`. */
  lifetimeSeconds: 365 * 86_400,
});

/**
 * What the caller already knows. None of it may come from the claim itself.
 */
export interface SignedCreatorPins {
  /** The network whose token is on show. */
  network: ClaimNetwork;
  /** The genesis hash of that network, from the caller's own RPC or validator setup. */
  genesisHash: string;
  /** The token on show. */
  mint: string;
  /** The wallet that launched `mint`, from the launch record. */
  creator: string;
  /** Unix seconds. There is no fallback to the system clock. */
  now: number;
  /** Refuses claims signed longer ago than this. It never extends a claim's own period. */
  maxAgeSeconds?: number;
}

/** A reason shared with `verifyClaim` means the same here. */
export type SignedCreatorFailure =
  | Exclude<ClaimFailure, "unsigned-field">
  /** The label and genesis hash, in the pins or in the claim, are not a network of `ClaimNetwork`. */
  | "unsupported-network"
  /** The claim is for another supported network than the pinned one. */
  | "wrong-network"
  /** The caller pinned no mint, or text that is not an address. */
  | "subject-unpinned"
  /** The claim is about another mint than the pinned one. */
  | "wrong-subject"
  /** The claim ends before it starts, or runs longer than `lifetimeSeconds`. */
  | "invalid-window"
  /** A text field is longer than `NETWORK_CLAIM_LIMITS` allows. */
  | "oversized-field";

/** `claim` holds exactly the values that were verified, and nothing that was not signed. */
export type SignedCreatorVerdict =
  | { readonly valid: true; readonly claim: Readonly<NetworkClaim> }
  | { readonly valid: false; readonly reason: SignedCreatorFailure };

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
/** Devnet, testnet and mainnet. A local validator makes a genesis of its own. */
const PUBLIC_GENESIS: readonly string[] = [
  DEVNET_GENESIS,
  "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY",
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
];

/** Allowed lead of a signing time over the caller's clock, as in `verifyClaim`. */
const CLOCK_SKEW_SECONDS = 60;
/** The canonical base64 of 64 bytes has this many characters. */
const SIGNATURE_LENGTH = 88;

const isText = (value: unknown): value is string => typeof value === "string";
const isSeconds = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** True for any base58 text of exactly 32 bytes. Longer text is never decoded. */
function isBase58Key(value: unknown): value is string {
  try {
    return pubkeyBytes(value as string).length === 32;
  } catch {
    return false;
  }
}

/** The label and the hash must agree, so neither can pass one network off as the other. */
function isSupportedNetwork(network: unknown, genesisHash: unknown): boolean {
  if (network === "solana-devnet") return genesisHash === DEVNET_GENESIS;
  return network === "solana-localnet" && isBase58Key(genesisHash) && !PUBLIC_GENESIS.includes(genesisHash);
}

/**
 * The bytes a creator signs: a JSON array behind its own domain prefix, for the reasons given at
 * `claimMessage`. The prefix differs from that of version 1, so neither signature fits the other.
 */
export function networkClaimMessage(claim: Omit<NetworkClaim, "signature">): Uint8Array {
  const fields: Array<string | number | null> = [
    "bark-claim:v2",
    claim.version,
    claim.network,
    claim.genesisHash,
    claim.mint,
    claim.creator,
    claim.name,
    claim.symbol,
    claim.website ?? null,
    claim.signedAt,
    claim.expiresAt,
  ];
  return new TextEncoder().encode(JSON.stringify(fields));
}

/**
 * The signature check of `verifyClaim`, with the same rules (CLAUDE-wallet-authority-006). Under a
 * small-order public key, ed25519 accepts signatures made without a private key. The System Program
 * id is such a key. A signature whose R has small order is refused as well.
 *
 * The list is a copy. The original stays inside `verifyClaim`, where it is part of a protected
 * region. The tests work these points out from the curve equation and run both functions on them.
 */
function isSignedBy(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  const smallOrder = [
    "00".repeat(32),
    "01" + "00".repeat(31),
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
    "ec" + "ff".repeat(30) + "7f",
    "ed" + "ff".repeat(30) + "7f",
    "ee" + "ff".repeat(30) + "7f",
  ];
  for (const encoded of [publicKey, signature.subarray(0, 32)]) {
    // The last bit is the sign of x. A copy has it cleared, so one entry covers both signs.
    const point = Buffer.from(encoded);
    point[31] = (point[31] as number) & 0x7f;
    if (smallOrder.includes(point.toString("hex"))) return false;
  }
  return verifySignature(message, signature, publicKey);
}

/**
 * Decides whether `claim` is the pinned creator's own statement about the pinned mint, on the
 * pinned network, at `pins.now`.
 *
 * Every pin but the age limit is required, and the pins are judged first: without them no claim
 * means anything. A claim is then refused for its form, for naming something other than the pins,
 * for its signature and for its dates, in that order. Only a genuine claim meets the clock. Every
 * refusal is a returned reason, also for input that is not of its type or that throws when read.
 *
 * Each field of both arguments is read once. The verdict carries those values, so a caller shows
 * `verdict.claim` and never the object it passed in, which may hold unsigned extras. The verdict
 * holds at `pins.now` only. A caller that keeps one must drop it at `claim.expiresAt`.
 *
 * `valid: true` says who wrote the text. It does not say that the text is true or safe to render.
 */
export function gateSignedCreator(claim: NetworkClaim, pins: SignedCreatorPins): SignedCreatorVerdict {
  const refuse = (reason: SignedCreatorFailure): SignedCreatorVerdict => Object.freeze({ valid: false, reason });

  let pinned: SignedCreatorPins;
  try {
    const { network, genesisHash, mint, creator, now, maxAgeSeconds } = pins;
    pinned = { network, genesisHash, mint, creator, now, maxAgeSeconds };
  } catch {
    return refuse("invalid-clock");
  }
  if (!isSeconds(pinned.now) || (pinned.maxAgeSeconds !== undefined && !isSeconds(pinned.maxAgeSeconds))) {
    return refuse("invalid-clock");
  }
  if (!isSupportedNetwork(pinned.network, pinned.genesisHash)) return refuse("unsupported-network");
  if (!isBase58Key(pinned.mint)) return refuse("subject-unpinned");
  if (!isBase58Key(pinned.creator)) return refuse("creator-unpinned");

  let read: NetworkClaim;
  try {
    const {
      version, network, genesisHash, mint, creator, name, symbol, website, signedAt, expiresAt, signature,
    } = claim;
    read = {
      version, network, genesisHash, mint, creator, name, symbol,
      ...(website === undefined ? {} : { website }),
      signedAt, expiresAt, signature,
    };
  } catch {
    return refuse("missing-field");
  }
  // The version comes first: under an unknown one the other fields have no meaning.
  if (read.version !== 2) return refuse("unsupported-version");
  if (!isSupportedNetwork(read.network, read.genesisHash)) return refuse("unsupported-network");
  if (!isText(read.mint) || !isText(read.creator) || !isText(read.name) || !isText(read.symbol) ||
      read.mint.length === 0 || read.creator.length === 0 || read.name.length === 0 ||
      (read.website !== undefined && !isText(read.website)) ||
      !isSeconds(read.signedAt) || !isSeconds(read.expiresAt) ||
      read.signature === undefined || read.signature === null) {
    return refuse("missing-field");
  }
  if (read.name.length > NETWORK_CLAIM_LIMITS.nameLength || read.symbol.length > NETWORK_CLAIM_LIMITS.symbolLength ||
      (read.website !== undefined && read.website.length > NETWORK_CLAIM_LIMITS.websiteLength)) {
    return refuse("oversized-field");
  }
  const lifetime = read.expiresAt - read.signedAt;
  if (lifetime <= 0 || lifetime > NETWORK_CLAIM_LIMITS.lifetimeSeconds) return refuse("invalid-window");
  // The length is compared before anything is decoded, so a huge text costs nothing. The lenient
  // decoder reads many texts as the same bytes; only the canonical one is accepted.
  if (!isText(read.signature) || read.signature.length !== SIGNATURE_LENGTH) return refuse("malformed-signature");
  const signature = Buffer.from(read.signature, "base64");
  if (signature.length !== 64 || signature.toString("base64") !== read.signature) return refuse("malformed-signature");

  if (read.network !== pinned.network || read.genesisHash !== pinned.genesisHash) return refuse("wrong-network");
  if (read.mint !== pinned.mint) return refuse("wrong-subject");
  if (read.creator !== pinned.creator) return refuse("wrong-creator");

  if (!isSignedBy(pubkeyBytes(pinned.creator), networkClaimMessage(read), signature)) return refuse("bad-signature");

  if (read.signedAt > pinned.now + CLOCK_SKEW_SECONDS) return refuse("future-dated");
  if (pinned.now >= read.expiresAt) return refuse("expired");
  if (pinned.maxAgeSeconds !== undefined && pinned.now - read.signedAt > pinned.maxAgeSeconds) return refuse("expired");
  return Object.freeze({ valid: true, claim: Object.freeze(read) });
}
