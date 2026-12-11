import assert from "node:assert/strict";
import { test } from "node:test";
import { assertGatesPass, evaluateGates, GateRejectionError, type GateContext } from "../src/gates.js";

function context(overrides: Partial<GateContext> = {}): GateContext {
  return {
    now: 1_700_000_000,
    quoteReceivedAt: 1_700_000_000,
    maxQuoteAgeSeconds: 10,
    currentBlockHeight: 100,
    lastValidBlockHeight: 150,
    expectedOutLamports: 1_000n,
    minOutLamports: 950n,
    feeLamports: 5_000n,
    maxFeeLamports: 10_000n,
    sizeLamports: 1_000_000n,
    maxSizeLamports: 2_000_000n,
    balanceLamports: 1_100_000n,
    requiredLamports: 1_005_000n,
    ...overrides,
  };
}

test("a healthy order passes every gate", () => {
  assert.deepEqual(evaluateGates(context()), []);
  assert.doesNotThrow(() => assertGatesPass(context()));
});

test("a stale quote is named", () => {
  const rejections = evaluateGates(context({ now: 1_700_000_020 }));
  assert.equal(rejections.length, 1);
  assert.equal(rejections[0]?.gate, "quote-stale");
  assert.match(rejections[0]?.message ?? "", /20s old/);
});

test("an expired blockhash is refused before submission", () => {
  const rejections = evaluateGates(context({ currentBlockHeight: 151 }));
  assert.equal(rejections[0]?.gate, "blockhash-expired");
});

test("every failing gate is reported, not just the first", () => {
  const rejections = evaluateGates(
    context({ now: 1_700_000_030, currentBlockHeight: 200, feeLamports: 20_000n, expectedOutLamports: 900n }),
  );
  const gates = rejections.map((r) => r.gate).sort();
  assert.deepEqual(gates, ["blockhash-expired", "fee-above-limit", "quote-stale", "slippage"]);
});

test("balance must cover size plus fee, not size alone", () => {
  const rejections = evaluateGates(
    context({ balanceLamports: 1_001_000n, requiredLamports: 1_005_000n }),
  );
  assert.equal(rejections[0]?.gate, "insufficient-balance");
  assert.match(rejections[0]?.message ?? "", /not size plus fee/);
  // CLAUDE-execution-004: the requirement is derived from size plus fee; an understated
  // requiredLamports cannot approve a balance that covers neither.
  const understated = evaluateGates(context({ balanceLamports: 0n, requiredLamports: 0n, sizeLamports: 100n, feeLamports: 5n }));
  assert.deepEqual(understated.map((r) => r.gate), ["insufficient-balance"]);
  assert.deepEqual(evaluateGates(context({ balanceLamports: 1_005_000n, requiredLamports: 0n })), []);
  const rent = evaluateGates(context({ balanceLamports: 1_005_000n, requiredLamports: 1_007_000n }));
  assert.match(rent[0]?.message ?? "", /stated requirement 1007000/);
});

test("a zero size is refused even when everything else passes", () => {
  const rejections = evaluateGates(context({ sizeLamports: 0n }));
  assert.equal(rejections[0]?.gate, "amount-not-positive");
});

test("the error carries every rejection so a UI can show them together", () => {
  try {
    // Balance covers the derived size plus fee, so only the two intended gates fail.
    assertGatesPass(context({ now: 1_700_000_030, sizeLamports: 5_000_000n, balanceLamports: 5_005_000n }));
    assert.fail("should have thrown");
  } catch (error) {
    assert.ok(error instanceof GateRejectionError);
    assert.equal(error.rejections.length, 2);
    assert.match(error.message, /quote-stale/);
    assert.match(error.message, /size-above-limit/);
  }
});

test("AUD-160: unavailable and inconsistent observations refuse readiness", () => {
  for (const change of [{ now: NaN }, { now: 1 }, { quoteReceivedAt: Infinity }, { maxQuoteAgeSeconds: -1 },
    { currentBlockHeight: NaN }, { lastValidBlockHeight: Infinity }, { currentBlockHeight: -1 }]) {
    assert.throws(() => assertGatesPass(context(change)), GateRejectionError);
  }
  // CLAUDE-execution-004: missing, negative or non-bigint amounts are refused, never read as approval.
  const amounts = ["expectedOutLamports", "minOutLamports", "feeLamports", "maxFeeLamports", "sizeLamports",
    "maxSizeLamports", "balanceLamports", "requiredLamports"] as const;
  for (const field of amounts) {
    for (const value of [undefined, -1n, 5, "5", null]) {
      const partial = { ...context(), [field]: value } as unknown as GateContext;
      const rejections = evaluateGates(partial);
      assert.ok(rejections.some((r) => /unavailable or negative/.test(r.message)), field + " " + String(value) + " passed");
    }
  }
  const timesOnly = { now: 1, quoteReceivedAt: 1, maxQuoteAgeSeconds: 1, currentBlockHeight: 1, lastValidBlockHeight: 1 };
  assert.deepEqual(evaluateGates(timesOnly as GateContext).map((r) => r.gate).sort(),
    ["amount-not-positive", "fee-above-limit", "insufficient-balance", "size-above-limit", "slippage"]);
});
