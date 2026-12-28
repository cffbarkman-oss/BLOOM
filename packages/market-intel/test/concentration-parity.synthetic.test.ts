/** The concentration report is built in one pass over holders that are already sorted. Its bytes must
 * equal those of a plain calculation that shares no code with it at all.
 *
 * `reference` below is that calculation. It merges, sorts and counts from the definitions. It
 * also writes out the key order. All holders are synthetic. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NATIVE_SOL_MINT } from "@bark/solana";
import { giniOfAscending, shareRatio, sortedConcentration } from "../src/concentration-report.js";
import {
  analyseConcentration, giniCoefficient, type ConcentrationReport, type HolderBalance,
} from "../src/holders.js";
import * as marketIntel from "../src/index.js";
import { TokenMetricsFold, type MetricEvent } from "../src/metrics.js";

const MINT = "synthetic-parity-mint";

/** As served: key order included, bigints as decimal strings. */
function bytes(report: unknown): string {
  return JSON.stringify(report, (_name, value: unknown) => typeof value === "bigint" ? value.toString() : value);
}

function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as Error).name + ": " + (error as Error).message;
  }
  return "accepted";
}

function random(start: number): (below: number) => number {
  let state = start;
  return below => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
}

/** A share of supply: the decimal a caller passes and the exact fraction. */
type Whale = { share?: number; over: bigint; under: bigint };
const WHALES: Whale[] = [
  { over: 1n, under: 100n }, { share: 0.01, over: 1n, under: 100n }, { share: 0, over: 0n, under: 1n },
  { share: 1, over: 1n, under: 1n }, { share: 0.125, over: 1n, under: 8n }, { share: 1e-9, over: 1n, under: 1_000_000_000n },
  { share: 0.1 + 0.2, over: 30_000_000_000_000_004n, under: 100_000_000_000_000_000n },
];

function descending(a: { amount: bigint }, b: { amount: bigint }): number {
  return a.amount < b.amount ? 1 : a.amount > b.amount ? -1 : 0;
}

function reference(holders: HolderBalance[], supply: bigint, exclude: string[], cuts: number[], whale: Whale) {
  const merged: { owner: string; identity: string; amount: bigint }[] = [];
  let snapshot = 0n;
  for (const { owner, amount, identity = "owner" } of holders) {
    snapshot += amount;
    const known = merged.find(row => row.owner === owner && row.identity === identity);
    if (known === undefined) merged.push({ owner, identity, amount });
    else known.amount += amount;
  }
  const held = merged.filter(row => row.amount > 0n && !exclude.includes(row.owner)).sort(descending);
  const shares = held.map(row => Number(row.amount) / Number(supply));
  const kinds = [...new Set(held.map(row => row.identity))];
  const add = (values: number[]) => values.reduce((sum, value) => sum + value, 0);
  const hhi = add(shares.map(share => share * share));
  const rising = [...shares].sort((a, b) => a - b);
  const n = rising.length;
  const scaled = whale.over * supply;
  return {
    identity: n === 0 ? "unknown" : kinds.length === 1 ? kinds[0] : "mixed",
    holderCount: n,
    snapshotSupply: snapshot,
    observedSupply: held.reduce((sum, row) => sum + row.amount, 0n),
    totalSupply: supply,
    top: held.map(({ owner, identity, amount }, i) => ({ owner, identity, amount, share: shares[i] })).slice(0, 50),
    topShares: Object.fromEntries(cuts.map(cut => [String(cut), add(shares.slice(0, cut))])),
    hhi,
    effectiveHolders: hhi === 0 ? 0 : 1 / hhi,
    gini: n === 0 ? 0 : (2 * add(rising.map((share, i) => (i + 1) * share))) / (n * add(rising)) - (n + 1) / n,
    whaleThreshold: scaled / whale.under + (scaled % whale.under === 0n ? 0n : 1n),
    whaleCount: held.filter(row => row.amount * whale.under >= scaled).length,
  };
}

