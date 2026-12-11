import assert from "node:assert/strict";
import { test } from "node:test";
import { dueTranches, planDca } from "../src/dca.js";

test("tranches sum exactly to the total, with the remainder in the last one", () => {
  const plan = planDca({ totalQuote: 1000n, tranches: 3, intervalSeconds: 3600, startedAt: 1_700_000_000 });
  assert.deepEqual(plan.tranches.map((tranche) => tranche.quote), [333n, 333n, 334n]);
  assert.equal(plan.tranches.reduce((sum, tranche) => sum + tranche.quote, 0n), 1000n);
  assert.deepEqual(plan.tranches.map((tranche) => tranche.at), [1_700_000_000, 1_700_003_600, 1_700_007_200]);
});

test("due tranches respect the clock and the first is immediate", () => {
  const plan = planDca({ totalQuote: 900n, tranches: 3, intervalSeconds: 60, startedAt: 1000 });
  assert.deepEqual(dueTranches(plan, 1000).map((tranche) => tranche.index), [0]);
  assert.deepEqual(dueTranches(plan, 1119).map((tranche) => tranche.index), [0, 1]);
  assert.deepEqual(dueTranches(plan, 1120).map((tranche) => tranche.index), [0, 1, 2]);
});

test("invalid schedules are refused instead of producing a lossy plan", () => {
  assert.throws(() => planDca({ totalQuote: 0n, tranches: 2, intervalSeconds: 60, startedAt: 0 }), /positive/);
  assert.throws(() => planDca({ totalQuote: 10n, tranches: 0, intervalSeconds: 60, startedAt: 0 }), /between 1 and 100/);
  assert.throws(() => planDca({ totalQuote: 10n, tranches: 2, intervalSeconds: 30, startedAt: 0 }), /at least 60/);
  assert.throws(() => dueTranches({ totalQuote: 0n, tranches: [] }, -1), /now/);
});

test("AUD-100: every tranche requires at least one base unit", () => {
  assert.throws(() => planDca({ totalQuote: 2n, tranches: 3, startedAt: 0, intervalSeconds: 60 }), /base unit/);
});
