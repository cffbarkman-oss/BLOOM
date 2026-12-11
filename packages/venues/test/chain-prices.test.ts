import assert from "node:assert/strict";
import { test } from "node:test";
import { spreadBps, summarizeQuotes } from "../src/chain-prices.js";

test("a spread is the range across venues in basis points", () => {
  assert.equal(spreadBps([100, 101]), 100);
  assert.equal(spreadBps([100, 100]), 0);
  assert.equal(Math.round(spreadBps([67.26, 67.8, 68.9])), 244);
});

test("a spread needs two positive prices", () => {
  assert.throws(() => spreadBps([100]), /at least two/);
  assert.throws(() => spreadBps([100, 0]), /positive/);
});

test("the summary reports the low, the high and the spread", () => {
  const summary = summarizeQuotes([
    { venue: "raydium-amm-v4", pool: "a", price: 67.26 },
    { venue: "raydium-clmm", pool: "b", price: 67.7971 },
  ]);
  assert.equal(summary.low, 67.26);
  assert.equal(summary.high, 67.7971);
  assert.ok(summary.spreadBps > 79 && summary.spreadBps < 81);
});

test("AUD-123: read-only price summary handles an offline observation history", () => {
  const quotes = Array.from({ length: 160_000 }, (_, i) => ({
    venue: "raydium-clmm" as const,
    pool: "synthetic-pool",
    price: 100 + i % 2,
  }));
  assert.deepEqual(summarizeQuotes(quotes), { low: 100, high: 101, spreadBps: 100 });
  assert.equal(spreadBps(quotes.map(q => q.price)), 100);
});
