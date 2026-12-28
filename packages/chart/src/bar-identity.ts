/**
 * Bar identity (CH01-BARS).
 *
 * A bar means something only together with what it is a bar of: which asset, on which venue,
 * priced in which quote token at which precision, over which interval, from which version of the
 * source data. Two series that differ in any of those are different series, even when their
 * timestamps line up, and summing or interleaving them would draw a market that never existed.
 *
 * This module gives every chart surface one canonical identity and three rules:
 *
 *   - An identity with a missing part is "unavailable", never filled in with a default. Invalid
 *     parts (a malformed mint, an unknown interval) are refused outright.
 *   - Series combine only when their identities are equal. Equal identity means the same source
 *     data, so an overlapping bucket must hold the same bar; a different bar is a conflict and is
 *     refused, and volumes are never summed (that is `mergeCandles`, for complementary sources).
 *   - A bucket with no bar stays "missing": no price is carried forward and no volume is invented.
 *
 * Everything here is pure and deterministic. Solana only: mints are base58 public keys.
 */

import { assertCandles, bucketStart, INTERVAL_SECONDS, isInterval, type Candle, type Interval } from "./candles.js";

export interface BarIdentity {
  /** Base token mint (base58). */
  asset: string;
  /** Venue slug, lower case, for example "pumpswap" or "raydium-launchlab". */
  venue: string;
  /** Quote token mint (base58). */
  quoteMint: string;
  /** Quote token decimals, an integer from 0 to 255. Never assumed. */
  quoteDecimals: number;
  interval: Interval;
  /** Version of the source data the bars were built from, for example "trades@3". */
  dataVersion: string;
}

export type BarIdentityField = keyof BarIdentity;

/** Fixed field order, used for the canonical key and for every list of fields this module returns. */
export const BAR_IDENTITY_FIELDS: readonly BarIdentityField[] = Object.freeze([
  "asset",
  "venue",
  "quoteMint",
  "quoteDecimals",
  "interval",
  "dataVersion",
]);

/** Identity parts as a source reports them; `undefined` or `null` means the source did not say. */
export type BarIdentityInput = { [K in BarIdentityField]?: BarIdentity[K] | null };

export type BarIdentityResolution =
  | { status: "available"; identity: Readonly<BarIdentity> }
  | { status: "unavailable"; missing: BarIdentityField[] };

/** Bars of one identity, in strictly increasing bucket order. */
export interface BarSeries {
  identity: BarIdentity;
  bars: Candle[];
}

export type BarSeriesCombination =
  | { status: "combined"; series: BarSeries }
  | { status: "refused"; reason: "identity-mismatch"; fields: BarIdentityField[] }
  | { status: "refused"; reason: "conflicting-bars"; times: number[] };

/**
 * One bucket of a display window. A missing slot carries no price and no volume: it does not say
 * that nothing traded, only that there is no bar for it.
 */
export type BarSlot =
  | { time: number; status: "observed"; bar: Candle }
  | { time: number; status: "missing" };

/** Most slots one window may ask for, so a bad range cannot allocate without bound. */
export const MAX_BAR_SLOTS = 10_000;

export const BAR_IDENTITY_KEY_PREFIX = "bar-identity/v1";

const BASE58_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const VENUE_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const DATA_VERSION = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,63}$/;

function validateField(field: BarIdentityField, value: unknown): void {
  switch (field) {
    case "asset":
    case "quoteMint":
      if (typeof value !== "string" || !BASE58_MINT.test(value)) {
        throw new Error("bar identity " + field + " must be a base58 mint address");
      }
      return;
    case "venue":
      if (typeof value !== "string" || !VENUE_SLUG.test(value)) {
        throw new Error("bar identity venue must be a lower-case slug of at most 32 characters");
      }
      return;
    case "quoteDecimals":
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 255) {
        throw new Error("bar identity quoteDecimals must be an integer from 0 to 255");
      }
      return;
    case "interval":
      if (!isInterval(value)) throw new Error("bar identity interval is not a supported candle interval");
      return;
    case "dataVersion":
      if (typeof value !== "string" || !DATA_VERSION.test(value)) {
        throw new Error("bar identity dataVersion must be 1 to 64 characters of letters, digits and ._:@-");
      }
      return;
  }
}

function checkedIdentity(identity: BarIdentity): BarIdentity {
  if (typeof identity !== "object" || identity === null) throw new Error("bar identity must be an object");
  for (const field of BAR_IDENTITY_FIELDS) validateField(field, identity[field]);
  if (identity.asset === identity.quoteMint) {
    throw new Error("bar identity asset and quoteMint must differ");
  }
  return identity;
}

/**
 * Resolves what a source reported into a canonical identity. Missing parts make the identity
 * unavailable (listed in field order); a part that is present but invalid is refused with an error,
 * because a wrong identity is worse than an unknown one.
 */
export function resolveBarIdentity(input: BarIdentityInput): BarIdentityResolution {
  if (typeof input !== "object" || input === null) throw new Error("bar identity input must be an object");
  const missing: BarIdentityField[] = [];
  for (const field of BAR_IDENTITY_FIELDS) {
    const value = input[field];
    if (value === undefined || value === null) {
      missing.push(field);
      continue;
    }
    validateField(field, value);
  }
  if (input.asset != null && input.asset === input.quoteMint) {
    throw new Error("bar identity asset and quoteMint must differ");
  }
  if (missing.length > 0) return { status: "unavailable", missing };
  return {
    status: "available",
    identity: Object.freeze({
      asset: input.asset!,
      venue: input.venue!,
      quoteMint: input.quoteMint!,
      quoteDecimals: input.quoteDecimals!,
      interval: input.interval!,
      dataVersion: input.dataVersion!,
    }),
  };
}

