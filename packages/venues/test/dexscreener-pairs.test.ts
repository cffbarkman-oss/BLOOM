import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDexScreenerPairs, summariseDexVenues } from "../src/dexscreener-pairs.js";

const pairs = [
  { dexId: "orca", pairAddress: "p1", priceUsd: "0.0000020", liquidity: { usd: 200_000 }, volume: { h24: 300_000 } },
  { dexId: "raydium", pairAddress: "p2", priceUsd: "0.0000022", liquidity: { usd: 100_000 }, volume: { h24: 50_000 } },
  { dexId: "meteora", pairAddress: "p3", priceUsd: null, liquidity: { usd: 0 }, volume: {} },
  { dexId: "orca" },
];

test("both shapes parse, and entries without a venue or pair are counted", () => {
  assert.equal(parseDexScreenerPairs({ pairs }).pairs.length, 3);
  assert.equal(parseDexScreenerPairs(pairs).pairs.length, 3);
  assert.equal(parseDexScreenerPairs(pairs).skipped, 1);
});

test("an unvalued pair leaves the venue total a floor, not a guess", () => {
  const { venues } = summariseDexVenues(parseDexScreenerPairs(pairs).pairs);
  const orca = venues.find((venue) => venue.venue === "orca");
  assert.equal(orca?.liquidityUsd, 200_000);
  assert.equal(orca?.pairs, 1);
});

test("the spread is reported with both venues and a ratio", () => {
  const { spread } = summariseDexVenues(parseDexScreenerPairs(pairs).pairs);
  assert.equal(spread?.lowVenue, "orca");
  assert.equal(spread?.highVenue, "raydium");
  assert.equal(spread !== null && spread.ratio > 1.09 && spread.ratio < 1.11, true);
});

test("one priced pair means no spread, not a spread of one", () => {
  const { spread } = summariseDexVenues(parseDexScreenerPairs([pairs[0]]).pairs);
  assert.equal(spread, null);
});

test("pairs: null is an empty list, not a bad payload", () => {
  assert.equal(parseDexScreenerPairs({ schemaVersion: "1.0.0", pairs: null }).pairs.length, 0);
});

test("a payload with neither shape is refused", () => {
  assert.throws(() => parseDexScreenerPairs({ nope: true }), /expected an array/);
});
