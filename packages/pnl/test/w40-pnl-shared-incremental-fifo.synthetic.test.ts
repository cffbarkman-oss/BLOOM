import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IncrementalFifo, PnlError, computePortfolioRiskSnapshot, computePosition, fillsFromEvents,
  portfolio, positionFees, realizedPnlByPeriod, walletLeaderboard, type FeeFill, type Fill,
} from "../src/index.js";

const wallet = "synthetic-wallet";
const mint = "synthetic-base";
const day = 86_400;
const options = { timeZone: "UTC", unit: "day", from: day, to: 3 * day } as const;

function fill(at: number, side: Fill["side"], baseSize: bigint, quoteSize: bigint, extra: Partial<Fill> = {}): Fill {
  return {
    id: "synthetic-" + at, wallet, mint, at, side, baseSize, quoteSize,
    quoteMint: "synthetic-quote", quoteDecimals: 6, ...extra,
  };
}

test("synthetic period totals and boundaries share one observation of each amount", () => {
  const rows = [
    fill(1, "buy", 3n, 10n, { slot: 1 }),
    fill(day, "sell", 1n, 5n, { slot: 2 }),
    fill(2 * day, "sell", 1n, 7n, { slot: 3 }),
    fill(3 * day, "sell", 1n, 9n, { slot: 4 }),
  ];
  let reads = 0;
  const observed = rows.map(row => Object.freeze({
    ...row, get quoteSize() { reads++; return row.quoteSize; },
  }));
  Object.freeze(observed);
  const report = realizedPnlByPeriod(observed, wallet, mint, options);
  assert.deepEqual(report.periods.map(p => p.realizedPnl), [2n, 4n]);
  assert.deepEqual([report.realizedBefore, report.realizedAfter, report.realizedPnl], [0n, 5n, 11n]);
  assert.equal(reads, rows.length);
});

test("synthetic FIFO preserves every unit through partial lots and oversells", () => {
  const size = 2n ** 80n + 1n;
  const rows = [
    fill(1, "buy", 3n, 10n),
    fill(2, "sell", 1n, 4n),
    fill(3, "buy", size, 3n * size + 1n),
    fill(4, "sell", 3n, 14n),
    fill(5, "buy", 1n, 1n),
    fill(6, "sell", size + 1n, 4n * (size + 1n) - 1n),
    fill(7, "sell", 2n, 99n),
    fill(8, "buy", 2n, 0n),
  ];
  // Held, cost, realized, unmatched. The sixth fill earns exactly size across two lots.
  const expected = [
    [3n, 10n, 0n, 0n],
    [2n, 7n, 1n, 0n],
    [size + 2n, 3n * size + 8n, 1n, 0n],
    [size - 1n, 3n * size - 2n, 5n, 0n],
    [size, 3n * size - 1n, 5n, 0n],
    [0n, 0n, size + 5n, 1n],
    [0n, 0n, size + 5n, 3n],
    [2n, 0n, size + 5n, 3n],
  ];
  const fifo = new IncrementalFifo(wallet, mint);
  assert.deepEqual(fifo.snapshot(), computePosition([], wallet, mint));
  for (const [i, row] of rows.entries()) {
    fifo.add(Object.freeze(row));
    const position = fifo.snapshot();
    assert.deepEqual([position.baseHeld, position.costBasis, position.realizedPnl, fifo.unmatchedBase], expected[i]);
    assert.deepEqual(position, computePosition(rows.slice(0, i + 1), wallet, mint));
    assert.equal(position.oversold, i >= 5);
  }
  assert.deepEqual(portfolio(rows, wallet).positions, [fifo.snapshot()]);
  assert.deepEqual(walletLeaderboard(rows), [{
    wallet, realizedPnl: size + 5n, openCost: 0n, volume: 7n * size + 132n, trades: 8, mints: 1, incomplete: true,
  }]);
});

