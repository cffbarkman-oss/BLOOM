import assert from "node:assert/strict";
import { test } from "node:test";
import { DrawdownInputError, drawdownStats } from "../src/drawdown.js";
import {
  BARK_FEE_BPS, fillFeeBreakdown, periodFees, positionFees, type FeeFill,
} from "../src/fee-breakdown.js";
import { PnlError, computePosition, portfolio, valuePosition } from "../src/pnl.js";
import {
  roundReportingRatio, roundTrips, weightedAverageCost, type Rational, type ReportingFill,
} from "../src/reporting-cost.js";
import {
  RISK_RATIO_SCALE, RiskRatioInputError, downsideDeviation, meanReturn, sampleStandardDeviation,
  sharpeRatio, sortinoRatio,
} from "../src/risk-ratios.js";
import { xirr } from "../src/xirr.js";

// Synthetic fills only. The native quote identifies the lamport denomination.
const wallet = "synthetic-wallet";
const quoteMint = "So11111111111111111111111111111111111111112";
const ratio = (numerator: bigint, denominator = 1n) => ({ numerator, denominator });

function trade(sequence: number, side: ReportingFill["side"], baseSize: bigint, quoteSize: bigint,
  mint = "A"): ReportingFill & { synthetic: true } {
  return {
    synthetic: true, wallet, mint, quoteMint, quoteDecimals: 9, sequence, at: sequence,
    id: mint + sequence, side, baseSize, quoteSize,
  };
}

// Sell part of A1, add A3, then sell across both lots.
const open = [
  trade(1, "buy", 3n, 10n), trade(2, "sell", 1n, 2n),
  trade(3, "buy", 4n, 19n), trade(4, "sell", 4n, 21n),
];
const closed = [...open, trade(5, "sell", 2n, 8n)];
const mark = ratio(11n, 3n);

test("FIFO conserves cash and marked equity after every fill", () => {
  // Held units, remaining FIFO cost and market value at 11/3.
  const balances = [
    [3n, 10n, 11n], [2n, 7n, 7n], [6n, 26n, 22n], [2n, 10n, 7n], [0n, 0n, 0n],
  ];
  // Shifting every unit price equally leaves both PnL components unchanged.
  for (const shift of [0n, 2n ** 64n + 1n]) {
    let spent = 0n;
    let received = 0n;
    const history: ReportingFill[] = [];
    for (const fill of closed) {
      const quoteSize = fill.quoteSize + shift * fill.baseSize;
      history.unshift({ ...fill, quoteSize });
      if (fill.side === "buy") spent += quoteSize;
      else received += quoteSize;

      const position = computePosition(history, wallet, "A");
      const value = valuePosition(position, ratio(11n + 3n * shift, 3n));
      const [held, cost, marked] = balances[fill.sequence - 1];
      const basis = cost + shift * held;
      const market = marked + shift * held;
      assert.deepEqual(position, {
        wallet, mint: "A", baseHeld: held, costBasis: basis, averageCost: held ? basis / held : 0n,
        realizedPnl: received - (spent - basis), oversold: false, orderUnknown: false,
      }, fill.id);
      assert.equal(value.marketValue, market, fill.id);
      assert.equal(position.realizedPnl + value.unrealizedPnl, received + market - spent, fill.id);
    }
  }
});

test("portfolio nets opposite PnL signs across independently priced holdings", () => {
  const fills = [
    trade(1, "buy", 5n, 31n, "B"), ...open, trade(2, "sell", 2n, 7n, "B"),
    { ...trade(3, "buy", 1n, 99n), wallet: "other", quoteMint: "other-quote" },
  ];
  const full = portfolio(fills, wallet, { A: mark, B: ratio(41n, 5n) });
  assert.deepEqual(full.positions.map(p => [p.mint, p.baseHeld, p.costBasis, p.realizedPnl]),
    [["A", 2n, 10n, 4n], ["B", 3n, 19n, -5n]]);
  assert.deepEqual(full.unvalued, []);
  assert.equal(full.realizedPnl, -1n);
  assert.equal(full.unrealizedPnl, -3n + 5n);
  assert.equal(full.realizedPnl + full.unrealizedPnl, 30n + 7n + 24n - 60n);

  const partial = portfolio(fills, wallet, { A: mark });
  assert.deepEqual(partial.unvalued, ["B"]);
  assert.equal(partial.realizedPnl, -1n);
  assert.equal(partial.unrealizedPnl, -3n);
});