/** Equal, tiny, zero, repeated and excluded balances beside ones above the safe integer range. */
function holderSet(pick: (below: number) => number): { holders: HolderBalance[]; exclude: string[] } {
  const equal = BigInt(1 + pick(1_000_000));
  const accounts = pick(3); // none, some or only token accounts
  const holders = Array.from({ length: pick(90) }, (_, i): HolderBalance => {
    const amount = [equal, BigInt(1 + pick(3)), 0n, BigInt(1 + pick(1_000)) * 10n ** BigInt(pick(24)), BigInt(1 + pick(2 ** 30))][pick(5)]!;
    if (accounts === 2 || (accounts === 1 && pick(4) === 0)) return { owner: "synthetic-account-" + i, amount, identity: "token-account" };
    const owner = pick(8) === 0 ? "synthetic-pool-" + pick(2) : "synthetic-owner-" + (pick(6) === 0 ? pick(i + 1) : i);
    return pick(2) === 0 ? { owner, amount } : { owner, amount, identity: "owner" };
  });
  return { holders, exclude: pick(3) === 0 ? [] : ["synthetic-pool-0", "synthetic-pool-1", "synthetic-absent"] };
}

/** The ratio of two integers, to the precision of a double. */
function ratio(over: bigint, under: bigint): number {
  return Number(over * 10n ** 30n / under) / 1e30;
}

test("synthetic parity: the report over 200 random holder sets is the plain calculation, byte for byte", () => {
  const pick = random(63);
  const seen = { equal: 0, tiny: 0, zero: 0, repeated: 0, excluded: 0, unlisted: 0, empty: 0, whales: 0, owner: 0, "token-account": 0, mixed: 0, unknown: 0 };
  for (let round = 0; round < 200; round += 1) {
    const { holders, exclude } = holderSet(pick);
    const sum = holders.reduce((total, holder) => total + holder.amount, 0n);
    const supply = sum + [0n, 1n, sum * BigInt(pick(50))][pick(3)]! || 1n;
    const cuts = [undefined, [1, 5, 10], [10, 3, 200, 0]][pick(3)];
    const whale = WHALES[pick(WHALES.length)]!;
    const options = { exclude, ...(cuts === undefined ? {} : { topCuts: cuts }), ...(whale.share === undefined ? {} : { whaleShare: whale.share }) };
    const expected = reference(holders, supply, exclude, cuts ?? [1, 5, 10, 20], whale);
    const report = analyseConcentration(holders, supply, options);
    assert.equal(bytes(report), bytes(expected), "round " + round);

    // The doubles are near the exact fractions too, so both sides cannot share a wrong formula.
    if (expected.holderCount > 0 && expected.holderCount === expected.top.length) {
      const held = expected.top.map(row => row.amount).reverse();
      const n = BigInt(held.length);
      const total = expected.observedSupply;
      const weighted = held.reduce((acc, amount, i) => acc + BigInt(i + 1) * amount, 0n);
      assert.ok(Math.abs(report.gini - ratio(2n * weighted - (n + 1n) * total, n * total)) < 1e-12, "gini, round " + round);
      assert.ok(Math.abs(report.hhi - ratio(held.reduce((acc, amount) => acc + amount * amount, 0n), supply * supply)) < 1e-12, "hhi, round " + round);
    }

    const amounts = report.top.map(row => row.amount);
    if (new Set(amounts).size < amounts.length) seen.equal += 1;
    if (amounts.some(amount => amount <= 3n)) seen.tiny += 1;
    if (holders.some(holder => holder.amount === 0n)) seen.zero += 1;
    if (new Set(holders.map(holder => holder.owner)).size < holders.length) seen.repeated += 1;
    if (report.snapshotSupply > report.observedSupply) seen.excluded += 1;
    if (report.holderCount > 50) seen.unlisted += 1;
    if (report.holderCount === 0) seen.empty += 1;
    if (report.whaleCount > 0 && report.whaleCount < report.holderCount) seen.whales += 1;
    seen[report.identity] += 1;
  }
  for (const [shape, count] of Object.entries(seen)) assert.ok(count > 0, "no round had this shape: " + shape);
});

test("synthetic parity: a report recorded from the earlier implementation is unchanged", () => {
  const report = analyseConcentration([
    { owner: "synthetic-b", amount: 7n }, { owner: "synthetic-pool", amount: 400n }, { owner: "synthetic-a", amount: 7n },
    { owner: "synthetic-empty", amount: 0n }, { owner: "synthetic-c", amount: 1n },
    { owner: "synthetic-account", amount: 31n, identity: "token-account" }, { owner: "synthetic-c", amount: 2n },
  ], 700n, { exclude: ["synthetic-pool"], topCuts: [10, 1, 2] });
  assert.equal(bytes(report), '{"identity":"mixed","holderCount":4,"snapshotSupply":"448","observedSupply":"48","totalSupply":"700","top":['
    + '{"owner":"synthetic-account","identity":"token-account","amount":"31","share":0.04428571428571428},'
    + '{"owner":"synthetic-b","identity":"owner","amount":"7","share":0.01},'
    + '{"owner":"synthetic-a","identity":"owner","amount":"7","share":0.01},'
    + '{"owner":"synthetic-c","identity":"owner","amount":"3","share":0.004285714285714286}],'
    + '"topShares":{"1":0.04428571428571428,"2":0.054285714285714284,"10":0.06857142857142856},'
    + '"hhi":0.002179591836734693,"effectiveHolders":458.801498127341,"gini":0.4375000000000002,"whaleThreshold":"7","whaleCount":3}');
});

