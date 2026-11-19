import assert from "node:assert/strict";
import { test } from "node:test";
import { runMigrationScenario } from "../src/scenario.js";

test("a curve trade and an AMM trade form one continuous history", () => {
  const report = runMigrationScenario();
  assert.equal(report.events, 2, "both venues' trades are stored");
  assert.deepEqual(report.sources, ["pumpfun", "pumpswap"], "both sources survive indexing");
  assert.equal(report.candles, 2, "one candle per minute bucket, across the venue change");
  assert.equal(report.firstPrice, 2);
  assert.equal(report.lastPrice, 3);
  assert.equal(report.continuous, true, "the series does not restart at graduation");
  assert.equal(report.markers.length, 1, "the boundary is marked");
  assert.equal(report.markers[0]?.kind, "graduation");
  assert.equal(report.markers[0]?.time, 1_700_000_060, "the marker sits at the AMM trade's minute");
});
