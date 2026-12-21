// Synthetic, offline profiles and workloads only: no provider is called, and every usage number is made up.
// Prices come from the dated terms in costs.ts and rpc-budget.ts; the expected totals are worked out by hand in comments.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HELIUS_PLANS,
  compareHeliusRpcPlans,
  compareStackProfiles,
  monthlyCost,
  type Profile,
  type RpcPlanComparison,
  type RpcPlanOption,
  type RpcWorkload,
} from "../src/index.js";

function profile(overrides: Partial<Profile> = {}): Profile {
  return {
    traders: 1_000,
    signaturesPerTraderPerDay: 20,
    rpcCallsPerMonth: 5_000_000,
    senderTpsPeak: 0,
    streaming: false,
    walletVendor: "paraFree",
    ...overrides,
  };
}

function option(comparison: RpcPlanComparison, plan: string): RpcPlanOption {
  const found = comparison.options.find((candidate) => candidate.plan === plan);
  assert.ok(found, "plan " + plan + " is compared");
  return found;
}

function getSlot(callsPerMonth: number, peakCallsPerSecond = 1): RpcWorkload {
  return { name: "synthetic slot polling", lines: [{ method: "getSlot", callsPerMonth, peakCallsPerSecond }] };
}

test("a stack with zero traffic still pays for Developer and the hosting estimate", () => {
  const comparison = compareStackProfiles([
    { label: "idle", profile: profile({ traders: 0, signaturesPerTraderPerDay: 0, rpcCallsPerMonth: 0 }) },
  ]);
  const [idle] = comparison.scenarios;
  // rpc 49 published (Developer), wallets 0 published (paraFree), hosting 150 estimate.
  assert.equal(idle.heliusPlan, "Developer");
  assert.equal(idle.publishedUsd, 49);
  assert.equal(idle.estimatedUsd, 150);
  assert.equal(idle.knownCents, 19_900);
  assert.equal(idle.totalUsd, 199);
  assert.equal(idle.rank, 1);
  assert.equal(idle.tiedWithPrevious, false);
  assert.equal(idle.usdAboveCheapest, 0);
  assert.deepEqual(idle.unavailableLines, []);
  assert.equal(comparison.cheapest, "idle");
  assert.equal(comparison.rankingHasLowerBounds, false);
});

test("stack ranking is cheapest first and reports the gap to the cheapest scenario", () => {
  const comparison = compareStackProfiles([
    { label: "sender 5 tps", profile: profile({ senderTpsPeak: 5 }) },
    { label: "base", profile: profile() },
    { label: "sender 20 tps", profile: profile({ senderTpsPeak: 20 }) },
  ]);
  // base 199; plus the 249 tier = 448; plus the 749 tier = 948.
  assert.deepEqual(comparison.scenarios.map((s) => [s.label, s.rank, s.inputPosition, s.totalUsd, s.usdAboveCheapest]), [
    ["base", 1, 1, 199, 0],
    ["sender 5 tps", 2, 0, 448, 249],
    ["sender 20 tps", 3, 2, 948, 749],
  ]);
  assert.equal(comparison.cheapest, "base");
});

test("the Developer to Business crossover at 100M calls ties on cost but keeps each basis apart", () => {
  const comparison = compareStackProfiles([
    // 49 + ceil(89,999,999 / 200,000) = 49 + 450 = 499, an estimate since extra credits are bought.
    { label: "developer plus credits", profile: profile({ rpcCallsPerMonth: 99_999_999 }) },
    // 499 published, the included 100M credits cover it.
    { label: "business", profile: profile({ rpcCallsPerMonth: 100_000_000 }) },
  ]);
  const [first, second] = comparison.scenarios;
  assert.equal(first.label, "developer plus credits");
  assert.equal(first.heliusPlan, "Developer");
  assert.equal(first.publishedUsd, 0);
  assert.equal(first.estimatedUsd, 649);
  assert.equal(second.label, "business");
  assert.equal(second.heliusPlan, "Business");
  assert.equal(second.publishedUsd, 499);
  assert.equal(second.estimatedUsd, 150);
  assert.equal(first.knownCents, second.knownCents);
  assert.equal(second.tiedWithPrevious, true);
  assert.equal(second.usdAboveCheapest, 0);
});

