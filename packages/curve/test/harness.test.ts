import { test } from "node:test";
import assert from "node:assert/strict";
import { StubCurveEngine, NotImplementedError } from "../src/index.js";
import { compareRationals, runCurveProperties } from "../src/harness.js";
import { fixture, SyntheticCurveEngine } from "./fixtures/engine.synthetic.js";
import type { Fault } from "./fixtures/engine.synthetic.js";

const seed = 20261203;

function detects(fault: Fault, property: string): void {
  const run = () => runCurveProperties(new SyntheticCurveEngine(fault), fixture.params, seed);
  assert.throws(run, error => {
    assert.ok(error instanceof Error);
    // fast-check v4 retains the original assertion in Error.cause.
    // Verify the specific violation, not just the generic property failure.
    const cause = property === "test-domain" ? error : error.cause;
    assert.ok(cause instanceof Error);
    assert.ok(cause.message.includes("curve property [" + property + "]"), cause.message);
    if (property !== "test-domain") {
      assert.match(error.message, /seed: 20261203/);
      assert.match(error.message, /Counterexample:/);
    }
    return true;
  });
}

test("exact rational comparator is lossless above the safe integer range and rejects invalid witnesses", () => {
  const n = 2n ** 100n;
  assert.equal(compareRationals({ numerator: n, denominator: 3n }, { numerator: n * 2n, denominator: 6n }), 0);
  assert.equal(compareRationals({ numerator: n, denominator: 3n }, { numerator: n + 1n, denominator: 3n }), -1);
  assert.equal(compareRationals({ numerator: n + 1n, denominator: 3n }, { numerator: n, denominator: 3n }), 1);
  assert.throws(() => compareRationals({ numerator: 1n, denominator: 0n }, { numerator: 0n, denominator: 1n }), RangeError);
  assert.throws(() => compareRationals({ numerator: -1n, denominator: 1n }, { numerator: 0n, denominator: 1n }), RangeError);
});

test("harness accepts the passing synthetic control", () => {
  runCurveProperties(new SyntheticCurveEngine(), fixture.params, seed);
});

test("harness detects rounded output above exact rational on buy and sell", () => {
  detects("floored-output", "floored-output");
  detects("sell-floored-output", "floored-output");
});

test("harness detects profitable buy-sell round trip", () => {
  detects("round-trip", "round-trip");
});

test("harness detects price decreasing as more tokens are sold", () => {
  detects("monotonic-price", "monotonic-price");
});

test("harness detects constant-product decrease on buy and sell", () => {
  detects("constant-product", "constant-product");
  detects("sell-constant-product", "constant-product");
});

test("harness detects exceeding sale inventory", () => {
  detects("sale-inventory", "sale-inventory");
});

test("harness detects mismatched fee component sums on buy and sell", () => {
  detects("fee-components", "fee-components");
  detects("sell-fee-components", "fee-components");
});

test("harness detects lowered net pool tokens, changed supply and insufficient gross coverage", () => {
  detects("recalibration-net", "recalibration");
  detects("recalibration-supply", "recalibration");
  detects("recalibration-gross", "recalibration");
  detects("recalibration-hidden-net", "recalibration");
});

test("harness fails rather than passing a zero-output-only engine", () => {
  detects("no-positive-trade", "test-domain");
});

test("all six stub engine methods fail closed with the frontier TODO", () => {
  const engine = new StubCurveEngine();
  const { params, opening } = fixture;
  for (const call of [
    () => engine.solve(params),
    () => engine.priceAt(params, 0n),
    () => engine.quoteBuy(params, opening, { side: "buy", amountIn: 1n, rounding: "floor" }),
    () => engine.quoteSell(params, opening, { side: "sell", amountIn: 1n, rounding: "floor" }),
    () => engine.graduationThreshold(params, opening),
    () => engine.recalibrateForDeductions(params, { poolTokens: 1n }),
  ]) {
    assert.throws(call, { name: "NotImplementedError", message: "TODO(frontier)" });
    assert.throws(call, NotImplementedError);
  }
});

test("Configuration A real engine satisfies the property harness", {
  todo: "TODO(frontier): substitute the implemented engine and unit-resolved Configuration A parameters (Q01/Q03)",
}, () => {
  // The actual engine does not exist yet; exercising the stub fails closed, rather than
  // passing a blank TODO. Replace both arguments when the frontier implementation lands.
  runCurveProperties(new StubCurveEngine(), fixture.params, seed);
});
