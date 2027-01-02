/**
 * The creator badge of one marketplace row.
 *
 * The badge answers a single question. Did the wallet that launched this token also sign a proof for
 * it? `matchCreatorProof` decides that, and the badge repeats its answer. What the badge adds is the row.
 * A marketplace page holds many tokens, so a record can end up next to the wrong one:
 *
 * - A proof for another mint is not used. It may be good in its own place, and says nothing about
 *   this token. The row then has no proof, so its badge is "unknown" and never "rejected".
 * - A launch of another token is not used. The same mint on another network is another token.
 *
 * The caller passes the records and not a verdict it kept. A kept verdict can outlast the proof or
 * the launch it came from. This module only verifies. It signs, stores, fetches and sends nothing.
 */

import {
  matchCreatorProof, type CreatorProof, type CreatorProofReason, type CreatorProofVerdict,
  type ProofEvidence, type RecordedLaunch,
} from "./creator-proof-replay.js";
import type { NetworkClaim } from "./gate-signed-creators.js";

/** The token of the row. Take it from the listing, never from the proof or the launch record. */
export type MarketplaceToken = Readonly<Pick<RecordedLaunch, "network" | "genesisHash" | "mint">>;

/** Why no creator is shown. Words shared with `CreatorProofReason` mean the same here. */
export type MarketplaceCreatorReason =
  | Exclude<CreatorProofReason, "wrong-subject">
  /** The row does not say which token it shows: its mint, network or genesis hash is not text. */
  | "token-unusable"
  /** The launch record names another token or none. */
  | "launch-not-for-this-token"
  /** The proof names another mint or none. */
  | "proof-not-for-this-mint";

/**
 * Only "verified" names a creator. The others are those of `matchCreatorProof` for the records that
 * belong to this row:
 *
 * - "expired": the creator's own proof for this token, past its end date.
 * - "rejected": a proof for this mint that was forged, altered or copied from elsewhere.
 * - "unknown": there is no proof for this token, or not enough to judge it. It is not a warning.
 */
export type MarketplaceCreatorBadge =
  | {
    readonly state: "verified";
    /** The wallet that launched the token and signed the proof, base58. */
    readonly creator: string;
    /** Unix seconds. At this second the badge no longer holds. */
    readonly validUntil: number;
    readonly reason: null;
  }
  | {
    readonly state: Exclude<CreatorProofVerdict["status"], "authentic">;
    readonly creator: null;
    readonly validUntil: null;
    readonly reason: MarketplaceCreatorReason;
  };

/**
 * The badge for `token` at `now`, in Unix seconds. `proof` and `launch` are what the caller has on
 * record for that token. Pass a launch that can still be rolled back as "partial", not "observed".
 *
 * Each field is read once. Every refusal is a returned reason, also for input that is not of its
 * type or that throws when read. The badge holds at `now` only. Work it out again whenever a record
 * changes. Drop a verified one at its `validUntil`.
 *
 * "verified" says who signed. It never says that the creator or the token is safe. The name, symbol
 * and website in a proof are the creator's own text, so the badge leaves them out.
 */
export function marketplaceCreatorBadge(
  token: MarketplaceToken,
  proof: ProofEvidence<CreatorProof | null>,
  launch: ProofEvidence<RecordedLaunch>,
  now: number,
): MarketplaceCreatorBadge {
  const row = copyToken(token);
  if (row === null) return refuse("unknown", "token-unusable");

  const recorded = copyEvidence(launch, copyLaunch);
  if (recorded.state === "observed" && recorded.value !== null && !isSameToken(recorded.value, row)) {
    return refuse("unknown", "launch-not-for-this-token");
  }
  // This comes before the proof is judged. Otherwise one for another mint could read "rejected" here,
  // because of a bad signature or another network that has nothing to do with this token.
  const shown = copyEvidence(proof, copyProof);
  if (shown.state === "observed" && shown.value !== null && shown.value.mint !== row.mint) {
    return refuse("unknown", "proof-not-for-this-mint");
  }

  const verdict = matchCreatorProof(shown, recorded, now);
  if (verdict.valid) {
    const { creator, expiresAt } = verdict.claim;
    return Object.freeze({ state: "verified", creator, validUntil: expiresAt, reason: null });
  }
  // The proof and the launch both name the mint of the row by now, so this is not expected.
  if (verdict.reason === "wrong-subject") return refuse("unknown", "proof-not-for-this-mint");
  return refuse(verdict.status, verdict.reason);
}

function refuse(
  state: Exclude<CreatorProofVerdict["status"], "authentic">,
  reason: MarketplaceCreatorReason,
): MarketplaceCreatorBadge {
  return Object.freeze({ state, creator: null, validUntil: null, reason });
}

function isSameToken(launch: RecordedLaunch, row: MarketplaceToken): boolean {
  return launch.network === row.network && launch.genesisHash === row.genesisHash && launch.mint === row.mint;
}

/** Null when the row does not name a token. Whether the text is an address shows at the launch. */
function copyToken(token: MarketplaceToken): MarketplaceToken | null {
  try {
    const { network, genesisHash, mint } = token;
    const isNamed = [network, genesisHash, mint].every((value: unknown) => typeof value === "string");
    return isNamed ? { network, genesisHash, mint } : null;
  } catch {
    return null;
  }
}

/**
 * The same evidence with its value copied, so the mint compared here is the mint judged later. A
 * value next to a gap is a leftover, so it is dropped. Evidence that cannot be read says nothing.
 * That includes "observed" without a value, because the copy of a missing value throws.
 */
function copyEvidence<T extends object | null>(
  evidence: ProofEvidence<T>,
  copy: (value: NonNullable<T>) => T,
): ProofEvidence<T> {
  try {
    const { state, value } = evidence as { state: "observed"; value: T };
    if (state !== "observed") return { state };
    return { state, value: value === null ? value : copy(value) };
  } catch {
    return { state: "unknown" };
  }
}

function copyLaunch({ network, genesisHash, mint, creator }: RecordedLaunch): RecordedLaunch {
  return { network, genesisHash, mint, creator };
}

/** Every field of both versions. What a field holds is for `matchCreatorProof` to judge. */
function copyProof(proof: CreatorProof): CreatorProof {
  const {
    version, network, genesisHash, mint, creator, name, symbol, website, signedAt, expiresAt, signature,
  } = proof as NetworkClaim;
  const copy: Record<keyof NetworkClaim, unknown> = {
    version, network, genesisHash, mint, creator, name, symbol, website, signedAt, expiresAt, signature,
  };
  return copy as unknown as CreatorProof;
}
