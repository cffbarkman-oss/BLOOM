// CLAUDE-execution-009: after the first tick the keeper took a trailing stop's distance from its
// own carried state, not from the order, so a stop the user tightened stayed on the old, looser
// distance while the fire reason printed the new one. The finding also asked to drop the state of
// closed orders and to refuse trailing buys or define them; only the distance was fixed (#21).
//
// Fixed by queue item `exec-03-keeper-age-trailing-mint` (post-merge Fable review of #48, H2, H3,
// M1 and Money 16 A): trailing buys are refused in v1; a closed order's mark is dropped once it is
// passed closed; the carried mark records its mint and a mark from another mint is refused; and a
// price-dependent order needs a maximum price age, so these stops carry one (60 s) and each input
// an observation time and slot. The gated copies of these checks live in
// packages/orders/test/keeper.test.ts and orders.test.ts.
//
// Migrated by queue item `exec-02-keeper-quote-binding` (H1): a price-dependent order records the
// quote it was set against (quote mint, venue and pool), each input names the same three for its
// price, and the carried mark records them too.
//
// Run from the repository root after `npm run build`:
//   node --test review-tests/execution/CLAUDE-execution-009.review.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, tick } from "../../packages/orders/dist/src/index.js";

const MINT = "SYNTHETIC-mint";
const OTHER_MINT = "SYNTHETIC-other-mint";
const QUOTE = { quoteMint: "SYNTHETIC-quote", venue: "pumpswap", pool: "SYNTHETIC-pool" };
const stop = (distanceBps, overrides = {}) => ({
  id: "trail", mint: MINT, side: "sell", positionId: "SYNTHETIC-position", sizeLamports: 1n,
  status: "open", createdAt: 1, trigger: { kind: "immediate" }, trailing: { distanceBps },
  settings: { slippageBps: 100, priorityLamports: 0n, maxPriceAgeSeconds: 60 }, quote: QUOTE, ...overrides,
});
const at = (now, price, mint = MINT) => ({ mint, now, price, priceSlot: 7, priceObservedAt: now - 5, ...QUOTE });

test("CLAUDE-execution-009: a tightened trailing stop applies from the next tick", () => {
  const first = tick([stop(5_000)], at(10, 100), emptyState());
  assert.equal(first.fired.length, 0);
  assert.deepEqual(first.state.trailing.trail, { highWater: 100, distanceBps: 5_000, mint: MINT, quote: QUOTE });

  // The user tightens the stop to 5%. A 10% fall from the peak must now fire it.
  const second = tick([stop(500)], at(20, 90), first.state);
  assert.equal(second.fired.length, 1, "the keeper is still using the old 50% distance");
  assert.equal(second.fired[0].evaluation.reason, "trailing stop: price 90 fell 500 bps below the high-water mark 100");
  assert.deepEqual(second.state.trailing.trail, { highWater: 100, distanceBps: 500, mint: MINT, quote: QUOTE });
  // The carried state is not edited in place.
  assert.deepEqual(first.state.trailing.trail, { highWater: 100, distanceBps: 5_000, mint: MINT, quote: QUOTE });
});

test("CLAUDE-execution-009: a loosened trailing stop stops firing, and the peak is kept", () => {
  const first = tick([stop(500)], at(10, 100), emptyState());
  const second = tick([stop(5_000)], at(20, 90), first.state);
  assert.equal(second.fired.length, 0);
  assert.deepEqual(second.waiting.map((w) => w.evaluation.state), ["not-met"]);
  assert.deepEqual(second.state.trailing.trail, { highWater: 100, distanceBps: 5_000, mint: MINT, quote: QUOTE });
  // Back to 5%: the peak of 100 was never lost, so 95 is the stop level again.
  assert.equal(tick([stop(500)], at(30, 95.1), second.state).fired.length, 0);
  assert.equal(tick([stop(500)], at(30, 95), second.state).fired.length, 1);
});

