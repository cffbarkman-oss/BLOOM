// Synthetic, offline inputs only: every custom term and workload number below is made up and no provider is called.
// Three contracts: custom method terms are refused by field name, usage that overflows is refused, and the
// provider comparison explains which methods use each plan's limits. Helius numbers come from the dated terms.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  HELIUS_RPC_TERMS,
  compareHeliusRpcPlans,
  estimateRpcBudget,
  explainRpcBudget,
  type RpcBudgetBreakdown,
  type RpcBudgetReport,
  type RpcLimitBreakdown,
  type RpcProviderTerms,
  type RpcWorkload,
  type RpcWorkloadLine,
} from "../src/index.js";
import { summarizeRpcPlanMatrix } from "../src/rpc-plan-matrix.js";

const FIXED = { kind: "fixed", credits: 2 };

/** Synthetic terms with one Tiny plan; `methods` may break the types, as parsed JSON could. */
function termsWith(methods: unknown, requestsPerSecond: unknown = { all: 4, scan: 2 }, monthlyCredits = 100): RpcProviderTerms {
  return {
    provider: "Example",
    checkedOn: "2026-12-29",
    sources: ["synthetic"],
    plans: { Tiny: { usdPerMonth: 0, monthlyCredits, requestsPerSecond } },
    methods,
  } as RpcProviderTerms;
}

function estimate(terms: RpcProviderTerms, lines: readonly RpcWorkloadLine[]): RpcBudgetReport {
  return estimateRpcBudget(terms, "Tiny", { name: "synthetic w40", lines });
}

/** Estimates one call of "odd", whose terms are `method`. */
function odd(method: unknown): RpcBudgetReport {
  return estimate(termsWith({ odd: method }), [{ method: "odd", callsPerMonth: 1, peakCallsPerSecond: 1 }]);
}

function refused(run: () => unknown, name: "TypeError" | "RangeError", message: string): void {
  assert.throws(run, { name, message });
}

function limitOf(breakdown: RpcBudgetBreakdown, id: string): RpcLimitBreakdown {
  const found = breakdown.limits.find((entry) => entry.id === id);
  assert.ok(found, "limit " + id + " is explained");
  return found;
}

function assertDeepFrozen(value: unknown, path: string): void {
  if (typeof value !== "object" || value === null) return;
  assert.ok(Object.isFrozen(value), path + " is frozen");
  for (const [key, nested] of Object.entries(value)) assertDeepFrozen(nested, path + "." + key);
}