test("ties keep input order, so reversed input reverses the tied scenarios", () => {
  const a = { label: "a", profile: profile({ rpcCallsPerMonth: 1 }) };
  const b = { label: "b", profile: profile({ rpcCallsPerMonth: 2 }) };
  const forward = compareStackProfiles([a, b]);
  const backward = compareStackProfiles([b, a]);
  assert.deepEqual(forward.scenarios.map((s) => s.label), ["a", "b"]);
  assert.deepEqual(backward.scenarios.map((s) => s.label), ["b", "a"]);
  assert.deepEqual(backward.scenarios.map((s) => s.tiedWithPrevious), [false, true]);
  // Same input, same output: nothing depends on the call order or on object identity.
  assert.deepEqual(compareStackProfiles([a, b]), forward);
});

test("ranking uses exact cents, not the rounded-up whole-dollar total", () => {
  const comparison = compareStackProfiles([
    // privy: 1,700 x 1 x 30 = 51,000 signatures; 1,000 past the free 50,000 at $0.001 = 300.00; 49 + 300 + 150 = 499.00.
    { label: "whole dollars", profile: profile({ traders: 1_700, signaturesPerTraderPerDay: 1, walletVendor: "privy" }) },
    // privy: 50,130 signatures, 130 billable = 299.13; 49 + 299.13 + 150 = 498.13, which monthlyCost rounds up to 499.
    { label: "with cents", profile: profile({ traders: 1_671, signaturesPerTraderPerDay: 1, walletVendor: "privy" }) },
  ]);
  const [first, second] = comparison.scenarios;
  assert.equal(first.label, "with cents");
  assert.equal(first.knownCents, 49_813);
  assert.equal(first.publishedUsd, 348.13);
  assert.equal(first.totalUsd, 499);
  assert.equal(second.knownCents, 49_900);
  assert.equal(second.totalUsd, 499);
  assert.equal(second.tiedWithPrevious, false);
  assert.equal(second.usdAboveCheapest, 0.87);
});

test("the LaserStream toggle moves a small stack from Developer to Business", () => {
  const comparison = compareStackProfiles([
    { label: "streaming", profile: profile({ streaming: true }) },
    { label: "polling", profile: profile({ streaming: false }) },
  ]);
  const byLabel = Object.fromEntries(comparison.scenarios.map((s) => [s.label, s]));
  assert.equal(byLabel.polling.heliusPlan, "Developer");
  assert.equal(byLabel.streaming.heliusPlan, "Business");
  // 499 - 49 = 450 more each month for mainnet gRPC.
  assert.equal(byLabel.streaming.usdAboveCheapest, 450);
  assert.equal(comparison.cheapest, "polling");
});

test("a scenario with an unpriced line ranks after all fully priced ones too", () => {
  const comparison = compareStackProfiles([
    // Above the published 50 TPS sender tier: the known lines add to 199; the sender price is unknown.
    { label: "sender 60 tps", profile: profile({ senderTpsPeak: 60 }) },
    { label: "streaming", profile: profile({ streaming: true }) },
  ]);
  assert.deepEqual(comparison.scenarios.map((s) => s.label), ["streaming", "sender 60 tps"]);
  const unpriced = comparison.scenarios[1];
  assert.deepEqual(unpriced.unavailableLines, ["sender"]);
  assert.equal(unpriced.totalIsLowerBound, true);
  assert.equal(unpriced.knownCents, 19_900);
  assert.equal(unpriced.usdAboveCheapest, null);
  assert.equal(unpriced.tiedWithPrevious, false);
  assert.equal(comparison.cheapest, "streaming");
  assert.equal(comparison.rankingHasLowerBounds, true);

  const onlyUnpriced = compareStackProfiles([{ label: "sender 60 tps", profile: profile({ senderTpsPeak: 60 }) }]);
  assert.equal(onlyUnpriced.cheapest, null);
  assert.equal(onlyUnpriced.scenarios[0].usdAboveCheapest, null);
});

