import assert from "node:assert/strict";
import { describe, test } from "node:test";
// Everything through the package entry, so the re-exports are exercised too.
import {
  DrawdownInputError, PnlError, PortfolioRiskInputError,
  computePortfolioRiskSnapshot, computePosition, drawdownStats, periodFees, positionFees, realizedPnlByPeriod,
  type DrawdownInputCode, type EquityPoint, type FeeAmount, type FeeFill, type FeeSummary, type PnlPeriod,
  type PnlPeriodReport, type PortfolioRiskInput, type PortfolioRiskInputCode, type PortfolioRiskSnapshot,
} from "../src/index.js";

// Synthetic fills, equity points and reports only: no venues, no keys and no network.
const WALLET = "wallet-1";
const MINT = "mint-1";
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "usdc-synthetic-mint";

const known = (amount: bigint): FeeAmount => ({ status: "known", amount });
const unknown = (reason: string): FeeAmount => ({ status: "unknown", reason });

/** Unix seconds of noon UTC on a January 2026 date. */
function day(date: number): number {
  return Date.UTC(2026, 0, date, 12) / 1000;
}

const JAN_1 = Date.UTC(2026, 0, 1) / 1000;
const JAN_6 = Date.UTC(2026, 0, 6) / 1000;

interface FillSpec {
  readonly quoteMint?: string;
  readonly quoteDecimals?: number;
  readonly network?: FeeAmount;
}

/**
 * One position, quoted in native SOL unless told otherwise. FIFO realizes +200M on 2 January, then -100M
 * on 3 January and +100M on 5 January; 1 and 4 January are flat. Network fees are 5,000 lamports per
 * transaction and priority fees add up to 6,000. Venue fees total 22M and sit inside quoteSize.
 */
function positionFills(spec: FillSpec = {}): FeeFill[] {
  const quote = { quoteMint: spec.quoteMint ?? SOL, quoteDecimals: spec.quoteDecimals ?? 9 };
  const row = (id: string, side: "buy" | "sell", baseSize: bigint, quoteSize: bigint, at: number,
    priority: bigint, venue: bigint, network: FeeAmount = known(5_000n)): FeeFill => ({
    id, wallet: WALLET, mint: MINT, side, baseSize, quoteSize, at, signature: "sig-" + id, ...quote,
    fees: { network, priority: known(priority), venue: known(venue) },
  });
  return [
    row("b1", "buy", 10n, 1_000_000_000n, day(1), 1_000n, 10_000_000n),
    row("s1", "sell", 4n, 600_000_000n, day(2), 2_000n, 6_000_000n),
    row("s2", "sell", 3n, 200_000_000n, day(3), 0n, 2_000_000n, spec.network ?? known(5_000n)),
    row("s3", "sell", 3n, 400_000_000n, day(5), 3_000n, 4_000_000n),
  ];
}

function dailyReport(fills: FeeFill[]): PnlPeriodReport {
  return realizedPnlByPeriod(fills, WALLET, MINT, { timeZone: "UTC", unit: "day", from: JAN_1, to: JAN_6 });
}

const p = (atMs: number, equity: bigint): EquityPoint => ({ atMs, equity });

/**
 * Three drawdowns: 100 to 50 (the largest share at 5,000 bps, recovered), 1,000 to 800 (the largest
 * amount, recovered at equal equity) and 1,500 to 1,400 (667 bps rounded up, open and the longest).
 */
const MULTI = [
  p(0, 100n), p(1_000, 50n), p(2_000, 100n), p(3_000, 1_000n), p(4_000, 800n), p(5_000, 900n),
  p(9_000, 1_000n), p(10_000, 1_500n), p(11_000, 1_400n), p(30_000, 1_450n),
];

type PeriodRow = readonly [label: string, realizedPnl: bigint, oversold?: boolean];

