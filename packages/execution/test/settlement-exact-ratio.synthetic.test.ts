import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SettlementError,
  reconcileSwap,
  type ObservedSwap,
  type SettlementReport,
  type SwapIntent,
} from "../src/settlement.js";

const intent = { inputMint: "synthetic-in", outputMint: "synthetic-out", inAmount: 10n, minOut: 8n };

test("one unit below 2^60 rounds to parity on display", () => {
  const quotedOut = 1n << 60n;
  const received = quotedOut - 1n;
  const report = reconcileSwap(
    { ...intent, quotedOut, minOut: quotedOut },
    { inputDelta: -intent.inAmount, outputDelta: received },
  );
  assert.equal(report.status, "shortfall");
  assert.equal(report.surplusOverMinimum, -1n);
  assert.deepEqual(report.realisedRatioOfQuote, { numerator: received, denominator: quotedOut });
  assert.equal(report.realisedFractionOfQuote, 1);
});

const cases = [
  { status: "filled", inputDelta: -10n, outputDelta: 14n, received: 14n },
  { status: "partial", inputDelta: -9n, outputDelta: 8n, received: 8n },
  { status: "excess-input", inputDelta: -11n, outputDelta: 12n, received: 12n },
  { status: "shortfall", inputDelta: -11n, outputDelta: 6n, received: 6n },
  { status: "empty", inputDelta: 0n, outputDelta: 0n, received: 0n },
  { status: "anomaly", inputDelta: 1n, outputDelta: 10n, received: 10n },
  { status: "anomaly", inputDelta: -10n, outputDelta: -1n, received: 0n },
];

test("positive quotes preserve raw amounts across all statuses", () => {
  const quotedOut = 12n;
  for (const { status, inputDelta, outputDelta, received } of cases) {
    const report = reconcileSwap({ ...intent, quotedOut }, { inputDelta, outputDelta });
    assert.equal(report.status, status);
    assert.deepEqual(report.realisedRatioOfQuote, { numerator: received, denominator: quotedOut }, status);
    assert.equal(report.realisedFractionOfQuote, Number(received) / Number(quotedOut), status);
  }
});

test("invalid quotes leave both ratios null across all statuses", () => {
  const invalidQuotes: unknown[] = [
    0n, -1n, undefined, null, 0, 12, NaN, Infinity, "12", true, [12n], {}, Object(12n), Symbol(),
    { [Symbol.toPrimitive]() { throw new Error("unexpected quote coercion"); } },
  ];
  for (const { status, inputDelta, outputDelta } of cases) {
    for (const [index, quote] of invalidQuotes.entries()) {
      const report = reconcileSwap({ ...intent, quotedOut: quote as bigint }, { inputDelta, outputDelta });
      const label = `${status} invalid quote #${index}`;
      assert.equal(report.status, status, label);
      assert.equal(report.realisedRatioOfQuote, null, label);
      assert.equal(report.realisedFractionOfQuote, null, label);
    }
  }
});

test("10,000 seeded swaps preserve settlement decisions and amounts", () => {
  let seed = 0x5eed2026;
  function next(): number {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  }
  const amount = () => (BigInt(next()) << 32n) | BigInt(next());
  const pick = <T>(values: T[]): T => values[next() % values.length];
  const withQuote = new Set<SettlementReport["status"]>();
  const withoutQuote = new Set<SettlementReport["status"]>();

  for (let i = 0; i < 10_000; i++) {
    const inAmount = amount() || 1n;
    const minOut = amount() || 1n;
    const quotedOut = pick([undefined, 0n, -1n, minOut, amount()]);
    const swap = { ...intent, inAmount, minOut, quotedOut };
    const observed = {
      inputDelta: pick([0n, 1n, -amount(), -inAmount, -inAmount - 1n, -inAmount + 1n]),
      outputDelta: pick([0n, -1n, amount(), minOut, minOut - 1n, minOut + 1n]),
    };
    const received = observed.outputDelta < 0n ? 0n : observed.outputDelta;
    const expected = frozenReconcileSwap(swap, observed);
    const actual = reconcileSwap(swap, observed);
    assert.equal(actual.status, expected.status, `status at ${i}`);
    assert.equal(actual.received, received, `received at ${i}`);
    assert.equal(actual.surplusOverMinimum, expected.surplusOverMinimum, `surplus at ${i}`);
    assert.equal(actual.spent, expected.spent, `spent at ${i}`);
    assert.equal(actual.excessInput, expected.excessInput, `excess at ${i}`);
    if (quotedOut === undefined || quotedOut <= 0n) {
      withoutQuote.add(actual.status);
      assert.equal(actual.realisedRatioOfQuote, null, `unknown ratio at ${i}`);
      assert.equal(actual.realisedFractionOfQuote, null, `unknown fraction at ${i}`);
    } else {
      withQuote.add(actual.status);
      assert.deepEqual(actual.realisedRatioOfQuote, { numerator: received, denominator: quotedOut }, `ratio at ${i}`);
      assert.equal(actual.realisedFractionOfQuote, expected.realisedFractionOfQuote, `display at ${i}`);
    }
  }
  const statuses = new Set(["filled", "partial", "excess-input", "shortfall", "empty", "anomaly"]);
  assert.deepEqual(withQuote, statuses);
  assert.deepEqual(withoutQuote, statuses);
});

