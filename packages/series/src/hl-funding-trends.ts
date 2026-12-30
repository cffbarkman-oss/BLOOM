/**
 * Funding of one Hyperliquid perpetual: recent charges and their trend, the current rate, premium and
 * open interest, and an estimate of what holding a position would cost.
 *
 * Read only. The caller injects a reader for the venue's public `info` endpoint, a JSON POST without
 * credentials. A request has one of two types, so an order or an account read cannot be expressed. The
 * caller also picks the network and must label testnet data.
 *
 * - Longs pay shorts while the rate is positive, and shorts pay longs while it is negative.
 * - Rates, premiums, prices and open interest stay the exact decimal strings of the venue.
 * - An hour without a charge is "missing" and has no rate. No total or average counts it as zero.
 * - An answer that is malformed or contradicts itself is refused as a whole.
 *
 * The venue charges funding at every full hour, but not always on time. The public testnet has 8,984
 * charges for BTC in the year up to 29 Dec 2026. One of them came 53 minutes late. 16 hours have none,
 * and no hour has two. So a charge belongs to the hour that its time lies in, and a second charge in
 * the same hour is refused.
 *
 * Known limits: the venue offers no public history of open interest. Spot, outcome and builder-deployed
 * markets (`dex:COIN`) are refused.
 */

import { isResampleRange, resampleGrid } from "./resample.js";

export type HyperliquidFundingRequest =
  | { readonly type: "metaAndAssetCtxs" }
  /** Both times are inclusive. */
  | { readonly type: "fundingHistory"; readonly coin: string; readonly startTime: number; readonly endTime: number };

export interface HyperliquidFundingReply {
  /** The decoded JSON body, unchecked. */
  readonly body: unknown;
  /** When the response arrived, in whole Unix milliseconds. A cache must keep this time. */
  readonly receivedAtMs: number;
}

/** Sends the request as the JSON body. It has its own timeout, and rejects when the request fails or
 * `signal` aborts. The caller gets that error unchanged. */
export type HyperliquidFundingReader =
  (request: HyperliquidFundingRequest, signal?: AbortSignal) => Promise<HyperliquidFundingReply>;

export interface HyperliquidFundingOptions {
  readonly read: HyperliquidFundingReader;
  readonly coin: string;
  /** Length of the window, from 1 to {@link HYPERLIQUID_FUNDING_MAX_HOURS}. Default: 168, a week. */
  readonly hours?: number;
  /** Hours per trend bucket: a divisor of 24, so buckets fit into UTC days. Default: 24. */
  readonly bucketHours?: number;
  readonly nowMs?: () => number;
  readonly signal?: AbortSignal;
}

/** A value of the venue, or "missing" when it sent none. */
export type HyperliquidFundingReading =
  | { readonly status: "observed"; readonly value: string }
  | { readonly status: "missing" };

/** stale: older than a minute. clock-skew: the time lies in the future.
 * delisted: the venue still sends old values, but trading has ended. */
export type HyperliquidFundingProblem = "stale" | "clock-skew" | "delisted" | "not-listed";

export type HyperliquidCurrentFunding =
  | {
    readonly status: "observed";
    readonly receivedAtMs: number;
    /** The hourly rate for the next charge, as it stands now. A fraction: "0.0000125" is 0.00125%. */
    readonly fundingRate: HyperliquidFundingReading;
    /** How far the book is from the oracle price, as a fraction of it. Often missing in a thin market. */
    readonly premium: HyperliquidFundingReading;
    /** In the coin, not in dollars. */
    readonly openInterest: HyperliquidFundingReading;
    /** In USDC. Funding is charged on this price, not on the mark price. */
    readonly oraclePrice: HyperliquidFundingReading;
  }
  | { readonly status: "unknown"; readonly reason: HyperliquidFundingProblem };

/** One full hour, named by its start, which is when its charge falls due. */
export type HyperliquidFundingHour = { readonly hourMs: number } & (
  | {
    readonly status: "observed";
    /** When the venue really charged it. */
    readonly chargedAtMs: number;
    readonly fundingRate: string;
    readonly premium: HyperliquidFundingReading;
  }
  | { readonly status: "missing" }
);

