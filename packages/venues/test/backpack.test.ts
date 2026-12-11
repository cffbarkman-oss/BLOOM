import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBackpackMarkets, BackpackVenue } from "../src/backpack.js";
import { VenueUnavailableError } from "../src/types.js";

// a trimmed copy of the live payload shape observed on 2026-11-19
const SAMPLE = [
  {
    symbol: "SOL_USDC",
    baseSymbol: "SOL",
    quoteSymbol: "USDC",
    marketType: "SPOT",
    createdAt: "2025-01-21T06:34:54.691858",
    filters: { price: { tickSize: "0.01", minPrice: "0.01", maxPrice: "1000000" } },
  },
  {
    symbol: "SOL_USDC_PERP",
    baseSymbol: "SOL",
    quoteSymbol: "USDC",
    marketType: "PERP",
    fundingInterval: 3600,
    fundingRateLowerBound: "-0.01",
    fundingRateUpperBound: "0.01",
    imfFunction: { type: "sqrt", base: 0.02 },
    filters: { price: { tickSize: "0.01" } },
  },
];

test("a spot market keeps its filter and reports no funding", () => {
  const { markets, skipped } = parseBackpackMarkets(SAMPLE);
  assert.equal(skipped, 0);
  assert.equal(markets[0]?.symbol, "SOL_USDC");
  assert.equal(markets[0]?.marketType, "SPOT");
  assert.equal(markets[0]?.fundingInterval, null, "spot has no funding, and null says so");
  assert.deepEqual(markets[0]?.priceFilter, { tickSize: "0.01", minPrice: "0.01", maxPrice: "1000000" });
});

test("a perpetual keeps its funding bounds and interval", () => {
  const { markets } = parseBackpackMarkets(SAMPLE);
  const perp = markets[1];
  assert.equal(perp?.marketType, "PERP");
  assert.equal(perp?.fundingInterval, 3600);
  assert.equal(perp?.fundingRateLowerBound, "-0.01");
  assert.deepEqual(perp?.imfFunction, { type: "sqrt", base: 0.02 });
});

test("an entry without a symbol is counted, not guessed at", () => {
  const { markets, skipped } = parseBackpackMarkets([...SAMPLE, { baseSymbol: "BONK" }, null, "junk"]);
  assert.equal(markets.length, 2);
  assert.equal(skipped, 3);
});

test("a payload that is not an array is refused rather than iterated", () => {
  assert.throws(() => parseBackpackMarkets({ error: "rate limited" }), VenueUnavailableError);
});

test("the venue calls the documented path and needs no credential", async () => {
  let called: string | null = null;
  const venue = new BackpackVenue({
    fetch: async (url: string, init?: { method?: string }) => {
      called = url + " " + (init?.method ?? "GET");
      return { ok: true, status: 200, text: async () => JSON.stringify(SAMPLE) } as never;
    },
  });
  assert.equal(venue.capabilities.requiresCredentials, false);
  const { markets } = await venue.markets();
  assert.equal(markets.length, 2);
  assert.equal(called, "https://api.backpack.exchange/api/v1/markets GET");
});
