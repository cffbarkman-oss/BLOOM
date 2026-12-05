/** Synthetic observed-trade analytics. No quote, fill, settlement, or execution authority. */
import { INTERVAL_SECONDS, type Candle, type Interval } from "@bark/chart";
import { roundReportingRatio, type Rational } from "@bark/pnl";
import { formatAmount, quoteDenomination, UNKNOWN_QUOTE_MINT } from "@bark/solana";
import type { CanonicalTokenId } from "@bark/project";
import type { Commitment } from "@bark/projection";

export const DISPLAY_ONLY = "display-only: not an executable price" as const;
/** Extend the chart's interval contract without changing legacy float-based endpoints. */
export type MarketInterval = "1s" | Interval;
export const MARKET_INTERVAL_SECONDS: Readonly<Record<MarketInterval, number>> =
  Object.freeze({ "1s": 1, ...INTERVAL_SECONDS });
export function isMarketInterval(value: unknown): value is MarketInterval {
  return typeof value === "string" && Object.hasOwn(MARKET_INTERVAL_SECONDS, value);
}
export const MAX_MARKET_CANDLES = 1_000;
export const DEFAULT_REORDER_WINDOW_SECONDS = 300;
export const MARKET_PRICE_FRACTION_DIGITS = 30;
// Bound reference-model arithmetic; reject over-wide synthetic quantities rather than truncate them.
const MAX_AMOUNT = 10n ** 128n - 1n;

export class MarketDataInputError extends Error {
  override readonly name = "MarketDataInputError";
}

/** Individual projected observation, already bound to this series' asset.
 * Price input is deliberately absent: a display ratio uses only observed amounts. */
export interface MarketObservation {
  readonly id: string;
  readonly blockTime: number;
  readonly slot: number;
  readonly signature?: string;
  readonly transactionIndex?: number;
  readonly source?: string;
  readonly index?: number;
  readonly commitment: Commitment;
  readonly baseSize: bigint;
  readonly quoteSize: bigint;
  readonly quoteMint?: string;
}
export type MarketFinality = "finalized" | "provisional" | "unknown";
export type MarketPriceStatus =
  "observed" | "unknown-denomination" | "mixed-denomination" | "invalid-amount" | "no-observations";
export type MarketPriceRounding = "exact" | "rounded" | "unavailable";
export interface MarketPriceRatio {
  readonly numerator: string;
  readonly denominator: string;
}
type PriceField = "open" | "high" | "low" | "close";
type Prices = Readonly<Record<PriceField, string | null>>;
type PriceRatios = Readonly<Record<PriceField, MarketPriceRatio | null>>;

/**
 * Reuse the chart bucket/volume/count contract, but don't pass a lossy number
 * to the legacy chart renderer. Values are raw quote units per raw base unit,
 * never normalized to token/display decimals. Null means unavailable.
 */
export interface ObservedCandle extends Readonly<Omit<Candle,
  PriceField | "volumeBase" | "volumeQuote" | "quoteMint" | "quoteDecimals">>, Prices {
  readonly volumeBase: bigint | null;
  readonly volumeQuote: bigint | null;
  readonly quoteMint: string | null;
  readonly status: "observed" | "no-observations";
  readonly coverage: "partial" | "unknown";
  readonly finality: MarketFinality;
  readonly orderingUncertain: boolean;
  readonly priceStatus: MarketPriceStatus;
  readonly priceRounding: MarketPriceRounding;
  /** Exact observed numerator/denominator for each published price. The
   * decimal string is exact for terminating decimals, explicitly rounded
   * half-even otherwise; nonterminating rationals cannot be finite decimals. */
  readonly priceRatios: PriceRatios;
}
export interface MarketStats {
  readonly asset: CanonicalTokenId;
  /** Unix seconds; half-open window, clamped to the Unix epoch. */
  readonly from: number;
  readonly to: number;
  readonly volumeBase: bigint | null;
  readonly trades: number;
  readonly finality: MarketFinality;
  readonly coverage: "partial" | "unknown";
  readonly usd: "unavailable";
  readonly disclosure: typeof DISPLAY_ONLY;
}

