import { test } from "node:test";
import assert from "node:assert/strict";
import { compareRationals } from "../src/harness.js";
import type { CurveEngineUnderTest } from "../src/harness.js";
import { loadConfigurationA, StubCurveEngine } from "../src/index.js";
import type { CurveParams, ExactRational } from "../src/index.js";
import { summarizeCurveProperties } from "../src/property-report.js";
import type {
  ComparisonWitness, CurveCheck, CurveCheckName, CurvePropertyCase, CurvePropertyReport, PricePoint,
  RationalComparator,
} from "../src/property-report.js";
import { preferred } from "../test-kit/vectors.synthetic.js";
import { fixture, SyntheticCurveEngine } from "./fixtures/engine.synthetic.js";

// Synthetic, offline inputs only. No keys, signing, network or real funds; nothing here is a fee policy.
const seed = 20261221;
const names: readonly CurveCheckName[] = ["configuration", "allocation", "price-order", "antisymmetry", "transitivity", "harness"];
const invalidRational = "expected rational objects with non-negative bigint numerators and positive bigint denominators";

/** A planning record that the synthetic fixture params bind exactly (zero decimals, scale 1). */
const syntheticRecord = Object.freeze({
  status: "PREFERRED planning values, not final",
  maxSupply: 8, saleInventory: 3, teamTokens: 1, netPoolTokens: 4, netQuoteEquivalent: 3,
  serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0,
  graduatedPoolFeeNote: "Synthetic test record; not a fee policy.",
  openingPrice: "1", terminalPrice: "2",
});

function bound(id: string, params: CurveParams = fixture.params): CurvePropertyCase {
  return { id, configuration: syntheticRecord, params };
}

function withPrices(openingPrice: unknown, terminalPrice: unknown): CurveParams {
  return { ...fixture.params, openingPrice, terminalPrice } as CurveParams;
}

function checks(report: CurvePropertyReport, index = 0): Readonly<Record<CurveCheckName, CurveCheck>> {
  const list = report.cases[index].checks;
  assert.deepEqual(list.map(check => check.name), names);
  return Object.fromEntries(list.map(check => [check.name, check])) as Record<CurveCheckName, CurveCheck>;
}

function statuses(report: CurvePropertyReport, index = 0): readonly string[] {
  return report.cases[index].checks.map(check => check.name + ":" + check.status);
}

function comparison(left: PricePoint, right: PricePoint, order: -1 | 0 | 1, leftProduct: bigint, rightProduct: bigint): ComparisonWitness {
  return { kind: "comparison", left, right, order, leftProduct, rightProduct };
}

/** An engine that records each call and refuses it, for paths that must never reach the engine. */
function recordingEngine(calls: string[]): CurveEngineUnderTest {
  const refuse = (name: string) => () => {
    calls.push(name);
    throw new Error("engine called: " + name);
  };
  return {
    solve: refuse("solve"), priceAt: refuse("priceAt"), quoteBuy: refuse("quoteBuy"), quoteSell: refuse("quoteSell"),
    graduationThreshold: refuse("graduationThreshold"), recalibrateForDeductions: refuse("recalibrateForDeductions"),
  };
}

/** The fixture prices are opening 1/1, mean 3/2 and terminal 2/1; each comparator below picks them out by numerator. */
const pointOf = (value: ExactRational): number => value.numerator === 1n ? 0 : value.numerator === 3n ? 1 : 2;

