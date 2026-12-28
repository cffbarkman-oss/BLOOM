import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizePnlFeeAttribution } from "../src/fee-attribution-audit.js";
import { positionFees, type FeeAmount } from "../src/fee-breakdown.js";
import { fillsFromEvents, type TradeEventLike } from "../src/fills.js";
import { realizedPnlByPeriod } from "../src/period.js";
import { computePosition } from "../src/pnl.js";
import { computePortfolioRiskSnapshot } from "../src/portfolio-summary.js";

const WALLET = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function event(overrides: Partial<TradeEventLike> = {}): TradeEventLike {
  return {
    id: "sig:0",
    kind: "trade",
    blockTime: 1_700_000_000,
    mint: MINT,
    payload: { price: 1.5, baseSize: 100n, quoteSize: 150n, trader: WALLET, side: "buy" },
    ...overrides,
  };
}

test("a complete trade event becomes a fill", () => {
  const { fills } = fillsFromEvents([event()]);
  assert.equal(fills.length, 1);
  assert.equal(fills[0]?.wallet, WALLET);
  assert.equal(fills[0]?.side, "buy");
  assert.equal(fills[0]?.at, 1_700_000_000);
});

test("AUD-021/AUD-054: extraction preserves quote evidence without inventing a mint or precision", () => {
  const legacy = event();
  const observed = event({
    id: "known",
    payload: { ...(legacy.payload as object), quoteMint: "synthetic-quote", quoteDecimals: 6 },
  });
  const result = fillsFromEvents([legacy, observed]);
  assert.equal(result.malformed, 0);
  assert.equal(result.fills[0]?.quoteMint, undefined);
  assert.equal(result.fills[0]?.quoteDecimals, undefined);
  assert.equal(result.fills[1]?.quoteMint, "synthetic-quote");
  assert.equal(result.fills[1]?.quoteDecimals, 6);
  const mintOnly = fillsFromEvents([event({ payload: { ...(legacy.payload as object), quoteMint: "synthetic-quote" } })]);
  assert.equal(mintOnly.fills[0]?.quoteMint, "synthetic-quote");
  assert.equal(mintOnly.fills[0]?.quoteDecimals, undefined);
});

test("AUD-054: malformed supplied quote evidence is diagnosed, not promoted to a fill", () => {
  for (const evidence of [{ quoteMint: null }, { quoteMint: " " }, { quoteDecimals: 256 }, { quoteDecimals: "6" }]) {
    const { fills, malformed } = fillsFromEvents([event({ payload: { ...(event().payload as object), ...evidence } })]);
    assert.equal(fills.length, 0);
    assert.equal(malformed, 1);
  }
});

test("events without a trader or side are counted, not invented", () => {
  const result = fillsFromEvents([
    event({ id: "a", payload: { price: 1, baseSize: 1n, quoteSize: 1n } }),
    event({ id: "b", payload: { price: 1, baseSize: 1n, quoteSize: 1n, trader: WALLET } }),
    event({ id: "c", payload: { price: 0, baseSize: 1n, quoteSize: 1n, trader: WALLET, side: "buy" } }),
  ]);
  assert.equal(result.fills.length, 0);
  assert.equal(result.missingTrader, 1);
  assert.equal(result.missingSide, 1);
  assert.equal(result.malformed, 1);
});

test("incomplete or invalid trade amounts are counted instead of converted into fills", () => {
  const attributed = { price: 1, trader: WALLET, side: "buy" };
  const malformedAmounts = [
    { baseSize: 1n },
    { quoteSize: 1n },
    { baseSize: 1n, quoteSize: null },
    { baseSize: null, quoteSize: 1n },
    { baseSize: 1n, quoteSize: 1 },
    { baseSize: 1, quoteSize: 1n },
    { baseSize: 1n, quoteSize: "1" },
    { baseSize: "1", quoteSize: 1n },
    { baseSize: 0n, quoteSize: 1n },
    { baseSize: -1n, quoteSize: 1n },
    { baseSize: 1n, quoteSize: -1n },
  ];
  for (const amounts of malformedAmounts) {
    const result = fillsFromEvents([event({ payload: { ...attributed, ...amounts } })], WALLET);
    assert.deepEqual(result, {
      fills: [], missingTrader: 0, missingSide: 0, malformed: 1, unknownCost: 1, grossQuote: 0,
    }, String(amounts.baseSize) + " / " + String(amounts.quoteSize));
  }
});

test("null and non-object trade payloads are counted without throwing", () => {
  for (const payload of [null, undefined, 1, "invalid"]) {
    assert.deepEqual(fillsFromEvents([event({ payload })]), {
      fills: [],
      missingTrader: 0,
      missingSide: 0,
      malformed: 1,
      unknownCost: 1,
      grossQuote: 0,
    });
  }
});

