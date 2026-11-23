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
