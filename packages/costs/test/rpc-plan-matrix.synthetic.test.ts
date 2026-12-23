// Synthetic, offline inputs only. Every workload below is made up; no provider is called.
// The expected dollars are worked out by hand from the published snapshot in costs.ts:
// Developer $49 with 10M credits, Business $499 with 100M, Professional $999 with 200M,
// and $5 per million additional credits, which is $1 per 200,000 credits, rounded up.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { HELIUS_PLANS, monthlyCost } from "../src/costs.js";
import type { RpcWorkload, RpcWorkloadLine } from "../src/rpc-budget.js";
import {
  summarizeRpcPlanMatrix,
  type RpcPlanOption,
  type RpcPlanScenario,
  type RpcPlanScenarioSummary,
} from "../src/rpc-plan-matrix.js";

function scenario(name: string, lines: RpcWorkloadLine[], mainnetStreaming = false): RpcPlanScenario {
  return { workload: { name, lines }, mainnetStreaming };
}

function only(input: RpcPlanScenario): RpcPlanScenarioSummary {
  const matrix = summarizeRpcPlanMatrix([input]);
  assert.equal(matrix.scenarios.length, 1);
  return matrix.scenarios[0];
}

/** plan:total pairs in rank order, so one assertion pins both order and price. */
function order(summary: RpcPlanScenarioSummary): string[] {
  return summary.ranking.map((option) => option.plan + ":" + option.totalUsdPerMonth);
}

function option(summary: RpcPlanScenarioSummary, plan: string): RpcPlanOption {
  const found = summary.ranking.find((candidate) => candidate.plan === plan);
  assert.ok(found, "no option for " + plan);
  return found;
}

/** Passes values the types forbid, as parsed JSON could. */
function summarize(value: unknown): unknown {
  return summarizeRpcPlanMatrix(value as RpcPlanScenario[]);
}

function refused(run: () => unknown, kind: typeof Error, message: RegExp): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof kind, "expected " + kind.name + ", got " + String(error));
    assert.match(error.message, message);
    return true;
  });
}

test("zero workload ranks plans by base price with no overage", () => {
  const summary = only(scenario("idle", [{ method: "getSlot", callsPerMonth: 0, peakCallsPerSecond: 0 }]));
  assert.deepEqual(order(summary), ["Developer:49", "Business:499", "Professional:999"]);
  assert.deepEqual(summary.ranking.map((entry) => entry.rank), [1, 2, 3]);
  for (const entry of summary.ranking) {
    assert.equal(entry.credits, 0);
    assert.equal(entry.overageCredits, 0);
    assert.equal(entry.overageUsd, 0);
    assert.equal(entry.rateLimits, "within");
    assert.equal(entry.firstLimitHit, null);
  }
  assert.equal(summary.cheapest, "Developer");
  assert.equal(summary.cheapestWithinLimits, "Developer");
  assert.equal(summary.monthlyCostRpcUsd, 49);
  assert.equal(summary.rankingIsUncertain, false);
});

test("one credit over the allocation costs one whole dollar", () => {
  const at = (calls: number) =>
    option(only(scenario("edge", [{ method: "getSlot", callsPerMonth: calls, peakCallsPerSecond: 1 }])), "Developer");
  assert.deepEqual([at(10_000_000).overageCredits, at(10_000_000).totalUsdPerMonth], [0, 49]);
  assert.deepEqual([at(10_000_001).overageCredits, at(10_000_001).overageUsd, at(10_000_001).totalUsdPerMonth], [1, 1, 50]);
  assert.equal(at(10_200_000).overageUsd, 1);
  assert.equal(at(10_200_001).overageUsd, 2);
});

test("method weights count: getProgramAccounts costs ten credits per call", () => {
  const summary = only(scenario("weighted", [
    { method: "getProgramAccounts", callsPerMonth: 1_100_000, peakCallsPerSecond: 1 },
    { method: "getBalance", callsPerMonth: 7, peakCallsPerSecond: 1 },
  ]));
  const developer = option(summary, "Developer");
  assert.equal(developer.credits, 11_000_007);
  assert.equal(developer.overageCredits, 1_000_007);
  // 1,000,007 / 200,000 = 5.000035, rounded up to 6.
  assert.equal(developer.overageUsd, 6);
  assert.equal(developer.totalUsdPerMonth, 55);
  assert.equal(summary.monthlyCostRpcUsd, 55);
});

