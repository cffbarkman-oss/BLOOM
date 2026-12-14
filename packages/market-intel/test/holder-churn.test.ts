import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  analyseHolderChurn,
  holderObservationFromFullHolders,
  holderObservationFromSnapshot,
  type HolderChurn,
  type HolderChurnEntry,
  type HolderObservation,
} from "../src/holder-churn.js";
import { aggregateTokenAccounts, type FullHolderSet } from "../src/full-holders.js";
import { buildHolderSnapshot } from "../src/snapshot.js";
import type { HolderBalance } from "../src/holders.js";

// Synthetic data only: no network, no recorded mainnet rows.

function observed(observedAt: number, balances: HolderBalance[], coverage: "complete" | "partial" = "complete"): HolderObservation {
  return { observedAt, coverage, balances };
}

function owners(list: readonly HolderChurnEntry[]): string[] {
  return list.map(entry => entry.owner);
}

function churnOf(report: ReturnType<typeof analyseHolderChurn>, index = 0): HolderChurn {
  const churn = report.windows[index]?.churn;
  assert.ok(churn, "window " + index + " carries churn");
  return churn;
}

/** Deterministic 32-bit generator for the invariant sweep. */
function generator(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(value ^ (value >>> 15), 1 | value);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe("holder churn", () => {
  test("names new, exited and retained holders per window with edge balances", () => {
    const report = analyseHolderChurn([
      observed(1_000, [{ owner: "alice", amount: 500n }, { owner: "bob", amount: 300n }, { owner: "carol", amount: 200n }]),
      observed(2_000, [{ owner: "alice", amount: 450n }, { owner: "carol", amount: 900n }, { owner: "dave", amount: 120n }]),
      observed(3_000, [{ owner: "dave", amount: 40n }, { owner: "erin", amount: 700n }, { owner: "frank", amount: 700n }]),
    ], { dustThreshold: 0n });

    assert.equal(report.windows.length, 2);
    const first = report.windows[0]!;
    assert.equal(first.start, 1_000);
    assert.equal(first.end, 2_000);
    assert.equal(first.status, "observed");
    assert.equal(first.reason, null);
    assert.equal(first.startCoverage, "complete");
    assert.equal(first.endCoverage, "complete");
    assert.equal(first.dustThreshold, 0n);
    const churn = churnOf(report);
    assert.equal(churn.identity, "owner");
    assert.deepEqual(churn.newHolders, [{ owner: "dave", identity: "owner", startAmount: 0n, endAmount: 120n }]);
    assert.deepEqual(churn.exited, [{ owner: "bob", identity: "owner", startAmount: 300n, endAmount: 0n }]);
    // Largest balance first.
    assert.deepEqual(owners(churn.retained), ["carol", "alice"]);
    assert.deepEqual(churn.retained[0], { owner: "carol", identity: "owner", startAmount: 200n, endAmount: 900n });
    assert.deepEqual(churn.unknown, []);
    assert.equal(churn.startHolders, 3);
    assert.equal(churn.endHolders, 3);

    const second = churnOf(report, 1);
    // Equal balances fall back to key order.
    assert.deepEqual(owners(second.newHolders), ["erin", "frank"]);
    assert.deepEqual(owners(second.exited), ["carol", "alice"]);
    assert.deepEqual(owners(second.retained), ["dave"]);
  });

  test("requires an explicit nonnegative bigint dust threshold", () => {
    const series = [observed(1, [{ owner: "a", amount: 1n }]), observed(2, [])];
    for (const dustThreshold of [undefined, -1n, 0, 10, "0", null]) {
      assert.throws(() => analyseHolderChurn(series, { dustThreshold } as never), RangeError);
    }
    assert.throws(() => analyseHolderChurn(series, undefined as never), RangeError);
    assert.equal(analyseHolderChurn(series, { dustThreshold: 0n }).dustThreshold, 0n);
  });

  test("a balance equal to the threshold is dust and one unit above it is a holding", () => {
    const report = analyseHolderChurn([
      observed(10, [{ owner: "edge", amount: 100n }, { owner: "above", amount: 101n }, { owner: "seller", amount: 5_000n }]),
      observed(20, [{ owner: "edge", amount: 101n }, { owner: "above", amount: 100n }, { owner: "seller", amount: 100n }]),
    ], { dustThreshold: 100n });
    const churn = churnOf(report);
    assert.deepEqual(churn.newHolders, [{ owner: "edge", identity: "owner", startAmount: 100n, endAmount: 101n }]);
    // A seller down to dust has exited, and the dust balance stays visible.
    assert.deepEqual(churn.exited, [
      { owner: "seller", identity: "owner", startAmount: 5_000n, endAmount: 100n },
      { owner: "above", identity: "owner", startAmount: 101n, endAmount: 100n },
    ]);
    assert.deepEqual(churn.retained, []);
    assert.equal(churn.startHolders, 2);
    assert.equal(churn.startDust, 1);
    assert.equal(churn.endHolders, 1);
    assert.equal(churn.endDust, 2);
    assert.equal(report.windows[0]!.dustThreshold, 100n);
  });

  test("a zero dust threshold counts every positive balance and never a zero row", () => {
    const churn = churnOf(analyseHolderChurn([
      observed(1, [{ owner: "one", amount: 1n }, { owner: "zero", amount: 0n }]),
      observed(2, [{ owner: "one", amount: 0n }, { owner: "zero", amount: 1n }]),
    ], { dustThreshold: 0n }));
    assert.deepEqual(churn.exited, [{ owner: "one", identity: "owner", startAmount: 1n, endAmount: 0n }]);
    assert.deepEqual(churn.newHolders, [{ owner: "zero", identity: "owner", startAmount: 0n, endAmount: 1n }]);
    assert.equal(churn.startDust, 0);
    assert.equal(churn.endDust, 0);
  });

  test("a sprayed dust airdrop adds no new holders and shows up as dust", () => {
    const sprayed: HolderBalance[] = Array.from({ length: 500 }, (_, i) => ({ owner: "spray-" + i, amount: 1n }));
    const churn = churnOf(analyseHolderChurn([
      observed(100, [{ owner: "whale", amount: 1_000_000n }]),
      observed(200, [{ owner: "whale", amount: 1_000_000n }, ...sprayed]),
    ], { dustThreshold: 1_000n }));
    assert.deepEqual(churn.newHolders, []);
    assert.deepEqual(owners(churn.retained), ["whale"]);
    assert.equal(churn.endHolders, 1);
    assert.equal(churn.endDust, 500);
  });

  test("an owner moving tokens between its own accounts is retained on the merged balance", () => {
    const churn = churnOf(analyseHolderChurn([
      observed(1, [{ owner: "mover", amount: 600n }, { owner: "splitter", amount: 600n }]),
      // mover: the old account is emptied and a new one holds the balance.
      // splitter: two accounts each below dust, together above it.
      observed(2, [
        { owner: "mover", amount: 0n },
        { owner: "mover", amount: 600n },
        { owner: "splitter", amount: 300n },
        { owner: "splitter", amount: 300n },
      ]),
    ], { dustThreshold: 500n }));
    assert.deepEqual(churn.newHolders, []);
    assert.deepEqual(churn.exited, []);
    assert.deepEqual(churn.retained, [
      { owner: "mover", identity: "owner", startAmount: 600n, endAmount: 600n },
      { owner: "splitter", identity: "owner", startAmount: 600n, endAmount: 600n },
    ]);
    assert.equal(churn.endHolders, 2);
  });

  test("token-account keys turn a self-transfer into one exit and one new key, by design", () => {
    const churn = churnOf(analyseHolderChurn([
      observed(1, [{ owner: "ata-old", amount: 600n, identity: "token-account" }]),
      observed(2, [{ owner: "ata-old", amount: 0n, identity: "token-account" }, { owner: "ata-new", amount: 600n, identity: "token-account" }]),
    ], { dustThreshold: 0n }));
    assert.equal(churn.identity, "token-account");
    assert.deepEqual(churn.exited, [{ owner: "ata-old", identity: "token-account", startAmount: 600n, endAmount: 0n }]);
    assert.deepEqual(churn.newHolders, [{ owner: "ata-new", identity: "token-account", startAmount: 0n, endAmount: 600n }]);
  });

  test("an unavailable observation leaves both of its windows without churn", () => {
    const report = analyseHolderChurn([
      observed(1, [{ owner: "a", amount: 10n }]),
      { observedAt: 2, coverage: "unavailable", balances: null },
      observed(3, [{ owner: "b", amount: 10n }]),
    ], { dustThreshold: 0n });
    assert.equal(report.windows.length, 2);
    for (const window of report.windows) {
      assert.equal(window.status, "unavailable");
      assert.equal(window.reason, "observation-unavailable");
      assert.equal(window.churn, null);
    }
    assert.equal(report.windows[0]!.endCoverage, "unavailable");
    assert.equal(report.windows[1]!.startCoverage, "unavailable");
  });

  test("coverage and balances must agree", () => {
    const valid = observed(1, []);
    assert.throws(() => analyseHolderChurn([valid, { observedAt: 2, coverage: "unavailable", balances: [] }], { dustThreshold: 0n }), TypeError);
    assert.throws(() => analyseHolderChurn([valid, { observedAt: 2, coverage: "complete", balances: null }], { dustThreshold: 0n }), TypeError);
    assert.throws(() => analyseHolderChurn([valid, { observedAt: 2, coverage: "full", balances: [] } as never], { dustThreshold: 0n }), TypeError);
    assert.throws(() => analyseHolderChurn([valid, null as never], { dustThreshold: 0n }), TypeError);
  });

  test("absence from a partial end observation is unknown, not an exit", () => {
    const report = analyseHolderChurn([
      observed(1, [{ owner: "kept", amount: 900n }, { owner: "missing", amount: 800n }, { owner: "dusty", amount: 700n }]),
      observed(2, [{ owner: "kept", amount: 900n }, { owner: "dusty", amount: 5n }, { owner: "fresh", amount: 400n }], "partial"),
    ], { dustThreshold: 10n });
    const window = report.windows[0]!;
    assert.equal(window.status, "partial");
    assert.equal(window.endCoverage, "partial");
    const churn = churnOf(report);
    assert.deepEqual(churn.exited, []);
    assert.deepEqual(churn.unknown, [
      { owner: "missing", identity: "owner", startAmount: 800n, endAmount: null },
      // Seen only at dust in a partial owner-keyed observation: other accounts may hold more.
      { owner: "dusty", identity: "owner", startAmount: 700n, endAmount: 5n },
    ]);
    // Absent from the complete start, so "fresh" is established as new.
    assert.deepEqual(churn.newHolders, [{ owner: "fresh", identity: "owner", startAmount: 0n, endAmount: 400n }]);
    assert.deepEqual(owners(churn.retained), ["kept"]);
    assert.equal(churn.endHolders, 2);
    assert.equal(churn.endDust, 1);
  });

  test("absence from a partial start observation is unknown, never a new holder either", () => {
    const churn = churnOf(analyseHolderChurn([
      observed(1, [{ owner: "top", amount: 5_000n }, { owner: "gone", amount: 3_000n }], "partial"),
      observed(2, [{ owner: "top", amount: 5_000n }, { owner: "late", amount: 50n }]),
    ], { dustThreshold: 0n }));
    assert.deepEqual(churn.newHolders, []);
    assert.deepEqual(churn.unknown, [{ owner: "late", identity: "owner", startAmount: null, endAmount: 50n }]);
    // Above dust in the partial start and absent from the complete end: an established exit.
    assert.deepEqual(churn.exited, [{ owner: "gone", identity: "owner", startAmount: 3_000n, endAmount: 0n }]);
    assert.deepEqual(owners(churn.retained), ["top"]);
  });

  test("two partial observations establish only holdings above dust", () => {
    const churn = churnOf(analyseHolderChurn([
      observed(1, [{ owner: "a", amount: 10n }, { owner: "b", amount: 9n }], "partial"),
      observed(2, [{ owner: "a", amount: 10n }, { owner: "c", amount: 9n }], "partial"),
    ], { dustThreshold: 0n }));
    assert.deepEqual(owners(churn.retained), ["a"]);
    assert.deepEqual(churn.newHolders, []);
    assert.deepEqual(churn.exited, []);
    assert.deepEqual(churn.unknown, [
      { owner: "b", identity: "owner", startAmount: 9n, endAmount: null },
      { owner: "c", identity: "owner", startAmount: null, endAmount: 9n },
    ]);
  });

  test("owner and token-account keys are never compared with each other", () => {
    const ownerKeys = observed(1, [{ owner: "w1", amount: 10n }]);
    const accountKeys = observed(2, [{ owner: "ata-1", amount: 10n, identity: "token-account" }]);
    const mixed = observed(3, [{ owner: "w1", amount: 10n }, { owner: "ata-2", amount: 5n, identity: "token-account" }]);
    const report = analyseHolderChurn([ownerKeys, accountKeys, mixed], { dustThreshold: 0n });
    assert.equal(report.windows[0]!.status, "unavailable");
    assert.equal(report.windows[0]!.reason, "identity-mismatch");
    assert.equal(report.windows[0]!.churn, null);
    assert.equal(report.windows[1]!.reason, "identity-mixed");
    assert.equal(report.windows[1]!.churn, null);
  });

  test("an empty complete observation is comparable with either key kind", () => {
    const report = analyseHolderChurn([
      observed(1, []),
      observed(2, [{ owner: "ata-1", amount: 10n, identity: "token-account" }]),
      observed(3, []),
    ], { dustThreshold: 0n });
    const opened = churnOf(report, 0);
    assert.equal(opened.identity, "token-account");
    assert.deepEqual(owners(opened.newHolders), ["ata-1"]);
    assert.equal(opened.startHolders, 0);
    const closed = churnOf(report, 1);
    assert.deepEqual(owners(closed.exited), ["ata-1"]);
    const empty = churnOf(analyseHolderChurn([observed(1, []), observed(2, [])], { dustThreshold: 0n }));
    assert.equal(empty.identity, "unknown");
    assert.equal(empty.startHolders + empty.endHolders, 0);
  });

  test("excluded infrastructure keys leave every window and never make keys mixed", () => {
    const report = analyseHolderChurn([
      observed(1, [{ owner: "w1", amount: 10n }, { owner: "pool-vault", amount: 9_000n, identity: "token-account" }]),
      observed(2, [{ owner: "w1", amount: 10n }, { owner: "curve", amount: 1n }]),
    ], { dustThreshold: 0n, exclude: ["pool-vault", "curve", "pool-vault"] });
    assert.deepEqual(report.excluded, ["curve", "pool-vault"]);
    const churn = churnOf(report);
    assert.equal(churn.identity, "owner");
    assert.deepEqual(owners(churn.retained), ["w1"]);
    assert.deepEqual(churn.newHolders, []);
    assert.equal(churn.startHolders, 1);
    assert.throws(() => analyseHolderChurn([], { dustThreshold: 0n, exclude: [""] }), TypeError);
    assert.throws(() => analyseHolderChurn([], { dustThreshold: 0n, exclude: [7 as never] }), TypeError);
  });

  test("rejects invalid supplied evidence rather than reporting it as unknown", () => {
    const options = { dustThreshold: 0n };
    const one = observed(1, [{ owner: "a", amount: 1n }]);
    assert.throws(() => analyseHolderChurn([one, observed(1, [])], options), /strictly increasing/);
    assert.throws(() => analyseHolderChurn([observed(5, []), one], options), /strictly increasing/);
    for (const observedAt of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      assert.throws(() => analyseHolderChurn([observed(observedAt, [])], options), RangeError);
    }
    assert.throws(() => analyseHolderChurn([observed(1, [{ owner: "a", amount: -1n }])], options), RangeError);
    assert.throws(() => analyseHolderChurn([observed(1, [{ owner: "a", amount: 1 as never }])], options), RangeError);
    assert.throws(() => analyseHolderChurn([observed(1, [{ owner: " ", amount: 1n }])], options), TypeError);
    assert.throws(() => analyseHolderChurn([observed(1, [{ owner: "a", amount: 1n, identity: "wallet" as never }])], options), TypeError);
    assert.throws(() => analyseHolderChurn([observed(1, [
      { owner: "ata", amount: 1n, identity: "token-account" },
      { owner: "ata", amount: 2n, identity: "token-account" },
    ])], options), /duplicate token account/);
    assert.throws(() => analyseHolderChurn("not a list" as never, options), TypeError);
  });

  test("fewer than two observations yield no windows", () => {
    assert.deepEqual(analyseHolderChurn([], { dustThreshold: 0n }).windows, []);
    assert.deepEqual(analyseHolderChurn([observed(1, [{ owner: "a", amount: 1n }])], { dustThreshold: 0n }).windows, []);
  });

  test("prototype-shaped keys are ordinary holders", () => {
    const keys = ["__proto__", "constructor", "toString", "hasOwnProperty"];
    const churn = churnOf(analyseHolderChurn([
      observed(1, keys.map(owner => ({ owner, amount: 5n }))),
      observed(2, [{ owner: "__proto__", amount: 5n }, { owner: "valueOf", amount: 5n }]),
    ], { dustThreshold: 0n, exclude: ["hasOwnProperty"] }));
    assert.deepEqual(owners(churn.retained), ["__proto__"]);
    assert.deepEqual(owners(churn.exited), ["constructor", "toString"]);
    assert.deepEqual(owners(churn.newHolders), ["valueOf"]);
    assert.equal(churn.startHolders, 3);

    const withoutProto = analyseHolderChurn([
      observed(1, [{ owner: "__proto__", amount: 5n }, { owner: "w1", amount: 5n }]),
      observed(2, [{ owner: "w1", amount: 5n }]),
    ], { dustThreshold: 0n, exclude: ["__proto__"] });
    assert.deepEqual(withoutProto.excluded, ["__proto__"]);
    assert.deepEqual(churnOf(withoutProto).exited, []);
    assert.deepEqual(owners(churnOf(withoutProto).retained), ["w1"]);
  });

  test("output ignores row order and leaves frozen inputs untouched", () => {
    const start: HolderBalance[] = [
      { owner: "a", amount: 30n }, { owner: "b", amount: 20n }, { owner: "c", amount: 20n }, { owner: "a", amount: 5n },
    ];
    const end: HolderBalance[] = [
      { owner: "d", amount: 20n }, { owner: "b", amount: 1n }, { owner: "e", amount: 20n }, { owner: "a", amount: 40n },
    ];
    const series = [observed(1, start), observed(2, end)];
    const frozen = series.map(item => Object.freeze({ ...item, balances: Object.freeze(item.balances!.map(row => Object.freeze({ ...row }))) }));
    const forward = analyseHolderChurn(frozen, { dustThreshold: 1n });
    const reversed = analyseHolderChurn([observed(1, [...start].reverse()), observed(2, [...end].reverse())], { dustThreshold: 1n });
    // Frozen inputs: any write to them would throw in this strict-mode module.
    assert.deepEqual(forward, reversed);
    const churn = churnOf(forward);
    assert.deepEqual(owners(churn.newHolders), ["d", "e"]);
    assert.deepEqual(owners(churn.exited), ["b", "c"]);
    assert.deepEqual(churn.retained, [{ owner: "a", identity: "owner", startAmount: 35n, endAmount: 40n }]);
    assert.equal(churn.endDust, 1);
  });

  test("every holder at an edge is accounted for exactly once across random series", () => {
    const random = generator(20_261_214);
    const pool = Array.from({ length: 12 }, (_, i) => "w" + i);
    const coverages = ["complete", "partial"] as const;
    // Zero rows, dust at either threshold, the threshold itself and clear holdings.
    const amounts = [0n, 1n, 8n, 9n, 70n];
    for (let round = 0; round < 300; round += 1) {
      const series: HolderObservation[] = [];
      for (let step = 0; step < 4; step += 1) {
        const balances: HolderBalance[] = [];
        for (const owner of pool) {
          if (random() < 0.4) continue;
          balances.push({ owner, amount: amounts[Math.floor(random() * amounts.length)]! });
        }
        series.push({ observedAt: 100 + step * 60, coverage: coverages[random() < 0.7 ? 0 : 1]!, balances });
      }
      const dustThreshold = random() < 0.5 ? 0n : 8n;
      for (const window of analyseHolderChurn(series, { dustThreshold }).windows) {
        const churn = window.churn!;
        const above = (amount: bigint | null) => amount !== null && amount > dustThreshold;
        const unknownAtStart = churn.unknown.filter(entry => above(entry.startAmount)).length;
        const unknownAtEnd = churn.unknown.filter(entry => above(entry.endAmount)).length;
        assert.equal(churn.retained.length + churn.exited.length + unknownAtStart, churn.startHolders);
        assert.equal(churn.retained.length + churn.newHolders.length + unknownAtEnd, churn.endHolders);
        assert.equal(window.status, window.startCoverage === "complete" && window.endCoverage === "complete" ? "observed" : "partial");
        if (window.status === "observed") assert.equal(churn.unknown.length, 0);
        if (window.startCoverage === "partial") assert.equal(churn.newHolders.length, 0);
        if (window.endCoverage === "partial") assert.equal(churn.exited.length, 0);
      }
    }
  });

  test("a capped largest-accounts snapshot becomes a partial observation", () => {
    const capped = buildHolderSnapshot(Array.from({ length: 20 }, (_, i) => ({ address: "ata-" + i, owner: "w" + i, amount: 100n - BigInt(i) })));
    const uncapped = buildHolderSnapshot([{ address: "ata-0", owner: "w0", amount: 100n }]);
    assert.equal(holderObservationFromSnapshot(capped, 1).coverage, "partial");
    assert.equal(holderObservationFromSnapshot(uncapped, 2).coverage, "complete");
    const churn = churnOf(analyseHolderChurn([
      holderObservationFromSnapshot(uncapped, 1),
      holderObservationFromSnapshot(buildHolderSnapshot([{ address: "ata-9", owner: "w9", amount: 50n }], { truncated: true }), 2),
    ], { dustThreshold: 0n }));
    assert.deepEqual(churn.exited, []);
    assert.deepEqual(churn.unknown, [{ owner: "w0", identity: "owner", startAmount: 100n, endAmount: null }]);
    assert.deepEqual(owners(churn.newHolders), ["w9"]);
  });

  test("a full holder scan is complete only when all scanned rows decoded fine", () => {
    const mint = "mint-1";
    const { holders } = aggregateTokenAccounts([
      { owner: "w1", mint, amount: 40n }, { owner: "w1", mint, amount: 2n }, { owner: "w2", mint, amount: 7n },
    ], mint);
    const scan = (accountsScanned: number, accountsDecoded: number | undefined): FullHolderSet => ({
      holders, identity: "owner", observedSupply: 49n, totalSupply: null, accountsScanned, skipped: 0,
      ...(accountsDecoded === undefined ? {} : { accountsDecoded }),
    });
    const full = holderObservationFromFullHolders(scan(3, 3), 7);
    assert.equal(full.coverage, "complete");
    assert.equal(full.observedAt, 7);
    assert.deepEqual(full.balances, [
      { owner: "w1", amount: 42n, identity: "owner" },
      { owner: "w2", amount: 7n, identity: "owner" },
    ]);
    assert.equal(holderObservationFromFullHolders(scan(4, 3), 7).coverage, "partial");
    assert.equal(holderObservationFromFullHolders(scan(3, undefined), 7).coverage, "partial");
  });
});