test("a null or non-string trader cannot produce an attributed fill", () => {
  for (const trader of [null, 1, {}]) {
    const result = fillsFromEvents([event({ payload: { price: 1, baseSize: 1n, quoteSize: 1n, trader, side: "buy" } })]);
    assert.deepEqual(result, { fills: [], missingTrader: 1, missingSide: 0, malformed: 0, unknownCost: 0, grossQuote: 0 });
  }
});

test("an explicit zero bigint quote amount remains a valid fill", () => {
  const result = fillsFromEvents([event({ payload: { price: 1, baseSize: 1n, quoteSize: 0n, trader: WALLET, side: "buy" } })]);
  assert.equal(result.malformed, 0);
  assert.equal(result.fills.length, 1);
  assert.equal(result.fills[0]?.quoteSize, 0n);
  assert.equal(computePosition(result.fills, WALLET, MINT).costBasis, 0n);
});

test("non-trade events are ignored without being counted as errors", () => {
  const result = fillsFromEvents([event({ kind: "graduation", payload: {} })]);
  assert.equal(result.fills.length, 0);
  assert.equal(result.missingTrader, 0);
  assert.equal(result.malformed, 0);
});

test("filtering by wallet keeps only that wallet's fills", () => {
  const other = "So11111111111111111111111111111111111111112";
  const result = fillsFromEvents(
    [
      event(),
      event({ id: "x", payload: { price: 2, baseSize: 10n, quoteSize: 20n, trader: other, side: "sell" } }),
    ],
    WALLET,
  );
  assert.equal(result.fills.length, 1);
  assert.equal(result.fills[0]?.wallet, WALLET);
});

test("extracted fills drive a position end to end", () => {
  const { fills, grossQuote } = fillsFromEvents([
    event({ id: "buy", payload: { price: 10, baseSize: 100n, quoteSize: 1_000n, trader: WALLET, side: "buy" } }),
    event({
      id: "sell",
      blockTime: 1_700_000_100,
      payload: { price: 15, baseSize: 100n, quoteSize: 1_500n, trader: WALLET, side: "sell" },
    }),
  ]);
  const position = computePosition(fills, WALLET, MINT);
  assert.equal(position.baseHeld, 0n);
  assert.equal(position.realizedPnl, 500n);
  assert.equal(grossQuote, 2);
});

function syntheticRoundTrip(): [TradeEventLike, TradeEventLike] {
  const trade = { baseSize: 100n, trader: WALLET, quoteMint: "synthetic-quote", quoteDecimals: 9 };
  const buy = event({
    id: "buy",
    signature: "synthetic-buy",
    payload: { ...trade, side: "buy", price: 10_000_000, quoteSize: 1_000_000_000n, walletQuoteSize: "1012500000" },
  });
  const sell = event({
    id: "sell",
    signature: "synthetic-sell",
    blockTime: buy.blockTime + 1,
    payload: { ...trade, side: "sell", price: 10_100_000, quoteSize: 1_010_000_000n, walletQuoteSize: "997375000" },
  });
  return [buy, sell];
}

test("synthetic round trip loses 15,125,000 at 95 + 30 bps", () => {
  const result = fillsFromEvents(syntheticRoundTrip(), WALLET);
  const position = computePosition(result.fills, WALLET, MINT);
  assert.equal(position.realizedPnl, -15_125_000n);
  assert.equal(position.baseHeld, 0n);
  assert.deepEqual(result.fills.map(fill => fill.quoteSize), [1_012_500_000n, 997_375_000n]);
  assert.equal(result.grossQuote, 0);
});

test("fee audit and portfolio snapshot count venue fees once", () => {
  const [buy, sell] = syntheticRoundTrip();
  const known = (amount: bigint): FeeAmount => ({ status: "known", amount });
  const fills = fillsFromEvents([buy, sell], WALLET).fills.map(fill => ({
    ...fill,
    fees: { network: known(0n), priority: known(0n), venue: known(fill.side === "buy" ? 12_500_000n : 12_625_000n) },
  }));
  const audit = summarizePnlFeeAttribution({ fills, wallet: WALLET });
  assert.equal(audit.bark.bps, 0);
  assert.deepEqual(audit.fees.venue[0]?.total, { status: "complete", amount: 25_125_000n });
  assert.equal(audit.realizedPnl, -15_125_000n);

  const periodReport = realizedPnlByPeriod(fills, WALLET, MINT, {
    timeZone: "UTC", unit: "day", from: buy.blockTime, to: sell.blockTime + 1,
  });
  const snapshot = computePortfolioRiskSnapshot({
    equity: [], periodReport, feeSummary: positionFees(fills, WALLET, MINT),
  });
  assert.deepEqual(snapshot.netRealizedAfterFees, { status: "complete", amount: -15_125_000n });
});