// Frozen reconcileSwap body from origin/main (09fba774f8).
function frozenReconcileSwap(
  intent: SwapIntent,
  observed: ObservedSwap,
): Omit<SettlementReport, "realisedRatioOfQuote"> {
  if (typeof intent.minOut !== "bigint" || intent.minOut <= 0n) {
    throw new SettlementError("minOut must be a positive amount of base units");
  }
  if (typeof intent.inAmount !== "bigint" || intent.inAmount <= 0n) {
    throw new SettlementError("inAmount must be a positive amount of base units");
  }
  if (!observed || typeof observed.inputDelta !== "bigint" || typeof observed.outputDelta !== "bigint") {
    throw new SettlementError("observed deltas must be signed amounts of base units");
  }
  const received = observed.outputDelta > 0n ? observed.outputDelta : 0n;
  const spent = observed.inputDelta < 0n ? -observed.inputDelta : 0n;

  if (observed.inputDelta > 0n || observed.outputDelta < 0n) {
    const wrong = [
      ...(observed.inputDelta > 0n ? ["input mint grew by " + observed.inputDelta.toString()] : []),
      ...(observed.outputDelta < 0n ? ["output mint shrank by " + (-observed.outputDelta).toString()] : []),
    ];
    return {
      status: "anomaly",
      received,
      minimum: intent.minOut,
      surplusOverMinimum: received - intent.minOut,
      realisedFractionOfQuote:
        intent.quotedOut === undefined || intent.quotedOut === 0n
          ? null
          : Number(received) / Number(intent.quotedOut),
      spent,
      excessInput: spent > intent.inAmount ? spent - intent.inAmount : 0n,
      underSpent: spent < intent.inAmount,
      explanation: "wrong-sign balance delta: " + wrong.join(" and ") + " - not a swap this intent describes",
    };
  }

  if (received === 0n && spent === 0n) {
    return {
      status: "empty",
      received: 0n,
      minimum: intent.minOut,
      surplusOverMinimum: -intent.minOut,
      realisedFractionOfQuote: intent.quotedOut === undefined ? null : 0,
      spent: 0n,
      excessInput: 0n,
      underSpent: spent < intent.inAmount,
      explanation: "no balance change observed in either mint",
    };
  }

  const excessInput = spent > intent.inAmount ? spent - intent.inAmount : 0n;
  const shortfall = received < intent.minOut;
  if (shortfall) {
    return {
      status: "shortfall",
      received,
      minimum: intent.minOut,
      surplusOverMinimum: received - intent.minOut,
      realisedFractionOfQuote:
        intent.quotedOut === undefined || intent.quotedOut === 0n
          ? null
          : Number(received) / Number(intent.quotedOut),
      spent,
      excessInput,
      underSpent: spent < intent.inAmount,
      explanation:
        "received " + received.toString() + " against a minimum of " +
        intent.minOut.toString() + " - the guarantee was not honoured",
    };
  }

  const underSpent = spent < intent.inAmount;
  const realised =
    intent.quotedOut === undefined || intent.quotedOut === 0n
      ? null
      : Number(received) / Number(intent.quotedOut);

  return {
    status: excessInput > 0n ? "excess-input" : underSpent ? "partial" : "filled",
    received,
    minimum: intent.minOut,
    surplusOverMinimum: received - intent.minOut,
    realisedFractionOfQuote: realised,
    spent,
    excessInput,
    underSpent,
    explanation: excessInput > 0n ? "input debit exceeded intent by " + excessInput : underSpent
      ? "consumed " + spent.toString() + " of " + intent.inAmount.toString() + " requested"
      : "filled at or above the minimum",
  };
}