test("a bound synthetic case passes all six checks with exact allocation and price witnesses", () => {
  const report = summarizeCurveProperties(new SyntheticCurveEngine(), [bound("synthetic")], seed);
  assert.equal(report.verdict, "pass");
  assert.equal(report.cases[0].id, "synthetic");
  assert.equal(report.cases[0].verdict, "pass");
  assert.deepEqual(report.counts, { pass: 6, fail: 0, "frontier-pending": 0, "not-run": 0 });
  const by = checks(report);
  for (const name of names) assert.equal(by[name].detail, "", name);
  assert.deepEqual(by.configuration.witnesses, []);
  assert.deepEqual(by.allocation.witnesses, [
    { kind: "allocation", field: "maxSupply", wholeTokens: 8, scale: 1n, baseUnits: 8n },
    { kind: "allocation", field: "teamTokens", wholeTokens: 1, scale: 1n, baseUnits: 1n },
    { kind: "allocation", field: "netPoolTokens", wholeTokens: 4, scale: 1n, baseUnits: 4n },
    { kind: "allocation", field: "saleInventory", wholeTokens: 3, scale: 1n, baseUnits: 3n },
  ]);
  assert.deepEqual(by["price-order"].witnesses, [
    { kind: "rational", point: "opening", numerator: 1n, denominator: 1n },
    { kind: "rational", point: "mean", numerator: 3n, denominator: 2n },
    { kind: "rational", point: "terminal", numerator: 2n, denominator: 1n },
    comparison("opening", "terminal", -1, 1n, 2n),
  ]);
  // Every ordered pair of {1/1, 3/2, 2/1}, worked by hand, the diagonal included.
  assert.deepEqual(by.antisymmetry.witnesses, [
    comparison("opening", "opening", 0, 1n, 1n),
    comparison("opening", "mean", -1, 2n, 3n),
    comparison("opening", "terminal", -1, 1n, 2n),
    comparison("mean", "opening", 1, 3n, 2n),
    comparison("mean", "mean", 0, 6n, 6n),
    comparison("mean", "terminal", -1, 3n, 4n),
    comparison("terminal", "opening", 1, 2n, 1n),
    comparison("terminal", "mean", 1, 4n, 3n),
    comparison("terminal", "terminal", 0, 2n, 2n),
  ]);
  assert.deepEqual(by.transitivity.witnesses, [
    comparison("opening", "mean", -1, 2n, 3n),
    comparison("mean", "terminal", -1, 3n, 4n),
    comparison("opening", "terminal", -1, 1n, 2n),
  ]);
  assert.deepEqual(by.harness.witnesses, []);
});

test("the repository Configuration A binds the preferred six-decimal params, while the stub engine still stays frontier-pending", () => {
  const configuration = loadConfigurationA();
  const report = summarizeCurveProperties(new StubCurveEngine(), [{ id: "config-a", configuration, params: preferred.params }], seed);
  const by = checks(report);
  assert.deepEqual(by.allocation, {
    name: "allocation", status: "pass", detail: "", witnesses: [
      { kind: "allocation", field: "maxSupply", wholeTokens: 1_000_000_000, scale: 1_000_000n, baseUnits: 1_000_000_000_000_000n },
      { kind: "allocation", field: "teamTokens", wholeTokens: 0, scale: 1_000_000n, baseUnits: 0n },
      { kind: "allocation", field: "netPoolTokens", wholeTokens: 200_000_000, scale: 1_000_000n, baseUnits: 200_000_000_000_000n },
      { kind: "allocation", field: "saleInventory", wholeTokens: 800_000_000, scale: 1_000_000n, baseUnits: 800_000_000_000_000n },
    ],
  });
  // Opening 1/128000 and terminal 1/8000: the documented 16x ratio, compared without any float.
  assert.deepEqual(by["price-order"].witnesses, [
    { kind: "rational", point: "opening", numerator: 1n, denominator: 128_000n },
    { kind: "rational", point: "mean", numerator: 136_000n, denominator: 2_048_000_000n },
    { kind: "rational", point: "terminal", numerator: 1n, denominator: 8_000n },
    comparison("opening", "terminal", -1, 8_000n, 128_000n),
  ]);
  assert.deepEqual(statuses(report), [
    "configuration:pass", "allocation:pass", "price-order:pass", "antisymmetry:pass", "transitivity:pass",
    "harness:frontier-pending",
  ]);
  assert.equal(by.harness.detail, "F1 pending at @bark/curve.StubCurveEngine.solve (Q01)");
  // An unimplemented engine is unavailable evidence: the case and the report both fail.
  assert.equal(report.cases[0].verdict, "fail");
  assert.equal(report.verdict, "fail");
  assert.deepEqual(report.counts, { pass: 5, fail: 0, "frontier-pending": 1, "not-run": 0 });
});

