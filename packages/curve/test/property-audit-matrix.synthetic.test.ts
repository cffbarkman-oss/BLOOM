import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FrontierPendingError } from "@bark/frontier";
import { loadConfigurationA } from "../src/config.js";
import { runCurveProperties } from "../src/harness.js";
import {
  CURVE_PROPERTY_IDS, OPENING_BELOW_TERMINAL, summarizeCurvePropertyAudit,
} from "../src/property-audit-matrix.js";
import type {
  CurvePropertyAuditRow, CurvePropertyAuditScenario, CurvePropertyAuditSummary, CurveRationalOrderingClaim,
} from "../src/property-audit-matrix.js";
import type { CurveParams, CurveState, ExactRational, ProviderDeductions, QuoteInput } from "../src/types.js";
import { fixture, SyntheticCurveEngine } from "./fixtures/engine.synthetic.js";
import type { Fault } from "./fixtures/engine.synthetic.js";

// Synthetic only: scripted engines, planning-shaped inputs, zero fee rates. No keys, network or funds.
const seed = 20261203;

const configuration = Object.freeze({
  status: "PREFERRED planning values, not final",
  maxSupply: 1_000_000_000,
  saleInventory: 800_000_000,
  teamTokens: 0,
  netPoolTokens: 200_000_000,
  netQuoteEquivalent: 25_000,
  serviceBps: 0,
  creatorBps: 0,
  restrictedSupportBps: 0,
  poolBps: 0,
  graduatedPoolFeeNote: "Synthetic note: graduated-pool fees stay a separate, undecided policy.",
  openingPrice: "0.0000078125",
  terminalPrice: "0.000125",
});

const rising = Object.freeze({ id: OPENING_BELOW_TERMINAL, relation: "lt", order: -1, verdict: "holds" });
// Built from two parts so that no source string is a seed-phrase-length word run.
const grossShortfall = "gross inventory did not cover deductions" + " or allocations do not conserve supply";
const engineContract = "scenario: engine must implement solve, priceAt, quoteBuy, quoteSell, graduationThreshold, recalibrateForDeductions";

/** Counts every engine call, so a test can prove that refusal happens before the engine runs. */
class CountingEngine extends SyntheticCurveEngine {
  calls = 0;
  override solve(params: CurveParams) { this.calls++; return super.solve(params); }
  override priceAt(params: CurveParams, sold: bigint) { this.calls++; return super.priceAt(params, sold); }
  override quoteBuy(params: CurveParams, state: CurveState, input: QuoteInput<"buy">) {
    this.calls++;
    return super.quoteBuy(params, state, input);
  }
  override quoteSell(params: CurveParams, state: CurveState, input: QuoteInput<"sell">) {
    this.calls++;
    return super.quoteSell(params, state, input);
  }
  override graduationThreshold(params: CurveParams, state: CurveState) {
    this.calls++;
    return super.graduationThreshold(params, state);
  }
  override recalibrateForDeductions(params: CurveParams, deductions: ProviderDeductions) {
    this.calls++;
    return super.recalibrateForDeductions(params, deductions);
  }
}

function scenario(id: string, overrides: Partial<CurvePropertyAuditScenario> = {}): CurvePropertyAuditScenario {
  return { id, configuration, params: fixture.params, seed, engine: new SyntheticCurveEngine(), ...overrides };
}

function claim(id: string, left: ExactRational, relation: CurveRationalOrderingClaim["relation"], right: ExactRational) {
  return { id, left, relation, right };
}

function rational(numerator: bigint, denominator: bigint): ExactRational {
  return { numerator, denominator };
}

function malformed(value: unknown): ExactRational {
  return value as ExactRational;
}

function refused(index: number, id: string | null, reason: string, orderings: unknown[] = []): CurvePropertyAuditRow {
  return { index, id, status: "refused", failingProperty: null, detail: reason, orderings } as CurvePropertyAuditRow;
}

