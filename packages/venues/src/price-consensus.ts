/**
 * One price from several sources, or an honest "no consensus".
 *
 * Bark reads the same pair from more than one place: pool state on chain (onchain-price, chain-prices),
 * a reference oracle (pyth) and an index (dexscreener). They differ for real reasons - curve rules, fees,
 * update cadence - and sometimes because one of them is wrong or old. This step takes their observations
 * and answers three questions with exact integer arithmetic:
 *
 * 1. Which observations are fresh? An observation older than `maxAgeMs`, or stamped after `nowMs`, is
 *    set aside before any arithmetic. Stale data is never averaged in, however close it looks.
 * 2. Which fresh observations are outliers? Each is measured against the median of all fresh
 *    observations; one that lies more than `maxDeviationBps` away is flagged with that distance.
 * 3. Do enough sources agree? Consensus needs at least `minAgreeing` agreeing sources AND a strict
 *    majority of the fresh ones. Two sources that disagree are both flagged, because nothing says which
 *    one is right; the result is "no consensus", never a midpoint.
 *
 * The consensus price is the median of the agreeing sources only, so a flagged outlier never moves it.
 * It is a reference mid, not an executable quote: no fee, size or slippage is applied here, and nothing
 * here sizes or sends a trade.
 *
 * Prices are integers with a decimal count (`price / 10^decimals`), compared by cross-multiplication, so
 * a 20th-digit difference stays a difference and 1.5 at one decimal equals 1.500000 at six.
 */

/** A price as an integer mantissa: the value is `price / 10^decimals`. */
export interface DecimalPrice {
  price: bigint;
  decimals: number;
}

/** One source's price for the pair, in quote units per base unit. */
export interface PriceObservation extends DecimalPrice {
  /** Who reported it, e.g. "pyth", "dexscreener", "raydium-amm-v4". Each source may appear once. */
  source: string;
  /** Unix milliseconds of the observation itself (publish time, or the read time of a chain slot). */
  observedAtMs: number;
}

export interface PriceConsensusOptions {
  /** The clock the freshness check uses, in Unix milliseconds. */
  nowMs: number;
  /** Oldest accepted observation, in milliseconds. An observation exactly this old is still fresh. */
  maxAgeMs: number;
  /** Largest accepted distance from the fresh median, in basis points. Exactly this far still agrees. */
  maxDeviationBps: bigint;
  /** Fewest agreeing sources that make a consensus. At least 2: one source is not a consensus. */
  minAgreeing?: number;
}

export type SourceVerdictKind = "agrees" | "outlier" | "stale" | "future";
export type SourceSetAside = "older-than-max-age" | "timestamp-after-now" | "deviates-from-median";

export interface SourceVerdict {
  source: string;
  observation: PriceObservation;
  /** `nowMs - observedAtMs`; negative when the observation claims a later time than the clock. */
  ageMs: number;
  verdict: SourceVerdictKind;
  /** Why the observation was set aside; null when it agrees. */
  reason: SourceSetAside | null;
  /**
   * Distance from the median of the fresh observations in basis points, rounded up; null when the
   * observation was not fresh. An observation is an outlier exactly when this exceeds `maxDeviationBps`.
   */
  deviationBps: bigint | null;
}

export type NoConsensusReason = "too-few-fresh" | "too-few-agreeing" | "no-majority";

export interface PriceConsensusCounts {
  /** Observations that passed the freshness check. */
  fresh: number;
  /** Fresh observations within `maxDeviationBps` of the fresh median. */
  agreeing: number;
  /** (high - low) / low over every fresh observation, outliers included, in bps rounded up. */
  freshSpreadBps: bigint | null;
  /** The same over the agreeing observations only. */
  agreeingSpreadBps: bigint | null;
  /** Every input, in input order, with its verdict. */
  sources: SourceVerdict[];
}

export type PriceConsensus =
  | ({ status: "consensus"; price: DecimalPrice; reason: null } & PriceConsensusCounts)
  | ({ status: "no-consensus"; price: null; reason: NoConsensusReason } & PriceConsensusCounts);

/** Highest accepted `decimals` on an observation. */
export const MAX_PRICE_DECIMALS = 255;
export const DEFAULT_MIN_AGREEING = 2;

interface Rational {
  num: bigint;
  den: bigint;
}

function pow10(exponent: number): bigint {
  let value = 1n;
  for (let i = 0; i < exponent; i++) value *= 10n;
  return value;
}

function rational(value: DecimalPrice): Rational {
  return { num: value.price, den: pow10(value.decimals) };
}

function compareRational(a: Rational, b: Rational): number {
  const left = a.num * b.den;
  const right = b.num * a.den;
  return left < right ? -1 : left > right ? 1 : 0;
}

function ceilDiv(num: bigint, den: bigint): bigint {
  return (num + den - 1n) / den;
}

/** Exact median of prices sorted ascending. An even count gives the midpoint, still exact. */
function medianOf(sorted: DecimalPrice[]): DecimalPrice {
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle]!;
  if (sorted.length % 2 === 1) return { price: upper.price, decimals: upper.decimals };
  const lower = sorted[middle - 1]!;
  const decimals = Math.max(lower.decimals, upper.decimals);
  const sum = lower.price * pow10(decimals - lower.decimals) + upper.price * pow10(decimals - upper.decimals);
  // sum / (2 * 10^d) is exact at d decimals when the sum is even, and as 5 * sum at d + 1 otherwise.
  return sum % 2n === 0n ? { price: sum / 2n, decimals } : { price: sum * 5n, decimals: decimals + 1 };
}

