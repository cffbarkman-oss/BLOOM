import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { WalletClusterer } from "../src/clusters.js";
import {
  findEarlySlotBuyers,
  type EarlyBuyObservation,
  type EarlySlotBuyer,
  type EarlySlotInput,
  type EarlySlotReport,
} from "../src/snipers.js";

// Synthetic fixtures only: a pump.fun-sized mint (1e9 tokens with 6 decimals).
const S = 300_000_000;
const SUPPLY = 1_000_000_000_000_000n;
const PCT = SUPPLY / 100n;
const CURVE = "synthetic-curve";

function buy(id: string, wallet: string | undefined, offset: number | undefined, txIndex: number | undefined, tokens: bigint | undefined, from: string = CURVE): EarlyBuyObservation {
  return {
    id,
    ...(wallet === undefined ? {} : { wallet }),
    ...(offset === undefined ? {} : { slot: S + offset }),
    ...(txIndex === undefined ? {} : { txIndex }),
    ...(tokens === undefined ? {} : { tokens }),
    from,
  };
}

function observed(report: EarlySlotReport): Extract<EarlySlotReport, { state: "observed" }> {
  assert.equal(report.state, "observed");
  return report as Extract<EarlySlotReport, { state: "observed" }>;
}

function buyerOf(report: EarlySlotReport, wallet: string): EarlySlotBuyer {
  const found = observed(report).buyers.find(buyer => buyer.wallet === wallet);
  assert.ok(found, "missing buyer " + wallet);
  return found;
}

const NORMAL: EarlySlotInput = {
  creation: { slot: S, txIndex: 4, creator: "dev" },
  totalSupply: SUPPLY,
  buys: [
    buy("t5", "late", 3, 0, 10n * PCT),
    buy("t4", "c", 2, 3, PCT),
    buy("t2", "a", 0, 7, 5n * PCT),
    buy("t1", "dev", 0, 4, 2n * PCT),
    buy("t3", "b", 1, 0, 3n * PCT),
  ],
};

