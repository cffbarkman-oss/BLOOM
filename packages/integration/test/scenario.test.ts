import assert from "node:assert/strict";
import { test } from "node:test";
import { runScenario } from "../src/scenario.js";

test("every stage of the chain produces the next stage's input", () => {
  const report = runScenario();
  assert.equal(report.events, 2, "two trades indexed and stored");
  assert.ok(report.candles >= 1, "candles built from the stored trades");
  assert.equal(report.fills, 2, "both trades attributed to the wallet");
  assert.equal(report.realizedPnl, 500n, "buy 1000 for 100, sell for 1500");
  assert.match(report.label, /^creator of DezXAZ/, "the launch produced a creator label");
  assert.equal(report.claimValid, true, "the same wallet's claim verifies");
  assert.deepEqual(report.keeperFired, ["o-1"], "the stored price fired the order");
  assert.equal(report.pagePhase, "curve", "the page composed from the same store");
});

test("the scenario is deterministic", () => {
  const first = runScenario();
  const second = runScenario();
  assert.deepEqual(second, first);
});
