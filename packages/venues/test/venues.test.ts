import assert from "node:assert/strict";
import { test } from "node:test";
import { DexScreenerVenue } from "../src/dexscreener.js";
import { JupiterVenue } from "../src/jupiter.js";
import { VenueAuthRequiredError, VenueUnavailableError } from "../src/types.js";
import { AxiomVenue } from "../src/axiom.js";
import { FomoVenue } from "../src/fomo.js";
import { PumpFunVenue } from "../src/pumpfun.js";

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const JUPITER_FIXTURE = [
  {
    id: BONK,
    name: "Bonk",
    symbol: "Bonk",
    decimals: 5,
    holderCount: 1_027_409,
    organicScore: 79.76,
    isVerified: true,
    usdPrice: 2.7689605277859273e-6,
    mcap: 243_652_745.93,
    liquidity: 5_896_757.83,
  },
];

const DEX_FIXTURE = {
  schemaVersion: "1.0.0",
  pairs: [
    {
      chainId: "solana",
      dexId: "orca",
      pairAddress: "pair-shallow",
      baseToken: { address: BONK, name: "Bonk", symbol: "Bonk" },
      quoteToken: { address: "So11111111111111111111111111111111111111112", name: "SOL", symbol: "SOL" },
      priceUsd: "0.000002770",
      marketCap: 243_757_412,
      fdv: 246_162_720,
      liquidity: { usd: 100 },
      volume: { h24: 71_494.16 },
      priceChange: { h24: -1.4 },
    },
    {
      chainId: "solana",
      dexId: "raydium",
      pairAddress: "pair-deep",
      baseToken: { address: BONK, name: "Bonk", symbol: "Bonk" },
      quoteToken: { address: "So11111111111111111111111111111111111111112", name: "SOL", symbol: "SOL" },
      priceUsd: "0.000002770",
      marketCap: 243_757_412,
      liquidity: { usd: 275_946.51 },
      volume: { h24: 71_494.16 },
      priceChange: { h24: -1.4 },
    },
  ],
};

test("jupiter maps its payload onto the shared identity", async () => {
  const venue = new JupiterVenue({
    fetch: async () => jsonResponse(JUPITER_FIXTURE),
  });
  const token = await venue.getToken(BONK);
  assert.equal(token?.symbol, "Bonk");
  assert.equal(token?.decimals, 5);
  assert.equal(token?.verified, true);

  const market = await venue.getMarket(BONK);
  assert.equal(market?.source, "jupiter");
  assert.equal(market?.marketCapUsd, 243_652_745.93);
});

test("jupiter returns null for unknown mints", async () => {
  const venue = new JupiterVenue({ fetch: async () => jsonResponse([]) });
  assert.equal(await venue.getToken("unknown"), null);
});

test("dexscreener picks the deepest solana pair", async () => {
  const urls: string[] = [];
  const venue = new DexScreenerVenue({ fetch: async (input) => {
    urls.push(String(input));
    return jsonResponse(DEX_FIXTURE);
  } });
  const market = await venue.getMarket(BONK);
  assert.equal(market?.liquidityUsd, 275_946.51);
  assert.equal(market?.volume24hUsd, 71_494.16);
  // decoders-020: a valid mint keeps its URL; a crafted id is refused before any request.
  assert.deepEqual(urls, ["https://api.dexscreener.com/latest/dex/tokens/" + BONK]);
  for (const id of ["", "x/../../orders", "mint?x=1", "..", "%2e%2e", BONK + "/", BONK + "1111"]) {
    await assert.rejects(venue.getPairs(id), VenueUnavailableError, JSON.stringify(id));
    await assert.rejects(venue.getToken(id), VenueUnavailableError, JSON.stringify(id));
    await assert.rejects(venue.getMarket(id), VenueUnavailableError, JSON.stringify(id));
  }
  assert.equal(urls.length, 1);
});

test("dexscreener prefers pairs priced in the requested base mint", async () => {
  const base = DEX_FIXTURE.pairs[0];
  const reversed = {
    ...base,
    baseToken: base.quoteToken,
    quoteToken: base.baseToken,
    liquidity: { usd: 200 },
    priceUsd: "5",
  };
  const venue = new DexScreenerVenue({ fetch: async () => jsonResponse({ pairs: [base, reversed] }) });
  assert.deepEqual(await venue.getToken(BONK), { mint: BONK, name: "Bonk", symbol: "Bonk", decimals: 0 });
  const market = await venue.getMarket(BONK);
  assert.equal(market?.mint, BONK);
  assert.equal(market?.priceUsd, Number(base.priceUsd));
  assert.equal(market?.liquidityUsd, base.liquidity.usd);
});

