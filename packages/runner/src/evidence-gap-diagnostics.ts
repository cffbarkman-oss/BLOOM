/**
 * Evidence-gap diagnostics for one runner batch, before anything is written.
 *
 * `prepareRun` refuses a batch in a fixed order: it checks the decode attempt limit first
 * (`decodeAttemptLimit` throws a RangeError), then reads the fetcher's gap evidence
 * (`fetchEvidence`, where every row it cannot trust becomes `unknownFetchGap(source)`), then
 * indexes. A market snapshot (`marketFromStore`) is read from the stored events afterwards.
 * Each step drops evidence on purpose, and this helper says where and how much, without
 * running the decoder, logging, emitting metrics or touching a store.
 *
 * It is pure: the result depends only on the arguments, and the arguments are not mutated.
 * The market part takes the snapshot `marketFromStore` returned, not the store, so no file is
 * read. The attempt-limit ceiling comes from `decodeAttemptLimit` itself, never a copied constant.
 *
 * Product honesty: unknown, unavailable and checked stay distinct here. `gapFree` only means
 * that none of this helper's gap codes apply. It is never a safety verdict, and the stored
 * history status stays "unknown" whatever this returns.
 */

import type { EventSource } from "@bark/stream";
import type { MarketSnapshot } from "./market.js";
import { decodeAttemptLimit, fetchEvidence, unknownFetchGap, type RunOptions } from "./runner.js";
import type { HistoryGap } from "./store.js";

/**
 * How one fetch gap row ended up after `fetchEvidence`:
 * - `rejected`: the row was malformed (or the list was not a list) and is kept only as `unknownFetchGap(source)`;
 * - `unidentified`: a well-formed `fetch-unavailable` row naming no signature, slot or attempt count,
 *   so it is as unknown as a rejected row;
 * - `missing`: a hole in a sparse list. The fetcher claimed a row that is not there; the runner passes
 *   the hole through and its gap journal writes nothing for it, so only this summary reports it;
 * - `unavailable` / `expired`: any other well-formed row; `identified` counts the ones naming a signature or a slot.
 */
export type FetchGapClass = "rejected" | "unidentified" | "missing" | "unavailable" | "expired";

/** Stable gap codes, always listed in this order. */
export const RUNNER_EVIDENCE_GAP_CODES = [
  "attempt-limit-refused",
  "batch-not-a-list",
  "batch-transaction-missing",
  "fetch-evidence-unreadable",
  "fetch-gap-rejected",
  "fetch-gap-unidentified",
  "fetch-gap-missing",
  "fetch-gap-unavailable",
  "fetch-gap-expired",
  "market-not-supplied",
  "market-snapshot-malformed",
  "market-mint-missing",
  "market-price-absent",
  "market-price-unattributed",
] as const;

export type RunnerEvidenceGapCode = (typeof RUNNER_EVIDENCE_GAP_CODES)[number];

export type AttemptLimitDiagnostic =
  | {
    status: "accepted";
    /** Total decoder attempts per transaction before quarantine, as `prepareRun` would use it. */
    limit: number;
    /** True when the caller named no limit (absent or null) and the runner default applies. */
    defaulted: boolean;
    /** True when one more attempt would be refused: the runner's ceiling is reached. */
    atCeiling: boolean;
  }
  | { status: "refused" };

export interface FetchGapDiagnostic {
  /** Shape of the batch's `historyGaps` evidence; `unreadable` means that reading it threw. */
  container: "absent" | "list" | "not-a-list" | "unreadable";
  /** Gap rows `prepareRun` would pass to `recordHistoryGaps`, holes included. */
  total: number;
  /** Rows recorded as exactly `unknownFetchGap(source)`: rejected plus unidentified. */
  unknown: number;
  /** Rows naming a signature or a slot, which a later fetch can target. */
  identified: number;
  counts: Record<FetchGapClass, number>;
  /** One class per row, in batch order. Never sparse: a hole is `missing`. */
  classes: FetchGapClass[];
  /** The rows exactly as `prepareRun` would pass them to `recordHistoryGaps`. */
  gaps: HistoryGap[];
}

