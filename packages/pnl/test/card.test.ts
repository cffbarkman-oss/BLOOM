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
  // An exact, fully valued result carries no provisional marker.
  assert.equal(svg.includes(">PnL</text>"), true);
  assert.equal(/provisional|unknown|exceed/i.test(svg), false);

  // CLAUDE-web-embed-cli-005: sells beyond the recorded buys make the card provisional, with the reason on it.
  const position = { mint: "MintA", wallet: "Wallet111", baseHeld: 0n, costBasis: 0n, realizedPnl: 0n, averageCost: 0n,
    oversold: false, orderUnknown: false };
  assert.equal(renderPnlCard(portfolio({ positions: [position] })).includes(">PnL</text>"), true);
  const oversold = renderPnlCard(portfolio({ positions: [{ ...position, oversold: true }] }));
  assert.equal(oversold.includes(">Provisional PnL</text>"), true, "was titled PnL with no marker");
  assert.equal(oversold.includes(">Sells exceed recorded buys</text>"), true);
  assert.equal(oversold.includes("Unknown fill order"), false);
  const unordered = renderPnlCard(portfolio({ positions: [{ ...position, orderUnknown: true }] }));
  assert.equal(unordered.includes(">Provisional PnL</text>"), true);
  assert.equal(unordered.includes(">Unknown fill order</text>"), true);
  assert.equal(unordered.includes("exceed"), false);
  const both = renderPnlCard(portfolio({ positions: [{ ...position, orderUnknown: true }, { ...position, mint: "MintB", oversold: true }] }));
  assert.equal(both.includes(">Unknown fill order; Sells exceed recorded buys</text>"), true);
});

test("unvalued mints are stated on the card instead of being priced at zero", () => {
  const svg = renderPnlCard(portfolio({ unvalued: ["MintA", "MintB"] }));
  assert.equal(svg.includes("2 unvalued mint(s) excluded from unrealized"), true);
  // The partial figure (-10 here) and a zero are both numbers nobody computed for the whole wallet.
  assert.equal(svg.includes("Unrealized: unknown</text>"), true, "was Unrealized: -10 quote units");
  assert.equal(svg.includes("Unrealized: -10"), false);
  assert.equal(renderPnlCard(portfolio({ unvalued: ["MintA"], unrealizedPnl: 0n })).includes("Unrealized: 0"), false);
  assert.equal(svg.includes("Realized: +50 quote units"), true, "the realized row is unaffected");
});

test("the wallet is escaped and absurd dimensions are refused", () => {
  const svg = renderPnlCard(portfolio({ wallet: "<script>" }));
  assert.equal(svg.includes("<script>"), false);
  assert.equal(svg.includes("&lt;script&gt;"), true);
  assert.throws(() => renderPnlCard(portfolio(), { width: 10 }), /between 240 and 2000/);
  assert.throws(() => renderPnlCard(portfolio(), { height: 10 }), /between 140 and 2000/);
});