test("invalid closing fills and price denominators fail through both APIs", () => {
  for (const bad of [
    { baseSize: 0n }, { quoteSize: -1n }, { at: Number.NaN },
    { quoteMint: "unknown" }, { quoteMint: "foreign" }, { quoteDecimals: 6 },
  ]) {
    const fills = [...open, { ...closed[4], ...bad }];
    assert.throws(() => computePosition(fills, wallet, "A"), PnlError);
    assert.throws(() => portfolio(fills, wallet, { A: mark }), PnlError);
  }
  const position = computePosition(open, wallet, "A");
  for (const denominator of [0n, -1n]) {
    const price = ratio(1n, denominator);
    assert.throws(() => valuePosition(position, price), PnlError);
    assert.throws(() => portfolio(open, wallet, { A: price }), PnlError);
  }
});

test("portfolio looks up own price keys only", () => {
  const fills = [trade(1, "buy", 3n, 10n, "constructor")];
  // Object.prototype.constructor is not a price, so a plain map without that key acts like a bare one.
  assert.deepEqual(portfolio(fills, wallet).unvalued, ["constructor"]);
  assert.deepEqual(portfolio(fills, wallet), portfolio(fills, wallet, Object.create(null)));
  assert.equal(portfolio(fills, wallet, { constructor: mark }).unrealizedPnl, 1n);
});

// All fractions in this history are exact in eighteenths.
function eighteenths(r: Rational): bigint {
  assert.ok(r.denominator > 0n && 18n % r.denominator === 0n);
  return r.numerator * (18n / r.denominator);
}

test("weighted average and exact FIFO allocate the same marked gain differently", () => {
  const average = weightedAverageCost(open);
  const fifo = roundTrips(open);
  assert.equal(average.status, "observed");
  assert.equal(fifo.status, "observed");
  // After A2, 20/3 remains. A3 brings the pool to 77/3 over six units.
  const [pool] = average.value;
  assert.equal(pool.baseHeld, 2n);
  assert.deepEqual(pool.averageCost, ratio(77n, 18n));
  assert.deepEqual(pool.releasedCost, ratio(184n, 9n));
  assert.deepEqual(pool.costBasis, ratio(77n, 9n));
  assert.deepEqual(pool.realizedPnl, ratio(23n, 9n));

  const [lots] = fifo.value;
  assert.deepEqual(lots.matches.map(m => [
    m.buyId, m.sellId, m.baseSize, m.quoteCost, m.quoteProceeds, m.realizedPnl,
  ]), [
    ["A1", "A2", 1n, ratio(10n, 3n), ratio(2n), ratio(-4n, 3n)],
    ["A1", "A4", 2n, ratio(20n, 3n), ratio(21n, 2n), ratio(23n, 6n)],
    ["A3", "A4", 2n, ratio(19n, 2n), ratio(21n, 2n), ratio(1n)],
  ]);
  assert.deepEqual(lots.openLots, [
    { purpose: "reporting-only", buyId: "A3", baseSize: 2n, quoteCost: ratio(19n, 2n) },
  ]);
  // Both methods give one unit at a market value of seven.
  const gains = lots.matches.reduce((sum, m) => sum + eighteenths(m.realizedPnl), 0n);
  assert.equal(gains + 7n * 18n - eighteenths(lots.openLots[0].quoteCost), 18n);
  assert.equal(eighteenths(pool.realizedPnl) + 7n * 18n - eighteenths(pool.costBasis), 18n);
});

