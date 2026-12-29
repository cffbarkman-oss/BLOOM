import { test } from "node:test";
import assert from "node:assert/strict";
import { FrontierPendingError, isFrontierPending } from "@bark/frontier";
import type { ConfigurationA } from "../src/config.js";
import { StubCurveEngine } from "../src/engine.js";
import { runCurveProperties } from "../src/harness.js";
import type { CurveEngineUnderTest } from "../src/harness.js";
import { OPENING_BELOW_TERMINAL, summarizeCurvePropertyAudit } from "../src/property-audit-matrix.js";
import type { CurvePropertyAuditRow, CurvePropertyAuditScenario } from "../src/property-audit-matrix.js";
import { summarizeCurveProperties } from "../src/property-report.js";
import type { CurveParams, CurveState, ProviderDeductions, Quote, QuoteInput } from "../src/types.js";
import { fixture, SyntheticCurveEngine } from "./fixtures/engine.synthetic.js";
import type { Fault } from "./fixtures/engine.synthetic.js";

// Synthetic, offline and deterministic: scripted engines, zero fee rates. No keys, network or funds.
const seed = 20261228;
const defect = "synthetic reserve product decreased";
const flooredOutput = "rounded output exceeds exact output witness";
const skipped = " (found with frontier-pending runs skipped)";

/** The planning record that the fixture params bind exactly. */
const configuration: ConfigurationA = Object.freeze({
  status: "PREFERRED planning values, not final",
  maxSupply: 8, saleInventory: 3, teamTokens: 1, netPoolTokens: 4, netQuoteEquivalent: 3,
  serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0,
  graduatedPoolFeeNote: "Synthetic only", openingPrice: "1", terminalPrice: "2",
});

function scenario(id: string, engine?: CurveEngineUnderTest): CurvePropertyAuditScenario {
  return { id, configuration, params: fixture.params, seed, ...(engine === undefined ? {} : { engine }) };
}

function audit(engine: CurveEngineUnderTest): CurvePropertyAuditRow {
  return summarizeCurvePropertyAudit([scenario("only", engine)]).scenarios[0];
}

function outcome(row: CurvePropertyAuditRow): readonly unknown[] {
  return [row.status, row.failingProperty, row.detail];
}

/** The synthetic engine with some methods replaced. */
function withMethods(methods: Partial<CurveEngineUnderTest>): CurveEngineUnderTest {
  return Object.assign(new SyntheticCurveEngine(), methods);
}

function throwing(error: unknown): () => never {
  return () => { throw error; };
}

function revoked(): object {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  return proxy;
}

/**
 * Buys below 10 are dust, sells are not implemented, and buys above 500 go through `large`.
 * The private field proves that the rerun calls each method on the engine itself.
 */