export type MarketLabel = "quoteMint" | "venue" | "pool";

export type MarketProblem =
  | "not-an-object"
  | "mint-not-a-string"
  | "now-not-finite"
  | "migration-support-invalid"
  | "price-invalid"
  | "price-time-invalid"
  | "price-from-future"
  | "price-slot-invalid"
  | "label-invalid"
  | "label-without-price"
  | "last-event-invalid";

export type MarketReadiness =
  | { status: "not-supplied" }
  /** A snapshot `marketFromStore` cannot produce; none of it is used. */
  | { status: "malformed"; problems: MarketProblem[] }
  | {
    status: "checked";
    mint: string;
    /**
     * `observed`: a stored trade's price naming its quote mint, venue and pool;
     * `unattributed`: a price missing one of those, which the keeper never matches to an order;
     * `absent`: the snapshot names no price (never borrowed from elsewhere). Either no trade is
     * stored or the latest one has no usable price; the snapshot does not say which.
     */
    price: "observed" | "unattributed" | "absent";
    /** Labels the price lacks, in quoteMint, venue, pool order. Empty when there is no price. */
    missingLabels: MarketLabel[];
    /** `now - priceObservedAt`, in the snapshot's own time unit; null without a price. */
    priceAge: number | null;
    lastEvent: { kind: "migration" | "graduation"; at: number } | null;
  };

export interface RunnerEvidenceGapInput {
  /** The fetched batch as it reaches `prepareRun`. Typed loosely: fetchers are untrusted. */
  batch: unknown;
  source: EventSource;
  options?: RunOptions;
  /** The snapshot `marketFromStore` returned for the mint, if any. */
  market?: MarketSnapshot;
}

export interface RunnerEvidenceGapSummary {
  source: EventSource;
  /**
   * `refused` when `prepareRun` on these arguments would throw, so that nothing is written, or when
   * the batch is not a list. That second case fails closed on purpose: `prepareRun` would iterate
   * a string batch one character at a time instead of throwing. A decoder is never run here, so
   * `ready` says nothing about what it would return.
   */
  preparation: "ready" | "refused";
  /** Transactions in the batch, or null when the batch is not a list. */
  transactions: number | null;
  /** Batch entries that are null, undefined or a hole; `prepareRun` throws on the first one. */
  missingTransactions: number;
  attemptLimit: AttemptLimitDiagnostic;
  fetchGaps: FetchGapDiagnostic;
  market: MarketReadiness;
  /** Every gap code that applies, unique, in `RUNNER_EVIDENCE_GAP_CODES` order. */
  gaps: RunnerEvidenceGapCode[];
  /** No gap code applies. Never a safety verdict (see the module comment). */
  gapFree: boolean;
}

