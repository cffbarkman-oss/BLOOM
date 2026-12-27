import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  composeHoldersSection,
  type HoldersClusterFact,
  type HoldersFact,
  type HoldersSectionClusterRow,
  type HoldersSectionCoverage,
  type HoldersSectionInput,
  type HoldersShareBound,
} from "../src/holders-section.js";

// Synthetic fixtures only, offline. Addresses and cluster ids are made-up texts.

/** Ids that would collide with inherited keys on an ordinary object, plus integer-like ones. */
const AWKWARD_IDS = ["__proto__", "constructor", "toString", "hasOwnProperty", "0", "00", "10", "9"];

function percent(bps: number): string {
  return Math.floor(bps / 100).toString() + "." + (bps % 100).toString().padStart(2, "0") + "%";
}

/** Reference: the replaced nested scan, reading membership from the raw lists. */
function nestedScan(
  holders: readonly HoldersFact[],
  clusters: readonly HoldersClusterFact[],
  supply: bigint | null,
  bound: HoldersShareBound,
): HoldersSectionClusterRow[] {
  const list: HoldersSectionClusterRow[] = [];
  for (const cluster of clusters) {
    let amount = 0n;
    let holdingMembers = 0;
    for (const holder of holders) {
      if (cluster.members.includes(holder.address)) {
        amount += holder.amount;
        holdingMembers += 1;
      }
    }
    const shareBps = supply === null ? null : Number((amount * 10_000n) / supply);
    const prefix = bound === "exact" ? "" : "at least ";
    list.push({
      id: cluster.id,
      evidence: cluster.evidence,
      memberCount: cluster.members.length,
      holdingMembers,
      amount,
      shareBps,
      bound,
      sentence: cluster.members.length.toString() + " linked addresses (" + cluster.evidence + ") hold "
        + (shareBps === null ? "an unknown share of supply" : prefix + percent(shareBps) + " of supply") + ".",
    });
  }
  return list.sort((a, b) => a.amount !== b.amount ? (a.amount > b.amount ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function section(
  holders: readonly HoldersFact[],
  clusters: readonly HoldersClusterFact[],
  totalSupply: bigint | null,
  coverage: HoldersSectionCoverage = "complete",
): HoldersSectionInput {
  return {
    mint: "MintClusters",
    totalSupply,
    holders: { state: "observed", holders, coverage, identity: "owner", observedAt: 1_000 },
    holderCount: null,
    clusters,
    now: 1_090,
  };
}

function rowsOf(input: HoldersSectionInput): HoldersSectionClusterRow[] {
  const { clusters } = composeHoldersSection(input);
  assert.equal(clusters.state, "observed");
  return clusters.state === "observed" ? clusters.clusters : [];
}

function sum(holders: readonly HoldersFact[]): bigint {
  return holders.reduce((total, holder) => total + holder.amount, 0n);
}

/** Small seeded generator (mulberry32): returns an integer in 0..below-1. */
function seeded(seed: number): (below: number) => number {
  let a = seed >>> 0;
  return (below) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

function shuffled<T>(items: readonly T[], next: (below: number) => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = next(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

type SupplyCase = "accounted" | "short" | "unknown" | "partial";
const SUPPLY_CASES: readonly SupplyCase[] = ["accounted", "short", "unknown", "partial"];

interface Scenario {
  holders: HoldersFact[];
  clusters: HoldersClusterFact[];
  supply: bigint | null;
  coverage: HoldersSectionCoverage;
  bound: HoldersShareBound;
}

function scenario(seed: number, supplyCase: SupplyCase): Scenario {
  const next = seeded(seed);
  const holders: HoldersFact[] = Array.from({ length: next(40) + 1 }, (_, i) => ({
    // One address is itself an awkward key, so the membership lookup is probed too.
    address: i === 0 ? "__proto__" : "Holder" + i.toString(),
    // Zero balances, small tying balances, and balances above 2^53 that a Number would round.
    amount: [0n, BigInt(next(4)), 9_007_199_254_740_993n + BigInt(next(1_000))][next(3)]!,
  }));
  // Every address joins one cluster or none; "Absent" addresses are members that hold nothing observed.
  const ids = shuffled([...AWKWARD_IDS, "c-a", "c-b", "c-c"], next).slice(0, next(12));
  const clusters = ids.map((id, i) => ({
    id, evidence: "common funder " + i.toString(), members: ["Absent" + i.toString()],
  }));
  for (const holder of holders) {
    const slot = next(clusters.length + 1);
    if (slot < clusters.length) clusters[slot]!.members.push(holder.address);
  }
  const held = sum(holders);
  const spare = BigInt(next(1_000) + 1);
  // A supply must be positive, so an all-zero list cannot be fully accounted for.
  const supply = supplyCase === "unknown" ? null : supplyCase === "accounted" && held > 0n ? held : held + spare;
  const coverage = supplyCase === "partial" ? "partial" : "complete";
  const bound = coverage === "complete" && (supply === null || supply === held) ? "exact" : "at-least";
  return { holders: shuffled(holders, next), clusters, supply, coverage, bound };
}

describe("holder clusters in one pass", () => {
  test("matches the nested scan over seeded inputs", () => {
    const hit = {
      emptyList: 0, noHolders: 0, unclustered: 0, zeroMember: 0, proto: 0, unknownSupply: 0, partial: 0,
      short: 0, exactShare: 0, amountTie: 0, beyondNumber: 0,
    };
    for (let seed = 1; seed <= 400; seed += 1) {
      for (const supplyCase of SUPPLY_CASES) {
        const { holders, clusters, supply, coverage, bound } = scenario(seed, supplyCase);
        const expected = nestedScan(holders, clusters, supply, bound);
        const actual = rowsOf(section(holders, clusters, supply, coverage));
        assert.deepEqual(actual, expected, "seed " + seed.toString() + " " + supplyCase);

        const clustered = clusters.flatMap((cluster) => cluster.members);
        if (clusters.length === 0) hit.emptyList += 1;
        if (expected.some((row) => row.holdingMembers === 0)) hit.noHolders += 1;
        if (clusters.length > 0 && holders.some((h) => !clustered.includes(h.address))) hit.unclustered += 1;
        if (holders.some((h) => h.amount === 0n && clustered.includes(h.address))) hit.zeroMember += 1;
        if (expected.some((row) => row.id === "__proto__" && row.holdingMembers > 1)) hit.proto += 1;
        if (expected.length > 0 && supply === null) hit.unknownSupply += 1;
        if (expected.length > 0 && coverage === "partial") hit.partial += 1;
        if (expected.length > 0 && coverage === "complete" && bound === "at-least") hit.short += 1;
        if (expected.some((row) => row.bound === "exact" && (row.shareBps ?? 0) > 0)) hit.exactShare += 1;
        if (expected.some((row, i) => i > 0 && row.amount === expected[i - 1]!.amount)) hit.amountTie += 1;
        if (expected.some((row) => row.holdingMembers > 1 && BigInt(Number(row.amount)) !== row.amount)) hit.beyondNumber += 1;
      }
    }
    // The comparison is only worth something if the seeds really reached every named case.
    for (const [name, count] of Object.entries(hit)) assert.ok(count >= 20, name + " reached " + count.toString() + " times");
  });

  test("hand-worked totals, including a cluster named __proto__", () => {
    const holders: HoldersFact[] = [
      { address: "A", amount: 600n }, { address: "B", amount: 45n }, { address: "C", amount: 0n },
      { address: "D", amount: 300n }, { address: "E", amount: 55n },
    ];
    const clusters: HoldersClusterFact[] = [
      { id: "none", members: ["X", "Y"], evidence: "same slot" },
      { id: "zero", members: ["C"], evidence: "same slot" },
      { id: "__proto__", members: ["B", "D", "Z"], evidence: "common funder" },
    ];
    assert.deepEqual(rowsOf(section(holders, clusters, 1_000n)), [
      {
        id: "__proto__", evidence: "common funder", memberCount: 3, holdingMembers: 2, amount: 345n, shareBps: 3_450,
        bound: "exact", sentence: "3 linked addresses (common funder) hold 34.50% of supply.",
      },
      {
        id: "none", evidence: "same slot", memberCount: 2, holdingMembers: 0, amount: 0n, shareBps: 0,
        bound: "exact", sentence: "2 linked addresses (same slot) hold 0.00% of supply.",
      },
      {
        id: "zero", evidence: "same slot", memberCount: 1, holdingMembers: 1, amount: 0n, shareBps: 0,
        bound: "exact", sentence: "1 linked addresses (same slot) hold 0.00% of supply.",
      },
    ]);
    assert.equal(rowsOf(section(holders, clusters, 1_000n, "partial"))[0]?.sentence,
      "3 linked addresses (common funder) hold at least 34.50% of supply.");
    assert.equal(rowsOf(section(holders, clusters, null))[0]?.sentence,
      "3 linked addresses (common funder) hold an unknown share of supply.");
    assert.deepEqual(rowsOf(section(holders, [], 1_000n)), []);
    assert.deepEqual(rowsOf(section([], clusters, 1_000n)).map((row) => [row.id, row.amount, row.holdingMembers]),
      [["__proto__", 0n, 0], ["none", 0n, 0], ["zero", 0n, 0]]);
  });

  test("reads per holder stay constant as clusters grow", () => {
    // Counts reads instead of time: the nested scan read every address once more for each cluster.
    function addressReads(clusterCount: number): number {
      let reads = 0;
      const holders: HoldersFact[] = Array.from({ length: 50 }, (_, i) => ({
        get address() {
          reads += 1;
          return "Holder" + i.toString();
        },
        amount: BigInt(i + 1),
      }));
      const clusters = Array.from({ length: clusterCount }, (_, i) => ({
        id: "c" + i.toString(), members: ["Holder" + i.toString()], evidence: "common funder",
      }));
      assert.equal(rowsOf(section(holders, clusters, 1_275n)).length, clusterCount);
      return reads;
    }
    const one = addressReads(1);
    assert.ok(one >= 50, "the getter is really read");
    assert.equal(addressReads(10), one);
    assert.equal(addressReads(50), one);
  });

  test("repeated calls agree and leave frozen inputs alone", () => {
    const holders = Object.freeze([
      Object.freeze({ address: "A", amount: 7n }), Object.freeze({ address: "B", amount: 3n }),
    ]);
    const clusters = Object.freeze([
      Object.freeze({ id: "__proto__", members: Object.freeze(["A", "B"]), evidence: "common funder" }),
    ]);
    const first = rowsOf(section(holders, clusters, 10n));
    assert.equal(first[0]?.amount, 10n);
    assert.deepEqual(rowsOf(section(holders, clusters, 10n)), first);
    assert.equal(({} as Record<string, unknown>)["holdingMembers"], undefined);
  });

  test("conflicting cluster evidence is still refused", () => {
    const holders: HoldersFact[] = [{ address: "A", amount: 10n }];
    const named = (id: string, member: string): HoldersClusterFact => ({ id, members: [member], evidence: "common funder" });
    assert.throws(() => composeHoldersSection(section(holders, [named("__proto__", "A"), named("__proto__", "B")], 10n)),
      { name: "RangeError", message: "cluster id listed twice: __proto__" });
    assert.throws(() => composeHoldersSection(section(holders, [named("x", "A"), named("__proto__", "A")], 10n)),
      { name: "RangeError", message: "address A is in clusters x and __proto__" });
  });
});
