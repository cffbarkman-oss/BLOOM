import assert from "node:assert/strict";
import { test } from "node:test";
import { chainBasis, renderChainBasis } from "../src/basis.js";

test("a venue richer than the route is a premium, and the sign follows", () => {
  const basis = chainBasis("SOL_USDC", 75.5, 75.147);
  assert.equal(basis.direction, "venue-premium");
  assert.equal(basis.bps, 47.0);
});

test("a venue cheaper than the route is a discount", () => {
  const basis = chainBasis("SOL_USDC", 75.09, 75.147);
  assert.equal(basis.direction, "venue-discount");
  assert.equal(basis.bps, -7.6);
});

test("an unusable leg says so instead of reporting a basis", () => {
  const basis = chainBasis("SOL_USDC", 0, 75.147);
  assert.equal(basis.reason, "one leg has no usable price");
  assert.equal(basis.bps, 0);
});

test("the render names the size, the route and the caveat", () => {
  const text = renderChainBasis(chainBasis("SOL_USDC", 75.09, 75.147), { solIn: 1, slippageBps: 50 }, "2026-11-19T14:00:00Z");
  assert.match(text, /venue\s+75\.09/);
  assert.match(text, /chain\s+75\.15.*1 SOL in, slippage 50 bps/);
  assert.match(text, /-7\.6 bps\s+\(venue-discount\)/);
  assert.match(text, /a quote is size and route dependent/);
});