/** Summarises the evidence gaps of one runner batch and, optionally, its market snapshot. */
export function summarizeRunnerEvidenceGaps(input: RunnerEvidenceGapInput): RunnerEvidenceGapSummary {
  const { batch, source } = input;
  const attemptLimit = attemptLimitOf(input.options);
  const transactions = Array.isArray(batch) ? batch.length : null;
  const missingTransactions = Array.isArray(batch) ? countMissing(batch) : 0;
  const fetchGaps = fetchGapsOf(batch, source);
  const market = marketReadinessOf(input.market);

  const checked = market.status === "checked" ? market : null;
  const applies: Record<RunnerEvidenceGapCode, boolean> = {
    "attempt-limit-refused": attemptLimit.status === "refused",
    "batch-not-a-list": transactions === null,
    "batch-transaction-missing": missingTransactions > 0,
    "fetch-evidence-unreadable": fetchGaps.container === "unreadable",
    "fetch-gap-rejected": fetchGaps.counts.rejected > 0,
    "fetch-gap-unidentified": fetchGaps.counts.unidentified > 0,
    "fetch-gap-missing": fetchGaps.counts.missing > 0,
    "fetch-gap-unavailable": fetchGaps.counts.unavailable > 0,
    "fetch-gap-expired": fetchGaps.counts.expired > 0,
    "market-not-supplied": market.status === "not-supplied",
    "market-snapshot-malformed": market.status === "malformed",
    "market-mint-missing": checked !== null && checked.mint === "",
    "market-price-absent": checked !== null && checked.price === "absent",
    "market-price-unattributed": checked !== null && checked.price === "unattributed",
  };
  const gaps = RUNNER_EVIDENCE_GAP_CODES.filter((code) => applies[code]);

  const refused = attemptLimit.status === "refused" || transactions === null || missingTransactions > 0 ||
    fetchGaps.container === "unreadable";
  return {
    source,
    preparation: refused ? "refused" : "ready",
    transactions,
    missingTransactions,
    attemptLimit,
    fetchGaps,
    market,
    gaps,
    gapFree: gaps.length === 0,
  };
}

/** Runs the runner's own limit check. Any throw, a RangeError or a bag that is not an object, counts as a refusal. */
function attemptLimitOf(options: RunOptions | undefined): AttemptLimitDiagnostic {
  try {
    // Like `prepareRun`, only an absent bag takes the default; a null bag throws there and here.
    const bag = options === undefined ? {} : options;
    const limit = decodeAttemptLimit(bag);
    // The runner reads the limit with `?? 2`, so a null limit takes the default as well.
    const defaulted = bag.maxDecodeAttempts === undefined || bag.maxDecodeAttempts === null;
    return { status: "accepted", limit, defaulted, atCeiling: refusesLimit(limit + 1) };
  } catch {
    return { status: "refused" };
  }
}

function refusesLimit(limit: number): boolean {
  try {
    decodeAttemptLimit({ maxDecodeAttempts: limit });
    return false;
  } catch {
    return true;
  }
}

/** Entries with nothing in them. `for..of` visits the holes of a sparse list as undefined, like the indexer. */
function countMissing(entries: readonly unknown[]): number {
  let missing = 0;
  for (const entry of entries) if (entry === null || entry === undefined) missing += 1;
  return missing;
}

function fetchGapsOf(batch: unknown, source: EventSource): FetchGapDiagnostic {
  try {
    // Read the evidence once, so a getter cannot show this helper one list and the runner another.
    const evidence = typeof batch === "object" && batch !== null
      ? (batch as { historyGaps?: unknown }).historyGaps
      : undefined;
    const container = evidence === undefined ? "absent" : Array.isArray(evidence) ? "list" : "not-a-list";
    const gaps = fetchEvidence(evidence === undefined ? null : { historyGaps: evidence }, source);
    const blank = unknownFetchGap(source);
    // `fetchEvidence` keeps the holes of a sparse list, and `map` would skip them uncounted.
    const classes = Array.from(gaps, (gap: HistoryGap | undefined, position): FetchGapClass => {
      if (gap === undefined) return "missing";
      if (!sameGap(gap, blank)) return gap.reason === "fetch-expired" ? "expired" : "unavailable";
      return container === "list" && blankRow((evidence as unknown[])[position]) ? "unidentified" : "rejected";
    });
    const counts: Record<FetchGapClass, number> = { rejected: 0, unidentified: 0, missing: 0, unavailable: 0, expired: 0 };
    for (const kind of classes) counts[kind] += 1;
    return {
      container,
      total: gaps.length,
      unknown: counts.rejected + counts.unidentified,
      identified: gaps.filter((gap) => gap.signature !== undefined || gap.slot !== null).length,
      counts,
      classes,
      gaps,
    };
  } catch {
    // `prepareRun` throws on the same read, so it records nothing from this batch.
    return {
      container: "unreadable", total: 0, unknown: 0, identified: 0,
      counts: { rejected: 0, unidentified: 0, missing: 0, unavailable: 0, expired: 0 }, classes: [], gaps: [],
    };
  }
}

