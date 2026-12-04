import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  roundReportingRatio, roundTrips, weightedAverageCost,
  type Rational, type ReportingFill, type ReportingResult,
} from "../src/reporting-cost.js";

const ratio = (numerator: bigint, denominator = 1n): Rational => ({ numerator, denominator });

function fill(sequence: number, side: ReportingFill["side"], baseSize: bigint, quoteSize: bigint,
  patch: Partial<ReportingFill> = {}): ReportingFill & { synthetic: true } {
  return {
    synthetic: true, wallet: "paper-wallet", mint: "synthetic-base", quoteMint: "synthetic-quote",
    quoteDecimals: 2, id: "synthetic-fill-" + sequence, sequence, side, baseSize, quoteSize, at: sequence,
    ...patch,
  };
}

function value<T>(result: ReportingResult<T>): T {
  assert.equal(result.purpose, "reporting-only");
  assert.equal(result.status, "observed");
  return result.value;
}

function sum(values: readonly Rational[]): Rational {
  return values.reduce((acc, current) => ratio(
    acc.numerator * current.denominator + current.numerator * acc.denominator,
    acc.denominator * current.denominator,
  ), ratio(0n));
}

function assertEquivalent(actual: Rational, expected: Rational): void {
  assert.ok(actual.denominator > 0n);
  assert.equal(actual.numerator * expected.denominator, expected.numerator * actual.denominator);
}

test("moving WAC retains exact fractional basis and releases cost at the current average", () => {
  const fills = [
    fill(0, "buy", 3n, 5n),
    fill(1, "buy", 2n, 7n),
    fill(2, "sell", 2n, 9n),
    fill(3, "buy", 1n, 2n),
    fill(4, "sell", 1n, 1n),
  ];
  const [position] = value(weightedAverageCost(fills));
  assert.deepEqual(position, {
    purpose: "reporting-only", wallet: "paper-wallet", mint: "synthetic-base", quoteMint: "synthetic-quote",
    quoteDecimals: 2, baseHeld: 3n, costBasis: ratio(69n, 10n), averageCost: ratio(23n, 10n),
    releasedCost: ratio(71n, 10n), realizedPnl: ratio(29n, 10n),
  });
});

test("WAC closes a position without dust and starts a fresh average after a subsequent buy", () => {
  const large = 2n ** 70n + 1n;
  const fills = [
    fill(0, "buy", 3n, large),
    fill(1, "sell", 1n, 11n),
    fill(2, "sell", 2n, 14n),
  ];
  const [closed] = value(weightedAverageCost(fills));
  assert.equal(closed.baseHeld, 0n);
  assert.deepEqual(closed.costBasis, ratio(0n));
  assert.equal(closed.averageCost, null);
  assert.deepEqual(closed.releasedCost, ratio(large));
  assert.deepEqual(closed.realizedPnl, ratio(25n - large));
  const [reopened] = value(weightedAverageCost([...fills, fill(3, "buy", 2n, 1n)]));
  assert.deepEqual(reopened.averageCost, ratio(1n, 2n));
  assert.deepEqual(reopened.realizedPnl, closed.realizedPnl);
});

test("FIFO round-trip match slices conserve fractional proceeds and leave the open buy remainder", () => {
  const fills = [
    fill(0, "buy", 3n, 5n),
    fill(1, "buy", 2n, 7n),
    fill(2, "sell", 4n, 11n),
  ];
  const [position] = value(roundTrips(fills));
  assert.deepEqual(position, {
    purpose: "reporting-only", wallet: "paper-wallet", mint: "synthetic-base", quoteMint: "synthetic-quote",
    quoteDecimals: 2,
    matches: [
      { purpose: "reporting-only", buyId: fills[0].id, sellId: fills[2].id, baseSize: 3n, quoteCost: ratio(5n), quoteProceeds: ratio(33n, 4n), realizedPnl: ratio(13n, 4n) },
      { purpose: "reporting-only", buyId: fills[1].id, sellId: fills[2].id, baseSize: 1n, quoteCost: ratio(7n, 2n), quoteProceeds: ratio(11n, 4n), realizedPnl: ratio(-3n, 4n) },
    ],
    openLots: [{ purpose: "reporting-only", buyId: fills[1].id, baseSize: 1n, quoteCost: ratio(7n, 2n) }],
  });
  const [closed] = value(roundTrips([...fills, fill(3, "sell", 1n, 1n)]));
  assert.deepEqual(closed.openLots, []);
  assert.deepEqual(closed.matches[2].quoteCost, ratio(7n, 2n));
  assert.deepEqual(closed.matches[2].realizedPnl, ratio(-5n, 2n));
});

