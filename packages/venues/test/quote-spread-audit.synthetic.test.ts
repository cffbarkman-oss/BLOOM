import assert from "node:assert/strict";
import { test } from "node:test";
import { SOL_USDC_VENUES } from "../src/chain-prices.js";
import {
  QUOTE_SPREAD_AUDIT_FLAGS,
  summarizeVenueQuoteSpreadAudit,
  VENUE_QUOTE_PROBLEMS,
  type QuoteFeeVerdict,
  type QuoteSpreadAuditOptions,
  type SolUsdcVenue,
  type VenueAuditRow,
  type VenueQuoteObservation,
  type VenueQuoteSpreadAudit,
} from "../src/quote-spread-audit.js";

// SYNTHETIC only. The pools are the canonical SOL_USDC_VENUES entries, imported and never fetched; every
// price, time and fee is made up. Prices sit on a 1/2^n grid around 128, so each expected basis-point value
// below is exact in IEEE doubles and worked by hand in a comment. No key, no signing, no network.

const POOL = Object.fromEntries(SOL_USDC_VENUES.map((entry) => [entry.venue, entry.pool])) as Record<SolUsdcVenue, string>;
const [AMM, CLMM, ORCA, DLMM] = SOL_USDC_VENUES.map((entry) => entry.venue) as [SolUsdcVenue, SolUsdcVenue, SolUsdcVenue, SolUsdcVenue];
const NOW = 1_800_000_000_000;
const OPTIONS: QuoteSpreadAuditOptions = { nowMs: NOW, maxAgeMs: 30_000, maxDeviationBps: 50, maxSpreadBps: 100 };
const ZERO_FEE_OK: QuoteFeeVerdict = { via: "jupiter", requestedBps: 0, check: { ok: true, netBps: 0 } };

function quote(venue: SolUsdcVenue, price: number, extra: Partial<VenueQuoteObservation> = {}): VenueQuoteObservation {
  return { venue, pool: POOL[venue], price, observedAtMs: NOW - 1_000, attribution: { venue: "jupiter", requestedBps: 0 }, ...extra };
}

/** The four canonical venues in canonical order, at the given prices. */
function fourVenues(prices: readonly [number, number, number, number]): VenueQuoteObservation[] {
  return [quote(AMM, prices[0]), quote(CLMM, prices[1]), quote(ORCA, prices[2]), quote(DLMM, prices[3])];
}

function includedRow(venue: SolUsdcVenue, price: number, deviationBps: number): VenueAuditRow {
  return { venue, pool: POOL[venue], price, verdict: "included", problems: [], ageMs: 1_000, deviationBps, fee: ZERO_FEE_OK };
}

function rowOf(audit: VenueQuoteSpreadAudit, venue: string): VenueAuditRow {
  const found = audit.rows.find((row) => row.venue === venue);
  assert.ok(found, "no row for " + venue);
  return found;
}

test("tight spread: all four venues at 0 bps pass; the whole audit is pinned", () => {
  // Sorted 128, 128, 128, 128.125: the median is 128. The AMM lies 0.125 * 10,000 / 128 = 9.765625 bps
  // off the median; the spread is (0.125 / 128) * 10,000 = 9.765625 bps. Low is the first venue at 128 (CLMM).
  const audit = summarizeVenueQuoteSpreadAudit(fourVenues([128.125, 128, 128, 128]), OPTIONS);
  assert.deepEqual(audit, {
    status: "pass",
    flags: [],
    rows: [includedRow(AMM, 128.125, 9.765625), includedRow(CLMM, 128, 0), includedRow(ORCA, 128, 0), includedRow(DLMM, 128, 0)],
    missing: [],
    included: 4,
    medianPrice: 128,
    candidateSpreadBps: 9.765625,
    spread: { low: 128, high: 128.125, spreadBps: 9.765625, lowVenue: CLMM, highVenue: AMM },
  });
});

test("single venue: there is no spread, the audit is insufficient and names the three missing venues", () => {
  const one = summarizeVenueQuoteSpreadAudit([quote(ORCA, 128)], OPTIONS);
  assert.deepEqual(one, {
    status: "insufficient",
    flags: ["missing-venue", "too-few-usable-venues"],
    rows: [includedRow(ORCA, 128, 0)],
    missing: [AMM, CLMM, DLMM],
    included: 1,
    medianPrice: 128,
    candidateSpreadBps: null,
    spread: null,
  });
  // No quotes at all gives the same verdict with nothing measured: never a pass, never a throw.
  const none = summarizeVenueQuoteSpreadAudit([], OPTIONS);
  assert.equal(none.status, "insufficient");
  assert.deepEqual(none.flags, ["missing-venue", "too-few-usable-venues"]);
  assert.deepEqual(none.missing, [AMM, CLMM, ORCA, DLMM]);
  assert.equal(none.medianPrice, null);
  assert.equal(none.included, 0);
});