test("synthetic late slots and legacy arrivals revise previous matches and flags", () => {
  const sell = fill(1, "sell", 1n, 20n, { slot: 3, signature: "synthetic-repeat" });
  const buy = fill(2, "buy", 1n, 6n, { slot: 1, signature: "synthetic-repeat" });
  const rows = [
    sell, buy, fill(3, "buy", 1n, 8n, { slot: 2 }),
    fill(4, "buy", 1n, 7n),
    fill(1, "buy", 1n, 2n, { reportSequence: 0 }),
    fill(0, "buy", 1n, 9n),
  ];
  const expected = [
    [0n, true, false], [14n, false, true], [14n, false, false],
    [0n, true, true], [0n, true, true], [11n, false, true],
  ];
  const fifo = new IncrementalFifo(wallet, mint);
  for (const [i, row] of rows.entries()) {
    fifo.add(row);
    const position = fifo.snapshot();
    assert.deepEqual([position.realizedPnl, position.oversold, position.orderUnknown], expected[i]);
    assert.deepEqual(position, computePosition(rows.slice(0, i + 1), wallet, mint));
  }
  const tied = new IncrementalFifo(wallet, mint, [fill(1, "sell", 1n, 7n, { reportSequence: 1 })]);
  tied.add(fill(1, "buy", 1n, 3n, { reportSequence: 0 }));
  assert.deepEqual([tied.snapshot().realizedPnl, tied.snapshot().orderUnknown, tied.unmatchedBase], [4n, true, 0n]);
});

test("synthetic shuffled prefixes agree with full replay in every field", () => {
  for (let run = 0; run < 12; run++) {
    const fifo = new IncrementalFifo(wallet, mint);
    const rows: Fill[] = [];
    let net = 0n;
    for (let i = 0; i < 80; i++) {
      const k = (37 * i + run) % 80;
      const side = (k + run) % 3 === 0 ? "sell" : "buy";
      const size = BigInt(k % 7 + 1);
      const row = fill(k % 19, side, size, BigInt(k + 1) ** 11n, {
        slot: run % 3 === 0 || (run % 3 === 1 && i > 40) ? undefined : Math.floor(k / 3),
        transactionIndex: k % 3, reportSequence: i % 4,
      });
      rows.push(row);
      fifo.add(row);
      net += side === "buy" ? size : -size;
      const replay = computePosition(rows, wallet, mint);
      assert.deepEqual(fifo.snapshot(), replay, "run " + run + " prefix " + i);
      assert.equal(fifo.unmatchedBase, replay.baseHeld - net);
    }
  }
});

test("synthetic rejected updates are atomic and replay owns its evidence", () => {
  const first = fill(1, "buy", 2n, 7n, { slot: 1 });
  const fifo = new IncrementalFifo(wallet, mint, [first]);
  const sold = fill(3, "sell", 2n, 10n, { slot: 3 });
  fifo.add(sold);
  const expected = fifo.snapshot();
  const detached = fifo.snapshot();
  first.quoteSize = 1000n;
  sold.baseSize = 300n;
  detached.realizedPnl = 200n;
  for (const patch of [
    { quoteSize: 1 }, { baseSize: 0n }, { quoteSize: undefined }, { side: "swap" }, { at: NaN },
    { quoteMint: "unknown" }, { quoteMint: "synthetic-other" }, { quoteMint: undefined },
    { quoteDecimals: null }, { quoteDecimals: 9 }, { quoteDecimals: "6" }, { quoteMint: " " },
  ]) {
    const invalid = { ...fill(2, "sell", 1n, 1n), ...patch } as Fill;
    assert.throws(() => fifo.add(invalid), PnlError);
    assert.deepEqual(fifo.snapshot(), expected);
    assert.equal(fifo.unmatchedBase, 0n);
  }
  fifo.add({ ...first, wallet: "synthetic-foreign" });
  fifo.add({ ...first, mint: "synthetic-foreign" });
  assert.deepEqual(fifo.snapshot(), expected);
  // A late sell consumes the first unit for 3, leaving 4 for half the original sale.
  fifo.add(fill(2, "sell", 1n, 8n, { slot: 2 }));
  assert.deepEqual([fifo.snapshot().realizedPnl, fifo.unmatchedBase], [6n, 1n]);
  assert.equal(expected.realizedPnl, 3n);
});

test("synthetic boundaries track shortfalls and split slots across the window", () => {
  const rows = [
    fill(day - 1, "sell", 2n, 3n, { slot: 1, transactionIndex: 0 }),
    fill(day, "sell", 1n, 4n, { slot: 1, transactionIndex: 1 }),
    fill(3 * day, "buy", 3n, 12n, { slot: 0 }),
  ];
  const report = realizedPnlByPeriod(rows, wallet, mint, options);
  assert.deepEqual(report.periods.map(p => [p.oversold, p.fills, p.realizedPnl]), [[true, 1, 0n], [false, 0, 0n]]);
  assert.deepEqual([report.timestampConflict, report.oversold, report.realizedAfter], [true, false, -5n]);
  const prefix = IncrementalFifo.atBoundaries(rows.slice(0, 2), wallet, mint, [day, day, 2 * day]);
  assert.equal(prefix.timestampConflict, true);
  assert.deepEqual(prefix.boundaries.map(b => b.unmatchedBase), [2n, 2n, 3n]);
  for (const edges of [[day, 1], [NaN], [Infinity]]) {
    assert.throws(() => IncrementalFifo.atBoundaries(rows, wallet, mint, edges), PnlError);
  }
});

