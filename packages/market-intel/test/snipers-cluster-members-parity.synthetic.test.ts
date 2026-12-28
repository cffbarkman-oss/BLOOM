import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { WalletClusterer, type WalletCluster } from "../src/clusters.js";
import {
  findEarlySlotBuyers,
  type EarlyBuyObservation,
  type EarlySlotBuyer,
  type EarlySlotInput,
  type EarlySlotOptions,
  type EarlySlotReport,
  type SniperEvidence,
  type SupplyShare,
} from "../src/snipers.js";

// Synthetic fixtures only. With this supply, one base unit is one part per million.
const S = 300_000_000;
const SUPPLY = 1_000_000n;
const CURVE = "synthetic-curve";

type Observed = Extract<EarlySlotReport, { state: "observed" }>;

function buy(id: string, wallet: string | null, offset: number | null, txIndex: number | null, tokens: bigint | null, from: string = CURVE): EarlyBuyObservation {
  return { id, wallet, slot: offset === null ? null : S + offset, txIndex, tokens, from };
}

function cluster(id: string, wallets: string[], funders: string[] = []): WalletCluster {
  return { id, wallets, funders, totalLamports: 0n, fundingSourceCount: funders.length };
}

function observed(report: EarlySlotReport): Observed {
  assert.equal(report.state, "observed");
  return report as Observed;
}

/** Freezes the input all the way down, so any write to it throws. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const part of Object.values(value)) frozen(part);
  }
  return value;
}

function shareWords(share: SupplyShare): string {
  return share.ppm === 0n && share.tokens > 0n ? "under 0.0001%" : String(Number(share.ppm) / 10_000) + "%";
}

/**
 * The reference for members and groups. The same input without clusters gives every
 * fact that a cluster cannot change. The cluster facts are then worked out the slow
 * way, with a search of all early buyers for each buyer and one more for each cluster.
 * A cluster is known by its position in the input, never by its id.
 */
function reference(input: EarlySlotInput, options: EarlySlotOptions = {}): Observed {
  const { clusters, ...withoutClusters } = input;
  const plain = observed(findEarlySlotBuyers(withoutClusters, options));
  if (clusters === undefined) return plain;
  const creator = input.creation?.creator ?? null;
  const positionOf = (wallet: string): number => clusters.findIndex(candidate => candidate.wallets.includes(wallet));
  const membersOf = (position: number): EarlySlotBuyer[] => plain.buyers.filter(buyer => positionOf(buyer.wallet) === position);
  const listsCreator = (position: number): boolean | null => creator === null ? null : clusters[position]!.wallets.includes(creator);

  const buyers = plain.buyers.map((buyer): EarlySlotBuyer => {
    const facts = buyer.facts.filter(fact => !fact.startsWith("cluster unavailable: "));
    assert.equal(facts.length, buyer.facts.length - 1);
    const position = positionOf(buyer.wallet);
    if (position === -1) {
      const reason = "no supplied cluster covers this wallet";
      return { ...buyer, cluster: { state: "unknown", reason }, facts: [...facts, "cluster unknown: " + reason + " (not evidence of independence)"] };
    }
    const { id, wallets, funders } = clusters[position]!;
    const others = membersOf(position).map(member => member.wallet).filter(wallet => wallet !== buyer.wallet);
    const withCreator = listsCreator(position);
    const count = others.length === 0 ? "no other early buyer" : others.length === 1 ? "1 other early buyer" : others.length + " other early buyers";
    facts.push("in cluster " + id + " (" + wallets.length + " wallets) with " + count);
    if (withCreator === true && buyer.wallet !== creator) facts.push("the creator is in the same cluster");
    return {
      ...buyer,
      cluster: { state: "observed", value: { clusterId: id, clusterSize: wallets.length, funders: [...funders], otherEarlyBuyers: others, withCreator } },
      facts,
    };
  });

  const groups: Observed["groups"] = [];
  const positions = plain.buyers.map(buyer => positionOf(buyer.wallet));
  for (const [order, position] of positions.entries()) {
    if (position === -1 || positions.indexOf(position) !== order) continue;
    const members = membersOf(position);
    const withCreator = listsCreator(position);
    if (members.length === 1 && (withCreator !== true || members[0]!.wallet === creator)) continue;
    const amounts = members.flatMap(member => member.evidence).map(id => input.buys.find(candidate => candidate.id === id)!.tokens ?? null);
    const missing = amounts.filter(amount => amount === null).length;
    const sum = amounts.reduce<bigint>((total, amount) => total + (amount ?? 0n), 0n);
    const tokens: SniperEvidence<bigint> = missing === 0
      ? { state: "observed", value: sum }
      : { state: "unknown", reason: "amount unknown for " + missing + " of " + amounts.length + " buys" };
    const supplyShare: SniperEvidence<SupplyShare> = input.totalSupply === null
      ? { state: "unavailable", reason: "total supply not observed" }
      : tokens.state === "observed"
        ? { state: "observed", value: { tokens: sum, totalSupply: input.totalSupply, ppm: (sum * 1_000_000n) / input.totalSupply } }
        : tokens;
    const { id, wallets, funders } = clusters[position]!;
    groups.push({
      clusterId: id,
      clusterSize: wallets.length,
      funders: [...funders],
      wallets: members.map(member => member.wallet),
      withCreator,
      tokens,
      supplyShare,
      facts: [
        members.length + (members.length === 1 ? " early buyer is" : " early buyers are") + " in cluster " + id + " (" + wallets.length + " wallets)",
        ...(funders.length === 0 ? [] : ["funders recorded for the cluster: " + funders.join(", ")]),
        ...(withCreator === true ? ["the creator is in this cluster"] : []),
        supplyShare.state === "observed"
          ? "together received " + shareWords(supplyShare.value) + " of supply inside the window"
          : "combined share of supply " + supplyShare.state + ": " + supplyShare.reason,
      ],
    });
  }
  const groupedWallets = groups.reduce((total, group) => total + group.wallets.length, 0);
  return { ...plain, buyers, groups, totals: { ...plain.totals, groupedWallets } };
}

