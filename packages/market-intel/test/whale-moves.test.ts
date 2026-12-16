import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { WalletClusterer } from "../src/clusters.js";
import type { HolderBalance } from "../src/holders.js";
import { buildHolderSnapshot, type LargestAccount } from "../src/snapshot.js";
import {
  detectWhaleMoves, type WhaleMoveReport, type WhaleSnapshot, type WhaleTransfer,
} from "../src/whale-moves.js";

// Synthetic holders and keys only; no chain data.
const SUPPLY = 1_000_000n;
const POOL = "pool-1";

function snap(rows: Array<[string, bigint]>, extra: Partial<WhaleSnapshot> = {}): WhaleSnapshot {
  return { balances: rows.map(([owner, amount]) => ({ owner, amount })), totalSupply: SUPPLY, truncated: false, ...extra };
}

const BEFORE = snap([[POOL, 500_000n], ["whale-a", 120_000n], ["whale-b", 80_000n], ["small-c", 10_000n]], { slot: 100 });

function afterWith(a: bigint, extra: Array<[string, bigint]> = [], pool = 500_000n): WhaleSnapshot {
  return snap([[POOL, pool], ["whale-a", a], ["whale-b", 80_000n], ["small-c", 10_000n], ...extra], { slot: 110 });
}

function transfer(occurrenceId: string, from: string | null, to: string | null, amount: bigint, slot: number | null = 105): WhaleTransfer {
  return { occurrenceId, from, to, amount, slot };
}

function only(report: WhaleMoveReport) {
  assert.equal(report.moves.length, 1);
  return report.moves[0]!;
}

