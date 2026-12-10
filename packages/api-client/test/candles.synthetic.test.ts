import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiClientError, BarkApiClient, schemaProblems, type MarketCandlePage } from "../src/index.js";
import { schemas } from "../src/generated.js";

const fixture = {
  synthetic: true,
  disclosure: "display-only: not an executable price",
  asset: { chain: "solana-localnet", address: "synthetic-client-candle-asset" },
  interval: "1s", commitment: "finalized", from: 1, to: 3,
  candles: [
    { time: 1, open: "0.333333333333333333333333333333", high: "0.333333333333333333333333333333",
      low: "0.333333333333333333333333333333", close: "0.333333333333333333333333333333",
      priceRatios: { open: { numerator: "1", denominator: "3" }, high: { numerator: "1", denominator: "3" },
        low: { numerator: "1", denominator: "3" }, close: { numerator: "1", denominator: "3" } },
      priceRounding: "rounded", volumeBase: "3", volumeQuote: "1", quoteMint: "synthetic-client-quote",
      trades: 1, status: "observed", coverage: "partial", finality: "finalized",
      orderingUncertain: false, priceStatus: "observed" },
    { time: 2, open: null, high: null, low: null, close: null,
      priceRatios: { open: null, high: null, low: null, close: null }, priceRounding: "unavailable",
      volumeBase: null, volumeQuote: null, quoteMint: null, trades: 0,
      status: "no-observations", coverage: "unknown", finality: "unknown", orderingUncertain: false,
      priceStatus: "no-observations" },
  ],
  stats: { disclosure: "display-only: not an executable price", asset: { chain: "solana-localnet",
    address: "synthetic-client-candle-asset" }, from: 0, to: 3, volumeBase: "3", trades: 1,
    finality: "finalized", coverage: "partial", usd: "unavailable" },
  nextCursor: null,
} as const satisfies MarketCandlePage;
const args = {
  params: { asset: fixture.asset.address },
  query: { chain: fixture.asset.chain, interval: fixture.interval, commitment: fixture.commitment, from: fixture.from, to: fixture.to },
};

test("standalone candle response schema rejects false finality, fabricated gaps, lossy prices and unlabeled data", async () => {
  const observed = fixture.candles[0];
  const gap = fixture.candles[1];
  const candidate = (overrides: Record<string, unknown>) => ({ ...fixture, ...overrides });
  const invalid = [
    candidate({ disclosure: "synthetic-non-disclosed" }),
    candidate({ synthetic: false }),
    candidate({ commitment: "confirmed" }),
    candidate({ stats: { ...fixture.stats, finality: "provisional" } }),
    candidate({ stats: { ...fixture.stats, usd: "123" } }),
    candidate({ candles: [{ ...observed, finality: "provisional" }, gap] }),
    candidate({ candles: [{ ...observed, high: 1 }, gap] }),
    candidate({ candles: [{ ...observed, high: "1e0" }, gap] }),
    candidate({ candles: [{ ...observed, high: "0" }, gap] }),
    candidate({ candles: [{ ...observed, high: "1\n" }, gap] }),
    candidate({ candles: [{ ...observed, open: null }, gap] }),
    candidate({ candles: [{ ...observed, volumeBase: 3 }, gap] }),
    candidate({ candles: [{ ...observed, priceRatios: { ...observed.priceRatios, high: { numerator: "1", denominator: "0" } } }, gap] }),
    candidate({ candles: [observed, { ...gap, open: "1" }] }),
    candidate({ candles: [observed, { ...gap, volumeBase: "0" }] }),
    candidate({ candles: [{ ...observed, unreportedField: true }, gap] }),
  ];
  const client = (body: unknown) => new BarkApiClient("http://synthetic.invalid", async () =>
    new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } }));
  assert.deepEqual(schemaProblems(schemas.MarketCandlePage!, fixture, schemas), []);
  assert.deepEqual(await client(fixture).request("GET /v1/market/:asset/candles", args), fixture);
  for (const body of invalid) {
    assert.ok(schemaProblems(schemas.MarketCandlePage!, body, schemas).length > 0);
    await assert.rejects(client(body).request("GET /v1/market/:asset/candles", args), (error: unknown) =>
      error instanceof ApiClientError && error.code === "invalid-response" && error.status === 200);
  }
});
