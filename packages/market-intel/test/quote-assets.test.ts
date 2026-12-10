import assert from "node:assert/strict";
import { test } from "node:test";
import { isStockTicker, parsePoolName } from "../src/quote-assets.js";

test("the observed stock-quoted names are recognised from the quote side", () => {
  assert.deepEqual(parsePoolName("SC / AAPLx"), { base: "SC", quote: "AAPLx", stockPaired: true });
  assert.equal(parsePoolName("sex / NVDAx")?.stockPaired, true);
  assert.equal(parsePoolName("CINO / NVDAx")?.stockPaired, true);
});

test("SOL and stable quotes are not stock-paired, and nothing is guessed from a malformed name", () => {
  assert.equal(parsePoolName("speedrun / SOL")?.stockPaired, false);
  assert.equal(parsePoolName("TOKEN / USDC")?.stockPaired, false);
  assert.equal(parsePoolName("TOKEN / SOL / EXTRA"), null);
  assert.equal(parsePoolName(" / SOL"), null);
});

test("the ticker rule needs capitals and a trailing x, not just any x", () => {
  assert.equal(isStockTicker("AAPLx"), true);
  assert.equal(isStockTicker("x"), false);
  assert.equal(isStockTicker("AAPLX"), false);
  assert.equal(isStockTicker("aaplx"), false);
});