function fail(message: string): never {
  throw new MarketDataInputError(message);
}
function text(value: unknown, maxLength = 512): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
}
function ordinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function optionalOrdinal(value: unknown): boolean { return value === undefined || ordinal(value); }
function optionalText(value: unknown): boolean { return value === undefined || text(value); }
function amount(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 0n && value <= MAX_AMOUNT;
}
function assetIdentity(asset: CanonicalTokenId): CanonicalTokenId {
  if (!asset || !text(asset.chain, 128) || !text(asset.address, 128)) return fail("invalid market asset");
  return { chain: asset.chain, address: asset.address };
}
function observation(value: MarketObservation, asset: CanonicalTokenId): MarketObservation {
  if (!value || !text(value.id) || !ordinal(value.blockTime) || value.blockTime === 0 || !ordinal(value.slot) ||
      !optionalText(value.signature) || !optionalText(value.source) ||
      !optionalOrdinal(value.transactionIndex) || !optionalOrdinal(value.index) ||
      (value.commitment !== "confirmed" && value.commitment !== "finalized") ||
      !amount(value.baseSize) || !amount(value.quoteSize) ||
      !optionalText(value.quoteMint) || value.quoteMint === asset.address)
    return fail("invalid market trade observation");
  // Unknown sentinel/absent mint is not a common denomination.
  const { mint } = quoteDenomination(value.quoteMint);
  return { id: value.id, blockTime: value.blockTime, slot: value.slot,
    signature: value.signature, transactionIndex: value.transactionIndex, source: value.source,
    index: value.index, commitment: value.commitment, baseSize: value.baseSize,
    quoteSize: value.quoteSize, quoteMint: mint === UNKNOWN_QUOTE_MINT ? undefined : mint };
}
function sameFacts(a: MarketObservation, b: MarketObservation): boolean {
  return a.blockTime === b.blockTime && a.slot === b.slot && a.signature === b.signature &&
    a.transactionIndex === b.transactionIndex && a.source === b.source && a.index === b.index &&
    a.baseSize === b.baseSize && a.quoteSize === b.quoteSize && a.quoteMint === b.quoteMint;
}
function finality(values: readonly MarketObservation[]): MarketFinality {
  return values.length === 0 ? "unknown" :
    values.every(value => value.commitment === "finalized") ? "finalized" : "provisional";
}
function nullPrices(): Prices {
  return { open: null, high: null, low: null, close: null };
}
function nullRatios(): PriceRatios {
  return { open: null, high: null, low: null, close: null };
}
function gap(time: number): ObservedCandle {
  // No observations isn't a known no-trade period; do not invent zero volume or finality.
  return { time, ...nullPrices(), volumeBase: null, volumeQuote: null, quoteMint: null,
    trades: 0, status: "no-observations", coverage: "unknown", finality: "unknown", orderingUncertain: false,
    priceStatus: "no-observations", priceRounding: "unavailable", priceRatios: nullRatios() };
}
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** Event ordinals are local to one transaction and decoder source. */
function inTransaction(values: readonly MarketObservation[]): readonly MarketObservation[] | null {
  if (values.length === 1) return values;
  const first = values[0]!;
  if (first.signature === undefined || first.source === undefined ||
      values.some(v => v.signature !== first.signature || v.source !== first.source || v.index === undefined) ||
      new Set(values.map(v => v.index)).size !== values.length ||
      new Set(values.flatMap(v => v.transactionIndex === undefined ? [] : [v.transactionIndex])).size > 1)
    return null;
  return [...values].sort((a, b) => a.index! - b.index!);
}
interface GroupOrder {
  readonly first: MarketObservation | null;
  readonly last: MarketObservation | null;
  readonly uncertain: boolean;
}
function sameSlotOrder(values: readonly MarketObservation[]): GroupOrder {
  const sameTx = inTransaction(values);
  if (sameTx !== null)
    return {first: sameTx[0]!, last: sameTx[sameTx.length - 1]!, uncertain: false};
  const unknown = { first: null, last: null, uncertain: true };
  if (values.some(v => v.transactionIndex === undefined)) return unknown;
  // A signature cannot belong to multiple transaction positions in one slot.
  const bySignature = new Map<string, number>();
  const groups = new Map<number, MarketObservation[]>();
  for (const trade of values) {
    const position = trade.transactionIndex!;
    if (trade.signature !== undefined) {
      const old = bySignature.get(trade.signature);
      if (old !== undefined && old !== position) return unknown;
      bySignature.set(trade.signature, position);
    }
    const group = groups.get(position);
    if (group) group.push(trade);
    else groups.set(position, [trade]);
  }
  const ordered = [...groups].sort(([a], [b]) => a - b).map(([, group]) => inTransaction(group));
  const first = ordered[0], last = ordered[ordered.length - 1];
  return { first: first?.[0] ?? null, last: last?.[last.length - 1] ?? null,
    uncertain: ordered.some(group => group === null) };
}