/** Compares the whole report with the reference, and returns it. */
function same(input: EarlySlotInput, options: EarlySlotOptions = {}): Observed {
  const report = observed(findEarlySlotBuyers(frozen(input), options));
  const expected = reference(input, options);
  // One entry at a time first: the diff of two large unequal reports takes minutes to print.
  assert.deepEqual([report.buyers.length, report.groups.length], [expected.buyers.length, expected.groups.length]);
  for (const [i, buyer] of report.buyers.entries()) assert.deepEqual(buyer, expected.buyers[i]);
  for (const [i, group] of report.groups.entries()) assert.deepEqual(group, expected.groups[i]);
  assert.deepEqual(report, expected);
  return report;
}

function othersOf(report: Observed, wallet: string): string[] | null {
  const found = report.buyers.find(buyer => buyer.wallet === wallet);
  assert.ok(found, "missing buyer " + wallet);
  return found.cluster.state === "observed" ? found.cluster.value.otherEarlyBuyers : null;
}

/** `count` pairs of early buyers. The second halves arrive in reverse, so no pair is adjacent except the last. */
function pairs(count: number): EarlySlotInput {
  const left = Array.from({ length: count }, (_, i) => "left-" + String(i).padStart(4, "0"));
  const right = Array.from({ length: count }, (_, i) => "right-" + String(i).padStart(4, "0"));
  return {
    creation: { slot: S, txIndex: 0, creator: "dev" },
    totalSupply: SUPPLY,
    buys: [...left, ...[...right].reverse()].map((wallet, i) => buy("t" + i, wallet, 0, i + 1, BigInt(i))),
    clusters: left.map((wallet, i) => cluster("pair-" + i, [right[i]!, wallet], ["funder-" + i])),
  };
}

/** Elements that `filter` and `includes` walk during `run`: the search cost, measured without a clock. */
function searched(run: () => unknown): number {
  const { filter, includes } = Array.prototype;
  let elements = 0;
  Array.prototype.filter = function (this: unknown[], ...args: Parameters<typeof filter>) {
    elements += this.length;
    return filter.apply(this, args);
  } as typeof filter;
  Array.prototype.includes = function (this: unknown[], ...args: Parameters<typeof includes>) {
    elements += this.length;
    return includes.apply(this, args);
  };
  try {
    run();
  } finally {
    Array.prototype.filter = filter;
    Array.prototype.includes = includes;
  }
  return elements;
}

