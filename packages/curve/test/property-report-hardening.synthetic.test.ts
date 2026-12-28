import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { FrontierPendingError, isFrontierPending } from "@bark/frontier";
import { compareRationals, runCurveProperties } from "../src/harness.js";
import type { CurveEngineUnderTest } from "../src/harness.js";
import { StubCurveEngine } from "../src/index.js";
import type { CurveParams, CurveState, ExactRational, ProviderDeductions, Quote, QuoteInput } from "../src/index.js";
import { summarizeCurveProperties } from "../src/property-report.js";
import type {
  CurveCheck, CurveCheckName, CurveCheckStatus, CurvePropertyCase, CurvePropertyReport, RationalComparator,
} from "../src/property-report.js";
import { fixture, SyntheticCurveEngine } from "./fixtures/engine.synthetic.js";

// Synthetic, offline and adversarial inputs only. No keys, signing, network or real funds; zero fee rates.
const seed = 20261223;
const names: readonly CurveCheckName[] = ["configuration", "allocation", "price-order", "antisymmetry", "transitivity", "harness"];
const orderingNames = ["price-order", "antisymmetry", "transitivity"] as const;
const invalidRational = "RangeError: " + "expected rational objects with non-negative bigint numerators and positive bigint denominators";
const invalidAnswer = "the comparator gave an answer other than -1, 0 or 1";
const unreadable = "an unreadable error was thrown";
const testDomain = "Error: curve property [test-domain]: ";

/** The planning record that the fixture params bind exactly. */
const record = Object.freeze({
  status: "PREFERRED planning values, not final",
  maxSupply: 8, saleInventory: 3, teamTokens: 1, netPoolTokens: 4, netQuoteEquivalent: 3,
  serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0,
  graduatedPoolFeeNote: "Synthetic test record; not a fee policy.",
  openingPrice: "1", terminalPrice: "2",
});

function entry(id: string, changed: Record<string, unknown> = {}): CurvePropertyCase {
  return { id, configuration: record, params: { ...fixture.params, ...changed } as CurveParams };
}

function summarize(engine: CurveEngineUnderTest, input: CurvePropertyCase, compare?: RationalComparator): CurvePropertyReport {
  return conserved(summarizeCurveProperties(engine, [input], seed, compare));
}

/** Recount the report from its checks, independently of the totals that it states. */
function conserved(report: CurvePropertyReport): CurvePropertyReport {
  const all = report.cases.flatMap(item => item.checks);
  const recount = (status: CurveCheckStatus) => all.filter(check => check.status === status).length;
  assert.equal(all.length, 6 * report.cases.length);
  assert.deepEqual(report.counts, {
    pass: recount("pass"), fail: recount("fail"), "frontier-pending": recount("frontier-pending"), "not-run": recount("not-run"),
  });
  const { pass, fail, "frontier-pending": pending, "not-run": skipped } = report.counts;
  assert.equal(pass + fail + pending + skipped, all.length);
  for (const item of report.cases) {
    assert.deepEqual(item.checks.map(check => check.name), names);
    assert.equal(item.verdict, item.checks.every(check => check.status === "pass") ? "pass" : "fail");
    // An empty detail means pass and nothing else.
    for (const check of item.checks) assert.equal(check.detail === "", check.status === "pass", check.name);
  }
  assert.equal(report.verdict, all.length > 0 && pass === all.length ? "pass" : "fail");
  return report;
}

function checks(report: CurvePropertyReport): Readonly<Record<CurveCheckName, CurveCheck>> {
  return Object.fromEntries(report.cases[0].checks.map(check => [check.name, check])) as Record<CurveCheckName, CurveCheck>;
}

function statuses(report: CurvePropertyReport, index = 0): readonly CurveCheckStatus[] {
  return report.cases[index].checks.map(check => check.status);
}

/** Counts engine calls, for the paths that must not make any. */
function countingEngine(): { readonly engine: CurveEngineUnderTest; readonly calls: () => number } {
  let calls = 0;
  const refuse = () => { calls++; throw new Error("the engine was called"); };
  return {
    calls: () => calls,
    engine: {
      solve: refuse, priceAt: refuse, quoteBuy: refuse, quoteSell: refuse,
      graduationThreshold: refuse, recalibrateForDeductions: refuse,
    },
  };
}

/** Every operation on this object throws, `instanceof` included. */
function revoked(): object {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  return proxy;
}