test("each scenario carries monthlyCost's report unchanged, every line with its basis", () => {
  const scenarios = [
    { label: "big", profile: profile({ rpcCallsPerMonth: 150_000_000, senderTpsPeak: 50, streaming: true }) },
    { label: "small", profile: profile() },
  ];
  const before = structuredClone(scenarios);
  const plansBefore = structuredClone(HELIUS_PLANS);
  const comparison = compareStackProfiles(scenarios);
  for (const scenario of comparison.scenarios) {
    const direct = monthlyCost(scenarios[scenario.inputPosition].profile);
    assert.deepEqual(scenario.report, direct);
    const sum = (basis: string) => direct.lines
      .filter((line) => line.basis === basis)
      .reduce((total, line) => total + Math.round((line.usdPerMonth ?? 0) * 100), 0);
    assert.equal(Math.round(scenario.publishedUsd * 100), sum("published"));
    assert.equal(Math.round(scenario.estimatedUsd * 100), sum("estimate"));
  }
  // Business 499 + ceil(50M / 200,000) = 749 (estimate), sender 1,749 (published) and hosting 150 (estimate).
  const big = comparison.scenarios.find((s) => s.label === "big");
  assert.equal(big?.publishedUsd, 1_749);
  assert.equal(big?.estimatedUsd, 899);
  assert.deepEqual(scenarios, before);
  assert.deepEqual(HELIUS_PLANS, plansBefore);
});

test("malformed profiles are refused with monthlyCost's error and the scenario named", () => {
  assert.throws(
    () => compareStackProfiles([{ label: "ok", profile: profile() }, { label: "bad", profile: profile({ traders: -1 }) }]),
    (error: unknown) => error instanceof RangeError &&
      /^stack scenario 1 \(bad\) refused: trader count must be a nonnegative safe integer/.test(error.message),
  );
  assert.throws(
    () => compareStackProfiles([{ label: "string traders", profile: { ...profile(), traders: "5" } as unknown as Profile }]),
    (error: unknown) => error instanceof TypeError && /^stack scenario 0 \(string traders\) refused: trader count must be a number/.test(error.message),
  );
  assert.throws(
    () => compareStackProfiles([{ label: "nan calls", profile: profile({ rpcCallsPerMonth: NaN }) }]),
    /stack scenario 0 \(nan calls\) refused: RPC call estimate must be finite/,
  );
  assert.throws(
    () => compareStackProfiles([{ label: "vendor", profile: profile({ walletVendor: "toString" }) }]),
    /refused: no published wallet terms for toString/,
  );
});

test("malformed scenario lists and labels are refused before anything is priced", () => {
  const ok = { label: "ok", profile: profile() };
  const cases: Array<[unknown, RegExp, ErrorConstructor]> = [
    [[], /no stack scenarios to compare/, RangeError],
    [null, /stack scenarios must be an array, got null/, TypeError],
    [{ 0: ok, length: 1 }, /stack scenarios must be an array, got object/, TypeError],
    [[ok, , ok], /stack scenario 1 is a hole in a sparse array/, TypeError],
    [[ok, null], /stack scenario 1 must be an object, got null/, TypeError],
    [[ok, ok], /stack scenario label ok is used twice/, RangeError],
    [[{ label: 7, profile: profile() }], /stack scenario 0 label must be a string, got number/, TypeError],
    [[{ label: "  ", profile: profile() }], /label is empty or only whitespace/, RangeError],
    [[{ label: " padded", profile: profile() }], /label has leading or trailing whitespace/, RangeError],
    [[{ label: "line\nbreak", profile: profile() }], /label contains a control character/, RangeError],
    [[{ label: "no profile", profile: null }], /stack scenario 0 \(no profile\) profile must be an object, got null/, TypeError],
  ];
  for (const [input, message, kind] of cases) {
    assert.throws(
      () => compareStackProfiles(input as never),
      (error: unknown) => error instanceof kind && message.test((error as Error).message),
      String(message),
    );
  }
});