test("wide spread: the outlier is flagged and set aside; then the spread is measured without it", () => {
  // Median 128; the DLMM at 132 is 4 * 10,000 / 128 = 312.5 bps off, past the 50 bps limit.
  // The candidate spread keeps it: (4 / 128) * 10,000 = 312.5. The reported spread drops it: 0.
  const audit = summarizeVenueQuoteSpreadAudit(fourVenues([128, 128, 128, 132]), OPTIONS);
  assert.equal(audit.status, "flagged");
  assert.deepEqual(audit.flags, ["outlier"]);
  assert.deepEqual(rowOf(audit, DLMM), { ...includedRow(DLMM, 132, 312.5), verdict: "outlier" });
  assert.equal(audit.included, 3);
  assert.equal(audit.candidateSpreadBps, 312.5);
  assert.deepEqual(audit.spread, { low: 128, high: 128, spreadBps: 0, lowVenue: AMM, highVenue: AMM });

  // A low outlier: 120 sits 625 bps (8 * 10,000 / 128) under the median of 128.
  const low = summarizeVenueQuoteSpreadAudit(fourVenues([120, 128, 128, 128.125]), OPTIONS);
  assert.equal(rowOf(low, AMM).verdict, "outlier");
  assert.equal(rowOf(low, AMM).deviationBps, 625);
  assert.deepEqual(low.spread, { low: 128, high: 128.125, spreadBps: 9.765625, lowVenue: CLMM, highVenue: DLMM });
  // (128.125 - 120) / 120 * 10,000 = 677.083... bps, every candidate counted.
  assert.ok(low.candidateSpreadBps! > 677.08 && low.candidateSpreadBps! < 677.09);
});

test("deviation limit is inclusive: 9.765625 bps at a 9.765625 limit agrees, at 9.765624 it is an outlier", () => {
  const prices = [128.125, 128, 128, 128] as const;
  const atLimit = summarizeVenueQuoteSpreadAudit(fourVenues(prices), { ...OPTIONS, maxDeviationBps: 9.765625 });
  assert.equal(atLimit.status, "pass");
  assert.equal(rowOf(atLimit, AMM).verdict, "included");

  const past = summarizeVenueQuoteSpreadAudit(fourVenues(prices), { ...OPTIONS, maxDeviationBps: 9.765624 });
  assert.equal(past.status, "flagged");
  assert.deepEqual(past.flags, ["outlier"]);
  assert.equal(rowOf(past, AMM).verdict, "outlier");
  assert.equal(past.included, 3);
  assert.deepEqual(past.spread, { low: 128, high: 128, spreadBps: 0, lowVenue: CLMM, highVenue: CLMM });
});

test("two venues that disagree are both outliers: no midpoint is picked as the truth", () => {
  // The midpoint of 128 and 132 is 130, and each lies 2 * 10,000 / 130 = 153.8 bps away.
  const pair = summarizeVenueQuoteSpreadAudit([quote(AMM, 128), quote(CLMM, 132)], OPTIONS);
  assert.equal(pair.status, "insufficient");
  assert.deepEqual(pair.flags, ["missing-venue", "outlier", "too-few-usable-venues"]);
  assert.deepEqual(pair.rows.map((row) => row.verdict), ["outlier", "outlier"]);
  assert.equal(pair.medianPrice, 130);
  assert.equal(pair.candidateSpreadBps, 312.5);
  assert.equal(pair.spread, null);

  // A two-against-two split across all four venues has no majority either: all four are outliers.
  const split = summarizeVenueQuoteSpreadAudit(fourVenues([128, 128, 132, 132]), OPTIONS);
  assert.equal(split.status, "insufficient");
  assert.deepEqual(split.flags, ["outlier", "too-few-usable-venues"]);
  assert.equal(split.included, 0);
  assert.deepEqual(split.missing, []);
});