/** Same fields and values as `unknownFetchGap(source)`, nothing more. */
function sameGap(gap: HistoryGap, blank: HistoryGap): boolean {
  const keys = Object.keys(gap);
  return keys.length === Object.keys(blank).length &&
    gap.source === blank.source && gap.slot === blank.slot && gap.reason === blank.reason;
}

/** A row `fetchEvidence` accepts unchanged as an identity-free `fetch-unavailable` gap. */
function blankRow(row: unknown): boolean {
  if (typeof row !== "object" || row === null) return false;
  const gap = row as Partial<Record<"signature" | "slot" | "reason" | "attempts", unknown>>;
  return gap.reason === "fetch-unavailable" && gap.slot === null && gap.signature === undefined && gap.attempts === undefined;
}

const LABELS: readonly MarketLabel[] = ["quoteMint", "venue", "pool"];

/** Fails closed: anything `marketFromStore` cannot have produced is malformed, not partly used. */
function marketReadinessOf(snapshot: MarketSnapshot | undefined): MarketReadiness {
  if (snapshot === undefined) return { status: "not-supplied" };
  if (typeof snapshot !== "object" || snapshot === null) return { status: "malformed", problems: ["not-an-object"] };
  const problems: MarketProblem[] = [];
  const note = (problem: MarketProblem): void => {
    if (!problems.includes(problem)) problems.push(problem);
  };
  const raw = snapshot as unknown as Record<string, unknown>;
  if (typeof raw.mint !== "string") note("mint-not-a-string");
  const now = raw.now;
  const nowOk = typeof now === "number" && Number.isFinite(now);
  if (!nowOk) note("now-not-finite");
  if (raw.migrationSupport !== "unsupported") note("migration-support-invalid");

  const hasPrice = raw.price !== undefined;
  if (hasPrice) {
    if (typeof raw.price !== "number" || !Number.isFinite(raw.price) || raw.price <= 0) note("price-invalid");
    const at = raw.priceObservedAt;
    if (typeof at !== "number" || !Number.isFinite(at)) note("price-time-invalid");
    else if (nowOk && at > (now as number)) note("price-from-future");
    const slot = raw.priceSlot;
    if (typeof slot !== "number" || !Number.isSafeInteger(slot) || slot < 0) note("price-slot-invalid");
  } else if (raw.priceObservedAt !== undefined || raw.priceSlot !== undefined) {
    note("label-without-price");
  }
  for (const label of LABELS) {
    const value = raw[label];
    if (value === undefined) continue;
    if (typeof value !== "string" || value === "" || value === "unknown") note("label-invalid");
    else if (!hasPrice) note("label-without-price");
  }
  const last = raw.lastEvent;
  if (last !== undefined) {
    const event = last as { kind?: unknown; at?: unknown } | null;
    if (typeof event !== "object" || event === null || (event.kind !== "migration" && event.kind !== "graduation") ||
      typeof event.at !== "number" || !Number.isFinite(event.at) || (nowOk && event.at > (now as number))) {
      note("last-event-invalid");
    }
  }
  if (problems.length > 0) return { status: "malformed", problems };

  const missingLabels = hasPrice ? LABELS.filter((label) => raw[label] === undefined) : [];
  const lastEvent = snapshot.lastEvent === undefined ? null : { kind: snapshot.lastEvent.kind, at: snapshot.lastEvent.at };
  return {
    status: "checked",
    mint: snapshot.mint,
    price: !hasPrice ? "absent" : missingLabels.length === 0 ? "observed" : "unattributed",
    missingLabels,
    priceAge: hasPrice ? snapshot.now - (snapshot.priceObservedAt as number) : null,
    lastEvent,
  };
}