function chronologicalEndpoints(values: readonly MarketObservation[]): GroupOrder {
  // Block time chooses the bucket, but observed slot order establishes
  // chronology within it. A deterministic id tiebreak is bookkeeping only.
  // Conflicting block times vs. chain order are explicitly uncertain.
  const ordered = [...values].sort((a, b) => a.slot - b.slot || compareText(a.id, b.id));
  let first: MarketObservation | null = null, last: MarketObservation | null = null, uncertain = false;
  let previousMaxTime = -1;
  for (let i = 0; i < ordered.length;) {
    let end = i + 1, minTime = ordered[i]!.blockTime, maxTime = minTime;
    while (end < ordered.length && ordered[i]!.slot === ordered[end]!.slot) {
      minTime = Math.min(minTime, ordered[end]!.blockTime);
      maxTime = Math.max(maxTime, ordered[end]!.blockTime);
      end++;
    }
    const group = sameSlotOrder(ordered.slice(i, end));
    if (i === 0) first = group.first;
    last = group.last;
    uncertain ||= group.uncertain || minTime !== maxTime || minTime < previousMaxTime;
    previousMaxTime = Math.max(previousMaxTime, maxTime);
    i = end;
  }
  return {first, last, uncertain};
}

function price(trade: MarketObservation): Rational {
  return { numerator: trade.quoteSize, denominator: trade.baseSize };
}
function comparePrice(a: MarketObservation, b: MarketObservation): number {
  // Compare exact observed ratios, not their rounded display strings.
  const left = a.quoteSize * b.baseSize, right = b.quoteSize * a.baseSize;
  return left < right ? -1 : left > right ? 1 : compareText(a.id, b.id);
}
function terminatingPrecision({numerator, denominator}: Rational): number | null {
  // Reduce only for determining decimal precision; retain source amounts as the
  // ratio witness. A reduced denominator with factors other than 2/5 recurs.
  let a = numerator, b = denominator;
  while (b !== 0n) [a, b] = [b, a % b];
  let d = denominator / a, twos = 0, fives = 0;
  while (d % 2n === 0n) { d /= 2n; twos++; }
  while (d % 5n === 0n) { d /= 5n; fives++; }
  return d === 1n ? Math.max(twos, fives) : null;
}
function displayPrice(trade: MarketObservation | null): {
  text: string | null; ratio: MarketPriceRatio | null; rounded: boolean;
} {
  if (trade === null) return {text: null, ratio: null, rounded: false};
  const ratio = price(trade);
  const terminating = terminatingPrecision(ratio);
  // For recurring ratios, keep at least 30 fractional digits plus enough
  // leading zeros for small prices to remain nonzero. The exact witness is
  // always supplied; formatting delegates to the existing reporting helpers.
  const precision = terminating ?? MARKET_PRICE_FRACTION_DIGITS +
    Math.max(0, ratio.denominator.toString().length - ratio.numerator.toString().length);
  const scaled = roundReportingRatio({
    numerator: ratio.numerator * 10n ** BigInt(precision), denominator: ratio.denominator,
  }, "half-even");
  return {text: formatAmount(scaled, precision), rounded: terminating === null,
    ratio: {numerator: ratio.numerator.toString(), denominator: ratio.denominator.toString()}};
}
function summarize(time: number, values: readonly MarketObservation[]): ObservedCandle {
  if (values.length === 0) return gap(time);
  const denominations = new Set(values.map(value => value.quoteMint));
  const sameMint = denominations.size === 1 && !denominations.has(undefined);
  const quoteMint = sameMint ? values[0]!.quoteMint! : null;
  const volumeBase = values.reduce((sum, trade) => sum + trade.baseSize, 0n);
  const volumeQuote = sameMint ? values.reduce((sum, trade) => sum + trade.quoteSize, 0n) : null;
  const order = chronologicalEndpoints(values);
  const priceStatus: MarketPriceStatus = denominations.has(undefined) ? "unknown-denomination" :
    !sameMint ? "mixed-denomination" : values.some(t => t.baseSize === 0n || t.quoteSize === 0n)
      ? "invalid-amount" : "observed";
  const common = { time, volumeBase, volumeQuote, quoteMint, trades: values.length,
    status: "observed" as const, coverage: "partial" as const, finality: finality(values),
    orderingUncertain: order.uncertain, priceStatus };
  if (priceStatus !== "observed")
    return {...common, ...nullPrices(), priceRatios: nullRatios(), priceRounding: "unavailable"};
  let high = values[0]!, low = high;
  for (const value of values) {
    if (comparePrice(value, high) > 0) high = value;
    if (comparePrice(value, low) < 0) low = value;
  }
  const prices = {open: displayPrice(order.first), high: displayPrice(high), low: displayPrice(low),
    close: displayPrice(order.last)};
  return {...common, open: prices.open.text, high: prices.high.text, low: prices.low.text, close: prices.close.text,
    priceRatios: {open: prices.open.ratio, high: prices.high.ratio, low: prices.low.ratio, close: prices.close.ratio},
    priceRounding: Object.values(prices).some(value => value.rounded) ? "rounded" : "exact"};
}