test("CLAUDE-execution-009: state written by an earlier keeper follows the order too", () => {
  const carried = { trailing: { trail: { highWater: 100, distanceBps: 5_000, mint: MINT, quote: QUOTE } } };
  assert.equal(tick([stop(500)], at(10, 94), carried).fired.length, 1);
  assert.equal(tick([stop(500)], at(10, 96), carried).fired.length, 0);
  // An entry from before the mint was recorded is not known to be this mint's: refused, not used.
  const unnamed = { trailing: { trail: { highWater: 100, distanceBps: 5_000 } } };
  const refused = tick([stop(500)], at(10, 94), unnamed);
  assert.deepEqual(refused.fired, []);
  assert.deepEqual(refused.refused.map((r) => r.evaluation.reason), ["carried trailing state names no mint"]);
  // Nor is an entry from before the quote binding was recorded (exec-02): it may be in another unit.
  const unbound = { trailing: { trail: { highWater: 100, distanceBps: 5_000, mint: MINT } } };
  const stale = tick([stop(500)], at(10, 94), unbound);
  assert.deepEqual(stale.fired, []);
  assert.deepEqual(stale.refused.map((r) => r.evaluation.reason), ["carried trailing state names no quote mint, venue and pool"]);
});

test("CLAUDE-execution-009: an unchanged trailing stop behaves as before", () => {
  const first = tick([stop(1_000)], at(10, 10), emptyState());
  const second = tick([stop(1_000)], at(20, 12), first.state);
  assert.equal(second.state.trailing.trail.highWater, 12);
  assert.equal(second.fired.length, 0);
  const third = tick([stop(1_000)], at(30, 10.8), second.state);
  assert.equal(third.fired.length, 1);
  assert.match(third.fired[0].evaluation.reason, /fell 1000 bps below the high-water mark 12$/);
});

test("CLAUDE-execution-009 (open part, Money 16 A): a trailing buy is refused, not fired", () => {
  // The post-merge review's probe: 500 bps from a high of 100, and the buy fired at 94.
  const carried = { trailing: { trail: { highWater: 100, distanceBps: 500, mint: MINT, quote: QUOTE } } };
  const buy = stop(500, { side: "buy", positionId: undefined });
  const result = tick([buy], at(10, 94), carried);
  assert.deepEqual(result.fired, [], "a trailing buy fired: " + result.fired[0]?.evaluation.reason);
  assert.deepEqual(result.refused.map((r) => r.evaluation.reason), ["invalid order: trailing buys are not supported in v1"]);
  assert.deepEqual(result.state, carried);
});

test("CLAUDE-execution-009 (open part): a closed order's state is dropped and not inherited by a reused id", () => {
  const first = tick([stop(500)], at(10, 100), emptyState());
  const closed = tick([stop(500, { status: "fired" })], at(20, 100), first.state);
  assert.deepEqual(closed.state, { trailing: {} }, "a closed stop's mark is carried for good");
  // A new stop that reuses the id starts from its own mark: 94 is not 5% under a fresh peak of 94.
  const reused = tick([stop(500)], at(30, 94), closed.state);
  assert.deepEqual(reused.fired, [], "the reused id inherited the closed stop's high-water mark");
});

test("CLAUDE-execution-009 (H3): one id on two mints never shares a high-water mark", () => {
  // The post-merge review's probe: stops share the id on mints A and B; A's tick builds a mark of 100.
  const fromA = tick([stop(500)], at(10, 100), emptyState());
  const onB = tick([stop(500, { mint: OTHER_MINT })], at(20, 1, OTHER_MINT), fromA.state);
  assert.deepEqual(onB.fired, [], "B's stop fired on A's mark: " + onB.fired[0]?.evaluation.reason);
  assert.deepEqual(onB.refused.map((r) => r.evaluation.reason), [
    "carried trailing state is for mint " + MINT + ", not this order's mint",
  ]);
  // Passed together in one tick, both are refused and the mark is not touched.
  const both = tick([stop(500), stop(500, { mint: OTHER_MINT })], at(20, 1), fromA.state);
  assert.deepEqual(both.fired, []);
  assert.equal(both.refused.length, 2);
  assert.deepEqual(both.state, fromA.state);
});