test("liquidation reconciles every basis method before display rounding", () => {
  const average = weightedAverageCost(closed);
  const fifo = roundTrips(closed);
  assert.equal(average.status, "observed");
  assert.equal(fifo.status, "observed");
  const [pool] = average.value;
  assert.deepEqual(pool.costBasis, ratio(0n));
  assert.equal(pool.averageCost, null);
  assert.deepEqual(pool.releasedCost, ratio(29n));
  assert.deepEqual(pool.realizedPnl, ratio(2n));
  const [lots] = fifo.value;
  assert.deepEqual(lots.openLots, []);
  assert.equal(lots.matches.length, 4);
  assert.deepEqual(lots.matches[3].realizedPnl, ratio(-3n, 2n));
  assert.equal(roundReportingRatio(lots.matches[3].realizedPnl, "half-even"), -2n);
  const gains = lots.matches.reduce((sum, m) => sum + eighteenths(m.realizedPnl), 0n);
  assert.equal(gains, 2n * 18n);
  assert.equal(computePosition(closed, wallet, "A").realizedPnl * 18n, gains);
});

test("an oversell stays provisional even after inventory returns", () => {
  const history = [...open, trade(5, "sell", 3n, 8n), trade(6, "buy", 1n, 7n)];
  const position = computePosition(history, wallet, "A");
  assert.equal(position.oversold, true);
  assert.equal(position.realizedPnl, 4n + 5n - 10n);
  assert.equal(position.costBasis, 7n);
  for (const report of [weightedAverageCost(history), roundTrips(history)]) {
    assert.deepEqual(report, { purpose: "reporting-only", status: "unavailable", reason: "incomplete-fill-history" });
  }
});

const known = (amount: bigint) => ({ status: "known", amount } as const);
const missing = { status: "unknown", reason: "unobserved component" } as const;
const complete = (amount: bigint) => ({ status: "complete", amount });
const zeroBark = { bps: 0, amount: 0n };
const network = 2n ** 54n + 1n;
const shared = "synthetic-bundle";
const bundle: FeeFill[] = [
  { ...trade(1, "buy", 2n, 30n), at: 10, signature: shared,
    fees: { network: known(network), priority: missing, venue: known(2n) } },
  { ...trade(2, "buy", 1n, 25n), at: 10, signature: shared,
    fees: { network: known(network), priority: missing, venue: known(3n) } },
  { ...trade(1, "buy", 5n, 70n, "B"), at: 10, signature: shared,
    fees: { network: missing, priority: known(7n), venue: known(5n) } },
  { ...trade(3, "sell", 3n, 80n), at: 20, signature: "synthetic-exit",
    fees: { network: known(11n), priority: known(13n), venue: known(17n) } },
];

test("complementary fee evidence completes the wallet across two incomplete positions", () => {
  assert.equal(BARK_FEE_BPS, 0);
  for (const fills of [bundle, [...bundle].reverse()]) {
    const a = positionFees(fills, wallet, "A");
    const b = positionFees(fills, wallet, "B");
    for (const position of [a, b]) {
      assert.equal(position.sharedTransactions, 1);
      assert.equal(position.complete, false);
      assert.deepEqual(position.bark, zeroBark);
      const own = fills.filter(f => f.mint === position.mint);
      const lines = own.map(fillFeeBreakdown);
      assert.deepEqual(lines, own.map(f => ({
        fillId: f.id, signature: f.signature, at: f.at, quoteMint, quoteDecimals: 9, ...f.fees, bark: zeroBark,
      })));
      assert.deepEqual(position.breakdown, lines);
    }
    assert.deepEqual(a.network, complete(network + 11n));
    assert.deepEqual(a.priority, { status: "incomplete", knownAmount: 13n, unknown: 1 });
    assert.deepEqual(a.totalLamports, { status: "incomplete", knownAmount: network + 46n, unknown: 1 });
    assert.deepEqual(b.totalLamports, { status: "incomplete", knownAmount: 12n, unknown: 1 });

    const all = periodFees(fills, wallet, { start: 10, end: 21 });
    assert.deepEqual(all, {
      wallet, start: 10, end: 21, fillCount: 4, transactionCount: 2, complete: true, bark: zeroBark,
      network: complete(network + 11n), priority: complete(20n),
      venue: [{ quoteMint, quoteDecimals: 9, fillCount: 4, total: complete(27n) }],
      totalLamports: complete(network + 58n),
    });
    assert.deepEqual(periodFees(fills, wallet, { start: 10, end: 20 }).totalLamports, complete(network + 17n));
    assert.deepEqual(periodFees(fills, wallet, { start: 20, end: 21 }).totalLamports, complete(41n));
  }
});