test("a label getter is read once, so the ranking shows the checked label", () => {
  let reads = 0;
  const entry = {
    get label() {
      reads += 1;
      return reads === 1 ? "first read" : " later read";
    },
    profile: profile(),
  };
  const comparison = compareStackProfiles([entry]);
  assert.equal(reads, 1);
  assert.equal(comparison.scenarios[0].label, "first read");
});

test("a light workload stays on the Free plan at a published zero cost", () => {
  const comparison = compareHeliusRpcPlans(getSlot(1_000_000, 10));
  // Exactly at the Free plan's 1M credits and 10 requests/second; at the limit is not over it.
  assert.equal(comparison.selected, "Free");
  const free = option(comparison, "Free");
  assert.equal(free.totalUsd, 0);
  assert.equal(free.basis, "published");
  assert.deepEqual(free.blockers, []);
  assert.equal(comparison.selectionIsUncertain, false);
  assert.deepEqual(comparison.options.map((o) => o.plan), ["Free", "Developer", "Business", "Professional"]);
  assert.equal(comparison.provider, "Helius");
  assert.equal(comparison.workload, "synthetic slot polling");
});

test("one credit past the Free allowance moves the workload to Developer", () => {
  const comparison = compareHeliusRpcPlans(getSlot(1_000_001));
  assert.equal(comparison.selected, "Developer");
  const free = option(comparison, "Free");
  assert.deepEqual(free.blockers, [{ kind: "monthly-credits", usage: 1_000_001, limit: 1_000_000 }]);
  assert.equal(free.totalUsd, null);
  assert.equal(free.extraCreditsUsd, null);
  assert.equal(free.basis, "unavailable");
  assert.equal(option(comparison, "Developer").totalUsd, 49);
});

test("a per-second peak rules a plan out even when its credits are ample", () => {
  const eleven = compareHeliusRpcPlans(getSlot(1_000, 11));
  assert.deepEqual(option(eleven, "Free").blockers, [{ kind: "requests-per-second", id: "rpc", usage: 11, limit: 10 }]);
  assert.equal(eleven.selected, "Developer");

  const fiftyOne = compareHeliusRpcPlans(getSlot(1_000, 51));
  assert.deepEqual(option(fiftyOne, "Developer").blockers, [{ kind: "requests-per-second", id: "rpc", usage: 51, limit: 50 }]);
  assert.equal(fiftyOne.selected, "Business");
  assert.equal(option(fiftyOne, "Business").totalUsd, 499);
});

test("extra credits are priced to the dollar, rounded up, at the exact boundary", () => {
  // 200,000 extra credits cost exactly one dollar; one more credit starts the next dollar.
  const exact = option(compareHeliusRpcPlans(getSlot(10_200_000)), "Developer");
  assert.equal(exact.extraCredits, 200_000);
  assert.equal(exact.extraCreditsUsd, 1);
  assert.equal(exact.totalUsd, 50);
  assert.equal(exact.basis, "estimate");
  const over = option(compareHeliusRpcPlans(getSlot(10_200_001)), "Developer");
  assert.equal(over.extraCreditsUsd, 2);
  assert.equal(over.totalUsd, 51);
});

test("Developer plus extra credits wins below 100M calls, and a tie goes to Business", () => {
  // 49 + 449 = 498 < 499.
  assert.equal(compareHeliusRpcPlans(getSlot(99_800_000)).selected, "Developer");
  // 49 + ceil(89,800,001 / 200,000) = 49 + 450 = 499, the Business price: the larger plan is taken.
  const tie = compareHeliusRpcPlans(getSlot(99_800_001));
  assert.equal(option(tie, "Developer").totalUsd, 499);
  assert.equal(option(tie, "Business").totalUsd, 499);
  assert.equal(tie.selected, "Business");
  // 499 + ceil(99,800,000 / 200,000) = 998 < 999, then 999 ties with Professional.
  assert.equal(compareHeliusRpcPlans(getSlot(199_800_000)).selected, "Business");
  assert.equal(compareHeliusRpcPlans(getSlot(199_800_001)).selected, "Professional");
});

