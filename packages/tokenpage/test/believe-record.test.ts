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
};

test("the observed record parses into the reconstructed shape", () => {
  const record = parseBelieveCoinRecord(observed);
  assert.equal(record.mint, observed.mintAddress);
  assert.equal(record.tokenCategory, "BELIEF");
  assert.equal(record.vanityId, "VycY0cF4");
  assert.equal(record.coinHealth, "TBD");
  assert.equal(record.source, "IOS");
  assert.equal(record.totalSupply, 1000000000n);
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
