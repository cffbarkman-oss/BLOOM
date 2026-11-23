import assert from "node:assert/strict";
import { test } from "node:test";
import { decayLabel, selectDecayCandidates } from "../src/decay.js";

const DAY = 86_400;

test("a pool that keeps a fifth of its liquidity after the horizon is a rug", () => {
  const decision = decayLabel({ liquidityUsd: 10_000, at: 0 }, { liquidityUsd: 1_000, at: DAY });
  assert.equal(decision.verdict, "rug");
  assert.equal(decision.decayed, true);
  assert.ok(Math.abs((decision.ratio ?? 0) - 0.1) < 1e-12);
  assert.equal(decision.reason.includes("10.0%"), true);
});

test("a dip before the horizon is not a death", () => {
  const decision = decayLabel({ liquidityUsd: 10_000, at: 0 }, { liquidityUsd: 100, at: 3_600 });
  assert.equal(decision.verdict, "unclear");
  assert.equal(decision.decayed, false);
  assert.equal(decision.reason.includes("before the horizon"), true);
});

test("persisting above the floor stays unclear, because survival needs volume evidence", () => {
  const decision = decayLabel({ liquidityUsd: 10_000, at: 0 }, { liquidityUsd: 5_000, at: 2 * DAY });
  assert.equal(decision.verdict, "unclear");
  assert.equal(decision.reason.includes("volume evidence"), true);
});

test("the thresholds and inputs are validated", () => {
  assert.throws(() => decayLabel({ liquidityUsd: 10, at: 0 }, { liquidityUsd: 1, at: DAY }, { floorRatio: 0 }), /floorRatio/);
  assert.throws(() => decayLabel({ liquidityUsd: 10, at: 0 }, { liquidityUsd: 1, at: DAY }, { horizonHours: 0 }), /horizonHours/);
  assert.throws(() => decayLabel({ liquidityUsd: 0, at: 0 }, { liquidityUsd: 1, at: DAY }), /initial liquidity/);
  assert.throws(() => decayLabel({ liquidityUsd: 10, at: 0 }, { liquidityUsd: -1, at: DAY }), /negative/);
});
test("untimed and zero-liquidity records are excluded from decay, and counted", () => {
  const selection = selectDecayCandidates([
    { mint: "a", capturedAt: 100, liquidityUsd: 50 },
    { mint: "b", liquidityUsd: 50 },
    { mint: "c", capturedAt: 100, liquidityUsd: 0 },
    { mint: "d", capturedAt: 100 },
  ]);
  assert.deepEqual(selection.candidates.map((record) => record.mint), ["a"]);
  assert.equal(selection.skippedUntimed, 1);
  assert.equal(selection.skippedZeroLiquidity, 2);
});
