/**
 * Synthetic views (CH02-SYNTHETIC).
 *
 * A derived view such as Heikin Ashi redraws trade candles with averaged prices. Its bars look like
 * candles but their open, high, low and close were never traded. This module keeps that visible
 * in the data contract itself, so no surface can show a derived bar as a traded one:
 *
 *   - a synthetic series is its own type (`SyntheticSeries`), never a `Candle[]`;
 *   - the series and every bar carry `synthetic: true`;
 *   - the series names its method and every parameter, and a badge line is derived from them;
 *   - `checkTriggerSource` refuses a synthetic series, and anything it cannot identify as
 *     observed trade candles, as an order-trigger price source. Unknown is never accepted.
 *
 * No order path is added here. Order code that reads chart data is expected to call
 * `checkTriggerSource` and act only on `status: "accepted"`.
 *
 * Volumes and trade counts are copied from the source candles unchanged: Heikin Ashi transforms
 * prices only, so the volume of a synthetic bar is still the traded volume of its bucket.
 */

import { INTERVAL_SECONDS, assertCandles, isInterval, type Candle, type Interval } from "./candles.js";

export type SyntheticMethod = "heikin-ashi";

/** Every parameter that shapes a Heikin Ashi series, so the method is reproducible from the contract. */
export interface HeikinAshiParameters {
  /** Bucket size of the source candles; used to detect gaps. */
  interval: Interval;
  /** First bar of a segment: open = midpoint of the source open and close. */
  seed: "source-open-close-midpoint";
  /** After a missing bucket the next bar starts a new segment instead of averaging across the gap. */
  gapPolicy: "reseed-after-gap";
  /** close = mean of the source open, high, low and close. */
  closeFormula: "ohlc-mean";
  /** open = midpoint of the previous synthetic open and close. */
  openFormula: "previous-synthetic-open-close-midpoint";
}

export interface SyntheticBar {
  /** Always true: the prices of this bar were computed, not traded. */
  synthetic: true;
  /** Same bucket start as the source candle, unix seconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Copied from the source candle: traded volume of the bucket. */
  volumeBase: bigint;
  volumeQuote: bigint;
  trades: number;
  /** True when this bar starts a segment (first bar, or first bar after a gap). */
  seeded: boolean;
}

export interface SyntheticSeries {
  kind: "synthetic";
  synthetic: true;
  method: SyntheticMethod;
  parameters: HeikinAshiParameters;
  /** Order triggers must refuse this series. */
  orderTrigger: "refused";
  /** Number of source trade candles the series was derived from. */
  sourceCandles: number;
  /** Number of segments after gap reseeding. */
  segments: number;
  /** Same denomination as the source candles. */
  quoteMint?: string;
  quoteDecimals?: number | null;
  /** Visible label for every surface that draws this series. */
  badge: string;
  bars: SyntheticBar[];
}

export type SyntheticUnavailableReason = "no-source-candles" | "invalid-source-candles";

export type SyntheticViewResult =
  | { status: "available"; series: SyntheticSeries }
  | { status: "unavailable"; reason: SyntheticUnavailableReason; detail: string };

/** Observed trade candles, explicitly marked as such. Only this shape is accepted as a trigger source. */
export interface ObservedSeries {
  kind: "observed";
  synthetic: false;
  candles: Candle[];
}

export type TriggerSourceRefusal = "synthetic-series" | "unknown-source";

export type TriggerSourceCheck =
  | { status: "accepted"; candles: Candle[] }
  | { status: "refused"; reason: TriggerSourceRefusal; detail: string };

const METHOD_NAMES: Record<SyntheticMethod, string> = { "heikin-ashi": "Heikin Ashi" };

/** The visible label for a synthetic series. Derived from the method and parameters, never free text. */
export function syntheticBadge(method: SyntheticMethod, parameters: HeikinAshiParameters): string {
  if (!Object.hasOwn(METHOD_NAMES, method)) throw new Error("unsupported synthetic method");
  return "Synthetic: " + METHOD_NAMES[method] + " (" + parameters.interval + ", seed " + parameters.seed +
    ", " + parameters.gapPolicy + "). Not traded prices. Not an order trigger.";
}

/** Midpoint without overflowing near the largest finite number. */
function midpoint(a: number, b: number): number {
  return a + (b - a) / 2;
}

/**
 * Heikin Ashi from trade candles.
 *
 * Returns an explicit unavailable state for an empty series, for input that carries a synthetic
 * flag (a derived view is never a source), or for source candles that fail the chart contract
 * (`assertCandles`) or are not aligned to `interval`. An unsupported interval is a
 * caller error and throws, as in `buildCandles`.
 */
