import assert from "node:assert/strict";
import { test } from "node:test";
import { FrontierPendingError } from "@bark/frontier";
import type { ConfigurationA } from "../src/config.js";
import { StubCurveEngine, type CurveEngine } from "../src/engine.js";
import {
  OPENING_BELOW_TERMINAL, summarizeCurvePropertyAudit,
  type CurvePropertyAuditScenario, type CurveRationalOrderingClaim, type CurveRationalRelation,
} from "../src/property-audit-matrix.js";
import type { ExactRational } from "../src/types.js";
import { fixture, SyntheticCurveEngine } from "./fixtures/engine.synthetic.js";

const configuration: ConfigurationA = {
  status: "PREFERRED planning values, not final",
  maxSupply: 8, saleInventory: 3, teamTokens: 1, netPoolTokens: 4, netQuoteEquivalent: 3,
  serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0,
  graduatedPoolFeeNote: "Synthetic only", openingPrice: "1", terminalPrice: "2",
};
const rising = { id: OPENING_BELOW_TERMINAL, relation: "lt", order: -1, verdict: "holds" };

function scenarioData() {
  return structuredClone({ configuration, params: fixture.params, seed: 20261227 });
}

function ratio(numerator: bigint, denominator: bigint): ExactRational {
  return { numerator, denominator };
}

test("all five relations distinguish equality from one cross-product unit", () => {
  const n = 1n << 128n;
  const right = ratio(n, n + 1n);
  // Neighbours differ by exactly one after cross-multiplication. All round to one as doubles.
  const cases: [-1 | 0 | 1, ExactRational, CurveRationalRelation[]][] = [
    [-1, ratio(n - 1n, n), ["lt", "le"]],
    [0, ratio(2n * n, 2n * (n + 1n)), ["le", "eq", "ge"]],
    [1, ratio(n + 1n, n + 2n), ["ge", "gt"]],
  ];
  const relations = ["lt", "le", "eq", "ge", "gt"] as const;
  for (const [order, left, holds] of cases) {
    const input = relations.map(relation => ({
      ...scenarioData(), id: relation, engine: new SyntheticCurveEngine(),
      orderings: [{ id: "edge", left, relation, right }],
    }));
    const summary = summarizeCurvePropertyAudit(input);
    assert.deepEqual(summary, {
      verdict: "failed", scenarioCount: 5, passed: holds.length, failed: 5 - holds.length, pending: 0, refused: 0,
      orderingCounts: { holds: 5 + holds.length, violated: 5 - holds.length, invalid: 0 },
      failingProperties: [], refusals: [],
      scenarios: relations.map((relation, index) => {
        const ok = holds.includes(relation);
        return {
          index, id: relation, status: ok ? "passed" : "failed", failingProperty: null,
          detail: ok ? null : `ordering edge: expected ${relation}, compared ${order}`,
          orderings: [rising, { id: "edge", relation, order, verdict: ok ? "holds" : "violated" }],
        };
      }),
    });
  }
});

test("invalid operands outrank violations and retain every comparison before refusal", () => {
  const one = ratio(1n, 1n);
  const zero = ratio(0n, 0n);
  const negative = ratio(1n, -1n);
  let calls = 0;
  const unexpected = (): never => { calls++; throw new Error("unexpected engine call"); };
  const engine: CurveEngine = {
    solve: unexpected, priceAt: unexpected, quoteBuy: unexpected, quoteSell: unexpected,
    graduationThreshold: unexpected, recalibrateForDeductions: unexpected,
  };
  const orderings: CurveRationalOrderingClaim[] = [
    { id: "strict", left: one, relation: "gt", right: one },
    { id: "zero-left", left: zero, relation: "lt", right: one },
    { id: "negative-right", left: one, relation: "le", right: negative },
    { id: "zero-right", left: one, relation: "eq", right: zero },
    { id: "negative-left", left: negative, relation: "ge", right: one },
    { id: "later", left: one, relation: "ge", right: one },
  ];
  const before = structuredClone(orderings);
  const summary = summarizeCurvePropertyAudit([{ ...scenarioData(), id: "mixed", engine, orderings }]);
  assert.equal(calls, 0);
  assert.deepEqual(orderings, before);
  const reason = "ordering zero-left: operands must be exact non-negative rationals";
  assert.deepEqual(summary, {
    verdict: "refused", scenarioCount: 1, passed: 0, failed: 0, pending: 0, refused: 1,
    orderingCounts: { holds: 2, violated: 1, invalid: 4 }, failingProperties: [],
    refusals: [{ index: 0, id: "mixed", reason }],
    scenarios: [{
      index: 0, id: "mixed", status: "refused", failingProperty: null, detail: reason,
      orderings: [
        rising,
        { id: "strict", relation: "gt", order: 0, verdict: "violated" },
        { id: "zero-left", relation: "lt", order: null, verdict: "invalid" },
        { id: "negative-right", relation: "le", order: null, verdict: "invalid" },
        { id: "zero-right", relation: "eq", order: null, verdict: "invalid" },
        { id: "negative-left", relation: "ge", order: null, verdict: "invalid" },
        { id: "later", relation: "ge", order: 0, verdict: "holds" },
      ],
    }],
  });
});

