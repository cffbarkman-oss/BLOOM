import assert from "node:assert/strict";
import { test } from "node:test";
import { NATIVE_SOL_MINT } from "@bark/solana";
import { deriveTokenMetrics, type MetricEvent } from "../src/metrics.js";

const mint = "synthetic-base";
function trade(id: string, blockTime: number, price: number, order: Partial<MetricEvent> = {}): MetricEvent & { synthetic: true } {
  return { synthetic: true, id, kind: "trade", mint, blockTime, payload: {
    price, baseSize: 1n, quoteSize: 1n, quoteMint: NATIVE_SOL_MINT, trader: "synthetic-wallet", side: "buy",
  }, ...order };
}
test("AUD-064: conflicting complete chain chronology flags event-time endpoints provisional", () => {
  const rows = [trade("buy", 2, 1, { slot: 1, transactionIndex: 2 }), trade("sell", 1, 2, { slot: 1, transactionIndex: 3 })];
  for (const input of [rows, [...rows].reverse()]) {
    const metrics = deriveTokenMetrics(input, mint);
    assert.deepEqual(metrics.price, { open: 2, last: 1, high: 2, low: 1 });
    assert.equal(metrics.firstTradeAt, 1);
    assert.equal(metrics.lastTradeAt, 2);
    assert.equal(metrics.orderUnknown, true);
  }
  // With equal event times the known transaction positions remain authoritative tie breakers.
  for (const input of [rows, [...rows].reverse()]) {
    const metrics = deriveTokenMetrics(input.map(row => ({ ...row, blockTime: 1 })), mint);
    assert.deepEqual(metrics.price, { open: 1, last: 2, high: 2, low: 1 });
    assert.equal(metrics.orderUnknown, false);
  }
});

test("AUD-064: mixed timestamp fallback marks same-slot contradictions across intervening legacy rows", () => {
  const rows = [trade("a", 3, 1, { slot: 1, transactionIndex: 2 }), trade("legacy", 2, 5),
    trade("b", 1, 2, { slot: 1, transactionIndex: 3 })];
  for (const input of [rows, [...rows].reverse()]) {
    const metrics = deriveTokenMetrics(input, mint);
    assert.deepEqual(metrics.price, { open: 2, last: 1, high: 5, low: 1 });
    assert.equal(metrics.orderUnknown, true);
  }
  assert.equal(deriveTokenMetrics([trade("a", 1, 1), trade("b", 2, 2)], mint).orderUnknown, false);
});

test("AUD-064: same-time signature/id fallback has no authoritative order", () => {
  const metrics = deriveTokenMetrics([trade("a", 1, 1), trade("b", 1, 2)], mint);
  assert.deepEqual(metrics.price, { open: 1, last: 2, high: 2, low: 1 });
  assert.equal(metrics.orderUnknown, true);
});

test("AUD-065: price-only evidence does not imply full amounts or an attributable balance", () => {
  const priceOnly = trade("price", 2, 2, { payload: {
    quoteMint: NATIVE_SOL_MINT, price: 2, trader: "synthetic-wallet", side: "buy",
  } });
  const metrics = deriveTokenMetrics([trade("complete", 1, 1), priceOnly], mint);
  assert.deepEqual(metrics.price, { open: 1, last: 2, high: 2, low: 1 });
  assert.equal(metrics.volumeQuote, null);
  assert.equal(metrics.amountIncomplete, 1);
  assert.equal(metrics.attributed, 1);
  assert.equal(metrics.unattributed, 1);
  assert.equal(metrics.concentration, null);
});

test("AUD-065: negative amount or price observations do not enter read-side aggregates", () => {
  const payload = (trade("valid", 1, 1).payload as object);
  const malformed = [{ price: -1 }, { baseSize: -1n }, { quoteSize: -1n }].map((overrides, index) =>
    trade("malformed-" + index, 2, 2, { payload: { ...payload, ...overrides } }));
  const metrics = deriveTokenMetrics([trade("good", 1, 1), ...malformed], mint);
  assert.equal(metrics.malformed, 3);
  assert.equal(metrics.attributed, 1);
  assert.equal(metrics.volumeQuote, 1n);
  assert.deepEqual(metrics.price, { open: 1, last: 1, high: 1, low: 1 });
});

test("AUD-064: event time precedes slot order within each quote series", () => {
  const otherQuote = (row: MetricEvent) => ({
    ...row, payload: { ...(row.payload as object), quoteMint: "synthetic-quote", quoteDecimals: 6 },
  });
  const rows = [
    trade("sol-later", 30, 3, { slot: 10, transactionIndex: 0 }),
    otherQuote(trade("token-later", 20, 9, { slot: 11, transactionIndex: 0 })),
    trade("sol-earlier", 10, 1, { slot: 12, transactionIndex: 0 }),
    otherQuote(trade("token-earlier", 5, 7, { slot: 13, transactionIndex: 0 })),
  ];
  for (const input of [rows, [...rows].reverse(), [rows[2]!, rows[0]!, rows[3]!, rows[1]!]]) {
    const metrics = deriveTokenMetrics(input, mint);
    assert.equal(metrics.price, null);
    assert.equal(metrics.quoteUnavailable, "mixed-denomination");
    assert.equal(metrics.orderUnknown, true);
    assert.equal(metrics.firstTradeAt, 5);
    assert.equal(metrics.lastTradeAt, 30);
    assert.deepEqual(metrics.byQuote.find(group => group.mint === NATIVE_SOL_MINT)?.price,
      { open: 1, last: 3, high: 3, low: 1 });
    assert.deepEqual(metrics.byQuote.find(group => group.mint === "synthetic-quote")?.price,
      { open: 7, last: 9, high: 9, low: 7 });
  }
});