test("antisymmetry holds on every ordered pair, including equal endpoints written in different encodings", () => {
  const passing = checks(summarizeCurveProperties(new SyntheticCurveEngine(), [bound("synthetic")], seed));
  const matrix = passing.antisymmetry.witnesses as readonly ComparisonWitness[];
  for (let i = 0; i < 3; i++) {
    assert.equal(matrix[4 * i].order, 0);
    for (let j = 0; j < 3; j++) assert.equal(matrix[3 * i + j].order, 0 - matrix[3 * j + i].order);
  }

  // 1/2 and 2^90/2^91 are the same price: never a strictly rising curve, yet a consistent order.
  const equal = summarizeCurveProperties(new SyntheticCurveEngine(),
    [bound("flat", withPrices({ numerator: 1n, denominator: 2n }, { numerator: 2n ** 90n, denominator: 2n ** 91n }))], seed);
  const by = checks(equal);
  assert.deepEqual(statuses(equal), [
    "configuration:pass", "allocation:pass", "price-order:fail", "antisymmetry:pass", "transitivity:pass", "harness:pass",
  ]);
  assert.equal(by["price-order"].detail, "terminal price does not exceed opening price");
  assert.deepEqual(by["price-order"].witnesses.at(-1), comparison("opening", "terminal", 0, 2n ** 91n, 2n ** 91n));
  assert.ok((by.antisymmetry.witnesses as readonly ComparisonWitness[]).every(witness => witness.order === 0));
  assert.equal(equal.verdict, "fail");

  // A comparator that answers 0 only for (terminal, opening) breaks the negated-reverse rule.
  const lopsided: RationalComparator = (left, right) =>
    pointOf(left) === 2 && pointOf(right) === 0 ? 0 : compareRationals(left, right);
  const broken = checks(summarizeCurveProperties(new SyntheticCurveEngine(), [bound("lopsided")], seed, lopsided));
  assert.equal(broken["price-order"].status, "pass");
  assert.equal(broken.antisymmetry.status, "fail");
  assert.equal(broken.antisymmetry.detail, "order(opening, terminal) is not the negated reverse order");
});

test("transitivity holds on a strict chain beyond the safe-integer range, and a cyclic comparator is caught", () => {
  // Opening and terminal differ by one numerator unit over 3^40; the mean sits exactly between them.
  const opening = { numerator: 2n ** 100n, denominator: 3n ** 40n };
  const terminal = { numerator: 2n ** 100n + 1n, denominator: 3n ** 40n };
  const report = summarizeCurveProperties(new SyntheticCurveEngine(), [bound("wide", withPrices(opening, terminal))], seed);
  const by = checks(report);
  assert.equal(report.verdict, "pass");
  assert.deepEqual(by["price-order"].witnesses[1],
    { kind: "rational", point: "mean", numerator: (2n ** 101n + 1n) * 3n ** 40n, denominator: 2n * 3n ** 80n });
  assert.deepEqual(by.transitivity.witnesses, [
    comparison("opening", "mean", -1, 2n ** 101n * 3n ** 80n, (2n ** 101n + 1n) * 3n ** 80n),
    comparison("mean", "terminal", -1, (2n ** 101n + 1n) * 3n ** 80n, (2n ** 101n + 2n) * 3n ** 80n),
    comparison("opening", "terminal", -1, 2n ** 100n * 3n ** 40n, (2n ** 100n + 1n) * 3n ** 40n),
  ]);

  // A rock-paper-scissors order on the fixture points: opening < mean < terminal < opening.
  const cyclic: RationalComparator = (left, right) => {
    const step = (pointOf(right) - pointOf(left) + 3) % 3;
    return step === 0 ? 0 : step === 1 ? -1 : 1;
  };
  const caught = summarizeCurveProperties(new SyntheticCurveEngine(), [bound("cyclic")], seed, cyclic);
  const cycle = checks(caught);
  assert.equal(cycle.transitivity.status, "fail");
  assert.equal(cycle.transitivity.detail, "order(opening, terminal) does not follow from order through mean");
  assert.equal(cycle["price-order"].detail, "the comparator disagrees with the exact cross-products");
  assert.equal(cycle.antisymmetry.detail, "the comparator disagrees with the exact cross-products");
  assert.equal(cycle.harness.status, "pass");
  assert.equal(caught.verdict, "fail");
});

