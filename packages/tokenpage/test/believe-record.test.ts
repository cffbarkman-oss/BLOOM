import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBelieveCoinRecord } from "../src/believe-record.js";

const observed = {
  mintAddress: "12139vniRDuyTKnuWWVzj8huZbykgkWEiM2PHdfdhBLV",
  address: "12139vniRDuyTKnuWWVzj8huZbykgkWEiM2PHdfdhBLV",
  ticker: "THEDEV",
  name: "The Dev comeback",
  status: "IN_PRESALE",
  verificationStatus: "UNVERIFIED",
  tokenCategory: "BELIEF",
  vanityId: "VycY0cF4",
  blockCreatorFees: false,
  totalSupply: 1000000000,
  dateMinted: "2025-10-01T09:42:59.817Z",
  version: 4,
  flags: { coinHealth: "TBD", source: "IOS" },
  marketSummary: { marketCap: 705398.63, volume: 33592.17, holder: 4415, liquidity: 98157.56, price: 0.0007129, percentageChange24h: -6.2 },
};

test("the observed record parses into the reconstructed shape", () => {
  const record = parseBelieveCoinRecord(observed);
  assert.equal(record.mint, observed.mintAddress);
  assert.equal(record.tokenCategory, "BELIEF");
  assert.equal(record.vanityId, "VycY0cF4");
  assert.equal(record.coinHealth, "TBD");
  assert.equal(record.source, "IOS");
  assert.equal(record.totalSupply, 1000000000);
  assert.equal(record.version, 4);
});

test("a record without a mint is refused rather than defaulted", () => {
  assert.throws(() => parseBelieveCoinRecord({ ticker: "X" }), /no mint address/);
  assert.throws(() => parseBelieveCoinRecord(null), /not an object/);
});

test("missing optional fields become null or empty, never invented values", () => {
  const record = parseBelieveCoinRecord({ mintAddress: "MintA" });
  assert.equal(record.vanityId, null);
  assert.equal(record.coinHealth, null);
  assert.equal(record.totalSupply, null);
  assert.equal(record.blockCreatorFees, false);
  assert.equal(record.status, "UNKNOWN");
});
test("a schema v1 record parses, including fractional supply and a null flags field", () => {
  const record = parseBelieveCoinRecord({
    ticker: "YAPPER",
    name: "Yapper",
    status: "LAUNCHED",
    verificationStatus: "UNVERIFIED",
    tokenCategory: "PROJECT",
    mintAddress: "H1aoUqmp2vJu5o8w3o8LjrN6jKyWErS69PtYxGhfoXxf",
    dateMinted: "2025-05-14T22:18:32.570Z",
    marketSummary: { marketCap: 705398.63, volume: 33592.17, holder: 4415, liquidity: 98157.56, price: 0.0007129, percentageChange24h: -6.2 },
    tokenPrice: 0.0007117,
    flags: null,
    version: 1,
    vanityId: "yapper",
    totalSupply: 989458242.6092362,
  });
  assert.equal(record.status, "LAUNCHED");
  assert.equal(record.version, 1);
  assert.equal(record.tokenCategory, "PROJECT");
  assert.equal(record.coinHealth, null);
  assert.equal(record.source, null);
  assert.equal(record.totalSupply, 989458242.6092362);
  assert.equal(record.marketSummary?.holders, 4415);
  assert.equal(record.marketSummary?.change24hPct, -6.2);
});

test("AUD-098: out-of-domain Believe observations remain unknown", () => {
  const record = parseBelieveCoinRecord({
    synthetic: true,
    mintAddress: "MintA",
    totalSupply: -5,
    marketSummary: { marketCap: -10, volume: -3, holder: 2.5, liquidity: -1, price: -2, percentageChange24h: -7 },
  });
  assert.equal(record.totalSupply, null);
  assert.deepEqual(record.marketSummary, {
    marketCapUsd: null, volume24hUsd: null, holders: null, liquidityUsd: null, priceUsd: null, change24hPct: -7,
  });
  assert.equal(parseBelieveCoinRecord({ mintAddress: "MintA", marketSummary: { holder: Number.MAX_SAFE_INTEGER + 1 } }).marketSummary?.holders, null);
});

test("AUD-098: valid measured zero, positive fractional supply and signed changes are preserved", () => {
  const record = parseBelieveCoinRecord({
    synthetic: true,
    mintAddress: "MintA",
    totalSupply: "1.5",
    marketSummary: { marketCap: 0, volume: "0", holder: "0", liquidity: 0, price: 0, percentageChange24h: -7.5 },
  });
  assert.equal(record.totalSupply, 1.5);
  assert.deepEqual(record.marketSummary, {
    marketCapUsd: 0, volume24hUsd: 0, holders: 0, liquidityUsd: 0, priceUsd: 0, change24hPct: -7.5,
  });
  assert.equal(parseBelieveCoinRecord({ mintAddress: "MintA", totalSupply: 0 }).totalSupply, 0);
});
