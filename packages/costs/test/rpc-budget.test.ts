import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  HELIUS_PLANS,
  HELIUS_RPC_TERMS,
  estimateRpcBudget,
  type RpcBudgetReport,
  type RpcProviderTerms,
  type RpcWorkload,
} from "../src/index.js";

function limit(report: RpcBudgetReport, id: string) {
  const found = report.limits.find((entry) => entry.id === id);
  assert.ok(found, "limit " + id + " is reported");
  return found;
}

/**
 * Synthetic token-page workload, not measured usage: 100 tokens refreshed twice a minute over a
 * 30-day month (8.64M account reads), a program scan every six seconds, signature history and
 * asset metadata.
 */
const tokenPages: RpcWorkload = {
  name: "synthetic token pages",
  lines: [
    { method: "getMultipleAccounts", callsPerMonth: 8_640_000, peakCallsPerSecond: 5 },
    { method: "getProgramAccounts", callsPerMonth: 432_000, peakCallsPerSecond: 1 },
    { method: "getSignaturesForAddress", callsPerMonth: 1_000_000, peakCallsPerSecond: 2 },
    { method: "getAsset", callsPerMonth: 50_000, peakCallsPerSecond: 1 },
  ],
};

describe("RPC credit budget", () => {
  test("Helius terms are dated, sourced and agree with the plan snapshot in costs.ts", () => {
    assert.match(HELIUS_RPC_TERMS.checkedOn, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(HELIUS_RPC_TERMS.sources.length > 0);
    for (const source of HELIUS_RPC_TERMS.sources) assert.match(source, /^https:\/\/www\.helius\.dev\/docs\/billing\//);
    for (const [name, plan] of Object.entries(HELIUS_PLANS)) {
      const terms = HELIUS_RPC_TERMS.plans[name];
      assert.equal(terms?.usdPerMonth, plan.usdPerMonth, name + " price");
      assert.equal(terms?.monthlyCredits, plan.includedCredits, name + " credits");
    }
    assert.deepEqual(HELIUS_RPC_TERMS.plans.Free, {
      usdPerMonth: 0,
      monthlyCredits: 1_000_000,
      requestsPerSecond: { rpc: 10, das: 2, sendTransaction: 1, getProgramAccounts: 5, simulateBundle: 10 },
    });
    assert.deepEqual(HELIUS_RPC_TERMS.plans.Developer?.requestsPerSecond,
      { rpc: 50, das: 10, sendTransaction: 5, getProgramAccounts: 25, simulateBundle: 50 });
    assert.deepEqual(HELIUS_RPC_TERMS.plans.Business?.requestsPerSecond,
      { rpc: 200, das: 50, sendTransaction: 50, getProgramAccounts: 50, simulateBundle: 200 });
    assert.deepEqual(HELIUS_RPC_TERMS.plans.Professional?.requestsPerSecond,
      { rpc: 500, das: 100, sendTransaction: 100, getProgramAccounts: 75, simulateBundle: 500 });
  });

  test("published method weights are carried as data", () => {
    const weight = (method: string) => HELIUS_RPC_TERMS.methods[method]?.weight;
    assert.deepEqual(weight("getAccountInfo"), { kind: "fixed", credits: 1 });
    assert.deepEqual(weight("getTransaction"), { kind: "fixed", credits: 1 });
    assert.deepEqual(weight("getProgramAccounts"), { kind: "fixed", credits: 10 });
    assert.deepEqual(weight("getProgramAccountsV2"), { kind: "fixed", credits: 1 });
    assert.deepEqual(weight("getAsset"), { kind: "fixed", credits: 10 });
    assert.deepEqual(weight("getTransfersByAddress"), { kind: "fixed", credits: 10 });
    const metered = weight("getTransactionsForAddress");
    assert.equal(metered?.kind === "minimum" ? metered.credits : undefined, 10);
    assert.equal(weight("sendBundle"), undefined, "an unlisted method has no weight, not a default of one");
  });

  test("monthly credits apply each method's weight", () => {
    const report = estimateRpcBudget(HELIUS_RPC_TERMS, "Business", tokenPages);
    assert.deepEqual(report.lines.map((line) => [line.method, line.credits, line.basis]), [
      ["getMultipleAccounts", 8_640_000, "published"],
      ["getProgramAccounts", 4_320_000, "published"],
      ["getSignaturesForAddress", 1_000_000, "published"],
      ["getAsset", 500_000, "published"],
    ]);
    const credits = limit(report, "monthly-credits");
    assert.equal(credits.usage, 14_460_000);
    assert.equal(credits.headroom, 85_540_000);
    assert.equal(credits.usageIsLowerBound, false);
    assert.equal(credits.exceeded, false);
    assert.equal(limit(report, "rpc").usage, 8, "getMultipleAccounts + getProgramAccounts + getSignaturesForAddress peaks");
    assert.equal(limit(report, "das").usage, 1);
    assert.equal(limit(report, "getProgramAccounts").usage, 1);
    assert.equal(limit(report, "sendTransaction").usage, 0);
    assert.equal(report.firstLimitHit?.id, "monthly-credits");
    assert.equal(report.firstLimitHitIsUncertain, false);
    assert.equal(report.termsCheckedOn, HELIUS_RPC_TERMS.checkedOn);
    assert.deepEqual(report.sources, HELIUS_RPC_TERMS.sources);
  });

  test("the same workload runs out of included credits on the two smaller plans", () => {
    const outcome = Object.keys(HELIUS_RPC_TERMS.plans).map((plan) => {
      const report = estimateRpcBudget(HELIUS_RPC_TERMS, plan, tokenPages);
      return [plan, report.firstLimitHit?.id, report.firstLimitHit?.exceeded, report.firstLimitHit?.headroom];
    });
    assert.deepEqual(outcome, [
      ["Free", "monthly-credits", true, -13_460_000],
      ["Developer", "monthly-credits", true, -4_460_000],
      ["Business", "monthly-credits", false, 85_540_000],
      ["Professional", "monthly-credits", false, 185_540_000],
    ]);
  });

  test("a method's own per-second limit can be hit before its group limit", () => {
    const report = estimateRpcBudget(HELIUS_RPC_TERMS, "Developer", {
      name: "synthetic burst of sends",
      lines: [{ method: "sendTransaction", callsPerMonth: 100_000, peakCallsPerSecond: 6 }],
    });
    assert.equal(limit(report, "rpc").exceeded, false, "6 of 50 per second");
    assert.equal(report.firstLimitHit?.id, "sendTransaction");
    assert.equal(report.firstLimitHit?.unit, "requests/second");
    assert.equal(report.firstLimitHit?.exceeded, true);
    assert.equal(report.firstLimitHit?.headroom, -1);
    assert.equal(report.firstLimitHit?.share, 1.2);
  });

  test("a getProgramAccounts scan rate counts against both its own limit and the RPC group", () => {
    const report = estimateRpcBudget(HELIUS_RPC_TERMS, "Free", {
      name: "synthetic scans",
      lines: [{ method: "getProgramAccounts", callsPerMonth: 1_000, peakCallsPerSecond: 6 }],
    });
    assert.equal(limit(report, "rpc").usage, 6);
    assert.equal(limit(report, "getProgramAccounts").usage, 6);
    assert.equal(report.firstLimitHit?.id, "getProgramAccounts");
    assert.equal(report.firstLimitHit?.share, 6 / 5);
  });

  test("an unknown method adds no credits and marks the total as a lower bound", () => {
    const report = estimateRpcBudget(HELIUS_RPC_TERMS, "Developer", {
      name: "synthetic with an unpriced method",
      lines: [
        { method: "getAccountInfo", callsPerMonth: 1_000_000 },
        { method: "sendBundle", callsPerMonth: 500_000, peakCallsPerSecond: 3 },
      ],
    });
    const unknown = report.lines[1];
    assert.equal(unknown?.credits, null, "unknown, not zero");
    assert.equal(unknown?.basis, "unknown");
    assert.deepEqual(report.unknownMethods, ["sendBundle"]);
    assert.deepEqual(report.rateLimitUnpublished, ["sendBundle"]);
    const credits = limit(report, "monthly-credits");
    assert.equal(credits.usage, 1_000_000);
    assert.equal(credits.usageIsLowerBound, true);
    assert.equal(report.firstLimitHitIsUncertain, true);
  });

  test("names inherited from Object.prototype are unknown methods, not crashes", () => {
    const report = estimateRpcBudget(HELIUS_RPC_TERMS, "Free", {
      name: "synthetic odd names",
      lines: [{ method: "constructor", callsPerMonth: 1 }, { method: "toString", callsPerMonth: 1 }],
    });
    assert.deepEqual(report.unknownMethods, ["constructor", "toString"]);
    assert.throws(() => estimateRpcBudget(HELIUS_RPC_TERMS, "toString", tokenPages), /unknown Helius plan/);
  });

  test("a metered method counts its published floor as a lower bound", () => {
    const report = estimateRpcBudget(HELIUS_RPC_TERMS, "Developer", {
      name: "synthetic history backfill",
      lines: [{ method: "getTransactionsForAddress", callsPerMonth: 1_000, peakCallsPerSecond: 2 }],
    });
    assert.equal(report.lines[0]?.credits, 10_000);
    assert.equal(report.lines[0]?.basis, "minimum");
    assert.match(report.lines[0]?.detail ?? "", /per 100 returned/);
    assert.equal(limit(report, "monthly-credits").usageIsLowerBound, true);
    assert.deepEqual(report.rateLimitUnpublished, ["getTransactionsForAddress"]);
    assert.equal(limit(report, "rpc").usage, 0, "no published group, so not counted against rpc");
    assert.equal(report.firstLimitHitIsUncertain, true);
  });

  test("a method not offered on the plan is unavailable, not free", () => {
    const workload: RpcWorkload = {
      name: "synthetic transfer history",
      lines: [{ method: "getTransfersByAddress", callsPerMonth: 2_000, peakCallsPerSecond: 1 }],
    };
    const free = estimateRpcBudget(HELIUS_RPC_TERMS, "Free", workload);
    assert.equal(free.lines[0]?.basis, "unavailable");
    assert.equal(free.lines[0]?.credits, null);
    assert.deepEqual(free.unavailableMethods, ["getTransfersByAddress"]);
    assert.deepEqual(free.rateLimitUnpublished, []);
    assert.equal(limit(free, "monthly-credits").usageIsLowerBound, true);
    const developer = estimateRpcBudget(HELIUS_RPC_TERMS, "Developer", workload);
    assert.equal(developer.lines[0]?.credits, 20_000);
    assert.deepEqual(developer.unavailableMethods, []);
  });

  test("a missing peak rate makes per-second usage a lower bound", () => {
    const report = estimateRpcBudget(HELIUS_RPC_TERMS, "Business", {
      name: "synthetic without peaks",
      lines: [{ method: "getAccountInfo", callsPerMonth: 50_000_000 }],
    });
    const rpc = limit(report, "rpc");
    assert.equal(rpc.usage, 0);
    assert.equal(rpc.usageIsLowerBound, true);
    assert.equal(limit(report, "das").usageIsLowerBound, false, "no DAS calls in the workload");
    assert.equal(report.firstLimitHit?.id, "monthly-credits");
    assert.equal(report.firstLimitHitIsUncertain, true);
  });

  test("a workload with no calls hits no limit", () => {
    const report = estimateRpcBudget(HELIUS_RPC_TERMS, "Free", {
      name: "synthetic idle",
      lines: [{ method: "getSlot", callsPerMonth: 0, peakCallsPerSecond: 0 }],
    });
    assert.equal(report.firstLimitHit, null);
    assert.equal(report.firstLimitHitIsUncertain, false);
    assert.ok(report.limits.every((entry) => entry.headroom === entry.limit && entry.share === 0));
  });

  test("an equal share keeps the earlier limit in plan order", () => {
    const report = estimateRpcBudget(HELIUS_RPC_TERMS, "Free", {
      name: "synthetic tie",
      lines: [{ method: "getSlot", callsPerMonth: 500_000, peakCallsPerSecond: 5 }],
    });
    assert.equal(limit(report, "monthly-credits").share, 0.5);
    assert.equal(limit(report, "rpc").share, 0.5);
    assert.equal(report.firstLimitHit?.id, "monthly-credits");
  });

  test("the estimator works on any provider's terms", () => {
    const terms: RpcProviderTerms = {
      provider: "Example",
      checkedOn: "2026-12-15",
      sources: ["synthetic"],
      plans: { Tiny: { usdPerMonth: 0, monthlyCredits: 100, requestsPerSecond: { all: 0 } } },
      methods: {
        getSlot: { weight: { kind: "fixed", credits: 3 }, rateLimits: ["all"] },
        getBlock: { weight: { kind: "unknown", note: "weight not published" }, rateLimits: ["all"] },
      },
    };
    const report = estimateRpcBudget(terms, "Tiny", {
      name: "synthetic",
      lines: [
        { method: "getSlot", callsPerMonth: 40, peakCallsPerSecond: 1 },
        { method: "getBlock", callsPerMonth: 1 },
      ],
    });
    assert.equal(report.provider, "Example");
    assert.equal(limit(report, "monthly-credits").usage, 120);
    assert.equal(limit(report, "monthly-credits").headroom, -20);
    assert.equal(report.lines[1]?.detail, "weight not published");
    assert.equal(report.firstLimitHit?.id, "all", "any use of a zero limit is an infinite share");
    assert.equal(report.firstLimitHit?.share, Number.POSITIVE_INFINITY);
  });

  test("invalid workloads and plans are refused", () => {
    const one = (overrides: object) => ({ name: "bad", lines: [{ method: "getSlot", callsPerMonth: 1, ...overrides }] });
    assert.throws(() => estimateRpcBudget(HELIUS_RPC_TERMS, "Enterprise", tokenPages), /unknown Helius plan: Enterprise/);
    assert.throws(() => estimateRpcBudget(HELIUS_RPC_TERMS, "Free", { name: "empty", lines: [] }), /no lines/);
    assert.throws(() => estimateRpcBudget(HELIUS_RPC_TERMS, "Free", one({ method: "" })), /method name is empty/);
    assert.throws(() => estimateRpcBudget(HELIUS_RPC_TERMS, "Free", one({ callsPerMonth: -1 })), /non-negative safe integer/);
    assert.throws(() => estimateRpcBudget(HELIUS_RPC_TERMS, "Free", one({ callsPerMonth: 1.5 })), /non-negative safe integer/);
    assert.throws(() => estimateRpcBudget(HELIUS_RPC_TERMS, "Free", one({ peakCallsPerSecond: Number.NaN })), /finite and non-negative/);
    assert.throws(() => estimateRpcBudget(HELIUS_RPC_TERMS, "Free", one({ peakCallsPerSecond: -1 })), /finite and non-negative/);
    assert.throws(() => estimateRpcBudget(HELIUS_RPC_TERMS, "Free", {
      name: "twice",
      lines: [{ method: "getSlot", callsPerMonth: 1 }, { method: "getSlot", callsPerMonth: 2 }],
    }), /getSlot twice/);
    assert.throws(() => estimateRpcBudget(HELIUS_RPC_TERMS, "Free", {
      name: "too large",
      lines: [{ method: "getProgramAccounts", callsPerMonth: Number.MAX_SAFE_INTEGER }],
    }), /safe integer range/);
    assert.throws(() => estimateRpcBudget(HELIUS_RPC_TERMS, "Free", {
      name: "sum too large",
      lines: [
        { method: "getSlot", callsPerMonth: Number.MAX_SAFE_INTEGER },
        { method: "getHealth", callsPerMonth: Number.MAX_SAFE_INTEGER },
      ],
    }), /monthly credits exceed the safe integer range/);
  });
});