test("a denominator-blind comparator passes price order and transitivity but fails the cross-product check", () => {
  // Numerators alone order 1/1 < 2/1 < 3/2: a consistent total order, but the wrong one.
  const blind: RationalComparator = (left, right) =>
    left.numerator < right.numerator ? -1 : left.numerator > right.numerator ? 1 : 0;
  const report = summarizeCurveProperties(new SyntheticCurveEngine(), [bound("blind")], seed, blind);
  const by = checks(report);
  assert.deepEqual(statuses(report), [
    "configuration:pass", "allocation:pass", "price-order:pass", "antisymmetry:fail", "transitivity:pass", "harness:pass",
  ]);
  assert.equal(by.antisymmetry.detail, "the comparator disagrees with the exact cross-products");
  assert.deepEqual((by.antisymmetry.witnesses as readonly ComparisonWitness[])[5], comparison("mean", "terminal", 1, 3n, 4n));
  assert.equal(report.verdict, "fail");

  // A comparator that throws or answers outside -1..1 fails all three ordering checks, closed.
  const throwing: RationalComparator = () => { throw new Error("synthetic comparator failure"); };
  const thrown = checks(summarizeCurveProperties(new SyntheticCurveEngine(), [bound("throws")], seed, throwing));
  for (const name of ["price-order", "antisymmetry", "transitivity"] as const) {
    assert.equal(thrown[name].status, "fail");
    assert.equal(thrown[name].detail, "the comparator threw: Error: synthetic comparator failure");
  }
  assert.equal(thrown["price-order"].witnesses.length, 3);
  const outOfRange = (() => 2) as unknown as RationalComparator;
  const wild = checks(summarizeCurveProperties(new SyntheticCurveEngine(), [bound("wild")], seed, outOfRange));
  assert.equal(wild["price-order"].status, "fail");
  assert.equal(wild.antisymmetry.status, "fail");
});

test("zero denominators and other malformed prices fail closed, even under a permissive comparator", () => {
  const permissive: RationalComparator = () => -1;
  const malformed: readonly [string, CurveParams][] = [
    ["zero opening denominator", withPrices({ numerator: 1n, denominator: 0n }, fixture.params.terminalPrice)],
    ["zero terminal denominator", withPrices(fixture.params.openingPrice, { numerator: 2n, denominator: 0n })],
    ["negative numerator", withPrices({ numerator: -1n, denominator: 1n }, fixture.params.terminalPrice)],
    ["number denominator", withPrices(fixture.params.openingPrice, { numerator: 2n, denominator: 1 })],
    ["missing price", withPrices(undefined, fixture.params.terminalPrice)],
  ];
  for (const [id, params] of malformed) {
    for (const compare of [compareRationals, permissive]) {
      const report = summarizeCurveProperties(new SyntheticCurveEngine(), [bound(id, params)], seed, compare);
      const by = checks(report);
      assert.deepEqual(statuses(report), [
        "configuration:pass", "allocation:pass", "price-order:fail", "antisymmetry:not-run", "transitivity:not-run",
        "harness:fail",
      ], id);
      assert.equal(by["price-order"].detail, "RangeError: " + invalidRational, id);
      assert.deepEqual(by["price-order"].witnesses, [], id);
      assert.equal(by.antisymmetry.detail, "price rationals refused", id);
      assert.equal(by.harness.detail, "Error: curve property [test-domain]: need explicit unit-resolved parameters", id);
      assert.deepEqual(report.counts, { pass: 2, fail: 2, "frontier-pending": 0, "not-run": 2 }, id);
      assert.equal(report.verdict, "fail", id);
    }
  }
});

