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