test("invalid fee attribution: each refusal by checkFee excludes the quote, whatever its price", () => {
  const refusals: [VenueQuoteObservation["attribution"], RegExp][] = [
    [{ venue: "pumpfun", requestedBps: 10 }, /no attribution field/],
    // An undeclared mechanism is unknown, not free: refused even at 0 bps.
    [{ venue: "raydium-amm-v4", requestedBps: 0 }, /no declared attribution mechanism/],
    [{ venue: "toString", requestedBps: 0 }, /no declared attribution mechanism/],
    [{ venue: "jupiter", requestedBps: 300 }, /50-255 bps, not 300/],
    [{ venue: "jupiter", requestedBps: 2.5 }, /non-negative integer/],
    [{ venue: "jupiter", requestedBps: -1 }, /non-negative integer/],
    [{ venue: "raydiumLaunchLab", requestedBps: 25 }, /fixed 10 bps/],
  ];
  for (const [attribution, reason] of refusals) {
    // The refused DLMM quote sits at 256, double the rest. Counted, it would move the median and
    // make the candidate spread 10,000 bps. It stays (0.125 / 128) * 10,000 = 9.765625.
    const quotes = [quote(AMM, 128.125), quote(CLMM, 128), quote(ORCA, 128), quote(DLMM, 256, { attribution })];
    const audit = summarizeVenueQuoteSpreadAudit(quotes, OPTIONS);
    const label = attribution.venue + " at " + attribution.requestedBps + " bps";
    assert.equal(audit.status, "flagged", label);
    assert.deepEqual(audit.flags, ["fee-refused"], label);
    const row = rowOf(audit, DLMM);
    assert.equal(row.verdict, "excluded", label);
    assert.deepEqual(row.problems, ["fee-refused"], label);
    assert.equal(row.deviationBps, null, label);
    assert.equal(row.fee?.via, attribution.venue, label);
    const check = row.fee?.check;
    assert.ok(check !== undefined && !check.ok, label);
    assert.match(check.reason, reason, label);
    assert.equal(audit.medianPrice, 128, label);
    assert.equal(audit.candidateSpreadBps, 9.765625, label);
    assert.deepEqual(audit.spread, { low: 128, high: 128.125, spreadBps: 9.765625, lowVenue: CLMM, highVenue: AMM }, label);
  }
});

test("valid non-zero Bark fee: the route stays usable, netBps is reported, bark-fee-not-zero is flagged", () => {
  const quotes = [
    // Jupiter referral at 50 bps keeps 50 - floor(50 * 2,000 / 10,000) = 40 bps after its platform cut.
    quote(AMM, 128, { attribution: { venue: "jupiter", requestedBps: 50 } }),
    // The LaunchLab link pays its one fixed rate of 10 bps.
    quote(CLMM, 128, { attribution: { venue: "raydiumLaunchLab", requestedBps: 10 } }),
    // Zero on a declared vault or builder venue attaches nothing: ok, netBps 0, no flag.
    quote(ORCA, 128, { attribution: { venue: "meteoraDbc", requestedBps: 0 } }),
    quote(DLMM, 128, { attribution: { venue: "velocity", requestedBps: 0 } }),
  ];
  const audit = summarizeVenueQuoteSpreadAudit(quotes, OPTIONS);
  assert.equal(audit.status, "flagged");
  assert.deepEqual(audit.flags, ["bark-fee-not-zero"]);
  assert.equal(audit.included, 4);
  assert.deepEqual(audit.rows.map((row) => row.fee), [
    { via: "jupiter", requestedBps: 50, check: { ok: true, netBps: 40 } },
    { via: "raydiumLaunchLab", requestedBps: 10, check: { ok: true, netBps: 10 } },
    { via: "meteoraDbc", requestedBps: 0, check: { ok: true, netBps: 0 } },
    { via: "velocity", requestedBps: 0, check: { ok: true, netBps: 0 } },
  ]);
  // The same four at 0 bps everywhere pass: only the fee rate differs between the two runs.
  const zero = summarizeVenueQuoteSpreadAudit(fourVenues([128, 128, 128, 128]), OPTIONS);
  assert.equal(zero.status, "pass");
});

