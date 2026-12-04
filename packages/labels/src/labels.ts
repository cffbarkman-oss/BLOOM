/**
 * Wallet labels with provenance.
 *
 * Every terminal sells "smart money" and none of them says where the label came from. That is the
 * weakness worth attacking: an unexplained badge is indistinguishable from a rumour, and the
 * literature on coordinated groups (F46) shows how confidently wrong such signals can be.
 *
 * The rule here is structural, not editorial: **a label without a source is not a label.** Every
 * record carries who said it, how sure they were, when they observed it, and - above a confidence
 * threshold - the evidence that supports it.
 */

export type LabelKind =
  | "exchange"
  | "creator"
  | "fund"
  | "bot"
  | "team"
  | "personal"
  | "contract"
  /** A behavioural claim (early buyer, heavy seller), as opposed to an identity claim. */
  | "behavior";

export interface LabelRecord {
  address: string;
  label: string;
  kind: LabelKind;
  /** Who asserts this: a detector name, a provider, a manual reviewer, a community source. */
  source: string;
  /** 0..1. Anything at or above 0.9 must carry evidence. */
  confidence: number;
  /** Unix seconds when the claim was observed, not when it was stored. */
  observedAt: number;
  /** A link or transaction signature supporting the claim. */
  evidence?: string;
}

export type LabelErrorCode =
  | "invalid-schema"
  | "invalid-observation-time"
  | "conflicting-claim"
  | "invalid-address"
  | "empty-label"
  | "empty-source"
  | "confidence-out-of-range"
  | "high-confidence-without-evidence"
  | "future-observation";

export interface LabelError {
  code: LabelErrorCode;
  message: string;
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Confidence at or above this requires an evidence link. */
export const EVIDENCE_THRESHOLD = 0.9;

export function validateLabel(record: LabelRecord, now?: number): LabelError[] {
  const errors: LabelError[] = [];
  if (!BASE58.test(record.address)) {
    errors.push({ code: "invalid-address", message: "address is not a valid base58 public key" });
  }
  if (record.label.trim().length === 0) {
    errors.push({ code: "empty-label", message: "a label needs text" });
  }
  if (record.source.trim().length === 0) {
    errors.push({ code: "empty-source", message: "a label without a source is not a label" });
  }
  if (!Number.isFinite(record.confidence) || record.confidence < 0 || record.confidence > 1) {
    errors.push({ code: "confidence-out-of-range", message: "confidence must be within 0..1" });
  }
  if (record.confidence >= EVIDENCE_THRESHOLD && (record.evidence ?? "").trim().length === 0) {
    errors.push({
      code: "high-confidence-without-evidence",
      message: "confidence at or above " + EVIDENCE_THRESHOLD + " requires an evidence link",
    });
  }
  if (!Number.isFinite(record.observedAt) || record.observedAt < 0 || record.observedAt > 8.64e12) {
    errors.push({ code: "invalid-observation-time", message: "observedAt must be a representable nonnegative unix timestamp" });
  }
  if (now !== undefined && record.observedAt > now + 60) {
    errors.push({ code: "future-observation", message: "observedAt is in the future" });
  }
  return errors;
}

export interface LabelCoverage {
  /** No rejected rows is not evidence that the source is historically complete. */
  status: "no-rejections" | "partial";
  acceptedRows: number;
  rejectedRows: number;
  duplicateRows: number;
}

export interface Resolution {
  /** Imported-store coverage is global, since even a malformed row may name this address. */
  coverage?: LabelCoverage;
  /** The strongest current label, or null when none applies. */
  best: LabelRecord | null;
  /** Labels that disagree with the best within a confidence band. */
  conflicts: LabelRecord[];
  /** True when the strongest label is older than the TTL. */
  stale: boolean;
  /** Every label considered, newest first. */
  considered: LabelRecord[];
}

const CONFLICT_BAND = 0.2;

/**
 * Resolves the labels for one address.
 *
 * Ordering is confidence first, then recency, then source name - so the same inputs always produce
 * the same badge. A resolver that reorders between renders is a bug users notice.
 */
export function resolve(
  records: LabelRecord[],
  address: string,
  now: number,
  ttlSeconds = 30 * 86_400,
): Resolution {
  const considered = records
    .filter((record) => record.address === address)
    .sort((a, b) => {
      if (b.confidence !== a.confidence) return b.confidence - a.confidence;
      if (b.observedAt !== a.observedAt) return b.observedAt - a.observedAt;
      return a.source.localeCompare(b.source);
    });

  if (considered.length === 0) {
    return { best: null, conflicts: [], stale: false, considered };
  }

  const best = considered[0]!;
  // only same-kind claims can conflict: "creator of X" and "early buyer of X" are different facts
  // about one wallet, and reporting them as a disagreement would invent a controversy
  const conflicts = considered.filter(
    (record) =>
      record !== best &&
      record.kind === best.kind &&
      record.label !== best.label &&
      best.confidence - record.confidence <= CONFLICT_BAND,
  );

  return {
    best,
    conflicts,
    stale: now - best.observedAt > ttlSeconds,
    considered,
  };
}

/** A label rendered for a UI: text plus the provenance that justifies it. */
export function describe(resolution: Resolution): string {
  if (resolution.best === null) return "unlabelled";
  const base = resolution.best.label + " (" + resolution.best.source + ", " + Math.round(resolution.best.confidence * 100) + "%)";
  const parts = [base];
  if (resolution.stale) parts.push("stale");
  if (resolution.conflicts.length > 0) parts.push(resolution.conflicts.length + " conflicting");
  return parts.join(" - ");
}
