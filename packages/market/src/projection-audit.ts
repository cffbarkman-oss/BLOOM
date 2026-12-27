/**
 * Read-only coverage audit over one market projection snapshot. It runs the real adapters:
 *
 * - candleRows and candleAssetKey, for the canonical identity of every row;
 * - projectionSeries, for the candles of each asset in one closed window;
 * - referenceCopy, for the admission evidence references;
 * - validateAlertRead and candleAlertValue, for the alert reads those candles answer.
 *
 * The adapters throw on the first malformed entry. This audit reports each one by its
 * position instead. It never repairs, drops or guesses. Only a caller error throws: a list
 * that is not an array, an unknown commitment, or an invalid or still open window.
 *
 * Each finding has one kind:
 * - "contradiction": an entry is malformed, or entries disagree with each other;
 * - "gap": evidence is missing. A bucket without observations is not a no-trade period.
 *
 * The audit does no I/O, reads no clock and never modifies its input. Its figures describe
 * observed synthetic trades. They are not prices to execute at and say nothing about a token.
 */
import type { MarketAlertRatio } from "@bark/alerts";
import type { CanonicalTokenId, EvidenceReference, ProjectId } from "@bark/project";
import type { Commitment, DiscoveryRow } from "@bark/projection";
import { referenceCopy } from "./admission.js";
import { candleAlertValue, validateAlertRead, type MarketAlertRead } from "./alert-observations.js";
import { candleAssetKey, candleRows, projectionSeries } from "./candle-projection.js";
import {
  DISPLAY_ONLY, MARKET_INTERVAL_SECONDS, MarketDataInputError, MarketDataSeries,
  type MarketFinality, type MarketInterval, type ObservedCandle,
} from "./candles.js";

export type MarketProjectionFindingKind = "contradiction" | "gap";

export const MARKET_PROJECTION_FINDING_KINDS = Object.freeze({
  /** candleRows refuses the row, or the row does not carry the synthetic label. */
  "row-refused": "contradiction",
  /** Reading the same identity again gives another key, or none. */
  "asset-key-unstable": "contradiction",
  "identity-unknown": "gap",
  "identity-unavailable": "gap",
  /** Several rows carry this asset, so none of them is charted. Each one is reported. */
  "duplicate-asset": "contradiction",
  /** projectionSeries refuses the trade history. */
  "series-refused": "contradiction",
  /** The candles are not one per bucket in strictly increasing order. */
  "candle-times-invalid": "contradiction",
  "history-unknown": "gap",
  "history-unavailable": "gap",
  /** The history is observed, but some bucket of the window has no observation. */
  "empty-buckets": "gap",
  /** At least one observed bucket has no comparable price. */
  "unpriced-buckets": "gap",
  /** At least one observed bucket has trades in an unestablished order. */
  "ordering-uncertain": "gap",
  "reference-refused": "contradiction",
  /** validateAlertRead refuses the read, or its metric does not exist. */
  "alert-refused": "contradiction",
  /** No charted asset of this commitment answers the read. */
  "alert-not-projected": "gap",
  /** The bucket of the read has no observation. */
  "alert-no-observations": "gap",
  /** The bucket is observed, but has no value in the unit of the read. */
  "alert-value-unavailable": "gap",
} as const satisfies Record<string, MarketProjectionFindingKind>);
export type MarketProjectionFindingCode = keyof typeof MARKET_PROJECTION_FINDING_KINDS;

export interface MarketProjectionFinding {
  readonly source: "row" | "reference" | "alert";
  /** Position in the supplied list of that source. */
  readonly position: number;
  readonly code: MarketProjectionFindingCode;
  /** The refusal message of the adapter; null when no adapter refused anything. */
  readonly detail: string | null;
}

export interface MarketProjectionInput {
  /** One snapshot of discovery rows, all of the same commitment. */
  readonly rows: readonly DiscoveryRow[];
  readonly commitment: Commitment;
  /** Candle window [from, to) in Unix seconds, aligned to the interval. */
  readonly interval: MarketInterval;
  readonly from: number;
  readonly to: number;
  /** Unix seconds. The window and every alert read must be closed by then. */
  readonly now: number;
  /** Admission evidence, such as the evidenceReferences of an admission decision. */
  readonly references: readonly EvidenceReference[];
  readonly alertReads: readonly MarketAlertRead[];
}

