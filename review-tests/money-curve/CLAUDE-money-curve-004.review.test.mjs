// Review evidence for CLAUDE-money-curve-004 (medium).
// computePosition nets fills quoted in different assets as if they were one unit; the server wallet route and
// walletLeaderboard then publish the result with no warning. EXPECTED TO FAIL at head 74c3c9a5.
// Run: node --test review-tests/money-curve/CLAUDE-money-curve-004.review.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

const root = new URL("../../packages/pnl/dist/src/", import.meta.url);
const { computePosition } = await import(new URL("pnl.js", root).href);
const { fillsFromEvents } = await import(new URL("fills.js", root).href);
const { walletLeaderboard } = await import(new URL("leaderboard.js", root).href);

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const trade = (id, slot, side, quoteSize, quoteMint, quoteDecimals) => ({
  id, kind: "trade", mint: "MINT", blockTime: 1_700_000_000 + slot, slot, transactionIndex: 0, index: 0,
  signature: "sig" + id, source: "review",
  payload: { trader: "W", side, baseSize: 100n, quoteSize, quoteMint, quoteDecimals, price: 1 },
});
// Buy 100 base for 1 SOL (1e9 lamports); sell the same 100 base for 150 USDC (150e6 micro-USDC).
const events = [trade("a", 1, "buy", 1_000_000_000n, SOL, 9), trade("b", 2, "sell", 150_000_000n, USDC, 6)];

test("extraction preserves both denominations (precondition)", () => {
  const { fills, malformed, unknownCost } = fillsFromEvents(events, "W");
  assert.deepEqual([fills.length, malformed, unknownCost], [2, 0, 0]);
  assert.deepEqual(fills.map((fill) => fill.quoteMint), [SOL, USDC]);
});

test("computePosition refuses or flags a position whose fills are quoted in different assets", () => {
  const { fills } = fillsFromEvents(events, "W");
  let position;
  try { position = computePosition(fills, "W", "MINT"); } catch { return; } // refusal is acceptable
  const flagged = position.oversold || position.orderUnknown || position.mixedDenomination === true;
  assert.ok(flagged, "realizedPnl " + position.realizedPnl + " = 150,000,000 micro-USDC - 1,000,000,000 lamports,"
    + " returned with no refusal and no flag");
});

test("walletLeaderboard does not rank on a cross-denomination sum", () => {
  const { fills } = fillsFromEvents(events, "W");
  let ranks;
  try { ranks = walletLeaderboard(fills); } catch { return; }
  const row = ranks.find((rank) => rank.wallet === "W");
  assert.ok(row === undefined || row.incomplete === true,
    "ranked with realizedPnl " + row?.realizedPnl + " and volume " + row?.volume + " (lamports + micro-USDC), incomplete=" + row?.incomplete);
});
