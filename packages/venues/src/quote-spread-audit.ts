import { checkFee, type FeeCheck } from "./attribution.js";
import { SOL_USDC_VENUES, spreadBps, summarizeQuotes, type ChainQuote } from "./chain-prices.js";

/**
 * Can these SOL/USDC venue quotes be compared and routed on? A fail-closed spread audit.
 *
 * chain-prices reads one pair from four pools, and spreadBps measures how far they disagree. A
 * bare spread hides the cause. A venue may be old, read from another pool, far off the others,
 * or routed through a fee attribution the venue cannot honour. This step answers each of these
 * per quote, before it reports any spread:
 *
 * 1. Identity: the quote names one of SOL_USDC_VENUES and carries that venue's pool.
 * 2. Shape: the price is a finite number above zero; observedAtMs is a safe integer.
 * 3. Freshness: the quote is at most maxAgeMs old and not stamped after nowMs itself.
 * 4. Fee attribution: checkFee accepts the requested fee on the stated attribution venue. An
 *    undeclared venue is refused even at 0 bps: an unknown mechanism is not a zero fee.
 * 5. Agreement: quotes that pass 1-4 are measured against their median. A quote further away
 *    than maxDeviationBps is an outlier. Two quotes that disagree are both outliers, because
 *    nothing says which one is right.
 *
 * Each independent check runs on every quote, so a row lists all its problems, not just one. Only
 * quotes with no problem that are not outliers make the reported spread (summarizeQuotes). A
 * canonical venue that no quote names is missing. Missing, excluded or outlying evidence never
 * reads as agreement. The audit passes only when all four venues are included, each at a Bark
 * fee of 0 bps, and their spread is at most maxSpreadBps.
 *
 * Prices are the IEEE doubles that ChainQuote carries, and the spread is spreadBps's own float
 * rule. This audits mid prices; it is not an executable quote. Nothing here computes a fee beyond
 * checkFee's answer, and nothing here sizes, signs or sends a trade. priceConsensus is the
 * exact integer path for a consensus price.
 */

export type SolUsdcVenue = ChainQuote["venue"];

/** How Bark's fee would attach on a route through this quote: a VENUE_ATTRIBUTION key and a rate. */
export interface QuoteFeeAttribution {
  /** The attribution venue, for example "jupiter" for a route through its referral program. */
  venue: string;
  /** The Bark fee requested on that route, in basis points. 0 (the default profile, F1) attaches none. */
  requestedBps: number;
}

/** One venue's SOL/USDC quote, with when it was observed and how its route would carry Bark's fee. */
export interface VenueQuoteObservation extends ChainQuote {
  /** Unix milliseconds of the observation itself (the read time of the chain slot). */
  observedAtMs: number;
  attribution: QuoteFeeAttribution;
}

export interface QuoteSpreadAuditOptions {
  /** The clock for the freshness check, in Unix milliseconds. */
  nowMs: number;
  /** Oldest accepted quote, in milliseconds. A quote exactly this old is still fresh. */
  maxAgeMs: number;
  /** Largest accepted distance from the median, in basis points. Exactly this far still agrees. */
  maxDeviationBps: number;
  /** Widest spread across the included venues that passes, in basis points. */
  maxSpreadBps: number;
}

/** Why a quote was set aside, in the order that the checks run. */
export type VenueQuoteProblem =
  | "unknown-venue"
  | "pool-mismatch"
  | "invalid-price"
  | "invalid-time"
  | "future-quote"
  | "stale-quote"
  | "invalid-attribution"
  | "fee-refused";

export const VENUE_QUOTE_PROBLEMS: readonly VenueQuoteProblem[] = [
  "unknown-venue",
  "pool-mismatch",
  "invalid-price",
  "invalid-time",
  "future-quote",
  "stale-quote",
  "invalid-attribution",
  "fee-refused",
];

/** Every reason an audit is not a pass, in the fixed order of `flags`. */
export type QuoteSpreadAuditFlag =
  | "missing-venue"
  | VenueQuoteProblem
  | "outlier"
  | "bark-fee-not-zero"
  | "spread-above-limit"
  | "too-few-usable-venues";

export const QUOTE_SPREAD_AUDIT_FLAGS: readonly QuoteSpreadAuditFlag[] = [
  "missing-venue",
  ...VENUE_QUOTE_PROBLEMS,
  "outlier",
  "bark-fee-not-zero",
  "spread-above-limit",
  "too-few-usable-venues",
];