interface Bucket {
  readonly observations: Map<string, MarketObservation>;
  candle: ObservedCandle;
}
function start(time: number, interval: MarketInterval): number {
  return time - (time % MARKET_INTERVAL_SECONDS[interval]);
}
const INTERVALS = Object.keys(MARKET_INTERVAL_SECONDS) as MarketInterval[];

/**
 * In-memory synthetic reference series. Initial update may load a full
 * historical snapshot. Subsequent *changed* events must fall within the
 * reorder window relative to the prior maximum block time. A late event
 * beyond that window rejects the entire batch; rebuild a fresh series from
 * the source snapshot instead of silently losing/relabeling observations.
 * Duplicate identity is idempotent, and only an identical finalized witness
 * replaces confirmed (no downgrades, no conflict resolution). This is
 * observed commitment, NOT economic finality or reconciliation.
 */
export class MarketDataSeries {
  private readonly token: CanonicalTokenId;
  private readonly reorderWindow: number;
  private readonly observations = new Map<string, MarketObservation>();
  private readonly buckets = new Map<MarketInterval, Map<number, Bucket>>(
    INTERVALS.map(interval => [interval, new Map()]));
  private maxTime: number | null = null;

  constructor(asset: CanonicalTokenId, reorderWindowSeconds = DEFAULT_REORDER_WINDOW_SECONDS) {
    this.token = assetIdentity(asset);
    if (!ordinal(reorderWindowSeconds)) fail("invalid market reorder window");
    this.reorderWindow = reorderWindowSeconds;
  }

