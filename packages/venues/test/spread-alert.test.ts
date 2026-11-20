import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChainQuote } from "../src/chain-prices.js";
import { spreadAlert } from "../src/spread-alert.js";

function quotes(a: number, b: number): ChainQuote[] {
  return [
    { venue: "raydium-amm-v4", pool: "p1", price: a },
    { venue: "orca-whirlpool", pool: "p2", price: b },
  ];
}

test("a spread below the threshold alerts nothing", () => {
  const alert = spreadAlert(quotes(100, 100.1), 25, false);
  assert.equal(alert.fire, false);
  assert.equal(alert.reason, "below threshold");
});

test("crossing the threshold fires once, with both venues named", () => {
  const alert = spreadAlert(quotes(100, 101), 50, false);
  assert.equal(alert.fire, true);
  assert.equal(Math.round(alert.spreadBps), 100);
  assert.equal(alert.text?.includes("raydium-amm-v4"), true);
  assert.equal(alert.text?.includes("orca-whirlpool"), true);
  assert.equal(spreadAlert(quotes(100, 101), 50, true).fire, false);
});

test("a narrow or invalid input is refused or silent", () => {
  assert.equal(spreadAlert(quotes(100, 99.9), 50, true).text, null);
  assert.throws(() => spreadAlert(quotes(100, 100).slice(0, 1), 50, false), /two venues/);
  assert.throws(() => spreadAlert(quotes(100, 100), 0, false), /positive/);
});
