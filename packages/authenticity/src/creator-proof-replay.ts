/**
 * Matches a creator's proof with the recorded launch of one token.
 *
 * A signed claim is public and can be copied. A copy that is shown for another token, wallet or
 * network is a replay. Its signature is still good, but it proves nothing there. `gateSignedCreator`
 * refuses such a claim when the caller pins the launch. Two cases need more:
 *
 * - Evidence that was never read. Without a launch record or a proof there is nothing to compare,
 *   which is not the same as a proof that failed. The answer is then "unknown".
 * - A version 1 claim (claims.ts). `verifyClaim` compares the creator but not the mint, so one good
 *   claim passes for every token of that creator. Here the mint is compared too. The claim names no
 *   network either, so a match can still be a replay from another cluster and stays "unknown".
 *
 * This module only verifies. It signs, stores, fetches and sends nothing.
 */

import { verifyClaim, type CreatorClaim } from "./claims.js";
import {
  gateSignedCreator, type ClaimNetwork, type NetworkClaim, type SignedCreatorFailure,
} from "./gate-signed-creators.js";

/** The launch as the chain records it. Never fill it from the proof or a creator's form. */
export interface RecordedLaunch {
  network: ClaimNetwork;
  /** The genesis hash of that network, from the caller's own RPC or validator setup. */
  genesisHash: string;
  mint: string;
  /** The wallet that launched `mint`, base58. */
  creator: string;
}

/** A creator's signed claim, version 1 or 2. Only version 2 can be authentic. */
export type CreatorProof = CreatorClaim | NetworkClaim;

/** Why a value cannot be relied on. The verdict's reason repeats this word. */
export type ProofEvidenceGap = "partial" | "stale" | "unknown" | "unavailable";

/**
 * What the caller holds. "observed" means read in full and current. For a launch it also means
 * finalized: one that can still be rolled back is "partial". Any other state is read as "unknown".
 */
export type ProofEvidence<T> =
  | { readonly state: "observed"; readonly value: T }
  | { readonly state: ProofEvidenceGap };

/** Every reason for not naming a creator, and the status each one gives. */
const STATUS_BY_REASON = Object.freeze({
  // The launch says nothing to compare with.
  "launch-partial": "unknown",
  "launch-stale": "unknown",
  "launch-unknown": "unknown",
  "launch-unavailable": "unknown",
  /** The launch is not on devnet or localnet, or its genesis hash does not fit its network. */
  "launch-unsupported-network": "unknown",
  /** The launch was observed, but its mint or its creator is not an address. */
  "launch-unusable": "unknown",
  "proof-partial": "unknown",
  "proof-stale": "unknown",
  "proof-unknown": "unknown",
  "proof-unavailable": "unknown",
  /** The caller looked and the creator has published none. */
  "no-proof": "unknown",
  /** `now` is not whole seconds, so no proof can be dated. */
  "invalid-clock": "unknown",
  /** This version has no defined meaning, so nothing in the proof can be compared. */
  "unsupported-version": "unknown",
  /** A version 1 claim that fits the mint and creator. It does not say for which network. */
  "network-unbound": "unknown",
  /** The creator's own proof for this launch, signed later than `now`. One of the clocks is wrong. */
  "future-dated": "unknown",
  /** The creator's own proof for this launch, past its end date. */
  expired: "expired",
  // A replay: the proof names something other than the recorded launch.
  "wrong-network": "rejected",
  "wrong-subject": "rejected",
  "wrong-creator": "rejected",
  /** The proof names a network that is not enabled, so it is not about this launch. */
  "unsupported-network": "rejected",
  // Altered, forged or not a claim at all.
  "bad-signature": "rejected",
  "malformed-signature": "rejected",
  "missing-field": "rejected",
  "oversized-field": "rejected",
  "invalid-window": "rejected",
} as const);

export type CreatorProofReason = keyof typeof STATUS_BY_REASON;

/**
 * Only "authentic" names a creator. `claim` then holds exactly the verified values, and its mint,
 * creator and network are those of the recorded launch. `valid` repeats the status in the form that
 * `gateSignedCreator` returns, so code that takes those verdicts takes this one too.
 */
export type CreatorProofVerdict =
  | { readonly valid: true; readonly status: "authentic"; readonly claim: Readonly<NetworkClaim> }
  | {
    readonly valid: false;
    readonly status: (typeof STATUS_BY_REASON)[CreatorProofReason];
    readonly reason: CreatorProofReason;
  };