/** The charges of a time range `[startMs, endMs)`. */
export type HyperliquidFundingSpan = {
  readonly startMs: number;
  readonly endMs: number;
  readonly observedHours: number;
  readonly missingHours: number;
} & (
  | {
    readonly status: "observed";
    /** Exact sum of the observed rates. It leaves out missing hours, so it can fall short of the range. */
    readonly totalRate: string;
    /** `totalRate` divided by `observedHours`, cut to 10 decimals. The venue's own rates have no more than that. */
    readonly averageRate: string;
    readonly lowestRate: string;
    readonly highestRate: string;
  }
  /** No hour of the range was observed. */
  | { readonly status: "missing" }
);

export type HyperliquidFundingBucket = HyperliquidFundingSpan & {
  /** True when part of the bucket lies outside the window. The two hour counts leave out that part of it. */
  readonly partial: boolean;
};

export interface HyperliquidFundingTrends {
  readonly coin: string;
  readonly current: HyperliquidCurrentFunding;
  /** Every hour of the window, oldest first. For a coin that is not listed, each is missing. */
  readonly hours: readonly HyperliquidFundingHour[];
  readonly window: HyperliquidFundingSpan;
  /** Every bucket that touches the window, oldest first. */
  readonly buckets: readonly HyperliquidFundingBucket[];
}

export interface HyperliquidFundingPosition {
  readonly side: "long" | "short";
  /** In coins, as a plain decimal above zero. */
  readonly size: string;
  /** How many hourly charges the position is held through, from 1 to 8,760. */
  readonly hours: number;
}

export type HyperliquidFundingCost =
  | {
    readonly status: "estimated";
    /** What the holder does. "none" stands for zero, or a receipt below a millionth of a USDC. */
    readonly flow: "pay" | "receive" | "none";
    /** Never negative. In whole millionths of a USDC, with costs rounded up and receipts rounded down. */
    readonly usdc: string;
  }
  | {
    readonly status: "unknown";
    readonly reason: HyperliquidFundingProblem | "no-oracle-price" | "no-current-rate" | "no-history";
  };

/** An estimate, not a quote. Rate and price change from charge to charge, so the real cost differs.
 * It covers funding only, not trading fees. */
export interface HyperliquidFundingEstimate extends HyperliquidFundingPosition {
  readonly kind: "estimate";
  readonly coin: string;
  /** If every charge has the current rate and oracle price. */
  readonly atCurrentRate: HyperliquidFundingCost;
  /** If every charge has the average rate of the window. It uses the current oracle price too. */
  readonly atAverageRate: HyperliquidFundingCost;
  /** The hours behind the average, and those that the venue did not report. */
  readonly averagedHours: number;
  readonly missingHours: number;
}

/** The message names the field and never repeats its content. */
export class HyperliquidFundingError extends Error {
  /** @param code invalid-input: the caller's mistake. invalid-response: an unusable answer. */
  constructor(readonly code: "invalid-input" | "invalid-response", detail: string) {
    super("Hyperliquid funding refused, " + code + ": " + detail);
    this.name = "HyperliquidFundingError";
  }
}

/** The venue sends at most 500 entries per answer, so one request always covers the whole window. */
export const HYPERLIQUID_FUNDING_MAX_HOURS = 500;

const HOUR_MS = 3_600_000;
/** A year. A few days of rates say nothing about more. */
const MAX_HELD_HOURS = 8_760;
/** The newest hour joins the window this long after it began. Its charge arrives a moment late. */
const SETTLE_MS = 60_000;
/** The current values change every few seconds, but a charge comes once an hour. */
const MAX_AGE_MS = 60_000;
/** How far a time may lie ahead of this clock, because two clocks never agree exactly. */
const AHEAD_MS = 2_000;
/** The venue's rates have at most this many decimals. */
const RATE_PLACES = 10;
const USDC_PLACES = 6;
/** Longer than any real value. It keeps the maths cheap for hostile input. */
const MAX_TEXT_LENGTH = 40;

const badInput = (detail: string): HyperliquidFundingError => new HyperliquidFundingError("invalid-input", detail);
const badAnswer = (detail: string): HyperliquidFundingError => new HyperliquidFundingError("invalid-response", detail);

function record(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw badAnswer(what);
  return value as Readonly<Record<string, unknown>>;
}

function list(value: unknown, what: string): readonly unknown[] {
  if (!Array.isArray(value)) throw badAnswer(what);
  return value;
}

function isWhole(value: unknown, least: number, most: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= least && value <= most;
}

