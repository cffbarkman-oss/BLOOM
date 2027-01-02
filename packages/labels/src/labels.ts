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
  | "future-observation"
  /** The caller's `now` was given but is not a finite number, so recency cannot be judged. */
  | "invalid-clock";

export interface LabelError {
  code: LabelErrorCode;
  message: string;
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Confidence at or above this requires an evidence link. */
export const EVIDENCE_THRESHOLD = 0.9;

/** An object whose fields can be read without throwing (arrays excluded). */
function isObjectLike(value: unknown): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Every LabelKind; a kind added to the union fails to compile until it is listed here. */
const KNOWN_KINDS: Readonly<Record<LabelKind, true>> = {
  exchange: true, creator: true, fund: true, bot: true, team: true, personal: true, contract: true, behavior: true,
};

/**
 * Lists every reason the record is not a usable label. An empty list means it is valid.
 *
 * Malformed data never makes it throw. Untyped callers (JSON rows, scripts) can pass anything.
 * These come back as `invalid-schema`, the row shape the store accepts:
 * a non-object record, a non-string text field, a kind outside `LabelKind`,
 * or evidence that is neither a string nor absent.
 * A `now` that is given but not finite gives `invalid-clock`.
 * Without a usable clock the future check cannot run. Skipping it silently would accept the record.
 */
export function validateLabel(record: LabelRecord, now?: number): LabelError[] {
  if (!isObjectLike(record)) {
    return [{ code: "invalid-schema", message: "a label record must be an object" }];
  }
  const errors: LabelError[] = [];
  if (typeof record.address !== "string") {
    // checked first: the regex would coerce [address] to the address and accept it
    errors.push({ code: "invalid-schema", message: "address must be a string" });
  } else if (!BASE58.test(record.address)) {
    errors.push({ code: "invalid-address", message: "address is not a valid base58 public key" });
  }
  if (typeof record.label !== "string") {
    errors.push({ code: "invalid-schema", message: "label must be a string" });
  } else if (record.label.trim().length === 0) {
    errors.push({ code: "empty-label", message: "a label needs text" });
  }
  if (typeof record.kind !== "string" || !Object.hasOwn(KNOWN_KINDS, record.kind)) {
    errors.push({ code: "invalid-schema", message: "kind must be a known label kind" });
  }
  if (typeof record.source !== "string") {
    errors.push({ code: "invalid-schema", message: "source must be a string" });
  } else if (record.source.trim().length === 0) {
    errors.push({ code: "empty-source", message: "a label without a source is not a label" });
  }
  if (!Number.isFinite(record.confidence) || record.confidence < 0 || record.confidence > 1) {
    errors.push({ code: "confidence-out-of-range", message: "confidence must be within 0..1" });
  }
  if (record.evidence !== undefined && typeof record.evidence !== "string") {
    errors.push({ code: "invalid-schema", message: "evidence must be a string when present" });
  } else if (typeof record.confidence === "number" && record.confidence >= EVIDENCE_THRESHOLD &&
    (record.evidence ?? "").trim().length === 0) {
    errors.push({
      code: "high-confidence-without-evidence",
      message: "confidence at or above " + EVIDENCE_THRESHOLD + " requires an evidence link",
    });
  }
  if (!Number.isFinite(record.observedAt) || record.observedAt < 0 || record.observedAt > 8.64e12) {
    errors.push({ code: "invalid-observation-time", message: "observedAt must be a representable nonnegative unix timestamp" });
  }
  if (now !== undefined) {
    if (!Number.isFinite(now)) {
      errors.push({ code: "invalid-clock", message: "now must be a finite unix timestamp" });
    } else if (typeof record.observedAt === "number" && record.observedAt > now + 60) {
      errors.push({ code: "future-observation", message: "observedAt is in the future" });
    }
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
  /** Every label considered, in resolve order: strongest first. */
  considered: LabelRecord[];
}

/** How long a label counts as current when the caller gives no TTL: 30 days. */
export const DEFAULT_LABEL_TTL_SECONDS = 30 * 86_400;

/** Inclusive: labels exactly this far apart in confidence still conflict. */
const CONFLICT_BAND = 0.2;

/**
 * Absorbs binary64 rounding at the edge of the band, where 0.8 - 0.6 gives 0.20000000000000007.
 * Within 0..1 the rounding error stays below 1e-15, so every gap of 0.2 on paper is inside.
 * A gap wider by more than 1e-12, such as 0.8 against 0.599999, stays outside.
 */
const CONFLICT_BAND_TOLERANCE = 1e-12;

/**
 * True when resolve can rank the value: an object with string text fields,
 * a finite confidence and a finite observedAt.
 * With a NaN comparator result, Array.prototype.sort treats the pair as equal.
 * The order, and so the badge, would then follow input order.
 */
function isRankable(value: unknown): value is LabelRecord {
  if (!isObjectLike(value)) return false;
  const row = value as Record<string, unknown>;
  return typeof row.address === "string" &&
    typeof row.label === "string" &&
    typeof row.kind === "string" &&
    typeof row.source === "string" &&
    typeof row.confidence === "number" && Number.isFinite(row.confidence) &&
    typeof row.observedAt === "number" && Number.isFinite(row.observedAt) &&
    (row.evidence === undefined || typeof row.evidence === "string");
}

/** UTF-16 code-unit order, the same on every host; `localeCompare` follows the runtime's ICU data and locale. */
function codeUnitOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Larger first; returns only -1, 0 or 1 (no subtraction). */
function largerFirst(a: number, b: number): number {
  return a > b ? -1 : a < b ? 1 : 0;
}

/** Absent evidence sorts before any string, then strings in code-unit order. */
function evidenceOrder(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  return codeUnitOrder(a, b);
}

/**
 * Every LabelRecord field takes part; the filter already made address equal.
 * So the order depends on the records' values, never on their input order.
 */
function strongestFirst(a: LabelRecord, b: LabelRecord): number {
  return largerFirst(a.confidence, b.confidence) ||
    largerFirst(a.observedAt, b.observedAt) ||
    codeUnitOrder(a.source, b.source) ||
    codeUnitOrder(a.label, b.label) ||
    codeUnitOrder(a.kind, b.kind) ||
    evidenceOrder(a.evidence, b.evidence);
}

/**
 * Resolves the labels for one address.
 *
 * Ordering is confidence first, then recency, then source name, then label text, kind, evidence.
 * So the same inputs always give the same badge, whatever the input order or host locale.
 * A resolver that reorders between renders is a bug users notice.
 *
 * Arguments are checked before any record is read. `records` must be an array,
 * `address` a string, `now` finite, and `ttlSeconds` finite and not negative.
 * A wrong type throws TypeError; an unusable number throws RangeError.
 * A NaN clock or TTL would make every label look fresh.
 * Records resolve cannot rank (see `isRankable`) are skipped, not considered. That includes a
 * null entry or a NaN confidence. Validate at the boundary (the store does) to report them.
 *
 * `best` is the strongest claim, never a verified identity. That includes a creator label with
 * confidence 1. Only labels of this address are compared, so a rival creator of the same token does
 * not show up here. `gateCreatorLabel` decides who created a token.
 */
export function resolve(
  records: LabelRecord[],
  address: string,
  now: number,
  ttlSeconds = DEFAULT_LABEL_TTL_SECONDS,
): Resolution {
  if (!Array.isArray(records)) throw new TypeError("resolve: records must be an array");
  if (typeof address !== "string") throw new TypeError("resolve: address must be a string");
  if (typeof now !== "number") throw new TypeError("resolve: now must be a number");
  if (!Number.isFinite(now)) throw new RangeError("resolve: now must be finite");
  if (typeof ttlSeconds !== "number") throw new TypeError("resolve: ttlSeconds must be a number");
  if (!Number.isFinite(ttlSeconds) || ttlSeconds < 0) {
    throw new RangeError("resolve: ttlSeconds must be finite and at least 0");
  }

  const considered = records
    .filter((record) => isRankable(record) && record.address === address)
    .sort(strongestFirst);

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
      best.confidence - record.confidence <= CONFLICT_BAND + CONFLICT_BAND_TOLERANCE,
  );

  return {
    best,
    conflicts,
    stale: now - best.observedAt > ttlSeconds,
    considered,
  };
}

/**
 * A label rendered for a UI: text plus the provenance that justifies it.
 *
 * A malformed resolution throws a TypeError instead of rendering.
 * Otherwise a missing `stale` flag or conflict list would read as "fresh" and "uncontested".
 * A best label with a non-finite confidence renders as "confidence unknown", never "NaN%".
 * `resolve` never picks such a label, but a hand-built resolution might hold one.
 */
export function describe(resolution: Resolution): string {
  if (!isObjectLike(resolution) || typeof resolution.stale !== "boolean" || !Array.isArray(resolution.conflicts)) {
    throw new TypeError("describe: resolution needs a boolean stale flag and a conflicts array");
  }
  const best = resolution.best;
  if (best === null) return "unlabelled";
  if (!isObjectLike(best) || typeof best.label !== "string" || typeof best.source !== "string") {
    throw new TypeError("describe: best must be null or a label with text and a source");
  }
  const confidence = Number.isFinite(best.confidence) ? Math.round(best.confidence * 100) + "%" : "confidence unknown";
  const parts = [best.label + " (" + best.source + ", " + confidence + ")"];
  if (resolution.stale) parts.push("stale");
  if (resolution.conflicts.length > 0) parts.push(resolution.conflicts.length + " conflicting");
  return parts.join(" - ");
}