test("the largest safe credit count prices exactly and all three paid plans tie", () => {
  const comparison = compareHeliusRpcPlans(getSlot(Number.MAX_SAFE_INTEGER));
  // 999 + ceil((9,007,199,254,740,991 - 200,000,000) / 200,000) = 999 + 45,035,995,274.
  for (const plan of ["Developer", "Business", "Professional"]) {
    assert.equal(option(comparison, plan).totalUsd, 45_035_996_273, plan);
  }
  assert.equal(comparison.selected, "Professional");
});

test("requiring mainnet LaserStream rules out Free and Developer", () => {
  const comparison = compareHeliusRpcPlans(getSlot(1_000), { mainnetStreaming: true });
  assert.deepEqual(option(comparison, "Free").blockers, [{ kind: "mainnet-streaming", grpc: null }]);
  assert.deepEqual(option(comparison, "Developer").blockers, [{ kind: "mainnet-streaming", grpc: "devnet" }]);
  assert.deepEqual(option(comparison, "Business").blockers, []);
  assert.equal(comparison.selected, "Business");
  assert.equal(comparison.mainnetStreaming, true);
  assert.equal(compareHeliusRpcPlans(getSlot(1_000), { mainnetStreaming: false }).selected, "Free");
});

test("a method missing from a plan blocks it; unknown usage marks the pick uncertain", () => {
  const transfers = compareHeliusRpcPlans({
    name: "synthetic transfer history",
    lines: [{ method: "getTransfersByAddress", callsPerMonth: 100 }],
  });
  assert.deepEqual(option(transfers, "Free").blockers, [{ kind: "method-unavailable", method: "getTransfersByAddress" }]);
  assert.equal(transfers.selected, "Developer");
  assert.equal(transfers.selectionIsUncertain, false);

  const unknown = compareHeliusRpcPlans({
    name: "synthetic unknown method",
    lines: [{ method: "getSlot", callsPerMonth: 10, peakCallsPerSecond: 1 }, { method: "notAHeliusMethod", callsPerMonth: 10 }],
  });
  assert.equal(unknown.selected, "Free");
  assert.equal(unknown.selectionIsUncertain, true);

  const nothingFits = compareHeliusRpcPlans(getSlot(1_000, 501));
  assert.equal(nothingFits.selected, null);
  assert.equal(nothingFits.selectionIsUncertain, false);
});

test("malformed workloads and options are refused, not priced", () => {
  assert.throws(() => compareHeliusRpcPlans({ name: "empty", lines: [] }), /workload has no lines/);
  assert.throws(() => compareHeliusRpcPlans(null as never), /workload must be a plain object, got null/);
  const sparse = { name: "sparse", lines: [{ method: "getSlot", callsPerMonth: 1 }, , { method: "getBalance", callsPerMonth: 1 }] };
  assert.throws(() => compareHeliusRpcPlans(sparse as never), /workload lines\[1\] is a hole in a sparse array/);
  assert.throws(() => compareHeliusRpcPlans(getSlot(-1)), /calls per month for getSlot must be a non-negative safe integer/);
  assert.throws(() => compareHeliusRpcPlans(getSlot(1, NaN)), /peak calls per second for getSlot must be finite/);
  assert.throws(
    () => compareHeliusRpcPlans(getSlot(1), { mainnetStreaming: "yes" } as never),
    (error: unknown) => error instanceof TypeError && /mainnetStreaming must be a boolean, got string/.test(error.message),
  );
  assert.throws(() => compareHeliusRpcPlans(getSlot(1), null as never), /options must be an object, got null/);
});

test("a workload getter is read once, so all plans price the same calls", () => {
  let reads = 0;
  const line = {
    method: "getSlot",
    get callsPerMonth() {
      reads += 1;
      return reads === 1 ? 500 : 150_000_000;
    },
    peakCallsPerSecond: 1,
  };
  const comparison = compareHeliusRpcPlans({ name: "shifty", lines: [line] });
  assert.equal(reads, 1);
  for (const candidate of comparison.options) assert.equal(candidate.budget.lines[0].callsPerMonth, 500, candidate.plan);
  assert.equal(comparison.selected, "Free");
});