  update(input: readonly MarketObservation[]): void {
    if (!Array.isArray(input)) fail("invalid market observation batch");
    // Validate/conflict-check before modifying the known-good series. Merge
    // both within-batch duplicates and retries against established identity.
    const changes = new Map<string, MarketObservation>();
    const priorMax = this.maxTime;
    for (const raw of input) {
      const next = observation(raw, this.token);
      const previous = changes.get(next.id) ?? this.observations.get(next.id);
      if (previous !== undefined) {
        if (!sameFacts(previous, next)) fail("conflicting market observation identity");
        if (previous.commitment === "finalized" || next.commitment === "confirmed") continue;
      }
      if (priorMax !== null && next.blockTime < priorMax - this.reorderWindow)
        fail("market reorder window exceeded; rebuild from source");
      changes.set(next.id, next);
    }
    const affected = new Set<Bucket>();
    for (const next of changes.values()) {
      this.observations.set(next.id, next);
      if (this.maxTime === null || next.blockTime > this.maxTime) this.maxTime = next.blockTime;
      for (const interval of INTERVALS) {
        const time = start(next.blockTime, interval), map = this.buckets.get(interval)!;
        let bucket = map.get(time);
        if (bucket === undefined) {
          bucket = { observations: new Map(), candle: gap(time) };
          map.set(time, bucket);
        }
        bucket.observations.set(next.id, next);
        affected.add(bucket);
      }
    }
    // Recompute every touched bucket (including a previously empty bucket)
    // once per batch, from the complete observed occurrence set.
    for (const bucket of affected)
      bucket.candle = summarize(bucket.candle.time, [...bucket.observations.values()]);
  }

  candles(interval: MarketInterval, from: number, to: number): readonly ObservedCandle[] {
    if (!isMarketInterval(interval)) return fail("unsupported market candle interval");
    const seconds = MARKET_INTERVAL_SECONDS[interval];
    if (!ordinal(from) || !ordinal(to) || from >= to || from % seconds !== 0 || to % seconds !== 0 ||
        (to - from) / seconds > MAX_MARKET_CANDLES) return fail("invalid market candle range");
    const map = this.buckets.get(interval)!;
    const candles: ObservedCandle[] = [];
    for (let time = from; time < to; time += seconds) {
      const candle = map.get(time)?.candle;
      candles.push(candle === undefined ? gap(time) : structuredClone(candle));
    }
    return candles;
  }

  stats24h(asOf: number): MarketStats {
    if (!ordinal(asOf)) return fail("invalid market statistics time");
    const from = Math.max(0, asOf - 86_400);
    const hours = this.buckets.get("1h")!;
    let trades = 0, volumeBase = 0n, provisional = false;
    for (let time = start(from, "1h"); time < asOf; time += 3600) {
      const bucket = hours.get(time);
      if (bucket) {
        if (from <= time && asOf - time >= 3600) {
          // Reuse fully covered hourly aggregates; only the edge hours
          // require inspecting individual observations.
          const candle = bucket.candle;
          volumeBase += candle.volumeBase!;
          trades += candle.trades;
          provisional ||= candle.finality === "provisional";
        } else {
          for (const event of bucket.observations.values()) {
            if (event.blockTime >= from && event.blockTime < asOf) {
              trades++;
              volumeBase += event.baseSize;
              provisional ||= event.commitment === "confirmed";
            }
          }
        }
      }
      // Prevent overflow/wrap if a caller supplies an extreme safe-integer end.
      if (asOf - time <= 3600) break;
    }
    return { asset: {...this.token}, from, to: asOf,
      volumeBase: trades ? volumeBase : null, trades,
      finality: trades === 0 ? "unknown" : provisional ? "provisional" : "finalized",
      coverage: trades ? "partial" : "unknown",
      // TODO(Q09): no qualified, provenance-bearing USD valuation source here.
      usd: "unavailable", disclosure: DISPLAY_ONLY };
  }
}