test("malformed claims stop before configuration or operand access", () => {
  let reads = 0;
  const operand = { numerator: 1n, get denominator(): bigint { reads++; throw new Error("unreadable"); } };
  const first = { id: "first", left: operand, relation: "lt", right: ratio(1n, 1n) } as const;
  const malformed = [
    [{ ...first, relation: "LT", id: "case" }, "ordering case: relation must be lt, le, eq, ge or gt"],
    [{ ...first, id: " \t" }, "ordering #1: id must be a non-empty string"],
    [{ ...first, id: OPENING_BELOW_TERMINAL }, "ordering #1: duplicate or reserved id opening-below-terminal"],
    [first, "ordering #1: duplicate or reserved id first"],
    [null, "ordering #1: expected an object"],
  ] as const;
  const input = malformed.map(([claim], index) => ({
    ...scenarioData(), id: String(index), configuration: null, orderings: [first, claim],
  }));
  const summary = summarizeCurvePropertyAudit(input as CurvePropertyAuditScenario[]);
  assert.equal(reads, 0);
  assert.deepEqual(summary.refusals, malformed.map(([, reason], index) => ({ index, id: String(index), reason })));
  assert.deepEqual(summary.orderingCounts, { holds: 0, violated: 0, invalid: 0 });
  assert.equal(summary.refused, 5);
  assert.equal(summary.verdict, "refused");

  const judged = summarizeCurvePropertyAudit([{ ...scenarioData(), id: "read", orderings: [first] }]);
  assert.equal(reads, 1);
  assert.deepEqual(judged.scenarios[0].orderings, [rising, { id: "first", relation: "lt", order: null, verdict: "invalid" }]);
  assert.deepEqual(judged.refusals, [{ index: 0, id: "read", reason: "ordering first: operands must be exact non-negative rationals" }]);
});

test("mixed audits isolate duplicate ids and deduplicate unclassified failures across replays", () => {
  class ImitationPending extends SyntheticCurveEngine {
    override solve(): never {
      const cause = Object.assign(new Error("synthetic"), {
        name: "NotImplementedError", item: "F1", question: "Q01", site: "@bark/curve.StubCurveEngine.solve",
      });
      throw new Error("wrapper", { cause });
    }
  }
  class SoldOpening extends SyntheticCurveEngine {
    override solve() { return { ...fixture.opening, tokensSold: 1n }; }
  }
  function batch(): CurvePropertyAuditScenario[] {
    const shared = scenarioData();
    const one = ratio(1n, 1n);
    const orderings: CurveRationalOrderingClaim[] = [{ id: "tie", left: one, relation: "lt", right: one }];
    return [
      { ...shared, id: "reserved", params: { ...shared.params, terminalPrice: ratio(2n, 0n) } },
      { ...shared, id: "pass", engine: new SyntheticCurveEngine() },
      { ...shared, id: "reserved", engine: new SyntheticCurveEngine(), orderings },
      { ...shared, id: "pending" },
      { ...shared, id: "imitation", engine: new ImitationPending(), orderings },
      { ...shared, id: "sold", engine: new SoldOpening(), orderings },
      { ...shared, id: "tie", orderings },
      { ...shared, id: "repeat", engine: new ImitationPending() },
    ];
  }
  const input = batch();
  const before = batch();
  const summary = summarizeCurvePropertyAudit(input);
  const invalid = "ordering opening-below-terminal: operands must be exact non-negative rationals";
  const duplicate = "scenario: duplicate id";
  const tie = [rising, { id: "tie", relation: "lt", order: 0, verdict: "violated" }];
  assert.deepEqual(summary, {
    verdict: "failed", scenarioCount: 8, passed: 1, failed: 4, pending: 1, refused: 2,
    failingProperties: ["quote-contract", "unclassified"],
    orderingCounts: { holds: 6, violated: 3, invalid: 1 },
    refusals: [{ index: 0, id: "reserved", reason: invalid }, { index: 2, id: "reserved", reason: duplicate }],
    scenarios: [
      { index: 0, id: "reserved", status: "refused", failingProperty: null, detail: invalid,
        orderings: [{ id: OPENING_BELOW_TERMINAL, relation: "lt", order: null, verdict: "invalid" }] },
      { index: 1, id: "pass", status: "passed", failingProperty: null, detail: null, orderings: [rising] },
      { index: 2, id: "reserved", status: "refused", failingProperty: null, detail: duplicate, orderings: [] },
      { index: 3, id: "pending", status: "pending", failingProperty: null,
        detail: "frontier F1 pending at @bark/curve.StubCurveEngine.solve (Q01)", orderings: [rising] },
      { index: 4, id: "imitation", status: "failed", failingProperty: "unclassified",
        detail: "NotImplementedError: synthetic", orderings: tie },
      { index: 5, id: "sold", status: "failed", failingProperty: "quote-contract",
        detail: "solve must return an opening position", orderings: tie },
      { index: 6, id: "tie", status: "failed", failingProperty: null,
        detail: "ordering tie: expected lt, compared 0", orderings: tie },
      { index: 7, id: "repeat", status: "failed", failingProperty: "unclassified",
        detail: "NotImplementedError: synthetic", orderings: [rising] },
    ],
  });
  assert.deepEqual(input, before);
  assert.deepEqual(summarizeCurvePropertyAudit(Object.freeze([])), {
    verdict: "empty", scenarioCount: 0, passed: 0, failed: 0, pending: 0, refused: 0,
    failingProperties: [], orderingCounts: { holds: 0, violated: 0, invalid: 0 }, refusals: [], scenarios: [],
  });
  assert.deepEqual(summarizeCurvePropertyAudit(input), summary);
  assert.deepEqual(input, before);
});

