import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { isFrontierPending } from "@bark/frontier";
import { StubCurveEngine, NotImplementedError } from "../src/index.js";
import type { CurveEngine, CurveParams, ExactRational, Quote } from "../src/index.js";
import { compareRationals, runCurveProperties } from "../src/harness.js";
import type { CurveEngineUnderTest } from "../src/harness.js";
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

function detectsEngine(engine: CurveEngine, property: string, detail: string, params: CurveParams = fixture.params): void {
  assert.throws(() => runCurveProperties(engine, params, seed), error => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /seed: 20261203/);
    assert.match(error.message, /Counterexample:/);
    assert.ok(error.cause instanceof Error);
    assert.equal(error.cause.message, "curve property [" + property + "]: " + detail);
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

test("rational comparison preserves equivalence and one-numerator-unit differences at large scales", () => {
  fc.assert(fc.property(
    fc.bigInt({ min: 2n ** 80n, max: 2n ** 120n }),
    fc.bigInt({ min: 1n, max: 2n ** 40n }),
    fc.bigInt({ min: 1n, max: 2n ** 40n }),
    (n, d, factor) => {
      const original = { numerator: n, denominator: d };
      const equivalent = { numerator: n * factor, denominator: d * factor };
      const larger = { ...equivalent, numerator: equivalent.numerator + 1n };
      assert.equal(compareRationals(original, equivalent), 0);
      assert.equal(compareRationals(original, larger), -1);
      assert.equal(compareRationals(larger, original), 1);
    },
  ), { seed, numRuns: 100 });
});

test("rational comparison rejects malformed values on either side and accepts exact zero", () => {
  const zero = { numerator: 0n, denominator: 1n };
  assert.equal(compareRationals(zero, { numerator: 0n, denominator: 2n ** 110n }), 0);
  for (const invalid of [
    { numerator: 1n, denominator: -1n },
    { numerator: 1, denominator: 1n },
    { numerator: 1n, denominator: 1 },
    { numerator: 1n },
    { denominator: 1n },
  ]) {
    assert.throws(() => compareRationals(invalid as ExactRational, zero), RangeError);
    assert.throws(() => compareRationals(zero, invalid as ExactRational), RangeError);
  }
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

test("harness rejects inconsistent prices at the same sold position", () => {
  class ChangingPrice extends SyntheticCurveEngine {
    private calls = 0n;
    override priceAt(): ExactRational {
      // A scripted response sequence increases even for repeated identical inputs.
      return { numerator: ++this.calls, denominator: 1n };
    }
  }
  detectsEngine(new ChangingPrice(), "monotonic-price", "price changed at the same sold position");
});

test("equal sold positions may return different encodings of the same rational price", () => {
  class EquivalentPrices extends SyntheticCurveEngine {
    private calls = 0n;
    override priceAt(): ExactRational {
      const scale = ++this.calls;
      return { numerator: scale, denominator: scale };
    }
  }
  runCurveProperties(new EquivalentPrices(), fixture.params, seed);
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

test("harness does not count solely zero-debit buys as paid round-trip coverage", () => {
  class ZeroDebit extends SyntheticCurveEngine {
    override quoteBuy(...args: Parameters<SyntheticCurveEngine["quoteBuy"]>) {
      return { ...super.quoteBuy(...args), amountIn: 0n };
    }
    override quoteSell(...args: Parameters<SyntheticCurveEngine["quoteSell"]>) {
      return { ...super.quoteSell(...args), amountOut: 0n, exactAmountOut: { numerator: 0n, denominator: 1n } };
    }
  }
  assert.throws(() => runCurveProperties(new ZeroDebit(), fixture.params, seed),
    /curve property \[test-domain\]: no paid positive-output buy\/sell round trip exercised/);
});

test("a paid positive-output buy followed by a dust sell still exercises the round trip", () => {
  class DustSell extends SyntheticCurveEngine {
    override quoteSell(...args: Parameters<SyntheticCurveEngine["quoteSell"]>) {
      return { ...super.quoteSell(...args), amountOut: 0n, exactAmountOut: { numerator: 1n, denominator: 2n } };
    }
  }
  runCurveProperties(new DustSell(), fixture.params, seed);
});

test("harness rejects invalid seeds, allocations, opening positions and graduation budgets", () => {
  for (const invalidSeed of [NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => runCurveProperties(new SyntheticCurveEngine(), fixture.params, invalidSeed),
      /curve property \[test-domain\]: integer seed required/);
  }
  for (const params of [
    { ...fixture.params, maxSupply: 9n },
    { ...fixture.params, maxSupply: 6n, saleInventory: 1n },
    { ...fixture.params, teamTokens: -1n, maxSupply: 6n },
    { ...fixture.params, grossPoolTokens: 3n, maxSupply: 7n },
  ]) {
    assert.throws(() => runCurveProperties(new SyntheticCurveEngine(), params, seed),
      /curve property \[test-domain\]: need explicit inventory allocation/);
  }
  class NonOpening extends SyntheticCurveEngine {
    override solve() { return { ...fixture.opening, tokensSold: 1n }; }
  }
  assert.throws(() => runCurveProperties(new NonOpening(), fixture.params, seed),
    /curve property \[quote-contract\]: solve must return an opening position/);
  for (const budget of [0n, -1n, 3 as unknown as bigint]) {
    class InvalidBudget extends SyntheticCurveEngine {
      override graduationThreshold() { return budget; }
    }
    assert.throws(() => runCurveProperties(new InvalidBudget(), fixture.params, seed),
      /curve property \[test-domain\]: need a positive opening buy budget/);
  }
});

test("harness requires explicit valid unit-resolved parameters before sampling an engine", () => {
  const invalidFields: Partial<CurveParams>[] = [
    { netQuoteTarget: undefined }, { netQuoteTarget: 3 as unknown as bigint }, { netQuoteTarget: -1n },
    { tokenDecimals: undefined }, { tokenDecimals: -1 }, { tokenDecimals: 1.5 },
    { tokenDecimals: Number.MAX_SAFE_INTEGER + 1 },
    { quoteAsset: undefined },
    { quoteAsset: { assetId: "", decimals: 0 } },
    { quoteAsset: { assetId: " ", decimals: 0 } },
    { quoteAsset: { assetId: "synthetic-quote" } as CurveParams["quoteAsset"] },
    { quoteAsset: { assetId: "synthetic-quote", decimals: -1 } },
    { openingPrice: undefined }, { openingPrice: { numerator: -1n, denominator: 1n } },
    { openingPrice: { numerator: 1n, denominator: 1 as unknown as bigint } },
    { terminalPrice: { numerator: 1n, denominator: 0n } },
    { feeRates: undefined },
  ];
  for (const key of Object.keys(fixture.params.feeRates)) {
    for (const value of [undefined, -1, 0.5, NaN, Infinity, "1"]) {
      invalidFields.push({ feeRates: { ...fixture.params.feeRates, [key]: value } });
    }
  }
  for (const fields of invalidFields) {
    assert.throws(() => runCurveProperties(new SyntheticCurveEngine(), { ...fixture.params, ...fields }, seed),
      /curve property \[test-domain\]: need explicit unit-resolved parameters/);
  }
});

test("harness rejects incomplete unit evidence in a recalibrated parameter set", () => {
  class MissingRevisedUnits extends SyntheticCurveEngine {
    override recalibrateForDeductions(...args: Parameters<SyntheticCurveEngine["recalibrateForDeductions"]>) {
      return { ...super.recalibrateForDeductions(...args), quoteAsset: undefined as unknown as CurveParams["quoteAsset"] };
    }
  }
  detectsEngine(new MissingRevisedUnits(), "recalibration", "revised parameters need explicit resolved units");
});

test("harness rejects malformed quote witnesses, backing, fees and sold-state evidence", () => {
  type AlterQuote = (quote: Quote<"buy">) => Quote<"buy">;
  const cases: readonly [AlterQuote, string, string][] = [
    [quote => ({ ...quote, exactAmountOut: { numerator: 1n, denominator: 0n } }),
      "floored-output", "invalid exact output witness"],
    [quote => ({ ...quote, stateAfter: { ...quote.stateAfter, actualQuoteReserve: undefined as unknown as bigint } }),
      "quote-contract", "actual backing must be explicit and non-negative"],
    [quote => ({ ...quote, stateAfter: { ...quote.stateAfter, virtualQuoteReserve: 0n } }),
      "constant-product", "pricing reserves must be positive"],
    [quote => ({ ...quote, fees: { ...quote.fees, creator: undefined as unknown as bigint } }),
      "fee-components", "fee amounts must be non-negative bigint values"],
    [quote => ({ ...quote, fees: { ...quote.fees, creator: -1n, service: 1n } }),
      "fee-components", "fee amounts must be non-negative bigint values"],
    [quote => ({ ...quote, amountIn: quote.input.amountIn + 1n }),
      "quote-contract", "invalid consumed input or output"],
    [quote => ({ ...quote, input: { ...quote.input, rounding: "ceil" } }),
      "quote-contract", "quote input mismatch"],
    [quote => ({ ...quote, stateAfter: { ...quote.stateAfter, tokensSold: 0n } }),
      "quote-contract", "sold position disagrees with quote"],
  ];
  for (const [alter, property, detail] of cases) {
    class InvalidQuote extends SyntheticCurveEngine {
      override quoteBuy(...args: Parameters<SyntheticCurveEngine["quoteBuy"]>) {
        return alter(super.quoteBuy(...args));
      }
    }
    detectsEngine(new InvalidQuote(), property, detail);
  }
});

test("round-trip harness rejects a sell that only consumes part of the received tokens", () => {
  class PartialSell extends SyntheticCurveEngine {
    override quoteSell(...args: Parameters<SyntheticCurveEngine["quoteSell"]>) {
      const quote = super.quoteSell(...args);
      return { ...quote, amountIn: 0n, amountOut: 0n, exactAmountOut: { numerator: 0n, denominator: 1n },
        stateAfter: { ...args[1] } };
    }
  }
  detectsEngine(new PartialSell(), "round-trip", "sell must consume the full purchased amount");
});

test("harness recalibration preserves historical as well as incremental gross deduction coverage", () => {
  const params = { ...fixture.params, maxSupply: 9n, grossPoolTokens: 5n };
  class ExistingDeductions extends SyntheticCurveEngine {
    constructor(private readonly omitHistoricalCoverage = false) { super(); }
    override recalibrateForDeductions(...args: Parameters<SyntheticCurveEngine["recalibrateForDeductions"]>) {
      // Scripted records for this synthetic parameter set. No deduction algorithm.
      switch (args[1].poolTokens) {
        case 0n: return { ...params };
        case 1n: return this.omitHistoricalCoverage ? { ...params }
          : { ...params, saleInventory: 2n, grossPoolTokens: 6n };
        case 2n: return { ...params, saleInventory: 1n, grossPoolTokens: 7n };
        default: throw new Error("outside synthetic fixture");
      }
    }
  }
  runCurveProperties(new ExistingDeductions(), params, seed);
  detectsEngine(new ExistingDeductions(true), "recalibration",
    "gross inventory did not cover deductions or allocations do not conserve supply", params);
});

// Sale 5, pools 2, team 1: the fixture records for deductions 0 to 2 still conserve the supply of 8.
const wide: CurveParams = { ...fixture.params, saleInventory: 5n, netPoolTokens: 2n, grossPoolTokens: 2n };

/** Records each requested deduction; refuses those above `refuseAbove` when it is set. */
class DeductionProbe extends SyntheticCurveEngine {
  readonly answered: bigint[] = [];
  readonly refused: bigint[] = [];
  constructor(private readonly refuseAbove?: bigint) { super(); }
  override recalibrateForDeductions(...args: Parameters<SyntheticCurveEngine["recalibrateForDeductions"]>) {
    const { poolTokens } = args[1];
    if (this.refuseAbove !== undefined && poolTokens > this.refuseAbove) {
      this.refused.push(poolTokens);
      throw new RangeError("synthetic refusal");
    }
    this.answered.push(poolTokens);
    return super.recalibrateForDeductions(...args);
  }
}

test("an engine with no declared bound is checked on deductions 0 to saleInventory - 1, as before", () => {
  const plain = new DeductionProbe(2n);
  runCurveProperties(plain, fixture.params, seed);
  // fast-check runs the examples first: zero, one and the structural maximum.
  assert.deepEqual(plain.answered.slice(0, 3), [0n, 1n, 2n]);
  assert.equal(plain.answered.length, 100);
  assert.ok(plain.answered.every(d => d >= 0n && d <= 2n));
  assert.deepEqual(plain.refused, []);
  // Declaring the structural maximum changes nothing: the same requests and no refusal probe.
  class StructuralBound extends DeductionProbe {
    maxDeduction(params: CurveParams) { return params.saleInventory - 1n; }
  }
  const declared = new StructuralBound(2n);
  runCurveProperties(declared, fixture.params, seed);
  assert.deepEqual(declared.answered, plain.answered);
  assert.deepEqual(declared.refused, []);
});

test("a declared bound narrows checked deductions and requires refusal of every deduction above it", () => {
  const seen: CurveParams[] = [];
  class Bounded extends DeductionProbe {
    maxDeduction(params: CurveParams) { seen.push(params); return 1n; }
  }
  const engine = new Bounded(1n);
  runCurveProperties(engine, wide, seed);
  // Read once, from the frozen snapshot rather than from the caller's object.
  assert.equal(seen.length, 1);
  assert.ok(Object.isFrozen(seen[0]));
  assert.notEqual(seen[0], wide);
  assert.deepEqual(seen[0], wide);
  // Examples first: 0, 1 and the bound itself; then 2 and 4, both ends of the refused range.
  assert.deepEqual(engine.answered.slice(0, 3), [0n, 1n, 1n]);
  assert.deepEqual(engine.refused.slice(0, 2), [2n, 4n]);
  assert.equal(engine.answered.length, 100);
  assert.equal(engine.refused.length, 100);
  // The generated cases alone, without the examples, cover each range exactly.
  assert.deepEqual(new Set(engine.answered.slice(3)), new Set([0n, 1n]));
  assert.deepEqual(new Set(engine.refused.slice(2)), new Set([2n, 3n, 4n]));
});

test("the harness fails an engine that answers any deduction above its declared bound", () => {
  // The fixture answers 2 with a record that passes every recalibration check: the bound is understated.
  class Understated extends SyntheticCurveEngine {
    maxDeduction() { return 1n; }
  }
  // Refuses right past the bound but answers at the top: the whole range is checked, not its edge.
  class AnswersAtTop extends Understated {
    override recalibrateForDeductions(...args: Parameters<SyntheticCurveEngine["recalibrateForDeductions"]>) {
      const { poolTokens } = args[1];
      if (poolTokens === 2n || poolTokens === 3n) throw new RangeError("synthetic refusal");
      if (poolTokens === 4n) return { ...args[0], saleInventory: 1n, grossPoolTokens: 6n };
      return super.recalibrateForDeductions(...args);
    }
  }
  for (const [engine, answered] of [[new Understated(), "2n"], [new AnswersAtTop(), "4n"]] as const) {
    assert.throws(() => runCurveProperties(engine, wide, seed), error => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /seed: 20261203/);
      assert.ok(error.message.includes("Counterexample: [" + answered + "]"), error.message);
      assert.ok(error.cause instanceof Error);
      assert.equal(error.cause.message,
        "curve property [recalibration]: engine answered a deduction above its declared bound");
      return true;
    });
  }
});

test("an invalid declared bound fails the test domain before the engine is sampled", () => {
  class Unsampled extends SyntheticCurveEngine {
    override solve(): never { throw new Error("engine sampled before its declared bound was checked"); }
  }
  const invalid = /curve property \[test-domain\]: maxDeduction must return a bigint in \[1, saleInventory - 1\]/;
  // Zero leaves no positive deduction, saleInventory (3) and above leave no sale, and only a bigint
  // counts: a method that returns undefined does not fall back to the structural maximum.
  for (const declared of [0n, -1n, 3n, 4n, 1, "1", undefined, null]) {
    class Invalid extends Unsampled {
      maxDeduction() { return declared as unknown as bigint; }
    }
    assert.throws(() => runCurveProperties(new Invalid(), fixture.params, seed), invalid);
  }
  const notMethod = Object.assign(new Unsampled(), { maxDeduction: 1n }) as unknown as CurveEngineUnderTest;
  assert.throws(() => runCurveProperties(notMethod, fixture.params, seed), invalid);
  // A declaration that throws stops the run with its own error.
  class Refusing extends Unsampled {
    maxDeduction(): bigint { throw new RangeError("no admissible deduction"); }
  }
  assert.throws(() => runCurveProperties(new Refusing(), fixture.params, seed),
    error => error instanceof RangeError && error.message === "no admissible deduction");
});

test("harness uses immutable input snapshots and samples both opening buy-budget boundaries", () => {
  const amounts = new Set<bigint>();
  const params: CurveParams = { ...fixture.params, feeRates: { ...fixture.params.feeRates },
    quoteAsset: { ...fixture.params.quoteAsset }, openingPrice: { ...fixture.params.openingPrice },
    terminalPrice: { ...fixture.params.terminalPrice } };
  class SnapshotCheckingEngine extends SyntheticCurveEngine {
    override solve(input: CurveParams) {
      assert.notEqual(input, params);
      for (const value of [input, input.feeRates, input.quoteAsset, input.openingPrice, input.terminalPrice]) {
        assert.ok(Object.isFrozen(value));
      }
      return super.solve(input);
    }
    override quoteBuy(...args: Parameters<SyntheticCurveEngine["quoteBuy"]>) {
      assert.ok(Object.isFrozen(args[1]));
      assert.ok(Object.isFrozen(args[2]));
      assert.equal(args[1].tokensSold, 0n);
      amounts.add(args[2].amountIn);
      return super.quoteBuy(...args);
    }
    override quoteSell(...args: Parameters<SyntheticCurveEngine["quoteSell"]>) {
      assert.ok(Object.isFrozen(args[1]));
      assert.ok(Object.isFrozen(args[2]));
      return super.quoteSell(...args);
    }
    override recalibrateForDeductions(...args: Parameters<SyntheticCurveEngine["recalibrateForDeductions"]>) {
      assert.ok(Object.isFrozen(args[1]));
      return super.recalibrateForDeductions(...args);
    }
  }
  runCurveProperties(new SnapshotCheckingEngine(), params, seed);
  assert.ok(amounts.has(1n));
  assert.ok(amounts.has(3n));
  assert.deepEqual(params, fixture.params);
  assert.ok(!Object.isFrozen(params));
  assert.ok(!Object.isFrozen(params.feeRates));
});

test("all six stub engine methods fail closed with the frontier TODO", () => {
  const engine = new StubCurveEngine();
  const { params, opening } = fixture;
  for (const [site, call] of [
    ["solve", () => engine.solve(params)],
    ["priceAt", () => engine.priceAt(params, 0n)],
    ["quoteBuy", () => engine.quoteBuy(params, opening, { side: "buy", amountIn: 1n, rounding: "floor" })],
    ["quoteSell", () => engine.quoteSell(params, opening, { side: "sell", amountIn: 1n, rounding: "floor" })],
    ["graduationThreshold", () => engine.graduationThreshold(params, opening)],
    ["recalibrateForDeductions", () => engine.recalibrateForDeductions(params, { poolTokens: 1n })],
  ] as const) {
    assert.throws(call, { name: "NotImplementedError", message: "TODO(frontier: F1)" });
    assert.throws(call, NotImplementedError);
    assert.throws(call, error => {
      assert.ok(isFrontierPending(error));
      assert.equal(error.item, "F1");
      assert.equal(error.site, "@bark/curve.StubCurveEngine." + site);
      assert.equal(error.question, "Q01");
      return true;
    });
  }
});

test("Configuration A real engine satisfies the property harness", {
  todo: "TODO(frontier: F1): substitute the implemented engine and unit-resolved Configuration A parameters (Q01/Q03)",
}, () => {
  // The actual engine does not exist yet; exercising the stub fails closed, rather than
  // passing a blank TODO. Replace both arguments when the frontier implementation lands.
  runCurveProperties(new StubCurveEngine(), fixture.params, seed);
});