test("synthetic quote mismatches never match lots or hide missing amounts", () => {
  const buy = fill(day, "buy", 1n, 11n);
  const sell = fill(2 * day, "sell", 1n, 19n);
  for (const quote of [{ quoteMint: "synthetic-other" }, { quoteDecimals: 0 }, { quoteDecimals: null }]) {
    const mixed = [buy, { ...sell, ...quote }];
    assert.throws(() => new IncrementalFifo(wallet, mint, mixed), /mixed quote denominations/);
    assert.throws(() => realizedPnlByPeriod(mixed, wallet, mint, options), /mixed quote denominations/);
    assert.throws(() => portfolio([buy, { ...sell, ...quote, mint: "synthetic-other-base" }], wallet), PnlError);
    assert.deepEqual(walletLeaderboard(mixed), [
      { wallet, realizedPnl: 0n, openCost: null, volume: 30n, trades: 2, mints: 1, incomplete: true },
    ]);
    const missing = { ...sell, quoteSize: undefined } as unknown as Fill;
    assert.throws(() => walletLeaderboard([...mixed, missing]), /unknown quote amount/);
  }
});

test("synthetic wallet amounts, gross fallback and incomplete fees survive reporting", () => {
  const trade = { price: 1, trader: wallet, quoteMint: "synthetic-quote", baseSize: 1n };
  const events = [
    { ...trade, side: "buy", quoteSize: 10n, walletQuoteSize: "12" },
    { ...trade, side: "sell", quoteSize: 20n, walletQuoteSize: "17" },
    { ...trade, side: "buy", quoteSize: 5n },
    { ...trade, side: "sell", quoteSize: 7n, walletQuoteSize: "01" },
  ].map((payload, i) => ({ kind: "trade", mint, id: "synthetic-trade-" + i, blockTime: day + i, payload }));
  const { fills, grossQuote, unknownCost, malformed } = fillsFromEvents(events);
  assert.deepEqual([grossQuote, unknownCost, malformed], [1, 1, 1]);
  const fifo = new IncrementalFifo(wallet, mint);
  for (const row of fills) fifo.add(row);
  assert.deepEqual([fifo.snapshot().realizedPnl, fifo.snapshot().costBasis], [5n, 5n]);
  assert.deepEqual(walletLeaderboard(fills), [
    { wallet, realizedPnl: 5n, openCost: 5n, volume: 34n, trades: 3, mints: 1, incomplete: false },
  ]);
  const periodReport = realizedPnlByPeriod(fills, wallet, mint, options);
  const missing = { status: "unknown", reason: "synthetic-gap" } as const;
  const feeSummary = positionFees(fills.map((row): FeeFill => ({
    ...row, fees: { network: missing, priority: missing, venue: missing },
  })), wallet, mint);
  assert.deepEqual(feeSummary.bark, { bps: 0, amount: 0n });
  const risk = computePortfolioRiskSnapshot({ equity: [], periodReport, feeSummary });
  assert.equal(risk.realized.total, 5n);
  assert.deepEqual(risk.transactionFeesLamports, { status: "incomplete", knownAmount: 0n, unknown: 6 });
  assert.deepEqual(risk.netRealizedAfterFees, { status: "unavailable", reason: "quote-not-lamports" });
});

test("synthetic changing getters cannot replace validated evidence in a total", () => {
  const other = fill(2, "buy", 1n, 9n, { mint: "synthetic-other-base" });
  for (const aggregate of ["portfolio", "leaderboard"]) {
    let reads = 0;
    const rows = [fill(1, "buy", 1n, 5n), {
      ...other, get quoteMint() { return ++reads === 1 ? "synthetic-other-quote" : "synthetic-quote"; },
    }];
    if (aggregate === "portfolio") assert.throws(() => portfolio(rows, wallet), /more than one quote denomination/);
    else assert.equal(walletLeaderboard(rows)[0]!.incomplete, true);
    assert.equal(reads, 1);
  }
  let amounts = 0;
  const payload = {
    trader: wallet, side: "buy", baseSize: 1n, price: 1,
    get quoteSize() { return ++amounts === 1 ? 7n : -30n; },
  };
  const extracted = fillsFromEvents([{ id: "synthetic-observation", kind: "trade", mint, blockTime: day, payload }]);
  assert.deepEqual([amounts, extracted.fills[0]!.quoteSize, extracted.grossQuote], [1, 7n, 1]);
});
