import assert from "node:assert/strict";
import { test } from "node:test";
import { walletLeaderboard, type WalletRank } from "../src/leaderboard.js";
import { computePosition, PnlError, type Fill, type Position } from "../src/pnl.js";

// Synthetic, offline fixtures only. No clock, no random source, no milliseconds.
const NATIVE_SOL_MINT = "So11111111111111111111111111111111111111112";
const SOL = { quoteMint: NATIVE_SOL_MINT, quoteDecimals: 9 };
const USD = { quoteMint: "SyntheticQuoteUsd", quoteDecimals: 6 };

function quoteIdentity(fill: Fill): string {
  const decimals = fill.quoteDecimals ?? (fill.quoteMint === NATIVE_SOL_MINT ? 9 : null);
  return (fill.quoteMint === undefined ? "absent" : "mint:" + fill.quoteMint) + "|" + (decimals ?? "unobserved");
}

/** The ranking as it was before the grouping: every mint filters all of the wallet's fills again. */
function filterLeaderboard(fills: readonly Fill[], limit = 0): WalletRank[] {
  const byWallet = new Map<string, Fill[]>();
  for (const fill of fills) {
    const list = byWallet.get(fill.wallet) ?? [];
    list.push(fill);
    byWallet.set(fill.wallet, list);
  }
  const ranks: WalletRank[] = [];
  for (const [wallet, walletFills] of byWallet) {
    const mints = [...new Set(walletFills.map((fill) => fill.mint))].sort();
    let realizedPnl = 0n;
    let openCost: bigint | null = 0n;
    const units = new Set<string>();
    let volume = 0n;
    let incomplete = false;
    let countedQuote: string | undefined;
    for (const mint of mints) {
      const mintFills = walletFills.filter((fill) => fill.mint === mint);
      const quote = quoteIdentity(mintFills[0]!);
      let position: Position;
      try {
        position = computePosition(mintFills, wallet, mint);
      } catch (error) {
        if (mintFills.every((fill) => quoteIdentity(fill) === quote)) throw error;
        for (const fill of mintFills) computePosition([fill], wallet, mint);
        incomplete = true;
        openCost = null;
        continue;
      }
      realizedPnl += position.realizedPnl;
      if (openCost !== null) openCost += position.costBasis;
      units.add(quote);
      if (position.oversold || position.orderUnknown) incomplete = true;
      if (countedQuote !== undefined && countedQuote !== quote) incomplete = true;
      countedQuote = quote;
    }
    for (const fill of walletFills) volume += fill.quoteSize;
    if (units.size > 1 && openCost !== 0n) openCost = null;
    ranks.push({ wallet, realizedPnl, openCost, volume, trades: walletFills.length, mints: mints.length, incomplete });
  }
  ranks.sort((a, b) => {
    if (a.realizedPnl !== b.realizedPnl) return a.realizedPnl > b.realizedPnl ? -1 : 1;
    if (a.volume !== b.volume) return a.volume > b.volume ? -1 : 1;
    return a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0;
  });
  return limit === 0 ? ranks : ranks.slice(0, limit);
}

/** Full rows are compared strictly (bigints included) for no limit, 0, 1, 2 and a limit past the last row. */
function sameRanks(fills: readonly Fill[], label: string): WalletRank[] {
  const all = walletLeaderboard(fills);
  assert.deepEqual(all, filterLeaderboard(fills), label + ", no limit");
  for (const limit of [0, 1, 2, all.length + 1]) {
    assert.deepEqual(walletLeaderboard(fills, { limit }), filterLeaderboard(fills, limit), label + ", limit " + limit);
  }
  assert.equal(walletLeaderboard(fills, { limit: 0 }).length, all.length, label + ", limit 0 keeps every wallet");
  assert.equal(walletLeaderboard(fills, { limit: 1 }).length, Math.min(1, all.length), label + ", limit 1 keeps one row");
  return all;
}

function errorOf(run: () => unknown): PnlError {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof PnlError, "expected PnlError, got " + String(error));
    return error;
  }
  return assert.fail("expected a PnlError, but nothing was thrown");
}

/** Both versions refuse the fills, with the message given here. */
function sameRefusal(fills: readonly Fill[], message: string, label: string): void {
  assert.equal(errorOf(() => filterLeaderboard(fills)).message, message, label + ", filter loop");
  assert.equal(errorOf(() => walletLeaderboard(fills)).message, message, label + ", grouped");
}

const fill = (id: string, wallet: string, mint: string, side: "buy" | "sell", base: bigint, quote: bigint, at: number,
  extra: Partial<Fill> = {}): Fill => ({ id, wallet, mint, side, baseSize: base, quoteSize: quote, at, ...extra });