test("transaction evidence cannot fill a venue gap or override Bark policy", () => {
  const fees = { ...bundle[1].fees, venue: missing, bark: { bps: 100, amount: 1n } };
  const altered = { ...bundle[1], fees };
  const line = fillFeeBreakdown(altered);
  assert.deepEqual(line.bark, zeroBark);
  assert.deepEqual(line.venue, missing);
  const fills = [bundle[0], altered, bundle[2]];
  const position = positionFees(fills, wallet, "A");
  assert.deepEqual(position.totalLamports, { status: "incomplete", knownAmount: network + 2n, unknown: 2 });
  const period = periodFees(fills, wallet, { start: 10, end: 20 });
  assert.equal(period.complete, false);
  assert.deepEqual(period.bark, zeroBark);
  assert.deepEqual(period.totalLamports, { status: "incomplete", knownAmount: network + 14n, unknown: 1 });
});

test("a one-unit network conflict survives intervening unknown evidence", () => {
  const conflict = { ...bundle[1], fees: { ...bundle[1].fees, network: known(network - 1n) } };
  const fills = [bundle[0], bundle[2], conflict];
  assert.throws(() => positionFees(fills, wallet, "A"), PnlError);
  assert.throws(() => periodFees(fills, wallet, { start: 10, end: 20 }), PnlError);
  const duplicate = { ...bundle[2], id: bundle[0].id };
  assert.throws(() => periodFees([bundle[0], duplicate], wallet, { start: 10, end: 20 }), PnlError);
});

test("incompatible precision separates venue totals and blocks portfolio netting", () => {
  const fills = bundle.map(fill => ({
    ...fill, quoteMint: "synthetic-quote", quoteDecimals: fill.mint === "A" ? 6 : null,
  }));
  const fees = periodFees(fills, wallet, { start: 10, end: 21 });
  assert.equal(fees.complete, true);
  assert.equal(fees.totalLamports, null);
  assert.deepEqual(fees.venue, [
    { quoteMint: "synthetic-quote", quoteDecimals: null, fillCount: 1, total: complete(5n) },
    { quoteMint: "synthetic-quote", quoteDecimals: 6, fillCount: 3, total: complete(22n) },
  ]);
  assert.throws(() => portfolio(fills, wallet, { B: mark }), PnlError);
});

test("marked portfolio equity recovers its peak before liquidation", () => {
  const curve = [{ atMs: 0, equity: 30n }];
  for (const { sequence, at } of closed) {
    const book = portfolio(closed.slice(0, sequence), wallet, { A: mark });
    curve.push({ atMs: at * 1_000, equity: 30n + book.realizedPnl + book.unrealizedPnl });
  }
  assert.deepEqual(curve.map(p => p.equity), [30n, 31n, 29n, 25n, 31n, 32n]);
  const report = drawdownStats(curve);
  assert.equal(report.status, "drawdown");
  assert.deepEqual(report.episodes, [{
    peakAtMs: 1_000, peakEquity: 31n, troughAtMs: 3_000, troughEquity: 25n,
    amount: 6n, bps: { status: "observed", value: 1_936n, rounding: "ceil" },
    declineMs: 2_000, durationMs: 3_000,
    recovery: { status: "recovered", atMs: 4_000, equity: 31n, troughToRecoveryMs: 1_000 },
  }]);
});