/** A balanced report built by hand: contiguous one-day periods from 1 January 2026. */
function handReport(rows: readonly PeriodRow[], flags: Partial<PnlPeriodReport> = {}): PnlPeriodReport {
  const periods: PnlPeriod[] = rows.map(([label, realizedPnl, oversold], i) => ({
    label, start: JAN_1 + i * 86_400, end: JAN_1 + (i + 1) * 86_400, fills: 1, realizedPnl, oversold: oversold ?? false,
  }));
  let realizedPnl = 0n;
  for (const period of periods) realizedPnl += period.realizedPnl;
  return {
    wallet: WALLET, mint: MINT, timeZone: "UTC", unit: "day", periods, realizedBefore: 0n, realizedAfter: 0n,
    realizedPnl, oversold: false, orderUnknown: false, timestampConflict: false, ...flags,
  };
}

const FLAT = handReport([["2026-01-01", 0n]]);

function snapshot(input: Partial<PortfolioRiskInput>): PortfolioRiskSnapshot {
  return computePortfolioRiskSnapshot({ equity: MULTI, periodReport: FLAT, ...input } as PortfolioRiskInput);
}

function refused(run: () => unknown, code: PortfolioRiskInputCode, index: number | null, message: RegExp): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof PortfolioRiskInputError, String(error));
    assert.ok(error instanceof PnlError);
    assert.equal(error.name, "PnlError");
    assert.equal(error.code, code);
    assert.equal(error.index, index);
    assert.match(error.message, message);
    return true;
  });
}

function refusedEquity(equity: unknown, code: DrawdownInputCode, index: number | null): void {
  assert.throws(() => snapshot({ equity: equity as EquityPoint[] }), (error: unknown) => {
    assert.ok(error instanceof DrawdownInputError, String(error));
    assert.ok(!(error instanceof PortfolioRiskInputError));
    assert.equal(error.code, code);
    assert.equal(error.index, index);
    return true;
  });
}

function text(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) => typeof v === "bigint" ? v.toString() + "n" : v);
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

