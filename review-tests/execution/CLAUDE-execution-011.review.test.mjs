// CLAUDE-execution-011: tick() and evaluate() validated neither the clock, the event time nor the
// order. With `market.now` missing an expired immediate order fired, and an event with no `at`
// fired an event order. The post-merge review of #48 added (M3, M4): any `trigger.op` but the exact
// string was read as "above", and an unknown `trigger.kind` or `trailing: null` threw and lost the
// whole tick. The review of that fix added: an order whose `status` is not one of the four strings
// (missing, null, "OPEN"), and an entry of `{}` or `[]`, was read as closed and skipped with no
// report.
//
// Fixed by queue item `prot-14-g6-invariants`: an input with no valid clock or event time is
// refused and reported for every order (not left waiting), and an order whose fields cannot be
// read is refused at the keeper boundary. The first two tests are the review's reproduction; the
// gated copies of these checks live in packages/orders/test/keeper.test.ts and orders.test.ts.
//
// Run from the repository root after `npm run build`:
//   node --test review-tests/execution/CLAUDE-execution-011.review.test.mjs
// Expected on 74c3c9a5 and on the trunk before the fix: FAIL (6 of 6).
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, evaluate, tick } from "../../packages/orders/dist/src/index.js";

const MINT = "SYNTHETIC-mint";
const order = (id, overrides = {}) => ({
  id, mint: MINT, side: "buy", sizeLamports: 1n, status: "open", createdAt: 1_000,
  trigger: { kind: "immediate" }, settings: { slippageBps: 100, priorityLamports: 0n }, ...overrides,
});
const reasons = (result) => result.refused.map((r) => r.evaluation.reason);

test("CLAUDE-execution-011: an expired immediate order does not fire when the clock is missing", () => {
  const expired = order("expired", { expiresAt: 1_050 });
  assert.equal(evaluate(expired, { mint: MINT, now: 1_100 }).decision, "expire", "control: it expires on a valid clock");
  for (const now of [undefined, null, NaN, -1]) {
    assert.notEqual(evaluate(expired, { mint: MINT, now }).decision, "fire", "fired with now " + String(now));
    const result = tick([expired], { mint: MINT, now }, emptyState());
    assert.deepEqual(result.fired, []);
    assert.deepEqual(reasons(result), ["market input has no valid clock"]);
    assert.deepEqual(result.waiting, [], "a missing clock is reported, not counted as waiting");
  }
});

test("CLAUDE-execution-011: an event with no time does not fire an event order", () => {
  const graduation = order("graduation", { trigger: { kind: "event", event: "graduation" } });
  const control = { mint: MINT, now: 1_100, lastEvent: { kind: "graduation", at: 1_080 } };
  assert.equal(evaluate(graduation, control).decision, "fire", "control: an event after creation fires it");
  for (const at of [undefined, null, NaN]) {
    const market = { mint: MINT, now: 1_100, lastEvent: { kind: "graduation", at } };
    assert.notEqual(evaluate(graduation, market).decision, "fire", "fired with at " + String(at));
    const result = tick([graduation], market, emptyState());
    assert.deepEqual(result.fired, []);
    assert.deepEqual(reasons(result), ["market input's last event has no valid time"]);
  }
});

test("CLAUDE-execution-011: a stop whose op is not exactly \"below\" or \"above\" does not fire", () => {
  // "below 5" at a price of 10 must not fire. "Below" and a missing op used to be read as "above".
  const settings = { slippageBps: 100, priorityLamports: 0n, maxPriceAgeSeconds: 60 };
  // exec-02: the stop names the quote it was set against, and the price the same quote mint, venue and pool
  const quote = { quoteMint: "SYNTHETIC-quote", venue: "pumpswap", pool: "SYNTHETIC-pool" };
  const market = { mint: MINT, now: 1_100, price: 10, priceSlot: 7, priceObservedAt: 1_090, ...quote };
  for (const op of ["Below", undefined, "BELOW", ""]) {
    const stop = order("stop", { side: "sell", settings, quote, trigger: { kind: "price", op, price: 5 } });
    const result = tick([stop], market, emptyState());
    assert.deepEqual(result.fired, [], "fired with op " + String(op));
    assert.deepEqual(reasons(result), ["invalid order: a price trigger must say above or below"]);
  }
});

test("CLAUDE-execution-011: one unreadable order does not lose the tick for the others", () => {
  const market = { mint: MINT, now: 1_100 };
  const lapsed = order("lapsed", { expiresAt: 1_050 });
  for (const broken of [
    order("kind", { trigger: { kind: "limit" } }),
    order("trailing", { side: "sell", trailing: null }),
    { ...order("id"), id: undefined },
    null,
    {},
    [],
  ]) {
    const result = tick([broken, order("live"), lapsed], market, emptyState());
    assert.deepEqual(result.fired.map((f) => f.order.id), ["live"]);
    assert.deepEqual(result.expired.map((e) => e.order.id), ["lapsed"], "another order's expiry is still decided");
    assert.equal(result.refused.length, 1);
    assert.equal(result.refused[0].order, broken);
    assert.equal(result.refused[0].evaluation.decision, "refuse");
  }
});

test("CLAUDE-execution-011: an order with no creation time does not fire on an event", () => {
  // `event.at <= undefined` is false, so "the event happened before this order" never applied.
  const undated = order("undated", { createdAt: undefined, trigger: { kind: "event", event: "graduation" } });
  const result = tick([undated], { mint: MINT, now: 1_100, lastEvent: { kind: "graduation", at: 900 } }, emptyState());
  assert.deepEqual(result.fired, []);
  assert.deepEqual(reasons(result), ["invalid order: invalid order lifetime"]);
});

test("CLAUDE-execution-011: an order whose status cannot be read is reported, not skipped as closed", () => {
  const market = { mint: MINT, now: 1_100 };
  for (const status of ["fired", "cancelled", "expired"]) {
    const closed = tick([order("closed", { status })], market, emptyState());
    assert.deepEqual([closed.fired, closed.expired, closed.refused, closed.waiting], [[], [], [], []], "control: " + status + " is skipped");
  }
  for (const status of [undefined, null, "OPEN", 7, ""]) {
    // an immediate order and a lapsed one: open, the first fires and the second expires
    const damaged = [order("stop", { status }), order("lapsed", { status, expiresAt: 1_050 })];
    for (const candidate of damaged) {
      assert.equal(evaluate(candidate, market).decision, "refuse", "status " + String(status) + " was decided as a definite state");
    }
    const result = tick(damaged, market, emptyState());
    assert.deepEqual(result.fired, []);
    assert.deepEqual(result.expired, []);
    assert.deepEqual(result.waiting, []);
    assert.deepEqual(reasons(result), [
      "invalid order: an order status must be open, fired, cancelled or expired",
      "invalid order: an order status must be open, fired, cancelled or expired",
    ], "status " + String(status) + " was dropped with no report");
  }
});