describe("custom provider method terms", () => {
  test("negative and non-finite weights are refused for fixed and metered methods", () => {
    for (const kind of ["fixed", "minimum"]) {
      for (const credits of [-1, -0.5, -Number.MIN_VALUE, NaN, Infinity, -Infinity]) {
        refused(() => odd({ weight: { kind, credits, note: "synthetic" }, rateLimits: ["all"] }), "RangeError",
          "Example method odd weight.credits must be finite and non-negative, got " + credits);
      }
      for (const [credits, got] of [["2", "string"], [null, "null"], [undefined, "undefined"], [2n, "bigint"], [[2], "an array"]]) {
        refused(() => odd({ weight: { kind, credits, note: "synthetic" }, rateLimits: ["all"] }), "TypeError",
          "Example method odd weight.credits must be a number, got " + String(got));
      }
    }
  });

  test("a weight with a wrong shape, kind or note is refused", () => {
    for (const [weight, got] of [[undefined, "undefined"], [null, "null"], [2, "number"], [[FIXED], "an array"], [new Date(0), "a non-plain object"]]) {
      refused(() => odd({ weight, rateLimits: ["all"] }), "TypeError", "Example method odd weight must be a plain object, got " + String(got));
    }
    // Before this check a misspelt kind was priced as a metered floor.
    refused(() => odd({ weight: { kind: "Fixed", credits: 1 }, rateLimits: ["all"] }), "RangeError",
      "Example method odd weight.kind must be fixed, minimum or unknown, got Fixed");
    refused(() => odd({ weight: { kind: "fix\ned", credits: 1 }, rateLimits: ["all"] }), "RangeError",
      "Example method odd weight.kind contains a control character");
    for (const [kind, got] of [[undefined, "undefined"], [1, "number"], [["fixed"], "an array"]]) {
      refused(() => odd({ weight: { kind, credits: 1 }, rateLimits: ["all"] }), "TypeError",
        "Example method odd weight.kind must be a string, got " + String(got));
    }
    for (const kind of ["minimum", "unknown"]) {
      refused(() => odd({ weight: { kind, credits: 1 }, rateLimits: ["all"] }), "TypeError",
        "Example method odd weight.note must be a string, got undefined");
    }
  });

  test("malformed rateLimits are refused by index", () => {
    for (const [rateLimits, got] of [[undefined, "undefined"], ["all", "string"], [7, "number"], [new Date(0), "a non-plain object"]]) {
      refused(() => odd({ weight: FIXED, rateLimits }), "TypeError", "Example method odd rateLimits must be an array or null, got " + String(got));
    }
    refused(() => odd({ weight: FIXED, rateLimits: ["all", 7] }), "TypeError", "Example method odd rateLimits[1] must be a string, got number");
    refused(() => odd({ weight: FIXED, rateLimits: ["all", , "scan"] }), "TypeError", "Example method odd rateLimits[1] is a hole in a sparse array");
    refused(() => odd({ weight: FIXED, rateLimits: [""] }), "RangeError", "Example method odd rateLimits[0] is empty or only whitespace");
    refused(() => odd({ weight: FIXED, rateLimits: ["all "] }), "RangeError", "Example method odd rateLimits[0] has leading or trailing whitespace");
    refused(() => odd({ weight: FIXED, rateLimits: ["a\u0000ll"] }), "RangeError", "Example method odd rateLimits[0] contains a control character");
  });

  test("malformed availableOn values are refused by index", () => {
    for (const [availableOn, got] of [[null, "null"], ["Tiny", "string"], [7, "number"]]) {
      refused(() => odd({ weight: FIXED, rateLimits: null, availableOn }), "TypeError",
        "Example method odd availableOn must be an array, got " + String(got));
    }
    refused(() => odd({ weight: FIXED, rateLimits: null, availableOn: ["Tiny", null] }), "TypeError",
      "Example method odd availableOn[1] must be a string, got null");
    refused(() => odd({ weight: FIXED, rateLimits: null, availableOn: [, "Tiny"] }), "TypeError",
      "Example method odd availableOn[0] is a hole in a sparse array");
    refused(() => odd({ weight: FIXED, rateLimits: null, availableOn: [" Tiny"] }), "RangeError",
      "Example method odd availableOn[0] has leading or trailing whitespace");
  });

  test("method entries, method names and plan limit ids are checked too", () => {
    refused(() => odd(null), "TypeError", "Example method odd terms must be a plain object, got null");
    refused(() => odd([]), "TypeError", "Example method odd terms must be a plain object, got an array");
    const good = { weight: FIXED, rateLimits: ["all"] };
    refused(() => estimate(termsWith({ " odd": good }), [{ method: "odd", callsPerMonth: 1 }]), "RangeError",
      "Example method name has leading or trailing whitespace");
    refused(() => estimate(termsWith({ odd: good }, { "all ": 4 }), [{ method: "odd", callsPerMonth: 1 }]), "RangeError",
      "Example plan Tiny requests per second limit id has leading or trailing whitespace");
  });

  test("a broken method is refused even when the workload does not use it", () => {
    const terms = termsWith({
      good: { weight: FIXED, rateLimits: ["all"] },
      unused: { weight: { kind: "fixed", credits: -1 }, rateLimits: ["all"] },
    });
    refused(() => estimate(terms, [{ method: "good", callsPerMonth: 1 }]), "RangeError",
      "Example method unused weight.credits must be finite and non-negative, got -1");
  });

  test("valid edge terms still price: zero and fractional weights, null and empty limits", () => {
    const report = estimate(termsWith({
      zero: { weight: { kind: "fixed", credits: 0 }, rateLimits: [] },
      half: { weight: { kind: "fixed", credits: 0.5 }, rateLimits: ["all"], availableOn: ["Tiny", "Unlisted"] },
      gap: { weight: { kind: "unknown", note: "synthetic gap" }, rateLimits: null },
      retired: { weight: FIXED, rateLimits: ["all"], availableOn: [] },
    }), [
      { method: "zero", callsPerMonth: 9, peakCallsPerSecond: 3 },
      { method: "half", callsPerMonth: 4, peakCallsPerSecond: 1 },
      { method: "gap", callsPerMonth: 1 },
      { method: "retired", callsPerMonth: 1, peakCallsPerSecond: 100 },
    ]);
    assert.deepEqual(report.lines.map((line) => [line.credits, line.basis]),
      [[0, "published"], [2, "published"], [null, "unknown"], [null, "unavailable"]]);
    assert.equal(report.lines[3]?.detail, "not offered on Tiny; available on no plan");
    assert.deepEqual(report.limits.map((limit) => limit.usage), [2, 1, 0]);
    assert.deepEqual(report.rateLimitUnpublished, [], "an empty list states that no per-second limit applies");
  });

  test("a rate limit the plan does not publish is reported as unpublished, not dropped", () => {
    const terms = termsWith({ odd: { weight: FIXED, rateLimits: ["all", "burst"] } });
    const report = estimate(terms, [{ method: "odd", callsPerMonth: 1, peakCallsPerSecond: 3 }]);
    assert.equal(report.limits.find((limit) => limit.id === "all")?.usage, 3);
    assert.deepEqual(report.rateLimitUnpublished, ["odd"]);
    assert.equal(report.firstLimitHitIsUncertain, true);
    const idle = estimate(terms, [{ method: "odd", callsPerMonth: 1, peakCallsPerSecond: 0 }]);
    assert.deepEqual(idle.rateLimitUnpublished, []);
  });

  test("each term is read once, so a getter cannot swap a checked weight", () => {
    let reads = 0;
    const weight = {
      kind: "fixed",
      get credits(): number {
        reads += 1;
        return reads === 1 ? 2 : NaN;
      },
    };
    const report = odd({ weight, rateLimits: ["all"] });
    assert.equal(reads, 1);
    assert.equal(report.lines[0]?.credits, 2);
  });

  test("arbitrary method terms are refused by name or give finite usage", () => {
    const number = fc.oneof(fc.nat({ max: 100 }), fc.double(), fc.anything());
    const names = fc.oneof(fc.constant(null), fc.array(fc.oneof(fc.constantFrom("all", "scan", "Tiny", " all", ""), fc.anything()), { maxLength: 3 }), fc.anything());
    const weight = fc.oneof(
      fc.record({ kind: fc.constantFrom("fixed", "minimum", "unknown", "typo"), credits: number, note: fc.constant("synthetic") }),
      fc.anything(),
    );
    const method = fc.oneof(
      fc.record({ weight: fc.constant(FIXED), rateLimits: fc.constantFrom(["all"], ["scan", "all"], null) }),
      fc.record({ weight, rateLimits: names, availableOn: names }, { requiredKeys: ["weight", "rateLimits"] }),
    );
    let priced = 0;
    let stopped = 0;
    fc.assert(fc.property(method, (given) => {
      let report: RpcBudgetReport;
      try {
        report = odd(given);
      } catch (error) {
        assert.ok(error instanceof Error);
        assert.match(error.message, /^(?:Example method odd |credits for odd |workload usage of limit )/);
        stopped += 1;
        return;
      }
      priced += 1;
      for (const limit of report.limits) {
        for (const value of [limit.usage, limit.headroom, limit.share]) assert.ok(Number.isFinite(value), limit.id);
        assert.ok(limit.usage >= 0, limit.id);
      }
    }), { seed: 20261229, numRuns: 500 });
    assert.ok(priced > 50 && stopped > 50, "both outcomes were exercised: " + priced + " and " + stopped);
  });

  test("published Helius terms pass the checks unchanged", () => {
    // JSON text, because structuredClone would change the prototype of the methods table.
    const before = JSON.stringify(HELIUS_RPC_TERMS);
    const lines = Object.keys(HELIUS_RPC_TERMS.methods).map((method) => ({ method, callsPerMonth: 1, peakCallsPerSecond: 0 }));
    for (const plan of Object.keys(HELIUS_RPC_TERMS.plans)) {
      const report = estimateRpcBudget(HELIUS_RPC_TERMS, plan, { name: "synthetic all methods", lines });
      assert.deepEqual(report.unknownMethods, [], plan);
      assert.deepEqual(report.unavailableMethods, plan === "Free" ? ["getTransfersByAddress"] : [], plan);
      for (const line of report.lines) line.rateLimits?.push("edited");
    }
    assert.equal(JSON.stringify(HELIUS_RPC_TERMS), before);
  });
});

