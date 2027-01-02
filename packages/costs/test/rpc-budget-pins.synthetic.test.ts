// Synthetic, offline inputs only: every number is made up and no provider is called.
// These pins cover the arithmetic of estimateRpcBudget at its edges: zero budgets, zero calls,
// the safe-integer boundary, refused numbers, and an independent bigint model of the totals.
// The tests sit inside describe, like rpc-budget.test.ts.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  HELIUS_RPC_TERMS,
  estimateRpcBudget,
  type RpcBudgetReport,
  type RpcMethodTerms,
  type RpcProviderTerms,
  type RpcWorkload,
  type RpcWorkloadLine,
} from "../src/index.js";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

const METHODS: Record<string, RpcMethodTerms> = {
  free: { weight: { kind: "fixed", credits: 0 }, rateLimits: ["all"] },
  one: { weight: { kind: "fixed", credits: 1 }, rateLimits: ["all"] },
  another: { weight: { kind: "fixed", credits: 1 }, rateLimits: ["all"] },
  ten: { weight: { kind: "fixed", credits: 10 }, rateLimits: ["all", "scan"] },
  metered: { weight: { kind: "minimum", credits: 7, note: "synthetic floor" }, rateLimits: null },
  unpriced: { weight: { kind: "unknown", note: "synthetic gap" }, rateLimits: ["scan"] },
  paidOnly: { weight: { kind: "fixed", credits: 3 }, rateLimits: ["all"], availableOn: ["Paid"] },
};

function termsWith(monthlyCredits: number, all: number, scan: number, methods = METHODS): RpcProviderTerms {
  return {
    provider: "Example",
    checkedOn: "2026-12-29",
    sources: ["synthetic"],
    plans: { Tiny: { usdPerMonth: 0, monthlyCredits, requestsPerSecond: { all, scan } } },
    methods,
  };
}

function estimate(terms: RpcProviderTerms, lines: readonly RpcWorkloadLine[]): RpcBudgetReport {
  return estimateRpcBudget(terms, "Tiny", { name: "synthetic pins", lines });
}

function limitOf(report: RpcBudgetReport, id: string) {
  const found = report.limits.find((entry) => entry.id === id);
  assert.ok(found, "limit " + id + " is reported");
  return found;
}

/** Passes one line whose numbers the types may forbid, as parsed JSON could. */
function looseLine(method: string, callsPerMonth: unknown, peakCallsPerSecond?: unknown): RpcWorkloadLine {
  return { method, callsPerMonth, peakCallsPerSecond } as RpcWorkloadLine;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const nested of Object.values(value)) deepFreeze(nested);
  }
  return value;
}

