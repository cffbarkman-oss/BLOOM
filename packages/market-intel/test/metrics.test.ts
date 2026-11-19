import assert from "node:assert/strict";
import { test } from "node:test";
import { deriveTokenMetrics, type MetricEvent } from "../src/metrics.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const ALICE = "Alice1111111111111111111111111111111111111111";
const BOB = "Bob111111111111111111111111111111111111111111";

function trade(overrides: Partial<MetricEvent> & { payload?: Record<string, unknown> } = {}): MetricEvent {
  return {
    id: "t",
    kind: "trade",
    mint: MINT,
    blockTime: 1_700_000_000,
    payload: { price: 2, baseSize: 100n, quoteSize: 200n, trader: ALICE, side: "buy" },
    ...overrides,
  } as MetricEvent;
}

test("buys and sells are counted separately with volume", () => {
  const metrics = deriveTokenMetrics(
    [
      trade({ id: "a" }),
      trade({ id: "b", blockTime: 1_700_000_060, payload: { price: 3, baseSize: 50n, quoteSize: 150n, trader: ALICE, side: "sell" } }),
    ],
    MINT,
  );
  assert.equal(metrics.trades, 2);
  assert.equal(metrics.buys, 1);
  assert.equal(metrics.sells, 1);
  assert.equal(metrics.volumeQuote, 350n);
  assert.equal(metrics.price?.last, 3);
});

test("attribution counts what the payload actually carries", () => {
  const metrics = deriveTokenMetrics(
    [
      trade({ id: "a" }),
      trade({ id: "b", payload: { price: 2, baseSize: 10n, quoteSize: 20n, side: "buy" } }),
      trade({ id: "c", payload: { price: 2, baseSize: 10n, quoteSize: 20n, trader: BOB } }),
    ],
    MINT,
  );
  assert.equal(metrics.attributed, 1);
  assert.equal(metrics.unattributed, 2);
});

test("concentration is computed over net base held per trader", () => {
  const metrics = deriveTokenMetrics(
    [
      trade({ id: "a", payload: { price: 1, baseSize: 900n, quoteSize: 900n, trader: ALICE, side: "buy" } }),
      trade({ id: "b", payload: { price: 1, baseSize: 100n, quoteSize: 100n, trader: BOB, side: "buy" } }),
      trade({ id: "c", payload: { price: 1, baseSize: 50n, quoteSize: 50n, trader: BOB, side: "sell" } }),
    ],
    MINT,
  );
  assert.equal(metrics.uniqueTraders, 2);
  assert.ok(metrics.concentration !== null);
  assert.equal(metrics.concentration!.holderCount, 2);
  const owners = metrics.concentration!.top.map((holder) => holder.owner);
  assert.deepEqual(owners, [ALICE, BOB]);
  assert.ok(metrics.concentration!.top[0]!.share > 0.9);
});

test("a trader who sold everything is not a holder", () => {
  const metrics = deriveTokenMetrics(
    [
      trade({ id: "a", payload: { price: 1, baseSize: 10n, quoteSize: 10n, trader: ALICE, side: "buy" } }),
      trade({ id: "b", payload: { price: 1, baseSize: 10n, quoteSize: 10n, trader: ALICE, side: "sell" } }),
    ],
    MINT,
  );
  assert.equal(metrics.uniqueTraders, 1);
  assert.equal(metrics.concentration?.holderCount ?? 0, 0);
});

test("no trades means no price and no concentration", () => {
  const metrics = deriveTokenMetrics([], MINT);
  assert.equal(metrics.trades, 0);
  assert.equal(metrics.price, null);
  assert.equal(metrics.concentration, null);
  assert.equal(metrics.firstTradeAt, null);
});