describe("whale moves", () => {
  test("a top holder selling into a pool is a pool move", () => {
    const report = detectWhaleMoves(BEFORE, afterWith(80_000n, [], 540_000n), {
      pools: [POOL], transfers: [transfer("t1", "whale-a", POOL, 40_000n)],
    });
    assert.equal(report.finding, "observed");
    assert.deepEqual(only(report), {
      holder: "whale-a", identity: "owner", direction: "decrease",
      before: 120_000n, after: 80_000n, mayBePartial: false, change: -40_000n, changeBps: 400n,
      beforeShareBps: 1_200n, afterShareBps: 800n,
      // Equal balances rank by holder key, so whale-a stays ahead of whale-b.
      beforeRank: 1, afterRank: 1, cluster: null, counterparty: "pool",
      counterparties: [{ address: POOL, kind: "pool", net: -40_000n, transfers: ["t1"] }],
      transferFlow: -40_000n, unexplained: 0n,
      reasons: [
        "balance fell by 4.00% of supply (12.00% -> 8.00%)",
        "rank 1 -> 1",
        "observed transfers account for the whole change: counterparty is a pool",
      ],
    });
    // The pool itself moved 4% but is never ranked as a holder.
    assert.equal(report.tracked, 3);
    assert.equal(report.unchanged, 2);
    assert.equal(report.referenceSupply, SUPPLY);
    assert.equal(report.beforeSlot, 100);
    assert.equal(report.afterSlot, 110);
    assert.equal(report.transferEvidence, "supplied");
    assert.equal(report.clusterEvidence, "not-supplied");
    assert.ok(report.limits.some(limit => limit.startsWith("No cluster evidence supplied")));
  });

  test("moves between cluster-linked wallets read as cluster", () => {
    const clusterer = new WalletClusterer();
    clusterer.addFunding({ wallet: "fresh-1", funder: "whale-a", occurrenceId: "fund-1" });
    const after = afterWith(70_000n, [["fresh-1", 50_000n]]);
    const transfers = [transfer("t1", "whale-a", "fresh-1", 50_000n)];
    const report = detectWhaleMoves(BEFORE, after, { pools: [POOL], transfers, clusters: clusterer.clusters() });
    assert.equal(report.clusterEvidence, "supplied");
    assert.deepEqual(report.moves.map(move => [move.holder, move.direction, move.counterparty, move.cluster]), [
      ["fresh-1", "increase", "cluster", clusterer.find("whale-a")],
      ["whale-a", "decrease", "cluster", clusterer.find("whale-a")],
    ]);
    assert.equal(report.moves[0]!.beforeRank, null);
    assert.equal(report.moves[0]!.reasons[1], "rank unranked (zero balance) -> 3");

    // The same transfers without cluster evidence cannot be called related.
    const blind = detectWhaleMoves(BEFORE, after, { pools: [POOL], transfers });
    assert.deepEqual(blind.moves.map(move => move.counterparty), ["unknown", "unknown"]);
    assert.equal(blind.moves[1]!.reasons[2],
      "a party to the observed transfers is neither a pool nor linked by cluster evidence: counterparty unknown");
    assert.equal(blind.clusterEvidence, "not-supplied");
  });

  test("pool and cluster parties together are mixed", () => {
    const clusters = [{ id: "k1", wallets: ["whale-a", "fresh-1"] }];
    const report = detectWhaleMoves(BEFORE, afterWith(70_000n, [["fresh-1", 20_000n]], 530_000n), {
      pools: [POOL], clusters, topN: 2,
      transfers: [transfer("t1", "whale-a", POOL, 30_000n), transfer("t2", "whale-a", "fresh-1", 20_000n)],
    });
    const move = only(report);
    assert.equal(move.counterparty, "mixed");
    assert.deepEqual(move.counterparties.map(party => [party.address, party.kind, party.net]), [
      [POOL, "pool", -30_000n], ["fresh-1", "cluster", -20_000n],
    ]);
  });

  test("a party in another cluster is unknown", () => {
    const clusters = [{ id: "k1", wallets: ["whale-a"] }, { id: "k2", wallets: ["other-1"] }];
    const move = only(detectWhaleMoves(BEFORE, afterWith(80_000n, [["other-1", 40_000n]]), {
      pools: [POOL], clusters, topN: 2, transfers: [transfer("t1", "whale-a", "other-1", 40_000n)],
    }));
    assert.equal(move.cluster, "k1");
    assert.equal(move.counterparty, "unknown");
  });

  test("transfers that cover only part of the change leave it unknown", () => {
    const move = only(detectWhaleMoves(BEFORE, afterWith(80_000n), {
      pools: [POOL], transfers: [transfer("t1", "whale-a", POOL, 25_000n)],
    }));
    assert.equal(move.transferFlow, -25_000n);
    assert.equal(move.unexplained, -15_000n);
    assert.equal(move.counterparty, "unknown");
    assert.equal(move.reasons[2], "observed transfers leave 15000 base units unaccounted for: counterparty unknown");
  });

  test("transfers claiming more than the change are not trusted", () => {
    const move = only(detectWhaleMoves(BEFORE, afterWith(80_000n), {
      pools: [POOL], transfers: [transfer("t1", "whale-a", POOL, 60_000n)],
    }));
    assert.equal(move.unexplained, 20_000n);
    assert.equal(move.counterparty, "unknown");
  });

  test("without transfer evidence the counterparty is unavailable", () => {
    const report = detectWhaleMoves(BEFORE, afterWith(80_000n), { pools: [POOL] });
    const move = only(report);
    assert.equal(move.counterparty, "unavailable");
    assert.equal(move.transferFlow, null);
    assert.equal(move.unexplained, null);
    assert.deepEqual(move.counterparties, []);
    assert.equal(report.transferEvidence, "not-supplied");
    assert.ok(report.limits.includes("No transfer evidence supplied: every counterparty is unavailable."));

    // An empty list is examined evidence: the change is then unaccounted for.
    const examined = only(detectWhaleMoves(BEFORE, afterWith(80_000n), { pools: [POOL], transfers: [] }));
    assert.equal(examined.counterparty, "unknown");
    assert.equal(examined.transferFlow, 0n);
  });

  test("dust changes are counted, not reported", () => {
    const dust = detectWhaleMoves(BEFORE, afterWith(119_999n), { pools: [POOL] });
    assert.deepEqual(dust.moves, []);
    assert.equal(dust.belowThreshold, 1);
    assert.equal(dust.finding, "none-observed");

    // With the share test off, the amount floor alone decides and needs no supply.
    const unknownSupply = (snapshot: WhaleSnapshot): WhaleSnapshot => ({ ...snapshot, totalSupply: null });
    const floor = { pools: [POOL], minChangeBps: 0n, minChangeAmount: 1_000n };
    assert.equal(detectWhaleMoves(unknownSupply(BEFORE), unknownSupply(afterWith(119_001n)), floor).belowThreshold, 1);
    const move = only(detectWhaleMoves(unknownSupply(BEFORE), unknownSupply(afterWith(119_000n)), floor));
    assert.equal(move.changeBps, null);
    assert.equal(move.beforeShareBps, null);
    assert.equal(move.reasons[0], "balance fell by 1000 base units; supply unknown, so shares are unavailable");
  });

  test("the share threshold is inclusive and exact", () => {
    const at = (supply: bigint, a: bigint) => detectWhaleMoves(
      snap([["whale-a", 120_000n]], { totalSupply: supply }), snap([["whale-a", a]], { totalSupply: supply }));
    assert.equal(at(SUPPLY, 110_000n).moves.length, 1);
    assert.equal(at(SUPPLY, 110_001n).moves.length, 0);
    // 1% of 999,999 is 9,999.99 units: 9,999 is below it, 10,000 meets it.
    assert.equal(at(999_999n, 110_001n).moves.length, 0);
    assert.equal(at(999_999n, 110_000n).moves.length, 1);
    assert.equal(at(999_999n, 110_000n).moves[0]!.changeBps, 100n);
  });

  test("self-transfers are ignored and counted", () => {
    const report = detectWhaleMoves(BEFORE, afterWith(80_000n, [], 540_000n), {
      pools: [POOL], transfers: [transfer("s1", "whale-a", "whale-a", 900_000n), transfer("t1", "whale-a", POOL, 40_000n)],
    });
    assert.equal(report.selfTransfers, 1);
    assert.equal(report.transfers, 2);
    const move = only(report);
    assert.equal(move.counterparty, "pool");
    assert.deepEqual(move.counterparties.map(party => party.address), [POOL]);
  });

  test("a net round trip with an unknown party does not hide a pool sale", () => {
    const move = only(detectWhaleMoves(BEFORE, afterWith(80_000n), {
      pools: [POOL],
      transfers: [
        transfer("t1", "whale-a", "x-1", 10_000n), transfer("t2", "x-1", "whale-a", 10_000n),
        transfer("t3", "whale-a", POOL, 40_000n),
      ],
    }));
    assert.equal(move.counterparty, "pool");
    assert.deepEqual(move.counterparties, [
      { address: POOL, kind: "pool", net: -40_000n, transfers: ["t3"] },
      { address: "x-1", kind: "unknown", net: 0n, transfers: ["t1", "t2"] },
    ]);
  });

  test("an unnamed sender such as a mint is unknown", () => {
    const after = snap([[POOL, 500_000n], ["whale-a", 120_000n], ["whale-b", 130_000n], ["small-c", 10_000n]],
      { totalSupply: 1_050_000n, slot: 110 });
    const move = only(detectWhaleMoves(BEFORE, after, { pools: [POOL], transfers: [{ occurrenceId: "m1", to: "whale-b", amount: 50_000n }] }));
    assert.equal(move.counterparty, "unknown");
    assert.deepEqual(move.counterparties, [{ address: null, kind: "unknown", net: 50_000n, transfers: ["m1"] }]);
    // Each share uses its own snapshot's supply; the change uses the before supply.
    assert.equal(move.beforeShareBps, 800n);
    assert.equal(move.afterShareBps, 1_238n);
    assert.equal(move.changeBps, 500n);
  });

  test("a holder missing from a capped snapshot is unresolved, not zero", () => {
    const capped = { ...afterWith(0n), balances: afterWith(0n).balances.filter(row => row.owner !== "whale-a"), truncated: true };
    const report = detectWhaleMoves(BEFORE, capped, { pools: [POOL] });
    assert.deepEqual(report.moves, []);
    assert.deepEqual(report.unresolved, [{
      holder: "whale-a", identity: "owner", reason: "absent-from-capped-after",
      before: 120_000n, after: null, beforeRank: 1, afterRank: null, mayBePartial: false,
    }]);
    assert.equal(report.finding, "unknown");
    assert.ok(report.limits.some(limit => limit.startsWith("A capped snapshot cannot show holders below its cap")));
    assert.ok(report.limits.some(limit => limit.startsWith("topN exceeds the holders a capped snapshot ranks")));

    // The same absence in a complete holder set is a move to zero.
    const complete = { ...capped, truncated: false };
    const move = only(detectWhaleMoves(BEFORE, complete, { pools: [POOL] }));
    assert.equal(move.after, 0n);
    assert.equal(move.afterRank, null);
    assert.equal(move.reasons[1], "rank 1 -> unranked (zero balance)");

    const cappedBefore = { ...BEFORE, truncated: true };
    const entering = detectWhaleMoves(cappedBefore, afterWith(120_000n, [["new-1", 90_000n]]), { pools: [POOL] });
    assert.deepEqual(entering.unresolved.map(holder => [holder.holder, holder.reason, holder.before, holder.afterRank]),
      [["new-1", "absent-from-capped-before", null, 2]]);
  });

  test("an owner listed in a capped owner-keyed snapshot is possibly partial", () => {
    // Twenty largest-account rows, as the RPC returns them: buildHolderSnapshot marks them truncated.
    const capped = (rows: LargestAccount[]) => buildHolderSnapshot(rows, { totalSupply: SUPPLY });
    const others = (amount: bigint, count: number): LargestAccount[] => Array.from({ length: count }, (_, i) =>
      ({ address: "acct-o" + (i + 1), owner: "holder-o" + (i + 1), amount }));
    const x1 = (amount: bigint): LargestAccount => ({ address: "acct-x1", owner: "whale-x", amount });
    const x2: LargestAccount = { address: "acct-x2", owner: "whale-x", amount: 20_000n };

    // whale-x does nothing; its 20,000 account drops below the cap as other holders grow.
    const idle = detectWhaleMoves(capped([x1(100_000n), x2, ...others(15_000n, 18)]),
      capped([x1(100_000n), ...others(21_000n, 19)]), { transfers: [] });
    const move = only(idle);
    assert.deepEqual([move.holder, move.change, move.mayBePartial], ["whale-x", -20_000n, true]);
    assert.match(move.reasons[3]!, /counts only its accounts above the cap/);
    assert.equal(idle.finding, "unknown");
    assert.equal(idle.tracked, 10);
    assert.equal(idle.mayBePartial, 10);
    assert.ok(idle.limits.some(limit => limit.startsWith("In a capped owner-keyed snapshot")));

    // whale-x sells 20,000 while its 20,000 account rises into the cap: the listed sum stays put.
    const hiddenBefore = [x1(120_000n), ...others(21_000n, 19)];
    const hiddenAfter = [x1(100_000n), x2, ...others(21_000n, 18)];
    const hidden = detectWhaleMoves(capped(hiddenBefore), capped(hiddenAfter));
    assert.deepEqual(hidden.moves, []);
    assert.equal(hidden.unchanged, 10);
    assert.equal(hidden.mayBePartial, 10);
    assert.equal(hidden.finding, "unknown");

    // Keyed by token account, a listed row is one whole account, so the same rows decide.
    const accounts = (rows: LargestAccount[]) => capped(rows.map(({ address, amount }) => ({ address, amount })));
    const exact = detectWhaleMoves(accounts(hiddenBefore), accounts(hiddenAfter));
    assert.equal(exact.identity, "token-account");
    assert.deepEqual(exact.moves.map(entry => [entry.holder, entry.change, entry.mayBePartial]), [["acct-x1", -20_000n, false]]);
    assert.equal(exact.mayBePartial, 0);
    assert.equal(exact.finding, "observed");
    assert.ok(!exact.limits.some(limit => limit.startsWith("In a capped owner-keyed snapshot")));
  });

  test("an unknown supply leaves share-threshold moves unresolved", () => {
    const blind = (snapshot: WhaleSnapshot): WhaleSnapshot => ({ ...snapshot, totalSupply: null });
    const report = detectWhaleMoves(blind(BEFORE), blind(afterWith(80_000n)), { pools: [POOL] });
    assert.deepEqual(report.moves, []);
    assert.deepEqual(report.unresolved.map(holder => [holder.holder, holder.reason, holder.before, holder.after]),
      [["whale-a", "supply-unavailable", 120_000n, 80_000n]]);
    assert.equal(report.referenceSupply, null);
    assert.equal(report.finding, "unknown");
    assert.ok(report.limits.includes("Supply unavailable: shares are unknown and changes that pass the amount floor are unresolved."));

    // A known after supply serves as the reference; the before share stays unknown.
    const move = only(detectWhaleMoves(blind(BEFORE), afterWith(80_000n), { pools: [POOL] }));
    assert.equal(move.beforeShareBps, null);
    assert.equal(move.reasons[0], "balance fell by 4.00% of supply (unknown -> 8.00%)");
  });

  test("only the top N are tracked and ties break by key", () => {
    const before = snap([["a-1", 100_000n], ["b-2", 50_000n], ["c-3", 50_000n], ["d-4", 40_000n]]);
    const after = snap([["a-1", 100_000n], ["b-2", 50_000n], ["c-3", 30_000n], ["d-4", 10_000n]]);
    const report = detectWhaleMoves(before, after, { topN: 2 });
    assert.equal(report.tracked, 2);
    assert.equal(report.finding, "none-observed");
    // With topN 3 the tied c-3 (behind b-2 by key) is tracked and moves.
    assert.deepEqual(detectWhaleMoves(before, after, { topN: 3 }).moves.map(move => move.holder), ["c-3"]);
  });

  test("replayed transfers count once and conflicting ones throw", () => {
    const sale = transfer("t1", "whale-a", POOL, 40_000n);
    const report = detectWhaleMoves(BEFORE, afterWith(80_000n), { pools: [POOL], transfers: [sale, { ...sale }] });
    assert.equal(report.replayed, 1);
    assert.equal(report.transfers, 1);
    assert.equal(only(report).transferFlow, -40_000n);
    assert.throws(() => detectWhaleMoves(BEFORE, afterWith(80_000n), {
      pools: [POOL], transfers: [sale, { ...sale, amount: 1n }],
    }), /conflicting transfer occurrence/);
  });

  test("transfers outside the snapshot window are not used", () => {
    const transfers = [
      transfer("at-before", "whale-a", POOL, 5_000n, 100), transfer("late", "whale-a", POOL, 5_000n, 111),
      transfer("in", "whale-a", POOL, 30_000n, 110), transfer("no-slot", "whale-a", POOL, 10_000n, null),
    ];
    const report = detectWhaleMoves(BEFORE, afterWith(80_000n), { pools: [POOL], transfers });
    assert.equal(report.outsideWindow, 2);
    assert.equal(report.slotUnknown, 1);
    assert.deepEqual(only(report).counterparties[0]!.transfers, ["in", "no-slot"]);
    assert.equal(only(report).counterparty, "pool");
    assert.ok(report.limits.includes("1 transfer(s) without a slot were used without a window check."));

    const unslotted = (snapshot: WhaleSnapshot): WhaleSnapshot => ({ ...snapshot, slot: null });
    const open = detectWhaleMoves(unslotted(BEFORE), unslotted(afterWith(80_000n)), { pools: [POOL], transfers });
    assert.equal(open.outsideWindow, 0);
    assert.equal(only(open).transferFlow, -50_000n);
    assert.ok(open.limits.some(limit => limit.startsWith("Snapshot slots not supplied")));

    assert.throws(() => detectWhaleMoves({ ...BEFORE, slot: 120 }, afterWith(80_000n)), /later than after/);
  });

  test("snapshots keyed by different identities are refused", () => {
    const accounts = (snapshot: WhaleSnapshot): WhaleSnapshot => ({
      ...snapshot, balances: snapshot.balances.map(row => ({ ...row, identity: "token-account" as const })),
    });
    assert.throws(() => detectWhaleMoves(BEFORE, accounts(afterWith(80_000n))), /key holders differently/);
    const report = detectWhaleMoves(accounts(BEFORE), accounts(afterWith(80_000n)), { pools: [POOL] });
    assert.equal(report.identity, "token-account");
    assert.equal(only(report).identity, "token-account");
    assert.ok(report.limits[0]!.startsWith("Holders are keyed by token account"));
  });

  test("invalid evidence throws instead of reading as unknown", () => {
    const after = afterWith(80_000n);
    const cases: Array<[() => unknown, RegExp]> = [
      [() => detectWhaleMoves(snap([["whale-a", -1n]]), after), /nonnegative/],
      [() => detectWhaleMoves(snap([["whale-a", SUPPLY + 1n]]), after), /exceed total supply/],
      [() => detectWhaleMoves(snap([["", 1n]]), after), /holder identity/],
      [() => detectWhaleMoves({ ...BEFORE, truncated: undefined as unknown as boolean }, after), /truncated/],
      [() => detectWhaleMoves(BEFORE, after, { topN: 0 }), /topN/],
      [() => detectWhaleMoves(BEFORE, after, { topN: 1.5 }), /topN/],
      [() => detectWhaleMoves(BEFORE, after, { minChangeBps: 10_001n }), /minChangeBps/],
      [() => detectWhaleMoves(BEFORE, after, { minChangeBps: 100 as unknown as bigint }), /minChangeBps/],
      [() => detectWhaleMoves(BEFORE, after, { minChangeAmount: -1n }), /minChangeAmount/],
      [() => detectWhaleMoves(BEFORE, after, { pools: [""] }), /pool key/],
      [() => detectWhaleMoves(BEFORE, after, { clusters: [{ id: "k1", wallets: ["w"] }, { id: "k2", wallets: ["w"] }] }), /two clusters/],
      [() => detectWhaleMoves(BEFORE, after, { transfers: [transfer("t1", "whale-a", POOL, -1n)] }), /transfer amounts/],
      [() => detectWhaleMoves(BEFORE, after, { transfers: [transfer(" ", "whale-a", POOL, 1n)] }), /occurrence identity/],
      [() => detectWhaleMoves(BEFORE, after, { transfers: [transfer("t1", "", POOL, 1n)] }), /transfer sender/],
      [() => detectWhaleMoves(BEFORE, after, { transfers: [transfer("t1", "whale-a", POOL, 1n, -1)] }), /transfer slot/],
    ];
    for (const [run, message] of cases) assert.throws(run, message);
    const duplicateAccount: HolderBalance[] = [
      { owner: "acct-1", amount: 1n, identity: "token-account" }, { owner: "acct-1", amount: 2n, identity: "token-account" },
    ];
    assert.throws(() => detectWhaleMoves({ balances: duplicateAccount, totalSupply: null, truncated: false }, after),
      /duplicate token account/);
  });

  test("empty snapshots are unknown, not quiet", () => {
    const empty = snap([]);
    const report = detectWhaleMoves(empty, empty, { transfers: [], clusters: [] });
    assert.equal(report.finding, "unknown");
    assert.equal(report.tracked, 0);
    assert.equal(report.identity, "unknown");
  });

  test("buildHolderSnapshot output can be compared directly", () => {
    const rows = (a: bigint) => [
      { address: "acct-a", owner: "whale-a", amount: a }, { address: "acct-a2", owner: "whale-a", amount: 20_000n },
      { address: "acct-b", owner: "whale-b", amount: 80_000n },
    ];
    const before = Object.freeze({ ...buildHolderSnapshot(rows(100_000n), { totalSupply: SUPPLY }), slot: 1 });
    const after = { ...buildHolderSnapshot(rows(60_000n), { totalSupply: SUPPLY }), slot: 2 };
    const move = only(detectWhaleMoves(before, after));
    assert.equal(move.before, 120_000n);
    assert.equal(move.after, 80_000n);
    assert.equal(move.beforeShareBps, 1_200n);
  });

  test("reports are deterministic and transfers explain every move", () => {
    const wallets = ["w0", "w1", "w2", "w3", "w4", "w5", POOL];
    const scenario = fc.record({
      start: fc.array(fc.bigInt({ min: 0n, max: 50_000n }), { minLength: wallets.length, maxLength: wallets.length }),
      steps: fc.array(fc.record({
        from: fc.integer({ min: 0, max: wallets.length - 1 }),
        to: fc.integer({ min: 0, max: wallets.length - 1 }),
        part: fc.integer({ min: 0, max: 100 }),
      }), { maxLength: 12 }),
      topN: fc.integer({ min: 1, max: 6 }),
      seed: fc.integer(),
    });
    fc.assert(fc.property(scenario, ({ start, steps, topN, seed }) => {
      const balances = [...start];
      const transfers: WhaleTransfer[] = steps.map((step, i) => {
        const amount = (balances[step.from]! * BigInt(step.part)) / 100n;
        balances[step.from] = balances[step.from]! - amount;
        balances[step.to] = balances[step.to]! + amount;
        return { occurrenceId: "t" + i, from: wallets[step.from]!, to: wallets[step.to]!, amount };
      });
      const supply = start.reduce((sum, amount) => sum + amount, 0n);
      const rowsOf = (amounts: bigint[]) => wallets.map((owner, i) => ({ owner, amount: amounts[i]! }));
      const options = { topN, pools: [POOL], minChangeBps: 0n, transfers, clusters: [{ id: "k", wallets: ["w0", "w1"] }] };
      const report = detectWhaleMoves(
        { balances: rowsOf(start), totalSupply: supply, truncated: false },
        { balances: rowsOf(balances), totalSupply: supply, truncated: false }, options);
      for (const move of report.moves) {
        assert.equal(move.unexplained, 0n);
        assert.equal(move.transferFlow, move.change);
        assert.notEqual(move.counterparty, "unavailable");
      }
      assert.equal(report.moves.length + report.unchanged, report.tracked);

      // Reordering every input list changes nothing.
      const rotate = <T>(list: readonly T[]): T[] => {
        const k = list.length === 0 ? 0 : Math.abs(seed) % list.length;
        return [...list.slice(k), ...list.slice(0, k)].reverse();
      };
      const shuffled = detectWhaleMoves(
        { balances: rotate(rowsOf(start)), totalSupply: supply, truncated: false },
        { balances: rotate(rowsOf(balances)), totalSupply: supply, truncated: false },
        { ...options, transfers: rotate(transfers), pools: rotate(options.pools) });
      assert.deepEqual(shuffled, report);
    }), { numRuns: 200 });
  });
});