/**
 * Decides whether `proof` is the statement of the wallet that launched this token. `now` is in Unix
 * seconds. The launch is judged first, because without it no proof can match or fail to match.
 *
 * - "authentic": a version 2 proof whose network, mint and creator are those of the launch.
 * - "expired": the same, but its period is over.
 * - "rejected": a replay from another launch, or a proof that was altered or forged.
 * - "unknown": there is not enough to decide. Never show this as authentic or as a forgery.
 *
 * Each field of a proof and a launch is read once. Every refusal is a returned reason, also for
 * input that is not of its type or that throws when read. A proof is a published document and not a
 * one-time token, so showing it again for its own launch is no replay. The verdict holds at `now`
 * only. Drop a kept one at `claim.expiresAt`, and also when the launch record changes.
 *
 * "authentic" says who signed. It never says that the creator or token is safe.
 */
export function matchCreatorProof(
  proof: ProofEvidence<CreatorProof | null>,
  launch: ProofEvidence<RecordedLaunch>,
  now: number,
): CreatorProofVerdict {
  const recorded = observe(launch);
  if (typeof recorded === "string") return refuse(`launch-${recorded}`);
  let pins: RecordedLaunch & { now: number };
  try {
    const { network, genesisHash, mint, creator } = recorded.value;
    pins = { network, genesisHash, mint, creator, now };
  } catch {
    return refuse("launch-unusable");
  }
  // The gate judges the pins before the claim. So with no claim at all, any reason but
  // "missing-field" is about the launch or the clock, and never about the proof.
  const probe = gateSignedCreator(null as never, pins);
  const unpinned = probe.valid ? null : probe.reason;
  if (unpinned === "invalid-clock") return refuse("invalid-clock");
  if (unpinned === "unsupported-network") return refuse("launch-unsupported-network");
  if (unpinned !== "missing-field") return refuse("launch-unusable");

  const shown = observe(proof);
  if (typeof shown === "string") return refuse(`proof-${shown}`);
  if (shown.value === null) return refuse("no-proof");
  let read: Record<keyof NetworkClaim, unknown>;
  try {
    const {
      version, network, genesisHash, mint, creator, name, symbol, website, signedAt, expiresAt, signature,
    } = shown.value as NetworkClaim;
    read = { version, network, genesisHash, mint, creator, name, symbol, website, signedAt, expiresAt, signature };
  } catch {
    return refuse("missing-field");
  }
  if (read.version === 1) return refuse(judgeVersion1(read as unknown as CreatorClaim, pins));

  const verdict = gateSignedCreator(read as unknown as NetworkClaim, pins);
  if (verdict.valid) return Object.freeze({ valid: true, status: "authentic", claim: verdict.claim });
  return refuse(asProofReason(verdict.reason));
}

/** A version 1 claim never passes. It is a replay, a forgery or unknown. */
function judgeVersion1(
  claim: CreatorClaim,
  { mint, creator, now }: RecordedLaunch & { now: number },
): CreatorProofReason {
  const verdict = verifyClaim(claim, { expectedCreator: creator, now });
  const reason = verdict.valid ? null : verdict.reason;
  // `verifyClaim` looks at the dates last, so both date reasons mean that the signature is good.
  // The dates settle nothing here: whether this proof was ever about this network is not known.
  // "unsigned-field" comes after the dates, so the claim is good then too. It is the usual answer:
  // `claim` always has the fields of version 2. No field of a version 1 claim is passed on.
  const genuine = reason === null || reason === "expired" || reason === "future-dated" || reason === "unsigned-field";
  if (!genuine) return asProofReason(reason);
  return claim.mint === mint ? "network-unbound" : "wrong-subject";
}

/** The pins have already passed, so a reason about them is not expected. It still never matches. */
function asProofReason(reason: SignedCreatorFailure): CreatorProofReason {
  return reason === "creator-unpinned" || reason === "subject-unpinned" ? "launch-unusable" : reason;
}

/** The value, or the gap in its place. Anything that is not a listed state is "unknown". */
function observe<T>(evidence: ProofEvidence<T>): { value: T } | ProofEvidenceGap {
  try {
    const { state, value } = evidence as { state: string; value?: T };
    if (state === "observed" && value !== undefined) return { value };
    if (state === "partial" || state === "stale" || state === "unavailable") return state;
  } catch {
    // Evidence that cannot be read says nothing.
  }
  return "unknown";
}

function refuse(reason: CreatorProofReason): CreatorProofVerdict {
  return Object.freeze({ valid: false, status: STATUS_BY_REASON[reason], reason });
}
