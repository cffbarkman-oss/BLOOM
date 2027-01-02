import assert from "node:assert/strict";
import { test } from "node:test";
import { measureDexScreenerPairs, parseDexScreenerPairs, summariseDexVenues } from "../src/dexscreener-pairs.js";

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
      { venue: "orca", pairs: 3, liquidityUsd: 100, volume24hUsd: 200, liquidityUnknownPairs: 1, volume24hUnknownPairs: 1 },
    ]);
  }
  const parsed = parseDexScreenerPairs([pairs[0]]);
  for (const value of [-1, NaN, Infinity, -Infinity]) {
    const invalid = { ...parsed.pairs[0], liquidityUsd: value, volume24hUsd: value };
    assert.deepEqual(summariseDexVenues([...parsed.pairs, invalid]).venues, [
      { venue: "orca", pairs: 2, liquidityUsd: 200_000, volume24hUsd: 300_000, liquidityUnknownPairs: 1, volume24hUnknownPairs: 1 },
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

// Synthetic pairs shaped like DexScreener's read of one pump.fun coin on 17 Dec 2026
// (res-pump-provider-basis-sample P1): the curve pair has no liquidity key at all.
const curveIdentity = { synthetic: true, ...identity, dexId: "pumpfun", pairAddress: "curve", priceUsd: "0.000006684" };
const curvePair = { ...curveIdentity, volume: { h24: 134_616 } };
const dustPair = {
  synthetic: true, ...identity, dexId: "meteora", pairAddress: "dust", priceUsd: "0.000007561",
  liquidity: { usd: 0.94 }, volume: { h24: 1.39 },
};
const unpublished = { status: "unavailable", reason: "liquidity-not-published" };
const malformed = { status: "unavailable", reason: "malformed-response" };

test("a pair without published liquidity is unavailable as liquidity-not-published, never malformed", () => {
  assert.deepEqual(measureDexScreenerPairs({ pairs: [curvePair] }, "A"), unpublished);
  for (const liquidity of [undefined, null, {}, { usd: null }, { usd: undefined }, { base: 1_000, quote: 2 }]) {
    const payload = { pairs: [{ ...curvePair, liquidity }] };
    for (const includeVolume of [true, false]) {
      assert.deepEqual(measureDexScreenerPairs(payload, "A", includeVolume), unpublished);
      assert.deepEqual(measureDexScreenerPairs(JSON.parse(JSON.stringify(payload)), "A", includeVolume), unpublished);
    }
  }
});

test("a present liquidity that is not a USD number stays malformed-response", () => {
  const values = [{ usd: -1 }, { usd: "100" }, { usd: NaN }, { usd: Infinity }, { usd: true }, { usd: {} }, 100, "100", [], [{ usd: 1 }], true];
  for (const liquidity of values) {
    for (const includeVolume of [true, false]) {
      assert.deepEqual(measureDexScreenerPairs({ pairs: [{ ...curvePair, liquidity }] }, "A", includeVolume), malformed);
    }
  }
});

test("mixed pairs: one unpublished liquidity leaves the measured maximum unknown", () => {
  const deepPair = { ...dustPair, dexId: "raydium", pairAddress: "deep", liquidity: { usd: 25_000 }, volume: { h24: 40_000 } };
  for (const pairs of [[dustPair, curvePair], [curvePair, dustPair], [deepPair, curvePair, dustPair]]) {
    for (const includeVolume of [true, false]) {
      assert.deepEqual(measureDexScreenerPairs({ pairs }, "A", includeVolume), unpublished);
    }
  }
  assert.deepEqual(measureDexScreenerPairs({ pairs: [dustPair, deepPair] }, "A"), {
    status: "observed", value: { hasPair: true, liquidityUsd: 25_000, volume24hUsd: 40_000 },
  });
});

test("a malformed or mismatched pair still decides the reason over an unpublished liquidity", () => {
  const others = [
    [{ ...dustPair, liquidity: { usd: -1 } }, "malformed-response"],
    [{ ...dustPair, volume: { h24: -1 } }, "malformed-response"],
    [{ ...dustPair, chainId: "ethereum" }, "mismatch"],
    [{ ...dustPair, pairAddress: "" }, "malformed-response"],
  ] as const;
  for (const [other, reason] of others) {
    for (const pairs of [[curvePair, other], [other, curvePair]]) {
      assert.deepEqual(measureDexScreenerPairs({ pairs }, "A"), { status: "unavailable", reason });
    }
  }
  // Volume keeps today's rule: a missing one is malformed when measured.
  assert.deepEqual(measureDexScreenerPairs({ pairs: [curveIdentity] }, "A"), malformed);
  assert.deepEqual(measureDexScreenerPairs({ pairs: [curveIdentity] }, "A", false), unpublished);
});

test("an unvalued venue sorts after valued ones and is marked unknown", () => {
  const deadPool = {
    synthetic: true, ...identity, dexId: "orca", pairAddress: "dead", priceUsd: "0.0000066",
    liquidity: { usd: 0 }, volume: { h24: 0 },
  };
  const expected = [
    { venue: "meteora", pairs: 1, liquidityUsd: 0.94, volume24hUsd: 1.39 },
    { venue: "orca", pairs: 1, liquidityUsd: 0, volume24hUsd: 0 },
    { venue: "pumpfun", pairs: 1, liquidityUsd: 0, volume24hUsd: 134_616, liquidityUnknownPairs: 1 },
  ];
  for (const order of [[curvePair, dustPair, deadPool], [deadPool, curvePair, dustPair], [dustPair, deadPool, curvePair]]) {
    assert.deepEqual(summariseDexVenues(parseDexScreenerPairs(order, "A").pairs).venues, expected);
  }
});

test("a partly valued venue keeps its floor, and unvalued venues rank by volume", () => {
  const parsed = parseDexScreenerPairs([
    { ...curveIdentity, dexId: "moonshot", pairAddress: "m1", volume: { h24: 10 } },
    curvePair,
    { ...dustPair, dexId: "raydium", pairAddress: "r1", liquidity: { usd: 10 }, volume: { h24: 20 } },
    { ...curveIdentity, dexId: "raydium", pairAddress: "r2", volume: { h24: 30 } },
    { ...dustPair, dexId: "orca", pairAddress: "o1", liquidity: { usd: 5 }, volume: { h24: 1 } },
  ], "A");
  assert.deepEqual(summariseDexVenues(parsed.pairs).venues, [
    { venue: "raydium", pairs: 2, liquidityUsd: 10, volume24hUsd: 50, liquidityUnknownPairs: 1 },
    { venue: "orca", pairs: 1, liquidityUsd: 5, volume24hUsd: 1 },
    { venue: "pumpfun", pairs: 1, liquidityUsd: 0, volume24hUsd: 134_616, liquidityUnknownPairs: 1 },
    { venue: "moonshot", pairs: 1, liquidityUsd: 0, volume24hUsd: 10, liquidityUnknownPairs: 1 },
  ]);
});

test("a venue counts its pairs without a 24h volume, and a published zero is not one of them", () => {
  const unpublishedVolumes = [undefined, null, {}, { h24: null }, { h24: "" }, { h24: -1 }, { h24: "n/a" }, { h6: 5 }];
  for (const volume of unpublishedVolumes) {
    const silent = { ...dustPair, pairAddress: "silent", volume };
    assert.deepEqual(summariseDexVenues(parseDexScreenerPairs([silent], "A").pairs).venues, [
      { venue: "meteora", pairs: 1, liquidityUsd: 0.94, volume24hUsd: 0, volume24hUnknownPairs: 1 },
    ]);
    assert.deepEqual(summariseDexVenues(parseDexScreenerPairs([silent, dustPair], "A").pairs).venues, [
      { venue: "meteora", pairs: 2, liquidityUsd: 1.88, volume24hUsd: 1.39, volume24hUnknownPairs: 1 },
    ]);
  }
  for (const h24 of [0, "0"]) {
    const [venue] = summariseDexVenues(parseDexScreenerPairs([{ ...dustPair, volume: { h24 } }], "A").pairs).venues;
    assert.equal(venue?.volume24hUsd, 0);
    assert.equal(Object.hasOwn(venue ?? {}, "volume24hUnknownPairs"), false);
  }
});

test("counting unknown volumes changes no sum, order or spread", () => {
  // An unknown volume adds nothing to the sum, so the same rows with a real 0 must agree on all but the count.
  const volumes = [null, 0, 20, 30];
  const row = (venue: string, pairAddress: string, priceUsd: number, liquidityUsd: number | null, volume24hUsd: number | null) =>
    ({ ...rowIdentity, venue, pairAddress, priceUsd, liquidityUsd, volume24hUsd });
  let marked = 0;
  for (const liquidityUsd of [null, 10]) {
    for (const a of volumes) for (const b of volumes) for (const c of volumes) {
      const rows = [row("orca", "p1", 1, liquidityUsd, a), row("raydium", "p2", 2, 10, b), row("orca", "p3", 4, null, c)];
      const actual = summariseDexVenues(rows);
      const zeroed = summariseDexVenues(rows.map((entry) => ({ ...entry, volume24hUsd: entry.volume24hUsd ?? 0 })));
      assert.deepEqual(actual.spread, zeroed.spread);
      assert.deepEqual(actual.venues.map(({ volume24hUnknownPairs: _count, ...rest }) => rest), zeroed.venues);
      for (const venue of actual.venues) {
        const unknown = rows.filter((entry) => entry.venue === venue.venue && entry.volume24hUsd === null).length;
        assert.equal(venue.volume24hUnknownPairs, unknown === 0 ? undefined : unknown);
        assert.equal(Object.hasOwn(venue, "volume24hUnknownPairs"), unknown > 0);
        if (unknown > 0) marked += 1;
      }
    }
  }
  assert.ok(marked > 0);
});