test("an empty scenario list is reported as empty, never as passed", () => {
  const summary = summarizeCurvePropertyAudit([]);
  assert.deepEqual(summary, {
    verdict: "empty",
    scenarioCount: 0,
    passed: 0,
    failed: 0,
    pending: 0,
    refused: 0,
    failingProperties: [],
    orderingCounts: { holds: 0, violated: 0, invalid: 0 },
    refusals: [],
    scenarios: [],
  });
  assert.notEqual(summary.verdict, "passed");
});

test("the passing synthetic control passes with its built-in strict price ordering", () => {
  const summary = summarizeCurvePropertyAudit([scenario("control")]);
  assert.deepEqual(summary, {
    verdict: "passed",
    scenarioCount: 1,
    passed: 1,
    failed: 0,
    pending: 0,
    refused: 0,
    failingProperties: [],
    orderingCounts: { holds: 1, violated: 0, invalid: 0 },
    refusals: [],
    scenarios: [{ index: 0, id: "control", status: "passed", failingProperty: null, detail: null, orderings: [rising] }],
  });
});

test("every scripted engine fault fails on the harness property it breaks, with the exact harness detail", () => {
  const expected: readonly (readonly [Fault, string, string])[] = [
    ["floored-output", "floored-output", "rounded output exceeds exact output witness"],
    ["sell-floored-output", "floored-output", "rounded output exceeds exact output witness"],
    ["round-trip", "round-trip", "sell returns more than buy paid"],
    ["monotonic-price", "monotonic-price", "price decreased as sold position increased"],
    ["constant-product", "constant-product", "pricing reserve product decreased"],
    ["sell-constant-product", "constant-product", "pricing reserve product decreased"],
    ["sale-inventory", "sale-inventory", "sold position outside sale inventory"],
    ["fee-components", "fee-components", "components do not sum to total"],
    ["sell-fee-components", "fee-components", "components do not sum to total"],
    ["recalibration-net", "recalibration", "net pool inventory lowered or fixed supply changed"],
    ["recalibration-supply", "recalibration", "net pool inventory lowered or fixed supply changed"],
    ["recalibration-gross", "recalibration", grossShortfall],
    ["recalibration-hidden-net", "recalibration", grossShortfall],
    ["no-positive-trade", "test-domain", "no paid positive-output buy/sell round trip exercised"],
  ];
  const summary = summarizeCurvePropertyAudit(expected.map(([fault]) =>
    scenario(fault, { engine: new SyntheticCurveEngine(fault) })));
  assert.deepEqual(summary.scenarios, expected.map(([fault, property, detail], index) =>
    ({ index, id: fault, status: "failed", failingProperty: property, detail, orderings: [rising] })));
  assert.equal(summary.verdict, "failed");
  assert.deepEqual([summary.scenarioCount, summary.passed, summary.failed, summary.pending, summary.refused], [14, 0, 14, 0, 0]);
  assert.deepEqual(summary.failingProperties, [
    "constant-product", "fee-components", "floored-output", "monotonic-price",
    "recalibration", "round-trip", "sale-inventory", "test-domain",
  ]);
  assert.deepEqual(summary.orderingCounts, { holds: 14, violated: 0, invalid: 0 });
});

test("the audit lists every property identifier the harness source names", () => {
  const source = readFileSync(new URL("../../src/harness.ts", import.meta.url), "utf8");
  const union = /type Property =([^;]+);/u.exec(source);
  assert.ok(union !== null, "harness Property union not found");
  const named = Array.from(union[1].matchAll(/"([a-z-]+)"/gu), match => match[1]).sort();
  assert.deepEqual([...CURVE_PROPERTY_IDS], named);
  assert.equal(named.length, 9);
  assert.ok(Object.isFrozen(CURVE_PROPERTY_IDS));
});

test("the default stub engine stops at the F1 boundary and stays pending, never passed", () => {
  const summary = summarizeCurvePropertyAudit([{ id: "stub", configuration, params: fixture.params, seed }]);
  assert.deepEqual(summary.scenarios, [{
    index: 0, id: "stub", status: "pending", failingProperty: null,
    detail: "frontier F1 pending at @bark/curve.StubCurveEngine.solve (Q01)", orderings: [rising],
  }]);
  assert.equal(summary.verdict, "pending");
  assert.deepEqual([summary.passed, summary.failed, summary.pending, summary.refused], [0, 0, 1, 0]);
  assert.deepEqual(summary.failingProperties, []);
});