/** An engine whose first call throws the given value directly, outside every fast-check property. */
class ThrowsAtSolve extends SyntheticCurveEngine {
  constructor(private readonly thrown: unknown) { super(); }
  override solve(): never { throw this.thrown; }
}

test("comparator answers outside -1, 0 and 1 fail all three ordering checks without throwing", () => {
  const malformed: readonly unknown[] = [
    2, -2, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, undefined, null, true, "1", "-1", "",
    1n, 0n, -1n, Symbol("order"), {}, [-1], { valueOf: () => -1 }, revoked(),
  ];
  for (const [at, answer] of malformed.entries()) {
    const label = "answer " + at;
    const by = checks(summarize(new SyntheticCurveEngine(), entry(label), (() => answer) as unknown as RationalComparator));
    for (const name of orderingNames) {
      assert.equal(by[name].status, "fail", label + " " + name);
      assert.equal(by[name].detail, invalidAnswer, label + " " + name);
    }
    // The prices stay as evidence; a malformed answer is never recorded as a comparison.
    assert.deepEqual(by["price-order"].witnesses.map(witness => witness.kind), ["rational", "rational", "rational"], label);
    assert.deepEqual([...by.antisymmetry.witnesses, ...by.transitivity.witnesses], [], label);
    assert.equal(by.harness.status, "pass", label);
  }

  // One malformed answer among nine is enough, wherever it falls in the matrix.
  for (let bad = 0; bad < 9; bad++) {
    let call = 0;
    const compare = ((left, right) => call++ === bad ? 2 : compareRationals(left, right)) as RationalComparator;
    const report = summarize(new SyntheticCurveEngine(), entry("position"), compare);
    assert.deepEqual(statuses(report), ["pass", "pass", "fail", "fail", "fail", "pass"], "position " + bad);
    assert.equal(call, 9);
  }

  // Negative zero still means equal. Strict deepEqual tells -0 from 0, so the witnesses need 0.
  const negativeZero = ((left, right) => compareRationals(left, right) || -0) as RationalComparator;
  assert.ok(Object.is(negativeZero(fixture.params.openingPrice, fixture.params.openingPrice), -0));
  assert.deepEqual(summarize(new SyntheticCurveEngine(), entry("zero"), negativeZero),
    summarize(new SyntheticCurveEngine(), entry("zero")));
});

test("non-positive denominators and inexact price parts are refused before any comparison", () => {
  const good = { numerator: 1n, denominator: 1n };
  const malformed: readonly unknown[] = [
    ...[0n, -1n, -(2n ** 80n), 1, 0, Number.NaN, Number.POSITIVE_INFINITY, "1", undefined, null, Object(1n)]
      .map(denominator => ({ ...good, denominator })),
    ...[-1n, 1, Number.NaN, Number.NEGATIVE_INFINITY, "1", undefined, null].map(numerator => ({ ...good, numerator })),
    // Both signs cancel, but the encoding is still invalid.
    { numerator: -1n, denominator: -1n },
    null, undefined, 1n, 0.5, "1/1", [], [1n, 1n], () => good,
  ];
  let compared = 0;
  const permissive: RationalComparator = () => { compared++; return -1; };
  for (const [at, price] of malformed.entries()) {
    for (const changed of [{ openingPrice: price }, { terminalPrice: price }, { openingPrice: price, terminalPrice: price }]) {
      const { engine, calls } = countingEngine();
      const label = "price " + at + " as " + Object.keys(changed).join(" and ");
      const report = summarize(engine, entry(label, changed), permissive);
      const by = checks(report);
      assert.deepEqual(statuses(report), ["pass", "pass", "fail", "not-run", "not-run", "fail"], label);
      assert.equal(by["price-order"].detail, invalidRational, label);
      assert.deepEqual(by["price-order"].witnesses, [], label);
      assert.equal(by.harness.detail, testDomain + "need explicit unit-resolved parameters", label);
      assert.equal(calls(), 0, label);
    }
  }
  assert.equal(compared, 0);

  // The smallest positive denominator is accepted, so sign alone decides the refusals above.
  assert.equal(summarize(new SyntheticCurveEngine(), entry("positive", { openingPrice: good })).verdict, "pass");
});