function expectPending(method: keyof CurveEngine, call: () => unknown): void {
  assert.throws(call, (error: unknown) => {
    assert.ok(error instanceof FrontierPendingError);
    assert.equal(error.item, "F1");
    assert.equal(error.question, "Q01");
    assert.equal(error.site, "@bark/curve.StubCurveEngine." + method);
    return true;
  });
}

test("stub stays pending at inventory and deduction boundaries on repeated calls", () => {
  const engine = new StubCurveEngine();
  const { params, opening } = structuredClone(fixture);
  const limit = params.saleInventory;
  for (const units of [-1n, 0n, limit - 1n, limit, limit + 1n]) {
    const state = { ...opening, tokensSold: units };
    const deductions = { poolTokens: units };
    const invalid = { ...params, saleInventory: -1n };
    const buy = { side: "buy", amountIn: 1n, rounding: "floor" } as const;
    const sell = { side: "sell", amountIn: units + 1n, rounding: "floor" } as const;
    const inputs = { params, state, invalid, deductions, buy, sell };
    const before = structuredClone(inputs);
    for (let attempt = 0; attempt < 2; attempt++) {
      expectPending("solve", () => engine.solve(invalid));
      expectPending("priceAt", () => engine.priceAt(params, units));
      expectPending("graduationThreshold", () => engine.graduationThreshold(params, state));
      expectPending("quoteBuy", () => engine.quoteBuy(params, state, buy));
      expectPending("quoteSell", () => engine.quoteSell(params, state, sell));
      expectPending("recalibrateForDeductions", () => engine.recalibrateForDeductions(params, deductions));
      assert.deepEqual(inputs, before);
    }
  }
});

test("every stub method stops before inspecting hostile arguments", () => {
  const engine = new StubCurveEngine();
  let reads = 0;
  function hostile<T extends object>(value: T): T {
    const trap = (): never => { reads++; throw new Error("unexpected read"); };
    return new Proxy(value, { get: trap, ownKeys: trap, has: trap });
  }
  const params = hostile(structuredClone(fixture.params));
  const state = hostile(structuredClone(fixture.opening));
  expectPending("solve", () => engine.solve(params));
  expectPending("priceAt", () => engine.priceAt(params, -1n));
  expectPending("graduationThreshold", () => engine.graduationThreshold(params, state));
  expectPending("quoteBuy", () => engine.quoteBuy(params, state, hostile({ side: "buy", amountIn: 1n, rounding: "floor" })));
  expectPending("quoteSell", () => engine.quoteSell(params, state, hostile({ side: "sell", amountIn: 1n, rounding: "floor" })));
  expectPending("recalibrateForDeductions", () => engine.recalibrateForDeductions(params, hostile({ poolTokens: -1n })));
  assert.equal(reads, 0);
});
