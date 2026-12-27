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

/** The fixed Heikin Ashi rules. `deriveHeikinAshi` emits them and `syntheticBadge` accepts only them. */
const HEIKIN_ASHI_RULES = Object.freeze({
  seed: "source-open-close-midpoint",
  gapPolicy: "reseed-after-gap",
  closeFormula: "ohlc-mean",
  openFormula: "previous-synthetic-open-close-midpoint",
} as const satisfies Omit<HeikinAshiParameters, "interval">);

type HeikinAshiRule = keyof typeof HEIKIN_ASHI_RULES;

const HEIKIN_ASHI_RULE_KEYS = Object.keys(HEIKIN_ASHI_RULES) as readonly HeikinAshiRule[];

/** Reads an own property only, so a polluted `Object.prototype` cannot supply a parameter. */
function ownField(value: object, key: string): unknown {
  return Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
}

function isPlainObject(value: unknown): value is object {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * The visible label for a synthetic series. Derived from the method and parameters, never free text.
 *
 * Every parameter is checked before it is shown: a missing or non-string parameter throws a
 * `TypeError`, an unsupported value throws a `RangeError`. Each field is read once, so the badge
 * names exactly the values it checked. Unknown is never rendered as `undefined`.
 */
export function syntheticBadge(method: SyntheticMethod, parameters: HeikinAshiParameters): string {
  if (typeof method !== "string") throw new TypeError("unsupported synthetic method");
  if (!Object.hasOwn(METHOD_NAMES, method)) throw new RangeError("unsupported synthetic method");
  if (!isPlainObject(parameters)) throw new TypeError("synthetic badge needs a plain parameters object");
  const interval = ownField(parameters, "interval");
  if (typeof interval !== "string") throw new TypeError("synthetic parameter interval must be a string");
  if (!isInterval(interval)) throw new RangeError("unsupported synthetic parameter interval");
  for (const key of HEIKIN_ASHI_RULE_KEYS) {
    const value = ownField(parameters, key);
    if (typeof value !== "string") throw new TypeError("synthetic parameter " + key + " must be a string");
    if (value !== HEIKIN_ASHI_RULES[key]) throw new RangeError("unsupported synthetic parameter " + key);
  }
  return "Synthetic: " + METHOD_NAMES[method] + " (" + interval + ", seed " + HEIKIN_ASHI_RULES.seed +
    ", " + HEIKIN_ASHI_RULES.gapPolicy + "). Not traded prices. Not an order trigger.";
}

/**
 * Copies an array index by index and throws a `TypeError` at its first hole.
 *
 * `Array.prototype.some` skips holes and spreading turns them into `undefined`, so a sparse
 * array would be checked one way but used in another. The copy is checked and returned instead,
 * and the loop stops at the first hole, so a huge sparse `length` costs only its real elements.
 */
function denseCopy(values: unknown, label: string): unknown[] {
  if (!Array.isArray(values)) throw new TypeError(label + " must be an array");
  const copy: unknown[] = [];
  const length = values.length;
  for (let position = 0; position < length; position += 1) {
    if (!Object.hasOwn(values, position)) throw new TypeError(label + " must not have holes (hole at " + position + ")");
    copy.push(values[position]);
  }
  return copy;
}

/** Midpoint without overflowing near the largest finite number. */
function midpoint(a: number, b: number): number {
  return a + (b - a) / 2;
}

/**
 * Heikin Ashi from trade candles.
 *
 * Returns an explicit unavailable state for an empty series, for input that carries a synthetic
 * flag (a derived view is never a source), for a sparse array, or for source candles that fail the
 * chart contract (`assertCandles`) or are not aligned to `interval`. An unsupported interval is a
 * caller error and throws, as in `buildCandles`.
 */
export function deriveHeikinAshi(candles: readonly Candle[], interval: Interval): SyntheticViewResult {
  if (!isInterval(interval)) throw new Error("unsupported candle interval");
  if (!Array.isArray(candles) || candles.length === 0) {
    return { status: "unavailable", reason: "no-source-candles", detail: "no trade candles to derive from" };
  }
  const size = INTERVAL_SECONDS[interval];
  let source: Candle[];
  try {
    source = denseCopy(candles, "source candles") as Candle[];
    // Synthetic bars have the candle shape, so the type system cannot stop them; a second pass
    // would be reported as one pass over trade candles, so it is refused.
    if (source.some(carriesSyntheticFlag)) throw new Error("synthetic bars are not trade candles");
    assertCandles(source);
    for (const candle of source) {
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

  const parameters: HeikinAshiParameters = { interval, ...HEIKIN_ASHI_RULES };
  const bars: SyntheticBar[] = [];
  let segments = 0;
  let previous: SyntheticBar | undefined;
  for (const candle of source) {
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

  const first = source[0];
  return {
    status: "available",
    series: {
      kind: "synthetic",
      synthetic: true,
      method: "heikin-ashi",
      parameters,
      orderTrigger: "refused",
      sourceCandles: source.length,
      segments,
      ...(first?.quoteMint === undefined ? {} : { quoteMint: first.quoteMint }),
      ...(first?.quoteDecimals === undefined ? {} : { quoteDecimals: first.quoteDecimals }),
      badge: syntheticBadge("heikin-ashi", parameters),
      bars,
    },
  };
}

/**
 * Marks validated trade candles as observed. Throws a `TypeError` on a non-array or a sparse array,
 * and an `Error` on candles that fail the chart contract or carry a synthetic flag.
 */
export function observedSeries(candles: readonly Candle[]): ObservedSeries {
  const copy = denseCopy(candles, "observed candles") as Candle[];
  assertCandles(copy);
  if (copy.some(carriesSyntheticFlag)) throw new Error("synthetic bars cannot be marked as observed");
  return { kind: "observed", synthetic: false, candles: copy };
}

/**
 * True when a bar carries a `synthetic` flag other than `false`, own or inherited: a bar built with
 * `Object.create(syntheticBar)` reads as synthetic, so it is treated as one.
 */
function carriesSyntheticFlag(value: unknown): boolean {
  return typeof value === "object" && value !== null && "synthetic" in value &&
    (value as { synthetic: unknown }).synthetic !== false;
}

/**
 * Decides whether a chart series may serve as an order-trigger price source.
 *
 * Accepts only an `ObservedSeries` whose candles pass the chart contract and carry no synthetic
 * flag, whether own or inherited. A synthetic series (or a synthetic bar inside an observed wrapper) is
 * refused as `synthetic-series`; anything else, including a bare candle array with no source
 * marking or a sparse candle array, is refused as `unknown-source`, because a missing marking or
 * a missing candle is not evidence of traded prices. The array shape is checked before any bar
 * is read, so a sparse array is `unknown-source` even when a later element is synthetic.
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
  // Read once, so the array that is checked is the one copied and returned.
  const marked: unknown = series.candles;
  if (series.kind !== "observed" || series.synthetic !== false || !Array.isArray(marked)) {
    return { status: "refused", reason: "unknown-source", detail: "series is not marked as observed trade candles" };
  }
  let candles: unknown[];
  try {
    candles = denseCopy(marked, "candles");
  } catch (error) {
    return unknownSource(error);
  }
  if (candles.some(carriesSyntheticFlag)) {
    return { status: "refused", reason: "synthetic-series", detail: "series contains synthetic bars" };
  }
  try {
    assertCandles(candles as Candle[]);
  } catch (error) {
    return unknownSource(error);
  }
  return { status: "accepted", candles: candles as Candle[] };
}

function unknownSource(error: unknown): TriggerSourceCheck {
  return { status: "refused", reason: "unknown-source", detail: error instanceof Error ? error.message : "invalid candles" };
}