/** (high - low) / low in basis points, rounded up, for prices sorted ascending; null below two. */
function spreadOf(sorted: DecimalPrice[]): bigint | null {
  if (sorted.length < 2) return null;
  const low = rational(sorted[0]!);
  const high = rational(sorted[sorted.length - 1]!);
  return ceilDiv((high.num * low.den - low.num * high.den) * 10_000n, low.num * high.den);
}

function byPrice(a: PriceObservation, b: PriceObservation): number {
  return compareRational(rational(a), rational(b)) || (a.source < b.source ? -1 : a.source > b.source ? 1 : 0);
}

function checkInputs(observations: readonly PriceObservation[], options: PriceConsensusOptions): number {
  const minAgreeing = options.minAgreeing ?? DEFAULT_MIN_AGREEING;
  if (!Number.isSafeInteger(options.nowMs)) throw new RangeError("nowMs must be a safe integer");
  if (!Number.isSafeInteger(options.maxAgeMs) || options.maxAgeMs < 0) {
    throw new RangeError("maxAgeMs must be a non-negative safe integer");
  }
  if (typeof options.maxDeviationBps !== "bigint" || options.maxDeviationBps < 0n) {
    throw new RangeError("maxDeviationBps must be a non-negative bigint");
  }
  if (!Number.isSafeInteger(minAgreeing) || minAgreeing < 2) {
    throw new RangeError("minAgreeing must be an integer of at least 2");
  }
  const seen: Record<string, true | undefined> = Object.create(null);
  for (const observation of observations) {
    const { source, price, decimals, observedAtMs } = observation;
    if (typeof source !== "string" || source.trim().length === 0) throw new RangeError("every observation needs a source");
    if (seen[source]) throw new RangeError("source " + source + " appears twice: each source counts once");
    seen[source] = true;
    if (typeof price !== "bigint" || price <= 0n) throw new RangeError("source " + source + ": price must be a positive bigint");
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_PRICE_DECIMALS) {
      throw new RangeError("source " + source + ": decimals must be an integer from 0 to " + MAX_PRICE_DECIMALS);
    }
    if (!Number.isSafeInteger(observedAtMs)) throw new RangeError("source " + source + ": observedAtMs must be a safe integer");
  }
  return minAgreeing;
}

/**
 * Builds the consensus price for one pair from several sources' observations.
 *
 * Refuses (RangeError) malformed input: a missing or repeated source, a price that is not a positive
 * bigint, decimals outside 0..255, a non-integer time or an invalid option. Too few fresh or agreeing
 * sources is not an error; it is a "no-consensus" result with every source's verdict.
 */
export function priceConsensus(observations: readonly PriceObservation[], options: PriceConsensusOptions): PriceConsensus {
  const minAgreeing = checkInputs(observations, options);
  const { nowMs, maxAgeMs, maxDeviationBps } = options;

  const fresh = observations.filter((o) => nowMs - o.observedAtMs >= 0 && nowMs - o.observedAtMs <= maxAgeMs).sort(byPrice);
  const reference = fresh.length > 0 ? rational(medianOf(fresh)) : null;
  const deviationOf = (o: PriceObservation): { bps: bigint; outlier: boolean } => {
    // |p - m| / m with p = pn/pd and m = mn/md is |pn*md - mn*pd| / (mn*pd).
    const p = rational(o);
    const m = reference!;
    const diff = p.num * m.den - m.num * p.den;
    const distance = diff < 0n ? -diff : diff;
    const base = m.num * p.den;
    return { bps: ceilDiv(distance * 10_000n, base), outlier: distance * 10_000n > maxDeviationBps * base };
  };

  const agreeing: PriceObservation[] = [];
  const sources = observations.map((observation): SourceVerdict => {
    const ageMs = nowMs - observation.observedAtMs;
    const base = { source: observation.source, observation, ageMs };
    if (ageMs < 0) return { ...base, verdict: "future", reason: "timestamp-after-now", deviationBps: null };
    if (ageMs > maxAgeMs) return { ...base, verdict: "stale", reason: "older-than-max-age", deviationBps: null };
    const deviation = deviationOf(observation);
    if (deviation.outlier) return { ...base, verdict: "outlier", reason: "deviates-from-median", deviationBps: deviation.bps };
    agreeing.push(observation);
    return { ...base, verdict: "agrees", reason: null, deviationBps: deviation.bps };
  });
  agreeing.sort(byPrice);

  const counts: PriceConsensusCounts = {
    fresh: fresh.length,
    agreeing: agreeing.length,
    freshSpreadBps: spreadOf(fresh),
    agreeingSpreadBps: spreadOf(agreeing),
    sources,
  };
  const blocked: NoConsensusReason | null = fresh.length < minAgreeing ? "too-few-fresh"
    : agreeing.length < minAgreeing ? "too-few-agreeing"
      : agreeing.length * 2 <= fresh.length ? "no-majority"
        : null;
  if (blocked !== null) return { status: "no-consensus", price: null, reason: blocked, ...counts };
  return { status: "consensus", price: medianOf(agreeing), reason: null, ...counts };
}
