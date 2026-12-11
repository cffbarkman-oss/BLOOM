import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDexScreenerPairs, summariseDexVenues } from "../src/dexscreener-pairs.js";

const identity = { chainId: "solana", baseToken: { address: "A" }, quoteToken: { address: "B" } };
const rowIdentity = { chainId: "solana", baseMint: "A", quoteMint: "B" };
const pairs = [
  { ...identity, dexId: "orca", pairAddress: "p1", priceUsd: "0.0000020", liquidity: { usd: 200_000 }, volume: { h24: 300_000 } },
  { ...identity, dexId: "raydium", pairAddress: "p2", priceUsd: "0.0000022", liquidity: { usd: 100_000 }, volume: { h24: 50_000 } },
  { ...identity, dexId: "meteora", pairAddress: "p3", priceUsd: null, liquidity: { usd: 0 }, volume: {} },
  { ...identity, dexId: "orca" },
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

test("invalid prices are unpriced and cannot create a spread with one valid quote", () => {
  for (const priceUsd of ["0", 0, "-1", -1, NaN, Infinity, "Infinity"]) {
    const parsed = parseDexScreenerPairs([
      { ...identity, dexId: "orca", pairAddress: "p1", priceUsd },
      { ...identity, dexId: "raydium", pairAddress: "p2", priceUsd: "10" },
    ]);
    assert.equal(parsed.pairs[0].priceUsd, null);
    assert.equal(parsed.skipped, 0);
    assert.equal(summariseDexVenues(parsed.pairs).spread, null);
  }
});

test("only finite positive prices participate in the spread, even without parsing", () => {
  const rows = [
    { ...rowIdentity, venue: "orca", pairAddress: "p1", priceUsd: 0, liquidityUsd: null, volume24hUsd: null },
    { ...rowIdentity, venue: "raydium", pairAddress: "p2", priceUsd: 10, liquidityUsd: null, volume24hUsd: null },
    { ...rowIdentity, venue: "meteora", pairAddress: "p3", priceUsd: 20, liquidityUsd: null, volume24hUsd: null },
  ];
  for (const priceUsd of [0, -1, NaN, Infinity, -Infinity]) {
    rows[0].priceUsd = priceUsd;
    assert.equal(summariseDexVenues(rows.slice(0, 2)).spread, null);
    assert.deepEqual(summariseDexVenues(rows).spread, {
      low: 10, high: 20, lowVenue: "raydium", highVenue: "meteora", ratio: 2,
    });
  }
});

test("liquidity and volume must be finite and nonnegative, including valid zero values", () => {
  for (const value of [-1, "-1", NaN, Infinity, "Infinity"]) {
    const parsed = parseDexScreenerPairs([
      { ...identity, dexId: "orca", pairAddress: "p1", liquidity: { usd: value }, volume: { h24: value } },
      { ...identity, dexId: "orca", pairAddress: "p2", liquidity: { usd: 0 }, volume: { h24: "0" } },
      { ...identity, dexId: "orca", pairAddress: "p3", liquidity: { usd: "100" }, volume: { h24: 200 } },
    ]);
    assert.equal(parsed.pairs[0].liquidityUsd, null);
    assert.equal(parsed.pairs[0].volume24hUsd, null);
    assert.equal(parsed.pairs[1].liquidityUsd, 0);
    assert.equal(parsed.pairs[1].volume24hUsd, 0);
    assert.deepEqual(summariseDexVenues(parsed.pairs).venues, [
      { venue: "orca", pairs: 3, liquidityUsd: 100, volume24hUsd: 200 },
    ]);
  }
  const parsed = parseDexScreenerPairs([pairs[0]]);
  for (const value of [-1, NaN, Infinity, -Infinity]) {
    const invalid = { ...parsed.pairs[0], liquidityUsd: value, volume24hUsd: value };
    assert.deepEqual(summariseDexVenues([...parsed.pairs, invalid]).venues, [
      { venue: "orca", pairs: 2, liquidityUsd: 200_000, volume24hUsd: 300_000 },
    ]);
  }
});

test("a spread whose ratio or displayed percentage overflows is unavailable", () => {
  for (const priceUsd of ["1e-310", "1e-308"]) {
    const parsed = parseDexScreenerPairs([
      { ...identity, dexId: "orca", pairAddress: "p1", priceUsd },
      { ...identity, dexId: "raydium", pairAddress: "p2", priceUsd: "1" },
    ]);
    assert.equal(summariseDexVenues(parsed.pairs).spread, null);
  }
});

test("overflowing finite liquidity or volume values are refused rather than reported as totals", () => {
  for (const field of ["liquidityUsd", "volume24hUsd"] as const) {
    const row = { ...rowIdentity, venue: "orca", pairAddress: "p1", priceUsd: null, liquidityUsd: 0, volume24hUsd: 0, [field]: Number.MAX_VALUE };
    assert.throws(() => summariseDexVenues([row, { ...row, pairAddress: "p2" }]), /venue totals must be finite/);
  }
});

test("pairs: null is an empty list, not a bad payload", () => {
  assert.equal(parseDexScreenerPairs({ schemaVersion: "1.0.0", pairs: null }).pairs.length, 0);
});

test("a payload with neither shape is refused", () => {
  assert.throws(() => parseDexScreenerPairs({ nope: true }), /expected an array/);
});

test("reversed base and quote identities cannot produce a price spread", () => {
  const parsed = parseDexScreenerPairs([
    { chainId: "solana", dexId: "orca", pairAddress: "p1", baseToken: { address: "A" }, quoteToken: { address: "B" }, priceUsd: "0.1", liquidity: { usd: 100 } },
    { chainId: "solana", dexId: "raydium", pairAddress: "p2", baseToken: { address: "B" }, quoteToken: { address: "A" }, priceUsd: "5", liquidity: { usd: 200 } },
  ]);
  const { venues, spread } = summariseDexVenues(parsed.pairs);
  assert.equal(venues.length, 2);
  assert.equal(spread, null);
});

test("a mint-scoped report retains quote-side liquidity but only compares its base-side prices", () => {
  const parsed = parseDexScreenerPairs([
    { ...identity, dexId: "orca", pairAddress: "p1", priceUsd: "0.1", liquidity: { usd: 100 } },
    { ...identity, quoteToken: { address: "C" }, dexId: "meteora", pairAddress: "p2", priceUsd: "0.2" },
    { ...identity, baseToken: { address: "B" }, quoteToken: { address: "A" }, dexId: "raydium", pairAddress: "p3", priceUsd: "5", liquidity: { usd: 200 }, volume: { h24: 50 } },
    { ...identity, baseToken: { address: "D" }, dexId: "unrelated", pairAddress: "p4", priceUsd: "7" },
    { ...identity, chainId: "ethereum", dexId: "other-chain", pairAddress: "p5", priceUsd: "10" },
  ], "A");
  assert.equal(parsed.skipped, 2);
  assert.deepEqual(parsed.pairs.map(({ chainId, baseMint, quoteMint, priceUsd }) => ({ chainId, baseMint, quoteMint, priceUsd })), [
    { chainId: "solana", baseMint: "A", quoteMint: "B", priceUsd: 0.1 },
    { chainId: "solana", baseMint: "A", quoteMint: "C", priceUsd: 0.2 },
    { chainId: "solana", baseMint: "B", quoteMint: "A", priceUsd: null },
  ]);
  const { venues, spread } = summariseDexVenues(parsed.pairs);
  assert.deepEqual(venues.find(({ venue }) => venue === "raydium"), { venue: "raydium", pairs: 1, liquidityUsd: 200, volume24hUsd: 50 });
  assert.deepEqual(spread, { low: 0.1, high: 0.2, lowVenue: "orca", highVenue: "meteora", ratio: 2 });
  assert.equal(summariseDexVenues([parsed.pairs[0], parsed.pairs[2]]).spread, null);
});

test("a matching base address on another chain cannot produce a price spread", () => {
  const parsed = parseDexScreenerPairs([pairs[0], { ...pairs[1], chainId: "ethereum" }]);
  assert.equal(parsed.pairs.length, 2);
  assert.equal(summariseDexVenues(parsed.pairs).spread, null);
});

test("rows without complete pair identities are skipped rather than attributed to the mint", () => {
  const entries = [
    pairs[0],
    { ...pairs[1], chainId: undefined },
    { ...pairs[1], baseToken: null },
    { ...pairs[1], quoteToken: { address: "" } },
    { ...pairs[1], baseToken: { address: 1 } },
    { ...pairs[1], quoteToken: { address: " " } },
  ];
  for (const mint of [undefined, "A"]) {
    const parsed = parseDexScreenerPairs(entries, mint);
    assert.equal(parsed.skipped, 5);
    assert.equal(parsed.pairs.length, 1);
    assert.equal(summariseDexVenues(parsed.pairs).spread, null);
  }
  const direct = { ...parseDexScreenerPairs([pairs[1]]).pairs[0], baseMint: "" };
  assert.equal(summariseDexVenues([parseDexScreenerPairs([pairs[0]]).pairs[0], direct]).spread, null);
});