/** A 32-bit LCG with a fixed seed, so every run sees the same fills. */
function lcg(seed: number): (bound: number) => number {
  let state = seed >>> 0;
  return (bound) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * bound);
  };
}

interface Shape {
  wallets: number;
  count: number;
  mintOf: (i: number, next: (bound: number) => number) => string;
  quoteOf?: (i: number, next: (bound: number) => number) => Partial<Fill>;
}

/** Sizes run past 2^53, so a lossy conversion to number would change a row. */
function seeded(seed: number, shape: Shape): Fill[] {
  const next = lcg(seed);
  return Array.from({ length: shape.count }, (_, i) => fill(
    "f" + i, "wallet" + next(shape.wallets), shape.mintOf(i, next), next(5) < 3 ? "buy" : "sell",
    BigInt(1 + next(1_000_000)) * 1_000_000_007n, BigInt(next(1_000_000)) * 10_000_000_019n + BigInt(next(1000)), 1 + next(400),
    { ...(shape.quoteOf === undefined ? SOL : shape.quoteOf(i, next)), ...(next(3) === 0 ? {} : { slot: i, transactionIndex: next(4) }) },
  ));
}

test("seeded fills over several wallets and mints rank exactly as the filter loop did", () => {
  let provisional = 0;
  let exact = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const fills = seeded(seed, { wallets: 5, count: 120, mintOf: (_, next) => "Mint" + next(9) });
    const rows = sameRanks(fills, "seed " + seed);
    assert.equal(rows.length, 5, "seed " + seed + " reaches every wallet");
    assert.equal(rows.reduce((sum, row) => sum + row.trades, 0), fills.length);
    assert.ok(rows.some((row) => row.volume > BigInt(Number.MAX_SAFE_INTEGER)));
    // A few fills per wallet leave some rows exact, so the incomplete flag is compared both ways.
    for (const row of sameRanks(fills.slice(0, 8), "short seed " + seed)) {
      if (row.incomplete) provisional++;
      else exact++;
    }
  }
  assert.ok(provisional > 0 && exact > 0, provisional + " provisional and " + exact + " exact short rows");
});

test("one mint per fill, one mint for all fills and no fills at all agree with the filter loop", () => {
  const apart = sameRanks(seeded(7, { wallets: 3, count: 150, mintOf: (i) => "Mint" + i }), "one mint per fill");
  for (const row of apart) assert.equal(row.mints, row.trades, row.wallet + " has as many mints as trades");
  assert.equal(apart.reduce((sum, row) => sum + row.mints, 0), 150);
  const together = sameRanks(seeded(8, { wallets: 3, count: 150, mintOf: () => "MintA" }), "one mint for all fills");
  assert.deepEqual(together.map((row) => row.mints), [1, 1, 1]);
  assert.deepEqual(sameRanks([], "no fills"), []);
});

test("mixed quote assets stay incomplete, and one wallet's group never reaches another wallet", () => {
  for (let seed = 1; seed <= 20; seed++) {
    const quotes: Array<Partial<Fill>> = [SOL, USD, {}, { quoteMint: NATIVE_SOL_MINT }];
    const rows = sameRanks(seeded(seed, {
      wallets: 4, count: 80, mintOf: (_, next) => "Mint" + next(12), quoteOf: (_, next) => quotes[next(quotes.length)]!,
    }), "mixed seed " + seed);
    assert.ok(rows.every((row) => row.incomplete), "every wallet mixes denominations at seed " + seed);
  }
  const rows = sameRanks([
    fill("a1", "ann", "MintA", "buy", 2n, 100n, 1, SOL), fill("a2", "ann", "MintA", "sell", 2n, 130n, 2, SOL),
    // The same mint in another wallet, quoted in another asset. That wallet's figures are in one unit.
    fill("b1", "ben", "MintA", "buy", 2n, 10n, 1, USD), fill("b2", "ben", "MintA", "sell", 2n, 15n, 2, USD),
    fill("b3", "ben", "MintB", "buy", 1n, 7n, 3, USD),
    // Bought in one asset and sold in another: refused as a position, counted in volume only.
    fill("c1", "cat", "MintA", "buy", 2n, 50n, 1, SOL), fill("c2", "cat", "MintA", "sell", 2n, 60n, 2, USD),
    fill("c3", "cat", "MintB", "buy", 3n, 9n, 1, USD), fill("c4", "cat", "MintB", "sell", 3n, 13n, 2, USD),
  ], "three wallets");
  assert.deepEqual(rows, [
    { wallet: "ann", realizedPnl: 30n, openCost: 0n, volume: 230n, trades: 2, mints: 1, incomplete: false },
    { wallet: "ben", realizedPnl: 5n, openCost: 7n, volume: 32n, trades: 3, mints: 2, incomplete: false },
    { wallet: "cat", realizedPnl: 4n, openCost: null, volume: 132n, trades: 4, mints: 2, incomplete: true },
  ]);
});