describe("usage that overflows", () => {
  const methods = { a: { weight: FIXED, rateLimits: ["all"] }, b: { weight: FIXED, rateLimits: ["all"] } };

  test("peaks that add up past the largest double are refused with the limit named", () => {
    const lines = (peak: number) => ["a", "b"].map((method) => ({ method, callsPerMonth: 1, peakCallsPerSecond: peak }));
    refused(() => estimate(termsWith(methods), lines(Number.MAX_VALUE)), "RangeError",
      "peak calls per second for limit all add up past the finite number range");
    // A method that the plan does not offer adds no peak, so nothing overflows here.
    const report = estimate(termsWith({ ...methods, b: { ...methods.b, availableOn: ["Unlisted"] } }), lines(Number.MAX_VALUE));
    assert.equal(report.limits[1]?.usage, Number.MAX_VALUE);
  });

  test("the comparison and the plan matrix refuse the same overflow", () => {
    const workload: RpcWorkload = {
      name: "synthetic overflow",
      lines: ["getSlot", "getBalance"].map((method) => ({ method, callsPerMonth: 1, peakCallsPerSecond: Number.MAX_VALUE })),
    };
    const message = "peak calls per second for limit rpc add up past the finite number range";
    refused(() => compareHeliusRpcPlans(workload), "RangeError", message);
    refused(() => summarizeRpcPlanMatrix([{ workload, mainnetStreaming: false }]), "RangeError", message);
  });

  test("a finite usage whose share overflows is refused; a zero limit keeps its infinite share", () => {
    const line = [{ method: "a", callsPerMonth: 1, peakCallsPerSecond: Number.MAX_VALUE }];
    refused(() => estimate(termsWith(methods, { all: 0.5 }), line), "RangeError",
      "workload usage of limit all is too many times the limit for a finite share");
    refused(() => estimate(termsWith(methods, { all: 4 }, Number.MIN_VALUE), [{ method: "a", callsPerMonth: 1 }]), "RangeError",
      "workload usage of limit monthly-credits is too many times the limit for a finite share");
    assert.equal(estimate(termsWith(methods, { all: 0 }), line).limits[1]?.share, Infinity);
  });
});