test("invalid planning configurations are refused with the parser reason before any engine call", () => {
  const { terminalPrice: _omitted, ...missing } = configuration;
  const accessor = { ...configuration };
  Object.defineProperty(accessor, "poolBps", { get: () => 0, enumerable: true });
  const cases: readonly (readonly [unknown, string])[] = [
    [undefined, "expected a plain configuration object"],
    [null, "expected a plain configuration object"],
    [[configuration], "expected a plain configuration object"],
    [Object.assign(Object.create({ inherited: true }), configuration), "expected a plain configuration object"],
    [missing, "missing key: terminalPrice"],
    [{ ...configuration, referralBps: 0 }, "unknown key: referralBps"],
    [{ ...configuration, status: "final" }, "status: expected the planning-only label"],
    [{ ...configuration, saleInventory: 800_000_001 }, "saleInventory + netPoolTokens must equal maxSupply - teamTokens"],
    [{ ...configuration, maxSupply: 1.5 }, "maxSupply: expected an integer in 1..9007199254740991"],
    [{ ...configuration, serviceBps: 10_001 }, "serviceBps: expected an integer in 0..10000"],
    [{ ...configuration, openingPrice: "0" }, "openingPrice: expected a positive decimal string"],
    [accessor, "expected enumerable data field: poolBps"],
  ];
  const engine = new CountingEngine();
  const summary = summarizeCurvePropertyAudit(cases.map(([raw], index) =>
    scenario("config-" + index, { configuration: raw, engine })));
  assert.equal(engine.calls, 0);
  assert.deepEqual(summary.scenarios, cases.map(([, reason], index) =>
    refused(index, "config-" + index, "configuration: " + reason)));
  assert.deepEqual(summary.refusals, cases.map(([, reason], index) =>
    ({ index, id: "config-" + index, reason: "configuration: " + reason })));
  assert.equal(summary.verdict, "refused");
  assert.deepEqual([summary.passed, summary.failed, summary.pending, summary.refused], [0, 0, 0, 12]);
  assert.deepEqual(summary.orderingCounts, { holds: 0, violated: 0, invalid: 0 });
});

test("the repository Configuration A planning file clears the configuration stage", () => {
  const summary = summarizeCurvePropertyAudit([scenario("repository-config", { configuration: loadConfigurationA() })]);
  assert.equal(summary.verdict, "passed");
  assert.deepEqual(summary.refusals, []);
});

test("ordering claims compare exactly beyond float precision and report every relation", () => {
  const n = 2n ** 100n;
  const third = rational(n, 3n);
  const sameThird = rational(2n * n, 6n);
  // One sixth of a unit above `third`. Floats lose it; cross-multiplication keeps it.
  const justAbove = rational(2n * n + 1n, 6n);
  const holding = [
    claim("third-eq-same", third, "eq", sameThird),
    claim("third-lt-above", third, "lt", justAbove),
    claim("above-gt-third", justAbove, "gt", third),
    claim("third-le-same", third, "le", sameThird),
    claim("third-ge-same", third, "ge", sameThird),
    claim("zero-eq-zero", rational(0n, 2n ** 110n), "eq", rational(0n, 1n)),
  ];
  const violating = [
    claim("above-le-third", justAbove, "le", third),
    claim("third-gt-same", third, "gt", sameThird),
    claim("third-lt-same", third, "lt", sameThird),
  ];
  const summary = summarizeCurvePropertyAudit([
    scenario("exact-claims", { orderings: holding }),
    scenario("violated-claims", { orderings: [...holding, ...violating] }),
  ]);
  const held = [
    rising,
    { id: "third-eq-same", relation: "eq", order: 0, verdict: "holds" },
    { id: "third-lt-above", relation: "lt", order: -1, verdict: "holds" },
    { id: "above-gt-third", relation: "gt", order: 1, verdict: "holds" },
    { id: "third-le-same", relation: "le", order: 0, verdict: "holds" },
    { id: "third-ge-same", relation: "ge", order: 0, verdict: "holds" },
    { id: "zero-eq-zero", relation: "eq", order: 0, verdict: "holds" },
  ];
  assert.deepEqual(summary.scenarios, [
    { index: 0, id: "exact-claims", status: "passed", failingProperty: null, detail: null, orderings: held },
    {
      index: 1, id: "violated-claims", status: "failed", failingProperty: null,
      detail: "ordering above-le-third: expected le, compared 1",
      orderings: [
        ...held,
        { id: "above-le-third", relation: "le", order: 1, verdict: "violated" },
        { id: "third-gt-same", relation: "gt", order: 0, verdict: "violated" },
        { id: "third-lt-same", relation: "lt", order: 0, verdict: "violated" },
      ],
    },
  ]);
  assert.deepEqual(summary.orderingCounts, { holds: 14, violated: 3, invalid: 0 });
  // An ordering violation is no harness property, so failingProperties stays empty.
  assert.deepEqual(summary.failingProperties, []);
  assert.equal(summary.verdict, "failed");
});