test("a zero opening price fails the price order, while the smallest positive price passes", () => {
  for (const terminal of [{ numerator: 2n, denominator: 1n }, { numerator: 0n, denominator: 7n }]) {
    const report = summarize(new SyntheticCurveEngine(),
      entry("zero", { openingPrice: { numerator: 0n, denominator: 5n }, terminalPrice: terminal }));
    assert.deepEqual(statuses(report), ["pass", "pass", "fail", "pass", "pass", "pass"]);
    assert.equal(checks(report)["price-order"].detail, "opening price is zero");
    assert.equal(checks(report)["price-order"].witnesses.length, 4);
  }
  assert.equal(summarize(new SyntheticCurveEngine(),
    entry("tiny", { openingPrice: { numerator: 1n, denominator: 10n ** 400n } })).verdict, "pass");
});

test("non-finite and malformed numbers in the record, params or seed fail closed without an engine call", () => {
  const numbers: readonly unknown[] = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, 1.5, 2 ** 53, "1", 1n, null, undefined];
  const runWith = (runSeed: unknown, input: CurvePropertyCase) => {
    const { engine, calls } = countingEngine();
    const report = conserved(summarizeCurveProperties(engine, [input], runSeed as number));
    assert.equal(report.verdict, "fail", input.id);
    assert.equal(calls(), 0, input.id);
    return report;
  };
  const run = (input: CurvePropertyCase) => runWith(seed, input);
  for (const [at, value] of numbers.entries()) {
    for (const field of ["maxSupply", "saleInventory", "teamTokens", "netPoolTokens", "netQuoteEquivalent",
      "serviceBps", "creatorBps", "restrictedSupportBps", "poolBps"]) {
      const report = run({ ...entry("record " + field + " " + at), configuration: { ...record, [field]: value } });
      assert.deepEqual(statuses(report), ["fail", "not-run", "not-run", "not-run", "not-run", "not-run"], field);
      assert.match(checks(report).configuration.detail, new RegExp("^ConfigurationError: " + field + ": expected an integer in "));
    }
    // 1n is a real base-unit amount, not a malformed one.
    if (typeof value !== "bigint") {
      for (const field of ["maxSupply", "saleInventory", "teamTokens", "netPoolTokens", "grossPoolTokens"]) {
        const report = run(entry("params " + field + " " + at, { [field]: value }));
        assert.deepEqual(statuses(report), ["pass", "fail", "pass", "pass", "pass", "fail"], field);
        assert.equal(checks(report).allocation.detail, "expected non-negative bigint base-unit allocations", field);
      }
      assert.deepEqual(statuses(run(entry("target " + at, { netQuoteTarget: value }))), ["pass", "pass", "pass", "pass", "pass", "fail"]);
    }
    const decimals = run(entry("decimals " + at, { tokenDecimals: value }));
    assert.deepEqual(statuses(decimals), ["pass", "fail", "pass", "pass", "pass", "fail"]);
    assert.equal(checks(decimals).allocation.detail, "tokenDecimals: expected an integer in 0..255");
    for (const changed of [
      { quoteAsset: { ...fixture.params.quoteAsset, decimals: value } },
      { feeRates: { ...fixture.params.feeRates, creatorBps: value } },
    ]) {
      const report = run(entry("nested " + at, changed));
      assert.deepEqual(statuses(report), ["pass", "pass", "pass", "pass", "pass", "fail"]);
      assert.equal(checks(report).harness.detail, testDomain + "need explicit unit-resolved parameters");
    }
  }
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1.5, 2 ** 53, "1", 1n, null, undefined]) {
    const report = runWith(value, entry("seed"));
    assert.deepEqual(statuses(report), ["pass", "pass", "pass", "pass", "pass", "fail"]);
    assert.equal(checks(report).harness.detail, testDomain + "integer seed required");
  }
});