test("drawdown brackets each basis point through total loss and beyond", () => {
  const unit = 2n ** 60n + 1n;
  const peak = 10_000n * unit;
  for (const equity of [peak - 1n, peak - unit, peak - unit - 1n, unit, 1n, 0n, -1n]) {
    const report = drawdownStats([{ atMs: 0, equity: peak }, { atMs: 1, equity }]);
    assert.equal(report.status, "drawdown");
    const loss = report.maxDrawdown;
    assert.equal(loss.peakEquity, peak);
    assert.ok(loss.peakEquity >= loss.troughEquity);
    assert.equal(loss.troughEquity, equity);
    assert.equal(loss.amount, peak - equity);
    assert.equal(loss.bps.status, "observed");
    const bps = loss.bps.value;
    // Ceil requires both inequalities, including exact multiples of one bp.
    assert.ok((bps - 1n) * unit < loss.amount && loss.amount <= bps * unit);
    if (equity >= 0n) assert.ok(bps > 0n && bps <= 10_000n);
    else assert.equal(bps, 10_001n);
  }
  const unfunded = drawdownStats([{ atMs: 0, equity: 0n }, { atMs: 1, equity: -1n }]);
  assert.equal(unfunded.status, "drawdown");
  assert.deepEqual(unfunded.maxDrawdown.bps, { status: "unavailable", reason: "peak-not-positive" });
});

test("malformed observations invalidate even a fully recovered curve", () => {
  const recovered = [9n, 0n, 9n].map((equity, atMs) => ({ atMs, equity }));
  for (const [point, code] of [
    [{ atMs: 2, equity: 5n }, "duplicate-timestamp"],
    [{ atMs: 1, equity: 5n }, "unordered-timestamps"],
    [{ atMs: 3.5, equity: 5n }, "invalid-timestamp"],
    [{ atMs: 3, equity: 5 as unknown as bigint }, "invalid-equity"],
  ] as const) {
    assert.throws(() => drawdownStats([...recovered, point]), (error: unknown) =>
      error instanceof DrawdownInputError && error.code === code && error.index === 3);
  }
});

test("quarterly round trips give exact annualized Sharpe and Sortino figures", () => {
  // Each quarter starts with fresh capital of 10,000 quote units.
  const returns = [10_007n, 10_006n, 10_012n, 10_018n].map(proceeds =>
    computePosition([trade(1, "buy", 1n, 10_000n), trade(2, "sell", 1n, proceeds)], wallet, "A").realizedPnl);
  assert.deepEqual(returns, [7n, 6n, 12n, 18n]);
  assert.equal(RISK_RATIO_SCALE, 1_000n);
  const base = { purpose: "reporting-only", status: "observed", scale: 1_000n, periods: 4 };
  // Mean 43/4, sample variance 121/4, downside variance (9 + 16)/4.
  assert.deepEqual(meanReturn(returns), { ...base, rounding: "floor", value: 10_750n });
  assert.deepEqual(sampleStandardDeviation(returns), { ...base, rounding: "ceil", value: 5_500n });
  assert.deepEqual(downsideDeviation(returns, { targetBps: 10n }), {
    ...base, rounding: "ceil", value: 2_500n, targetBps: 10n, periodsBelowTarget: 2,
  });
  // Annualized ratios are -5/11 and 3/5. Round only after doubling.
  const annual = { ...base, periodsPerYear: 4n, rounding: "floor" };
  assert.deepEqual(sharpeRatio(returns, { riskFreeBps: 12n, periodsPerYear: 4n }),
    { ...annual, riskFreeBps: 12n, value: -455n });
  assert.deepEqual(sortinoRatio(returns, { targetBps: 10n, periodsPerYear: 4n }),
    { ...annual, targetBps: 10n, value: 600n });
  // At 11 bps the annual ratio falls to -1/sqrt(41).
  assert.deepEqual(sortinoRatio(returns, { targetBps: 11n, periodsPerYear: 4n }),
    { ...annual, targetBps: 11n, value: -157n });
});