test("an equal bill goes to the plan with the larger allocation", () => {
  // 99.9M credits: Developer pays 49 + ceil(89.9M / 200k) = 49 + 450 = 499, the Business base price.
  const summary = only(scenario("tie", [{ method: "getSlot", callsPerMonth: 99_900_000, peakCallsPerSecond: 1 }]));
  assert.deepEqual(order(summary), ["Business:499", "Developer:499", "Professional:999"]);
  assert.equal(summary.cheapest, "Business");
  assert.equal(option(summary, "Developer").overageUsd, 450);
  assert.equal(option(summary, "Business").overageCredits, 0);
  // monthlyCost picks Developer here, at the same price, so the cross-check compares dollars.
  assert.equal(summary.monthlyCostRpcUsd, 499);
  // One dollar cheaper on Developer just below the tie.
  const below = only(scenario("below", [{ method: "getSlot", callsPerMonth: 99_800_000, peakCallsPerSecond: 1 }]));
  assert.deepEqual(order(below), ["Developer:498", "Business:499", "Professional:999"]);
});

test("high overage ties all three plans and reports each exposure", () => {
  // 30M getProgramAccounts calls are 300M credits, past every allocation.
  const summary = only(scenario("heavy", [{ method: "getProgramAccounts", callsPerMonth: 30_000_000, peakCallsPerSecond: 20 }]));
  assert.deepEqual(order(summary), ["Professional:1499", "Business:1499", "Developer:1499"]);
  assert.deepEqual(summary.ranking.map((entry) => [entry.overageCredits, entry.overageUsd]), [
    [100_000_000, 500],
    [200_000_000, 1_000],
    [290_000_000, 1_450],
  ]);
  assert.equal(summary.monthlyCostRpcUsd, 1_499);
  for (const entry of summary.ranking) assert.equal(entry.firstLimitHit, "monthly-credits");
});

test("mainnet streaming rules out Developer but keeps its rank", () => {
  const summary = only(scenario("stream", [{ method: "getSlot", callsPerMonth: 1_000, peakCallsPerSecond: 1 }], true));
  assert.deepEqual(order(summary), ["Developer:49", "Business:499", "Professional:999"]);
  assert.deepEqual(summary.ranking.map((entry) => entry.meetsStreaming), [false, true, true]);
  assert.equal(summary.cheapest, "Developer");
  assert.equal(summary.cheapestWithinLimits, "Business");
  assert.equal(summary.monthlyCostRpcUsd, 499);
  assert.equal(summary.mainnetStreaming, true);
});

test("a peak past the Developer RPC limit moves the usable pick", () => {
  const summary = only(scenario("burst", [
    { method: "getSlot", callsPerMonth: 1_000, peakCallsPerSecond: 51 },
    { method: "getAsset", callsPerMonth: 10, peakCallsPerSecond: 11 },
  ]));
  assert.deepEqual(option(summary, "Developer").rateLimitsExceeded, ["rpc", "das"]);
  assert.equal(option(summary, "Developer").rateLimits, "exceeded");
  assert.equal(option(summary, "Business").rateLimits, "within");
  assert.equal(summary.cheapest, "Developer");
  assert.equal(summary.cheapestWithinLimits, "Business");
  // Exactly at the limit is not past it.
  const atLimit = only(scenario("at", [{ method: "getSlot", callsPerMonth: 1_000, peakCallsPerSecond: 50 }]));
  assert.equal(option(atLimit, "Developer").rateLimits, "within");
});