/** Candle coverage of one asset over the window. */
export interface MarketProjectionWindow {
  readonly buckets: number;
  readonly observed: number;
  readonly empty: number;
  /** Longest run of consecutive empty buckets. */
  readonly longestEmptyRun: number;
  /** Observed buckets without a comparable price. */
  readonly unpriced: number;
  readonly orderingUncertain: number;
  /** Distinct observed trades inside the window. */
  readonly trades: number;
  /** Raw base units; null when no bucket is observed, never zero. */
  readonly volumeBase: bigint | null;
  /** Start of the first and of the last observed bucket. */
  readonly firstObserved: number | null;
  readonly lastObserved: number | null;
  /** The weakest finality of the observed buckets; "unknown" when there are none. */
  readonly finality: MarketFinality;
}

export interface MarketProjectionAsset {
  /** Position in the supplied rows. */
  readonly position: number;
  readonly projectId: ProjectId;
  /** Canonical chain and address key, as candleAssetKey gives it. */
  readonly key: string;
  readonly asset: CanonicalTokenId;
  /** State of the trade history; null when the asset is not charted. */
  readonly history: "observed" | "unavailable" | "unknown" | null;
  /** History entries as supplied, inside and outside the window; null unless observed. */
  readonly historyTrades: number | null;
  /** Null when the asset is not charted: a duplicate, or a refused history. */
  readonly window: MarketProjectionWindow | null;
}

export interface MarketProjectionAlert {
  /** Position in the supplied alert reads. */
  readonly position: number;
  /** "unknown" is an empty bucket; "unavailable" is an observed one without this value. */
  readonly state: "observed" | "unknown" | "unavailable" | "not-projected" | "refused";
  /** Exact ratio in the unit of the read; null unless observed. */
  readonly value: MarketAlertRatio | null;
}

/** Worst finding first: "flagged" for a contradiction, "incomplete" for a gap. "empty"
 * means that no row was supplied, so nothing was measured. "observed" means that every
 * bucket of every asset is observed, priced and ordered, and every read has a value. It
 * never means that every trade was seen. */
export type MarketProjectionStatus = "empty" | "flagged" | "incomplete" | "observed";

export interface MarketProjectionReport {
  readonly synthetic: true;
  readonly disclosure: typeof DISPLAY_ONLY;
  readonly status: MarketProjectionStatus;
  readonly commitment: Commitment;
  readonly interval: MarketInterval;
  readonly from: number;
  readonly to: number;
  /** Whether candleRows accepts the snapshot as a whole. One refused row blocks them all. */
  readonly indexable: boolean;
  readonly rows: number;
  /** Rows with an observed identity, in input order. */
  readonly assets: readonly MarketProjectionAsset[];
  /** Sums over the charted assets. */
  readonly buckets: Readonly<Pick<MarketProjectionWindow, "observed" | "empty" | "unpriced" | "orderingUncertain">>;
  /** Frozen, detached copies of the accepted references, in input order. */
  readonly references: readonly EvidenceReference[];
  readonly alerts: readonly MarketProjectionAlert[];
  /** Rows, then references, then alert reads, each in input order. */
  readonly findings: readonly MarketProjectionFinding[];
}

type Attempt<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly detail: string };
type RowReading =
  | { readonly code: MarketProjectionFindingCode; readonly detail: string | null }
  | { readonly code: null; readonly key: string; readonly asset: CanonicalTokenId; readonly row: DiscoveryRow };
interface AlertReading {
  readonly state: MarketProjectionAlert["state"];
  readonly value: MarketAlertRatio | null;
  readonly code: MarketProjectionFindingCode | null;
  readonly detail: string | null;
}

// Any valid identity: an empty series applies the window rules without a second copy of them.
const WINDOW_PROBE: CanonicalTokenId = Object.freeze({ chain: "synthetic", address: "window-probe" });

