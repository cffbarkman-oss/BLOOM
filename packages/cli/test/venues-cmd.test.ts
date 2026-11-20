import assert from "node:assert/strict";
import { test } from "node:test";
import { baseSymbolOf, looksLikeMint, renderVenueSpread } from "../src/venues-cmd.js";

const venues = [
  { venue: "orca", pairs: 10, liquidityUsd: 392_847, volume24hUsd: 311_355 },
  { venue: "raydium", pairs: 9, liquidityUsd: 63_848, volume24hUsd: 18_477 },
];

test("the spread names both venues and is not averaged", () => {
  const text = renderVenueSpread({
    mint: "BONK", venues, pairs: 19, unpriced: 1,
    spread: { low: 0.000002056, high: 0.000002719, lowVenue: "orca", highVenue: "raydium", ratio: 1.32247 },
    capturedAt: "2026-11-20T16:00:00Z",
  });
  assert.match(text, /spread {4}32\.25% between orca \(low 0\.000002056\) and raydium \(high 0\.000002719\)/);
  assert.match(text, /the spread is reported, not averaged/);
  assert.match(text, /coverage {2}19 pair\(s\), 1 without a price/);
});

test("a single venue says the spread is not measurable rather than zero", () => {
  const text = renderVenueSpread({ mint: "X", venues: [venues[0]], pairs: 1, unpriced: 0, spread: null, capturedAt: "2026-11-20T16:00:00Z" });
  assert.match(text, /not measurable: fewer than two venues quoted a price/);
});

test("a pair is split to its base symbol and a mint is recognised as one", () => {
  assert.equal(baseSymbolOf("SOL/USDC"), "SOL");
  assert.equal(baseSymbolOf("BONK"), "BONK");
  assert.equal(looksLikeMint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"), true);
  assert.equal(looksLikeMint("SOL"), false);
});