test("dexscreener quote-only pairs retain pair totals but not base-token metrics", async () => {
  const base = DEX_FIXTURE.pairs[0];
  const reversed = { ...base, baseToken: base.quoteToken, quoteToken: base.baseToken, priceUsd: "5" };
  const venue = new DexScreenerVenue({ fetch: async () => jsonResponse({ pairs: [reversed] }) });
  assert.deepEqual(await venue.getToken(BONK), { mint: BONK, name: "Bonk", symbol: "Bonk", decimals: 0 });
  const market = await venue.getMarket(BONK);
  assert.equal(market?.mint, BONK);
  assert.equal(market?.priceUsd, null);
  assert.equal(market?.marketCapUsd, null);
  assert.equal(market?.fdvUsd, null);
  assert.equal(market?.priceChange24h, null);
  assert.equal(market?.liquidityUsd, base.liquidity.usd);
  assert.equal(market?.volume24hUsd, base.volume.h24);
});

test("dexscreener ignores unrelated, non-Solana and unidentified pairs", async () => {
  const base = DEX_FIXTURE.pairs[0];
  const unrelated = { ...base, baseToken: { address: "other", name: "Other", symbol: "OTHER" } };
  const wrongChain = { ...base, chainId: "ethereum" };
  const missingQuote = { ...base, quoteToken: null };
  const missingBaseAddress = { ...base, baseToken: { ...base.baseToken, address: undefined } };
  const venue = new DexScreenerVenue({ fetch: async () => jsonResponse({ pairs: [unrelated, wrongChain, missingQuote, missingBaseAddress] }) });
  await assert.rejects(venue.getToken(BONK), /identity mismatch/);
  await assert.rejects(venue.getMarket(BONK), /identity mismatch/);
});

test("dexscreener search de-duplicates by mint", async () => {
  const venue = new DexScreenerVenue({ fetch: async () => jsonResponse(DEX_FIXTURE) });
  const results = await venue.search("bonk");
  assert.equal(results.length, 1);
  assert.equal(results[0]?.mint, BONK);
});

test("gated venues refuse to fabricate data without credentials", async () => {
  const pump = new PumpFunVenue();
  const fomo = new FomoVenue();
  await assert.rejects(() => pump.getToken(BONK), VenueAuthRequiredError);
  await assert.rejects(() => fomo.search("bonk"), VenueAuthRequiredError);
});

test("axiom reports itself unavailable rather than empty", async () => {
  const axiom = new AxiomVenue();
  await assert.rejects(() => axiom.getToken(BONK), VenueUnavailableError);
  assert.equal(axiom.capabilities.markets, false);
});

test("every venue declares its capability surface", () => {
  const venues = [new JupiterVenue({}), new DexScreenerVenue({}), new PumpFunVenue(), new FomoVenue(), new AxiomVenue()];
  const ids = venues.map((venue) => venue.id);
  assert.equal(new Set(ids).size, venues.length);
  for (const venue of venues) {
    assert.equal(typeof venue.capabilities.markets, "boolean");
  }
});

// Synthetic pairs shaped like DexScreener's read of one pump.fun coin on 17 Dec 2026
// (res-pump-provider-basis-sample P1): the curve pair has no liquidity key at all.
const CURVE_MINT = "SyntheticCurveMint";
const curveToken = { address: CURVE_MINT, name: "Synthetic Curve", symbol: "SCURVE" };
const wrappedSol = { address: "So11111111111111111111111111111111111111112", name: "SOL", symbol: "SOL" };
const curvePair = {
  synthetic: true, chainId: "solana", dexId: "pumpfun", pairAddress: "synthetic-curve",
  baseToken: curveToken, quoteToken: wrappedSol, priceUsd: "0.000006684", volume: { h24: 134_616 },
};
const dustPair = {
  synthetic: true, chainId: "solana", dexId: "meteora", pairAddress: "synthetic-dust",
  baseToken: curveToken, quoteToken: wrappedSol, priceUsd: "0.000007561", liquidity: { usd: 0.94 }, volume: { h24: 1.39 },
};
const deepPair = { ...dustPair, dexId: "raydium", pairAddress: "synthetic-deep", priceUsd: "0.0000067", liquidity: { usd: 25_000 } };

function curveMarket(pairs: unknown[]) {
  return new DexScreenerVenue({ fetch: async () => jsonResponse({ pairs }) }).getMarket(CURVE_MINT);
}

