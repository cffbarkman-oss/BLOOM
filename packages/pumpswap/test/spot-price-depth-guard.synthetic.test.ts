import assert from "node:assert/strict";
import { test } from "node:test";
import { quoteSell, spotPrice, type PoolReserves } from "../src/math.js";

const U64_MAX = (1n << 64n) - 1n;

test("spotPrice refuses zero and negative depth even with empty base", () => {
  for (const base of [4n, 0n]) {
    for (const [quote, virtualQuote] of [[0n, 0n], [7n, -7n], [7n, -8n], [U64_MAX, -U64_MAX - 1n]]) {
      const pool = { base, quote, virtualQuote };
      const label = `base=${base}, quote=${quote}, virtualQuote=${virtualQuote}`;
      const error = { name: "RangeError", message: "Pool has no priceable depth" };
      assert.throws(() => spotPrice(pool), error, label);
      assert.throws(() => quoteSell(pool, 1n), error, label);
    }
  }
});

test("spotPrice validates every reserve before handling empty base", () => {
  for (const field of ["base", "quote", "virtualQuote"]) {
    for (const value of [0, "0", null, undefined]) {
      const pool = { base: 0n, quote: 7n, virtualQuote: 0n, [field]: value } as PoolReserves;
      const error = { name: "TypeError", message: `reserves.${field} must be a bigint` };
      assert.throws(() => spotPrice(pool), error, field);
      assert.throws(() => quoteSell(pool, 1n), error, field);
    }
  }
});

test("spotPrice preserves empty base and signed offsets at positive depth", () => {
  assert.equal(spotPrice({ base: 0n, quote: 7n, virtualQuote: -6n }), 0);
  assert.equal(spotPrice({ base: 4n, quote: 7n, virtualQuote: 0n }), 1.75);
  assert.equal(spotPrice({ base: 4n, quote: 7n, virtualQuote: 3n }), 2.5);
  assert.equal(spotPrice({ base: 4n, quote: 7n, virtualQuote: -2n }), 1.25);
  assert.equal(spotPrice({ base: 4n, quote: 0n, virtualQuote: 3n }), 0.75);
  // Converting each reserve to Number before addition loses this last unit.
  assert.equal(spotPrice({ base: 3n, quote: U64_MAX, virtualQuote: 1n - U64_MAX }), 1 / 3);
});

test("spotPrice divides by the base it validated", () => {
  let reads = 0;
  const pool = {
    get base() { return ++reads === 1 ? 4n : -4n; },
    quote: 7n,
    virtualQuote: -2n,
  };
  assert.equal(spotPrice(pool), 1.25);
  assert.equal(reads, 1);
});
