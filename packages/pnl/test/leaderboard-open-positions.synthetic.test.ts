import assert from "node:assert/strict";
import { test } from "node:test";
import { walletLeaderboard, type WalletRank } from "../src/leaderboard.js";
import { PnlError, type Fill } from "../src/pnl.js";

// Synthetic, offline fixtures only. No clock, no random source, no milliseconds.
const SOL = { quoteMint: "So11111111111111111111111111111111111111112", quoteDecimals: 9 };
const USD = { quoteMint: "SyntheticQuoteUsd", quoteDecimals: 6 };

const fill = (id: string, wallet: string, mint: string, side: "buy" | "sell", base: bigint, quote: bigint, at: number,
  extra: Partial<Fill> = SOL): Fill => ({ id, wallet, mint, side, baseSize: base, quoteSize: quote, at, ...extra });

/** The one row of a wallet, with every field. */
function rowOf(fills: readonly Fill[], wallet: string): WalletRank {
  const rows = walletLeaderboard(fills).filter((row) => row.wallet === wallet);
  assert.equal(rows.length, 1, wallet + " has one row");
  return rows[0]!;
}

/** A 32-bit LCG with a fixed seed, so every run sees the same fills and orders. */
function lcg(seed: number): (bound: number) => number {
  let state = seed >>> 0;
  return (bound) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * bound);
  };
}