/** checkFee's own answer for one quote's route, kept whole with what it was asked. */
export interface QuoteFeeVerdict {
  via: string;
  requestedBps: number;
  check: FeeCheck;
}

export interface VenueAuditRow {
  venue: string;
  pool: string;
  price: number;
  /** included: in the spread. outlier: passed every check but lies too far from the median. */
  verdict: "included" | "outlier" | "excluded";
  /** Every problem found, in VENUE_QUOTE_PROBLEMS order. Empty unless the verdict is excluded. */
  problems: VenueQuoteProblem[];
  /** `nowMs - observedAtMs`, negative for a future stamp; null when observedAtMs is not a safe integer. */
  ageMs: number | null;
  /** `|price - median| * 10_000 / median`; null for an excluded quote, which never meets the median. */
  deviationBps: number | null;
  /** null only when the attribution is not an object naming a venue (problem invalid-attribution). */
  fee: QuoteFeeVerdict | null;
}

export interface QuoteSpreadSummary {
  low: number;
  high: number;
  spreadBps: number;
  /** The included venue at `low`; on a tie, the first in SOL_USDC_VENUES order. */
  lowVenue: SolUsdcVenue;
  /** The included venue at `high`; on a tie, the first in SOL_USDC_VENUES order. */
  highVenue: SolUsdcVenue;
}

export interface VenueQuoteSpreadAudit {
  /** pass: no flag. insufficient: fewer than two included venues, so no spread. flagged: anything else. */
  status: "pass" | "flagged" | "insufficient";
  /** Each reason once, in QUOTE_SPREAD_AUDIT_FLAGS order; empty exactly when the status is pass. */
  flags: QuoteSpreadAuditFlag[];
  /** One row per input quote, in input order. */
  rows: VenueAuditRow[];
  /** Canonical venues that no quote names, in SOL_USDC_VENUES order. */
  missing: SolUsdcVenue[];
  /** How many quotes made the spread. */
  included: number;
  /** The median price of the quotes that passed checks 1-4; null when none did. */
  medianPrice: number | null;
  /** spreadBps over the quotes that passed checks 1-4, outliers included; null below two. */
  candidateSpreadBps: number | null;
  /** summarizeQuotes over the included quotes, with the venues at each end; null below two. */
  spread: QuoteSpreadSummary | null;
}

function checkOptions(options: QuoteSpreadAuditOptions): void {
  if (typeof options !== "object" || options === null) throw new RangeError("options must be an object");
  if (!Number.isSafeInteger(options.nowMs)) throw new RangeError("nowMs must be a safe integer");
  if (!Number.isSafeInteger(options.maxAgeMs) || options.maxAgeMs < 0) {
    throw new RangeError("maxAgeMs must be a non-negative safe integer");
  }
  for (const name of ["maxDeviationBps", "maxSpreadBps"] as const) {
    const value = options[name];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw new RangeError(name + " must be a finite number of basis points, at least 0");
    }
  }
}

function canonicalPool(venue: string): string | undefined {
  return SOL_USDC_VENUES.find((entry) => entry.venue === venue)?.pool;
}

/** Median of prices sorted ascending. The midpoint is `a + (b - a) / 2`, which cannot overflow. */
function medianOf(sorted: readonly number[]): number {
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle]!;
  if (sorted.length % 2 === 1) return upper;
  const lower = sorted[middle - 1]!;
  return lower + (upper - lower) / 2;
}

/**
 * Audits SOL/USDC quotes from the SOL_USDC_VENUES pools: who is missing, stale or off, whether each
 * route's fee attribution holds, and the spread across the quotes that survive.
 *
 * Refuses (RangeError) only input it cannot report on: a non-array, an element that is not an
 * object with a string venue, a repeated venue, or an invalid option. A bad price, time, pool,
 * venue or fee is a problem on its row, never a throw.
 */