test("a refused planning record fails closed, and the engine is never called at all", () => {
  const refused: readonly [Record<string, unknown>, string][] = [
    [{ ...syntheticRecord, serviceBps: 10_001 }, "serviceBps: expected an integer in 0..10000"],
    [{ ...syntheticRecord, saleInventory: 4 }, "saleInventory + netPoolTokens must equal maxSupply - teamTokens"],
    [{ ...syntheticRecord, maxSupply: 0 }, "maxSupply: expected an integer in 1..9007199254740991"],
    [{ ...syntheticRecord, status: "final" }, "status: expected the planning-only label"],
    [{ ...syntheticRecord, referralBps: 0 }, "unknown key: referralBps"],
  ];
  for (const [configuration, reason] of refused) {
    const calls: string[] = [];
    const report = summarizeCurveProperties(recordingEngine(calls), [{ id: "refused", configuration, params: fixture.params }], seed);
    const list = report.cases[0].checks;
    assert.deepEqual(list[0], { name: "configuration", status: "fail", detail: "ConfigurationError: " + reason, witnesses: [] });
    for (const later of list.slice(1)) {
      assert.deepEqual(later, { name: later.name, status: "not-run", detail: "configuration refused", witnesses: [] });
    }
    assert.deepEqual(report.counts, { pass: 0, fail: 1, "frontier-pending": 0, "not-run": 5 });
    assert.equal(report.verdict, "fail");
    assert.deepEqual(calls, []);
  }
});

test("records at their bounds bind exactly beyond Number precision, while one extra base unit fails the binding", () => {
  const max = Number.MAX_SAFE_INTEGER;
  const configuration = {
    ...syntheticRecord, maxSupply: max, saleInventory: max - 1, teamTokens: 0, netPoolTokens: 1,
    serviceBps: 10_000, poolBps: 10_000,
  };
  const scale = 10n ** 9n;
  const params: CurveParams = {
    ...fixture.params, tokenDecimals: 9, maxSupply: 9_007_199_254_740_991n * scale,
    saleInventory: 9_007_199_254_740_990n * scale, teamTokens: 0n, netPoolTokens: scale, grossPoolTokens: scale,
  };
  const summarize = (candidate: CurveParams) =>
    checks(summarizeCurveProperties(new StubCurveEngine(), [{ id: "bounds", configuration, params: candidate }], seed)).allocation;
  const exact = summarize(params);
  assert.equal(exact.status, "pass");
  assert.deepEqual(exact.witnesses[0],
    { kind: "allocation", field: "maxSupply", wholeTokens: 9_007_199_254_740_991, scale, baseUnits: 9_007_199_254_740_991_000_000_000n });

  // Number(baseUnits) rounds both values to the same double; only exact division tells them apart.
  const extra = summarize({ ...params, maxSupply: params.maxSupply + 1n, saleInventory: params.saleInventory + 1n });
  assert.equal(Number(params.maxSupply + 1n), Number(params.maxSupply));
  assert.equal(extra.status, "fail");
  assert.equal(extra.detail, "not exactly 10^9 base units per whole token: maxSupply, saleInventory");
  assert.equal(extra.witnesses.length, 4);

  const wrongScale = summarize({ ...params, tokenDecimals: 8 });
  assert.equal(wrongScale.detail, "not exactly 10^8 base units per whole token: maxSupply, netPoolTokens, saleInventory");
});

