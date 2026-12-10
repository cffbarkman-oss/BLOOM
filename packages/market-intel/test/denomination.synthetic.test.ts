import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { NATIVE_SOL_MINT } from "@bark/solana";
import { deriveTokenMetrics, type MetricEvent } from "../src/metrics.js";

const MINT = "synthetic-base";
const TOKEN = "synthetic-quote";

function trade(id: string, blockTime: number, quoteMint: string | undefined, quoteSize: bigint | undefined, price: number): MetricEvent {
  return {
    id, kind: "trade", mint: MINT, blockTime,
    payload: { synthetic: true, quoteMint, quoteSize, price, baseSize: 1n, trader: "synthetic-wallet", side: "buy" },
  };
}

test("mixed quote metrics retain separate prices, exact amounts and common base counts", () => {
  const rows = [
    trade("sol-2", 3, NATIVE_SOL_MINT, 200n, 20),
    trade("token-2", 4, TOKEN, 9_007_199_254_740_993n, 3),
    trade("sol-1", 1, NATIVE_SOL_MINT, 100n, 10),
    trade("token-1", 2, TOKEN, 7n, 5),
  ];
  const metrics = deriveTokenMetrics(rows, MINT);
  assert.equal(metrics.quoteUnavailable, "mixed-denomination");
  assert.equal(metrics.price, null);
  assert.equal(metrics.volumeQuote, null);
  assert.equal(metrics.quoteDenomination, null);
  assert.equal(metrics.trades, 4);
  assert.equal(metrics.buys, 4);
  assert.equal(metrics.attributed, 4);
  assert.equal(metrics.uniqueTraders, 1);
  assert.deepEqual(metrics.byQuote, [{
    mint: NATIVE_SOL_MINT, decimals: 9, trades: 2,
    volume: { mint: NATIVE_SOL_MINT, decimals: 9, amount: 300n },
    price: { open: 10, last: 20, high: 20, low: 10 },
  }, {
    mint: TOKEN, decimals: null, trades: 2,
    volume: { mint: TOKEN, decimals: null, amount: 9_007_199_254_741_000n },
    price: { open: 5, last: 3, high: 5, low: 3 },
  }]);
  assert.deepEqual(deriveTokenMetrics([...rows].reverse(), MINT), metrics);
});

test("missing identity and missing amount do not imply native SOL or zero volume", () => {
  const unknown = trade("legacy", 1, undefined, 999n, 999);
  const known = trade("sol", 2, NATIVE_SOL_MINT, 10n, 2);
  const metrics = deriveTokenMetrics([unknown, known], MINT);
  assert.equal(metrics.quoteUnavailable, "unknown-denomination");
  assert.equal(metrics.unknownQuoteTrades, 1);
  assert.equal(metrics.price, null);
  assert.equal(metrics.volumeQuote, null);
  assert.deepEqual(metrics.byQuote[0]?.volume, { amount: 10n, mint: NATIVE_SOL_MINT, decimals: 9 });
  const unresolved = deriveTokenMetrics([unknown, { ...unknown, id: "legacy2", blockTime: 3 }], MINT);
  assert.equal(unresolved.unknownQuoteTrades, 2);
  assert.equal(unresolved.volumeQuote, null);
  assert.deepEqual(unresolved.byQuote, []);
  const missing = deriveTokenMetrics([known, trade("missing", 4, NATIVE_SOL_MINT, undefined, 1)], MINT);
  assert.equal(missing.quoteUnavailable, "missing-amount");
  assert.equal(missing.byQuote[0]?.volume, null);
  assert.equal(missing.volumeQuote, null);
});

test("property: two named currencies never produce a single raw volume or price range", () => {
  fc.assert(fc.property(
    fc.bigInt({ min: 0n, max: 2n ** 64n - 1n }),
    fc.bigInt({ min: 0n, max: 2n ** 64n - 1n }),
    fc.boolean(),
    (native, token, reverse) => {
      const rows = [trade("a", 1, NATIVE_SOL_MINT, native, 1), trade("b", 2, TOKEN, token, 2)];
      const metrics = deriveTokenMetrics(reverse ? rows.reverse() : rows, MINT);
      assert.equal(metrics.volumeQuote, null);
      assert.equal(metrics.price, null);
      assert.equal(metrics.quoteUnavailable, "mixed-denomination");
      assert.equal(metrics.byQuote.find(group => group.mint === NATIVE_SOL_MINT)?.volume?.amount, native);
      assert.equal(metrics.byQuote.find(group => group.mint === TOKEN)?.volume?.amount, token);
    },
  ), { seed: 21, numRuns: 100 });
});

test("AUD-021: unpriced explicit unknown quote is counted and withholds single-quote totals", () => {
  const unpriced = (row: MetricEvent): MetricEvent => ({
    ...row, payload: { ...(row.payload as object), price: null },
  });
  const known = trade("known", 2, NATIVE_SOL_MINT, 10n, 2);
  for (const amount of [100n, undefined]) {
    const unknown = unpriced(trade("unknown", 1, "unknown", amount, 999));
    const metrics = deriveTokenMetrics([known, unknown], MINT);
    assert.equal(metrics.trades, 2);
    assert.equal(metrics.unknownQuoteTrades, 1);
    assert.equal(metrics.quoteUnavailable, "unknown-denomination");
    assert.equal(metrics.price, null);
    assert.equal(metrics.volumeQuote, null);
    assert.equal(metrics.malformed, 0);
    assert.equal(metrics.amountIncomplete, amount === undefined ? 1 : 0);
    assert.deepEqual(metrics.byQuote[0]?.price, { open: 2, last: 2, low: 2, high: 2 });
  }
});
