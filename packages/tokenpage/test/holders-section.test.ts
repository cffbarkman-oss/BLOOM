import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  composeHoldersSection,
  HOLDER_CONCENTRATION_THRESHOLDS,
  type HoldersFact,
  type HoldersSectionInput,
} from "../src/holders-section.js";

// Synthetic fixture: supply of 1,000,000 raw units, offline only. Twelve named holders plus 441 small
// ones that hold the rest, so a complete scan accounts for all of supply.
const SUPPLY = 1_000_000n;
const NAMED: HoldersFact[] = [
  { address: "HolderC", amount: 50_000n },
  { address: "HolderA", amount: 250_000n, label: "bonding curve" },
  { address: "HolderB", amount: 100_000n },
  { address: "HolderD", amount: 50_000n },
  { address: "HolderE", amount: 40_000n },
  { address: "HolderF", amount: 30_000n },
  { address: "HolderG", amount: 20_000n },
  { address: "HolderH", amount: 10_000n },
  { address: "HolderI", amount: 5_000n },
  { address: "HolderJ", amount: 3_333n },
  { address: "HolderK", amount: 1_000n },
  { address: "HolderL", amount: 0n },
];
const SMALL: HoldersFact[] = Array.from({ length: 441 }, (_, i) => ({
  address: "Small" + i.toString().padStart(3, "0"),
  amount: i === 440 ? 667n : 1_000n,
}));
const HOLDERS: HoldersFact[] = [...NAMED, ...SMALL];

function input(overrides: Partial<HoldersSectionInput> = {}): HoldersSectionInput {
  return {
    mint: "MintHolders",
    totalSupply: SUPPLY,
    holders: { state: "observed", holders: HOLDERS, coverage: "complete", identity: "owner", observedAt: 1_000 },
    holderCount: 453,
    clusters: [
      { id: "c-funder", members: ["HolderD", "HolderC", "HolderZ"], evidence: "common funder" },
      { id: "c-empty", members: ["HolderY"], evidence: "same creation slot" },
    ],
    now: 1_090,
    ...overrides,
  };
}

