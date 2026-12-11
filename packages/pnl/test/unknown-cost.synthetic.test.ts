import assert from "node:assert/strict";
import { test } from "node:test";
import { fillsFromEvents, type TradeEventLike } from "../src/fills.js";
import { computePosition, PnlError, type Fill } from "../src/pnl.js";

const wallet = "synthetic-wallet";
const mint = "synthetic-mint";
const event = (id: string, payload: Record<string, unknown>): TradeEventLike & { synthetic: true } => ({
  synthetic: true, id, kind: "trade", mint, blockTime: 10,
  payload: { price: 1, trader: wallet, side: "buy", ...payload },
});

test("AUD-054: unknown trade amounts have a distinct excluded-cost count, not an invented zero", () => {
  const result = fillsFromEvents([
    event("missing-quote", { baseSize: 1n }),
    event("missing-base", { quoteSize: 9n }),
    event("bad-price-and-missing-quote", { price: undefined, baseSize: 1n }),
    event("missing-trader", { trader: undefined, baseSize: 1n, quoteSize: 9n }),
    event("unknown-quote", { baseSize: 1n, quoteSize: 2n, quoteMint: "unknown", price: null }),
    event("known-zero", { baseSize: 1n, quoteSize: 0n }),
    event("known-cost", { baseSize: 1n, quoteSize: 5n }),
  ]);
  assert.equal(result.malformed, 4);
  assert.equal(result.unknownCost, 4);
  assert.equal(result.missingTrader, 1);
  assert.deepEqual(result.fills.map(fill => [fill.id, fill.quoteSize]), [["known-zero", 0n], ["known-cost", 5n]]);
  assert.equal(computePosition(result.fills, wallet, mint).costBasis, 5n);
});

test("AUD-054: invalid outer trade envelopes are counted without reaching totals", () => {
  const result = fillsFromEvents([
    null as unknown as TradeEventLike,
    { ...event("bad-mint", { baseSize: 1n, quoteSize: 2n }), mint: 123 as unknown as string },
    event("known-cost", { baseSize: 1n, quoteSize: 5n }),
  ]);
  assert.equal(result.malformed, 2);
  assert.deepEqual(result.fills.map(fill => fill.id), ["known-cost"]);
});

test("AUD-054: direct callers cannot bypass extraction with an absent quote amount", () => {
  const invalid = {
    synthetic: true, id: "missing-cost", wallet, mint, side: "buy", at: 1, baseSize: 1n,
  };
  assert.throws(() => computePosition([invalid as unknown as Fill], wallet, mint), PnlError);
});