describe("portfolio risk snapshot", () => {
  test("several drawdowns: largest amount, largest share and longest come from their own episodes", () => {
    const { drawdown } = snapshot({});
    assert.equal(drawdown.status, "drawdown");
    assert.equal(drawdown.points, 10);
    assert.equal(drawdown.episodeCount, 3);
    assert.equal(drawdown.episodes.length, 3);
    assert.equal(drawdown.recoveredCount, 2);
    // 200 out of 1,000 is the largest amount; 50 out of 100 is the largest share.
    assert.equal(drawdown.maxDrawdownAmount, 200n);
    assert.equal(drawdown.maxDrawdownBps, 5_000n);
    assert.equal(drawdown.maxDrawdownBpsUnavailable, null);
    // The open drawdown runs 20 s to the last point, longer than the 6 s of the largest amount.
    assert.equal(drawdown.longestDrawdownMs, 20_000);
    assert.deepEqual(drawdown.episodes.map((episode) => [episode.peakEquity, episode.troughEquity]),
      [[100n, 50n], [1_000n, 800n], [1_500n, 1_400n]]);
    // The snapshot summarizes the report of drawdownStats; it is not a second implementation.
    const report = drawdownStats(MULTI);
    assert.equal(report.status, "drawdown");
    assert.deepEqual(drawdown.episodes, report.episodes);
  });

  test("full recovery closes every drawdown, an unrecovered one stays open to the last point", () => {
    const full = snapshot({ equity: [p(0, 100n), p(1_000, 90n), p(2_000, 100n)] }).drawdown;
    assert.equal(full.episodeCount, 1);
    assert.equal(full.recoveredCount, 1);
    assert.equal(full.openDrawdown, null);
    assert.equal(full.maxDrawdownBps, 1_000n);
    assert.equal(full.longestDrawdownMs, 2_000);

    const open = snapshot({ equity: [p(0, 200n), p(1_000, 150n), p(5_000, 180n)] }).drawdown;
    assert.equal(open.episodeCount, 1);
    assert.equal(open.recoveredCount, 0);
    assert.ok(open.openDrawdown !== null);
    assert.equal(open.openDrawdown.troughEquity, 150n);
    assert.deepEqual(open.openDrawdown.recovery, { status: "not-recovered", asOfMs: 5_000 });
    assert.equal(open.maxDrawdownAmount, 50n);
    assert.equal(open.maxDrawdownBps, 2_500n);
    // The duration to the last point is a lower bound, not a recovery.
    assert.equal(open.longestDrawdownMs, 5_000);

    const multi = snapshot({}).drawdown;
    assert.equal(multi.openDrawdown, multi.episodes[2]);
    assert.equal(multi.openDrawdown?.amount, 100n);
    assert.deepEqual(multi.openDrawdown?.bps, { status: "observed", value: 667n, rounding: "ceil" });
  });

  test("empty and single-point equity are insufficient: null figures and no episodes, never 0%", () => {
    for (const [equity, points] of [[[], 0], [[p(5, 1_000n)], 1]] as const) {
      const { drawdown, realized } = snapshot({ equity });
      assert.deepEqual(drawdown, {
        status: "insufficient", points, episodes: [], episodeCount: 0, recoveredCount: 0, openDrawdown: null,
        maxDrawdownAmount: null, maxDrawdownBps: null, maxDrawdownBpsUnavailable: "insufficient",
        longestDrawdownMs: null,
      });
      // The rest of the snapshot is still built.
      assert.equal(realized.periodCount, 1);
    }
  });

  test("a series that never falls has an observed zero drawdown", () => {
    const { drawdown } = snapshot({ equity: [p(0, 10n), p(1, 10n), p(2, 12n)] });
    assert.equal(drawdown.status, "no-drawdown");
    assert.equal(drawdown.maxDrawdownAmount, 0n);
    assert.equal(drawdown.maxDrawdownBps, 0n);
    assert.equal(drawdown.maxDrawdownBpsUnavailable, null);
    assert.equal(drawdown.longestDrawdownMs, 0);
    assert.equal(drawdown.episodeCount, 0);
  });

  test("a drawdown from a peak at or below zero has an amount and no bps figure", () => {
    const { drawdown } = snapshot({ equity: [p(0, 0n), p(1, -10n), p(2, 5n), p(3, 4n)] });
    assert.equal(drawdown.episodeCount, 2);
    assert.equal(drawdown.maxDrawdownAmount, 10n);
    assert.equal(drawdown.maxDrawdownBps, null);
    assert.equal(drawdown.maxDrawdownBpsUnavailable, "peak-not-positive");
  });

  test("drawdown maths stays exact far beyond 2^53", () => {
    const peak = 2n ** 90n;
    const { drawdown } = snapshot({ equity: [p(0, peak), p(1, peak - 1n), p(2, peak)] });
    assert.equal(drawdown.maxDrawdownAmount, 1n);
    // A one-unit loss rounds up to 1 bps; a float would see no loss at all.
    assert.equal(drawdown.maxDrawdownBps, 1n);
  });

  test("unsorted, repeated or malformed equity is refused with drawdownStats' error", () => {
    refusedEquity([p(2_000, 1n), p(1_000, 2n)], "unordered-timestamps", 1);
    refusedEquity([p(0, 1n), p(1_000, 2n), p(1_000, 3n)], "duplicate-timestamp", 2);
    refusedEquity([p(0, 1n), { atMs: 1, equity: 2 }], "invalid-equity", 1);
    refusedEquity(undefined, "invalid-series", null);
    // The equity series is refused even when the fee summary is valid and matching.
    const feeSummary = positionFees(positionFills(), WALLET, MINT);
    assert.throws(() => snapshot({ equity: [p(9, 1n), p(3, 1n)], feeSummary }), DrawdownInputError);
  });

  test("period PnL is summed exactly with profitable, losing and flat counts", () => {
    const fills = positionFills();
    const { realized } = snapshot({ periodReport: dailyReport(fills) });
    assert.equal(realized.total, 200_000_000n);
    // Every fill falls inside the window, so the window total is all of the position's realized PnL.
    assert.equal(realized.total, computePosition(fills, WALLET, MINT).realizedPnl);
    assert.equal(realized.grossProfit, 300_000_000n);
    assert.equal(realized.grossLoss, -100_000_000n);
    assert.equal(realized.grossProfit + realized.grossLoss, realized.total);
    assert.deepEqual([realized.profitablePeriods, realized.losingPeriods, realized.flatPeriods], [2, 1, 2]);
    assert.equal(realized.periodCount, 5);
    assert.deepEqual(realized.bestPeriod,
      { label: "2026-01-02", start: JAN_1 + 86_400, end: JAN_1 + 2 * 86_400, realizedPnl: 200_000_000n });
    assert.deepEqual(realized.worstPeriod,
      { label: "2026-01-03", start: JAN_1 + 2 * 86_400, end: JAN_1 + 3 * 86_400, realizedPnl: -100_000_000n });
    assert.deepEqual([realized.unit, realized.timeZone, realized.windowStart, realized.windowEnd],
      ["day", "UTC", JAN_1, JAN_6]);
    assert.equal(realized.provisional, false);
  });

  test("ties keep the earliest best and worst period; an all-flat window has neither", () => {
    const { realized } = snapshot({ periodReport: handReport([
      ["2026-01-01", 5n], ["2026-01-02", -3n], ["2026-01-03", 5n], ["2026-01-04", -3n], ["2026-01-05", 0n],
    ]) });
    assert.equal(realized.bestPeriod?.label, "2026-01-01");
    assert.equal(realized.worstPeriod?.label, "2026-01-02");
    assert.equal(realized.total, 4n);

    const flat = snapshot({ periodReport: handReport([["2026-01-01", 0n], ["2026-01-02", 0n]]) }).realized;
    assert.equal(flat.bestPeriod, null);
    assert.equal(flat.worstPeriod, null);
    assert.equal(flat.flatPeriods, 2);
    assert.equal(flat.total, 0n);
  });

  test("realized sums stay exact beyond 2^53", () => {
    const big = 2n ** 70n;
    const { realized } = snapshot({ periodReport: handReport([
      ["2026-01-01", big + 1n], ["2026-01-02", -big], ["2026-01-03", 1n],
    ]) });
    assert.equal(realized.total, 2n);
    assert.equal(realized.grossProfit, big + 2n);
    assert.equal(realized.grossLoss, -big);
  });

  test("oversold periods and the report's order flags mark the figures provisional", () => {
    const oversold = snapshot({ periodReport: handReport([["2026-01-01", 3n], ["2026-01-02", 4n, true]]) }).realized;
    assert.equal(oversold.oversoldPeriods, 1);
    assert.equal(oversold.provisional, true);
    for (const flag of ["oversold", "orderUnknown", "timestampConflict"] as const) {
      const realized = snapshot({ periodReport: handReport([["2026-01-01", 3n]], { [flag]: true }) }).realized;
      assert.equal(realized[flag], true);
      assert.equal(realized.provisional, true, flag);
    }
    // An oversold sell from real fills is carried through as well.
    const sold: FeeFill[] = [{ ...positionFills()[1]!, id: "lone-sell" }];
    const real = snapshot({ periodReport: dailyReport(sold) }).realized;
    assert.equal(real.oversold, true);
    assert.equal(real.oversoldPeriods, 1);
    assert.equal(real.provisional, true);
  });

  test("network and priority fees are deducted once, and venue fees are not deducted again", () => {
    const fills = positionFills();
    const fees = positionFees(fills, WALLET, MINT);
    const result = snapshot({ periodReport: dailyReport(fills), feeSummary: fees });
    assert.equal(result.feesAvailable, true);
    assert.deepEqual(result.transactionFeesLamports, { status: "complete", amount: 26_000n });
    assert.equal(result.venueFeeTreatment, "inside-realized-pnl");
    assert.deepEqual(result.netRealizedAfterFees, { status: "complete", amount: 199_974_000n });
    // Subtracting the all-in total would count the 22M of venue fees a second time.
    assert.deepEqual(fees.totalLamports, { status: "complete", amount: 22_026_000n });
    assert.notEqual(result.netRealizedAfterFees.status === "complete" && result.netRealizedAfterFees.amount,
      result.realized.total - 22_026_000n);
    // A bare FeeSummary without the position fields gives the same figures.
    const { wallet: _wallet, mint: _mint, breakdown: _breakdown, sharedTransactions: _shared, ...bare } = fees;
    const fromBare = snapshot({ periodReport: dailyReport(fills), feeSummary: bare as FeeSummary });
    assert.deepEqual(fromBare.netRealizedAfterFees, result.netRealizedAfterFees);
  });

  test("omitted fees are unavailable, never a guessed 0", () => {
    const result = snapshot({ periodReport: dailyReport(positionFills()) });
    assert.equal(result.feesAvailable, false);
    assert.equal(result.transactionFeesLamports, null);
    assert.deepEqual(result.netRealizedAfterFees, { status: "unavailable", reason: "fees-not-provided" });
  });

  test("an unknown fee leaves the net as an upper bound with the unknown count", () => {
    const fills = positionFills({ network: unknown("not observed") });
    const result = snapshot({ periodReport: dailyReport(fills), feeSummary: positionFees(fills, WALLET, MINT) });
    assert.deepEqual(result.transactionFeesLamports, { status: "incomplete", knownAmount: 21_000n, unknown: 1 });
    assert.deepEqual(result.netRealizedAfterFees, { status: "incomplete", atMost: 199_979_000n, unknown: 1 });
  });

  test("lamport fees are not netted against a quote that is not native SOL", () => {
    const fills = positionFills({ quoteMint: USDC, quoteDecimals: 6 });
    const result = snapshot({ periodReport: dailyReport(fills), feeSummary: positionFees(fills, WALLET, MINT) });
    // The lamport figure is still reported; only the subtraction across two units is withheld.
    assert.deepEqual(result.transactionFeesLamports, { status: "complete", amount: 26_000n });
    assert.deepEqual(result.netRealizedAfterFees, { status: "unavailable", reason: "quote-not-lamports" });
    assert.equal(result.realized.total, 200_000_000n);
    // Unlabelled fills never count as SOL either.
    const bare = positionFills().map(({ quoteMint: _mint, quoteDecimals: _decimals, ...rest }): FeeFill => rest);
    const unlabelled = snapshot({ periodReport: dailyReport(bare), feeSummary: positionFees(bare, WALLET, MINT) });
    assert.deepEqual(unlabelled.netRealizedAfterFees, { status: "unavailable", reason: "quote-not-lamports" });
  });

  test("complete zero transaction fees net to the realized total in any quote denomination", () => {
    const fills = positionFills({ quoteMint: USDC, quoteDecimals: 6 })
      .map((fill): FeeFill => ({ ...fill, fees: { ...fill.fees, network: known(0n), priority: known(0n) } }));
    const result = snapshot({ periodReport: dailyReport(fills), feeSummary: positionFees(fills, WALLET, MINT) });
    assert.deepEqual(result.transactionFeesLamports, { status: "complete", amount: 0n });
    assert.deepEqual(result.netRealizedAfterFees, { status: "complete", amount: 200_000_000n });
  });

  test("fees come only from the report window's own fills, never the whole history", () => {
    const fills = positionFills();
    const JAN_4 = Date.UTC(2026, 0, 4) / 1000;
    const periodReport = realizedPnlByPeriod(fills, WALLET, MINT, { timeZone: "UTC", unit: "day", from: JAN_4, to: JAN_6 });
    assert.equal(periodReport.realizedBefore, 100_000_000n);
    // The whole history paid 26,000 lamports; only s3 on 5 January, with 8,000, falls inside the window.
    refused(() => snapshot({ periodReport, feeSummary: positionFees(fills, WALLET, MINT) }),
      "fee-scope-mismatch", null, /outside the period report's window/);
    const inside = positionFees(fills.filter((fill) => fill.at >= JAN_4 && fill.at < JAN_6), WALLET, MINT);
    const result = snapshot({ periodReport, feeSummary: inside });
    assert.equal(result.realized.total, 100_000_000n);
    assert.deepEqual(result.transactionFeesLamports, { status: "complete", amount: 8_000n });
    assert.deepEqual(result.netRealizedAfterFees, { status: "complete", amount: 99_992_000n });
    // A window before every fill shows no fee loss from trades made later.
    const DEC_1 = Date.UTC(2025, 11, 1) / 1000;
    const early = realizedPnlByPeriod(fills, WALLET, MINT, { timeZone: "UTC", unit: "day", from: DEC_1, to: DEC_1 + 2 * 86_400 });
    refused(() => snapshot({ periodReport: early, feeSummary: positionFees(fills, WALLET, MINT) }),
      "fee-scope-mismatch", null, /outside the period report's window/);
    const none = snapshot({ periodReport: early, feeSummary: positionFees([], WALLET, MINT) });
    assert.deepEqual(none.netRealizedAfterFees, { status: "complete", amount: 0n });
    // The window's start is inside it and its end is not; a line needs a finite time.
    const timed = (at: number): typeof inside =>
      ({ ...inside, breakdown: inside.breakdown.map((line) => ({ ...line, at })) });
    assert.deepEqual(snapshot({ periodReport, feeSummary: timed(JAN_4) }).netRealizedAfterFees,
      result.netRealizedAfterFees);
    refused(() => snapshot({ periodReport, feeSummary: timed(JAN_6) }), "fee-scope-mismatch", null, /outside/);
    refused(() => snapshot({ periodReport, feeSummary: timed(JAN_4 - 1) }), "fee-scope-mismatch", null, /outside/);
    refused(() => snapshot({ periodReport, feeSummary: timed(Number.NaN) }), "invalid-fee-summary", null, /finite at/);
    refused(() => snapshot({ periodReport, feeSummary: { ...inside, breakdown: {} } as FeeSummary }),
      "invalid-fee-summary", null, /breakdown must be an array/);
  });

  test("fees of another wallet, mint or a wallet-wide window are refused", () => {
    const fills = positionFills();
    const periodReport = dailyReport(fills);
    const other = fills.map((fill): FeeFill => ({ ...fill, wallet: "wallet-2" }));
    refused(() => snapshot({ periodReport, feeSummary: positionFees(other, "wallet-2", MINT) }),
      "fee-scope-mismatch", null, /another wallet/);
    refused(() => snapshot({ periodReport, feeSummary: positionFees(fills, WALLET, "mint-2") }),
      "fee-scope-mismatch", null, /another mint/);
    refused(() => snapshot({ periodReport, feeSummary: periodFees(fills, WALLET, { start: JAN_1, end: JAN_6 }) }),
      "fee-scope-mismatch", null, /every mint of the wallet/);
  });

  test("malformed fee summaries are refused instead of read as zero", () => {
    const good = positionFees(positionFills(), WALLET, MINT);
    refused(() => snapshot({ feeSummary: null as unknown as FeeSummary }), "invalid-fee-summary", null, /omit it/);
    refused(() => snapshot({ feeSummary: { ...good, network: { status: "complete", amount: -1n } } }),
      "invalid-fee-summary", null, /network total/);
    const noUnknown = { status: "incomplete", knownAmount: 0n, unknown: 0 } as const;
    refused(() => snapshot({ feeSummary: { ...good, priority: noUnknown } }),
      "invalid-fee-summary", null, /priority total/);
    refused(() => snapshot({ feeSummary: { ...good, network: { status: "complete", amount: 5 } as never } }),
      "invalid-fee-summary", null, /network total/);
    refused(() => snapshot({ feeSummary: { ...good, venue: undefined as never } }),
      "invalid-fee-summary", null, /venue must be an array/);
    refused(() => snapshot({ feeSummary: { ...good, venue: [null] as never } }),
      "invalid-fee-summary", null, /venue entries/);
  });

  test("period reports that are altered, broken or empty are refused", () => {
    const report = dailyReport(positionFills());
    /** The report with one period changed. */
    const altered = (index: number, change: Partial<PnlPeriod>): PnlPeriodReport =>
      ({ ...report, periods: report.periods.map((period, i) => i === index ? { ...period, ...change } : period) });
    refused(() => snapshot({ periodReport: altered(2, { realizedPnl: report.periods[2]!.realizedPnl + 1n }) }),
      "unbalanced-period-report", null, /does not balance/);
    refused(() => snapshot({ periodReport: altered(1, { realizedPnl: 5 as never }) }),
      "invalid-period", 1, /bigint realizedPnl/);
    refused(() => snapshot({ periodReport: altered(3, { start: report.periods[3]!.start + 1 }) }),
      "invalid-period", 3, /does not start where period 2 ends/);
    refused(() => snapshot({ periodReport: { ...report, periods: [report.periods[0]!, null as never] } }),
      "invalid-period", 1, /must be an object/);
    refused(() => snapshot({ periodReport: { ...report, periods: [] } }),
      "invalid-period-report", null, /from 1 to 10000/);
    refused(() => snapshot({ periodReport: { ...report, unit: "year" as never } }),
      "invalid-period-report", null, /unit/);
    refused(() => snapshot({ periodReport: { ...report, realizedAfter: 0 as never } }),
      "invalid-period-report", null, /bigint/);
    refused(() => snapshot({ periodReport: null as never }), "invalid-period-report", null, /must be an object/);
    refused(() => computePortfolioRiskSnapshot(null as never), "invalid-input", null, /input must be an object/);
  });

  test("a period is read once, so a getter cannot pass the balance check and change the sum", () => {
    let reads = 0;
    const period = {
      label: "2026-01-01", start: JAN_1, end: JAN_1 + 86_400, fills: 1, oversold: false,
      get realizedPnl(): bigint {
        reads++;
        return reads === 1 ? 5n : 500n;
      },
    };
    const { realized } = snapshot({ periodReport: { ...handReport([["2026-01-01", 5n]]), periods: [period] } });
    assert.equal(reads, 1);
    assert.equal(realized.total, 5n);
    assert.equal(realized.bestPeriod?.realizedPnl, 5n);
  });

  test("the snapshot is deterministic and leaves frozen input untouched", () => {
    const fills = positionFills();
    const input = deepFreeze({
      equity: MULTI.map((point) => ({ ...point })),
      periodReport: dailyReport(fills),
      feeSummary: positionFees(fills, WALLET, MINT),
    });
    const before = text(input);
    const first = computePortfolioRiskSnapshot(input);
    const second = computePortfolioRiskSnapshot(input);
    assert.deepEqual(first, second);
    assert.equal(text(first), text(second));
    assert.equal(text(input), before);
    assert.equal(first.purpose, "reporting-only");
    assert.deepEqual(Object.keys(first), [
      "purpose", "drawdown", "realized", "feesAvailable", "transactionFeesLamports", "venueFeeTreatment",
      "netRealizedAfterFees",
    ]);
  });
});
