import assert from "node:assert/strict";
import { test } from "node:test";
import { SettlementError, reconcileSwap } from "../src/settlement.js";

const INTENT = {
  inputMint: "So11111111111111111111111111111111111111112",
  outputMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  inAmount: 1_000_000_000n,
  minOut: 3_190_000_000_000n,
  quotedOut: 3_219_646_412_000n,
};

test("a clean fill reports surplus over the minimum", () => {
  const report = reconcileSwap(INTENT, { inputDelta: -1_000_000_000n, outputDelta: 3_200_000_000_000n });
  assert.equal(report.status, "filled");
  assert.equal(report.received, 3_200_000_000_000n);
  assert.equal(report.surplusOverMinimum, 10_000_000_000n);
  assert.ok((report.realisedFractionOfQuote ?? 0) > 0.99);
});

test("output below the minimum is a shortfall, not a rounding issue", () => {
  const report = reconcileSwap(INTENT, { inputDelta: -1_000_000_000n, outputDelta: 3_000_000_000_000n });
  assert.equal(report.status, "shortfall");
  assert.ok(report.surplusOverMinimum < 0n);
  assert.match(report.explanation, /guarantee was not honoured/);
});

test("consuming less input than requested is a partial", () => {
  const report = reconcileSwap(INTENT, { inputDelta: -500_000_000n, outputDelta: 3_200_000_000_000n });
  assert.equal(report.status, "partial");
  assert.equal(report.spent, 500_000_000n);
  assert.equal(report.underSpent, true);
});

test("no movement at all is reported as empty", () => {
  const report = reconcileSwap(INTENT, { inputDelta: 0n, outputDelta: 0n });
  assert.equal(report.status, "empty");
  assert.equal(report.received, 0n);

  // CLAUDE-execution-012: before, +7 / -9 was clamped to "empty" with "no balance change observed".
  const wrongSign = reconcileSwap(INTENT, { inputDelta: 7n, outputDelta: -9n });
  assert.equal(wrongSign.status, "anomaly");
  assert.equal(wrongSign.received, 0n);
  assert.equal(wrongSign.spent, 0n);
  assert.equal(wrongSign.surplusOverMinimum, -INTENT.minOut);
  assert.match(wrongSign.explanation, /input mint grew by 7 and output mint shrank by 9/);
  const lostOutput = reconcileSwap(INTENT, { inputDelta: -INTENT.inAmount, outputDelta: -1n });
  assert.equal(lostOutput.status, "anomaly");
  assert.equal(lostOutput.spent, INTENT.inAmount);
  assert.match(lostOutput.explanation, /output mint shrank by 1 -/);
});

test("realised fraction is null without a quote to compare against", () => {
  const report = reconcileSwap(
    { ...INTENT, quotedOut: undefined },
    { inputDelta: -1_000_000_000n, outputDelta: 3_200_000_000_000n },
  );
  assert.equal(report.realisedFractionOfQuote, null);
});

test("a refund in the input mint is not treated as spend", () => {
  const report = reconcileSwap(INTENT, { inputDelta: 5_000n, outputDelta: 3_200_000_000_000n });
  assert.equal(report.spent, 0n);
  // CLAUDE-execution-012: an input mint that grew is a wrong-sign delta, reported as such (was "partial").
  assert.equal(report.status, "anomaly");
  assert.equal(report.received, 3_200_000_000_000n);
  assert.match(report.explanation, /input mint grew by 5000 -/);
});

test("AUD-040: excess input is visible independently of output shortfall", () => {
  for (const received of [INTENT.minOut, INTENT.minOut - 1n]) {
    const report = reconcileSwap(INTENT, { inputDelta: -INTENT.inAmount - 1n, outputDelta: received });
    assert.equal(report.excessInput, 1n);
    assert.equal(report.status, received < INTENT.minOut ? "shortfall" : "excess-input");
  }

  // CLAUDE-execution-012: before, minOut 0 made a full debit with nothing received a "filled".
  for (const minOut of [0n, -1n]) {
    assert.throws(() => reconcileSwap({ ...INTENT, minOut }, { inputDelta: -INTENT.inAmount, outputDelta: 0n }),
      (error: unknown) => error instanceof SettlementError && /minOut must be a positive amount/.test(error.message));
  }
  assert.equal(reconcileSwap({ ...INTENT, minOut: 1n }, { inputDelta: -INTENT.inAmount, outputDelta: 1n }).status, "filled");

  // rev-fable-pm-52 L1: a minimum that is not a bigint is refused, never compared as it is. A full
  // debit with nothing received must not come back as a fill because the minimum was "5" or missing.
  for (const minOut of [5, 3_190_000_000_000, "5", "3190000000000", 0, null, undefined, {}, [1n], true]) {
    assert.throws(() => reconcileSwap({ ...INTENT, minOut: minOut as unknown as bigint }, { inputDelta: -INTENT.inAmount, outputDelta: 0n }),
      (error: unknown) => error instanceof SettlementError && /minOut must be a positive amount/.test(error.message), String(minOut));
    assert.throws(() => reconcileSwap({ ...INTENT, minOut: minOut as unknown as bigint }, { inputDelta: -INTENT.inAmount, outputDelta: INTENT.quotedOut }),
      SettlementError, String(minOut));
  }
});
