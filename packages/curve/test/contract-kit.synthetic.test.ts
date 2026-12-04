import assert from "node:assert/strict";
import test from "node:test";
import { StubCurveEngine } from "../src/engine.js";
import type { CurveParams, CurveState, Quote, QuoteInput } from "../src/types.js";
import { runContractKit } from "@bark/curve/test-kit";
import { toy } from "../test-kit/vectors.synthetic.js";

test("F1 contract kit reports every current stub case pending", () => {
  const results = runContractKit(new StubCurveEngine());
  assert.equal(results.length, 32);
  assert.equal(new Set(results.map(row => row.id)).size, results.length);
  assert.ok(results.every(row => row.status === "frontier-pending"));
});

test("F1 contract kit detects a wrong opening reserve and price in a synthetic fake", () => {
  const fake = {
    synthetic: true,
    solve: (_params: CurveParams): CurveState => ({ ...toy.opening, actualQuoteReserve: 1n }),
    priceAt: () => ({ numerator: 0n, denominator: 1n }),
    quoteBuy: new StubCurveEngine().quoteBuy,
    quoteSell: new StubCurveEngine().quoteSell,
    graduationThreshold: new StubCurveEngine().graduationThreshold,
    recalibrateForDeductions: new StubCurveEngine().recalibrateForDeductions,
  };
  const results = runContractKit(fake);
  assert.equal(results.find(row => row.id === "calibration_toy")?.status, "fail");
  assert.equal(results.find(row => row.id === "calibration_a")?.status, "fail");
});

test("F1 kit distinguishes literal buy-5 vector from incorrect output even with the expected witness", () => {
  // §4 integer_floor_and_roundtrip / §5a A; this is a canned response
  // for the meta-test, not any curve computation or authorization.
  const scripted = (amountOut: bigint) => new class extends StubCurveEngine {
    readonly synthetic = true;
    override quoteBuy(_params: CurveParams, _state: CurveState, input: QuoteInput<"buy">): Quote<"buy"> {
      return {
        input, amountIn: 5n, amountOut,
        exactAmountOut: { numerator: 48n, denominator: 5n },
        fees: { service: 1n, creator: 0n, restrictedSupport: 0n, pool: 0n, total: 1n },
        stateAfter: { ...toy.afterBuy5 },
      };
    }
  }();
  assert.equal(runContractKit(scripted(9n)).find(row => row.id === "floor_output_optimal")?.status, "pass");
  assert.equal(runContractKit(scripted(8n)).find(row => row.id === "floor_output_optimal")?.status, "fail");
});

test("F1 kit does not confuse ordinary errors with frontier pending", () => {
  class Broken extends StubCurveEngine {
    override solve(): CurveState { throw new Error("frontier-pending"); }
  }
  assert.equal(runContractKit(new Broken()).find(row => row.id === "calibration_toy")?.status, "fail");
});

// TODO(frontier: F1) Bind qualified implementation and resolve missing vectors/interfaces.
test.todo("F1 contract kit passes all independently reviewed mathematical acceptance cases");