function trade(i: number, trader: string, size: bigint): MetricEvent {
  const blockTime = 1_000 + i;
  return {
    id: "synthetic-" + i + ":pumpfun:trade:0", signature: "synthetic-" + i, source: "pumpfun", index: 0, kind: "trade", mint: MINT,
    slot: blockTime, transactionIndex: 0, blockTime,
    payload: {
      price: 1, baseSize: size < 0n ? -size : size, quoteSize: 5n, quoteMint: NATIVE_SOL_MINT, quoteDecimals: 9,
      trader, side: size < 0n ? "sell" : "buy",
    },
  };
}

test("synthetic parity: the running fold matches the plain calculation over its net balances", () => {
  const pick = random(1_063);
  const seen = { equal: 0, sold: 0, unlisted: 0 };
  for (let round = 0; round < 40; round += 1) {
    const net: HolderBalance[] = [];
    const rows: MetricEvent[] = [];
    const change = (holder: HolderBalance, size: bigint) => {
      holder.amount += size;
      rows.push(trade(rows.length, holder.owner, size));
    };
    const traders = 1 + pick(160);
    for (let i = 0; i < traders; i += 1) {
      const holder = { owner: "synthetic-trader-" + i, amount: 0n };
      net.push(holder);
      change(holder, [5n, 1n, BigInt(1 + pick(1_000)) * 10n ** BigInt(pick(22))][pick(3)]!);
    }
    for (const holder of net) {
      // Sold out, sold below zero (tokens that arrived by a transfer) or bought again.
      const next = [0n, -holder.amount, -holder.amount - 3n, 5n][pick(4)]!;
      if (next !== 0n) change(holder, next);
    }
    const held = net.filter(holder => holder.amount > 0n);
    // Rows arrive late and in parts. The fold is read after each part.
    const late = rows.map(row => ({ row, at: pick(1_000) })).sort((a, b) => a.at - b.at).map(({ row }) => row);
    const fold = new TokenMetricsFold(MINT);
    for (let from = 0; from < late.length; from += 25) {
      fold.add(late.slice(from, from + 25));
      fold.result();
    }
    const total = held.reduce((sum, holder) => sum + holder.amount, 0n);
    const expected = held.length === 0 ? null : reference(held, total, [], [1, 5, 10], WHALES[0]!);
    assert.equal(bytes(fold.result().concentration), bytes(expected), "round " + round);
    if (new Set(held.map(holder => holder.amount)).size < held.length) seen.equal += 1;
    if (held.length < net.length) seen.sold += 1;
    if (held.length > 50) seen.unlisted += 1;
  }
  for (const [shape, count] of Object.entries(seen)) assert.ok(count > 0, "no round had this shape: " + shape);
});

test("synthetic parity: one fold read sorts the traders once, like a holder list", () => {
  const holders = Array.from({ length: 300 }, (_, i) => ({ owner: "synthetic-trader-" + i, amount: BigInt(1 + (i * 7) % 300) }));
  const fold = new TokenMetricsFold(MINT);
  fold.add(holders.map(({ owner, amount }, i) => trade(i, owner, amount)));
  const sort = Array.prototype.sort;
  const longSorts = (run: () => ConcentrationReport | null): number => {
    let calls = 0;
    Array.prototype.sort = function (this: unknown[], compare?: (a: never, b: never) => number) {
      if (this.length >= holders.length) calls += 1;
      return sort.call(this, compare as never);
    } as typeof sort;
    try {
      assert.equal(run()?.holderCount, holders.length);
    } finally {
      Array.prototype.sort = sort;
    }
    return calls;
  };
  assert.equal(longSorts(() => fold.result().concentration), 1);
  assert.equal(longSorts(() => analyseConcentration(holders, 100_000n)), 1);
});

