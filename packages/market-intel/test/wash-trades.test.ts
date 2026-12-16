import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NATIVE_SOL_MINT } from "@bark/solana";
import { WalletClusterer } from "../src/clusters.js";
import { detectWashTrades, type WashTradeLeg, type WashTradeOptions } from "../src/wash-trades.js";

const OTHER_QUOTE = "QuoteMint1111111111111111111111111111111111";
/** A supplied but empty cluster list: same-wallet pairing works, yet no wallet counts as looked up. */
const EMPTY_CLUSTERS: WashTradeOptions = { clusters: [] };

/** Each wallet as a one-wallet cluster: looked up, no links found. */
function lookedUp(...wallets: string[]): WashTradeOptions {
  return { clusters: wallets.map(wallet => ({ id: wallet, wallets: [wallet] })) };
}

function leg(
  id: string,
  trader: string | null | undefined,
  side: "buy" | "sell" | null,
  baseSize: bigint | null,
  blockTime: number | null,
  extra: Partial<WashTradeLeg> = {},
): WashTradeLeg {
  return {
    id, trader, side, baseSize, blockTime,
    quoteSize: baseSize === null ? null : baseSize / 10n,
    quoteMint: NATIVE_SOL_MINT,
    ...extra,
  };
}

describe("detectWashTrades", () => {
  test("pairs a same-wallet buy and sell inside the window", () => {
    const report = detectWashTrades([
      leg("a1", "alice", "buy", 1_000n, 100, { slot: 10 }),
      leg("a2", "alice", "sell", 980n, 130, { slot: 15 }),
      leg("b1", "bob", "buy", 2_020n, 200, { slot: 20 }),
    ], EMPTY_CLUSTERS);
    assert.equal(report.finding, "observed");
    assert.equal(report.roundTrips.length, 1);
    const trip = report.roundTrips[0]!;
    assert.equal(trip.relation, "same-wallet");
    assert.equal(trip.cluster, null);
    assert.equal(trip.buy.id, "a1");
    assert.equal(trip.sell.id, "a2");
    assert.equal(trip.gapSeconds, 30);
    assert.equal(trip.sizeDifferenceBps, 200n);
    assert.equal(trip.orderEstablished, true);
    assert.deepEqual(trip.reasons, ["same wallet", "sold 30 s after buying", "base sizes differ by 200 bps"]);
    assert.deepEqual(trip.buy.quote, { mint: NATIVE_SOL_MINT, decimals: 9, amount: 100n });
    assert.deepEqual(report.wallets, ["alice"]);
    // 1,980 of 4,000 base units, and 198 of 400 quote units.
    assert.deepEqual(report.baseVolume, { affected: 1_980n, total: 4_000n, shareBps: 4_950n });
    assert.deepEqual(report.quoteVolume, { mint: NATIVE_SOL_MINT, decimals: 9, affected: 198n, total: 400n, shareBps: 4_950n });
    assert.equal(report.baseUnavailable, null);
    assert.equal(report.quoteUnavailable, null);
    assert.equal(report.legs, 3);
    assert.equal(report.examined, 3);
    assert.equal(report.clusterEvidence, "supplied");
    assert.equal(report.clusterUncovered, 2);
  });

  test("pairs wallets linked by the funding clusterer", () => {
    const clusterer = new WalletClusterer();
    clusterer.addFunding({ wallet: "bob", funder: "alice", lamports: 5_000n, slot: 1 });
    const report = detectWashTrades([
      leg("a1", "alice", "buy", 1_000n, 100),
      leg("b1", "bob", "sell", 1_000n, 160),
    ], { clusters: clusterer.clusters() });
    assert.equal(report.finding, "observed");
    const trip = report.roundTrips[0]!;
    assert.equal(trip.relation, "same-cluster");
    assert.equal(trip.cluster, clusterer.find("alice"));
    assert.equal(trip.reasons[0], "clustered wallets");
    assert.deepEqual(report.wallets, ["alice", "bob"]);
  });

  test("unrelated wallets with mirror-image trades are not round trips", () => {
    const legs = [
      leg("a1", "alice", "buy", 1_000n, 100),
      leg("b1", "bob", "sell", 1_000n, 105),
    ];
    const examined = detectWashTrades(legs, lookedUp("alice", "bob"));
    assert.deepEqual(examined.roundTrips, []);
    assert.equal(examined.finding, "none-observed");
    assert.equal(examined.clusterUncovered, 0);
    assert.deepEqual(examined.baseVolume, { affected: 0n, total: 2_000n, shareBps: 0n });

    // Without cluster evidence, cross-wallet round trips were never examined.
    const unexamined = detectWashTrades(legs);
    assert.deepEqual(unexamined.roundTrips, []);
    assert.equal(unexamined.finding, "unknown");
    assert.equal(unexamined.clusterEvidence, "not-supplied");
    assert.equal(unexamined.clusterUncovered, 2);
    assert.ok(unexamined.limits.includes("no cluster evidence supplied: only same-wallet round trips examined"));

    // A null cluster list (for example a failed lookup) is no evidence, not an empty one.
    const nullClusters = detectWashTrades(legs, { clusters: null });
    assert.equal(nullClusters.finding, "unknown");
    assert.equal(nullClusters.clusterEvidence, "not-supplied");
    assert.ok(nullClusters.limits.includes("no cluster evidence supplied: only same-wallet round trips examined"));
  });

  test("wallets no supplied cluster lists keep cross-wallet round trips unknown", () => {
    const legs = [
      leg("a1", "alice", "buy", 1_000n, 100),
      leg("b1", "bob", "sell", 1_000n, 105),
    ];
    const uncoveredLimit = "2 traders in no supplied cluster: cross-wallet round trips not examined for them";

    // A clusterer with nothing recorded lists no wallet, so nobody was looked up.
    const fresh = detectWashTrades(legs, { clusters: new WalletClusterer().clusters() });
    assert.deepEqual(fresh.roundTrips, []);
    assert.equal(fresh.finding, "unknown");
    assert.equal(fresh.clusterEvidence, "supplied");
    assert.equal(fresh.clusterUncovered, 2);
    assert.ok(fresh.limits.includes(uncoveredLimit));

    const empty = detectWashTrades(legs, EMPTY_CLUSTERS);
    assert.equal(empty.finding, "unknown");
    assert.ok(empty.limits.includes(uncoveredLimit));

    // Links recorded only for other wallets say nothing about alice and bob.
    const elsewhere = new WalletClusterer();
    elsewhere.addFunding({ wallet: "carol", funder: "dan", slot: 1 });
    const other = detectWashTrades(legs, { clusters: elsewhere.clusters() });
    assert.equal(other.finding, "unknown");
    assert.equal(other.clusterUncovered, 2);
    assert.ok(other.limits.includes(uncoveredLimit));

    // One wallet covered, one not: still unknown, and the count says which share is missing.
    const partial = detectWashTrades(legs, lookedUp("alice"));
    assert.equal(partial.finding, "unknown");
    assert.equal(partial.clusterUncovered, 1);
    assert.ok(partial.limits.includes("1 trader in no supplied cluster: cross-wallet round trips not examined for them"));

    // A trader counts once however many legs it has, and only examined legs count.
    const counted = detectWashTrades([
      ...legs,
      leg("a2", "alice", "buy", 3_000n, 900),
      leg("z1", "zed", "sell", 0n, 901),
      leg("u1", "uma", null, 1_000n, 902),
    ], lookedUp("bob"));
    assert.equal(counted.clusterUncovered, 1);
    assert.equal(counted.finding, "unknown");
  });

  test("wallets in different clusters are not paired", () => {
    const report = detectWashTrades([
      leg("a1", "alice", "buy", 1_000n, 100),
      leg("b1", "bob", "sell", 1_000n, 101),
    ], { clusters: [{ id: "c1", wallets: ["alice", "carol"] }, { id: "c2", wallets: ["bob"] }] });
    assert.deepEqual(report.roundTrips, []);
    assert.equal(report.finding, "none-observed");
  });

  test("the time window is inclusive", () => {
    const pair = (gap: number, options: WashTradeOptions = EMPTY_CLUSTERS) => detectWashTrades([
      leg("a1", "alice", "buy", 1_000n, 1_000),
      leg("a2", "alice", "sell", 1_000n, 1_000 + gap),
    ], options).roundTrips.length;
    assert.equal(pair(300), 1);
    assert.equal(pair(301), 0);
    assert.equal(pair(60, { clusters: [], windowSeconds: 60 }), 1);
    assert.equal(pair(61, { clusters: [], windowSeconds: 60 }), 0);
    assert.equal(pair(0, { clusters: [], windowSeconds: 0 }), 1);
  });

  test("the size tolerance is exact and inclusive", () => {
    const pair = (buy: bigint, sell: bigint, options: WashTradeOptions = EMPTY_CLUSTERS) => detectWashTrades([
      leg("a1", "alice", "buy", buy, 100),
      leg("a2", "alice", "sell", sell, 110),
    ], options).roundTrips;
    assert.equal(pair(10_000n, 9_500n)[0]?.sizeDifferenceBps, 500n);
    assert.deepEqual(pair(10_000n, 9_499n), []);
    // The tolerance is relative to the larger leg, whichever side it is.
    assert.equal(pair(9_500n, 10_000n).length, 1);
    assert.deepEqual(pair(9_499n, 10_000n), []);
    assert.equal(pair(7n, 7n, { clusters: [], sizeToleranceBps: 0n }).length, 1);
    assert.deepEqual(pair(7n, 6n, { clusters: [], sizeToleranceBps: 0n }), []);
    // Exact arithmetic far above the safe-integer range.
    const big = 10n ** 30n;
    assert.equal(pair(big, big - big / 20n)[0]?.sizeDifferenceBps, 500n);
    assert.deepEqual(pair(big, big - big / 20n - 1n), []);
  });

  test("a sell before the buy is not a round trip", () => {
    const report = detectWashTrades([
      leg("a1", "alice", "sell", 1_000n, 100),
      leg("a2", "alice", "buy", 1_000n, 150),
    ], lookedUp("alice"));
    assert.deepEqual(report.roundTrips, []);
    assert.equal(report.finding, "none-observed");
  });

  test("chain order decides legs within the same second", () => {
    const run = (buy: Partial<WashTradeLeg>, sell: Partial<WashTradeLeg>) => detectWashTrades([
      leg("s", "alice", "sell", 1_000n, 100, sell),
      leg("b", "alice", "buy", 1_000n, 100, buy),
    ], EMPTY_CLUSTERS).roundTrips;
    assert.deepEqual(run({ slot: 9, transactionIndex: 5 }, { slot: 9, transactionIndex: 3 }), []);
    assert.deepEqual(run({ slot: 9 }, { slot: 8 }), []);
    const after = run({ slot: 9, transactionIndex: 5 }, { slot: 9, transactionIndex: 7 });
    assert.equal(after.length, 1);
    assert.equal(after[0]?.orderEstablished, true);
    // No chain position: the pair is reported, flagged as unordered.
    const unordered = run({}, {});
    assert.equal(unordered.length, 1);
    assert.equal(unordered[0]?.orderEstablished, false);
    assert.ok(unordered[0]?.reasons.includes("buy-before-sell order not established"));
    // Same slot, unknown transaction positions: still unordered.
    assert.equal(run({ slot: 9 }, { slot: 9 })[0]?.orderEstablished, false);
    // A same-second sell that sorts before the buy (by identity, or by a slot
    // only the sell carries) may still follow it on chain.
    const sortsFirst = detectWashTrades([
      leg("a", "alice", "sell", 1_000n, 100),
      leg("b", "alice", "buy", 1_000n, 100),
    ], EMPTY_CLUSTERS).roundTrips;
    assert.deepEqual(sortsFirst.map(trip => [trip.buy.id, trip.sell.id, trip.orderEstablished]), [["b", "a", false]]);
    assert.equal(run({}, { slot: 9 })[0]?.orderEstablished, false);
  });

  test("block time orders legs without slots; slots outrank it", () => {
    const run = (buy: Partial<WashTradeLeg>, sell: Partial<WashTradeLeg>) => detectWashTrades([
      leg("b", "alice", "buy", 1_000n, 100, buy),
      leg("s", "alice", "sell", 1_000n, 105, sell),
    ], EMPTY_CLUSTERS).roundTrips;
    assert.equal(run({}, {})[0]?.orderEstablished, true);
    assert.equal(run({ slot: 9 }, {})[0]?.orderEstablished, true);
    assert.equal(run({ slot: 9 }, { slot: 10 })[0]?.orderEstablished, true);
    // Contradictory evidence: the later block time cannot override an earlier slot.
    assert.deepEqual(run({ slot: 9 }, { slot: 8 }), []);
  });

  test("a self round trip inside one transaction is paired", () => {
    const at = (index: number) => ({ slot: 50, transactionIndex: 2, index });
    const report = detectWashTrades([
      leg("tx:0", "alice", "buy", 5_000n, 400, at(0)),
      leg("tx:1", "alice", "sell", 5_000n, 400, at(1)),
    ], EMPTY_CLUSTERS);
    assert.equal(report.roundTrips.length, 1);
    assert.equal(report.roundTrips[0]?.gapSeconds, 0);
    assert.equal(report.roundTrips[0]?.orderEstablished, true);
    assert.deepEqual(report.baseVolume, { affected: 10_000n, total: 10_000n, shareBps: 10_000n });

    const sellFirst = detectWashTrades([
      leg("tx:0", "alice", "sell", 5_000n, 400, at(0)),
      leg("tx:1", "alice", "buy", 5_000n, 400, at(1)),
    ], EMPTY_CLUSTERS);
    assert.deepEqual(sellFirst.roundTrips, []);
  });

  test("each leg is paired once, earliest qualifying sell first", () => {
    const one = detectWashTrades([
      leg("b1", "alice", "buy", 1_000n, 0),
      leg("s1", "alice", "sell", 1_000n, 10),
      leg("s2", "alice", "sell", 1_000n, 20),
    ], EMPTY_CLUSTERS);
    assert.deepEqual(one.roundTrips.map(trip => [trip.buy.id, trip.sell.id]), [["b1", "s1"]]);
    assert.deepEqual(one.baseVolume, { affected: 2_000n, total: 3_000n, shareBps: 6_666n });

    const two = detectWashTrades([
      leg("b1", "alice", "buy", 1_000n, 0),
      leg("s1", "alice", "sell", 1_000n, 10),
      leg("b2", "alice", "buy", 1_000n, 15),
      leg("s2", "alice", "sell", 1_000n, 20),
    ], EMPTY_CLUSTERS);
    assert.deepEqual(two.roundTrips.map(trip => [trip.buy.id, trip.sell.id]), [["b1", "s1"], ["b2", "s2"]]);
    // An out-of-tolerance sell does not block a later matching one.
    const skip = detectWashTrades([
      leg("b1", "alice", "buy", 1_000n, 0),
      leg("s1", "alice", "sell", 400n, 5),
      leg("s2", "alice", "sell", 990n, 9),
    ], EMPTY_CLUSTERS);
    assert.deepEqual(skip.roundTrips.map(trip => trip.sell.id), ["s2"]);
  });

  test("dust legs are counted, kept in volume and never paired", () => {
    const dustOnly = detectWashTrades([
      leg("z1", "alice", "buy", 0n, 100),
      leg("z2", "alice", "sell", 0n, 101),
    ], EMPTY_CLUSTERS);
    assert.deepEqual(dustOnly.roundTrips, []);
    assert.equal(dustOnly.dust, 2);
    assert.equal(dustOnly.examined, 0);
    // Nothing examined is not "none observed".
    assert.equal(dustOnly.finding, "unknown");

    const report = detectWashTrades([
      leg("d1", "alice", "buy", 50n, 100),
      leg("d2", "alice", "sell", 50n, 101),
      leg("b1", "bob", "buy", 1_000n, 102),
    ], { ...lookedUp("bob"), minBaseSize: 100n });
    assert.deepEqual(report.roundTrips, []);
    assert.equal(report.dust, 2);
    assert.equal(report.examined, 1);
    // Only examined traders need cluster evidence; alice traded dust only.
    assert.equal(report.clusterUncovered, 0);
    assert.equal(report.finding, "none-observed");
    assert.deepEqual(report.baseVolume, { affected: 0n, total: 1_100n, shareBps: 0n });
    assert.ok(report.limits.includes("2 dust legs below 100 base units not paired"));
  });

  test("missing data is counted per leg and never reads as none", () => {
    const gaps = [
      leg("u1", null, null, 1_000n, 100),
      leg("u2", "carol", null, 1_000n, 100),
      leg("u3", "dave", "buy", null, 100),
      leg("u4", "erin", "sell", 1_000n, null),
    ];
    const pair = [
      leg("a1", "alice", "buy", 1_000n, 100),
      leg("a2", "alice", "sell", 1_000n, 110),
    ];
    const report = detectWashTrades([...gaps, ...pair], EMPTY_CLUSTERS);
    assert.equal(report.finding, "observed");
    assert.equal(report.legs, 6);
    assert.equal(report.unattributed, 1);
    assert.equal(report.sideUnknown, 1);
    assert.equal(report.amountMissing, 1);
    assert.equal(report.timeMissing, 1);
    assert.equal(report.examined, 2);
    assert.equal(report.examined + report.unattributed + report.sideUnknown + report.amountMissing
      + report.timeMissing + report.dust, report.legs);
    assert.equal(report.baseVolume, null);
    assert.equal(report.baseUnavailable, "missing-amount");
    assert.equal(report.quoteVolume, null);
    assert.equal(report.quoteUnavailable, "missing-amount");
    assert.ok(report.limits.includes("1 leg without a trader not examined"));
    assert.ok(report.limits.includes("1 leg without a block time not examined"));

    const noPair = detectWashTrades(gaps, EMPTY_CLUSTERS);
    assert.deepEqual(noPair.roundTrips, []);
    assert.equal(noPair.finding, "unknown");

    // An unattributed leg with a known amount still counts in the volume.
    const partial = detectWashTrades([leg("u1", undefined, "buy", 500n, 100), ...pair], EMPTY_CLUSTERS);
    assert.deepEqual(partial.baseVolume, { affected: 2_000n, total: 2_500n, shareBps: 8_000n });
    assert.equal(partial.unattributed, 1);
  });

  test("replayed rows count once and conflicting replays are refused", () => {
    const buy = leg("a1", "alice", "buy", 1_000n, 100, { slot: 7 });
    const sell = leg("a2", "alice", "sell", 1_000n, 120, { slot: 8 });
    const report = detectWashTrades([buy, sell, { ...sell }, { ...buy, quoteDecimals: undefined }], EMPTY_CLUSTERS);
    assert.equal(report.legs, 2);
    assert.equal(report.replayed, 2);
    assert.equal(report.roundTrips.length, 1);
    assert.deepEqual(report.baseVolume, { affected: 2_000n, total: 2_000n, shareBps: 10_000n });
    assert.ok(report.limits.includes("2 replayed rows counted once"));

    assert.throws(() => detectWashTrades([buy, { ...buy, baseSize: 999n }], EMPTY_CLUSTERS), /conflicting trade occurrence/);
    assert.throws(() => detectWashTrades([buy, { ...buy, side: "sell" }], EMPTY_CLUSTERS), /conflicting trade occurrence/);
  });

  test("quote volume needs one known denomination", () => {
    const mixed = detectWashTrades([
      leg("a1", "alice", "buy", 1_000n, 100),
      leg("a2", "alice", "sell", 1_000n, 110, { quoteMint: OTHER_QUOTE, quoteDecimals: 6 }),
    ], EMPTY_CLUSTERS);
    assert.equal(mixed.roundTrips.length, 1);
    assert.equal(mixed.quoteVolume, null);
    assert.equal(mixed.quoteUnavailable, "mixed-denomination");
    assert.deepEqual(mixed.roundTrips[0]?.sell.quote, { mint: OTHER_QUOTE, decimals: 6, amount: 100n });
    assert.deepEqual(mixed.baseVolume, { affected: 2_000n, total: 2_000n, shareBps: 10_000n });

    const unknown = detectWashTrades([
      leg("a1", "alice", "buy", 1_000n, 100, { quoteMint: null }),
      leg("a2", "alice", "sell", 1_000n, 110),
    ], EMPTY_CLUSTERS);
    assert.equal(unknown.quoteUnavailable, "unknown-denomination");
    assert.equal(unknown.roundTrips[0]?.buy.quote, null);

    const empty = detectWashTrades([], EMPTY_CLUSTERS);
    assert.equal(empty.finding, "unknown");
    assert.equal(empty.baseUnavailable, "no-trades");
    assert.equal(empty.quoteUnavailable, "no-trades");
    assert.equal(empty.legs, 0);
    assert.ok(empty.limits.includes("no trades supplied"));
  });

  test("the report does not depend on input order or mutate input", () => {
    const legs = [
      leg("a1", "alice", "buy", 1_000n, 100),
      leg("b1", "bob", "buy", 2_000n, 100),
      leg("a2", "alice", "sell", 1_000n, 100),
      leg("c1", "carol", "sell", 1_990n, 140, { slot: 3 }),
      leg("a3", "alice", "buy", 700n, 150),
      leg("a4", "alice", "sell", 690n, 151),
      leg("d1", null, "sell", 10n, 152),
    ];
    const options: WashTradeOptions = { clusters: [{ id: "bc", wallets: ["bob", "carol"] }] };
    const snapshot = legs.map(item => ({ ...item }));
    const expected = detectWashTrades(legs, options);
    assert.equal(expected.roundTrips.length, 3);
    for (let shift = 1; shift < legs.length; shift += 1) {
      const rotated = [...legs.slice(shift), ...legs.slice(0, shift)];
      assert.deepEqual(detectWashTrades(rotated, options), expected);
      assert.deepEqual(detectWashTrades([...rotated].reverse(), options), expected);
    }
    assert.deepEqual(legs, snapshot);
  });

  test("split exits are not matched; the share is a lower bound", () => {
    const report = detectWashTrades([
      leg("b1", "alice", "buy", 1_000n, 100),
      leg("s1", "alice", "sell", 500n, 110),
      leg("s2", "alice", "sell", 500n, 120),
    ], lookedUp("alice"));
    assert.deepEqual(report.roundTrips, []);
    assert.equal(report.finding, "none-observed");
    assert.ok(report.limits.some(limit => limit.endsWith("the share is a lower bound")));
  });

  test("invalid supplied evidence is refused rather than read as unknown", () => {
    const good = leg("a1", "alice", "buy", 1_000n, 100);
    const bad: Array<Partial<WashTradeLeg>> = [
      { id: "" }, { id: "   " }, { trader: "" }, { side: "hold" as "buy" },
      { baseSize: -1n }, { baseSize: 5 as unknown as bigint }, { quoteSize: -1n },
      { blockTime: Number.NaN }, { blockTime: 1.5 }, { blockTime: -1 },
      { slot: -1 }, { transactionIndex: 0.5 }, { index: Infinity },
    ];
    const refused = (error: unknown) => error instanceof TypeError || error instanceof RangeError;
    for (const fields of bad) {
      assert.throws(() => detectWashTrades([{ ...good, ...fields }], EMPTY_CLUSTERS), refused);
    }
    assert.throws(() => detectWashTrades([good], { windowSeconds: -1 }), RangeError);
    assert.throws(() => detectWashTrades([good], { windowSeconds: 1.5 }), RangeError);
    assert.throws(() => detectWashTrades([good], { sizeToleranceBps: 10_001n }), RangeError);
    assert.throws(() => detectWashTrades([good], { sizeToleranceBps: -1n }), RangeError);
    assert.throws(() => detectWashTrades([good], { minBaseSize: 0n }), RangeError);
    assert.throws(() => detectWashTrades([good], {
      clusters: [{ id: "c1", wallets: ["alice"] }, { id: "c2", wallets: ["alice"] }],
    }), /more than one cluster/);
    assert.throws(() => detectWashTrades([good], { clusters: [{ id: "", wallets: ["alice"] }] }), TypeError);
    assert.throws(() => detectWashTrades([good], { clusters: [{ id: "c1", wallets: [""] }] }), TypeError);
  });
});