function time(value: unknown, what: string): number {
  if (!isWhole(value, 1, Number.MAX_SAFE_INTEGER)) throw badAnswer(what);
  return value;
}

/** No plus sign, exponent, space or leading zero. */
const PLAIN_DECIMAL = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

function isDecimal(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_TEXT_LENGTH && PLAIN_DECIMAL.test(value);
}

function decimalText(value: unknown, what: string): string {
  if (!isDecimal(value)) throw badAnswer(what);
  return value;
}

function reading(value: unknown, what: string): HyperliquidFundingReading {
  if (value === undefined || value === null) return { status: "missing" };
  return { status: "observed", value: decimalText(value, what) };
}

function unsignedReading(value: unknown, what: string): HyperliquidFundingReading {
  const read = reading(value, what);
  if (read.status === "observed" && read.value.startsWith("-")) throw badAnswer(what);
  return read;
}

/** The number `units / 10 ** places`. */
interface Decimal { readonly units: bigint; readonly places: number }

const power = (places: number): bigint => 10n ** BigInt(places);

function decimal(value: string): Decimal {
  const [whole = "", part = ""] = value.split(".");
  return { units: BigInt(whole + part), places: part.length };
}

/** Without trailing zeros. */
function plain({ units, places }: Decimal): string {
  const digits = (units < 0n ? -units : units).toString().padStart(places + 1, "0"), point = digits.length - places;
  const part = digits.slice(point).replace(/0+$/, "");
  return (units < 0n ? "-" : "") + digits.slice(0, point) + (part === "" ? "" : "." + part);
}

/** Who pays a charge at this rate. It takes any rate from this module, also a total or an average. */
export function hyperliquidFundingPayer(rate: string): "longs" | "shorts" | "nobody" {
  if (typeof rate !== "string" || !PLAIN_DECIMAL.test(rate)) throw badInput("the rate must be a plain decimal string");
  if (!/[1-9]/.test(rate)) return "nobody";
  return rate.startsWith("-") ? "shorts" : "longs";
}

/** Phrased so that a clock that returns NaN fails too. */
function timeProblem(atMs: number, nowMs: number): "stale" | "clock-skew" | undefined {
  const ageMs = nowMs - atMs;
  if (!(ageMs >= -AHEAD_MS)) return "clock-skew";
  return ageMs <= MAX_AGE_MS ? undefined : "stale";
}

interface CoinValues {
  /** Why the values must not be used. */
  readonly problem?: "delisted" | "not-listed";
  readonly values: Readonly<Record<string, unknown>>;
}

/** The unchecked values of one coin from a `metaAndAssetCtxs` answer. */
function valuesOf(body: unknown, coin: string): CoinValues {
  const [meta, assetContexts] = list(body, "meta and asset contexts");
  const universe = list(record(meta, "meta").universe, "universe");
  const contexts = list(assetContexts, "asset contexts");
  // The contexts carry no coin. Only their position ties one to its market.
  if (universe.length === 0 || contexts.length !== universe.length) throw badAnswer("asset context count");
  const names = universe.map((market) => record(market, "market").name);
  if (names.some((name) => typeof name !== "string" || name === "")) throw badAnswer("market name");
  const at = names.indexOf(coin);
  if (at < 0) return { problem: "not-listed", values: {} };
  // A coin that is listed twice would leave open which values belong to it.
  if (names.lastIndexOf(coin) !== at) throw badAnswer("market listed twice");
  // The venue leaves the flag out for a live market.
  const { isDelisted = false } = record(universe[at], "market");
  if (typeof isDelisted !== "boolean") throw badAnswer("market isDelisted");
  const values = record(contexts[at], "asset context");
  return isDelisted ? { problem: "delisted", values } : { values };
}

function currentOf(values: Readonly<Record<string, unknown>>, receivedAtMs: number): HyperliquidCurrentFunding {
  const { funding, premium, openInterest, oraclePx } = values;
  const price = unsignedReading(oraclePx, "oracle price");
  return {
    status: "observed", receivedAtMs,
    fundingRate: reading(funding, "current funding rate"),
    premium: reading(premium, "current premium"),
    openInterest: unsignedReading(openInterest, "open interest"),
    // Zero is not a price. It would make every estimate free.
    oraclePrice: price.status === "observed" && decimal(price.value).units === 0n ? { status: "missing" } : price,
  };
}

