import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_POLICY, MAX_PRIORITY_PLUS_TIP_LAMPORTS, WARN_PRIORITY_PLUS_TIP_LAMPORTS, describePolicy, parsePolicy } from "../src/policy.js";

test("the defaults match the documented terminal settings", () => {
  const { policy, warnings } = parsePolicy();
  assert.deepEqual(policy, DEFAULT_POLICY);
  // Money 15 A (11 Dec 2026): the defaults (0.001 + 0.001 SOL) are above the 0.001 SOL warn line, so they
  // warn. The defaults are a money amount and stay unchanged here.
  assert.deepEqual(warnings, ["priority fee plus tip is 0.002 SOL per transaction, above 0.001 SOL"]);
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
  // Money 15 A: the top of the safe range is still whole lamports, but the 0.01 SOL ceiling now refuses it.
  assert.throws(() => parsePolicy({ priorityFeeSol: 9_007_199.254740991 }), /priorityFeeSol plus bribeSol \(the tip\) must be at most 0\.01 SOL/);
});

test("priority fee plus tip is refused above 0.01 SOL and warns above 0.001 SOL per transaction (Money 15 A)", () => {
  // Owner decision Money 15 A (Charlie, 11 Dec 2026): reviewed constants; raising them needs Charlie's sign-off.
  assert.equal(MAX_PRIORITY_PLUS_TIP_LAMPORTS, 10_000_000);
  assert.equal(WARN_PRIORITY_PLUS_TIP_LAMPORTS, 1_000_000);
  const sol = (lamports: number) => lamports / 1_000_000_000;
  const ceiling = /^RangeError: priorityFeeSol plus bribeSol \(the tip\) must be at most 0\.01 SOL per transaction, got /;
  const costWarnings = (warnings: string[]) => warnings.filter((warning) => warning.startsWith("priority fee plus tip"));
  for (const mev of ["off", "reduced", "secure"] as const) {
    const run = (priorityFee: number, bribe: number) => parsePolicy({ priorityFeeSol: sol(priorityFee), bribeSol: sol(bribe), mev });
    // Exactly 0.01 SOL in total is allowed, however it is split; the bribe counts in every mode, "off" included.
    for (const [priorityFee, bribe] of [[10_000_000, 0], [0, 10_000_000], [5_000_000, 5_000_000], [9_999_999, 1]]) {
      const result = run(priorityFee, bribe);
      assert.deepEqual(result.lamports, { priorityFee, bribe }, mev);
      assert.deepEqual(costWarnings(result.warnings), ["priority fee plus tip is 0.01 SOL per transaction, above 0.001 SOL"], mev);
    }
    // One lamport more is refused, whichever part carries it.
    for (const [priorityFee, bribe] of [[10_000_001, 0], [0, 10_000_001], [10_000_000, 1], [1, 10_000_000], [5_000_001, 5_000_000]]) {
      assert.throws(() => run(priorityFee, bribe), (error: unknown) => error instanceof RangeError && ceiling.test(String(error)), `${mev} ${priorityFee}+${bribe}`);
    }
    // A typing slip of 9,000,000 SOL is whole lamports in the safe range, and the ceiling refuses it.
    assert.throws(() => parsePolicy({ priorityFeeSol: 9_000_000, bribeSol: 0.001, mev }),
      { name: "RangeError", message: "priorityFeeSol plus bribeSol (the tip) must be at most 0.01 SOL per transaction, got 9000000 + 0.001 SOL" });
    assert.throws(() => parsePolicy({ priorityFeeSol: 0, bribeSol: 9_000_000, mev }), ceiling);
    assert.throws(() => parsePolicy({ priorityFeeSol: 9_007_199.254740991, bribeSol: 9_007_199.254740991, mev }), ceiling);
    // The warn line: exactly 0.001 SOL does not warn; one lamport more does, with the total in SOL.
    for (const [priorityFee, bribe] of [[1_000_000, 0], [0, 1_000_000], [500_000, 500_000], [0, 0]]) {
      assert.deepEqual(costWarnings(run(priorityFee, bribe).warnings), [], `${mev} ${priorityFee}+${bribe}`);
    }
    for (const [priorityFee, bribe] of [[1_000_001, 0], [0, 1_000_001], [1_000_000, 1], [500_001, 500_000]]) {
      assert.deepEqual(costWarnings(run(priorityFee, bribe).warnings), ["priority fee plus tip is 0.001000001 SOL per transaction, above 0.001 SOL"], `${mev} ${priorityFee}+${bribe}`);
    }
    // The defaults (0.001 + 0.001 SOL) warn in every mode and are not changed by the ceiling.
    assert.deepEqual(costWarnings(parsePolicy({ mev }).warnings), ["priority fee plus tip is 0.002 SOL per transaction, above 0.001 SOL"], mev);
  }
});

test("the order ticket line reads in one pass", () => {
  assert.equal(describePolicy({ priorityFeeSol: 0.001, bribeSol: 0.001, slippageBps: 100, mev: "secure" }), "prio 0.001 SOL, bribe 0.001 SOL, slippage 1%, MEV secure");
});