test("equal-time fills use explicit append order rather than id or input array position", () => {
  const buy = fill(0, "buy", 3n, 1n, { at: 10, id: "z-buy" });
  const sell = fill(1, "sell", 1n, 2n, { at: 10, id: "a-sell" });
  for (const rows of [[buy, sell], [sell, buy]]) {
    const [position] = value(weightedAverageCost(rows));
    assert.deepEqual(position.costBasis, ratio(2n, 3n));
    const [trips] = value(roundTrips(rows));
    assert.equal(trips.matches[0].buyId, buy.id);
    assert.equal(trips.matches[0].sellId, sell.id);
  }
});

test("reporting analytics distinguish wallets, base assets and quote denominations", () => {
  const rows = [
    fill(0, "buy", 2n, 3n, { quoteMint: "quote-z" }),
    fill(0, "buy", 4n, 9n, { quoteMint: "quote-a", quoteDecimals: null }),
    fill(0, "buy", 1n, 100n, { wallet: "second-wallet" }),
    fill(0, "buy", 6n, 23n, { mint: "second-base" }),
  ];
  const wac = value(weightedAverageCost(rows));
  assert.deepEqual(wac.map(row => [row.wallet, row.mint, row.quoteMint, row.quoteDecimals, row.baseHeld, row.costBasis]), [
    ["paper-wallet", "second-base", "synthetic-quote", 2, 6n, ratio(23n)],
    ["paper-wallet", "synthetic-base", "quote-a", null, 4n, ratio(9n)],
    ["paper-wallet", "synthetic-base", "quote-z", 2, 2n, ratio(3n)],
    ["second-wallet", "synthetic-base", "synthetic-quote", 2, 1n, ratio(100n)],
  ]);
  const trips = value(roundTrips(rows));
  assert.deepEqual(trips.map(row => [row.wallet, row.mint, row.quoteMint, row.quoteDecimals, row.openLots[0].baseSize, row.openLots[0].quoteCost]),
    wac.map(row => [row.wallet, row.mint, row.quoteMint, row.quoteDecimals, row.baseHeld, row.costBasis]));
  assert.deepEqual(weightedAverageCost(rows), weightedAverageCost([...rows].reverse()));
  assert.deepEqual(roundTrips(rows), roundTrips([...rows].reverse()));
});

test("unknown or conflicting quote metadata and incomplete histories are unavailable, never matched", () => {
  const buy = fill(0, "buy", 3n, 7n);
  const cases: [readonly ReportingFill[], string][] = [
    [[{ ...buy, quoteMint: "unknown" }], "unknown-quote-denomination"],
    [[{ ...buy, quoteMint: undefined } as unknown as ReportingFill], "unknown-quote-denomination"],
    [[{ ...buy, quoteMint: "" }], "unknown-quote-denomination"],
    [[{ ...buy, quoteMint: " synthetic-quote " }], "unknown-quote-denomination"],
    [[{ ...buy, quoteDecimals: -1 }], "invalid-quote-precision"],
    [[buy, fill(1, "buy", 2n, 5n, { quoteDecimals: null })], "conflicting-quote-precision"],
    [[buy, fill(1, "buy", 2n, 5n, { quoteDecimals: 9 })], "conflicting-quote-precision"],
    [[buy, fill(0, "sell", 1n, 1n, { id: "other" })], "ambiguous-fill-history"],
    [[buy, fill(1, "sell", 1n, 1n, { id: buy.id })], "ambiguous-fill-history"],
    [[{ ...buy, at: 10 }, fill(1, "sell", 1n, 1n, { at: 9 })], "ambiguous-fill-history"],
    [[buy, fill(1, "sell", 4n, 5n)], "incomplete-fill-history"],
    [[buy, fill(1, "sell", 1n, 1n, { quoteMint: "other-quote" })], "incomplete-fill-history"],
    [[fill(0, "sell", 1n, 1n), fill(1, "buy", 1n, 1n)], "incomplete-fill-history"],
  ];
  for (const [rows, reason] of cases) {
    const unavailable = { purpose: "reporting-only", status: "unavailable", reason };
    assert.deepEqual(weightedAverageCost(rows), unavailable);
    assert.deepEqual(roundTrips(rows), unavailable);
  }
});