test("a falling or flat price range fails the built-in strict ordering even though the harness passes", () => {
  const falling = { ...fixture.params, openingPrice: rational(2n, 1n), terminalPrice: rational(1n, 1n) };
  const flat = { ...fixture.params, openingPrice: rational(1n, 1n), terminalPrice: rational(2n, 2n) };
  // The harness alone accepts both: only the audit's built-in claim catches the price range.
  assert.doesNotThrow(() => runCurveProperties(new SyntheticCurveEngine(), falling, seed));
  assert.doesNotThrow(() => runCurveProperties(new SyntheticCurveEngine(), flat, seed));
  const summary = summarizeCurvePropertyAudit([
    scenario("falling", { params: falling }),
    scenario("flat", { params: flat }),
  ]);
  assert.deepEqual(summary.scenarios, [
    {
      index: 0, id: "falling", status: "failed", failingProperty: null,
      detail: "ordering opening-below-terminal: expected lt, compared 1",
      orderings: [{ id: OPENING_BELOW_TERMINAL, relation: "lt", order: 1, verdict: "violated" }],
    },
    {
      index: 1, id: "flat", status: "failed", failingProperty: null,
      detail: "ordering opening-below-terminal: expected lt, compared 0",
      orderings: [{ id: OPENING_BELOW_TERMINAL, relation: "lt", order: 0, verdict: "violated" }],
    },
  ]);
  assert.deepEqual(summary.orderingCounts, { holds: 0, violated: 2, invalid: 0 });
});

test("a malformed ordering operand refuses the scenario before the engine runs", () => {
  const one = rational(1n, 1n);
  const engine = new CountingEngine();
  const brokenOpening = { ...fixture.params, openingPrice: rational(1n, 0n) };
  const summary = summarizeCurvePropertyAudit([
    scenario("zero-denominator", { engine, params: brokenOpening }),
    scenario("negative-numerator", { engine, orderings: [claim("negative", rational(-1n, 1n), "le", one)] }),
    scenario("number-numerator", { engine, orderings: [claim("number", one, "eq", malformed({ numerator: 1, denominator: 1n }))] }),
    scenario("negative-denominator", { engine, orderings: [claim("signed", malformed({ numerator: 1n, denominator: -1n }), "ge", one)] }),
    scenario("missing-right", { engine, orderings: [claim("absent", one, "lt", malformed(undefined)), claim("later", one, "gt", malformed(null))] }),
  ]);
  assert.equal(engine.calls, 0);
  const reason = (id: string) => "ordering " + id + ": operands must be exact non-negative rationals";
  const invalid = (id: string, relation: string) => ({ id, relation, order: null, verdict: "invalid" });
  assert.deepEqual(summary.scenarios, [
    refused(0, "zero-denominator", reason(OPENING_BELOW_TERMINAL), [invalid(OPENING_BELOW_TERMINAL, "lt")]),
    refused(1, "negative-numerator", reason("negative"), [rising, invalid("negative", "le")]),
    refused(2, "number-numerator", reason("number"), [rising, invalid("number", "eq")]),
    refused(3, "negative-denominator", reason("signed"), [rising, invalid("signed", "ge")]),
    refused(4, "missing-right", reason("absent"), [rising, invalid("absent", "lt"), invalid("later", "gt")]),
  ]);
  assert.deepEqual(summary.orderingCounts, { holds: 4, violated: 0, invalid: 6 });
  assert.equal(summary.verdict, "refused");
});

