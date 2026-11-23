import assert from "node:assert/strict";
import { test } from "node:test";
import { liquidityDelivery } from "../src/liquidity-delivery.js";
import { liquidityDropAlert } from "../src/liquidity-drop.js";

test("a null alert produces no delivery at all", () => {
  assert.equal(liquidityDelivery(null, { channels: [], at: 1 }), null);
});

test("the delivery carries the alert message and mint unchanged", () => {
  const alert = liquidityDropAlert("MintA", { previousUsd: 10_000, currentUsd: 1_000 });
  assert.notEqual(alert, null);
  const delivery = liquidityDelivery(alert, { channels: ["webhook"], at: 1_700_000_000 });
  assert.equal(delivery?.ruleId, "liquidity-drop");
  assert.equal(delivery?.mint, "MintA");
  assert.equal(delivery?.message, alert?.message);
  assert.equal(delivery?.at, 1_700_000_000);
});