/** Every object and array inside a value, listed once per path to it. */
function reachable(value: unknown): object[] {
  if (typeof value !== "object" || value === null) return [];
  return [value, ...Object.values(value).flatMap(reachable)];
}

/** Two clusters with one id, a creator who did not buy, an outsider and an amount that is unknown. */
const MIXED: EarlySlotInput = {
  creation: { slot: S, txIndex: 0, creator: "dev" },
  totalSupply: SUPPLY,
  buys: [
    buy("t5", "e", 2, 1, 40n),
    buy("t3", "c", 1, 0, null),
    buy("t4", "a", 1, 3, 1_000n),
    buy("t2", "b", 0, 2, 50_000n),
    buy("t1", "a", 0, 1, 100_000n),
  ],
  clusters: [cluster("k", ["b", "dev"]), cluster("k", ["c", "a", "x"], ["f", "g"])],
};

describe("early members of supplied clusters", () => {
  test("a report with two clusters of one id matches a report written by hand", () => {
    const share = (tokens: bigint): SniperEvidence<SupplyShare> => ({ state: "observed", value: { tokens, totalSupply: SUPPLY, ppm: tokens } });
    const missing = { state: "unknown", reason: "amount unknown for 1 of 1 buys" } as const;
    const expected: Observed = {
      state: "observed",
      window: { creationSlot: S, creationTxIndex: 0, windowSlots: 3, lastSlot: S + 2 },
      buyers: [
        {
          wallet: "a", firstSlot: S, firstTxIndex: 1, slotDistance: 0, inCreationTransaction: false, creator: false, buyCount: 2, untimedBuys: 0,
          tokens: { state: "observed", value: 101_000n }, supplyShare: share(101_000n), dust: { state: "observed", value: false },
          cluster: { state: "observed", value: { clusterId: "k", clusterSize: 3, funders: ["f", "g"], otherEarlyBuyers: ["c"], withCreator: false } },
          evidence: ["t1", "t4"],
          facts: [
            "bought in the creation slot (slot 300000000)",
            "2 buys inside the window",
            "received 101000 base units inside the window (10.1% of supply)",
            "in cluster k (3 wallets) with 1 other early buyer",
          ],
        },
        {
          wallet: "b", firstSlot: S, firstTxIndex: 2, slotDistance: 0, inCreationTransaction: false, creator: false, buyCount: 1, untimedBuys: 0,
          tokens: { state: "observed", value: 50_000n }, supplyShare: share(50_000n), dust: { state: "observed", value: false },
          cluster: { state: "observed", value: { clusterId: "k", clusterSize: 2, funders: [], otherEarlyBuyers: [], withCreator: true } },
          evidence: ["t2"],
          facts: [
            "bought in the creation slot (slot 300000000)",
            "received 50000 base units inside the window (5% of supply)",
            "in cluster k (2 wallets) with no other early buyer",
            "the creator is in the same cluster",
          ],
        },
        {
          wallet: "c", firstSlot: S + 1, firstTxIndex: 0, slotDistance: 1, inCreationTransaction: false, creator: false, buyCount: 1, untimedBuys: 0,
          tokens: missing, supplyShare: missing, dust: missing,
          cluster: { state: "observed", value: { clusterId: "k", clusterSize: 3, funders: ["f", "g"], otherEarlyBuyers: ["a"], withCreator: false } },
          evidence: ["t3"],
          facts: [
            "first bought 1 slot after creation (slot 300000001)",
            "amount unknown for 1 of 1 buys",
            "in cluster k (3 wallets) with 1 other early buyer",
          ],
        },
        {
          wallet: "e", firstSlot: S + 2, firstTxIndex: 1, slotDistance: 2, inCreationTransaction: false, creator: false, buyCount: 1, untimedBuys: 0,
          tokens: { state: "observed", value: 40n }, supplyShare: share(40n), dust: { state: "observed", value: true },
          cluster: { state: "unknown", reason: "no supplied cluster covers this wallet" },
          evidence: ["t5"],
          facts: [
            "first bought 2 slots after creation (slot 300000002)",
            "received 40 base units inside the window (0.004% of supply)",
            "dust: below 0.01% of supply",
            "cluster unknown: no supplied cluster covers this wallet (not evidence of independence)",
          ],
        },
      ],
      groups: [
        {
          clusterId: "k", clusterSize: 3, funders: ["f", "g"], wallets: ["a", "c"], withCreator: false,
          tokens: { state: "unknown", reason: "amount unknown for 1 of 3 buys" },
          supplyShare: { state: "unknown", reason: "amount unknown for 1 of 3 buys" },
          facts: [
            "2 early buyers are in cluster k (3 wallets)",
            "funders recorded for the cluster: f, g",
            "combined share of supply unknown: amount unknown for 1 of 3 buys",
          ],
        },
        {
          clusterId: "k", clusterSize: 2, funders: [], wallets: ["b"], withCreator: true,
          tokens: { state: "observed", value: 50_000n }, supplyShare: share(50_000n),
          facts: [
            "1 early buyer is in cluster k (2 wallets)",
            "the creator is in this cluster",
            "together received 5% of supply inside the window",
          ],
        },
      ],
      totals: {
        wallets: 4, dustWallets: 1, groupedWallets: 3,
        tokens: { state: "unknown", reason: "amount unknown for 1 of 5 buys" },
        supplyShare: { state: "unknown", reason: "amount unknown for 1 of 5 buys" },
      },
      coverage: { supplied: 5, replays: 0, inWindow: 5, afterWindow: 0, selfTransfers: 0, untimed: 0, unattributed: 0, complete: false },
      limitations: [
        "Buying early is a timing fact, not misconduct. No intent is inferred.",
        "The list covers only the supplied buys; a short or empty list never shows that no early buying happened.",
        "Cluster membership is shared-funding or co-signing evidence, " + "not proof of one owner.",
        "Token amounts are gross receipts inside the window, not current holdings.",
        "The buy set is not established as complete, " + "so every count is a lower bound.",
      ],
    };
    assert.deepEqual(findEarlySlotBuyers(frozen(MIXED)), expected);
    // The reference is held to the same hand-written report.
    assert.deepEqual(reference(MIXED), expected);
  });

  test("absent cluster evidence is unavailable, an empty cluster list is unknown", () => {
    const { clusters: _clusters, ...none } = MIXED;
    const absent = observed(findEarlySlotBuyers(none));
    assert.deepEqual(absent.buyers.map(buyer => buyer.cluster), absent.buyers.map(() => ({ state: "unavailable", reason: "no cluster evidence was supplied" })));
    assert.ok(absent.buyers.every(buyer => buyer.facts.at(-1) === "cluster unavailable: no cluster evidence was supplied (not evidence of independence)"));
    assert.deepEqual(absent.groups, []);
    assert.equal(absent.totals.groupedWallets, 0);

    const empty = same({ ...MIXED, clusters: [] });
    assert.ok(empty.buyers.every(buyer => buyer.cluster.state === "unknown"));
    assert.deepEqual(empty.groups, []);
  });

  test("one large cluster lists every other member for each buyer", () => {
    const wallets = Array.from({ length: 150 }, (_, i) => "m-" + String(i).padStart(3, "0"));
    const report = same({
      creation: { slot: S, txIndex: 0, creator: "dev" },
      totalSupply: SUPPLY,
      buys: wallets.map((wallet, i) => buy("t" + i, wallet, i % 3, i + 1, BigInt(i))),
      clusters: [cluster("large", ["dev", ...[...wallets].reverse()], ["f"])],
    });
    const entry = report.buyers.map(buyer => buyer.wallet);
    assert.equal(entry.length, 150);
    assert.deepEqual(entry.slice(0, 3), ["m-000", "m-003", "m-006"]);
    for (const [i, wallet] of entry.entries()) assert.deepEqual(othersOf(report, wallet), [...entry.slice(0, i), ...entry.slice(i + 1)]);
    assert.deepEqual(report.groups.map(group => [group.wallets, group.withCreator]), [[entry, true]]);
    assert.deepEqual(report.groups[0]?.tokens, { state: "observed", value: 11_175n });
  });

  test("many pairs keep the order of their first early member", () => {
    const report = same(pairs(60));
    assert.equal(report.groups.length, 60);
    assert.deepEqual(report.groups.map(group => group.clusterId), Array.from({ length: 60 }, (_, i) => "pair-" + i));
    assert.deepEqual(report.groups[7]?.wallets, ["left-0007", "right-0007"]);
    assert.deepEqual(othersOf(report, "right-0059"), ["left-0059"]);
    assert.equal(report.totals.groupedWallets, 120);
  });

  test("clusters sharing an id stay separate even when their buyers alternate", () => {
    const report = same({
      ...MIXED,
      buys: ["a", "p", "b", "q", "c"].map((wallet, i) => buy("t" + i, wallet, 0, i + 1, 10n)),
      clusters: [cluster("k", ["p", "q"]), cluster("k", ["a", "b", "c"]), cluster("k", ["y", "z"])],
    });
    assert.deepEqual(report.groups.map(group => [group.clusterId, group.wallets]), [["k", ["a", "b", "c"]], ["k", ["p", "q"]]]);
    assert.deepEqual(othersOf(report, "b"), ["a", "c"]);
    assert.deepEqual(othersOf(report, "q"), ["p"]);
  });

  test("one early member forms a group only beside a creator who is someone else", () => {
    const clusters = [cluster("k", ["x", "dev", "late", "vague", "mover"])];
    const creation = { slot: S, txIndex: 0, creator: "dev" };
    // The others bought too late, at an unknown time, or only from themselves.
    const others = [buy("t2", "late", 3, 0, 9n), buy("t3", "vague", null, null, 9n), buy("t4", "mover", 0, 5, 9n, "mover")];
    const input: EarlySlotInput = { creation, totalSupply: SUPPLY, clusters, buys: [buy("t1", "x", 1, 0, 10n), ...others] };
    const beside = same(input);
    assert.deepEqual(beside.groups.map(group => [group.wallets, group.withCreator, group.tokens]), [[["x"], true, { state: "observed", value: 10n }]]);
    assert.deepEqual(othersOf(beside, "x"), []);

    // With a window that reaches the late buy, the same cluster has two members.
    assert.deepEqual(same(input, { windowSlots: 4 }).groups.map(group => group.wallets), [["x", "late"]]);
    // The creator buying alone is not a group, and neither is a lone buyer without the creator.
    assert.deepEqual(same({ ...input, buys: [buy("t1", "dev", 1, 0, 10n), ...others] }).groups, []);
    assert.deepEqual(same({ ...input, creation: { ...creation, creator: "stranger" } }).groups, []);
    // The creator and one more early buyer are two members.
    assert.deepEqual(same({ ...input, buys: [...input.buys, buy("t5", "dev", 0, 1, 1n)] }).groups.map(group => group.wallets), [["dev", "x"]]);
  });

  test("buyers outside every cluster stay unknown and join no group", () => {
    const report = same({ ...MIXED, clusters: [cluster("elsewhere", ["y", "z", "dev"], ["f"]), cluster("nobody", [])] });
    assert.deepEqual(report.buyers.map(buyer => buyer.cluster.state), ["unknown", "unknown", "unknown", "unknown"]);
    assert.ok(report.buyers.every(buyer => buyer.facts.some(fact => fact.endsWith("(not evidence of independence)"))));
    assert.deepEqual(report.groups, []);
    assert.equal(report.totals.groupedWallets, 0);
  });

  test("an unknown creator leaves the creator link null, never false", () => {
    for (const creation of [{ slot: S, txIndex: 0 }, { slot: S, txIndex: 0, creator: null }]) {
      const report = same({ ...MIXED, creation });
      assert.deepEqual(report.buyers.map(buyer => buyer.cluster.state === "observed" ? buyer.cluster.value.withCreator : "none"), [null, null, null, "none"]);
      assert.deepEqual(report.groups.map(group => [group.wallets, group.withCreator]), [[["a", "c"], null]]);
    }
  });

  test("unknown amounts and an unknown supply stay distinct in a group", () => {
    const amounts = same(MIXED).groups[0];
    assert.deepEqual(amounts?.supplyShare, { state: "unknown", reason: "amount unknown for 1 of 3 buys" });
    const supply = same({ ...MIXED, totalSupply: null }).groups;
    assert.deepEqual(supply.map(group => group.supplyShare.state), ["unavailable", "unavailable"]);
    assert.deepEqual(supply.map(group => group.tokens.state), ["unknown", "observed"]);
    assert.equal(supply[0]?.facts.at(-1), "combined share of supply unavailable: total supply not observed");
  });

  test("prototype-shaped wallets are ordinary members", () => {
    const names = ["__proto__", "constructor", "toString", "hasOwnProperty"];
    const report = same({
      ...MIXED,
      buys: names.map((wallet, i) => buy("t" + i, wallet, 0, i + 1, 10n)),
      clusters: [cluster("__proto__", ["toString", "__proto__"]), cluster("plain", ["valueOf"])],
    });
    assert.deepEqual(report.groups.map(group => group.wallets), [["__proto__", "toString"]]);
    assert.equal(othersOf(report, "constructor"), null);
  });

  test("a wallet covered twice is still refused", () => {
    const once = cluster("k", ["a", "b"]);
    assert.throws(() => findEarlySlotBuyers({ ...MIXED, clusters: [once, once] }), /more than one cluster/);
    assert.throws(() => findEarlySlotBuyers({ ...MIXED, clusters: [cluster("k", ["a", "a"])] }), /more than one cluster/);
    const empty = cluster("k", []);
    same({ ...MIXED, clusters: [empty, once, empty] });
  });

  test("clusters built from funding and co-signing evidence match the reference", () => {
    const clusterer = new WalletClusterer();
    clusterer.addFunding({ wallet: "a", funder: "f", lamports: 5n });
    clusterer.addFunding({ wallet: "c", funder: "f", lamports: 5n });
    clusterer.union("b", "dev");
    const report = same({ ...MIXED, clusters: clusterer.clusters() });
    assert.deepEqual(report.groups.map(group => group.wallets), [["a", "c"], ["b"]]);
  });

  test("the order of the supplied buys and clusters changes nothing", () => {
    const base = pairs(8);
    const input = { ...base, buys: [...base.buys, ...MIXED.buys.map(item => ({ ...item, id: "m" + item.id }))], clusters: [...base.clusters!, ...MIXED.clusters!] };
    const expected = same(input);
    assert.equal(expected.groups.length, 10);
    const shuffled = <T>(values: readonly T[]): fc.Arbitrary<T[]> => fc.shuffledSubarray([...values], { minLength: values.length });
    fc.assert(fc.property(shuffled(input.buys), shuffled(input.clusters), (buys, clusters) => {
      assert.deepEqual(findEarlySlotBuyers({ ...input, buys, clusters }), expected);
    }), { seed: 2008, numRuns: 100 });
  });

  test("random inputs match the reference in every field", () => {
    const names = ["w0", "w1", "w2", "w3", "w4", "w5", "w6", "w7", "dev", "__proto__"];
    const seen = { sameId: 0, creatorOnly: 0, unknownTokens: 0, outside: 0, unavailableShare: 0 };
    fc.assert(fc.property(
      // Which cluster each wallet is in; the last value means none.
      fc.array(fc.nat(4), { minLength: names.length, maxLength: names.length }),
      fc.array(fc.constantFrom("k", "l"), { minLength: 4, maxLength: 4 }),
      fc.constantFrom("dev", "w0", null),
      fc.constantFrom(SUPPLY, 7n * SUPPLY, null),
      fc.array(fc.record({
        wallet: fc.option(fc.constantFrom(...names), { freq: 12 }),
        offset: fc.option(fc.nat(4), { freq: 12 }),
        txIndex: fc.option(fc.nat(6), { freq: 6 }),
        tokens: fc.option(fc.constantFrom(0n, 1n, 99n, 100n, 33_333n), { freq: 8 }),
        self: fc.nat(9),
      }), { minLength: 8, maxLength: 24 }),
      fc.constantFrom(1, 3, 4),
      (homes, ids, creator, totalSupply, drafts, windowSlots) => {
        const report = same({
          creation: { slot: S, txIndex: 0, creator },
          totalSupply,
          buys: drafts.map(({ wallet, offset, txIndex, tokens, self }, i) => buy("t" + i, wallet, offset, txIndex, tokens, self === 0 && wallet !== null ? wallet : CURVE)),
          clusters: ids.map((id, home) => cluster(id, names.filter((_, i) => homes[i] === home), home % 2 === 0 ? [] : ["f" + home, "f"])),
        }, { windowSlots });
        const groupIds = report.groups.map(group => group.clusterId);
        if (new Set(groupIds).size < groupIds.length) seen.sameId += 1;
        if (report.groups.some(group => group.wallets.length === 1)) seen.creatorOnly += 1;
        if (report.groups.some(group => group.tokens.state === "unknown")) seen.unknownTokens += 1;
        if (report.groups.length > 0 && report.buyers.some(buyer => buyer.cluster.state === "unknown")) seen.outside += 1;
        if (report.groups.some(group => group.supplyShare.state === "unavailable")) seen.unavailableShare += 1;
      },
    ), { seed: 2008, numRuns: 400 });
    // The seed is fixed, so these counts show that the cases above really occurred.
    for (const [name, count] of Object.entries(seen)) assert.ok(count >= 20, name + " occurred only " + count + " times");
  });
});

