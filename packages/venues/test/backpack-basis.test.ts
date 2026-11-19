import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBackpackTicker, perpBasis } from "../src/backpack.js";
import { VenueUnavailableError } from "../src/types.js";

const spot = { symbol: "SOL_USDC", lastPrice: "75.17", firstPrice: null, high: null, low: null, quoteVolume: null, trades: null };
const perp = { ...spot, symbol: "SOL_USDC_PERP", lastPrice: "75.13" };

test("a ticker keeps the price as a string, not a float that already lost precision", () => {
  const ticker = parseBackpackTicker({ symbol: "SOL_USDC", lastPrice: "75.17", trades: 3508, quoteVolume: "993372.6649" });
  assert.equal(ticker.lastPrice, "75.17");
  assert.equal(ticker.trades, 3508);
});

test("a ticker without a usable price is refused", () => {
  assert.throws(() => parseBackpackTicker({ symbol: "SOL_USDC", lastPrice: "0" }), VenueUnavailableError);
  assert.throws(() => parseBackpackTicker({ symbol: "SOL_USDC" }), VenueUnavailableError);
  assert.throws(() => parseBackpackTicker(null), VenueUnavailableError);
});

test("a perpetual below spot is a discount, in basis points", () => {
  const basis = perpBasis("SOL_USDC", spot, "SOL_USDC_PERP", perp);
  assert.equal(basis.direction, "discount");
  assert.equal(basis.basisBps, -5.3, "(75.13-75.17)/75.17 = -5.3 bps");
  assert.equal(basis.reason, null);
});

test("a perpetual above spot is a premium and the sign follows", () => {
  const basis = perpBasis("SOL_USDC", spot, "SOL_USDC_PERP", { ...perp, lastPrice: "75.50" });
  assert.equal(basis.direction, "premium");
  assert.equal(basis.basisBps, 43.9);
});

test("an unusable leg yields a stated reason, not a fabricated zero basis", () => {
  const basis = perpBasis("SOL_USDC", spot, "SOL_USDC_PERP", { ...perp, lastPrice: "0" });
  assert.equal(basis.reason, "one leg has no usable price");
  assert.equal(basis.basisBps, 0);
});