test("dexscreener lets the busy curve pair stand for its mint, not a dust pool", async () => {
  for (const pairs of [[dustPair, curvePair], [curvePair, dustPair]]) {
    const venue = new DexScreenerVenue({ fetch: async () => jsonResponse({ pairs }) });
    const market = await venue.getMarket(CURVE_MINT);
    assert.equal(market?.priceUsd, 0.000006684);
    assert.equal(market?.volume24hUsd, 134_616);
    assert.equal(market?.liquidityUsd, null);
    assert.deepEqual(await venue.getToken(CURVE_MINT), { mint: CURVE_MINT, name: "Synthetic Curve", symbol: "SCURVE", decimals: 0 });
  }
});

test("a dust pool beats the curve only by publishing more than its 24h volume", async () => {
  const cases: Array<[unknown[], number]> = [
    [[curvePair, { ...dustPair, volume: { h24: 200_000 } }], 0.000007561],
    // Equal volume is not affirmative evidence: the curve stands.
    [[curvePair, { ...dustPair, volume: { h24: 134_616 } }], 0.000006684],
    [[curvePair, { ...dustPair, volume: undefined }], 0.000006684],
    [[curvePair, dustPair, { ...deepPair, volume: { h24: 40_000 } }], 0.000006684],
    [[curvePair, dustPair, { ...deepPair, volume: { h24: 200_000 } }], 0.0000067],
    [[{ ...curvePair, pairAddress: "synthetic-quiet", priceUsd: "0.000005", volume: { h24: 5 } }, dustPair, curvePair], 0.000006684],
  ];
  for (const [pairs, priceUsd] of cases) {
    assert.equal((await curveMarket(pairs))?.priceUsd, priceUsd);
    assert.equal((await curveMarket([...pairs].reverse()))?.priceUsd, priceUsd);
  }
});

test("without published liquidity, the busiest pair stands, else the first listed", async () => {
  const quiet = { ...curvePair, pairAddress: "synthetic-quiet", priceUsd: "0.000005", volume: { h24: 5 } };
  const silent = { ...curvePair, pairAddress: "synthetic-silent", priceUsd: "0.000004", volume: undefined };
  const cases: Array<[unknown[], number]> = [
    [[quiet, curvePair], 0.000006684],
    [[curvePair, quiet], 0.000006684],
    [[silent, quiet], 0.000005],
    [[silent, { ...silent, pairAddress: "synthetic-silent-2", priceUsd: "0.000003" }], 0.000004],
    [[{ ...quiet, pairAddress: "synthetic-quiet-2", priceUsd: "0.000002" }, quiet], 0.000002],
    // A curve with no published number at all gives way to a pair that has some.
    [[{ ...curvePair, volume: undefined }, dustPair], 0.000007561],
  ];
  for (const [pairs, priceUsd] of cases) {
    assert.equal((await curveMarket(pairs))?.priceUsd, priceUsd);
  }
  const market = await curveMarket([quiet, curvePair]);
  assert.equal(market?.liquidityUsd, null);
  assert.equal(market?.volume24hUsd, 134_616);
});

test("quote-side pairs follow the same rule when none prices the mint", async () => {
  const flip = (pair: typeof dustPair | typeof curvePair) => ({ ...pair, baseToken: pair.quoteToken, quoteToken: pair.baseToken });
  for (const pairs of [[flip(dustPair), flip(curvePair)], [flip(curvePair), flip(dustPair)]]) {
    const market = await curveMarket(pairs);
    assert.equal(market?.priceUsd, null);
    assert.equal(market?.volume24hUsd, 134_616);
    assert.equal(market?.liquidityUsd, null);
  }
});

test("unpublished or tied volume never lets a dust pool beat the curve, and malformed liquidity never competes", async () => {
  const curvePrice = 0.000006684;
  const ties: Array<[unknown[], number]> = [
    [[{ ...curvePair, volume: { h24: 0 } }, { ...dustPair, volume: { h24: 0 } }], curvePrice],
    [[{ ...curvePair, volume: { h24: 500 } }, { ...dustPair, volume: { h24: 500 } }], curvePrice],
    [[{ ...curvePair, volume: undefined }, { ...dustPair, volume: undefined }], curvePrice],
  ];
  for (const [pairs, priceUsd] of ties) {
    assert.equal((await curveMarket(pairs))?.priceUsd, priceUsd);
    assert.equal((await curveMarket([...pairs].reverse()))?.priceUsd, priceUsd);
  }
  const malformed = { ...dustPair, pairAddress: "synthetic-malformed", priceUsd: "0.000009999", liquidity: { usd: -1 }, volume: { h24: 200_000 } };
  const valid = { ...deepPair, volume: { h24: 40_000 } };
  for (const pairs of [[malformed, valid], [valid, malformed], [malformed, { ...curvePair, volume: { h24: 5 } }, valid]]) {
    assert.equal((await curveMarket(pairs))?.priceUsd, 0.0000067, JSON.stringify(pairs.map((pair) => pair.pairAddress)));
  }
});