describe("cost and ownership of the member lists", () => {
  test("twice as many pairs cost twice the searching, not four times", () => {
    const small = pairs(40);
    const large = pairs(80);
    assert.equal(searched(() => findEarlySlotBuyers(large)), 2 * searched(() => findEarlySlotBuyers(small)));
    // The counter does see a rescan: the reference searches the whole list for each buyer.
    assert.ok(searched(() => reference(large)) > 3 * searched(() => reference(small)));
  });

  test("each cluster is asked for the creator once, and only when it has an early buyer", () => {
    const asked = [0, 0, 0];
    const clusters = [["a", "b", "c", "dev"], ["e", "y"], ["z", "x"]].map((wallets, position) => {
      const native = wallets.includes.bind(wallets);
      Object.defineProperty(wallets, "includes", {
        value: (wallet: string) => { asked[position]! += 1; return native(wallet); },
      });
      return cluster("k" + position, wallets);
    });
    const known = observed(findEarlySlotBuyers({ ...MIXED, clusters }));
    assert.deepEqual(known.groups.map(group => [group.wallets, group.withCreator]), [[["a", "b", "c"], true]]);
    assert.deepEqual(asked, [1, 1, 0]);
    asked.fill(0);
    findEarlySlotBuyers({ ...MIXED, clusters, creation: { slot: S } });
    assert.deepEqual(asked, [0, 0, 0]);
  });

  test("no two fields of a report share a list or reuse an input list", () => {
    for (const input of [MIXED, pairs(5)]) {
      const report = observed(findEarlySlotBuyers(input));
      const parts = reachable(report);
      assert.equal(new Set(parts).size, parts.length);
      const supplied = new Set(reachable(input));
      assert.ok(parts.every(part => !supplied.has(part)));
    }
  });

  test("editing one list of a report leaves every other field alone", () => {
    const pristine = observed(findEarlySlotBuyers(MIXED));
    const edited = observed(findEarlySlotBuyers(MIXED));
    edited.groups[0]!.wallets.push("edited");
    edited.groups[0]!.funders.length = 0;
    assert.deepEqual(edited.buyers, pristine.buyers);
    assert.deepEqual(edited.totals, pristine.totals);
    const first = edited.buyers[0]!.cluster;
    assert.ok(first.state === "observed");
    first.value.otherEarlyBuyers.length = 0;
    first.value.funders.push("edited");
    assert.deepEqual(edited.buyers.slice(1), pristine.buyers.slice(1));
    assert.deepEqual(edited.groups.slice(1), pristine.groups.slice(1));
    assert.deepEqual(findEarlySlotBuyers(MIXED), pristine);
  });
});