describe("RPC budget arithmetic pins", () => {
  test("zero calls against zero limits is a zero share, not zero divided by zero", () => {
    const report = estimate(termsWith(0, 0, 0), [{ method: "ten", callsPerMonth: 0, peakCallsPerSecond: 0 }]);
    const zero = { limit: 0, usage: 0, usageIsLowerBound: false, headroom: 0, share: 0, exceeded: false };
    assert.deepEqual(report.limits, [
      { id: "monthly-credits", unit: "credits/month", ...zero },
      { id: "all", unit: "requests/second", ...zero },
      { id: "scan", unit: "requests/second", ...zero },
    ]);
    assert.equal(report.lines[0]?.credits, 0);
    assert.equal(report.firstLimitHit, null);
    assert.equal(report.firstLimitHitIsUncertain, false);
  });

  test("one call against a zero credit budget is reported as exceeded, never as NaN", () => {
    const report = estimate(termsWith(0, 0, 0), [{ method: "one", callsPerMonth: 1, peakCallsPerSecond: 0 }]);
    const credits = limitOf(report, "monthly-credits");
    assert.deepEqual([credits.usage, credits.headroom, credits.share, credits.exceeded], [1, -1, Infinity, true]);
    assert.equal(limitOf(report, "all").share, 0, "an unused zero limit stays at zero beside a used one");
    assert.equal(report.firstLimitHit?.id, "monthly-credits");
  });

  test("zero calls of any kind of method leave every total exact", () => {
    for (const method of [...Object.keys(METHODS), "notListed"]) {
      const report = estimate(termsWith(100, 4, 2), [{ method, callsPerMonth: 0 }]);
      for (const limit of report.limits) {
        assert.deepEqual([limit.usage, limit.usageIsLowerBound, limit.headroom, limit.share, limit.exceeded],
          [0, false, limit.limit, 0, false], method + " " + limit.id);
      }
      assert.equal(report.firstLimitHit, null, method);
      assert.equal(report.firstLimitHitIsUncertain, false, method);
    }
    const unpriced = estimate(termsWith(100, 4, 2), [{ method: "unpriced", callsPerMonth: 0 }]);
    assert.equal(unpriced.lines[0]?.credits, null, "an unknown weight stays unknown even at zero calls");
  });

  test("negative zero calls and peaks add up to plain zero totals", () => {
    const report = estimate(termsWith(100, 4, 2), [{ method: "ten", callsPerMonth: -0, peakCallsPerSecond: -0 }]);
    for (const limit of report.limits) {
      assert.ok(Object.is(limit.usage, 0), limit.id + " usage is +0");
      assert.ok(Object.is(limit.share, 0), limit.id + " share is +0");
    }
    assert.equal(report.firstLimitHit, null);
  });

  test("usage equal to a limit is not exceeded and one unit more is", () => {
    const at = estimate(termsWith(100, 4, 9), [{ method: "one", callsPerMonth: 100, peakCallsPerSecond: 4 }]);
    const over = estimate(termsWith(100, 4, 9), [{ method: "one", callsPerMonth: 101, peakCallsPerSecond: 5 }]);
    const rows = (report: RpcBudgetReport) => report.limits.map((limit) => [limit.id, limit.headroom, limit.share, limit.exceeded]);
    assert.deepEqual(rows(at), [["monthly-credits", 0, 1, false], ["all", 0, 1, false], ["scan", 9, 0, false]]);
    assert.deepEqual(rows(over), [["monthly-credits", -1, 1.01, true], ["all", -1, 1.25, true], ["scan", 9, 0, false]]);
  });

  test("line credits are exact up to the largest safe integer and then refused", () => {
    const terms = termsWith(MAX_SAFE, 4, 2);
    const largest = estimate(terms, [{ method: "one", callsPerMonth: MAX_SAFE }]);
    assert.equal(largest.lines[0]?.credits, MAX_SAFE);
    assert.equal(limitOf(largest, "monthly-credits").headroom, 0);
    const calls = Math.floor(MAX_SAFE / 10);
    assert.equal(estimate(terms, [{ method: "ten", callsPerMonth: calls }]).lines[0]?.credits, 9_007_199_254_740_990);
    assert.throws(() => estimate(terms, [{ method: "ten", callsPerMonth: calls + 1 }]),
      { message: "credits for ten exceed the safe integer range" });
  });

  test("the monthly sum is exact up to the largest safe integer, then refused", () => {
    const terms = termsWith(MAX_SAFE, 4, 2);
    const pair = (first: number, second: number) => estimate(terms, [
      { method: "one", callsPerMonth: first },
      { method: "another", callsPerMonth: second },
    ]);
    for (const [first, second] of [[MAX_SAFE - 1, 1], [1, MAX_SAFE - 1], [MAX_SAFE, 0]] as const) {
      assert.equal(limitOf(pair(first, second), "monthly-credits").usage, MAX_SAFE, first + " + " + second);
    }
    // The last sum is not a representable double, so the guard must also catch rounded sums.
    for (const [first, second] of [[MAX_SAFE, 1], [1, MAX_SAFE], [MAX_SAFE, 2]] as const) {
      assert.throws(() => pair(first, second), { message: "monthly credits exceed the safe integer range" }, first + " + " + second);
    }
  });

  test("calls that cannot be priced never reach the credit sum, however many there are", () => {
    const report = estimate(termsWith(MAX_SAFE, 4, 2), [
      { method: "one", callsPerMonth: MAX_SAFE },
      { method: "free", callsPerMonth: MAX_SAFE },
      { method: "unpriced", callsPerMonth: MAX_SAFE },
      { method: "paidOnly", callsPerMonth: MAX_SAFE },
      { method: "notListed", callsPerMonth: MAX_SAFE },
    ]);
    assert.deepEqual(report.lines.map((line) => [line.credits, line.basis]), [
      [MAX_SAFE, "published"], [0, "published"], [null, "unknown"], [null, "unavailable"], [null, "unknown"],
    ]);
    const credits = limitOf(report, "monthly-credits");
    assert.deepEqual([credits.usage, credits.headroom, credits.usageIsLowerBound], [MAX_SAFE, 0, true]);
  });

  test("bad call counts are refused for every kind of method, also on zero budgets", () => {
    const bad: unknown[] = [-1, -MAX_SAFE, -Number.MIN_VALUE, 0.5, NaN, Infinity, -Infinity, MAX_SAFE + 1, Number.MAX_VALUE, "1", 1n, null, undefined];
    for (const terms of [termsWith(100, 4, 2), termsWith(0, 0, 0)]) {
      for (const method of [...Object.keys(METHODS), "notListed"]) {
        for (const calls of bad) {
          assert.throws(() => estimate(terms, [looseLine(method, calls)]),
            { message: "calls per month for " + method + " must be a non-negative safe integer" }, method + " " + String(calls));
        }
      }
    }
  });

  test("bad peak rates are refused for every kind of method, also at zero calls", () => {
    const bad: unknown[] = [-1, -Number.MIN_VALUE, NaN, Infinity, -Infinity, "1", 1n, null];
    for (const method of [...Object.keys(METHODS), "notListed"]) {
      for (const peak of bad) {
        for (const calls of [0, 5]) {
          assert.throws(() => estimate(termsWith(100, 4, 2), [{ method: "one", callsPerMonth: 1 }, looseLine(method === "one" ? "another" : method, calls, peak)]),
            /^Error: peak calls per second for \w+ must be finite and non-negative$/, method + " " + String(peak));
        }
      }
    }
  });

  test("a weight that is not a finite number is refused, even at zero calls", () => {
    for (const credits of [NaN, Infinity, -Infinity]) {
      const terms = termsWith(100, 4, 2, { odd: { weight: { kind: "fixed", credits }, rateLimits: ["all"] } });
      for (const callsPerMonth of [0, 1, MAX_SAFE]) {
        assert.throws(() => estimate(terms, [{ method: "odd", callsPerMonth }]),
          { name: "RangeError", message: "Example method odd weight.credits must be finite and non-negative, got " + credits },
          credits + " x " + callsPerMonth);
      }
    }
  });

  test("the largest finite peak keeps usage, headroom and share finite", () => {
    const report = estimate(termsWith(100, 4, 2), [{ method: "one", callsPerMonth: 1, peakCallsPerSecond: Number.MAX_VALUE }]);
    const all = limitOf(report, "all");
    assert.deepEqual([all.usage, all.headroom, all.share, all.exceeded],
      [Number.MAX_VALUE, -Number.MAX_VALUE, Number.MAX_VALUE / 4, true]);
    assert.equal(report.firstLimitHit?.id, "all");
  });

  test("peaks whose sum overflows a double are refused, never reported as usage", () => {
    const peaks = (one: number, ten: number) => estimate(termsWith(100, 4, 2), [
      { method: "one", callsPerMonth: 1, peakCallsPerSecond: one },
      { method: "ten", callsPerMonth: 1, peakCallsPerSecond: ten },
    ]);
    assert.throws(() => peaks(Number.MAX_VALUE, Number.MAX_VALUE),
      { name: "RangeError", message: "peak calls per second for limit all add up past the finite number range" });
    // Two halves add up to the largest double exactly, so they still price.
    const report = peaks(Number.MAX_VALUE / 2, Number.MAX_VALUE / 2);
    assert.deepEqual([limitOf(report, "all").usage, limitOf(report, "all").exceeded], [Number.MAX_VALUE, true]);
    assert.equal(limitOf(report, "monthly-credits").usage, 11, "the credit total is unaffected");
  });

  test("priced and refused estimates leave deeply frozen inputs unchanged", () => {
    const terms = deepFreeze(termsWith(100, 4, 2, structuredClone(METHODS)));
    const good: RpcWorkload = deepFreeze({
      name: "synthetic pins",
      lines: [{ method: "ten", callsPerMonth: 3, peakCallsPerSecond: 1.5 }, { method: "metered", callsPerMonth: 2 }],
    });
    const bad: RpcWorkload = deepFreeze({ name: "synthetic pins", lines: [...good.lines, looseLine("one", NaN)] });
    const before = structuredClone({ terms, good, bad });
    const first = estimateRpcBudget(terms, "Tiny", good);
    assert.throws(() => estimateRpcBudget(terms, "Tiny", bad), /^Error: calls per month for one /);
    assert.deepEqual({ terms, good, bad }, before);
    assert.deepEqual(estimateRpcBudget(terms, "Tiny", good), first, "a second estimate is identical");
  });

  test("editing a report changes neither the workload nor the next estimate", () => {
    const lines: RpcWorkloadLine[] = [{ method: "ten", callsPerMonth: 3, peakCallsPerSecond: 1 }];
    const terms = termsWith(100, 4, 2);
    const report = estimate(terms, lines);
    const expected = structuredClone(report);
    for (const line of report.lines) line.callsPerMonth = 99;
    for (const limit of report.limits) limit.usage = 99;
    report.lines.length = 0;
    assert.deepEqual(lines, [{ method: "ten", callsPerMonth: 3, peakCallsPerSecond: 1 }]);
    assert.deepEqual(estimate(terms, lines), expected);
  });

  test("totals match an independent bigint model for valid workloads", () => {
    // Peaks are whole quarters, so their float sums are exact and the model can count in quarters.
    const entry = fc.record({
      calls: fc.oneof(fc.nat({ max: 50 }), fc.nat({ max: 1_000_000_000_000 })),
      quarters: fc.option(fc.nat({ max: 4_000_000 }), { nil: undefined }),
    });
    const names = [...Object.keys(METHODS), "notListed"];
    const workload = fc.uniqueArray(fc.constantFrom(...names), { minLength: 1 })
      .chain((methods) => fc.tuple(...methods.map((method) => entry.map((numbers) => ({ method, ...numbers })))));
    const limit = fc.oneof(fc.constant(0), fc.nat({ max: 1_000 }), fc.nat({ max: 1_000_000_000 }));
    const weights: Record<string, bigint> = { free: 0n, one: 1n, another: 1n, ten: 10n, metered: 7n };
    const groups: Record<string, readonly string[]> = { all: ["free", "one", "another", "ten"], scan: ["ten", "unpriced"] };
    let exceeded = 0;
    let within = 0;
    fc.assert(fc.property(workload, limit, limit, limit, (entries, monthly, all, scan) => {
      const report = estimate(termsWith(monthly, all, scan), entries.map(({ method, calls, quarters }) =>
        quarters === undefined ? { method, callsPerMonth: calls } : { method, callsPerMonth: calls, peakCallsPerSecond: quarters / 4 }));

      let credits = 0n;
      for (const { method, calls } of entries) credits += (weights[method] ?? 0n) * BigInt(calls);
      const expected: [string, bigint, bigint][] = [["monthly-credits", BigInt(monthly) * 4n, credits * 4n]];
      for (const [id, cap] of [["all", all], ["scan", scan]] as const) {
        let used = 0n;
        for (const { method, quarters } of entries) if (groups[id]?.includes(method)) used += BigInt(quarters ?? 0);
        expected.push([id, BigInt(cap) * 4n, used]);
      }

      assert.deepEqual(report.limits.map((reported) => reported.id), expected.map(([id]) => id));
      for (const [at, [id, cap, used]] of expected.entries()) {
        const actual = report.limits[at];
        assert.ok(actual);
        assert.ok(Number.isFinite(actual.usage) && actual.usage >= 0, id + " usage");
        assert.equal(BigInt(actual.usage * 4), used, id + " usage");
        assert.equal(BigInt(actual.headroom * 4), cap - used, id + " headroom");
        assert.equal(actual.exceeded, used > cap, id + " exceeded");
        assert.equal(actual.share === Infinity, cap === 0n && used > 0n, id + " share is infinite only for a used zero limit");
        assert.ok(actual.share >= 0, id + " share");
        assert.equal(actual.share > 1, actual.exceeded, id + " share agrees with exceeded");
        if (actual.exceeded) exceeded += 1;
        else within += 1;
      }
      const used = report.limits.filter((_, at) => (expected[at]?.[2] ?? 0n) > 0n);
      const largest = Math.max(...used.map((candidate) => candidate.share));
      assert.equal(report.firstLimitHit, used.find((candidate) => candidate.share === largest) ?? null, "first of the largest shares");
    }), { seed: 20261229, numRuns: 400 });
    assert.ok(exceeded > 100 && within > 100, "both outcomes were exercised: " + exceeded + " and " + within);
  });

  test("every published Helius plan prices an idle workload at zero", () => {
    const lines = Object.keys(HELIUS_RPC_TERMS.methods).map((method) => ({ method, callsPerMonth: 0, peakCallsPerSecond: 0 }));
    for (const plan of Object.keys(HELIUS_RPC_TERMS.plans)) {
      const report = estimateRpcBudget(HELIUS_RPC_TERMS, plan, { name: "synthetic idle", lines });
      assert.equal(report.lines.length, lines.length);
      for (const limit of report.limits) {
        assert.deepEqual([limit.usage, limit.headroom, limit.share, limit.usageIsLowerBound], [0, limit.limit, 0, false], plan + " " + limit.id);
      }
      assert.equal(report.firstLimitHit, null, plan);
      assert.deepEqual(report.rateLimitUnpublished, [], plan);
    }
  });
});