/** One slot per hour from `startMs` on. An hour that the answer leaves out stays missing. */
function hoursOf(body: unknown, coin: string, startMs: number, count: number): HyperliquidFundingHour[] {
  const answer = list(body, "funding history");
  if (answer.length > count) throw badAnswer("more charges than hours");
  const charges = [...answer].map((entry) => {
    const { coin: answered, time: at, fundingRate, premium } = record(entry, "funding charge");
    if (answered !== coin) throw badAnswer("a charge for another coin");
    const chargedAtMs = time(at, "charge time"), hourMs = chargedAtMs - chargedAtMs % HOUR_MS;
    if (hourMs < startMs || hourMs >= startMs + count * HOUR_MS) throw badAnswer("a charge outside the requested time");
    return {
      hourMs, status: "observed", chargedAtMs,
      fundingRate: decimalText(fundingRate, "funding rate"), premium: reading(premium, "premium"),
    } as const;
  });
  charges.forEach(({ hourMs }, at) => {
    if (at > 0 && hourMs <= charges[at - 1]!.hourMs) throw badAnswer("charges out of order, or two in one hour");
  });
  let next = 0;
  return Array.from({ length: count }, (_, at) => {
    const hourMs = startMs + at * HOUR_MS, charge = charges[next];
    if (charge?.hourMs !== hourMs) return { hourMs, status: "missing" };
    next += 1;
    return charge;
  });
}

function spanOf(hours: readonly HyperliquidFundingHour[], startMs: number, endMs: number): HyperliquidFundingSpan {
  const rates = hours.flatMap((hour) => hour.status === "observed" ? [hour.fundingRate] : []);
  const range = { startMs, endMs, observedHours: rates.length, missingHours: hours.length - rates.length };
  const parsed = rates.map(decimal), places = Math.max(0, ...parsed.map((rate) => rate.places));
  // With the same number of decimals, units add and compare like the numbers they stand for.
  const aligned = parsed.map((rate, at) => ({ text: rates[at]!, units: rate.units * power(places - rate.places) }));
  const first = aligned[0];
  if (first === undefined) return { ...range, status: "missing" };
  const total = aligned.reduce((sum, { units }) => sum + units, 0n), scale = power(places) * BigInt(rates.length);
  return {
    ...range, status: "observed",
    totalRate: plain({ units: total, places }),
    averageRate: plain({ units: total * power(RATE_PLACES) / scale, places: RATE_PLACES }),
    lowestRate: aligned.reduce((low, rate) => rate.units < low.units ? rate : low, first).text,
    highestRate: aligned.reduce((high, rate) => rate.units > high.units ? rate : high, first).text,
  };
}

/**
 * Reads the current funding of one perpetual and its charges of the last `hours` full hours.
 *
 * It sends two requests, one after the other, and rejects when either fails. For a coin that is not
 * listed it sends only the first, because the venue answers the second with a server error.
 */
export async function readHyperliquidFundingTrends(
  options: HyperliquidFundingOptions,
): Promise<HyperliquidFundingTrends> {
  const { read, coin, hours: count = 168, bucketHours = 24, nowMs = Date.now, signal } = options;
  if (typeof read !== "function" || typeof nowMs !== "function") throw badInput("expected a reader and a clock");
  if (typeof coin !== "string" || !/^[A-Za-z0-9]+$/.test(coin)) throw badInput("expected a perpetual coin name");
  if (!isWhole(count, 1, HYPERLIQUID_FUNDING_MAX_HOURS)) {
    throw badInput("the window must be whole hours, from 1 to " + HYPERLIQUID_FUNDING_MAX_HOURS);
  }
  if (!isWhole(bucketHours, 1, 24) || 24 % bucketHours !== 0) throw badInput("the bucket hours must divide 24");

  const settledMs = nowMs() - SETTLE_MS;
  const endMs = settledMs - settledMs % HOUR_MS + HOUR_MS, startMs = endMs - count * HOUR_MS;
  if (!isResampleRange(startMs, endMs, HOUR_MS)) throw badInput("the clock must give whole Unix milliseconds");

  const ask = async (request: HyperliquidFundingRequest): Promise<HyperliquidFundingReply> => {
    signal?.throwIfAborted();
    const { body, receivedAtMs } = record(await read(request, signal), "reply");
    return { body, receivedAtMs: time(receivedAtMs, "arrival time") };
  };
  const { body, receivedAtMs } = await ask({ type: "metaAndAssetCtxs" });
  const { problem, values } = valuesOf(body, coin);
  const observed = currentOf(values, receivedAtMs);
  const charges = problem === "not-listed" ? []
    : (await ask({ type: "fundingHistory", coin, startTime: startMs, endTime: endMs - 1 })).body;

  const hours = hoursOf(charges, coin, startMs, count);
  // Judged last, because the second request takes time too.
  const reason = timeProblem(receivedAtMs, nowMs()) ?? problem;
  const bucketMs = bucketHours * HOUR_MS, { firstStartMs, bucketCount } = resampleGrid(startMs, endMs, bucketMs);
  return {
    coin, hours,
    current: reason === undefined ? observed : { status: "unknown", reason },
    window: spanOf(hours, startMs, endMs),
    buckets: Array.from({ length: bucketCount }, (_, at) => {
      const from = firstStartMs + at * bucketMs, to = from + bucketMs;
      const inside = hours.slice(Math.max(0, (from - startMs) / HOUR_MS), (to - startMs) / HOUR_MS);
      return { ...spanOf(inside, from, to), partial: from < startMs || to > endMs };
    }),
  };
}