function requireList(value: unknown, label: string): void {
  if (!Array.isArray(value)) throw new TypeError("Market projection " + label + " must be an array");
}

/** Wraps one adapter call. The adapters throw fixed messages that carry no input values. */
function attempt<T>(read: () => T): Attempt<T> {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "Refused without an error" };
  }
}

function readRow(row: DiscoveryRow, commitment: Commitment): RowReading {
  const index = attempt(() => candleRows([row], commitment));
  if (!index.ok) return { code: "row-refused", detail: index.detail };
  if (row.synthetic !== true) return { code: "row-refused", detail: "Candle projection row is not labelled synthetic" };
  const token = row.facts.tokenId;
  const [key] = index.value.keys();
  if (key === undefined || token.status !== "observed")
    return { code: token.status === "unavailable" ? "identity-unavailable" : "identity-unknown", detail: null };
  const asset = { chain: token.value.chain, address: token.value.address };
  const again = attempt(() => candleAssetKey(asset));
  if (!again.ok || again.value !== key)
    return { code: "asset-key-unstable", detail: again.ok ? null : again.detail };
  return { code: null, key, asset, row };
}

/** The candles of a valid window, or null when they are not exactly its buckets in order. */
function orderedCandles(series: MarketDataSeries, interval: MarketInterval, from: number, to: number): readonly ObservedCandle[] | null {
  const step = MARKET_INTERVAL_SECONDS[interval];
  const candles = series.candles(interval, from, to);
  return candles.length === (to - from) / step && candles.every((candle, i) => candle.time === from + i * step)
    ? candles : null;
}

function measure(candles: readonly ObservedCandle[]): MarketProjectionWindow {
  let observed = 0, unpriced = 0, orderingUncertain = 0, trades = 0, run = 0, longestEmptyRun = 0;
  let volumeBase: bigint | null = null, firstObserved: number | null = null, lastObserved: number | null = null;
  let finality: MarketFinality = "unknown";
  for (const candle of candles) {
    if (candle.status !== "observed") {
      run++;
      longestEmptyRun = Math.max(longestEmptyRun, run);
      continue;
    }
    run = 0;
    observed++;
    if (candle.priceStatus !== "observed") unpriced++;
    if (candle.orderingUncertain) orderingUncertain++;
    trades += candle.trades;
    volumeBase = (volumeBase ?? 0n) + candle.volumeBase!;
    firstObserved ??= candle.time;
    lastObserved = candle.time;
    finality = finality === "provisional" || candle.finality !== "finalized" ? "provisional" : "finalized";
  }
  return { buckets: candles.length, observed, empty: candles.length - observed, longestEmptyRun, unpriced,
    orderingUncertain, trades, volumeBase, firstObserved, lastObserved, finality };
}

function readAlert(read: MarketAlertRead, now: number, commitment: Commitment,
  charted: ReadonlyMap<string, MarketDataSeries>): AlertReading {
  const checked = attempt(() => validateAlertRead(read, now));
  if (!checked.ok) return { state: "refused", value: null, code: "alert-refused", detail: checked.detail };
  const { metric, closedAt, intervalSeconds } = read;
  if (metric !== "price" && metric !== "volume") {
    // Candles hold no holder count or liquidity. Those reads rest on captured evidence.
    if (metric === "holders" || metric === "liquidity")
      return { state: "not-projected", value: null, code: "alert-not-projected", detail: null };
    return { state: "refused", value: null, code: "alert-refused", detail: "Unknown alert metric" };
  }
  // The other commitment is another track. Its reads are never answered from this one.
  const series = read.sourceId === "market-candles-" + commitment ? charted.get(candleAssetKey(read.asset)) : undefined;
  if (series === undefined) return { state: "not-projected", value: null, code: "alert-not-projected", detail: null };
  const candle = orderedCandles(series, checked.value, closedAt - intervalSeconds, closedAt)?.[0];
  if (candle === undefined) return { state: "refused", value: null, code: "candle-times-invalid", detail: null };
  if (candle.status !== "observed") return { state: "unknown", value: null, code: "alert-no-observations", detail: null };
  const value = candleAlertValue(read, candle);
  return value === null ? { state: "unavailable", value, code: "alert-value-unavailable", detail: null }
    : { state: "observed", value, code: null, detail: null };
}