class BuysOnly extends SyntheticCurveEngine {
  readonly #large: (quote: Quote<"buy">) => Quote<"buy">;
  constructor(large: (quote: Quote<"buy">) => Quote<"buy">) { super(); this.#large = large; }
  override graduationThreshold(): bigint { return 1_000n; }
  override quoteBuy(params: CurveParams, state: CurveState, input: QuoteInput<"buy">): Quote<"buy"> {
    const quote = super.quoteBuy(params, state, input);
    if (input.amountIn < 10n) {
      return { ...quote, amountOut: 0n, exactAmountOut: { numerator: 0n, denominator: 1n }, stateAfter: { ...quote.stateAfter, tokensSold: 0n } };
    }
    return input.amountIn > 500n ? this.#large(quote) : quote;
  }
  override quoteSell(): never { throw new FrontierPendingError("F1", "synthetic.quoteSell"); }
}

const overstated = (quote: Quote<"buy">): Quote<"buy"> => ({ ...quote, exactAmountOut: { numerator: 1n, denominator: 2n } });

/** The harness meets a pending deduction of 1 first and a broken deduction of 2 later. */
class PendingBeforeBroken extends SyntheticCurveEngine {
  maxDeduction(): bigint { return 2n; }
  override recalibrateForDeductions(params: CurveParams, deductions: ProviderDeductions): CurveParams {
    if (deductions.poolTokens === 1n) throw new FrontierPendingError("F1", "synthetic.recalibrate");
    const revised = super.recalibrateForDeductions(params, deductions);
    return deductions.poolTokens === 2n ? { ...revised, maxSupply: 9n } : revised;
  }
}

/** The premise of every hidden-violation case: the plain harness run ends on a pending call. */
function assertEndsPending(engine: CurveEngineUnderTest): void {
  assert.throws(() => runCurveProperties(engine, fixture.params, seed), (error: unknown) =>
    error instanceof Error && error.message.startsWith("Property failed after ") && isFrontierPending(error.cause));
}

test("an engine defect that only names a pending error as its cause is failed, never pending", () => {
  const pending = new FrontierPendingError("F1", "synthetic.background");
  const wrapped = new Error(defect, { cause: pending });
  const failed = ["failed", "unclassified", "Error: " + defect];
  // Outside any fast-check property the harness rethrows the engine error unchanged.
  assert.deepEqual(outcome(audit(withMethods({ solve: throwing(wrapped) }))), failed);
  assert.deepEqual(outcome(audit(withMethods({ graduationThreshold: throwing(wrapped) }))), failed);
  assert.deepEqual(outcome(audit(withMethods({ maxDeduction: throwing(wrapped) }))), failed);
  // Inside one, fast-check wraps it once more.
  for (const method of ["quoteBuy", "quoteSell", "priceAt", "recalibrateForDeductions"] as const) {
    assert.deepEqual(outcome(audit(withMethods({ [method]: throwing(wrapped) }))), failed, method);
  }

  // The class of the engine error stays visible, and its own message still names a known property.
  assert.deepEqual(outcome(audit(withMethods({ solve: throwing(new RangeError(defect, { cause: pending })) }))),
    ["failed", "unclassified", "RangeError: " + defect]);
  assert.deepEqual(
    outcome(audit(withMethods({ solve: throwing(new Error("curve property [round-trip]: " + defect, { cause: pending })) }))),
    ["failed", "round-trip", defect]);
  // Copying the fast-check message only buys a rerun, which throws the engine error again.
  assert.deepEqual(outcome(audit(withMethods({ solve: throwing(new Error("Property failed after 1 tests", { cause: pending })) }))),
    ["failed", "unclassified", "Error: Property failed after 1 tests" + skipped]);
  // Any other cause is still reported as the innermost error.
  assert.deepEqual(outcome(audit(withMethods({ solve: throwing(new Error("wrapper", { cause: new TypeError(defect) })) }))),
    ["failed", "unclassified", "TypeError: " + defect]);

  const summary = summarizeCurvePropertyAudit([
    scenario("stub"), scenario("wrapped", withMethods({ solve: throwing(wrapped) })),
  ]);
  assert.deepEqual([summary.verdict, summary.passed, summary.failed, summary.pending, summary.refused], ["failed", 0, 1, 1, 0]);
  assert.deepEqual(summary.failingProperties, ["unclassified"]);
});

test("a violation that shrinking replaced with a pending call fails under its own property", () => {
  assertEndsPending(new BuysOnly(overstated));
  const input = [scenario("hidden", new BuysOnly(overstated))];
  const summary = summarizeCurvePropertyAudit(input);
  assert.deepEqual(summary, {
    verdict: "failed", scenarioCount: 1, passed: 0, failed: 1, pending: 0, refused: 0,
    failingProperties: ["floored-output"], orderingCounts: { holds: 1, violated: 0, invalid: 0 }, refusals: [],
    scenarios: [{
      index: 0, id: "hidden", status: "failed", failingProperty: "floored-output", detail: flooredOutput + skipped,
      orderings: [{ id: OPENING_BELOW_TERMINAL, relation: "lt", order: -1, verdict: "holds" }],
    }],
  });
  assert.deepEqual(summarizeCurvePropertyAudit(input), summary);
  assert.ok(Object.isFrozen(summary.scenarios[0]));

  // A violated ordering claim must not replace the harness failure in the row.
  const one = { numerator: 1n, denominator: 1n };
  const [row] = summarizeCurvePropertyAudit([
    { ...input[0], orderings: [{ id: "tie", left: one, relation: "lt", right: one }] },
  ]).scenarios;
  assert.deepEqual(outcome(row), ["failed", "floored-output", flooredOutput + skipped]);
  assert.equal(row.orderings[1].verdict, "violated");
});

test("a pending call that comes before the violation cannot hide it", () => {
  assertEndsPending(new PendingBeforeBroken());
  assert.deepEqual(outcome(audit(new PendingBeforeBroken())),
    ["failed", "recalibration", "net pool inventory lowered or fixed supply changed" + skipped]);
});

test("an engine error behind a pending call is unclassified, even when it names another pending error", () => {
  const background = new FrontierPendingError("F2", "synthetic.background");
  const cases: readonly (readonly [unknown, string])[] = [
    [new TypeError(defect), "TypeError: " + defect],
    [new Error(defect, { cause: background }), "Error: " + defect],
    [defect, "non-Error value thrown"],
  ];
  for (const [thrown, detail] of cases) {
    assertEndsPending(new BuysOnly(throwing(thrown)));
    assert.deepEqual(outcome(audit(new BuysOnly(throwing(thrown)))), ["failed", "unclassified", detail + skipped]);
  }
});

test("the stub stays pending after independent price and deduction probes", () => {
  let solves = 0, prices = 0, deductions = 0;
  class CountedStub extends StubCurveEngine {
    override solve(params: CurveParams): CurveState { solves++; return super.solve(params); }
    override priceAt(params: CurveParams, sold: bigint) { prices++; return super.priceAt(params, sold); }
    override recalibrateForDeductions(params: CurveParams, input: ProviderDeductions) {
      deductions++;
      return super.recalibrateForDeductions(params, input);
    }
  }
  const detail = "frontier F1 pending at @bark/curve.StubCurveEngine.solve (Q01)";
  const summary = summarizeCurvePropertyAudit([scenario("default"), scenario("counted", new CountedStub())]);
  assert.deepEqual(summary.scenarios.map(row => [row.id, ...outcome(row)]), [
    ["default", "pending", null, detail], ["counted", "pending", null, detail],
  ]);
  assert.deepEqual([summary.verdict, summary.pending, summary.failingProperties], ["pending", 2, []]);
  assert.equal(solves, 1);
  assert.ok(prices > 0);
  assert.ok(deductions > 0);
});

test("partly implemented engines without a violation stay pending with the exact same detail", () => {
  const at = (site: string) => throwing(new FrontierPendingError("F1", site));
  const engines: readonly (readonly [string, CurveEngineUnderTest])[] = [
    ["frontier F1 pending at synthetic.solve (Q01)", withMethods({ solve: at("synthetic.solve") })],
    ["frontier F1 pending at synthetic.graduationThreshold (Q01)", withMethods({ graduationThreshold: at("synthetic.graduationThreshold") })],
    ["frontier F1 pending at synthetic.maxDeduction (Q01)", withMethods({ maxDeduction: at("synthetic.maxDeduction") })],
    // The rerun skips every run of these three, and fast-check then gives up without a counterexample.
    ["frontier F1 pending at synthetic.quoteBuy (Q01)", withMethods({ quoteBuy: at("synthetic.quoteBuy") })],
    ["frontier F1 pending at synthetic.priceAt (Q01)", withMethods({ priceAt: at("synthetic.priceAt") })],
    ["frontier F1 pending at synthetic.recalibrate (Q01)", withMethods({ recalibrateForDeductions: at("synthetic.recalibrate") })],
    // The rerun judges the dust buys and skips the rest, so it ends on a missing round trip instead.
    ["frontier F1 pending at synthetic.quoteSell (Q01)", new BuysOnly(quote => quote)],
    ["owner decision N3 pending at synthetic.quoteBuy",
      withMethods({ quoteBuy: throwing(new FrontierPendingError(undefined, "synthetic.quoteBuy", "N3", "synthetic reason")) })],
    // A pending error that has a cause of its own is still the shared pending error itself.
    ["frontier F1 pending at synthetic.caused (Q01)",
      withMethods({ solve: throwing(Object.assign(new FrontierPendingError("F1", "synthetic.caused"), { cause: new Error(defect) })) })],
  ];
  for (const [detail, engine] of engines) assert.deepEqual(outcome(audit(engine)), ["pending", null, detail]);
});

test("the audit matrix and the property report give every engine the same harness verdict", () => {
  const pending = new FrontierPendingError("F1", "synthetic.shared");
  const wrapped = new Error(defect, { cause: pending });
  const faults: readonly Fault[] = ["floored-output", "round-trip", "monotonic-price", "recalibration-net", "no-positive-trade"];
  const engines: readonly (readonly [string, "passed" | "failed" | "pending", CurveEngineUnderTest])[] = [
    ["control", "passed", new SyntheticCurveEngine()],
    ...faults.map(fault => [fault, "failed", new SyntheticCurveEngine(fault)] as const),
    ["stub", "pending", new StubCurveEngine()],
    ["pending buy", "pending", withMethods({ quoteBuy: throwing(pending) })],
    ["pending price", "pending", withMethods({ priceAt: throwing(pending) })],
    ["pending sell", "pending", new BuysOnly(quote => quote)],
    ["wrapped solve", "failed", withMethods({ solve: throwing(wrapped) })],
    ["wrapped buy", "failed", withMethods({ quoteBuy: throwing(wrapped) })],
    ["hidden buy", "failed", new BuysOnly(overstated)],
    ["hidden recalibration", "failed", new PendingBeforeBroken()],
    ["revoked", "failed", withMethods({ solve: throwing(revoked()) })],
  ];
  const named = { pass: "passed", fail: "failed", "frontier-pending": "pending", "not-run": "refused" } as const;
  const matrix = summarizeCurvePropertyAudit(engines.map(([id, , engine]) => scenario(id, engine)));
  for (const [index, [id, expected, engine]] of engines.entries()) {
    const [entry] = summarizeCurveProperties(engine, [{ id, configuration, params: fixture.params }], seed).cases;
    const harness = entry.checks.find(check => check.name === "harness");
    assert.ok(harness !== undefined, id);
    assert.equal(named[harness.status], expected, id);
    assert.equal(matrix.scenarios[index].status, expected, id);
  }
  assert.deepEqual([matrix.passed, matrix.failed, matrix.pending, matrix.refused], [1, 10, 4, 0]);
});
