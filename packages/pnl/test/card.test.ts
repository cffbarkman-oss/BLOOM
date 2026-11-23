import assert from "node:assert/strict";
import { test } from "node:test";
import { renderPnlCard } from "../src/card.js";
import type { Portfolio } from "../src/pnl.js";

const portfolio = (over: Partial<Portfolio> = {}): Portfolio => ({
  wallet: "Wallet111",
  positions: [],
  realizedPnl: 50n,
  unrealizedPnl: -10n,
  unvalued: [],
  ...over,
});

test("the card states realized, unrealized, positions and the unit, with signed values", () => {
  const svg = renderPnlCard(portfolio(), { unit: "USDC" });
  assert.equal(svg.includes("Realized: +50 USDC"), true);
  assert.equal(svg.includes("Unrealized: -10 USDC"), true);
  assert.equal(svg.includes("Positions: 0"), true);
  assert.equal(svg.includes("all held mints valued"), true);
});

test("unvalued mints are stated on the card instead of being priced at zero", () => {
  const svg = renderPnlCard(portfolio({ unvalued: ["MintA", "MintB"] }));
  assert.equal(svg.includes("2 unvalued mint(s) excluded from unrealized"), true);
});

test("the wallet is escaped and absurd dimensions are refused", () => {
  const svg = renderPnlCard(portfolio({ wallet: "<script>" }));
  assert.equal(svg.includes("<script>"), false);
  assert.equal(svg.includes("&lt;script&gt;"), true);
  assert.throws(() => renderPnlCard(portfolio(), { width: 10 }), /between 240 and 2000/);
  assert.throws(() => renderPnlCard(portfolio(), { height: 10 }), /between 140 and 2000/);
});
