import assert from "node:assert/strict";
import { test } from "node:test";
import { DexScreenerVenue } from "../src/dexscreener.js";
import { parseDexScreenerPairs, summariseDexVenues } from "../src/dexscreener-pairs.js";

const pair = {
  synthetic: true, chainId: "solana", dexId: "synthetic-dex", pairAddress: "synthetic-pair",
  baseToken: { address: "A", name: "Synthetic", symbol: "SYN" },
  quoteToken: { address: "B", name: "Quote", symbol: "Q" },
  priceUsd: "2", liquidity: { usd: 100 }, volume: { h24: 200 },
};

test("AUD-130: missing pair or venue identity cannot produce a market snapshot or report", async () => {
  for (const invalid of [{ ...pair, pairAddress: "" }, { ...pair, pairAddress: " " }, { ...pair, dexId: "" }]) {
    const venue = new DexScreenerVenue({ fetch: async () => Response.json({ pairs: [invalid] }) });
    const parsed = parseDexScreenerPairs([invalid], "A");
    assert.equal(parsed.skipped, 1);
    assert.equal(parsed.pairs.length, 0);
    await assert.rejects(venue.getMarket("A"), /identity|mismatch/);
  }
});

test("AUD-130: a blank or invalid price is unknown in both market and spread reports", async () => {
  for (const priceUsd of ["", " ", "0", "-1", "Infinity", "NaN"]) {
    const invalid = { ...pair, priceUsd };
    const venue = new DexScreenerVenue({ fetch: async () => Response.json({ pairs: [invalid] }) });
    assert.equal((await venue.getMarket("A"))?.priceUsd, null);
    assert.equal(parseDexScreenerPairs([invalid], "A").pairs[0]?.priceUsd, null);
  }
});

test("AUD-130: direct summarisation excludes malformed identities before totals", () => {
  const valid = parseDexScreenerPairs([pair], "A").pairs[0];
  const malformed = { ...valid, venue: "other", pairAddress: "" };
  assert.deepEqual(summariseDexVenues([valid, malformed]).venues, [
    { venue: "synthetic-dex", pairs: 1, liquidityUsd: 100, volume24hUsd: 200 },
  ]);
});