test("explicit native mint establishes precision; other known mints retain unresolved precision", () => {
  const native = "So11111111111111111111111111111111111111112";
  const fills = [
    fill(0, "buy", 5n, 10n, { quoteMint: native, quoteDecimals: null }),
    fill(1, "sell", 2n, 8n, { quoteMint: native, quoteDecimals: 9 }),
  ];
  assert.equal(value(weightedAverageCost(fills))[0].quoteDecimals, 9);
  assert.equal(value(roundTrips(fills))[0].quoteDecimals, 9);
  assert.equal(weightedAverageCost([{ ...fills[0], quoteDecimals: 2 }]).status, "unavailable");
  assert.equal(roundTrips([{ ...fills[0], quoteDecimals: 2 }]).status, "unavailable");

  const unknownPrecision = [
    fill(0, "buy", 2n, 3n, { quoteDecimals: null }),
    fill(1, "sell", 1n, 3n, { quoteDecimals: null }),
  ];
  const [position] = value(weightedAverageCost(unknownPrecision));
  assert.equal(position.quoteDecimals, null);
  assert.deepEqual(position.costBasis, ratio(3n, 2n));
  assert.equal(value(roundTrips(unknownPrecision))[0].quoteDecimals, null);
});

test("reporting fill validation refuses malformed amounts, side, time, sequence and identifiers", () => {
  const buy = fill(0, "buy", 3n, 7n);
  for (const invalid of [
    { baseSize: 0n }, { quoteSize: -1n }, { quoteSize: 3 }, { side: "other" },
    { at: NaN }, { at: Infinity }, { at: -1 }, { sequence: -1 }, { sequence: 0.5 },
    { sequence: Number.MAX_SAFE_INTEGER + 1 }, { wallet: "" }, { mint: "" }, { id: "" },
  ]) {
    const bad = { ...buy, ...invalid } as ReportingFill;
    assert.throws(() => weightedAverageCost([bad]), TypeError);
    assert.throws(() => roundTrips([bad]), TypeError);
  }
});

test("opaque account, asset and fill identifiers are preserved exactly without normalization", () => {
  const buy = fill(0, "buy", 3n, 7n, { wallet: "paper-wallet ", mint: " base ", id: " fill " });
  const [position] = value(weightedAverageCost([buy]));
  assert.equal(position.wallet, buy.wallet);
  assert.equal(position.mint, buy.mint);
  const [trips] = value(roundTrips([buy]));
  assert.equal(trips.openLots[0].buyId, buy.id);
});

test("complete empty history and known zero-cost trades are distinguished from absent history", () => {
  assert.deepEqual(value(weightedAverageCost([])), []);
  assert.deepEqual(value(roundTrips([])), []);
  const rows = [fill(0, "buy", 2n, 0n), fill(1, "sell", 1n, 1n)];
  assert.deepEqual(value(weightedAverageCost(rows))[0].costBasis, ratio(0n));
  assert.deepEqual(value(roundTrips(rows))[0].matches[0].quoteCost, ratio(0n));
});

test("reporting ratios round only on explicit display request, including negative halves", () => {
  for (const [numerator, denominator, floor, ceil, towardZero, halfEven] of [
    [7n, 2n, 3n, 4n, 3n, 4n],
    [5n, 2n, 2n, 3n, 2n, 2n],
    [-5n, 2n, -3n, -2n, -2n, -2n],
    [-7n, 2n, -4n, -3n, -3n, -4n],
    [-2n, 3n, -1n, 0n, 0n, -1n],
    [1n, 3n, 0n, 1n, 0n, 0n],
    [2n, 1n, 2n, 2n, 2n, 2n],
    [0n, 1n, 0n, 0n, 0n, 0n],
  ]) {
    const amount = ratio(numerator, denominator);
    assert.equal(roundReportingRatio(amount, "floor"), floor);
    assert.equal(roundReportingRatio(amount, "ceil"), ceil);
    assert.equal(roundReportingRatio(amount, "toward-zero"), towardZero);
    assert.equal(roundReportingRatio(amount, "half-even"), halfEven);
    assert.deepEqual(amount, ratio(numerator, denominator));
  }
  assert.throws(() => roundReportingRatio(ratio(1n, 0n), "floor"), TypeError);
  assert.throws(() => roundReportingRatio(ratio(1n, -2n), "ceil"), TypeError);
});