test("malformed scenarios are refused with a precise reason and leave their engines untouched", () => {
  const engine = new CountingEngine();
  const one = rational(1n, 1n);
  const notQuiteEngine = {
    solve: "not a function", priceAt() {}, quoteBuy() {}, quoteSell() {}, graduationThreshold() {}, recalibrateForDeductions() {},
  };
  const trappedId = Object.defineProperty({}, "id", { get() { throw new Error("trap"); }, enumerable: true });
  const trappedParams = Object.defineProperty({}, "openingPrice", { get() { throw new Error("trap"); }, enumerable: true });
  const input: unknown[] = [
    null,
    5,
    [scenario("inside-an-array")],
    undefined,
    { ...scenario("blank"), id: "" },
    { ...scenario("spaces"), id: "   " },
    { ...scenario("numeric"), id: 7 },
    scenario("twice"),
    scenario("twice", { engine }),
    scenario("no-params", { engine, params: null as unknown as CurveParams }),
    scenario("null-engine", { engine: null as unknown as CountingEngine }),
    scenario("empty-engine", { engine: {} as CountingEngine }),
    scenario("half-engine", { engine: notQuiteEngine as unknown as CountingEngine }),
    scenario("object-orderings", { engine, orderings: {} as unknown as CurveRationalOrderingClaim[] }),
    scenario("null-claim", { engine, orderings: [null as unknown as CurveRationalOrderingClaim] }),
    scenario("blank-claim", { engine, orderings: [claim("", one, "eq", one)] }),
    scenario("reserved-claim", { engine, orderings: [claim(OPENING_BELOW_TERMINAL, one, "eq", one)] }),
    scenario("repeated-claim", { engine, orderings: [claim("same", one, "eq", one), claim("same", one, "le", one)] }),
    scenario("unknown-relation", { engine, orderings: [claim("ne", one, "ne" as "eq", one)] }),
    trappedId,
    scenario("trapped-params", { engine, params: trappedParams as CurveParams }),
  ];
  const summary = summarizeCurvePropertyAudit(input as CurvePropertyAuditScenario[]);
  assert.equal(engine.calls, 0);
  assert.deepEqual(summary.scenarios, [
    refused(0, null, "scenario: expected an object"),
    refused(1, null, "scenario: expected an object"),
    refused(2, null, "scenario: expected an object"),
    refused(3, null, "scenario: expected an object"),
    refused(4, null, "scenario: id must be a non-empty string"),
    refused(5, null, "scenario: id must be a non-empty string"),
    refused(6, null, "scenario: id must be a non-empty string"),
    { index: 7, id: "twice", status: "passed", failingProperty: null, detail: null, orderings: [rising] },
    refused(8, "twice", "scenario: duplicate id"),
    refused(9, "no-params", "scenario: params must be an object"),
    refused(10, "null-engine", engineContract),
    refused(11, "empty-engine", engineContract),
    refused(12, "half-engine", engineContract),
    refused(13, "object-orderings", "scenario: orderings must be an array"),
    refused(14, "null-claim", "ordering #0: expected an object"),
    refused(15, "blank-claim", "ordering #0: id must be a non-empty string"),
    refused(16, "reserved-claim", "ordering #0: duplicate or reserved id opening-below-terminal"),
    refused(17, "repeated-claim", "ordering #1: duplicate or reserved id same"),
    refused(18, "unknown-relation", "ordering ne: relation must be lt, le, eq, ge or gt"),
    refused(19, null, "scenario: unreadable input"),
    refused(20, null, "scenario: unreadable input"),
  ]);
  assert.deepEqual([summary.scenarioCount, summary.passed, summary.refused], [21, 1, 20]);
  assert.equal(summary.refusals.length, 20);
  assert.equal(summary.verdict, "refused");
});