test("unreadable params fail their own case only, while other cases keep their full evidence", () => {
  const boom = () => { throw new Error("synthetic getter failure"); };
  const hostile: readonly [string, unknown, string][] = [
    ["throwing amount", { ...fixture.params, get maxSupply() { return boom(); } }, "Error: synthetic getter failure"],
    ["throwing numerator", { ...fixture.params, openingPrice: { get numerator() { return boom(); }, denominator: 1n } },
      "Error: synthetic getter failure"],
    ["throwing denominator", { ...fixture.params, terminalPrice: { numerator: 2n, get denominator() { return boom(); } } },
      "Error: synthetic getter failure"],
    ["revoked params", revoked(), "TypeError: "],
    ["revoked price", { ...fixture.params, openingPrice: revoked() }, "TypeError: "],
    ["hostile error", { ...fixture.params, get maxSupply() { throw revoked(); } }, unreadable],
  ];
  const alone = summarize(new SyntheticCurveEngine(), entry("good")).cases[0];
  assert.equal(alone.verdict, "pass");
  for (const [id, params, reason] of hostile) {
    const { engine, calls } = countingEngine();
    summarize(engine, { id, configuration: record, params: params as CurveParams });
    assert.equal(calls(), 0, id);

    const report = conserved(summarizeCurveProperties(new SyntheticCurveEngine(),
      [entry("good"), { id, configuration: record, params: params as CurveParams }, entry("after")], seed));
    assert.deepEqual(report.cases[0], alone, id);
    assert.deepEqual(report.cases[2], { ...alone, id: "after" }, id);
    const [configuration, allocation, ...later] = report.cases[1].checks;
    assert.equal(configuration.status, "pass", id);
    assert.equal(allocation.status, "fail", id);
    assert.ok(allocation.detail.startsWith("unreadable params: " + reason), id + ": " + allocation.detail);
    for (const check of later) {
      assert.deepEqual(check, { name: check.name, status: "not-run", detail: "params refused", witnesses: [] }, id);
    }
    assert.deepEqual(report.counts, { pass: 13, fail: 1, "frontier-pending": 0, "not-run": 4 }, id);
    assert.equal(report.verdict, "fail", id);
  }
});

test("malformed case records are refused up front with RangeError, and a list cannot hide its cases", () => {
  const { engine, calls } = countingEngine();
  const cause = new Error("synthetic field failure");
  const throwing = (field: keyof CurvePropertyCase) =>
    Object.defineProperty({ ...entry("x") }, field, { get() { throw cause; } });
  const refuse = (value: unknown, message: string, expectedCause?: unknown) => assert.throws(
    () => summarizeCurveProperties(engine, [entry("before"), value as CurvePropertyCase], seed),
    (error: unknown) => {
      assert.ok(error instanceof RangeError);
      assert.equal(error.message, message);
      if (expectedCause !== undefined) assert.equal(error.cause, expectedCause);
      return true;
    });
  for (const field of ["id", "configuration", "params"] as const) {
    refuse(throwing(field), "expected readable curve property case fields", cause);
  }
  refuse(revoked(), "expected readable curve property case fields");
  for (const value of [undefined, null, 5, Number.NaN, "case", 1n, () => entry("x")]) refuse(value, "expected curve property case objects");
  for (const id of ["", " ", "\t\n", "\u00a0\u3000", Number.NaN, null, undefined, ["x"]]) {
    refuse({ ...entry("x"), id }, "expected a non-empty case id");
  }
  refuse([], "expected a non-empty case id");
  refuse(entry("before"), "duplicate case id: before");
  assert.equal(calls(), 0);

  // An own iterator that stops early must not turn a failing list into a passing one.
  const list = [entry("good"), entry("bad", { maxSupply: 9n })];
  list[Symbol.iterator] = function* () { yield entry("good"); } as typeof list[typeof Symbol.iterator];
  assert.equal([...list].length, 1);
  const report = conserved(summarizeCurveProperties(new SyntheticCurveEngine(), list, seed));
  assert.deepEqual(report.cases.map(item => item.id + ":" + item.verdict), ["good:pass", "bad:fail"]);
  assert.equal(report.verdict, "fail");

  // A case record without a configuration or params is readable, so it becomes failed checks instead.
  const bare = conserved(summarizeCurveProperties(engine, [{ id: "bare" }, { id: "no params", configuration: record }] as never, seed));
  assert.deepEqual(statuses(bare), ["fail", "not-run", "not-run", "not-run", "not-run", "not-run"]);
  assert.deepEqual(statuses(bare, 1), ["pass", "fail", "fail", "not-run", "not-run", "fail"]);
  assert.equal(calls(), 0);
});

