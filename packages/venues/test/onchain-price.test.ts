import assert from "node:assert/strict";
import { test } from "node:test";
import { clmmPriceFromSqrtPrice, priceFromReserves } from "../src/onchain-price.js";

test("a reserve ratio prices one base unit in quote units", () => {
  assert.equal(priceFromReserves(1_000_000_000n, 150_000_000n, 9, 6), 150);
  assert.equal(priceFromReserves(2_000_000_000n, 150_000_000n, 9, 6), 75);
});

test("a zero base reserve is refused rather than returning Infinity", () => {
  assert.throws(() => priceFromReserves(0n, 1n, 9, 6), /zero/);
});

test("a CLMM price comes from the sqrt price, not the reserves", () => {
  // sqrtPrice = 2^64 means raw price 1; with baseDecimals 9 and quoteDecimals 6 that is 1000 quote per base.
  assert.equal(clmmPriceFromSqrtPrice(2n ** 64n, 9, 6), 1000);
  assert.equal(clmmPriceFromSqrtPrice(2n ** 64n, 6, 6), 1);
});

test("a zero sqrt price is refused rather than returning zero", () => {
  assert.throws(() => clmmPriceFromSqrtPrice(0n, 9, 6), /sqrt price is zero/);
});