export function deriveHeikinAshi(candles: readonly Candle[], interval: Interval): SyntheticViewResult {
  if (!isInterval(interval)) throw new Error("unsupported candle interval");
  if (!Array.isArray(candles) || candles.length === 0) {
    return { status: "unavailable", reason: "no-source-candles", detail: "no trade candles to derive from" };
  }
  const size = INTERVAL_SECONDS[interval];
  try {
    // Synthetic bars have the candle shape, so the type system cannot stop them; a second pass
    // would be reported as one pass over trade candles, so it is refused.
    if (candles.some(carriesSyntheticFlag)) throw new Error("synthetic bars are not trade candles");
    assertCandles([...candles]);
    for (const candle of candles) {
      if (candle.time % size !== 0) throw new Error("candle time is not aligned to " + interval + " at " + candle.time);
      if (!Number.isSafeInteger(candle.trades) || candle.trades < 0) {
        throw new Error("candle trade count must be a nonnegative integer at " + candle.time);
      }
    }
  } catch (error) {
    return {
      status: "unavailable",
      reason: "invalid-source-candles",
      detail: error instanceof Error ? error.message : "invalid source candles",
    };
  }

  const parameters: HeikinAshiParameters = {
    interval,
    seed: "source-open-close-midpoint",
    gapPolicy: "reseed-after-gap",
    closeFormula: "ohlc-mean",
    openFormula: "previous-synthetic-open-close-midpoint",
  };
  const bars: SyntheticBar[] = [];
  let segments = 0;
  let previous: SyntheticBar | undefined;
  for (const candle of candles) {
    const seeded = previous === undefined || candle.time - previous.time !== size;
    if (seeded) segments += 1;
    const open = previous === undefined || seeded
      ? midpoint(candle.open, candle.close)
      : midpoint(previous.open, previous.close);
    const close = midpoint(midpoint(candle.open, candle.close), midpoint(candle.high, candle.low));
    const bar: SyntheticBar = {
      synthetic: true,
      time: candle.time,
      open,
      high: Math.max(candle.high, open, close),
      low: Math.min(candle.low, open, close),
      close,
      volumeBase: candle.volumeBase,
      volumeQuote: candle.volumeQuote,
      trades: candle.trades,
      seeded,
    };
    bars.push(bar);
    previous = bar;
  }

  const first = candles[0];
  return {
    status: "available",
    series: {
      kind: "synthetic",
      synthetic: true,
      method: "heikin-ashi",
      parameters,
      orderTrigger: "refused",
      sourceCandles: candles.length,
      segments,
      ...(first?.quoteMint === undefined ? {} : { quoteMint: first.quoteMint }),
      ...(first?.quoteDecimals === undefined ? {} : { quoteDecimals: first.quoteDecimals }),
      badge: syntheticBadge("heikin-ashi", parameters),
      bars,
    },
  };
}

/** Marks validated trade candles as observed. Throws on candles that fail the chart contract. */
export function observedSeries(candles: readonly Candle[]): ObservedSeries {
  assertCandles([...candles]);
  if (candles.some(carriesSyntheticFlag)) throw new Error("synthetic bars cannot be marked as observed");
  return { kind: "observed", synthetic: false, candles: [...candles] };
}

function carriesSyntheticFlag(value: unknown): boolean {
  return typeof value === "object" && value !== null && Object.hasOwn(value, "synthetic") &&
    (value as { synthetic: unknown }).synthetic !== false;
}

/**
 * Decides whether a chart series may serve as an order-trigger price source.
 *
 * Accepts only an `ObservedSeries` whose candles pass the chart contract and carry no synthetic
 * flag. A synthetic series (or a synthetic bar inside an observed wrapper) is refused as
 * `synthetic-series`; anything else, including a bare candle array with no source marking, is
 * refused as `unknown-source`, because a missing marking is not evidence of traded prices.
 */
export function checkTriggerSource(value: unknown): TriggerSourceCheck {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { status: "refused", reason: "unknown-source", detail: "not a marked chart series" };
  }
  const series = value as { kind?: unknown; synthetic?: unknown; orderTrigger?: unknown; candles?: unknown };
  if (series.kind === "synthetic" || (series.synthetic !== false && series.synthetic !== undefined) ||
      series.orderTrigger === "refused") {
    return { status: "refused", reason: "synthetic-series", detail: "synthetic prices were not traded" };
  }
  if (series.kind !== "observed" || series.synthetic !== false || !Array.isArray(series.candles)) {
    return { status: "refused", reason: "unknown-source", detail: "series is not marked as observed trade candles" };
  }
  const candles = series.candles as unknown[];
  if (candles.some(carriesSyntheticFlag)) {
    return { status: "refused", reason: "synthetic-series", detail: "series contains synthetic bars" };
  }
  try {
    assertCandles(candles as Candle[]);
  } catch (error) {
    return {
      status: "refused",
      reason: "unknown-source",
      detail: error instanceof Error ? error.message : "invalid candles",
    };
  }
  return { status: "accepted", candles: [...(candles as Candle[])] };
}
