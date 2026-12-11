import assert from "node:assert/strict";
import { test } from "node:test";
import { walletLeaderboard } from "../src/leaderboard.js";
import type { Fill } from "../src/pnl.js";

const fill = (id: string, wallet: string, side: "buy" | "sell", base: bigint, quote: bigint): Fill => ({
  id, wallet, mint: "MintA", side, baseSize: base, quoteSize: quote, at: 1,
});

test("wallets are ranked by realized PnL, with volume then address as deterministic tie-breaks", () => {
  const fills: Fill[] = [
    fill("a1", "alice", "buy", 10n, 100n),
    fill("a2", "alice", "sell", 10n, 150n),
    fill("b1", "bob", "buy", 10n, 100n),
    fill("b2", "bob", "sell", 10n, 90n),
    fill("c1", "carol", "buy", 10n, 100n),
    fill("c2", "carol", "sell", 10n, 150n),
  ];
  const ranks = walletLeaderboard(fills);
  assert.deepEqual(ranks.map((rank) => rank.wallet), ["alice", "carol", "bob"]);
  assert.equal(ranks[0]?.realizedPnl, 50n);
  assert.equal(ranks[2]?.realizedPnl, -10n);
  assert.equal(ranks[0]?.volume, 250n);
  assert.equal(ranks[0]?.trades, 2);
});

test("a wallet with an oversold mint is marked incomplete instead of silently ranked", () => {
  const fills: Fill[] = [
    fill("x1", "dave", "sell", 10n, 100n),
    fill("y1", "erin", "buy", 10n, 100n),
  ];
  const ranks = walletLeaderboard(fills);
  assert.equal(ranks.find((rank) => rank.wallet === "dave")?.incomplete, true);
  assert.equal(ranks.find((rank) => rank.wallet === "erin")?.incomplete, false);

  // CLAUDE-money-curve-004: a wallet is not ranked as exact on a sum across quote assets.
  const SOL = "So11111111111111111111111111111111111111112";
  const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const quoted = (id: string, wallet: string, mint: string, side: "buy" | "sell", quote: bigint, at: number,
    quoteMint?: string, quoteDecimals?: number): Fill => ({
    id, wallet, mint, side, baseSize: 100n, quoteSize: quote, at,
    ...(quoteMint === undefined ? {} : { quoteMint }), ...(quoteDecimals === undefined ? {} : { quoteDecimals }),
  });
  const board = walletLeaderboard([
    // One mint bought in SOL and sold in USDC: the position is refused and adds no PnL.
    quoted("f1", "frank", "MintA", "buy", 1_000_000_000n, 1, SOL, 9),
    quoted("f2", "frank", "MintA", "sell", 150_000_000n, 2, USDC, 6),
    quoted("f3", "frank", "MintB", "buy", 100n, 1, SOL, 9),
    quoted("f4", "frank", "MintB", "sell", 130n, 2, SOL, 9),
    // Two exact positions, one in SOL and one in USDC: each is counted, the sum is not in one unit.
    quoted("g1", "grace", "MintA", "buy", 100n, 1, SOL, 9),
    quoted("g2", "grace", "MintA", "sell", 110n, 2, SOL, 9),
    quoted("g3", "grace", "MintB", "buy", 100n, 1, USDC, 6),
    quoted("g4", "grace", "MintB", "sell", 120n, 2, USDC, 6),
    // An unlabelled mint next to a labelled one is two identities as well.
    quoted("h1", "heidi", "MintA", "buy", 100n, 1),
    quoted("h2", "heidi", "MintB", "buy", 100n, 1, USDC, 6),
    // One denomination across two mints stays exact, also when the native precision is implied.
    quoted("i1", "ivan", "MintA", "buy", 100n, 1, SOL, 9),
    quoted("i2", "ivan", "MintA", "sell", 140n, 2, SOL, 9),
    quoted("i3", "ivan", "MintB", "buy", 100n, 1, SOL),
  ]);
  const row = (wallet: string) => board.find((rank) => rank.wallet === wallet);
  assert.equal(row("frank")?.incomplete, true, "was ranked with realizedPnl -850000000 and incomplete=false");
  assert.equal(row("frank")?.realizedPnl, 30n, "only the single-denomination mint is counted");
  assert.equal(row("frank")?.mints, 2);
  assert.equal(row("grace")?.incomplete, true);
  assert.equal(row("grace")?.realizedPnl, 30n);
  assert.equal(row("heidi")?.incomplete, true);
  assert.deepEqual(row("ivan"), { wallet: "ivan", realizedPnl: 40n, volume: 340n, trades: 3, mints: 2, incomplete: false });
  // The ranking rule itself is unchanged: realized PnL, then volume, then address.
  assert.deepEqual(board.map((rank) => rank.wallet), ["ivan", "frank", "grace", "heidi"]);
  // A fill that was refused before is still refused, not absorbed as incomplete.
  assert.throws(() => walletLeaderboard([fill("z1", "zed", "buy", 0n, 1n)]), /non-positive size/);
});

test("same-second legacy fills make the rank provisional even without an oversell", () => {
  const ranks = walletLeaderboard([
    fill("a", "alice", "buy", 10n, 100n),
    fill("b", "alice", "sell", 10n, 150n),
  ]);
  assert.equal(ranks[0]?.realizedPnl, 50n, "retain the deterministic legacy estimate");
  assert.equal(ranks[0]?.incomplete, true);
});

test("the limit is applied after ranking and negative limits are refused", () => {
  const fills: Fill[] = [fill("a1", "alice", "buy", 1n, 1n), fill("b1", "bob", "buy", 1n, 2n)];
  assert.deepEqual(walletLeaderboard(fills, { limit: 1 }).map((rank) => rank.wallet), ["bob"]);
  assert.throws(() => walletLeaderboard(fills, { limit: -1 }), /non-negative/);
});