test("flat returns distinguish undefined ratios from missing and malformed data", () => {
  // Valid degenerate series return a reason. Malformed inputs throw.
  const flat = [5n, 5n];
  const absent = { purpose: "reporting-only", status: "undefined-ratio", periods: 2, periodsPerYear: 4n };
  assert.deepEqual(sharpeRatio(flat, { riskFreeBps: 5n, periodsPerYear: 4n }),
    { ...absent, reason: "zero-deviation", riskFreeBps: 5n });
  assert.deepEqual(sortinoRatio(flat, { targetBps: 5n, periodsPerYear: 4n }),
    { ...absent, reason: "no-downside", targetBps: 5n });
  for (const measure of [sharpeRatio, sortinoRatio]) {
    assert.deepEqual(measure([...flat, null]), {
      purpose: "reporting-only", status: "unavailable", reason: "unknown-return", periods: 3, unknownPeriods: 1,
    });
    assert.throws(() => measure([...flat, null, 5 as unknown as bigint]), (error: unknown) =>
      error instanceof RiskRatioInputError && error.code === "invalid-return" && error.index === 3);
    assert.throws(() => measure(flat, { periodsPerYear: 0n }), (error: unknown) =>
      error instanceof RiskRatioInputError && error.code === "invalid-periods-per-year" && error.index === null);
  }
});

const halfYearSeconds = 365 * 86_400 / 2;

test("XIRR converges on annual gains and losses after transaction fees", () => {
  // Half-year growth solves 200x² = 110x + 121 (gain)
  // or 200x² = 90x + 81 (loss). Square the roots 11/10 and 9/10.
  for (const [first, last, expected] of [[113n, 124n, 0.21], [93n, 84n, -0.19]] as const) {
    const fills: FeeFill[] = [
      trade(0, "buy", 2n, 197n), trade(1, "sell", 1n, first), trade(2, "sell", 1n, last),
    ].map(fill => ({
      ...fill, at: fill.sequence * halfYearSeconds, signature: "synthetic-" + fill.id,
      fees: { network: known(2n), priority: known(1n), venue: known(1n) },
    }));
    const flows = fills.map(({ at, side, quoteSize }) => {
      const fees = periodFees(fills, wallet, { start: at, end: at + 1 });
      assert.equal(fees.network.status, "complete");
      assert.equal(fees.priority.status, "complete");
      // Quote amounts already include the venue charge.
      const amount = (side === "buy" ? -quoteSize : quoteSize) - fees.network.amount - fees.priority.amount;
      return { atMs: at * 1_000, amount };
    });
    const net = flows.reduce((sum, f) => sum + f.amount, 0n);
    assert.equal(net, computePosition(fills, wallet, "A").realizedPnl - 9n);
    for (const guess of [-0.99, expected, 100]) {
      const result = xirr(flows, guess);
      assert.equal(result.status, "observed");
      assert.ok(Math.abs(result.value - expected) < 1e-11, `guess ${guess} returned ${result.value}`);
    }
  }
});

test("two flat-to-flat trades can break even with three XIRR roots", () => {
  const fills = [
    trade(0, "buy", 1n, 2n), trade(1, "sell", 1n, 7n),
    trade(2, "buy", 1n, 7n), trade(3, "sell", 1n, 2n),
  ];
  assert.equal(computePosition(fills, wallet, "A").realizedPnl, 0n);
  const flows = fills.map(f => ({
    atMs: f.sequence * halfYearSeconds * 1_000, amount: f.side === "buy" ? -f.quoteSize : f.quoteSize,
  }));
  // Half-year polynomial -(2x - 1)(x - 1)(x - 2).
  for (const guess of [-0.75, 0, 3]) {
    assert.deepEqual(xirr(flows, guess), { purpose: "reporting-only", status: "unavailable", reason: "ambiguous-root" });
  }
});