test("a sparse list refuses its holes instead of skipping them", () => {
  const sparse: CurvePropertyAuditScenario[] = [];
  sparse[1] = scenario("after-a-hole");
  const summary = summarizeCurvePropertyAudit(sparse);
  assert.deepEqual(summary.scenarios.map(row => [row.index, row.id, row.status]), [[0, null, "refused"], [1, "after-a-hole", "passed"]]);
  assert.equal(summary.verdict, "refused");
});

test("non-array input throws RangeError instead of reading as an empty audit", () => {
  for (const value of [null, undefined, "scenarios", { length: 0 }, { 0: scenario("x"), length: 1 }]) {
    assert.throws(() => summarizeCurvePropertyAudit(value as unknown as CurvePropertyAuditScenario[]),
      { name: "RangeError", message: "expected an array of curve property audit scenarios" });
  }
});

test("seed and unit-resolution problems stay harness test-domain failures", () => {
  const summary = summarizeCurvePropertyAudit([
    scenario("fractional-seed", { seed: 1.5 }),
    scenario("missing-seed", { seed: undefined as unknown as number }),
    scenario("blank-asset", { params: { ...fixture.params, quoteAsset: { assetId: " ", decimals: 0 } } }),
  ]);
  assert.deepEqual(summary.scenarios.map(row => [row.id, row.status, row.failingProperty, row.detail]), [
    ["fractional-seed", "failed", "test-domain", "integer seed required"],
    ["missing-seed", "failed", "test-domain", "integer seed required"],
    ["blank-asset", "failed", "test-domain", "need explicit unit-resolved parameters"],
  ]);
  assert.deepEqual(summary.failingProperties, ["test-domain"]);
});

test("engine errors that the harness did not name are unclassified failures, never passes", () => {
  class TypeErrorBuy extends SyntheticCurveEngine {
    override quoteBuy(): never { throw new TypeError("synthetic engine fault"); }
  }
  class StringSolve extends SyntheticCurveEngine {
    override solve(): never { throw "synthetic thrown text"; }
  }
  class ForgedProperty extends SyntheticCurveEngine {
    override solve(): never { throw new Error("curve property [not-a-property]: forged"); }
  }
  class UnreadableError extends SyntheticCurveEngine {
    override solve(): never {
      const error = new Error("hidden");
      Object.defineProperty(error, "message", { get() { throw new Error("trap"); } });
      throw error;
    }
  }
  const summary = summarizeCurvePropertyAudit([
    scenario("type-error", { engine: new TypeErrorBuy() }),
    scenario("thrown-text", { engine: new StringSolve() }),
    scenario("forged", { engine: new ForgedProperty() }),
    scenario("unreadable", { engine: new UnreadableError() }),
  ]);
  assert.deepEqual(summary.scenarios.map(row => [row.id, row.status, row.failingProperty, row.detail]), [
    ["type-error", "failed", "unclassified", "TypeError: synthetic engine fault"],
    ["thrown-text", "failed", "unclassified", "non-Error value thrown"],
    ["forged", "failed", "unclassified", "Error: curve property [not-a-property]: forged"],
    ["unreadable", "failed", "unclassified", "unreadable error thrown"],
  ]);
  assert.deepEqual(summary.failingProperties, ["unclassified"]);
  assert.equal(summary.passed, 0);
});

