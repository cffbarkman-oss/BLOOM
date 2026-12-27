/**
 * Reporting-only reference analytics for complete, explicitly denominated simulated fill histories.
 * These are not settlement, accounting, reconciliation, entitlement or live PnL authorities.
 */
import type { Fill } from "./pnl.js";

/** A caller-supplied append sequence establishes order, including equal timestamps. */
export interface ReportingFill extends Fill {
  readonly quoteMint: string;
  /** Decimal precision, or null when unresolved. A known native SOL mint establishes 9. */
  readonly quoteDecimals: number | null;
  readonly sequence: number;
}

export interface Rational {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export type ReportingResult<T> =
  | { readonly purpose: "reporting-only"; readonly status: "observed"; readonly value: T }
  | { readonly purpose: "reporting-only"; readonly status: "unavailable"; readonly reason: string };

interface ReportingDenomination {
  readonly purpose: "reporting-only";
  readonly wallet: string;
  readonly mint: string;
  readonly quoteMint: string;
  readonly quoteDecimals: number | null;
}

export interface WeightedAveragePosition extends ReportingDenomination {
  readonly baseHeld: bigint;
  /** Remaining quote cost, exactly represented (possibly fractional base units of the quote). */
  readonly costBasis: Rational;
  /** Quote base units per held base unit; null when nothing is held. */
  readonly averageCost: Rational | null;
  readonly releasedCost: Rational;
  readonly realizedPnl: Rational;
}

export interface RoundTrip {
  readonly purpose: "reporting-only";
  readonly buyId: string;
  readonly sellId: string;
  readonly baseSize: bigint;
  readonly quoteCost: Rational;
  readonly quoteProceeds: Rational;
  readonly realizedPnl: Rational;
}

export interface OpenLot {
  readonly purpose: "reporting-only";
  readonly buyId: string;
  readonly baseSize: bigint;
  readonly quoteCost: Rational;
}

export interface RoundTripPosition extends ReportingDenomination {
  /** One match per FIFO buy/sell pairing, including partial matches; not flat-to-flat cycles. */
  readonly matches: readonly RoundTrip[];
  readonly openLots: readonly OpenLot[];
}

function gcd(a: bigint, b: bigint): bigint {
  if (a < 0n) a = -a;
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

function rational(numerator: bigint, denominator = 1n): Rational {
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function add(a: Rational, b: Rational): Rational {
  const common = gcd(a.denominator, b.denominator);
  return rational(a.numerator * (b.denominator / common) + b.numerator * (a.denominator / common),
    a.denominator * (b.denominator / common));
}

function subtract(a: Rational, b: Rational): Rational {
  return add(a, { numerator: -b.numerator, denominator: b.denominator });
}

function proportion(value: Rational, size: bigint, total: bigint): Rational {
  return rational(value.numerator * size, value.denominator * total);
}

/**
 * `value * part / whole` in lowest terms, exactly as `proportion` returns it, for a value already
 * in lowest terms and positive part and whole. With p/q the reduced part/whole, only q can still
 * share a factor with the numerator and only p with the denominator, so both common divisors are
 * found against the small base amounts and never between two long numbers.
 */
function scaled(value: Rational, part: bigint, whole: bigint): Rational {
  const common = gcd(part, whole);
  const p = part / common;
  const q = whole / common;
  const left = gcd(q, value.numerator % q);
  const right = gcd(p, value.denominator % p);
  return {
    numerator: (value.numerator / left) * (p / right),
    denominator: (value.denominator / right) * (q / left),
  };
}

export type ReportingRounding = "floor" | "ceil" | "toward-zero" | "half-even";

/** Display-only rounding to an integer; never used to calculate the reporting basis or matches. */
export function roundReportingRatio(value: Rational, mode: ReportingRounding): bigint {
  if (typeof value?.numerator !== "bigint" || typeof value.denominator !== "bigint" || value.denominator <= 0n) {
    throw new TypeError("Expected a rational with positive denominator");
  }
  const { numerator, denominator } = value;
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  switch (mode) {
    case "floor": return remainder < 0n ? quotient - 1n : quotient;
    case "ceil": return remainder > 0n ? quotient + 1n : quotient;
    case "toward-zero": return quotient;
    case "half-even": {
      const twice = (remainder < 0n ? -remainder : remainder) * 2n;
      return twice < denominator || (twice === denominator && quotient % 2n === 0n)
        ? quotient : quotient + (numerator < 0n ? -1n : 1n);
    }
    default: throw new TypeError("Explicit reporting rounding mode required");
  }
}

function observed<T>(value: T): ReportingResult<T> {
  return { purpose: "reporting-only", status: "observed", value };
}

function unavailable(reason: string): ReportingResult<never> {
  return { purpose: "reporting-only", status: "unavailable", reason };
}

interface Group {
  denomination: ReportingDenomination;
  fills: ReportingFill[];
  sequences: Set<number>;
  ids: Set<string>;
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function textOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// The same conservative identity/precision rule as prompt 21. No missing-mint SOL default,
// cross-quote conversion or assumption of precision for other mints. Keep pnl standalone.
const NATIVE_SOL_MINT = "So11111111111111111111111111111111111111112";

function groups(fills: readonly ReportingFill[]): ReportingResult<readonly Group[]> {
  if (!Array.isArray(fills)) throw new TypeError("Expected complete reporting fill history");
  const byKey = new Map<string, Group>();
  for (const fill of fills) {
    if (fill == null || !nonempty(fill.wallet) || !nonempty(fill.mint) || !nonempty(fill.id) ||
        (fill.side !== "buy" && fill.side !== "sell") ||
        typeof fill.baseSize !== "bigint" || fill.baseSize <= 0n ||
        typeof fill.quoteSize !== "bigint" || fill.quoteSize < 0n ||
        !Number.isFinite(fill.at) || fill.at < 0 ||
        !Number.isSafeInteger(fill.sequence) || fill.sequence < 0) {
      throw new TypeError("Invalid reporting fill");
    }
    const { wallet, mint, quoteMint } = fill;
    if (!nonempty(quoteMint) || quoteMint.trim() !== quoteMint || quoteMint === "unknown") {
      return unavailable("unknown-quote-denomination");
    }
    const quoteDecimals = fill.quoteDecimals ?? (quoteMint === NATIVE_SOL_MINT ? 9 : null);
    if ((quoteDecimals !== null && (!Number.isInteger(quoteDecimals) || quoteDecimals < 0 || quoteDecimals > 255)) ||
        (quoteMint === NATIVE_SOL_MINT && quoteDecimals !== 9)) {
      return unavailable("invalid-quote-precision");
    }
    const key = JSON.stringify([wallet, mint, quoteMint]);
    let group = byKey.get(key);
    if (group === undefined) {
      group = {
        denomination: { purpose: "reporting-only", wallet, mint, quoteMint, quoteDecimals },
        fills: [], sequences: new Set(), ids: new Set(),
      };
      byKey.set(key, group);
    } else if (group.denomination.quoteDecimals !== quoteDecimals) {
      return unavailable("conflicting-quote-precision");
    }
    if (group.sequences.has(fill.sequence) || group.ids.has(fill.id)) {
      return unavailable("ambiguous-fill-history");
    }
    group.sequences.add(fill.sequence);
    group.ids.add(fill.id);
    group.fills.push(fill);
  }
  const sorted = [...byKey.values()].sort((a, b) =>
    textOrder(a.denomination.wallet, b.denomination.wallet)
    || textOrder(a.denomination.mint, b.denomination.mint)
    || textOrder(a.denomination.quoteMint, b.denomination.quoteMint));
  for (const group of sorted) {
    group.fills.sort((a, b) => a.sequence - b.sequence);
    for (let index = 1; index < group.fills.length; index += 1) {
      if (group.fills[index]!.at < group.fills[index - 1]!.at) {
        return unavailable("ambiguous-fill-history");
      }
    }
  }
  return observed(sorted);
}

/**
 * Moving weighted-average cost for reporting only. A sale releases the exact ratio of
 * currently held quote cost. Histories with missing denomination or unmatched sells cannot
 * establish the basis: report unavailable rather than inventing or dropping the missing cost.
 */
export function weightedAverageCost(fills: readonly ReportingFill[]): ReportingResult<readonly WeightedAveragePosition[]> {
  const grouped = groups(fills);
  if (grouped.status === "unavailable") return grouped;
  const positions: WeightedAveragePosition[] = [];
  for (const { denomination, fills: history } of grouped.value) {
    let baseHeld = 0n;
    let bought = 0n;
    let sold = 0n;
    // Always in lowest terms: adding a whole amount keeps the denominator, and `scaled` reduces.
    let costBasis: Rational = { numerator: 0n, denominator: 1n };
    for (const fill of history) {
      if (fill.side === "buy") {
        baseHeld += fill.baseSize;
        bought += fill.quoteSize;
        costBasis = {
          numerator: costBasis.numerator + fill.quoteSize * costBasis.denominator,
          denominator: costBasis.denominator,
        };
      } else {
        if (fill.baseSize > baseHeld) return unavailable("incomplete-fill-history");
        const remaining = baseHeld - fill.baseSize;
        sold += fill.quoteSize;
        costBasis = remaining === 0n ? { numerator: 0n, denominator: 1n } : scaled(costBasis, remaining, baseHeld);
        baseHeld = remaining;
      }
    }
    // Every quote unit bought is either still held or released, and realized PnL is what was sold
    // minus what was released. Both differ from the cost basis (up to sign) by a whole number, so
    // its denominator is already their lowest one.
    const { numerator, denominator } = costBasis;
    const releasedCost = { numerator: bought * denominator - numerator, denominator };
    const realizedPnl = { numerator: sold * denominator - releasedCost.numerator, denominator };
    positions.push({
      ...denomination, baseHeld, costBasis, releasedCost, realizedPnl,
      averageCost: baseHeld === 0n ? null : scaled(costBasis, 1n, baseHeld),
    });
  }
  return observed(positions);
}

/**
 * Exact FIFO buy/sell reporting matches and remaining open lots. Cost and proceeds of
 * partial matches retain their rational fractions; there is no per-slice rounding.
 */
export function roundTrips(fills: readonly ReportingFill[]): ReportingResult<readonly RoundTripPosition[]> {
  const grouped = groups(fills);
  if (grouped.status === "unavailable") return grouped;
  const positions: RoundTripPosition[] = [];
  for (const { denomination, fills: history } of grouped.value) {
    const lots: OpenLot[] = [];
    const matches: RoundTrip[] = [];
    let head = 0;
    let baseHeld = 0n;
    for (const fill of history) {
      if (fill.side === "buy") {
        lots.push({ purpose: "reporting-only", buyId: fill.id, baseSize: fill.baseSize, quoteCost: rational(fill.quoteSize) });
        baseHeld += fill.baseSize;
        continue;
      }
      if (fill.baseSize > baseHeld) return unavailable("incomplete-fill-history");
      baseHeld -= fill.baseSize;
      let remaining = fill.baseSize;
      while (remaining > 0n) {
        const lot = lots[head]!;
        const take = lot.baseSize < remaining ? lot.baseSize : remaining;
        const quoteCost = proportion(lot.quoteCost, take, lot.baseSize);
        const quoteProceeds = rational(fill.quoteSize * take, fill.baseSize);
        matches.push({
          purpose: "reporting-only", buyId: lot.buyId, sellId: fill.id, baseSize: take, quoteCost, quoteProceeds,
          realizedPnl: subtract(quoteProceeds, quoteCost),
        });
        remaining -= take;
        if (take === lot.baseSize) {
          head += 1;
        } else {
          lots[head] = { purpose: "reporting-only", buyId: lot.buyId, baseSize: lot.baseSize - take, quoteCost: subtract(lot.quoteCost, quoteCost) };
        }
      }
    }
    positions.push({ ...denomination, matches, openLots: lots.slice(head) });
  }
  return observed(positions);
}