/** Canonical string for an identity: equal keys if and only if equal identities. */
export function barIdentityKey(identity: BarIdentity): string {
  const checked = checkedIdentity(identity);
  // No validated field can contain "|", so the join is unambiguous.
  return [BAR_IDENTITY_KEY_PREFIX, ...BAR_IDENTITY_FIELDS.map((field) => String(checked[field]))].join("|");
}

/** The fields in which two valid identities differ, in field order; empty when they are equal. */
export function barIdentityDifferences(left: BarIdentity, right: BarIdentity): BarIdentityField[] {
  checkedIdentity(left);
  checkedIdentity(right);
  return BAR_IDENTITY_FIELDS.filter((field) => left[field] !== right[field]);
}

export function sameBarIdentity(left: BarIdentity, right: BarIdentity): boolean {
  return barIdentityDifferences(left, right).length === 0;
}

/**
 * Throws unless the series is a valid identified series: a valid identity, candles that pass
 * `assertCandles`, every bar aligned to the identity's interval, and every bar carrying exactly the
 * identity's quote mint and quote precision (a bar that does not say its quote is refused). A trade
 * count may be absent, because an untyped source may not report one. A present count must be a
 * nonnegative safe integer. NaN never equals itself, so such a bar would conflict with its own copy.
 */
export function assertBarSeries(series: BarSeries): void {
  if (typeof series !== "object" || series === null || !Array.isArray(series.bars)) {
    throw new Error("bar series must have an identity and a bars array");
  }
  const identity = checkedIdentity(series.identity);
  assertCandles(series.bars);
  for (const bar of series.bars) {
    if (bucketStart(bar.time, identity.interval) !== bar.time) {
      throw new Error("bar at " + bar.time + " is not aligned to the " + identity.interval + " interval");
    }
    if (bar.quoteMint !== identity.quoteMint) {
      throw new Error("bar at " + bar.time + " does not carry the identity's quote mint");
    }
    if (bar.quoteDecimals !== identity.quoteDecimals) {
      throw new Error("bar at " + bar.time + " does not carry the identity's quote precision");
    }
    if (bar.trades !== undefined && (!Number.isSafeInteger(bar.trades) || bar.trades < 0)) {
      throw new Error("bar at " + bar.time + " trade count must be a nonnegative safe integer");
    }
  }
}

function sameBar(left: Candle, right: Candle): boolean {
  return left.time === right.time
    && left.open === right.open
    && left.high === right.high
    && left.low === right.low
    && left.close === right.close
    && left.volumeBase === right.volumeBase
    && left.volumeQuote === right.volumeQuote
    && left.trades === right.trades
    && left.quoteMint === right.quoteMint
    && left.quoteDecimals === right.quoteDecimals;
}

/**
 * Combines two series of the same identity, for example a backfill and a live feed of the same
 * source version. Different identities are refused with the differing fields. A bucket present in
 * both must hold the identical bar (it is kept once); any difference is refused with the
 * conflicting bucket times. Inputs are not changed; the result holds copies.
 */
export function combineBarSeries(left: BarSeries, right: BarSeries): BarSeriesCombination {
  assertBarSeries(left);
  assertBarSeries(right);
  const fields = barIdentityDifferences(left.identity, right.identity);
  if (fields.length > 0) return { status: "refused", reason: "identity-mismatch", fields };

  const bars: Candle[] = [];
  const times: number[] = [];
  let i = 0;
  let j = 0;
  while (i < left.bars.length || j < right.bars.length) {
    const a = left.bars[i];
    const b = right.bars[j];
    if (b === undefined || (a !== undefined && a.time < b.time)) {
      bars.push({ ...a! });
      i += 1;
    } else if (a === undefined || b.time < a.time) {
      bars.push({ ...b });
      j += 1;
    } else {
      if (!sameBar(a, b)) times.push(a.time);
      bars.push({ ...a });
      i += 1;
      j += 1;
    }
  }
  if (times.length > 0) return { status: "refused", reason: "conflicting-bars", times };
  return { status: "combined", series: { identity: { ...left.identity }, bars } };
}

/**
 * Lays a series over the window [from, to): one slot per interval bucket, "observed" where a bar
 * exists and "missing" where none does. Nothing is forward-filled. `from` and `to` must be aligned
 * to the identity's interval, with `to >= from` and at most MAX_BAR_SLOTS slots.
 */
export function barSlots(series: BarSeries, from: number, to: number): BarSlot[] {
  assertBarSeries(series);
  const interval = series.identity.interval;
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from) {
    throw new Error("bar window must be safe nonnegative integers with to >= from");
  }
  if (bucketStart(from, interval) !== from || bucketStart(to, interval) !== to) {
    throw new Error("bar window must be aligned to the " + interval + " interval");
  }
  const size = INTERVAL_SECONDS[interval];
  if ((to - from) / size > MAX_BAR_SLOTS) {
    throw new Error("bar window exceeds " + MAX_BAR_SLOTS + " slots");
  }

  const slots: BarSlot[] = [];
  let next = 0;
  while (next < series.bars.length && series.bars[next]!.time < from) next += 1;
  for (let time = from; time < to; time += size) {
    const bar = series.bars[next];
    if (bar !== undefined && bar.time === time) {
      slots.push({ time, status: "observed", bar: { ...bar } });
      next += 1;
    } else {
      slots.push({ time, status: "missing" });
    }
  }
  return slots;
}
