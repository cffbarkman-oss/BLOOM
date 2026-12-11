import assert from "node:assert/strict";
import { test } from "node:test";
import { runFailureScenario } from "../src/scenario.js";

test("every failure the map says must be survivable is survivable", () => {
  const report = runFailureScenario();

  // a reverted transaction is skipped, not indexed as a trade
  assert.equal(report.failedTransactionsSkipped, 1);
  assert.equal(report.eventsStored, 1);

  // a malformed trade is counted rather than crashing the extraction
  assert.equal(report.malformedTrades, 1);

  // an expired order is reported as expired while a live one still fires
  assert.deepEqual(report.expiredOrders, ["expired"]);
  assert.deepEqual(report.firedOrders, ["live"]);

  // a tampered claim fails with the specific reason, not a generic one
  assert.equal(report.tamperedClaimReason, "bad-signature");

  // an unsourced label is rejected before storage
  assert.ok(report.rejectedLabels > 0);
  assert.equal(report.labelsStored, 0);
});

test("the failure scenario is deterministic", () => {
  assert.deepEqual(runFailureScenario(), runFailureScenario());
});