test("unknown usage is never within limits or a firm ranking", () => {
  const noPeak = only(scenario("no peak", [{ method: "getSlot", callsPerMonth: 1_000 }]));
  assert.deepEqual(noPeak.ranking.map((entry) => entry.rateLimits), ["unknown", "unknown", "unknown"]);
  assert.equal(noPeak.cheapestWithinLimits, null);
  assert.equal(noPeak.rankingIsUncertain, false);

  const unlisted = only(scenario("unlisted", [
    { method: "getSlot", callsPerMonth: 5_000, peakCallsPerSecond: 1 },
    { method: "madeUpMethod", callsPerMonth: 3, peakCallsPerSecond: 0 },
  ]));
  assert.deepEqual(unlisted.unknownMethods, ["madeUpMethod"]);
  assert.equal(unlisted.rankingIsUncertain, true);
  assert.equal(option(unlisted, "Developer").credits, 5_000);
  assert.equal(option(unlisted, "Developer").totalIsLowerBound, true);

  // Metered from a floor and with no published per-second limit: lower bound and unknown.
  const metered = only(scenario("metered", [{ method: "getTransactionsForAddress", callsPerMonth: 100, peakCallsPerSecond: 1 }]));
  assert.equal(option(metered, "Business").credits, 1_000);
  assert.equal(option(metered, "Business").creditsIsLowerBound, true);
  assert.equal(option(metered, "Business").rateLimits, "unknown");
  assert.equal(metered.rankingIsUncertain, true);
});

test("malformed scenario lists are refused by name", () => {
  const good = scenario("good", [{ method: "getSlot", callsPerMonth: 1, peakCallsPerSecond: 1 }]);
  refused(() => summarize("nope"), TypeError, /^scenarios must be an array, got string$/);
  refused(() => summarize([]), Error, /^no scenarios to compare$/);
  refused(() => summarize([good, , good]), TypeError, /^scenarios\[1\] is a hole in a sparse array$/);
  refused(() => summarize([good, good]), Error, /^scenario good is listed twice$/);
  refused(() => summarize([null]), TypeError, /^scenarios\[0\] must be a plain object, got null$/);
  refused(() => summarize([{ workload: good.workload, mainnetStreaming: "yes" }]), TypeError,
    /^scenarios\[0\]\.mainnetStreaming must be a boolean, got string$/);
  refused(() => summarize([{ workload: [], mainnetStreaming: false }]), TypeError,
    /^scenarios\[0\]\.workload must be a plain object, got an array$/);
  refused(() => summarize([{ workload: { name: "x", lines: "getSlot" }, mainnetStreaming: false }]), TypeError,
    /^scenarios\[0\]\.workload\.lines must be an array, got string$/);
});

test("negative, fractional and non-finite workloads are refused", () => {
  const line = (fields: Record<string, unknown>) =>
    () => summarize([{ workload: { name: "bad", lines: [{ method: "getSlot", ...fields }] }, mainnetStreaming: false }]);
  refused(line({ callsPerMonth: -1 }), Error, /^calls per month for getSlot must be a non-negative safe integer$/);
  refused(line({ callsPerMonth: 1.5 }), Error, /non-negative safe integer/);
  refused(line({ callsPerMonth: Number.NaN }), Error, /non-negative safe integer/);
  refused(line({ callsPerMonth: 2 ** 53 }), Error, /non-negative safe integer/);
  refused(line({ callsPerMonth: 1, peakCallsPerSecond: -0.5 }), Error, /^peak calls per second for getSlot must be finite/);
  refused(line({ callsPerMonth: 1, peakCallsPerSecond: Number.POSITIVE_INFINITY }), Error, /must be finite/);
  // A refusal in a later scenario returns nothing, not the scenarios before it.
  const good = scenario("good", [{ method: "getSlot", callsPerMonth: 1, peakCallsPerSecond: 1 }]);
  refused(() => summarize([good, { workload: { name: "bad", lines: [] }, mainnetStreaming: false }]), Error, /^workload has no lines$/);
});

test("each scenario field is read once, so getters cannot swap it", () => {
  let reads = 0;
  const lines: RpcWorkloadLine[] = [{ method: "getSlot", callsPerMonth: 1, peakCallsPerSecond: 1 }];
  const workload = {
    name: "flip",
    get lines(): RpcWorkloadLine[] {
      reads += 1;
      // Valid on the first read, negative on any later one.
      return reads === 1 ? lines : [{ method: "getSlot", callsPerMonth: -1 }];
    },
  } as RpcWorkload;
  const summary = only({ workload, mainnetStreaming: false });
  assert.equal(reads, 1);
  assert.deepEqual(summary.ranking.map((entry) => entry.credits), [1, 1, 1]);
});

