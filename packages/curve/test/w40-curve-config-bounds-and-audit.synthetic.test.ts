import assert from "node:assert/strict";
import { test } from "node:test";
import { FrontierPendingError } from "@bark/frontier";
import { ConfigurationError, parseConfigurationA, type ConfigurationA, type CurveParams } from "../src/index.js";
import { runCurveProperties, type CurveEngineUnderTest } from "../src/harness.js";
import { summarizeCurvePropertyAudit } from "../src/property-audit-matrix.js";
import { summarizeCurveProperties } from "../src/property-report.js";
import { fixture, SyntheticCurveEngine } from "./fixtures/engine.synthetic.js";

const seed = 20261229;
const configuration: ConfigurationA = Object.freeze({
  status: "PREFERRED planning values, not final",
  maxSupply: 8, saleInventory: 3, teamTokens: 1, netPoolTokens: 4, netQuoteEquivalent: 3,
  serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0,
  graduatedPoolFeeNote: "Synthetic only", openingPrice: "1", terminalPrice: "2",
});
const scenario = { id: "synthetic", configuration, params: fixture.params, seed };

function expectInvalid(field: string, changes: Partial<ConfigurationA>): void {
  const input = { ...configuration, ...changes };
  const before = { ...input };
  assert.throws(() => parseConfigurationA(input), error =>
    error instanceof ConfigurationError && error.message.includes(field), field);
  assert.deepEqual(input, before);
  assert.ok(!Object.isFrozen(input));
}

test("synthetic balanced allocations require positive sale and pool inventories", () => {
  for (const empty of [0, -0, -1]) {
    expectInvalid("saleInventory", { saleInventory: empty, teamTokens: 4 - empty });
    expectInvalid("netPoolTokens", { netPoolTokens: empty, teamTokens: 5 - empty });
    expectInvalid("netQuoteEquivalent", { netQuoteEquivalent: empty });
  }
  const minimum = { ...configuration, maxSupply: 2, saleInventory: 1, teamTokens: 0, netPoolTokens: 1, netQuoteEquivalent: 1 };
  assert.deepEqual(parseConfigurationA(minimum), minimum);
  expectInvalid("maxSupply", { maxSupply: 9 });
  for (const field of ["serviceBps", "creatorBps", "restrictedSupportBps", "poolBps"]) {
    for (const value of [-1, 0.1, 10_001, Number.NaN]) expectInvalid(field, { [field]: value });
    const upper = { ...configuration, [field]: 10_000 };
    assert.deepEqual(parseConfigurationA(upper), upper);
  }
});

test("synthetic planning snapshots retain only the validated primitives", () => {
  const input = { ...configuration };
  const reads: string[] = [];
  const shifting = new Proxy(input, {
    get(target, key, receiver) {
      if (key === "status" || key === "graduatedPoolFeeNote") {
        if (reads.includes(key)) return { mutable: true };
        reads.push(key);
      }
      return Reflect.get(target, key, receiver);
    },
  });
  const result = parseConfigurationA(shifting);
  assert.deepEqual(result, configuration);
  assert.ok(Object.isFrozen(result));
  assert.equal(Reflect.set(result, "saleInventory", 0), false);
  input.graduatedPoolFeeNote = "Changed synthetic note";
  assert.deepEqual(result, configuration);
});

test("refused synthetic reserves stop both reports before sampling", () => {
  let calls = 0;
  const engine = Object.assign(new SyntheticCurveEngine(), {
    maxDeduction() { calls++; return 2n; },
  });
  const input = { ...scenario, engine, configuration: { ...configuration, netPoolTokens: 0, saleInventory: 7 } };
  const matrix = summarizeCurvePropertyAudit([input]);
  assert.equal(matrix.verdict, "refused");
  assert.match(matrix.refusals[0].reason, /^configuration: netPoolTokens:/);
  const report = summarizeCurveProperties(engine, [input], seed);
  assert.match(report.cases[0].checks[0].detail, /^ConfigurationError: netPoolTokens:/);
  assert.deepEqual(report.counts, { pass: 0, fail: 1, "frontier-pending": 0, "not-run": 5 });
  assert.equal(calls, 0);
});

function pending(site: string): () => never {
  return () => { throw new FrontierPendingError("F1", "synthetic." + site); };
}

function reports(engine: CurveEngineUnderTest, params: CurveParams = fixture.params) {
  const input = { ...scenario, params, engine };
  const matrix = summarizeCurvePropertyAudit([input]);
  const report = summarizeCurveProperties(engine, [input], seed);
  const harness = report.cases[0].checks.find(check => check.name === "harness");
  assert.ok(harness);
  return { matrix, report, harness };
}

