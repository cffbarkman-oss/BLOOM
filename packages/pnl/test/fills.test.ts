import assert from "node:assert/strict";
import { test } from "node:test";
import { fillsFromEvents, type TradeEventLike } from "../src/fills.js";
import { computePosition } from "../src/pnl.js";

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
  const { fills } = fillsFromEvents([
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
});
