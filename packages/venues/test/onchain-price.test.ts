import assert from "node:assert/strict";
import { test } from "node:test";
import { priceFromReserves } from "../src/onchain-price.js";

test("a reserve ratio prices one base unit in quote units", () => {
  assert.equal(priceFromReserves(1_000_000_000n, 150_000_000n, 9, 6), 150);
  assert.equal(priceFromReserves(2_000_000_000n, 150_000_000n, 9, 6), 75);
});

test("a zero base reserve is refused rather than returning Infinity", () => {
  assert.throws(() => priceFromReserves(0n, 1n, 9, 6), /zero/);
});