test("freshness: exactly maxAgeMs old is fresh, 1 ms older is stale, and a future stamp is excluded", () => {
  const quotes = [
    quote(AMM, 128, { observedAtMs: NOW - 30_000 }),
    // Stale and fee-refused at once: the row lists both problems, in check order.
    quote(CLMM, 512, { observedAtMs: NOW - 30_001, attribution: { venue: "pumpfun", requestedBps: 10 } }),
    quote(ORCA, 64, { observedAtMs: NOW + 1 }),
    // Stamped at nowMs itself: age 0 is fresh, not future.
    quote(DLMM, 128.125, { observedAtMs: NOW }),
  ];
  const audit = summarizeVenueQuoteSpreadAudit(quotes, OPTIONS);
  assert.deepEqual(audit.flags, ["future-quote", "stale-quote", "fee-refused"]);
  assert.equal(audit.status, "flagged");
  assert.deepEqual(audit.rows.map((row) => [row.venue, row.verdict, row.ageMs, row.problems]), [
    [AMM, "included", 30_000, []],
    [CLMM, "excluded", 30_001, ["stale-quote", "fee-refused"]],
    [ORCA, "excluded", -1, ["future-quote"]],
    [DLMM, "included", 0, []],
  ]);
  // Neither the stale 512 nor the future 64 reaches the median: the midpoint of 128 and 128.125 does.
  assert.equal(audit.medianPrice, 128.0625);
  assert.deepEqual(audit.spread, { low: 128, high: 128.125, spreadBps: 9.765625, lowVenue: AMM, highVenue: DLMM });
});

test("identity: another venue's pool or an unknown venue is excluded, and an absent venue is named missing", () => {
  const quotes = [
    // The AMM row carries the CLMM pool: a different pool, so not the AMM's SOL/USDC read.
    { ...quote(AMM, 128), pool: POOL[CLMM] },
    // An unknown venue never fills the CLMM gap, whatever pool it names here.
    { ...quote(AMM, 128), venue: "phoenix", pool: POOL[CLMM] } as unknown as VenueQuoteObservation,
    quote(ORCA, 128),
    quote(DLMM, 128),
  ];
  const audit = summarizeVenueQuoteSpreadAudit(quotes, OPTIONS);
  assert.equal(audit.status, "flagged");
  assert.deepEqual(audit.flags, ["missing-venue", "unknown-venue", "pool-mismatch"]);
  assert.deepEqual(audit.missing, [CLMM]);
  assert.deepEqual(audit.rows.map((row) => [row.venue, row.verdict, row.problems]), [
    [AMM, "excluded", ["pool-mismatch"]],
    ["phoenix", "excluded", ["unknown-venue"]],
    [ORCA, "included", []],
    [DLMM, "included", []],
  ]);
  assert.equal(audit.included, 2);
  assert.deepEqual(audit.spread, { low: 128, high: 128, spreadBps: 0, lowVenue: ORCA, highVenue: ORCA });
});

test("malformed fields become row problems, not throws, and nothing malformed gets measured at all", () => {
  const quotes = [
    quote(AMM, Number.NaN),
    { ...quote(CLMM, 128), price: "128", observedAtMs: 1.5 } as unknown as VenueQuoteObservation,
    { ...quote(ORCA, 0), attribution: null } as unknown as VenueQuoteObservation,
    { ...quote(DLMM, Number.POSITIVE_INFINITY), attribution: { venue: 7, requestedBps: 0 } } as unknown as VenueQuoteObservation,
  ];
  const audit = summarizeVenueQuoteSpreadAudit(quotes, OPTIONS);
  assert.equal(audit.status, "insufficient");
  assert.deepEqual(audit.flags, ["invalid-price", "invalid-time", "invalid-attribution", "too-few-usable-venues"]);
  assert.deepEqual(audit.rows.map((row) => [row.verdict, row.problems, row.ageMs, row.fee === null]), [
    ["excluded", ["invalid-price"], 1_000, false],
    ["excluded", ["invalid-price", "invalid-time"], null, false],
    ["excluded", ["invalid-price", "invalid-attribution"], 1_000, true],
    ["excluded", ["invalid-price", "invalid-attribution"], 1_000, true],
  ]);
  assert.equal(audit.medianPrice, null);
  assert.equal(audit.candidateSpreadBps, null);
  assert.equal(audit.spread, null);
  // A negative price is refused the same way.
  const negative = summarizeVenueQuoteSpreadAudit([quote(AMM, -128), quote(CLMM, 128)], OPTIONS);
  assert.deepEqual(rowOf(negative, AMM).problems, ["invalid-price"]);
});

test("spread limit is inclusive: 9.765625 bps passes at a 9.765625 limit, but it is flagged at 9.765624", () => {
  const prices = [128.125, 128, 128, 128] as const;
  const atLimit = summarizeVenueQuoteSpreadAudit(fourVenues(prices), { ...OPTIONS, maxSpreadBps: 9.765625 });
  assert.equal(atLimit.status, "pass");
  assert.deepEqual(atLimit.flags, []);

  const over = summarizeVenueQuoteSpreadAudit(fourVenues(prices), { ...OPTIONS, maxSpreadBps: 9.765624 });
  assert.equal(over.status, "flagged");
  assert.deepEqual(over.flags, ["spread-above-limit"]);
  assert.equal(over.included, 4);
  assert.equal(over.spread?.spreadBps, 9.765625);
});