test("grossQuote counts only returned legacy fills in mixed history", () => {
  const legacy = event();
  const trade = legacy.payload as object;
  const result = fillsFromEvents([
    legacy,
    event({
      id: "sell",
      blockTime: legacy.blockTime + 1,
      payload: { ...trade, side: "sell", quoteSize: 160n, walletQuoteSize: "157" },
    }),
    event({ id: "other", payload: { ...trade, trader: "other-wallet" } }),
    event({ id: "bad", payload: { ...trade, price: 0 } }),
    event({ kind: "graduation" }),
  ], WALLET);
  assert.deepEqual(result.fills.map(fill => fill.quoteSize), [150n, 157n]);
  assert.equal(computePosition(result.fills, WALLET, MINT).realizedPnl, 7n);
  assert.equal(result.grossQuote, 1);
  assert.equal(result.malformed, 1);
  assert.equal(result.unknownCost, 0);
});

test("wallet amounts preserve zero and integers beyond Number precision", () => {
  const trade = event().payload as object;
  const result = fillsFromEvents([
    event({ id: "large", payload: { ...trade, walletQuoteSize: "9007199254740993" } }),
    event({ id: "zero", payload: { ...trade, side: "sell", walletQuoteSize: "0" } }),
  ]);
  assert.deepEqual(result.fills.map(fill => fill.quoteSize), [9_007_199_254_740_993n, 0n]);
  assert.equal(result.grossQuote, 0);
});

test("malformed wallet amounts never fall back to valid gross amounts", () => {
  const trade = event().payload as object;
  for (const walletQuoteSize of ["01", "-1", "", 1, 1n, undefined, null, " 1", "1\n", "+1", "1.0", "1e2", ["1"]]) {
    const result = fillsFromEvents([event({ payload: { ...trade, walletQuoteSize } })]);
    assert.deepEqual(result, {
      fills: [], missingTrader: 0, missingSide: 0, malformed: 1, unknownCost: 1, grossQuote: 0,
    }, typeof walletQuoteSize + " " + String(walletQuoteSize));
  }
});

test("wallet amounts cannot make mixed quote mints comparable", () => {
  const trade = { ...(event().payload as object), walletQuoteSize: "151", quoteDecimals: 6 };
  const { fills } = fillsFromEvents([
    event({ id: "buy", payload: { ...trade, quoteMint: "quote-a" } }),
    event({ id: "sell", payload: { ...trade, side: "sell", quoteMint: "quote-b" } }),
  ]);
  assert.deepEqual(fills.map(fill => fill.quoteMint), ["quote-a", "quote-b"]);
  assert.throws(() => computePosition(fills, WALLET, MINT), /mixed quote denominations/);
});

test("same-second events preserve FIFO order across slots, transactions and event ordinals", () => {
  const buy = event({ payload: { price: 10, baseSize: 100n, quoteSize: 1_000n, trader: WALLET, side: "buy" } });
  const sell = event({ payload: { price: 15, baseSize: 100n, quoteSize: 1_500n, trader: WALLET, side: "sell" } });
  const cases = [
    // Transaction positions are unnecessary when the slots establish the order.
    [{ ...buy, id: "z:0", slot: 1, signature: "z", index: 0 }, { ...sell, id: "a:0", slot: 2, signature: "a", index: 0 }],
    // An event ordinal is local to its transaction, not a transaction position.
    [{ ...buy, id: "z:10", slot: 1, transactionIndex: 2, signature: "z", index: 10 }, { ...sell, id: "a:0", slot: 1, transactionIndex: 10, signature: "a", index: 0 }],
    [{ ...buy, id: "sig:2", slot: 1, transactionIndex: 0, signature: "sig", source: "pumpfun", index: 2 }, { ...sell, id: "sig:10", slot: 1, transactionIndex: 0, signature: "sig", source: "pumpfun", index: 10 }],
    // A shared signature proves the transaction is the same even without its block position.
    [{ ...buy, id: "sig:2", slot: 1, signature: "sig", source: "pumpfun", index: 2 }, { ...sell, id: "sig:10", slot: 1, signature: "sig", source: "pumpfun", index: 10 }],
  ];
  for (const pair of cases) {
    for (const events of [pair, [...pair].reverse()]) {
      const { fills } = fillsFromEvents(events);
      const position = computePosition(fills, WALLET, MINT);
      assert.equal(position.oversold, false);
      assert.equal(position.baseHeld, 0n);
      assert.equal(position.realizedPnl, 500n);
      assert.equal(position.orderUnknown, false);
    }
  }
});
