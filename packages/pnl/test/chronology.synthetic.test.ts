import assert from "node:assert/strict";
import { test } from "node:test";
import { computePosition, PnlError, type Fill } from "../src/pnl.js";
import { fillsFromEvents, type TradeEventLike } from "../src/fills.js";

const wallet = "synthetic-wallet";
const mint = "synthetic-mint";
const fill = (id: string, at: number, order: Partial<Fill> = {}): Fill & { synthetic: true } =>
  ({ synthetic: true, id, at, wallet, mint, side: "buy", baseSize: 1n, quoteSize: 100n, ...order });

test("AUD-053: mixed timestamp fallback reversing a known same-slot transaction sequence is provisional", () => {
  const buy = fill("buy", 2, { slot: 1, transactionIndex: 2 });
  const sell = fill("sell", 1, { slot: 1, transactionIndex: 3, side: "sell", quoteSize: 150n });
  const legacy = fill("legacy", 3);
  const chain = computePosition([sell, buy], wallet, mint);
  assert.equal(chain.orderUnknown, false);
  assert.equal(chain.oversold, false);
  assert.equal(chain.realizedPnl, 50n);
  for (const rows of [[buy, sell, legacy], [legacy, sell, buy]]) {
    assert.equal(computePosition(rows, wallet, mint).orderUnknown, true);
  }
  assert.equal(computePosition([buy, { ...sell, at: 2.5 }, legacy], wallet, mint).orderUnknown, false);
});

test("AUD-053: a legacy row between known observations cannot hide a reversed local ordinal", () => {
  const transaction = { slot: 1, signature: "synthetic-signature", source: "pumpfun" };
  const earlier = fill("a", 3, { ...transaction, index: 2 });
  const later = fill("b", 1, { ...transaction, index: 3 });
  const legacy = fill("legacy", 2);
  for (const rows of [[earlier, legacy, later], [later, legacy, earlier]]) {
    assert.equal(computePosition(rows, wallet, mint).orderUnknown, true);
  }
  assert.equal(computePosition([{ ...earlier, at: 1 }, legacy, { ...later, at: 3 }], wallet, mint).orderUnknown, false);
});

test("AUD-053: source-less occurrence ordinals are not authoritative", () => {
  const transaction = { slot: 1, signature: "synthetic-signature", transactionIndex: 0 };
  const rows = [fill("a", 1, { ...transaction, index: 0 }), fill("b", 1, { ...transaction, index: 1 })];
  assert.equal(computePosition(rows, wallet, mint).orderUnknown, true);
  assert.equal(computePosition(rows.map(row => ({ ...row, source: "pumpfun" })), wallet, mint).orderUnknown, false);
});

test("AUD-053: malformed timestamps cannot enter timestamp fallback as chronological evidence", () => {
  const rows = [fill("valid", 1), fill("invalid", NaN)];
  assert.throws(() => computePosition(rows, wallet, mint), PnlError);
  const event: TradeEventLike & { synthetic: true } = {
    synthetic: true, id: "trade", kind: "trade", mint, blockTime: NaN,
    payload: { price: 1, baseSize: 1n, quoteSize: 100n, trader: wallet, side: "buy" },
  };
  assert.deepEqual(fillsFromEvents([event, { ...event, id: "valid", blockTime: 1 }]).fills.map(row => row.id), ["valid"]);
  assert.equal(fillsFromEvents([event]).malformed, 1);
});