test("pool deductions bind only when taken from the sale; hidden supply, a lowered net pool and negative deductions fail", () => {
  const configuration = loadConfigurationA();
  const deduction = 5_000_000n;
  const p = preferred.params;
  const allocation = (params: CurveParams) =>
    checks(summarizeCurveProperties(new StubCurveEngine(), [{ id: "deduction", configuration, params }], seed)).allocation;

  const fromSale = allocation({ ...p, saleInventory: p.saleInventory - deduction, grossPoolTokens: p.grossPoolTokens + deduction });
  assert.equal(fromSale.status, "pass");
  assert.deepEqual(fromSale.witnesses[3],
    { kind: "allocation", field: "saleInventory", wholeTokens: 800_000_000, scale: 1_000_000n, baseUnits: 800_000_000_000_000n });

  const hiddenSupply = allocation({ ...p, maxSupply: p.maxSupply + deduction, grossPoolTokens: p.grossPoolTokens + deduction });
  assert.equal(hiddenSupply.detail, "not exactly 10^6 base units per whole token: maxSupply, saleInventory");

  const loweredNet = allocation({ ...p, netPoolTokens: p.netPoolTokens - deduction });
  assert.equal(loweredNet.detail, "not exactly 10^6 base units per whole token: netPoolTokens, saleInventory");

  const negative = allocation({ ...p, grossPoolTokens: p.netPoolTokens - 1n });
  assert.deepEqual(negative,
    { name: "allocation", status: "fail", detail: "grossPoolTokens below netPoolTokens: a negative pool deduction", witnesses: [] });
});

test("token decimals outside the one-byte mint range and non-bigint allocations fail before any scaling", () => {
  const allocation = (params: unknown) => checks(summarizeCurveProperties(new StubCurveEngine(),
    [{ id: "units", configuration: syntheticRecord, params: params as CurveParams }], seed)).allocation;
  for (const tokenDecimals of [256, -1, 1.5, Number.NaN, "0", undefined]) {
    assert.deepEqual(allocation({ ...fixture.params, tokenDecimals }),
      { name: "allocation", status: "fail", detail: "tokenDecimals: expected an integer in 0..255", witnesses: [] }, String(tokenDecimals));
  }
  for (const maxSupply of [8, -1n, undefined]) {
    assert.equal(allocation({ ...fixture.params, maxSupply }).detail, "expected non-negative bigint base-unit allocations");
  }
  // 255 is the top of the range and still exact; null params fail each params check without ever throwing.
  const top = 10n ** 255n;
  const widest = allocation({
    ...fixture.params, tokenDecimals: 255, maxSupply: 8n * top, saleInventory: 3n * top, teamTokens: top,
    netPoolTokens: 4n * top, grossPoolTokens: 4n * top,
  });
  assert.equal(widest.status, "pass");
  assert.deepEqual(widest.witnesses[0], { kind: "allocation", field: "maxSupply", wholeTokens: 8, scale: top, baseUnits: 8n * top });
  const empty = summarizeCurveProperties(new StubCurveEngine(), [{ id: "null", configuration: syntheticRecord, params: null as never }], seed);
  assert.deepEqual(statuses(empty), [
    "configuration:pass", "allocation:fail", "price-order:fail", "antisymmetry:not-run", "transitivity:not-run", "harness:fail",
  ]);
});