/** Synthetic workload: account reads lead by calls, program scans lead by credits. */
const MIXED: RpcWorkload = {
  name: "synthetic mixed workload",
  lines: [
    { method: "getMultipleAccounts", callsPerMonth: 300_000, peakCallsPerSecond: 6 },
    { method: "getProgramAccounts", callsPerMonth: 60_000, peakCallsPerSecond: 2 },
    { method: "getAsset", callsPerMonth: 10_000, peakCallsPerSecond: 1 },
    { method: "getTransfersByAddress", callsPerMonth: 4_000, peakCallsPerSecond: 1 },
    { method: "getHealth", callsPerMonth: 0, peakCallsPerSecond: 0 },
  ],
};

describe("provider comparison breakdown", () => {
  test("each plan ranks its largest consumers and lists unavailable methods apart", () => {
    const comparison = compareHeliusRpcPlans(MIXED);
    const rows = comparison.options.map(({ plan, breakdown }) => {
      const credits = limitOf(breakdown, "monthly-credits");
      return [plan, credits.usage, credits.methods.map((entry) => [entry.method, entry.usage, entry.shareOfLimit]), breakdown.unavailableMethods];
    });
    // 60,000 scans at ten credits outweigh 300,000 reads at one credit.
    const paid = (limit: number) => [
      ["getProgramAccounts", 600_000, 600_000 / limit],
      ["getMultipleAccounts", 300_000, 300_000 / limit],
      ["getAsset", 100_000, 100_000 / limit],
      ["getTransfersByAddress", 40_000, 40_000 / limit],
    ];
    const unavailable = [{
      method: "getTransfersByAddress",
      callsPerMonth: 4_000,
      detail: "not offered on Free; available on Developer, Business, Professional",
    }];
    assert.deepEqual(rows, [
      ["Free", 1_000_000, paid(1_000_000).slice(0, 3), unavailable],
      ["Developer", 1_040_000, paid(10_000_000), []],
      ["Business", 1_040_000, paid(100_000_000), []],
      ["Professional", 1_040_000, paid(200_000_000), []],
    ]);
  });

  test("per-second limits rank methods by peak, and each limit counts only its own methods", () => {
    const [free] = compareHeliusRpcPlans(MIXED).options;
    assert.ok(free);
    const { breakdown } = free;
    assert.equal(breakdown.plan, "Free");
    assert.deepEqual(breakdown.limits.map((limit) => limit.id), free.budget.limits.map((limit) => limit.id));
    const rows = (id: string) => limitOf(breakdown, id).methods.map((entry) => [entry.method, entry.usage, entry.shareOfUsage, entry.shareOfLimit]);
    assert.deepEqual(rows("rpc"), [["getMultipleAccounts", 6, 0.75, 0.6], ["getProgramAccounts", 2, 0.25, 0.2]]);
    assert.deepEqual(rows("getProgramAccounts"), [["getProgramAccounts", 2, 1, 0.4]]);
    assert.deepEqual(rows("das"), [["getAsset", 1, 1, 0.5]]);
    assert.deepEqual(rows("sendTransaction"), []);
    assert.equal(limitOf(breakdown, "rpc").orderIsUncertain, false);
  });

  test("a method with no published per-second limit is unknown for every per-second limit", () => {
    const developer = compareHeliusRpcPlans(MIXED).options[1];
    assert.ok(developer);
    for (const limit of developer.breakdown.limits) {
      const perSecond = limit.unit === "requests/second";
      assert.deepEqual(limit.unknownUsage, perSecond ? ["getTransfersByAddress"] : [], limit.id);
      assert.equal(limit.orderIsUncertain, perSecond, limit.id);
    }
  });

  test("unknown, metered and missing usage is named, never ranked as zero", () => {
    const [free] = compareHeliusRpcPlans({
      name: "synthetic gaps",
      lines: [
        { method: "getSlot", callsPerMonth: 10 },
        { method: "notAHeliusMethod", callsPerMonth: 5, peakCallsPerSecond: 0 },
        { method: "getTransactionsForAddress", callsPerMonth: 3, peakCallsPerSecond: 1 },
        { method: "alsoNotListed", callsPerMonth: 0 },
      ],
    }).options;
    assert.ok(free);
    const credits = limitOf(free.breakdown, "monthly-credits");
    assert.deepEqual(credits.methods.map((entry) => [entry.method, entry.usage, entry.usageIsLowerBound]),
      [["getTransactionsForAddress", 30, true], ["getSlot", 10, false]]);
    assert.deepEqual(credits.unknownUsage, ["notAHeliusMethod"]);
    assert.equal(credits.orderIsUncertain, true);
    assert.deepEqual(limitOf(free.breakdown, "rpc").methods, []);
    assert.deepEqual(limitOf(free.breakdown, "rpc").unknownUsage, ["getSlot", "getTransactionsForAddress"]);
    assert.deepEqual(limitOf(free.breakdown, "das").unknownUsage, ["getTransactionsForAddress"]);
    assert.deepEqual(free.breakdown.unavailableMethods, [], "an unlisted method is unknown, not unavailable");
  });

  test("a metered floor alone makes the order uncertain", () => {
    const [free] = compareHeliusRpcPlans({
      name: "synthetic floor",
      lines: [{ method: "getTransactionsForAddress", callsPerMonth: 3, peakCallsPerSecond: 0 }],
    }).options;
    assert.ok(free);
    assert.deepEqual(free.breakdown.limits.map((limit) => limit.orderIsUncertain), [true, false, false, false, false, false]);
  });

  test("equal usage keeps workload order, and an idle workload lists nothing", () => {
    const methods = ["getSlot", "getBalance", "getBlock"];
    for (const order of [methods, [...methods].reverse()]) {
      const [free] = compareHeliusRpcPlans({ name: "synthetic tie", lines: order.map((method) => ({ method, callsPerMonth: 7, peakCallsPerSecond: 1 })) }).options;
      assert.ok(free);
      assert.deepEqual(limitOf(free.breakdown, "monthly-credits").methods.map((entry) => entry.method), order);
    }
    const [idle] = compareHeliusRpcPlans({ name: "synthetic idle", lines: methods.map((method) => ({ method, callsPerMonth: 0 })) }).options;
    assert.ok(idle);
    for (const limit of idle.breakdown.limits) assert.deepEqual([limit.methods, limit.unknownUsage, limit.orderIsUncertain], [[], [], false], limit.id);
  });

  test("any use of a zero limit is an infinite share of it", () => {
    const report = estimate(termsWith({ odd: { weight: FIXED, rateLimits: ["all"] } }, { all: 0 }, 0),
      [{ method: "odd", callsPerMonth: 1, peakCallsPerSecond: 1 }]);
    for (const limit of explainRpcBudget(report).limits) {
      assert.deepEqual(limit.methods.map((entry) => [entry.shareOfUsage, entry.shareOfLimit]), [[1, Infinity]], limit.id);
    }
  });

  test("a metered method's peak rate is exact even though its credits are a floor", () => {
    const report = estimate(termsWith({ odd: { weight: { kind: "minimum", credits: 3, note: "synthetic floor" }, rateLimits: ["all"] } }),
      [{ method: "odd", callsPerMonth: 2, peakCallsPerSecond: 1 }]);
    assert.deepEqual(explainRpcBudget(report).limits.map((limit) => [limit.id, limit.methods[0]?.usageIsLowerBound, limit.orderIsUncertain]),
      [["monthly-credits", true, true], ["all", false, false], ["scan", undefined, false]]);
  });

  test("the breakdown is deeply frozen and shares nothing with the report or the workload", () => {
    const workload = structuredClone(MIXED);
    const comparison = compareHeliusRpcPlans(workload);
    assert.deepEqual(workload, MIXED);
    const expected = structuredClone(comparison.options.map((option) => option.breakdown));
    for (const option of comparison.options) {
      assertDeepFrozen(option.breakdown, option.plan);
      assert.throws(() => (option.breakdown.limits as RpcLimitBreakdown[]).push(option.breakdown.limits[0]!), TypeError);
      for (const line of option.budget.lines) line.method = "edited";
      for (const limit of option.budget.limits) limit.usage = 0;
      option.budget.lines.length = 0;
    }
    assert.deepEqual(comparison.options.map((option) => option.breakdown), expected);
  });

  test("the paid-plan matrix carries the same breakdown as the comparison", () => {
    const [summary] = summarizeRpcPlanMatrix([{ workload: MIXED, mainnetStreaming: false }]).scenarios;
    assert.ok(summary);
    const { options } = compareHeliusRpcPlans(MIXED);
    assert.equal(summary.ranking.length, 3);
    for (const ranked of summary.ranking) {
      assert.deepEqual(ranked.breakdown, options.find((option) => option.plan === ranked.plan)?.breakdown, ranked.plan);
    }
  });

  test("rows add up to the reported usage of every limit", () => {
    const names = [...Object.keys(HELIUS_RPC_TERMS.methods), "notListed"];
    const workload = fc.uniqueArray(fc.constantFrom(...names), { minLength: 1, maxLength: 8 }).chain((methods) => fc.tuple(
      ...methods.map((method) => fc.record({
        method: fc.constant(method),
        callsPerMonth: fc.nat({ max: 1_000_000_000 }),
        // Whole numbers keep the sums exact.
        peakCallsPerSecond: fc.option(fc.nat({ max: 1_000 }), { nil: undefined }),
      }))));
    fc.assert(fc.property(workload, (lines) => {
      for (const { plan, budget, breakdown } of compareHeliusRpcPlans({ name: "synthetic random", lines }).options) {
        assert.deepEqual(breakdown.unavailableMethods.map((entry) => entry.method), budget.unavailableMethods, plan);
        for (const [at, limit] of breakdown.limits.entries()) {
          const reported = budget.limits[at];
          assert.ok(reported);
          assert.deepEqual([limit.id, limit.unit, limit.limit, limit.usage], [reported.id, reported.unit, reported.limit, reported.usage]);
          assert.equal(limit.methods.reduce((sum, entry) => sum + entry.usage, 0), reported.usage, plan + " " + limit.id);
          const usages = limit.methods.map((entry) => entry.usage);
          assert.deepEqual(usages, [...usages].sort((a, b) => b - a), "largest first");
          const listed = [...limit.methods.map((entry) => entry.method), ...limit.unknownUsage];
          for (const method of listed) assert.ok(!budget.unavailableMethods.includes(method), method + " is not offered on " + plan);
          assert.equal(listed.filter((method, position) => listed.indexOf(method) !== position).length, 0, "no method twice");
          // A limit that the report calls exact, with every method offered, has no unknown usage behind it.
          if (limit.unit === "credits/month" && !reported.usageIsLowerBound) assert.equal(limit.orderIsUncertain, false);
        }
      }
    }), { seed: 20261230, numRuns: 200 });
  });
});
