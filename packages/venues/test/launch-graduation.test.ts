import assert from "node:assert/strict";
import { test } from "node:test";
import { graduationState, launchProgress } from "../src/launch-graduation.js";

test("progress is measured against the fund-raising target, not a price", () => {
  const progress = launchProgress({ realQuote: 1_968_421n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(progress.progressBps, 0);
  assert.equal(progress.progressPpm, 23);
  assert.equal(progress.eligible, false);
  assert.equal(graduationState(progress), "open");
});

test("the imminent band and eligibility are distinct states", () => {
  const near = launchProgress({ realQuote: 84_500_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(near.eligible, false);
  assert.equal(graduationState(near), "imminent");
  const over = launchProgress({ realQuote: 90_000_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(over.eligible, true);
  assert.equal(over.progressBps, 10_000);
  assert.equal(graduationState(over), "eligible");
});

test("a zero target is refused rather than dividing by zero", () => {
  assert.throws(() => launchProgress({ realQuote: 1n, totalQuoteFundRaising: 0n }), /target is zero/);
});
