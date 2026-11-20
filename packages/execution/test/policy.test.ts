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
});

test("negative fees and out-of-range slippage are rejected", () => {
  assert.throws(() => parsePolicy({ priorityFeeSol: -1 }), /non-negative/);
  assert.throws(() => parsePolicy({ slippageBps: 100_001 }), /0 to 100000/);
  assert.throws(() => parsePolicy({ slippageBps: 1.5 }), /integer/);
});

test("the order ticket line reads in one pass", () => {
  assert.equal(describePolicy({ priorityFeeSol: 0.001, bribeSol: 0.001, slippageBps: 100, mev: "secure" }), "prio 0.001 SOL, bribe 0.001 SOL, slippage 1%, MEV secure");
});