/** Summarise how far one projection snapshot covers a closed candle window. */
export function summarizeMarketProjection(input: MarketProjectionInput): MarketProjectionReport {
  if (typeof input !== "object" || input === null) throw new TypeError("Market projection input must be an object");
  const { rows, commitment, interval, from, to, now, references, alertReads } = input;
  requireList(rows, "rows");
  requireList(references, "references");
  requireList(alertReads, "alert reads");
  candleRows([], commitment);
  new MarketDataSeries(WINDOW_PROBE).candles(interval, from, to);
  if (!Number.isSafeInteger(now) || to > now) throw new MarketDataInputError("market projection window is not closed");

  const findings: MarketProjectionFinding[] = [];
  const add = (source: MarketProjectionFinding["source"], position: number, code: MarketProjectionFindingCode,
    detail: string | null = null) => { findings.push({ source, position, code, detail }); };

  // Array.from reads a hole as undefined, so it is refused in place instead of skipped.
  const readings = Array.from(rows, row => readRow(row, commitment));
  const uses = new Map<string, number>();
  for (const reading of readings) if (reading.code === null) uses.set(reading.key, (uses.get(reading.key) ?? 0) + 1);

  const assets: MarketProjectionAsset[] = [];
  const charted = new Map<string, MarketDataSeries>();
  const buckets = { observed: 0, empty: 0, unpriced: 0, orderingUncertain: 0 };
  readings.forEach((reading, position) => {
    if (reading.code !== null) return add("row", position, reading.code, reading.detail);
    const { key, asset, row } = reading;
    const base = { position, projectId: row.id, key, asset };
    const withhold = (code: MarketProjectionFindingCode, detail: string | null = null) => {
      add("row", position, code, detail);
      assets.push({ ...base, history: null, historyTrades: null, window: null });
    };
    if (uses.get(key) !== 1) return withhold("duplicate-asset");
    const series = attempt(() => projectionSeries(asset, row));
    if (!series.ok) return withhold("series-refused", series.detail);
    const candles = orderedCandles(series.value, interval, from, to);
    if (candles === null) return withhold("candle-times-invalid");
    charted.set(key, series.value);
    const window = measure(candles);
    const history = row.facts.tradeHistory;
    // An absent history explains its empty buckets, so the cause is reported once.
    if (history.status === "unknown") add("row", position, "history-unknown");
    else if (history.status === "unavailable") add("row", position, "history-unavailable");
    else if (window.empty > 0) add("row", position, "empty-buckets");
    if (window.unpriced > 0) add("row", position, "unpriced-buckets");
    if (window.orderingUncertain > 0) add("row", position, "ordering-uncertain");
    buckets.observed += window.observed;
    buckets.empty += window.empty;
    buckets.unpriced += window.unpriced;
    buckets.orderingUncertain += window.orderingUncertain;
    assets.push({ ...base, history: history.status,
      historyTrades: history.status === "observed" ? history.value.length : null, window });
  });

  const copies: EvidenceReference[] = [];
  Array.from(references).forEach((reference, position) => {
    const copy = attempt(() => referenceCopy(reference ?? {}));
    if (copy.ok) copies.push(Object.freeze(copy.value));
    else add("reference", position, "reference-refused", copy.detail);
  });

  const alerts = Array.from(alertReads, (read, position): MarketProjectionAlert => {
    const { state, value, code, detail } = readAlert(read, now, commitment, charted);
    if (code !== null) add("alert", position, code, detail);
    return { position, state, value };
  });

  const status: MarketProjectionStatus =
    findings.some(({ code }) => MARKET_PROJECTION_FINDING_KINDS[code] === "contradiction") ? "flagged" :
    findings.length > 0 ? "incomplete" : rows.length === 0 ? "empty" : "observed";
  return { synthetic: true, disclosure: DISPLAY_ONLY, status, commitment, interval, from, to,
    indexable: attempt(() => candleRows(rows, commitment)).ok, rows: rows.length, assets, buckets,
    references: copies, alerts, findings };
}