test("hostile thrown values become failed checks with a readable reason", () => {
  const throwingField = (field: "name" | "message" | "cause") =>
    Object.defineProperty(new Error("synthetic"), field, { get() { throw new Error("field"); } });
  const nonError = "a non-Error value was thrown";
  const thrown: readonly [string, unknown, string][] = [
    ["revoked proxy", revoked(), unreadable],
    ["symbol message", Object.defineProperty(new Error(), "message", { value: Symbol("m") }), unreadable],
    ["throwing name", throwingField("name"), unreadable],
    ["throwing message", throwingField("message"), unreadable],
    ["empty string", "", nonError], ["undefined", undefined, nonError], ["null", null, nonError],
    ["symbol", Symbol("s"), nonError], ["bigint", 1n, nonError], ["plain object", { message: "x" }, nonError],
    ["string", "synthetic refusal", "synthetic refusal"],
  ];
  for (const [id, value, reason] of thrown) {
    const engine = summarize(new ThrowsAtSolve(value), entry(id));
    assert.deepEqual(statuses(engine), ["pass", "pass", "pass", "pass", "pass", "fail"], id);
    assert.equal(checks(engine).harness.detail, reason, id);

    const comparator = summarize(new SyntheticCurveEngine(), entry(id), () => { throw value; });
    assert.deepEqual(statuses(comparator), ["pass", "pass", "fail", "fail", "fail", "pass"], id);
    for (const name of orderingNames) assert.equal(checks(comparator)[name].detail, "the comparator threw: " + reason, id);
  }
  assert.equal(checks(summarize(new ThrowsAtSolve(throwingField("cause")), entry("cause"))).harness.detail, unreadable);

  // The same values thrown inside a fast-check property, which wraps them before the report sees them.
  for (const [id, value] of thrown) {
    class ThrowsAtBuy extends SyntheticCurveEngine {
      override quoteBuy(): never { throw value; }
    }
    const report = summarize(new ThrowsAtBuy(), entry(id));
    assert.deepEqual(statuses(report), ["pass", "pass", "pass", "pass", "pass", "fail"], id);
  }
  for (const missing of [null, undefined, {}, 5]) {
    assert.equal(checks(summarize(missing as unknown as CurveEngineUnderTest, entry("no engine"))).harness.status, "fail");
  }
});

test("only a pending error thrown by the engine itself is pending, never one named as a cause", () => {
  const pending = new FrontierPendingError("F1", "synthetic.solve");
  const direct = summarize(new ThrowsAtSolve(pending), entry("direct"));
  assert.equal(checks(direct).harness.status, "frontier-pending");
  assert.equal(checks(direct).harness.detail, "F1 pending at synthetic.solve (Q01)");
  const question = new FrontierPendingError(undefined, "synthetic.solve", "N4", "synthetic reason");
  assert.equal(checks(summarize(new ThrowsAtSolve(question), entry("question"))).harness.detail,
    "owner decision pending at synthetic.solve (N4)");

  // The engine reports a real defect and only names the pending error as background.
  const defect = "synthetic reserve product decreased";
  const wrapped = checks(summarize(new ThrowsAtSolve(new Error(defect, { cause: pending })), entry("wrapped"))).harness;
  assert.equal(wrapped.status, "fail");
  assert.equal(wrapped.detail, pending.name + ": " + pending.message + "\n" + defect);
  class WrapsAtBuy extends SyntheticCurveEngine {
    override quoteBuy(): never { throw new Error(defect, { cause: pending }); }
  }
  const inside = checks(summarize(new WrapsAtBuy(), entry("inside"))).harness;
  assert.equal(inside.status, "fail");
  assert.ok(inside.detail.startsWith("Error: " + defect + "\nProperty failed after "));

  // Copying the fast-check message or the pending error's shape changes nothing.
  const disguised = new Error("Property failed after 1 tests", { cause: pending });
  assert.equal(checks(summarize(new ThrowsAtSolve(disguised), entry("disguised"))).harness.status, "fail");
  const lookalike = Object.assign(new Error(pending.message), { name: pending.name, item: "F1", site: "x", question: "Q01" });
  assert.equal(checks(summarize(new ThrowsAtSolve(lookalike), entry("lookalike"))).harness.status, "fail");
});

/**
 * Buys below 10 are dust. Buys above 500 overstate their output when `broken` is set. Sells are not
 * implemented. The private field proves that the report calls each method on the engine itself.
 */