export function summarizeVenueQuoteSpreadAudit(
  quotes: readonly VenueQuoteObservation[],
  options: QuoteSpreadAuditOptions,
): VenueQuoteSpreadAudit {
  if (!Array.isArray(quotes)) throw new RangeError("quotes must be an array");
  checkOptions(options);
  const { nowMs, maxAgeMs, maxDeviationBps, maxSpreadBps } = options;

  const seen: Record<string, true | undefined> = Object.create(null);
  for (const quote of quotes) {
    if (typeof quote !== "object" || quote === null || typeof quote.venue !== "string") {
      throw new RangeError("every quote must be an object with a string venue");
    }
    if (seen[quote.venue]) throw new RangeError("venue " + quote.venue + " appears twice: each venue counts once");
    seen[quote.venue] = true;
  }

  const audited = quotes.map((quote) => {
    const problems: VenueQuoteProblem[] = [];
    const pool = canonicalPool(quote.venue);
    if (pool === undefined) problems.push("unknown-venue");
    else if (quote.pool !== pool) problems.push("pool-mismatch");
    if (typeof quote.price !== "number" || !Number.isFinite(quote.price) || quote.price <= 0) problems.push("invalid-price");
    const ageMs = Number.isSafeInteger(quote.observedAtMs) ? nowMs - quote.observedAtMs : null;
    if (ageMs === null) problems.push("invalid-time");
    else if (ageMs < 0) problems.push("future-quote");
    else if (ageMs > maxAgeMs) problems.push("stale-quote");
    const attribution: unknown = quote.attribution;
    let fee: QuoteFeeVerdict | null = null;
    if (typeof attribution !== "object" || attribution === null || typeof (attribution as QuoteFeeAttribution).venue !== "string") {
      problems.push("invalid-attribution");
    } else {
      const { venue: via, requestedBps } = attribution as QuoteFeeAttribution;
      fee = { via, requestedBps, check: checkFee(via, requestedBps) };
      if (!fee.check.ok) problems.push("fee-refused");
    }
    return { quote, problems, ageMs, fee };
  });

  const candidates = audited.filter((entry) => entry.problems.length === 0);
  const sorted = candidates.map((entry) => entry.quote.price).sort((a, b) => a - b);
  const medianPrice = sorted.length > 0 ? medianOf(sorted) : null;

  const rows = audited.map(({ quote, problems, ageMs, fee }): VenueAuditRow => {
    const base = { venue: quote.venue, pool: quote.pool, price: quote.price, problems, ageMs, fee };
    if (problems.length > 0 || medianPrice === null) return { ...base, verdict: "excluded", deviationBps: null };
    const deviationBps = (Math.abs(quote.price - medianPrice) * 10_000) / medianPrice;
    // The test asks "within the limit?", so a NaN distance falls to outlier and never agrees.
    const verdict = deviationBps <= maxDeviationBps ? "included" : "outlier";
    return { ...base, verdict, deviationBps };
  });

  const includedRows = rows.filter((row) => row.verdict === "included");
  let spread: QuoteSpreadSummary | null = null;
  if (includedRows.length >= 2) {
    const summary = summarizeQuotes(includedRows.map((row) => ({ venue: row.venue as SolUsdcVenue, pool: row.pool, price: row.price })));
    // Included rows always name a canonical venue, so this lists each of them once, in canonical order.
    const canonicalOrder = SOL_USDC_VENUES.flatMap((entry) => includedRows.filter((row) => row.venue === entry.venue));
    const venueAt = (price: number): SolUsdcVenue => canonicalOrder.find((row) => row.price === price)!.venue as SolUsdcVenue;
    spread = { ...summary, lowVenue: venueAt(summary.low), highVenue: venueAt(summary.high) };
  }

  const missing = SOL_USDC_VENUES.filter((entry) => !seen[entry.venue]).map((entry) => entry.venue);
  const raised: Partial<Record<QuoteSpreadAuditFlag, true>> = {};
  if (missing.length > 0) raised["missing-venue"] = true;
  for (const row of rows) {
    for (const problem of row.problems) raised[problem] = true;
    if (row.verdict === "outlier") raised.outlier = true;
    if (row.fee !== null && row.fee.check.ok && row.fee.requestedBps > 0) raised["bark-fee-not-zero"] = true;
  }
  if (spread !== null && !(spread.spreadBps <= maxSpreadBps)) raised["spread-above-limit"] = true;
  if (spread === null) raised["too-few-usable-venues"] = true;
  const flags = QUOTE_SPREAD_AUDIT_FLAGS.filter((flag) => raised[flag] === true);

  return {
    status: spread === null ? "insufficient" : flags.length === 0 ? "pass" : "flagged",
    flags,
    rows,
    missing,
    included: includedRows.length,
    medianPrice,
    candidateSpreadBps: sorted.length >= 2 ? spreadBps(sorted) : null,
    spread,
  };
}
