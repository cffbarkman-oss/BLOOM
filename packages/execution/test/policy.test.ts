import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_POLICY, describePolicy, parsePolicy } from "../src/policy.js";

test("the defaults match the documented terminal settings", () => {
  const { policy, warnings } = parsePolicy();
  assert.deepEqual(policy, DEFAULT_POLICY);
  assert.deepEqual(warnings, []);
});

test("an unknown MEV mode is refused rather than coerced", () => {
  assert.throws(() => parsePolicy({ mev: "maximum" as never }), /mev must be one of/);
});

test("high slippage with MEV off warns, and secure warns about latency", () => {
  const risky = parsePolicy({ slippageBps: 2_500, mev: "off" });
  assert.equal(risky.warnings.some((warning) => warning.includes("sandwich")), true);
  const secure = parsePolicy({ mev: "secure" });
  assert.equal(secure.warnings.some((warning) => warning.includes("whitelisted")), true);

  // CLAUDE-execution-013: before, only MEV off warned; the same 2000 bps threshold now warns in every mode.
  for (const mev of ["reduced", "secure"] as const) {
    assert.equal(parsePolicy({ slippageBps: 2_000, mev }).warnings.includes("slippage of 20% lets the trade fill far below the quote"), true);
    assert.equal(parsePolicy({ slippageBps: 1_999, mev }).warnings.some((warning) => warning.startsWith("slippage")), false);
  }
  assert.equal(parsePolicy({ slippageBps: 2_000, mev: "off" }).warnings.includes("slippage of 20% with MEV off is sandwich bait"), true);
});

test("negative fees and out-of-range slippage are rejected", () => {
  assert.throws(() => parsePolicy({ priorityFeeSol: -1 }), /non-negative/);
  // CLAUDE-execution-013 / owner pick N7 (8 Dec 2026): the ceiling is 10000 bps (was 100000).
  for (const slippageBps of [10_001, 100_000, 100_001]) {
    assert.throws(() => parsePolicy({ slippageBps }), /slippageBps must be an integer from 0 to 10000/);
  }
  assert.equal(parsePolicy({ slippageBps: 10_000 }).policy.slippageBps, 10_000);
  assert.throws(() => parsePolicy({ slippageBps: 1.5 }), /integer/);
  // rev-fable-pm-52 L1: the ceiling holds in each MEV mode, not only the default one.
  for (const mev of ["off", "reduced", "secure"] as const) {
    for (const slippageBps of [10_001, 100_000]) {
      assert.throws(() => parsePolicy({ slippageBps, mev }), /slippageBps must be an integer from 0 to 10000/, mev);
    }
    assert.deepEqual(parsePolicy({ slippageBps: 10_000, mev }).policy, { ...DEFAULT_POLICY, slippageBps: 10_000, mev });
  }

  // CLAUDE-execution-013: fees are whole lamports in the safe integer range (before, 1e9 SOL passed silently).
  assert.throws(() => parsePolicy({ priorityFeeSol: 1e9 }), /priorityFeeSol must be a non-negative safe integer in lamports/);
  assert.throws(() => parsePolicy({ bribeSol: 1e-10 }), /bribeSol must be a whole number of lamports/);
  assert.throws(() => parsePolicy({ priorityFeeSol: 0.0000000015 }), /priorityFeeSol must be a whole number of lamports/);
  assert.deepEqual(parsePolicy().lamports, { priorityFee: 1_000_000, bribe: 1_000_000 });
  assert.deepEqual(parsePolicy({ priorityFeeSol: 0, bribeSol: 0.000000001 }).lamports, { priorityFee: 0, bribe: 1 });
  assert.deepEqual(parsePolicy({ priorityFeeSol: 9_007_199.254740991 }).lamports.priorityFee, Number.MAX_SAFE_INTEGER);
});

test("the order ticket line reads in one pass", () => {
  assert.equal(describePolicy({ priorityFeeSol: 0.001, bribeSol: 0.001, slippageBps: 100, mev: "secure" }), "prio 0.001 SOL, bribe 0.001 SOL, slippage 1%, MEV secure");
});
