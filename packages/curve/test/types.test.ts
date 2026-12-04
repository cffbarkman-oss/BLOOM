import { test } from "node:test";
import assert from "node:assert/strict";
import * as curve from "@bark/curve";
import * as harness from "@bark/curve/harness";
import type {
  CurveEngine, CurveParams, CurveState, ExactRational, FeeComponents, ProviderDeductions,
  ProviderFillAdapter, ProviderFillObservation, ProviderFinalFill, Quote, QuoteAsset, QuoteInput,
} from "@bark/curve";
import { fixture } from "./fixtures/engine.synthetic.js";

// Not invoked: these negative type checks fail the build if a public contract is weakened.
function amountBoundaries(params: CurveParams, state: CurveState, fees: FeeComponents): void {
  // @ts-expect-error curve supply uses bigint base units, not a display number
  const numericSupply: CurveParams = { ...params, maxSupply: 8 };
  const { grossPoolTokens: _gross, ...netOnly } = params;
  // @ts-expect-error gross and net pool inventories must both be explicit
  const missingGross: CurveParams = netOnly;
  // @ts-expect-error actual backing must be explicit even when zero
  const missingBacking: CurveState = { tokensSold: state.tokensSold, virtualTokenReserve: state.virtualTokenReserve, virtualQuoteReserve: state.virtualQuoteReserve };
  // @ts-expect-error rational denominators are bigint too
  const numericDenominator: ExactRational = { numerator: 1n, denominator: 2 };
  // @ts-expect-error fee components also use bigint base units
  const numericFee: FeeComponents = { ...fees, total: 0 };
  // @ts-expect-error quote asset decimals cannot be inferred
  const missingDecimals: QuoteAsset = { assetId: "synthetic-quote" };
  // @ts-expect-error absence of deduction evidence is not an explicit zero
  const missingDeduction: ProviderDeductions = {};
  void [numericSupply, missingGross, missingBacking, numericDenominator, numericFee, missingDecimals, missingDeduction];
}

function quoteAndFillBoundaries(engine: CurveEngine, params: CurveParams, state: CurveState,
  sell: QuoteInput<"sell">, quote: Quote<"buy">, observation: ProviderFillObservation): void {
  // @ts-expect-error a sell input is not a buy input
  engine.quoteBuy(params, state, sell);
  // @ts-expect-error quote input must explicitly select a rounding mode
  engine.quoteBuy(params, state, { side: "buy", amountIn: 1n });
  // @ts-expect-error exact-input quotes cannot take display numbers
  engine.quoteBuy(params, state, { side: "buy", amountIn: 1, rounding: "floor" });
  // @ts-expect-error hypothetical quote cannot be assigned to observed provider fill
  const filled: ProviderFinalFill = quote;
  // @ts-expect-error missing evidence must still produce an explicit observation
  const silentAdapter: ProviderFillAdapter = { adaptFinalFill: () => undefined };
  // @ts-expect-error unavailable evidence requires a reason
  const unavailable: ProviderFillObservation = { status: "unavailable" };
  // @ts-expect-error observed evidence requires a fill
  const observed: ProviderFillObservation = { status: "observed" };
  // @ts-expect-error observation must be narrowed before accessing the fill
  void observation.fill;
  void [filled, silentAdapter, unavailable, observed];
}

test("public curve entrypoints expose the engine and config separately from the development harness", () => {
  assert.equal(typeof curve.loadConfigurationA, "function");
  assert.equal(typeof curve.parseConfigurationA, "function");
  assert.equal(typeof curve.ConfigurationError, "function");
  assert.equal(typeof curve.StubCurveEngine, "function");
  assert.equal(typeof curve.NotImplementedError, "function");
  assert.equal(typeof harness.runCurveProperties, "function");
  assert.equal(typeof harness.compareRationals, "function");
  assert.equal(Object.hasOwn(curve, "runCurveProperties"), false);
  assert.equal(Object.hasOwn(curve, "compareRationals"), false);
});

test("public types require bigint amounts, explicit backing, units, fees, deductions and quote side/rounding", () => {
  assert.equal(typeof amountBoundaries, "function");
  assert.equal(typeof quoteAndFillBoundaries, "function");
});

test("public fill adapter types accept explicit unknown, unavailable and observed bigint evidence", () => {
  // Scripted synthetic observations only; no provider adaptation or fill logic.
  const fill: ProviderFinalFill = {
    fillReference: "synthetic-fill", side: "buy", tokenAmount: 2n ** 80n + 1n,
    quoteAmount: 0n, quoteAsset: fixture.params.quoteAsset, tokenDecimals: fixture.params.tokenDecimals,
  };
  const records: readonly ProviderFillObservation[] = [
    { status: "unknown" }, { status: "unavailable", reason: "synthetic not recorded" },
    { status: "observed", fill },
  ];
  for (const record of records) {
    const adapter: ProviderFillAdapter = { adaptFinalFill: () => record };
    const observation = adapter.adaptFinalFill({ synthetic: true });
    if (observation.status === "observed") {
      assert.equal(observation.fill.quoteAmount, 0n);
      assert.equal(observation.fill.tokenAmount, 2n ** 80n + 1n);
      assert.deepEqual(observation.fill.quoteAsset, fixture.params.quoteAsset);
    } else {
      assert.equal(Object.hasOwn(observation, "fill"), false);
      if (observation.status === "unavailable") assert.equal(observation.reason, "synthetic not recorded");
    }
    assert.equal(observation.status, record.status);
  }
});

test("frontier stub does not return quotes or recalibrated parameters for zero inputs, ceil mode or zero deduction", () => {
  const engine: CurveEngine = new curve.StubCurveEngine();
  const { params, opening } = fixture;
  for (const rounding of ["floor", "ceil"] as const) {
    for (const amountIn of [0n, 2n ** 80n + 1n]) {
      assert.throws(() => engine.quoteBuy(params, opening, { side: "buy", amountIn, rounding }),
        { name: "NotImplementedError", message: "TODO(frontier: F1)" });
      assert.throws(() => engine.quoteSell(params, opening, { side: "sell", amountIn, rounding }),
        { name: "NotImplementedError", message: "TODO(frontier: F1)" });
    }
  }
  assert.throws(() => engine.priceAt(params, params.saleInventory),
    { name: "NotImplementedError", message: "TODO(frontier: F1)" });
  assert.throws(() => engine.recalibrateForDeductions(params, { poolTokens: 0n }),
    { name: "NotImplementedError", message: "TODO(frontier: F1)" });
});

test("provider final-fill adapter qualified against actual provider evidence", {
  todo: "TODO(frontier: F2) Q01",
});