test("pending synthetic methods cannot hide a one-unit price dip", () => {
  const scale = 1n << 200n;
  for (const method of ["solve", "graduationThreshold", "quoteBuy", "quoteSell", "maxDeduction"] as const) {
    const engine = Object.assign(new SyntheticCurveEngine(), {
      [method]: pending(method),
      priceAt(_params: CurveParams, sold: bigint) {
        return { numerator: sold === 1n ? scale + 1n : scale, denominator: scale };
      },
    });
    const { matrix, harness } = reports(engine);
    assert.deepEqual([matrix.verdict, matrix.failed, matrix.pending], ["failed", 1, 0], method);
    assert.deepEqual(matrix.failingProperties, ["monotonic-price"], method);
    assert.equal(harness.status, "fail");
    assert.match(harness.detail, /\[monotonic-price\].*decreased/);
    assert.match(harness.detail, /seed: 20261229/);
  }
});

test("independent synthetic failures survive pending prices and missing round trips", () => {
  for (const method of ["solve", "quoteBuy", "quoteSell", "priceAt", "maxDeduction"] as const) {
    const engine = Object.assign(new SyntheticCurveEngine("recalibration-net"), { [method]: pending(method) });
    const { matrix, harness } = reports(engine);
    assert.equal(matrix.scenarios[0].failingProperty, "recalibration", method);
    assert.equal(harness.status, "fail");
    assert.match(harness.detail, /\[recalibration\]/);
  }
});

test("pending synthetic bounds retain only universally admitted deductions", () => {
  const probed = new Set<bigint>();
  class UnknownBound extends SyntheticCurveEngine {
    maxDeduction = pending("maxDeduction");
    override recalibrateForDeductions(...args: Parameters<SyntheticCurveEngine["recalibrateForDeductions"]>) {
      probed.add(args[1].poolTokens);
      return super.recalibrateForDeductions(...args);
    }
  }
  const { matrix, harness } = reports(new UnknownBound());
  assert.deepEqual(probed, new Set([0n, 1n]));
  assert.equal(matrix.verdict, "pending");
  assert.equal(harness.status, "frontier-pending");
  assert.match(harness.detail, /synthetic\.maxDeduction/);
});

test("pending synthetic quote replay reuses opening state and budget", () => {
  class Partial extends SyntheticCurveEngine {
    solves = 0;
    budgets = 0;
    override solve() { this.solves++; return { ...fixture.opening }; }
    override graduationThreshold() { this.budgets++; return 3n; }
    override quoteBuy(...args: Parameters<SyntheticCurveEngine["quoteBuy"]>) {
      if (args[2].amountIn === 1n) throw new FrontierPendingError("F1", "synthetic.buy");
      return super.quoteBuy(...args);
    }
  }
  const engine = new Partial("floored-output");
  const { matrix, harness } = reports(engine);
  assert.deepEqual(matrix.failingProperties, ["floored-output"]);
  assert.match(harness.detail, /Counterexample: \[2n\]/);
  assert.match(harness.detail, /frontier-pending runs skipped/);
  assert.deepEqual([engine.solves, engine.budgets], [2, 2]);
});

test("both synthetic reports keep all independent failures in stage order", () => {
  const falling = new SyntheticCurveEngine("monotonic-price");
  const engine = Object.assign(new SyntheticCurveEngine("fee-components"), {
    priceAt: falling.priceAt.bind(falling),
    recalibrateForDeductions() { return { ...fixture.params, maxSupply: 9n }; },
  });
  const first = reports(engine);
  const { matrix, report, harness } = first;
  assert.deepEqual(matrix.failingProperties, ["fee-components", "monotonic-price", "recalibration"]);
  assert.deepEqual([matrix.failed, matrix.pending, matrix.scenarios[0].failingProperty], [1, 0, "fee-components"]);
  const { additionalFailures } = matrix.scenarios[0];
  assert.deepEqual(additionalFailures, [
    { failingProperty: "monotonic-price", detail: "price decreased as sold position increased" },
    { failingProperty: "recalibration", detail: "net pool inventory lowered or fixed supply changed" },
  ]);
  assert.ok(Object.isFrozen(additionalFailures));
  assert.ok(additionalFailures.every(Object.isFrozen));
  assert.match(harness.detail, /\[fee-components\].*\[monotonic-price\].*\[recalibration\]/s);
  assert.equal(harness.detail.match(/Counterexample:/g)?.length, 3);
  assert.deepEqual(report.counts, { pass: 5, fail: 1, "frontier-pending": 0, "not-run": 0 });
  assert.deepEqual(reports(engine), first);
});