test("synthetic parity: a sorted list is read as it is and never changed", () => {
  const sorted = [900n, 60n, 60n, 1n].map((amount, i) => Object.freeze({ owner: "synthetic-owner-" + i, amount, arrival: i }));
  const report = sortedConcentration(Object.freeze(sorted), 2_000n, { topCuts: [2] });
  assert.equal(bytes(report), bytes(reference(sorted.map(({ owner, amount }) => ({ owner, amount })), 2_000n, [], [2], WHALES[0]!)));
  assert.deepEqual(Object.keys(report.top[0]!), ["owner", "identity", "amount", "share"], "no other field of a record is listed");
  assert.deepEqual(sorted.map(row => row.amount), [900n, 60n, 60n, 1n]);
});

test("synthetic parity: whales are counted down to and including the exact whole-number threshold", () => {
  const supply = 10n ** 27n + 1n; // one percent of it is not a whole balance, and doubles cannot tell the three apart
  const threshold = 10n ** 25n + 1n;
  const sorted = [threshold + 1n, threshold, threshold, threshold - 1n].map((amount, i) => ({ owner: "synthetic-owner-" + i, amount }));
  assert.equal(Number(threshold + 1n), Number(threshold - 1n));
  const report = sortedConcentration(sorted, supply);
  assert.equal(report.whaleThreshold, threshold);
  assert.equal(report.whaleCount, 3);
  assert.equal(sortedConcentration(sorted, supply, { whaleShare: 0 }).whaleCount, 4, "a zero share counts every holder");
  assert.equal(sortedConcentration(sorted, supply, { whaleShare: 1 }).whaleCount, 0);
  assert.deepEqual(shareRatio(2.5e-7), { numerator: 25n, denominator: 10n ** 8n });
});

test("synthetic parity: the ascending Gini skips non-positive values and matches giniCoefficient", () => {
  assert.equal(giniOfAscending([]), 0);
  assert.equal(giniOfAscending([0, 0]), 0);
  assert.equal(giniOfAscending([4, 4, 4]), 0);
  assert.equal(giniOfAscending([1, 3]), 0.25);
  assert.equal(giniOfAscending([NaN, -2, -0, 0, 1, 3]), 0.25);
  const pick = random(5);
  const rising = Array.from({ length: 64 }, () => pick(1_000) / 7).sort((a, b) => a - b);
  assert.ok(new Set(rising).size < rising.length, "the values must hold a tie");
  const shuffled = rising.map(value => ({ value, at: pick(1_000) })).sort((a, b) => a.at - b.at).map(({ value }) => value);
  assert.notDeepEqual(shuffled, rising);
  assert.equal(giniOfAscending(rising), giniCoefficient(shuffled));
});

test("synthetic parity: refusals keep type, message and order on both paths", () => {
  const huge = 10n ** 400n;
  const blank = [{ owner: "synthetic-a", amount: huge }, { owner: " ", amount: 1n }];
  const unnamed = "TypeError: missing holder identity";
  const beyond = "RangeError: total supply cannot be represented for concentration ratios";
  assert.equal(refusal(() => analyseConcentration(blank, huge * 2n)), unnamed);
  assert.equal(refusal(() => analyseConcentration(blank.slice(0, 1), huge * 2n)), beyond);
  assert.equal(refusal(() => sortedConcentration([], huge)), beyond);
  assert.match(refusal(() => analyseConcentration(blank, 0n, { whaleShare: 2 })), /^RangeError: whaleShare must be finite/);
  assert.match(refusal(() => sortedConcentration([], 1n, { whaleShare: NaN })), /^RangeError: whaleShare must be finite/);

  const read = (...rows: [string, bigint][]) => {
    const fold = new TokenMetricsFold(MINT);
    fold.add(rows.map(([trader, size], i) => trade(i, trader, size)));
    return () => fold.result();
  };
  assert.equal(refusal(read(["synthetic-a", huge])), beyond);
  for (const name of [" ", "\t\n", "\u00a0"]) {
    assert.equal(refusal(read(["synthetic-a", huge], [name, 1n])), unnamed, "the blank holder is refused first");
    assert.equal(refusal(read([name, 1n])), unnamed);
    // A blank trader that holds nothing is no holder: the others are reported.
    const soldOut = read(["synthetic-a", 9n], [name, 4n], [name, -4n])().concentration;
    assert.equal(bytes(soldOut), bytes(reference([{ owner: "synthetic-a", amount: 9n }], 9n, [], [1, 5, 10], WHALES[0]!)));
  }
});

test("synthetic parity: the sorted entry point stays internal to the package", () => {
  assert.equal(typeof marketIntel.analyseConcentration, "function");
  for (const name of ["sortedConcentration", "giniOfAscending", "shareRatio"]) assert.ok(!(name in marketIntel), name);
});