test("engine failures carry the harness detail and fast-check reproduction; thrown non-errors stay failures", () => {
  const report = summarizeCurveProperties(new SyntheticCurveEngine("round-trip"), [bound("round-trip")], seed);
  const by = checks(report);
  assert.equal(by.harness.status, "fail");
  assert.match(by.harness.detail, /^Error: curve property \[round-trip\]: sell returns more than buy paid\nProperty failed after \d+ tests\n/);
  assert.match(by.harness.detail, /seed: 20261221/);
  assert.match(by.harness.detail, /Counterexample: \[\d+n\]/);
  assert.deepEqual(report.counts, { pass: 5, fail: 1, "frontier-pending": 0, "not-run": 0 });

  class ThrowsString extends SyntheticCurveEngine {
    override solve(): never { throw "synthetic string refusal"; }
  }
  class ThrowsNumber extends SyntheticCurveEngine {
    override solve(): never { throw 7; }
  }
  assert.equal(checks(summarizeCurveProperties(new ThrowsString(), [bound("string")], seed)).harness.detail, "synthetic string refusal");
  assert.equal(checks(summarizeCurveProperties(new ThrowsNumber(), [bound("number")], seed)).harness.detail, "a non-Error value was thrown");
  assert.equal(checks(summarizeCurveProperties(new SyntheticCurveEngine(), [bound("seed")], 1.5)).harness.detail,
    "Error: curve property [test-domain]: integer seed required");
});

test("reports are deterministic and deeply frozen, read each params field just once and leave their inputs untouched", () => {
  const cases = [bound("first"), { id: "config-a", configuration: loadConfigurationA(), params: preferred.params }, bound("last")];
  const before = structuredClone(cases);
  const first = summarizeCurveProperties(new SyntheticCurveEngine(), cases, seed);
  assert.deepEqual(summarizeCurveProperties(new SyntheticCurveEngine(), cases, seed), first);
  assert.deepEqual(cases, before);
  assert.deepEqual(first.cases.map(entry => entry.id), ["first", "config-a", "last"]);
  // The synthetic engine is scripted for the tiny fixture only, so the full-size case fails in its harness check.
  assert.deepEqual(first.cases.map(entry => entry.verdict), ["pass", "fail", "pass"]);
  assert.deepEqual(first.counts, { pass: 17, fail: 1, "frontier-pending": 0, "not-run": 0 });
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.cases) && Object.isFrozen(first.counts));
  for (const entry of first.cases) {
    assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.checks));
    for (const check of entry.checks) {
      assert.ok(Object.isFrozen(check) && Object.isFrozen(check.witnesses), check.name);
      assert.ok(check.witnesses.every(witness => Object.isFrozen(witness)), check.name);
    }
  }

  // A getter that changes its answer is read once, so every check and the harness see 8n.
  let reads = 0;
  const shifting = { ...fixture.params };
  Object.defineProperty(shifting, "maxSupply", { enumerable: true, get: () => (++reads === 1 ? 8n : 9n) });
  const once = summarizeCurveProperties(new SyntheticCurveEngine(), [bound("getter", shifting)], seed);
  assert.equal(once.verdict, "pass");
  assert.equal(reads, 1);
});

test("case lists are refused up front for bad shapes or ids, and an empty list never passes", () => {
  const calls: string[] = [];
  const engine = recordingEngine(calls);
  const refuse = (cases: unknown, message: RegExp) => assert.throws(
    () => summarizeCurveProperties(engine, cases as readonly CurvePropertyCase[], seed),
    error => error instanceof RangeError && message.test(error.message));
  refuse({ length: 1, 0: bound("array-like") }, /^expected an array of curve property cases$/);
  refuse([null], /^expected curve property case objects$/);
  refuse([bound("before-hole"), , bound("after-hole")], /^expected curve property case objects$/);
  refuse([{ ...bound("x"), id: "" }], /^expected a non-empty case id$/);
  refuse([{ ...bound("x"), id: 5 }], /^expected a non-empty case id$/);
  refuse([bound("twin"), bound("other"), bound("twin")], /^duplicate case id: twin$/);
  assert.deepEqual(calls, []);

  const none = summarizeCurveProperties(engine, [], seed);
  assert.deepEqual(none, { verdict: "fail", cases: [], counts: { pass: 0, fail: 0, "frontier-pending": 0, "not-run": 0 } });
});
