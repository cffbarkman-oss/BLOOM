import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePair, renderBasis } from "../src/basis.js";

test("pairs are accepted in the three ways people write them", () => {
  for (const input of ["SOL/USDC", "sol-usdc", " SOL_USDC "]) {
    assert.deepEqual(parsePair(input), { base: "SOL", quote: "USDC" });
  }
});

test("a malformed pair is refused instead of defaulting", () => {
  assert.throws(() => parsePair("SOLUSDC"), /a pair looks like/);
  assert.throws(() => parsePair("SOL/USDC/PERP"), /a pair looks like/);
  assert.throws(() => parsePair("SOL/SOL"), /not a pair/);
  assert.throws(() => parsePair("S/USDC"), /not a pair/);
});

test("the basis is rendered with its source and its caveat", () => {
  const text = renderBasis(
    { spotSymbol: "SOL_USDC", perpSymbol: "SOL_USDC_PERP", spotPrice: 75.12, perpPrice: 75.13, basisBps: 1.3, direction: "premium", reason: null },
    "2026-11-19T13:54:20Z",
  );
  assert.match(text, /spot\s+75\.12/);
  assert.match(text, /perpetual\s+75\.13/);
  assert.match(text, /\+1\.3 bps\s+\(premium\)/);
  assert.match(text, /Backpack Exchange public ticker, 2026-11-19T13:54:20Z/);
  assert.match(text, /funding signal, not an arbitrage/);
});

test("an unusable leg shows its reason instead of a confident number", () => {
  const text = renderBasis(
    { spotSymbol: "SOL_USDC", perpSymbol: "SOL_USDC_PERP", spotPrice: 0, perpPrice: 0, basisBps: 0, direction: "flat", reason: "one leg has no usable price" },
    "2026-11-19T13:54:20Z",
  );
  assert.match(text, /note\s+one leg has no usable price/);
});
