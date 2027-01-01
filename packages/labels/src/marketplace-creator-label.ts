/**
 * The creator label of one marketplace mint. It gives a full wallet address, or "unknown" and why.
 *
 * The creator is known only while `FileLabelStore.resolveCreator` answers `verified` for exactly this
 * token. That takes a claim the caller verified, and a stored label that agrees. A stored row alone
 * never names a creator here.
 *
 * The view is stricter than the store in two cases:
 *
 * - Another label about the mint names someone else. The store keeps the verified creator and lists the
 *   rival. Here that is conflicting provenance, and no side is chosen. So an imported row can hide a
 *   creator. It can never put another one in its place.
 * - Some stored rows could not be read. One of them may be a withdrawal or a rival.
 *
 * The text never repeats a stored label, because whoever writes a row also chooses its words. "Known"
 * says who created the token. It never says that the creator or the token is safe.
 *
 * Nothing is fetched, kept, signed or sent.
 */

import {
  gateCreatorLabel,
  type CreatorEvidenceReading,
  type CreatorSubject,
  type CreatorTrustReason,
} from "./gate-creator-label-trust.js";
import type { FileLabelStore } from "./store.js";

/** What this view needs of a label store. `FileLabelStore` fits as it is. */
export type CreatorLabelReader = Pick<FileLabelStore, "resolveCreator">;

/** Why the creator is unknown. The reasons of the creator gate come first, then those of this view. */
export type MarketplaceCreatorReason =
  | CreatorTrustReason
  /** There is no label store, or reading it failed. This is not the same as "no label". */
  | "labels-unavailable"
  /** The store refused some rows, so a withdrawal or a rival may be missing. */
  | "labels-partial"
  /** One label agrees with the claim. Another label names someone else. */
  | "labels-conflict"
  /** The store answered about another token. */
  | "other-token"
  /** The store gave an answer that no longer holds, such as a cached one. */
  | "answer-expired";

/** The token fields are those that were asked for, so a row can check what the label belongs to. */
export type MarketplaceCreatorLabel = Readonly<CreatorSubject> & (
  | {
    readonly state: "known";
    /** "creator: " and the full address. A shortened address is easy to imitate. */
    readonly label: string;
    /** The creator's wallet, base58. */
    readonly creator: string;
    /** Unix seconds. At this second the label no longer holds; ask again. */
    readonly validUntil: number;
    readonly reason: null;
  }
  | {
    readonly state: "unknown";
    readonly label: "creator: unknown";
    readonly creator: null;
    readonly validUntil: null;
    readonly reason: MarketplaceCreatorReason;
  }
);

/**
 * The creator label to show for `token` at `now`.
 *
 * `labels` is the label store, or null when there is none. `evidence` holds verdicts on signed claims,
 * never raw claims. `ttlSeconds` is the longest age of a label, with the default of the gate.
 *
 * A failed read gives "unknown" and does not throw, so a page still renders. The store reports the
 * failure through its own telemetry.
 *
 * @throws {TypeError} if `token` is malformed. Also if `now` or `ttlSeconds` is not a number.
 * @throws {RangeError} if `now` is not finite. Also if `ttlSeconds` is negative or not finite.
 */
export function marketplaceCreatorLabel(
  token: CreatorSubject,
  labels: CreatorLabelReader | null,
  evidence: CreatorEvidenceReading,
  now: number,
  ttlSeconds?: number,
): MarketplaceCreatorLabel {
  // One read per field, since the answer is compared with the token below. The gate refuses a non-object.
  const asked = typeof token === "object" && token !== null
    ? Object.freeze({ network: token.network, genesisHash: token.genesisHash, mint: token.mint }) : token;
  // Without labels the gate only checks the arguments. Any error after this is a failed read.
  const { reason: refusal } = gateCreatorLabel([], asked, { state: "unknown" }, now, ttlSeconds);
  if (refusal === "unsupported-network") return unknownCreator(asked, refusal);
  if (labels === null) return unknownCreator(asked, "labels-unavailable");

  let answer: ReturnType<CreatorLabelReader["resolveCreator"]>;
  try {
    answer = labels.resolveCreator(asked, evidence, now, ttlSeconds);
  } catch {
    return unknownCreator(asked, "labels-unavailable");
  }
  const { status, reason, creator, conflictCount, coverage } = answer;
  if (coverage.status !== "no-rejections") return unknownCreator(asked, "labels-partial");
  if (status !== "verified") return unknownCreator(asked, reason);

  const { address, network, genesisHash, mint, validUntil } = creator;
  if (mint !== asked.mint || network !== asked.network || genesisHash !== asked.genesisHash) {
    return unknownCreator(asked, "other-token");
  }
  if (!(now < validUntil)) return unknownCreator(asked, "answer-expired");
  if (conflictCount !== 0) return unknownCreator(asked, "labels-conflict");
  return Object.freeze({
    ...asked, state: "known", label: "creator: " + address, creator: address, validUntil, reason: null,
  });
}

function unknownCreator(token: CreatorSubject, reason: MarketplaceCreatorReason): MarketplaceCreatorLabel {
  return Object.freeze({
    ...token, state: "unknown", label: "creator: unknown", creator: null, validUntil: null, reason,
  });
}