const histories = fc.array(fc.record({
  buy: fc.boolean(), quantity: fc.integer({ min: 1, max: 100 }),
  quote: fc.bigInt({ min: 0n, max: 2n ** 72n }),
}), { minLength: 1, maxLength: 30 }).map(records => {
  let baseHeld = 0n;
  return records.map((record, index) => {
    const side = record.buy || baseHeld === 0n ? "buy" : "sell";
    let size = BigInt(record.quantity);
    if (side === "sell" && size > baseHeld) size = baseHeld;
    baseHeld += side === "buy" ? size : -size;
    return fill(index, side, size, record.quote, { at: 100 });
  });
});

test("seeded property: exact WAC conserves base, released basis and net realized PnL across fill history", () => {
  fc.assert(fc.property(histories, rows => {
    const [position] = value(weightedAverageCost(rows));
    const buys = rows.filter(row => row.side === "buy");
    const sells = rows.filter(row => row.side === "sell");
    const aggregate = (fills: readonly ReportingFill[], field: "baseSize" | "quoteSize") =>
      fills.reduce((sum, row) => sum + row[field], 0n);
    assert.equal(position.baseHeld, aggregate(buys, "baseSize") - aggregate(sells, "baseSize"));
    assertEquivalent(sum([position.costBasis, position.releasedCost]), ratio(aggregate(buys, "quoteSize")));
    assertEquivalent(sum([position.realizedPnl, position.releasedCost]), ratio(aggregate(sells, "quoteSize")));
    if (position.baseHeld === 0n) {
      assert.equal(position.averageCost, null);
      assert.deepEqual(position.costBasis, ratio(0n));
    } else {
      assertEquivalent(position.averageCost!, ratio(position.costBasis.numerator, position.costBasis.denominator * position.baseHeld));
    }
    assert.deepEqual(weightedAverageCost([...rows].reverse()), weightedAverageCost(rows));
  }), { seed: 37, numRuns: 150 });
});

test("seeded property: FIFO round trips conserve each buy lot, each sell and its exact proceeds", () => {
  fc.assert(fc.property(histories, rows => {
    const [{ matches, openLots }] = value(roundTrips(rows));
    for (const row of rows) {
      const buy = row.side === "buy";
      const matched = matches.filter(match => (buy ? match.buyId : match.sellId) === row.id);
      const open = buy ? openLots.filter(lot => lot.buyId === row.id) : [];
      assert.equal([...matched, ...open].reduce((qty, lot) => qty + lot.baseSize, 0n), row.baseSize);
      assertEquivalent(sum([
        ...matched.map(match => buy ? match.quoteCost : match.quoteProceeds),
        ...open.map(lot => lot.quoteCost),
      ]), ratio(row.quoteSize));
    }
    for (const match of matches) {
      const buy = rows.find(row => row.id === match.buyId)!;
      const sell = rows.find(row => row.id === match.sellId)!;
      assert.ok(buy.sequence < sell.sequence);
      assertEquivalent(sum([match.realizedPnl, match.quoteCost]), match.quoteProceeds);
    }
    assert.deepEqual(roundTrips([...rows].reverse()), roundTrips(rows));
  }), { seed: 37, numRuns: 150 });
});

test("seeded property: WAC of a buy-only history is insensitive to buy order", () => {
  fc.assert(fc.property(histories, rows => {
    const buys = rows.filter(row => row.side === "buy");
    const reversed = [...buys].reverse().map((row, sequence) => ({ ...row, sequence }));
    assert.deepEqual(weightedAverageCost(buys), weightedAverageCost(reversed));
  }), { seed: 370, numRuns: 100 });
});