test("pending synthetic refusals supply no evidence of a bound", () => {
  class Unavailable extends SyntheticCurveEngine {
    maxDeduction() { return 1n; }
    override recalibrateForDeductions(...args: Parameters<SyntheticCurveEngine["recalibrateForDeductions"]>) {
      if (args[1].poolTokens > 1n) throw new FrontierPendingError("F1", "synthetic.refusal");
      return super.recalibrateForDeductions(...args);
    }
  }
  const { matrix, harness } = reports(new Unavailable());
  assert.deepEqual([matrix.verdict, matrix.pending, matrix.passed], ["pending", 1, 0]);
  assert.equal(harness.status, "frontier-pending");
  assert.match(harness.detail, /synthetic\.refusal/);
});

test("synthetic recalibration cannot empty the sale or corrupt units", () => {
  for (const change of [
    { saleInventory: 0n, grossPoolTokens: 7n },
    { netQuoteTarget: 0n },
    { feeRates: { ...fixture.params.feeRates, creatorBps: 10_001 } },
  ]) {
    class Broken extends SyntheticCurveEngine {
      override recalibrateForDeductions(...args: Parameters<SyntheticCurveEngine["recalibrateForDeductions"]>) {
        return { ...super.recalibrateForDeductions(...args), ...change };
      }
    }
    const { matrix, harness } = reports(new Broken());
    assert.deepEqual(matrix.failingProperties, ["recalibration"]);
    assert.equal(harness.status, "fail");
    assert.match(harness.detail, /\[recalibration\]/);
  }
});

test("synthetic ordering and engine stages share frozen parameter values", () => {
  for (const kind of ["matrix", "report", "direct"]) {
    let prices = 0, rates = 0;
    const params = {
      ...fixture.params,
      openingPrice: { get numerator() { return ++prices === 1 ? 1n : 3n; }, denominator: 1n },
      get feeRates() { rates++; return fixture.params.feeRates; },
    };
    const engine = Object.assign(new SyntheticCurveEngine(), {
      maxDeduction(p: CurveParams) {
        assert.deepEqual(p, fixture.params);
        for (const item of [p, p.feeRates, p.quoteAsset, p.openingPrice, p.terminalPrice]) {
          assert.ok(Object.isFrozen(item));
        }
        assert.equal(Reflect.set(p.feeRates, "serviceBps", 1), false);
        return 2n;
      },
    });
    const input = { ...scenario, params, engine };
    if (kind === "matrix") assert.equal(summarizeCurvePropertyAudit([input]).verdict, "passed");
    else if (kind === "report") assert.equal(summarizeCurveProperties(engine, [input], seed).verdict, "pass");
    else runCurveProperties(engine, params, seed);
    assert.deepEqual([prices, rates], [1, 1], kind);
    assert.ok(!Object.isFrozen(params.openingPrice));
    assert.ok(!Object.isFrozen(fixture.params.feeRates));
  }
});

test("pending synthetic deductions cannot mask an answered out-of-domain probe", () => {
  const engine = Object.assign(new SyntheticCurveEngine(), {
    maxDeduction() { return 1n; },
    recalibrateForDeductions(params: CurveParams, { poolTokens }: { poolTokens: bigint }) {
      if (poolTokens <= 1n) throw new FrontierPendingError("F1", "synthetic.deduction");
      return params;
    },
  });
  const { matrix, harness } = reports(engine);
  assert.equal(matrix.scenarios[0].failingProperty, "recalibration");
  assert.match(harness.detail, /engine answered a deduction above its declared bound/);
});

test("invalid or inherited synthetic parameters fail before engine calls", () => {
  let calls = 0;
  const engine = Object.assign(new SyntheticCurveEngine(), {
    maxDeduction() { calls++; return 2n; },
  });
  for (const change of [
    { netQuoteTarget: 0n },
    { quoteAsset: Object.create(fixture.params.quoteAsset) },
    { feeRates: Object.create(fixture.params.feeRates) },
    ...Object.keys(fixture.params.feeRates).map(key => ({ feeRates: { ...fixture.params.feeRates, [key]: 10_001 } })),
  ]) {
    const params = { ...fixture.params, ...change };
    assert.throws(() => runCurveProperties(engine, params, seed), /\[test-domain\]/);
    const { matrix, harness } = reports(engine, params);
    assert.deepEqual(matrix.failingProperties, ["test-domain"]);
    assert.equal(harness.status, "fail");
  }
  assert.equal(calls, 0);
});