test("refuses input it cannot report on: duplicates, non-arrays, broken elements and bad options", () => {
  const audit = (quotes: unknown, options: unknown = OPTIONS) => () =>
    summarizeVenueQuoteSpreadAudit(quotes as VenueQuoteObservation[], options as QuoteSpreadAuditOptions);
  assert.throws(audit([quote(AMM, 128), quote(CLMM, 128), quote(AMM, 129)]), { name: "RangeError", message: /raydium-amm-v4 appears twice/ });
  assert.throws(audit("not quotes"), { name: "RangeError", message: /must be an array/ });
  assert.throws(audit([quote(AMM, 128), null]), { name: "RangeError", message: /string venue/ });
  assert.throws(audit([{ price: 128 }]), { name: "RangeError", message: /string venue/ });
  const badOptions: [unknown, RegExp][] = [
    [null, /options must be an object/],
    [{ ...OPTIONS, nowMs: 1.5 }, /nowMs/],
    [{ ...OPTIONS, maxAgeMs: -1 }, /maxAgeMs/],
    [{ ...OPTIONS, maxAgeMs: 0.5 }, /maxAgeMs/],
    [{ ...OPTIONS, maxDeviationBps: Number.NaN }, /maxDeviationBps/],
    [{ ...OPTIONS, maxDeviationBps: -1 }, /maxDeviationBps/],
    [{ ...OPTIONS, maxSpreadBps: Number.POSITIVE_INFINITY }, /maxSpreadBps/],
    [{ ...OPTIONS, maxSpreadBps: "100" }, /maxSpreadBps/],
  ];
  for (const [options, message] of badOptions) {
    assert.throws(audit(fourVenues([128, 128, 128, 128]), options), { name: "RangeError", message });
  }
});

test("pure and deterministic: input untouched, repeat calls equal, rows in input order, ties by canonical order", () => {
  // Input in reverse canonical order. Low is 128 on three venues; the tie goes to the CLMM, the first
  // of them in SOL_USDC_VENUES order, not to the DLMM that comes first in the input.
  const quotes = fourVenues([128.125, 128, 128, 128]).reverse();
  const before = structuredClone(quotes);
  const first = summarizeVenueQuoteSpreadAudit(quotes, OPTIONS);
  const second = summarizeVenueQuoteSpreadAudit(quotes, OPTIONS);
  assert.deepEqual(quotes, before);
  assert.deepEqual(first, second);
  assert.deepEqual(first.rows.map((row) => row.venue), [DLMM, ORCA, CLMM, AMM]);
  assert.equal(first.spread?.lowVenue, CLMM);
  assert.equal(first.spread?.highVenue, AMM);
  // The fixed flag order lists every row problem once, ahead of the audit-level flags.
  assert.deepEqual(QUOTE_SPREAD_AUDIT_FLAGS, ["missing-venue", ...VENUE_QUOTE_PROBLEMS, "outlier", "bark-fee-not-zero", "spread-above-limit", "too-few-usable-venues"]);
  assert.equal(new Set(QUOTE_SPREAD_AUDIT_FLAGS).size, QUOTE_SPREAD_AUDIT_FLAGS.length);
});

test("extreme magnitudes fail closed: the median of two huge prices stays finite, and both prices are outliers", () => {
  // A naive (a + b) / 2 overflows to Infinity here. a + (b - a) / 2 stays finite; the distance from
  // it overflows to Infinity bps, so it exceeds any finite limit.
  const huge = summarizeVenueQuoteSpreadAudit([quote(AMM, 1e308), quote(CLMM, 1.7e308)], OPTIONS);
  assert.ok(Number.isFinite(huge.medianPrice!));
  assert.ok(huge.medianPrice! > 1e308 && huge.medianPrice! < 1.7e308);
  assert.deepEqual(huge.rows.map((row) => [row.verdict, row.deviationBps]), [
    ["outlier", Number.POSITIVE_INFINITY],
    ["outlier", Number.POSITIVE_INFINITY],
  ]);
  assert.equal(huge.status, "insufficient");
  // Four equal huge prices agree exactly and pass.
  const equal = summarizeVenueQuoteSpreadAudit(fourVenues([1.7e308, 1.7e308, 1.7e308, 1.7e308]), OPTIONS);
  assert.equal(equal.status, "pass");
  assert.equal(equal.spread?.spreadBps, 0);
});