describe("early-slot buyers relative to creation", () => {
  test("lists wallets in the first slots with distance, share and creation facts", () => {
    const report = observed(findEarlySlotBuyers(NORMAL));
    assert.deepEqual(report.window, { creationSlot: S, creationTxIndex: 4, windowSlots: 3, lastSlot: S + 2 });
    assert.deepEqual(report.buyers.map(buyer => buyer.wallet), ["dev", "a", "b", "c"]);
    assert.deepEqual(report.buyers.map(buyer => buyer.slotDistance), [0, 0, 1, 2]);

    const dev = buyerOf(report, "dev");
    assert.equal(dev.inCreationTransaction, true);
    assert.equal(dev.creator, true);
    assert.deepEqual(dev.evidence, ["t1"]);
    assert.ok(dev.facts.includes("bought inside the creation transaction"));
    assert.ok(dev.facts.includes("is the token creator"));

    const a = buyerOf(report, "a");
    assert.equal(a.inCreationTransaction, false);
    assert.equal(a.creator, false);
    assert.equal(a.firstTxIndex, 7);
    assert.deepEqual(a.supplyShare, { state: "observed", value: { tokens: 5n * PCT, totalSupply: SUPPLY, ppm: 50_000n } });
    assert.deepEqual(a.dust, { state: "observed", value: false });
    assert.ok(a.facts.includes("bought in the creation slot (slot " + S + ")"));
    assert.ok(a.facts.includes("received " + (5n * PCT).toString() + " base units inside the window (5% of supply)"));
    assert.ok(buyerOf(report, "c").facts.includes("first bought 2 slots after creation (slot " + (S + 2) + ")"));

    assert.deepEqual(report.totals.tokens, { state: "observed", value: 11n * PCT });
    assert.equal(report.totals.supplyShare.state === "observed" && report.totals.supplyShare.value.ppm, 110_000n);
    assert.deepEqual(report.coverage, {
      supplied: 5, replays: 0, inWindow: 4, afterWindow: 1, selfTransfers: 0, untimed: 0, unattributed: 0, complete: false,
    });
    assert.match(report.limitations.join(" "), /lower bound/);
  });

  test("the window option sets how many slots count, creation slot included", () => {
    const one = observed(findEarlySlotBuyers(NORMAL, { windowSlots: 1 }));
    assert.equal(one.window.lastSlot, S);
    assert.deepEqual(one.buyers.map(buyer => buyer.wallet), ["dev", "a"]);
    assert.equal(one.coverage.afterWindow, 3);
    const wide = observed(findEarlySlotBuyers(NORMAL, { windowSlots: 4 }));
    assert.deepEqual(wide.buyers.map(buyer => buyer.wallet), ["dev", "a", "b", "c", "late"]);
    for (const windowSlots of [0, -1, 1.5, Number.NaN]) {
      assert.throws(() => findEarlySlotBuyers(NORMAL, { windowSlots }), RangeError);
    }
  });

  test("cluster facts come from WalletClusterer output and name the creator link", () => {
    const clusterer = new WalletClusterer();
    clusterer.addFunding({ wallet: "a", funder: "f", lamports: 1_000n });
    clusterer.addFunding({ wallet: "b", funder: "f", lamports: 1_000n });
    clusterer.addFunding({ wallet: "c", funder: "dev", lamports: 1_000n });
    const report = observed(findEarlySlotBuyers({ ...NORMAL, clusters: clusterer.clusters() }));

    const a = buyerOf(report, "a");
    assert.equal(a.cluster.state, "observed");
    assert.deepEqual(a.cluster.state === "observed" && a.cluster.value.otherEarlyBuyers, ["b"]);
    assert.deepEqual(a.cluster.state === "observed" && a.cluster.value.funders, ["f"]);
    assert.equal(a.cluster.state === "observed" && a.cluster.value.withCreator, false);

    const c = buyerOf(report, "c");
    assert.equal(c.cluster.state === "observed" && c.cluster.value.withCreator, true);
    assert.ok(c.facts.includes("the creator is in the same cluster"));

    assert.deepEqual(report.groups.map(group => group.wallets), [["dev", "c"], ["a", "b"]]);
    assert.equal(report.groups[0]?.withCreator, true);
    assert.deepEqual(report.groups[1]?.supplyShare, { state: "observed", value: { tokens: 8n * PCT, totalSupply: SUPPLY, ppm: 80_000n } });
    assert.ok(report.groups[1]?.facts.includes("together received 8% of supply inside the window"));
    assert.equal(report.totals.groupedWallets, 4);
  });

  test("a wallet outside every supplied cluster is unknown, never independent", () => {
    const clusterer = new WalletClusterer();
    clusterer.addFunding({ wallet: "a", funder: "f" });
    const report = observed(findEarlySlotBuyers({ ...NORMAL, clusters: clusterer.clusters() }));
    const b = buyerOf(report, "b");
    assert.deepEqual(b.cluster, { state: "unknown", reason: "no supplied cluster covers this wallet" });
    assert.ok(b.facts.some(fact => fact.includes("not evidence of independence")));
    assert.equal(buyerOf(report, "a").cluster.state, "observed");
    assert.deepEqual(report.groups, []);

    const none = observed(findEarlySlotBuyers(NORMAL));
    assert.ok(none.buyers.every(buyer => buyer.cluster.state === "unavailable"));
    assert.deepEqual(none.groups, []);
  });

  test("one early buyer funded by a creator who did not buy still forms a group", () => {
    const clusterer = new WalletClusterer();
    clusterer.addFunding({ wallet: "x", funder: "dev" });
    clusterer.addFunding({ wallet: "dev", funder: "dev" });
    const linked = observed(findEarlySlotBuyers({
      creation: { slot: S, creator: "dev" },
      totalSupply: SUPPLY,
      buys: [buy("t1", "x", 1, 0, PCT)],
      clusters: clusterer.clusters(),
    }));
    assert.deepEqual(linked.groups.map(group => [group.wallets, group.withCreator]), [[["x"], true]]);

    const alone = new WalletClusterer();
    alone.addFunding({ wallet: "dev", funder: "dev" });
    const creatorOnly = observed(findEarlySlotBuyers({
      creation: { slot: S, creator: "dev" },
      totalSupply: SUPPLY,
      buys: [buy("t1", "dev", 0, 0, PCT)],
      clusters: alone.clusters(),
    }));
    assert.deepEqual(creatorOnly.groups, []);
    assert.deepEqual(creatorOnly.buyers[0]?.cluster.state === "observed" && creatorOnly.buyers[0].cluster.value.otherEarlyBuyers, []);
  });

  test("a wallet listed in two supplied clusters is contradictory and throws", () => {
    const clusters = [
      { id: "k1", wallets: ["a", "f"], funders: ["f"], totalLamports: 0n, fundingSourceCount: 1 },
      { id: "k2", wallets: ["a", "g"], funders: ["g"], totalLamports: 0n, fundingSourceCount: 1 },
    ];
    assert.throws(() => findEarlySlotBuyers({ ...NORMAL, clusters }), /more than one cluster/);
  });

  test("dust wallets are listed and marked, and cannot bury a large buyer", () => {
    const buys: EarlyBuyObservation[] = [];
    for (let i = 0; i < 20; i += 1) buys.push(buy("d" + i, "dust-" + String(i).padStart(2, "0"), 0, i, 1_000_000n));
    buys.push(buy("big", "whale", 0, 25, 30n * PCT));
    const report = observed(findEarlySlotBuyers({ creation: { slot: S, txIndex: 0 }, totalSupply: SUPPLY, buys }));
    assert.equal(report.totals.wallets, 21);
    assert.equal(report.totals.dustWallets, 20);
    const dust = buyerOf(report, "dust-07");
    assert.deepEqual(dust.dust, { state: "observed", value: true });
    assert.ok(dust.facts.includes("dust: below 0.01% of supply"));
    assert.ok(dust.facts.includes("received 1000000 base units inside the window (under 0.0001% of supply)"));
    assert.deepEqual(buyerOf(report, "whale").dust, { state: "observed", value: false });
    assert.equal(report.buyers.at(-1)?.wallet, "whale");
  });

  test("split buys are summed per wallet before the dust check", () => {
    const pieces = [0, 1, 2, 3, 4].map(i => buy("p" + i, "splitter", i % 2, 10 + i, 30_000_000_000n));
    const report = observed(findEarlySlotBuyers({ creation: { slot: S }, totalSupply: SUPPLY, buys: pieces }));
    const splitter = buyerOf(report, "splitter");
    assert.equal(splitter.buyCount, 5);
    assert.deepEqual(splitter.evidence, ["p0", "p2", "p4", "p1", "p3"]);
    assert.equal(splitter.supplyShare.state === "observed" && splitter.supplyShare.value.ppm, 150n);
    assert.deepEqual(splitter.dust, { state: "observed", value: false });
    assert.ok(splitter.facts.includes("5 buys inside the window"));
    const each = observed(findEarlySlotBuyers({ creation: { slot: S }, totalSupply: SUPPLY, buys: [pieces[0]!] }));
    assert.deepEqual(each.buyers[0]?.dust, { state: "observed", value: true });
  });

  test("the dust threshold is configurable and a zero receipt is always dust", () => {
    const input: EarlySlotInput = {
      creation: { slot: S },
      totalSupply: SUPPLY,
      buys: [buy("t1", "a", 0, 1, PCT), buy("t2", "z", 0, 2, 0n)],
    };
    const strict = observed(findEarlySlotBuyers(input, { dustPpm: 20_000n }));
    assert.deepEqual(buyerOf(strict, "a").dust, { state: "observed", value: true });
    const off = observed(findEarlySlotBuyers(input, { dustPpm: 0n }));
    assert.deepEqual(buyerOf(off, "a").dust, { state: "observed", value: false });
    assert.deepEqual(buyerOf(off, "z").dust, { state: "observed", value: true });
    for (const dustPpm of [-1n, 1_000_001n]) assert.throws(() => findEarlySlotBuyers(input, { dustPpm }), RangeError);
  });

  test("self-transfers are not acquisitions and are counted apart", () => {
    const report = observed(findEarlySlotBuyers({
      creation: { slot: S },
      totalSupply: SUPPLY,
      buys: [
        buy("s1", "mover", 0, 1, 40n * PCT, "mover"),
        buy("s2", "a", 0, 2, PCT, "a"),
        buy("s3", "a", 1, 0, 2n * PCT),
      ],
    }));
    assert.deepEqual(report.buyers.map(buyer => buyer.wallet), ["a"]);
    assert.deepEqual(buyerOf(report, "a").evidence, ["s3"]);
    assert.equal(buyerOf(report, "a").slotDistance, 1);
    assert.equal(report.coverage.selfTransfers, 2);
    assert.equal(report.coverage.inWindow, 1);
    assert.deepEqual(report.totals.tokens, { state: "observed", value: 2n * PCT });
  });

  test("a missing creation slot is unavailable, not an empty list", () => {
    const report = findEarlySlotBuyers({ ...NORMAL, creation: null });
    assert.equal(report.state, "unavailable");
    assert.ok(report.state === "unavailable" && /creation slot not observed/.test(report.reason));
    assert.equal(report.supplied, 5);
    assert.equal("buyers" in report, false);
    assert.throws(() => findEarlySlotBuyers({ ...NORMAL, creation: null, buys: [buy("t1", "a", 0, 0, -1n)] }), RangeError);
  });

  test("missing amounts, supply and positions stay unknown or unavailable", () => {
    const report = observed(findEarlySlotBuyers({
      creation: { slot: S },
      totalSupply: null,
      buys: [buy("t1", "a", 0, undefined, PCT), buy("t2", "a", 1, 0, undefined), buy("t3", "b", 0, 3, PCT)],
    }));
    const a = buyerOf(report, "a");
    assert.deepEqual(a.tokens, { state: "unknown", reason: "amount unknown for 1 of 2 buys" });
    assert.equal(a.supplyShare.state, "unavailable");
    assert.equal(a.dust.state, "unknown");
    assert.equal(a.firstTxIndex, null);
    assert.equal(a.inCreationTransaction, null);
    assert.equal(a.creator, null);
    assert.ok(a.facts.includes("amount unknown for 1 of 2 buys"));
    const b = buyerOf(report, "b");
    assert.deepEqual(b.tokens, { state: "observed", value: PCT });
    assert.deepEqual(b.supplyShare, { state: "unavailable", reason: "total supply not observed" });
    assert.equal(b.dust.state, "unavailable");
    assert.ok(b.facts.includes("share of supply unavailable: total supply not observed"));
    assert.equal(report.totals.tokens.state, "unknown");
    assert.equal(report.totals.supplyShare.state, "unavailable");
    assert.deepEqual(report.buyers.map(buyer => buyer.wallet), ["b", "a"]);
  });

  test("unattributed and untimed buys make the set incomplete and are reported", () => {
    const report = observed(findEarlySlotBuyers({
      creation: { slot: S, txIndex: 0 },
      totalSupply: SUPPLY,
      buysComplete: true,
      buys: [buy("t1", undefined, 0, 2, 9n * PCT), buy("t2", "a", undefined, undefined, PCT), buy("t3", "a", 1, 0, PCT)],
    }));
    assert.equal(report.coverage.unattributed, 1);
    assert.equal(report.coverage.untimed, 1);
    assert.equal(report.coverage.complete, false);
    const a = buyerOf(report, "a");
    assert.equal(a.untimedBuys, 1);
    assert.ok(a.facts.includes("1 more buy has no slot and may belong in the window"));

    const clean = observed(findEarlySlotBuyers({ ...NORMAL, buysComplete: true }));
    assert.equal(clean.coverage.complete, true);
    assert.doesNotMatch(clean.limitations.join(" "), /lower bound/);
  });

  test("identical replays count once and a reused id with new facts throws", () => {
    const report = observed(findEarlySlotBuyers({ ...NORMAL, buys: [...NORMAL.buys, buy("t2", "a", 0, 7, 5n * PCT)] }));
    assert.equal(report.coverage.replays, 1);
    assert.equal(buyerOf(report, "a").buyCount, 1);
    assert.throws(
      () => findEarlySlotBuyers({ ...NORMAL, buys: [...NORMAL.buys, buy("t2", "a", 0, 7, 6n * PCT)] }),
      /conflicting buy occurrence/,
    );
  });

  test("a buy before the recorded creation throws, whoever bought", () => {
    const base = { creation: { slot: S, txIndex: 5 }, totalSupply: SUPPLY };
    assert.throws(() => findEarlySlotBuyers({ ...base, buys: [buy("t1", "a", -1, 0, PCT)] }), /precedes the recorded creation/);
    assert.throws(() => findEarlySlotBuyers({ ...base, buys: [buy("t1", "a", 0, 4, PCT)] }), /precedes/);
    assert.throws(() => findEarlySlotBuyers({ ...base, buys: [buy("t1", undefined, 0, 1, PCT)] }), /precedes/);
    assert.throws(() => findEarlySlotBuyers({ ...base, buys: [buy("t1", "m", -2, 0, PCT, "m")] }), /precedes/);
    const same = observed(findEarlySlotBuyers({ ...base, buys: [buy("t1", "a", 0, 5, PCT)] }));
    assert.equal(same.buyers[0]?.inCreationTransaction, true);
  });

  test("malformed or impossible evidence is refused", () => {
    const one = (patch: Partial<EarlyBuyObservation>) => ({ ...NORMAL, buys: [{ ...buy("t1", "a", 0, 5, PCT), ...patch }] });
    assert.throws(() => findEarlySlotBuyers(one({ tokens: SUPPLY + 1n })), /exceeds total supply/);
    assert.throws(() => findEarlySlotBuyers(one({ tokens: -1n })), RangeError);
    assert.throws(() => findEarlySlotBuyers(one({ slot: S + 0.5 })), RangeError);
    assert.throws(() => findEarlySlotBuyers(one({ txIndex: -1 })), RangeError);
    assert.throws(() => findEarlySlotBuyers(one({ wallet: "  " })), TypeError);
    assert.throws(() => findEarlySlotBuyers(one({ id: "" })), TypeError);
    assert.throws(() => findEarlySlotBuyers({ ...NORMAL, totalSupply: 0n }), RangeError);
    assert.throws(() => findEarlySlotBuyers({ ...NORMAL, creation: { slot: -1 } }), RangeError);
    assert.throws(() => findEarlySlotBuyers({ ...NORMAL, creation: { slot: S, creator: "" } }), TypeError);
    assert.throws(() => findEarlySlotBuyers({ ...NORMAL, buys: [null as unknown as EarlyBuyObservation] }), TypeError);
  });

  test("the window end must stay inside the safe slot range", () => {
    const edge = { creation: { slot: Number.MAX_SAFE_INTEGER }, totalSupply: SUPPLY, buys: [] };
    assert.throws(() => findEarlySlotBuyers(edge, { windowSlots: 2 }), /safe slot range/);
    assert.equal(observed(findEarlySlotBuyers(edge, { windowSlots: 1 })).window.lastSlot, Number.MAX_SAFE_INTEGER);
  });

  test("prototype-shaped wallet and id names are ordinary keys", () => {
    const report = observed(findEarlySlotBuyers({
      creation: { slot: S },
      totalSupply: SUPPLY,
      buys: [buy("__proto__", "__proto__", 0, 1, PCT), buy("constructor", "constructor", 0, 2, PCT), buy("t3", "toString", 1, 0, PCT)],
    }));
    assert.deepEqual(report.buyers.map(buyer => buyer.wallet), ["__proto__", "constructor", "toString"]);
    assert.deepEqual(report.buyers.map(buyer => buyer.evidence), [["__proto__"], ["constructor"], ["t3"]]);
  });

  test("the report does not depend on input order", () => {
    const clusterer = new WalletClusterer();
    clusterer.addFunding({ wallet: "a", funder: "f" });
    clusterer.addFunding({ wallet: "b", funder: "f" });
    const buys = [
      ...NORMAL.buys,
      buy("u1", "b", 1, undefined, PCT),
      buy("u2", "e", 1, undefined, PCT),
      buy("u3", "d", 1, undefined, PCT),
      buy("u4", "a", 2, 9, undefined),
      buy("u5", undefined, 0, 9, PCT),
      buy("u6", "k", 1, 5, PCT),
    ];
    const input: EarlySlotInput = { ...NORMAL, buys, clusters: clusterer.clusters() };
    const expected = findEarlySlotBuyers(input);
    // b, d and e have an unplaced buy in slot S+1, so they follow k's known position and sort by name.
    assert.deepEqual(observed(expected).buyers.map(buyer => buyer.wallet), ["dev", "a", "k", "b", "d", "e", "c"]);
    assert.equal(buyerOf(expected, "b").firstTxIndex, null);
    fc.assert(fc.property(fc.shuffledSubarray(buys, { minLength: buys.length }), (shuffled) => {
      assert.deepEqual(findEarlySlotBuyers({ ...input, buys: shuffled }), expected);
    }));
  });

  test("facts describe timing and size without judging intent", () => {
    const clusterer = new WalletClusterer();
    clusterer.addFunding({ wallet: "a", funder: "dev" });
    const report = observed(findEarlySlotBuyers({ ...NORMAL, clusters: clusterer.clusters() }));
    const text = [
      ...report.buyers.flatMap(buyer => buyer.facts),
      ...report.groups.flatMap(group => group.facts),
      ...report.limitations,
    ].join("\n");
    assert.doesNotMatch(text, /sniper|scam|rug|safe|malicious|bot\b|score|guarantee/i);
    assert.match(report.limitations[0] ?? "", /not misconduct/);
    assert.equal("score" in report, false);
  });
});
