import assert from "node:assert/strict";
import { test } from "node:test";
import { sentimentAlert } from "../src/sentiment-alert.js";
import { sentimentDelivery } from "../src/sentiment-delivery.js";

test("a null alert produces no delivery", () => {
  assert.equal(sentimentDelivery(null, { channels: [], at: 1 }), null);
});

test("the delivery carries the rule, mint and message unchanged", () => {
  const alert = sentimentAlert("MintA", { score: -0.8, posts: 9, authors: 6, confidence: 0.9, bullish: 0, bearish: 9 });
  const delivery = sentimentDelivery(alert, { channels: ["telegram"], at: 1_700_000_000 });
  assert.equal(delivery?.ruleId, "kol-sentiment");
  assert.equal(delivery?.mint, "MintA");
  assert.equal(delivery?.message, alert?.message);
  assert.deepEqual(delivery?.channels, ["telegram"]);
  assert.equal(delivery?.at, 1_700_000_000);
});
