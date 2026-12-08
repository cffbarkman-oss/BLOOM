// CLAUDE-decoders-002: pump.fun buy quote sells more tokens than the curve holds.
import assert from "node:assert/strict";
import { test } from "node:test";
import { completionQuoteReserves, initialCurveState, quoteBuy } from "../../packages/pumpfun/dist/src/index.js";

test("a buy past completion never yields more than the real token reserves", () => {
  const state = initialCurveState();
  const budget = 100_000_000_000n; // completion needs about 85.005 SOL
  assert.ok(budget > completionQuoteReserves());
  let quote;
  try {
    quote = quoteBuy(state, budget);
  } catch {
    return; // refusing the over-fill is also acceptable
  }
  assert.ok(quote.tokensOut <= state.realTokenReserves,
    "tokensOut " + quote.tokensOut + " exceeds real reserves " + state.realTokenReserves);
  assert.ok(quote.state.realTokenReserves >= 0n, "negative real token reserves");
});

test("a completed curve is not quotable", () => {
  const done = { ...initialCurveState(), complete: true, realTokenReserves: 0n };
  assert.throws(() => quoteBuy(done, 1_000_000_000n), "completed curve returned a buy quote");
});