test("mints named like Object.prototype members or array indexes are ordinary", () => {
  const names = ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf", "", "0", "10", "9", "4294967295", "MintA"];
  const before = Reflect.ownKeys(Object.prototype);
  // Each mint earns its own power of two, so a lost, merged or doubled mint shows in the sum.
  const fills = names.flatMap((mint, i) => [
    fill("s" + i, "ann", mint, "sell", 1n, 1000n + 2n ** BigInt(i), 2, SOL), fill("b" + i, "ann", mint, "buy", 1n, 1000n, 1, SOL),
  ]);
  const gain = 2n ** BigInt(names.length) - 1n;
  assert.deepEqual(sameRanks(fills, "named mints"), [
    { wallet: "ann", realizedPnl: gain, openCost: 0n, volume: 2000n * BigInt(names.length) + gain, trades: 22, mints: 11, incomplete: false },
  ]);
  for (const mint of names) {
    assert.deepEqual(sameRanks(fills.filter((each) => each.mint === mint), "only " + JSON.stringify(mint)).map((row) => row.mints), [1]);
  }
  for (let seed = 1; seed <= 20; seed++) {
    sameRanks(seeded(seed, { wallets: 3, count: 60, mintOf: (_, next) => names[next(names.length)]! }), "named seed " + seed);
  }
  assert.deepEqual(Reflect.ownKeys(Object.prototype), before, "Object.prototype gained no key");
});

test("an invalid fill in a late mint is refused with the same first error", () => {
  const good = ["MintA", "MintB", "MintC"].flatMap((mint, i) => [
    fill("g" + i, "ann", mint, "buy", 5n, 10n, 1, SOL), fill("h" + i, "ann", mint, "sell", 5n, 12n, 2, SOL),
  ]);
  const zero = (id: string, wallet: string, mint: string, extra: Partial<Fill> = SOL): Fill => fill(id, wallet, mint, "buy", 0n, 1n, 3, extra);
  const nonPositive = (id: string): string => "fill " + id + " has a non-positive size";
  sameRefusal([...good, zero("z1", "ann", "MintZ")], nonPositive("z1"), "bad fill listed last");
  sameRefusal([zero("z1", "ann", "MintZ"), ...good], nonPositive("z1"), "bad fill listed first");
  // Mints are visited in sorted order, so the earlier mint's error wins although it is listed later.
  sameRefusal([zero("z1", "ann", "MintZ"), ...good, zero("y1", "ann", "MintY")], nonPositive("y1"), "two bad mints");
  sameRefusal([zero("p1", "ann", "__proto__"), zero("n1", "ann", "constructor"), ...good], nonPositive("p1"), "named mints");
  // Inside one mint the first bad fill in input order wins, whatever its time or id.
  sameRefusal([...good, zero("z9", "ann", "MintZ"), { ...zero("z1", "ann", "MintZ"), at: 0 }], nonPositive("z9"), "two bad fills");
  // Wallets are visited in the order they first appear.
  sameRefusal([fill("w1", "zed", "MintA", "buy", 1n, 1n, 1, SOL), zero("a1", "ann", "MintA"), zero("w2", "zed", "MintB")],
    nonPositive("w2"), "two bad wallets");
  // A mint with mixed quote assets still refuses its bad fill.
  sameRefusal([...good, fill("m1", "ann", "MintZ", "buy", 1n, 1n, 1, SOL), zero("m2", "ann", "MintZ", USD)],
    nonPositive("m2"), "bad fill in a mixed mint");
});

test("work per fill does not grow with the number of mints", () => {
  const count = 300;
  /** How often one ranking reads the mint of a fill, over all fills. */
  const reads = (mints: number): number => {
    let total = 0;
    const fills = Array.from({ length: count }, (_, i): Fill => ({
      ...fill("f" + i, "ann", "", "buy", 1n, 1n, i, SOL),
      get mint() {
        total++;
        return "Mint" + (i % mints);
      },
    }));
    assert.deepEqual(walletLeaderboard(fills).map((row) => [row.trades, row.mints]), [[count, mints]]);
    return total;
  };
  const single = reads(1);
  assert.ok(single >= count, "every fill's mint is read");
  // The filter loop read every fill again for each further mint.
  assert.equal(reads(20), single, "20 mints");
  assert.equal(reads(count), single, "one mint per fill");
});