describe("holders section", () => {
  test("full input ranks holders, floors shares and labels concentration and clusters", () => {
    const section = composeHoldersSection(input());
    assert.equal(section.state, "observed");
    assert.equal(section.identity, "owner");
    assert.equal(section.coverage, "complete");
    assert.deepEqual(section.dataAge, { state: "observed", observedAt: 1_000, ageSeconds: 90 });
    assert.deepEqual(section.holderCount, { state: "observed", value: 453 });
    assert.equal(section.holdersCounted, 453);
    assert.equal(section.generatedAt, 1_090);

    assert.equal(section.top.length, 10);
    assert.deepEqual(section.top.map((row) => row.address), [
      "HolderA", "HolderB", "HolderC", "HolderD", "HolderE", "HolderF", "HolderG", "HolderH", "HolderI", "HolderJ",
    ]);
    assert.deepEqual(section.top[0], {
      rank: 1, address: "HolderA", amount: 250_000n, shareBps: 2_500, label: "bonding curve", clusterId: null,
    });
    // 3,333 * 10,000 / 1,000,000 = 33.33 bps, floored.
    assert.equal(section.top[9]?.shareBps, 33);
    assert.equal(section.top[2]?.clusterId, "c-funder");
    assert.equal(section.top[3]?.clusterId, "c-funder");

    assert.deepEqual(section.concentration, {
      state: "observed",
      bound: "exact",
      top1Bps: 2_500,
      top5Bps: 4_900,
      top10Bps: 5_583,
      level: "high",
      sentence: "The largest holder holds 25.00% of supply; the top ten hold 55.83%.",
    });

    assert.equal(section.clusters.state, "observed");
    if (section.clusters.state !== "observed") return;
    assert.deepEqual(section.clusters.clusters.map((c) => [c.id, c.memberCount, c.holdingMembers, c.amount, c.shareBps]), [
      ["c-funder", 3, 2, 100_000n, 1_000],
      ["c-empty", 1, 0, 0n, 0],
    ]);
    assert.equal(section.clusters.clusters[0]?.sentence, "3 linked addresses (common funder) hold 10.00% of supply.");
  });

  test("topCount limits rows and ties order by address", () => {
    const section = composeHoldersSection(input({ topCount: 4 }));
    assert.deepEqual(section.top.map((row) => [row.rank, row.address]), [
      [1, "HolderA"], [2, "HolderB"], [3, "HolderC"], [4, "HolderD"],
    ]);
    assert.throws(() => composeHoldersSection(input({ topCount: 0 })), RangeError);
    assert.throws(() => composeHoldersSection(input({ topCount: 101 })), RangeError);
  });

  test("concentration levels follow the published thresholds", () => {
    const { high, elevated } = HOLDER_CONCENTRATION_THRESHOLDS;
    const level = (amounts: bigint[]) => {
      const holders = amounts.map((amount, i) => ({ address: "W" + i.toString().padStart(2, "0"), amount }));
      const section = composeHoldersSection(input({
        holders: { state: "observed", holders, coverage: "complete", identity: "owner", observedAt: 1_000 },
        clusters: [],
      }));
      return section.concentration.state === "observed" ? section.concentration.level : "not observed";
    };
    assert.equal(level([BigInt(high.top1Bps) * 100n]), "high");
    assert.equal(level([BigInt(high.top1Bps) * 100n - 100n]), "elevated");
    assert.equal(level([BigInt(elevated.top1Bps) * 100n]), "elevated");
    assert.equal(level(Array.from({ length: 10 }, () => BigInt(elevated.top10Bps) * 10n)), "elevated");
    assert.equal(level(Array.from({ length: 100 }, () => 10_000n)), "below-thresholds");
  });

  test("partial coverage reports lower bounds and never a calm level", () => {
    const spread = Array.from({ length: 5 }, (_, i) => ({ address: "P" + i.toString(), amount: 10_000n }));
    const calm = composeHoldersSection(input({
      holders: { state: "observed", holders: spread, coverage: "partial", identity: "token-account", observedAt: 1_000 },
    }));
    assert.equal(calm.concentration.state, "observed");
    if (calm.concentration.state !== "observed") return;
    assert.equal(calm.concentration.bound, "at-least");
    assert.equal(calm.concentration.level, "unknown");
    assert.equal(calm.concentration.top10Bps, 500);
    assert.equal(calm.concentration.sentence,
      "The largest token account holds at least 1.00% of supply; the top ten token accounts hold at least 5.00%.");

    const heavy = composeHoldersSection(input({
      holders: { state: "observed", holders: NAMED.slice(0, 3), coverage: "partial", identity: "owner", observedAt: 1_000 },
    }));
    assert.equal(heavy.concentration.state === "observed" && heavy.concentration.level, "high");
    assert.equal(heavy.clusters.state === "observed" && heavy.clusters.clusters[0]?.bound, "at-least");
    assert.equal(
      heavy.clusters.state === "observed" && heavy.clusters.clusters[0]?.sentence,
      "3 linked addresses (common funder) hold at least 5.00% of supply.",
    );
  });

  test("per-account balances never give a calm level", () => {
    // 100 token accounts of 1% each; one owner may hold all of them, so nothing calm is proven.
    const accounts = Array.from({ length: 100 }, (_, i) => ({ address: "T" + i.toString().padStart(3, "0"), amount: 10_000n }));
    const perAccount = composeHoldersSection(input({
      holders: { state: "observed", holders: accounts, coverage: "complete", identity: "token-account", observedAt: 1_000 },
      clusters: [],
    }));
    assert.deepEqual(perAccount.concentration, {
      state: "observed",
      bound: "exact",
      top1Bps: 100,
      top5Bps: 500,
      top10Bps: 1_000,
      level: "unknown",
      sentence: "The largest token account holds 1.00% of supply; the top ten token accounts hold 10.00%.",
    });
    // A per-account share that reaches a threshold still proves it for that account's owner.
    const heavy = composeHoldersSection(input({
      holders: { state: "observed", holders: NAMED, coverage: "partial", identity: "token-account", observedAt: 1_000 },
    }));
    assert.equal(heavy.concentration.state === "observed" && heavy.concentration.level, "high");
  });

  test("a complete scan that misses supply gives lower bounds only", () => {
    const section = composeHoldersSection(input({
      holders: { state: "observed", holders: [{ address: "X", amount: 1_000n }], coverage: "complete", identity: "owner", observedAt: 1_000 },
      clusters: [{ id: "c", members: ["X"], evidence: "common funder" }],
    }));
    assert.equal(section.coverage, "complete");
    assert.deepEqual(section.concentration, {
      state: "observed",
      bound: "at-least",
      top1Bps: 10,
      top5Bps: 10,
      top10Bps: 10,
      level: "unknown",
      sentence: "The largest holder holds at least 0.10% of supply; the top ten hold at least 0.10%.",
    });
    assert.equal(section.clusters.state === "observed" && section.clusters.clusters[0]?.bound, "at-least");
    // The same scan with all of supply seen is exact and may be calm.
    const whole = composeHoldersSection(input({
      totalSupply: 1_000n,
      holders: { state: "observed", holders: [{ address: "X", amount: 1_000n }], coverage: "complete", identity: "owner", observedAt: 1_000 },
    }));
    assert.equal(whole.concentration.state === "observed" && whole.concentration.bound, "exact");
  });

  test("unknown supply keeps amounts but leaves shares and concentration unknown", () => {
    const section = composeHoldersSection(input({ totalSupply: null, holderCount: null }));
    assert.equal(section.top[0]?.amount, 250_000n);
    assert.equal(section.top[0]?.shareBps, null);
    assert.deepEqual(section.concentration, { state: "unknown", reason: "total supply is unknown" });
    assert.deepEqual(section.holderCount, { state: "unknown" });
    assert.equal(section.clusters.state === "observed" && section.clusters.clusters[0]?.sentence,
      "3 linked addresses (common funder) hold an unknown share of supply.");
  });

  test("absent cluster evidence is unknown while an empty list is checked", () => {
    const { clusters: _omit, ...rest } = input();
    const unknown = composeHoldersSection(rest);
    assert.deepEqual(unknown.clusters, { state: "unknown", reason: "no cluster evidence was gathered" });
    assert.equal(unknown.top[2]?.clusterId, null);
    const checked = composeHoldersSection(input({ clusters: [] }));
    assert.deepEqual(checked.clusters, { state: "observed", clusters: [] });
  });

  test("empty observed holders give no rows and unknown concentration, never 0%", () => {
    const section = composeHoldersSection(input({
      holders: { state: "observed", holders: [], coverage: "complete", identity: "owner", observedAt: 1_000 },
      holderCount: 0,
    }));
    assert.equal(section.state, "observed");
    assert.deepEqual(section.top, []);
    assert.equal(section.holdersCounted, 0);
    assert.deepEqual(section.concentration, { state: "unknown", reason: "no holder balances were observed" });
  });

  test("unknown and unavailable holder facts stay distinct", () => {
    const unknown = composeHoldersSection(input({ holders: { state: "unknown" } }));
    assert.equal(unknown.state, "unknown");
    assert.deepEqual(unknown.dataAge, { state: "unknown" });
    assert.deepEqual(unknown.concentration, { state: "unknown", reason: "holder balances were not read" });
    assert.equal(unknown.clusters.state, "unknown");
    assert.equal(unknown.identity, null);
    assert.deepEqual(unknown.top, []);

    const unavailable = composeHoldersSection(input({ holders: { state: "unavailable", reason: "rpc timeout" } }));
    assert.equal(unavailable.state, "unavailable");
    assert.deepEqual(unavailable.dataAge, { state: "unavailable" });
    assert.deepEqual(unavailable.concentration, { state: "unavailable", reason: "rpc timeout" });
    assert.deepEqual(unavailable.clusters, { state: "unavailable", reason: "cluster shares need holder balances: rpc timeout" });
    assert.deepEqual(unavailable.holderCount, { state: "observed", value: 453 });
  });

  test("malformed or contradictory facts are refused", () => {
    const observed = (holders: HoldersFact[], observedAt = 1_000) =>
      input({ holders: { state: "observed", holders, coverage: "complete", identity: "owner", observedAt } });
    assert.throws(() => composeHoldersSection(observed([{ address: "X", amount: SUPPLY + 1n }])), /more than total supply/);
    assert.throws(() => composeHoldersSection(observed([{ address: "X", amount: -1n }])), RangeError);
    assert.throws(() => composeHoldersSection(observed([{ address: "X", amount: 1 as unknown as bigint }])), RangeError);
    assert.throws(() => composeHoldersSection(observed([{ address: "X", amount: 1n }, { address: "X", amount: 2n }])), /listed twice/);
    assert.throws(() => composeHoldersSection(observed([{ address: " ", amount: 1n }])), TypeError);
    assert.throws(() => composeHoldersSection(observed(HOLDERS, 1_091)), /later than now/);
    assert.throws(() => composeHoldersSection(input({ totalSupply: 0n })), RangeError);
    assert.throws(() => composeHoldersSection(input({ holderCount: -1 })), RangeError);
    assert.throws(() => composeHoldersSection(input({ now: 1.5 })), RangeError);
    assert.throws(() => composeHoldersSection(input({ mint: "" })), TypeError);
    assert.throws(() => composeHoldersSection(input({
      clusters: [{ id: "a", members: ["HolderA"], evidence: "e" }, { id: "b", members: ["HolderA"], evidence: "e" }],
    })), /in clusters a and b/);
    assert.throws(() => composeHoldersSection(input({
      clusters: [{ id: "a", members: ["HolderA"], evidence: "e" }, { id: "a", members: ["HolderB"], evidence: "e" }],
    })), /cluster id listed twice/);
    assert.throws(() => composeHoldersSection(input({ clusters: [{ id: "a", members: [], evidence: "e" }] })), TypeError);
    assert.throws(() => composeHoldersSection(input({ clusters: [{ id: "a", members: ["HolderA"], evidence: "" }] })), TypeError);
  });

  test("the caller's holder list is not reordered", () => {
    const holders = HOLDERS.slice();
    composeHoldersSection(input({ holders: { state: "observed", holders, coverage: "complete", identity: "owner", observedAt: 1_000 } }));
    assert.deepEqual(holders.map((h) => h.address), HOLDERS.map((h) => h.address));
  });
});