/** The oracle price for an estimate, or why there is none at `nowMs`. */
function priceAt(
  current: HyperliquidCurrentFunding, nowMs: number,
): Decimal | HyperliquidFundingProblem | "no-oracle-price" {
  if (current.status === "unknown") return current.reason;
  const problem = timeProblem(current.receivedAtMs, nowMs);
  if (problem !== undefined) return problem;
  return current.oraclePrice.status === "missing" ? "no-oracle-price" : decimal(current.oraclePrice.value);
}

/** `amount / divisor` in USDC. A positive amount is a cost to the holder. */
function costOf(amount: Decimal, divisor: number): HyperliquidFundingCost {
  const dividend = amount.units * power(USDC_PLACES), whole = power(amount.places) * BigInt(divisor);
  // Bigint division cuts towards zero. So a receipt is rounded down already, and only a cost needs one more.
  const units = dividend / whole + (dividend % whole > 0n ? 1n : 0n);
  return {
    status: "estimated",
    flow: units > 0n ? "pay" : units < 0n ? "receive" : "none",
    usdc: plain({ units: units < 0n ? -units : units, places: USDC_PLACES }),
  };
}

/**
 * Estimates the funding of a position that is not open yet. Another size or side needs no new request.
 * Once the current values are older than a minute, both costs are unknown.
 */
export function estimateHyperliquidFunding(
  trends: HyperliquidFundingTrends, position: HyperliquidFundingPosition, nowMs: number,
): HyperliquidFundingEstimate {
  const { side, size, hours } = position, { coin, current, window } = trends;
  if (side !== "long" && side !== "short") throw badInput("the side must be long or short");
  if (!isDecimal(size) || decimal(size).units <= 0n) throw badInput("the size must be a plain decimal above zero");
  if (!isWhole(hours, 1, MAX_HELD_HOURS)) {
    throw badInput("the holding time must be whole hours, from 1 to " + MAX_HELD_HOURS);
  }

  const price = priceAt(current, nowMs), coins = decimal(size);
  // The rate counts for a long and against a short, so a cost is positive for both.
  const charges = BigInt(side === "long" ? hours : -hours);
  const cost = (rate: string, divisor: number): HyperliquidFundingCost => {
    if (typeof price === "string") return { status: "unknown", reason: price };
    const { units, places } = decimal(rate);
    return costOf({
      units: coins.units * price.units * units * charges, places: coins.places + price.places + places,
    }, divisor);
  };
  const unknown = (reason: "no-current-rate" | "no-history"): HyperliquidFundingCost =>
    ({ status: "unknown", reason: typeof price === "string" ? price : reason });
  return {
    kind: "estimate", coin, side, size, hours,
    atCurrentRate: current.status === "observed" && current.fundingRate.status === "observed"
      ? cost(current.fundingRate.value, 1) : unknown("no-current-rate"),
    // The exact total is divided last, so nothing is rounded twice.
    atAverageRate: window.status === "observed" ? cost(window.totalRate, window.observedHours) : unknown("no-history"),
    averagedHours: window.observedHours,
    missingHours: window.missingHours,
  };
}