test("output is deterministic, keeps input order and leaves input untouched", () => {
  const input = [
    scenario("b-second", [{ method: "getSlot", callsPerMonth: 150_000_000, peakCallsPerSecond: 10 }]),
    scenario("a-first", [{ method: "getSlot", callsPerMonth: 0, peakCallsPerSecond: 0 }], true),
  ];
  const before = structuredClone(input);
  const first = summarizeRpcPlanMatrix(input);
  const second = summarizeRpcPlanMatrix(input);
  assert.deepEqual(first, second);
  assert.deepEqual(input, before);
  assert.deepEqual(first.scenarios.map((entry) => entry.scenario), ["b-second", "a-first"]);
  // 150M credits: Business 499 + 250 = 749; Developer 49 + 700 = 749; Professional 999.
  assert.deepEqual(order(first.scenarios[0]), ["Business:749", "Developer:749", "Professional:999"]);
  assert.deepEqual(order(first.scenarios[1]), ["Developer:49", "Business:499", "Professional:999"]);
  assert.equal(first.provider, "Helius");
  assert.equal(first.termsCheckedOn, "2026-12-15");
  assert.equal(first.usdPerMillionAdditionalCredits, 5);
});

test("plan prices match the HELIUS_PLANS snapshot", () => {
  const summary = only(scenario("prices", [{ method: "getSlot", callsPerMonth: 0, peakCallsPerSecond: 0 }]));
  for (const entry of summary.ranking) {
    const plan = HELIUS_PLANS[entry.plan];
    assert.equal(entry.baseUsdPerMonth, plan.usdPerMonth);
    assert.equal(entry.includedCredits, plan.includedCredits);
    assert.equal(entry.grpc, plan.grpc);
  }
});

/** An independent oracle: price each plan by its own formula and sort by the same rule. */
function oracle(credits: number, streaming: boolean): { order: string[]; capableUsd: number } {
  const priced = Object.entries(HELIUS_PLANS).map(([plan, terms]) => ({
    plan,
    total: terms.usdPerMonth + Math.ceil(Math.max(0, credits - terms.includedCredits) / 200_000),
    included: terms.includedCredits,
    capable: !streaming || terms.grpc === "devnet+mainnet",
  }));
  priced.sort((a, b) => a.total - b.total || b.included - a.included);
  const capable = priced.find((entry) => entry.capable);
  assert.ok(capable);
  return { order: priced.map((entry) => entry.plan + ":" + entry.total), capableUsd: capable.total };
}

test("ranking and totals agree with an oracle and monthlyCost", () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 2 ** 40 }), fc.integer({ min: 0, max: 2 ** 36 }), fc.boolean(), (slot, pga, streaming) => {
      const summary = only(scenario("random", [
        { method: "getSlot", callsPerMonth: slot, peakCallsPerSecond: 1 },
        { method: "getProgramAccounts", callsPerMonth: pga, peakCallsPerSecond: 1 },
      ], streaming));
      const credits = slot + pga * 10;
      const expected = oracle(credits, streaming);
      assert.deepEqual(order(summary), expected.order);
      assert.equal(summary.monthlyCostRpcUsd, expected.capableUsd);
      const rpc = monthlyCost({
        traders: 0, signaturesPerTraderPerDay: 0, rpcCallsPerMonth: credits,
        senderTpsPeak: 0, streaming, walletVendor: "paraFree",
      }).lines.find((line) => line.name === "rpc");
      assert.equal(summary.monthlyCostRpcUsd, rpc?.usdPerMonth);
      for (const entry of summary.ranking) {
        assert.ok(Number.isSafeInteger(entry.totalUsdPerMonth));
        assert.equal(entry.overageCredits, Math.max(0, credits - entry.includedCredits));
      }
    }),
    { seed: 20261221, numRuns: 300 },
  );
});