class BuysOnly extends SyntheticCurveEngine {
  readonly #broken: boolean;
  constructor(broken: boolean) { super(); this.#broken = broken; }
  override graduationThreshold(): bigint { return 1_000n; }
  override quoteBuy(params: CurveParams, state: CurveState, input: QuoteInput<"buy">): Quote<"buy"> {
    const quote = super.quoteBuy(params, state, input);
    if (input.amountIn < 10n) {
      return { ...quote, amountOut: 0n, exactAmountOut: { numerator: 0n, denominator: 1n }, stateAfter: { ...quote.stateAfter, tokensSold: 0n } };
    }
    return this.#broken && input.amountIn > 500n ? { ...quote, exactAmountOut: { numerator: 1n, denominator: 2n } } : quote;
  }
  override quoteSell(): never { throw new FrontierPendingError("F1", "synthetic.quoteSell"); }
}

test("a violation that shrinking replaced with a pending call is still a failure", () => {
  // The premise: fast-check found the bad buy at the full budget, then shrank to a pending sell.
  assert.throws(() => runCurveProperties(new BuysOnly(true), fixture.params, seed), (error: unknown) =>
    error instanceof Error && isFrontierPending(error.cause) && /\nShrunk [1-9]\d* time\(s\)/.test(error.message));

  const report = summarize(new BuysOnly(true), entry("broken buys"));
  assert.deepEqual(statuses(report), ["pass", "pass", "pass", "pass", "pass", "fail"]);
  const { detail } = checks(report).harness;
  assert.ok(detail.startsWith("Error: curve property [floored-output]: rounded output exceeds exact output witness\nProperty failed after "));
  // 501 is the smallest amount with the defect, so the shrunk counterexample is the violation itself.
  assert.match(detail, /\nCounterexample: \[501n\]\n/);
  assert.ok(detail.endsWith("\nFound with frontier-pending runs skipped."));
  assert.deepEqual(summarize(new BuysOnly(true), entry("broken buys")), report);

  // A pending call can also come first and stop the harness before it reaches the violation.
  class PendingThenBroken extends SyntheticCurveEngine {
    maxDeduction(): bigint { return 2n; }
    override recalibrateForDeductions(params: CurveParams, deductions: ProviderDeductions): CurveParams {
      if (deductions.poolTokens === 1n) throw new FrontierPendingError("F1", "synthetic.recalibrate");
      const revised = super.recalibrateForDeductions(params, deductions);
      return deductions.poolTokens === 2n ? { ...revised, maxSupply: 9n } : revised;
    }
  }
  const later = checks(summarize(new PendingThenBroken(), entry("later"))).harness;
  assert.equal(later.status, "fail");
  assert.ok(later.detail.startsWith("Error: curve property [recalibration]: " + "net pool inventory lowered or fixed supply changed\n"));
});

test("partly implemented engines without a violation stay pending at the call that is missing", () => {
  const pendingAt = (site: string) => (): never => { throw new FrontierPendingError("F1", site); };
  const engines: readonly [string, CurveEngineUnderTest][] = [
    ["synthetic.quoteSell", new BuysOnly(false)],
    ["synthetic.quoteBuy", Object.assign(new SyntheticCurveEngine(), { quoteBuy: pendingAt("synthetic.quoteBuy") })],
    ["synthetic.priceAt", Object.assign(new SyntheticCurveEngine(), { priceAt: pendingAt("synthetic.priceAt") })],
    ["synthetic.recalibrate", Object.assign(new SyntheticCurveEngine(), { recalibrateForDeductions: pendingAt("synthetic.recalibrate") })],
    ["@bark/curve.StubCurveEngine.solve", new StubCurveEngine()],
  ];
  for (const [site, engine] of engines) {
    const report = summarize(engine, entry(site));
    assert.deepEqual(statuses(report), ["pass", "pass", "pass", "pass", "pass", "frontier-pending"], site);
    assert.equal(checks(report).harness.detail, "F1 pending at " + site + " (Q01)");
    assert.equal(report.verdict, "fail", site);
  }
});

test("status totals match the check count over a grid of good, failing, pending and refused cases", () => {
  const cases: readonly CurvePropertyCase[] = [
    entry("good"), entry("supply", { maxSupply: 9n }), entry("denominator", { openingPrice: { numerator: 1n, denominator: 0n } }),
    entry("falling", { terminalPrice: { numerator: 1n, denominator: 2n } }), entry("decimals", { tokenDecimals: Number.NaN }),
    { ...entry("record"), configuration: { ...record, poolBps: Number.POSITIVE_INFINITY } },
    { ...entry("params"), params: revoked() as CurveParams },
  ];
  const engines = [
    new SyntheticCurveEngine(), new SyntheticCurveEngine("round-trip"), new StubCurveEngine(), new BuysOnly(true), new ThrowsAtSolve(revoked()),
  ];
  const comparators: readonly RationalComparator[] = [
    compareRationals, () => 0, () => -1, () => 1, (() => Number.NaN) as unknown as RationalComparator, () => { throw revoked(); },
  ];
  const seen: Record<CurveCheckStatus, number> = { pass: 0, fail: 0, "frontier-pending": 0, "not-run": 0 };
  let passing = 0;
  for (const engine of engines) {
    for (const compare of comparators) {
      const report = conserved(summarizeCurveProperties(engine, cases, seed, compare));
      assert.equal(report.cases.length, cases.length);
      for (const status of Object.keys(seen) as CurveCheckStatus[]) seen[status] += report.counts[status];
      passing += report.cases.filter(item => item.verdict === "pass").length;
    }
  }
  // 5 engines, 6 comparators, 7 cases and 6 checks. Only one combination passes: all three parts good.
  assert.equal(seen.pass + seen.fail + seen["frontier-pending"] + seen["not-run"], 5 * 6 * 7 * 6);
  assert.equal(passing, 1);
  // Per run: five checks for the refused record, four for the unreadable params, two for the denominator.
  assert.equal(seen["not-run"], 5 * 6 * (5 + 4 + 2));
  // The stub reaches its pending call for the good and falling cases only.
  assert.equal(seen["frontier-pending"], 6 * 2);
});

test("arbitrary junk in any position never throws, never passes its check and keeps the totals exact", () => {
  // fc.anything() makes no bigint, so each replaced value is malformed.
  const junk = fc.anything();
  const amounts = fc.constantFrom("maxSupply", "saleInventory", "teamTokens", "netPoolTokens", "grossPoolTokens");
  const engine = new SyntheticCurveEngine();
  const options = { seed, numRuns: 300 };
  fc.assert(fc.property(amounts, junk, (field, value) => {
    assert.equal(checks(summarize(engine, entry("amount", { [field]: value }))).allocation.status, "fail");
  }), options);
  fc.assert(fc.property(fc.constantFrom("openingPrice", "terminalPrice"), junk, junk, junk, (field, whole, numerator, denominator) => {
    for (const value of [whole, { numerator, denominator }, { numerator, denominator: 1n }, { numerator: 1n, denominator }]) {
      const report = summarize(engine, entry("price", { [field]: value }));
      assert.deepEqual(statuses(report), ["pass", "pass", "fail", "not-run", "not-run", "fail"]);
    }
  }), options);
  fc.assert(fc.property(junk, junk, (configuration, params) => {
    assert.equal(statuses(summarize(engine, { id: "record", configuration, params: fixture.params }))[0], "fail");
    assert.equal(statuses(summarize(engine, { id: "params", configuration: record, params: params as CurveParams }))[1], "fail");
  }), options);
  // Exact rational pairs, with zero and negative parts mixed in.
  const parts = fc.record({ numerator: fc.bigInt({ min: -2n, max: 2n ** 70n }), denominator: fc.bigInt({ min: -2n, max: 2n ** 70n }) });
  const small = fc.record({ numerator: fc.bigInt({ min: -1n, max: 3n }), denominator: fc.bigInt({ min: -1n, max: 3n }) });
  const either: fc.Arbitrary<ExactRational> = fc.oneof(parts, small);
  let refused = 0, accepted = 0, passed = 0;
  fc.assert(fc.property(either, either, (openingPrice, terminalPrice) => {
    const by = checks(summarize(engine, entry("rational", { openingPrice, terminalPrice })));
    const valid = [openingPrice, terminalPrice].every(price => price.numerator >= 0n && price.denominator > 0n);
    if (!valid) {
      refused++;
      assert.deepEqual(orderingNames.map(name => by[name].status), ["fail", "not-run", "not-run"]);
      return;
    }
    accepted++;
    // An independent expectation: the sign of the exact price difference, with no comparator involved.
    const difference = terminalPrice.numerator * openingPrice.denominator - openingPrice.numerator * terminalPrice.denominator;
    const rises = openingPrice.numerator > 0n && difference > 0n;
    if (rises) passed++;
    assert.deepEqual(orderingNames.map(name => by[name].status), [rises ? "pass" : "fail", "pass", "pass"]);
  }), options);
  assert.ok(refused > 20 && accepted > 20 && passed > 20 && passed < accepted, [refused, accepted, passed].join(" "));
});