function shuffled(fills: readonly Fill[], next: (bound: number) => number): Fill[] {
  const out = [...fills];
  for (let i = out.length - 1; i > 0; i--) {
    const j = next(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** One wallet per case: a held loser, a full exit, and every reason a row is incomplete. */
const BOARD: readonly Fill[] = [
  // Took a small win and still holds a token that was bought for 5,000.
  fill("l1", "loser", "MintWin", "buy", 10n, 100n, 1), fill("l2", "loser", "MintWin", "sell", 10n, 160n, 2),
  fill("l3", "loser", "MintHeld", "buy", 1_000n, 5_000n, 3),
  // Sold everything, one mint at a loss.
  fill("f1", "flat", "MintA", "buy", 10n, 5_000n, 1), fill("f2", "flat", "MintA", "sell", 10n, 4_000n, 2),
  fill("f3", "flat", "MintB", "buy", 4n, 40n, 3), fill("f4", "flat", "MintB", "sell", 4n, 50n, 4),
  // Sold more than was recorded, and holds a later buy.
  fill("o1", "oversold", "MintA", "sell", 5n, 50n, 1), fill("o2", "oversold", "MintA", "buy", 5n, 70n, 2),
  // A buy and a sell in the same second with no chain order.
  fill("s1", "samesecond", "MintA", "buy", 10n, 300n, 1), fill("s2", "samesecond", "MintA", "sell", 5n, 200n, 1),
  // One mint bought in two assets, so its position is refused. The other mint is held for 80.
  fill("r1", "refused", "MintA", "buy", 1n, 900n, 1), fill("r2", "refused", "MintA", "buy", 1n, 7n, 2, USD),
  fill("r3", "refused", "MintB", "buy", 1n, 80n, 3),
  // Two exact positions in two assets, both held.
  fill("t1", "twounits", "MintA", "buy", 1n, 30n, 1), fill("t2", "twounits", "MintB", "buy", 1n, 40n, 2, USD),
  // One unit held, the other sold.
  fill("h1", "halfunits", "MintA", "buy", 1n, 30n, 1),
  fill("h2", "halfunits", "MintB", "buy", 1n, 40n, 2, USD), fill("h3", "halfunits", "MintB", "sell", 1n, 41n, 3, USD),
  // Two assets, and nothing held in either.
  fill("e1", "exited", "MintA", "buy", 1n, 30n, 1), fill("e2", "exited", "MintA", "sell", 1n, 31n, 2),
  fill("e3", "exited", "MintB", "buy", 1n, 40n, 1, USD), fill("e4", "exited", "MintB", "sell", 1n, 41n, 2, USD),
];

const EXPECTED: readonly WalletRank[] = [
  { wallet: "loser", realizedPnl: 60n, openCost: 5_000n, volume: 5_260n, trades: 3, mints: 2, incomplete: false },
  { wallet: "samesecond", realizedPnl: 50n, openCost: 150n, volume: 500n, trades: 2, mints: 1, incomplete: true },
  { wallet: "exited", realizedPnl: 2n, openCost: 0n, volume: 142n, trades: 4, mints: 2, incomplete: true },
  { wallet: "halfunits", realizedPnl: 1n, openCost: null, volume: 111n, trades: 3, mints: 2, incomplete: true },
  { wallet: "refused", realizedPnl: 0n, openCost: null, volume: 987n, trades: 3, mints: 2, incomplete: true },
  { wallet: "oversold", realizedPnl: 0n, openCost: 70n, volume: 120n, trades: 2, mints: 1, incomplete: true },
  { wallet: "twounits", realizedPnl: 0n, openCost: null, volume: 70n, trades: 2, mints: 2, incomplete: true },
  { wallet: "flat", realizedPnl: -990n, openCost: 0n, volume: 9_090n, trades: 4, mints: 2, incomplete: false },
];

test("a wallet holding a 5,000 loser shows an open cost of 5,000 beside its realized PnL", () => {
  const row = rowOf(BOARD, "loser");
  assert.equal(row.openCost, 5_000n);
  assert.equal(row.realizedPnl, 60n, "the held token adds nothing to realized PnL");
  assert.equal(row.incomplete, false);
  // The cost is its own field. Without a price the row states neither a value nor an unrealized figure.
  assert.deepEqual(Object.keys(row), ["wallet", "realizedPnl", "openCost", "volume", "trades", "mints", "incomplete"]);

  // A partial sale frees only its own share of the cost, oldest lot first and to the last unit.
  const partial = [
    fill("p1", "pat", "MintA", "buy", 3n, 100n, 1), fill("p2", "pat", "MintA", "buy", 2n, 7n, 2),
    fill("p3", "pat", "MintA", "sell", 1n, 50n, 3),
  ];
  assert.equal(rowOf(partial, "pat").openCost, 74n, "100 - floor(100 / 3) + 7");
  assert.equal(rowOf([...partial, fill("p4", "pat", "MintA", "sell", 2n, 1n, 4)], "pat").openCost, 7n);

  // Past 2^53 no unit is lost, over two held mints.
  const wide = 2n ** 80n + 1n;
  assert.equal(rowOf([fill("w1", "wyn", "MintA", "buy", 1n, wide, 1), fill("w2", "wyn", "MintB", "buy", 1n, 2n, 2)], "wyn").openCost, wide + 2n);
});

test("a wallet that sold everything shows an open cost of 0", () => {
  const row = rowOf(BOARD, "flat");
  assert.equal(row.openCost, 0n);
  assert.equal(row.realizedPnl, -990n, "the closed loss stays in realized PnL");
  assert.equal(row.incomplete, false);
  // Three sales of a cost that three does not divide release every unit.
  const thirds = [1, 2, 3].map((at) => fill("s" + at, "tri", "MintA", "sell", 1n, 1n, at + 1));
  assert.equal(rowOf([fill("b", "tri", "MintA", "buy", 3n, 100n, 1), ...thirds], "tri").openCost, 0n);
});

test("a row marked incomplete stays incomplete, and its open cost is provisional or unknown", () => {
  const rows = walletLeaderboard(BOARD);
  const costs = rows.filter((row) => row.incomplete).map((row) => [row.wallet, row.openCost]);
  assert.deepEqual(costs, [
    ["samesecond", 150n], ["exited", 0n], ["halfunits", null], ["refused", null], ["oversold", 70n], ["twounits", null],
  ]);
  // A later exact trade in another mint repairs neither the mark nor the cost.
  const later = rows.filter((row) => row.incomplete).map((row) => fill("z-" + row.wallet, row.wallet, "MintZ", "buy", 1n, 5n, 9));
  const after = new Map(walletLeaderboard([...BOARD, ...later]).map((row) => [row.wallet, row]));
  const grown: Record<string, bigint | null> = {
    samesecond: 155n, exited: null, halfunits: null, refused: null, oversold: 75n, twounits: null,
  };
  for (const [wallet, openCost] of Object.entries(grown)) {
    assert.equal(after.get(wallet)?.incomplete, true, wallet);
    assert.equal(after.get(wallet)?.openCost, openCost, wallet);
  }
});

test("input order does not change any row, open cost included", () => {
  assert.deepEqual(walletLeaderboard(BOARD), EXPECTED);
  assert.deepEqual(walletLeaderboard([...BOARD].reverse()), EXPECTED, "reversed input");
  const next = lcg(0xd10);
  for (let round = 0; round < 200; round++) {
    const order = shuffled(BOARD, next);
    assert.deepEqual(walletLeaderboard(order), EXPECTED, "shuffle round " + round);
    assert.deepEqual(walletLeaderboard(order, { limit: 2 }), EXPECTED.slice(0, 2), "limited, round " + round);
  }
});

test("open cost never moves the ranking, which stays realized PnL, then volume, then address", () => {
  const win = (wallet: string, gain: bigint): Fill[] => [
    fill(wallet + "1", wallet, "MintA", "buy", 1n, 100n, 1), fill(wallet + "2", wallet, "MintA", "sell", 1n, 100n + gain, 2),
  ];
  const held = (wallet: string, cost: bigint, at: number): Fill => fill(wallet + at, wallet, "MintHeld" + at, "buy", 1n, cost, at);
  const names = (fills: readonly Fill[]): string[] => walletLeaderboard(fills).map((row) => row.wallet);
  // The best earner also has the most money tied up; the worst has none.
  assert.deepEqual(names([...win("low", 1n), ...win("mid", 5n), held("mid", 10n, 3), ...win("top", 9n), held("top", 9_000n, 3)]), ["top", "mid", "low"]);
  // The best earner has nothing tied up, and the worst has the most.
  assert.deepEqual(names([...win("low", 1n), held("low", 9_000n, 3), ...win("mid", 5n), held("mid", 10n, 3), ...win("top", 9n)]), ["top", "mid", "low"]);
  // On equal PnL and volume the address decides, whichever wallet has the open cost.
  const closed = (wallet: string): Fill[] => [
    fill(wallet + "1", wallet, "MintA", "buy", 1n, 50n, 1), fill(wallet + "2", wallet, "MintA", "sell", 1n, 50n, 2),
  ];
  assert.deepEqual(names([held("ann", 100n, 1), ...closed("bea")]), ["ann", "bea"]);
  assert.deepEqual(names([...closed("ann"), held("bea", 100n, 1)]), ["ann", "bea"]);
});

test("open cost equals buys minus sells plus realized PnL for every exact history", () => {
  let heldWallets = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const next = lcg(seed);
    const fills: Fill[] = [];
    const held: Record<string, bigint> = Object.create(null);
    let buys = 0n;
    let sells = 0n;
    for (let at = 1; at <= 40; at++) {
      const mint = "Mint" + next(4);
      const open = held[mint] ?? 0n;
      const sell = open > 0n && next(2) === 0;
      const base = sell ? BigInt(next(Number(open))) + 1n : BigInt(next(50)) + 1n;
      const quote = BigInt(next(10_000)) * 2n ** 60n + BigInt(next(1_000));
      if (sell) sells += quote;
      else buys += quote;
      held[mint] = sell ? open - base : open + base;
      fills.push(fill("f" + at, "ann", mint, sell ? "sell" : "buy", base, quote, at));
    }
    const row = rowOf(shuffled(fills, next), "ann");
    assert.equal(row.incomplete, false, "no oversell and no shared second at seed " + seed);
    assert.equal(row.openCost, buys - sells + row.realizedPnl, "seed " + seed);
    if (Object.values(held).every((amount) => amount === 0n)) assert.equal(row.openCost, 0n, "seed " + seed);
    else heldWallets++;
  }
  assert.ok(heldWallets > 50, "most histories end with something held");
});

test("a fill with an unknown or negative cost is refused, never counted as 0", () => {
  const good = fill("g1", "ann", "MintA", "buy", 1n, 5_000n, 1);
  for (const quoteSize of [undefined, null, 5_000, "5000", -1n]) {
    const bad = { ...fill("b1", "ann", "MintB", "buy", 1n, 1n, 2), quoteSize } as unknown as Fill;
    assert.throws(() => walletLeaderboard([good, bad]), PnlError, String(quoteSize));
  }
});