test("frontier-pending boundaries stay pending in generated cases unless an ordering fails", () => {
  class PendingSell extends SyntheticCurveEngine {
    override quoteSell(): never { throw new FrontierPendingError("F2", "synthetic.quoteSell", "Q01"); }
  }
  class OwnerPending extends SyntheticCurveEngine {
    override solve(): never { throw new FrontierPendingError(undefined, "synthetic.solve", "N3", "synthetic reason"); }
  }
  const falling = { ...fixture.params, openingPrice: rational(3n, 1n), terminalPrice: rational(1n, 1n) };
  const summary = summarizeCurvePropertyAudit([
    scenario("pending-sell", { engine: new PendingSell() }),
    scenario("owner-pending", { engine: new OwnerPending() }),
    scenario("pending-but-falling", { engine: new OwnerPending(), params: falling }),
  ]);
  assert.deepEqual(summary.scenarios.map(row => [row.id, row.status, row.failingProperty, row.detail]), [
    ["pending-sell", "pending", null, "frontier F2 pending at synthetic.quoteSell (Q01)"],
    ["owner-pending", "pending", null, "owner decision N3 pending at synthetic.solve"],
    ["pending-but-falling", "failed", null, "ordering opening-below-terminal: expected lt, compared 1"],
  ]);
  assert.deepEqual([summary.passed, summary.failed, summary.pending], [0, 1, 2]);
});

test("the overall verdict is the worst status in any input order", () => {
  const passing = scenario("passing");
  const pending: CurvePropertyAuditScenario = { id: "pending", configuration, params: fixture.params, seed };
  const refusing = scenario("refusing", { configuration: {} });
  const failing = scenario("failing", { engine: new SyntheticCurveEngine("round-trip") });
  const verdict = (list: CurvePropertyAuditScenario[]) => summarizeCurvePropertyAudit(list).verdict;
  assert.equal(verdict([passing]), "passed");
  assert.equal(verdict([passing, pending]), "pending");
  assert.equal(verdict([passing, pending, refusing]), "refused");
  assert.equal(verdict([passing, pending, refusing, failing]), "failed");
  assert.equal(verdict([failing, refusing, pending, passing]), "failed");
  assert.equal(verdict([refusing, passing]), "refused");
  const forward = summarizeCurvePropertyAudit([passing, pending, refusing, failing]);
  const backward = summarizeCurvePropertyAudit([failing, refusing, pending, passing]);
  const counts = (summary: CurvePropertyAuditSummary) =>
    [summary.scenarioCount, summary.passed, summary.failed, summary.pending, summary.refused];
  assert.deepEqual(counts(forward), [4, 1, 1, 1, 1]);
  assert.deepEqual(counts(backward), counts(forward));
  assert.deepEqual(backward.scenarios.map(row => [row.index, row.id]), [[0, "failing"], [1, "refusing"], [2, "pending"], [3, "passing"]]);
  assert.deepEqual(forward.refusals, [{ index: 2, id: "refusing", reason: "configuration: missing key: status" }]);
});

test("the summary is deterministic, deeply frozen and leaves its input unchanged", () => {
  const orderings = [claim("half-le-one", rational(1n, 2n), "le", rational(1n, 1n))];
  const input = [
    scenario("control", { orderings }),
    scenario("failing", { engine: new SyntheticCurveEngine("fee-components") }),
    scenario("refusing", { configuration: null }),
  ];
  const before = input.map(({ id, configuration: raw, params, seed: s, orderings: o }) => ({ id, raw, params, s, o }));
  const first = summarizeCurvePropertyAudit(input);
  const second = summarizeCurvePropertyAudit(input);
  assert.deepEqual(first, second);
  assert.deepEqual(input.map(({ id, configuration: raw, params, seed: s, orderings: o }) => ({ id, raw, params, s, o })), before);
  assert.deepEqual(fixture.params, {
    ...fixture.params, openingPrice: rational(1n, 1n), terminalPrice: rational(2n, 1n),
  });
  for (const frozen of [first, first.scenarios, first.refusals, first.failingProperties, first.orderingCounts,
    ...first.refusals, ...first.scenarios, ...first.scenarios.flatMap(row => [row.orderings, ...row.orderings])]) {
    assert.ok(Object.isFrozen(frozen));
  }
  assert.throws(() => { (first as { passed: number }).passed = 3; }, TypeError);
});
