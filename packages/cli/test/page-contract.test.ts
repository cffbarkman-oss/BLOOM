import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { buildCandles } from "@bark/chart";
import { renderCandleSummary, renderPageFacts, summariseCandles, summarisePage } from "../src/chart-page.js";

/**
 * A golden file for the whole page surface.
 *
 * The parsers have unit tests; this pins what a full invocation prints, in order, so a reordering or
 * a dropped line fails the build. The store path is passed as a fixture URI rather than a real path,
 * because a golden that depends on where the repository lives is a golden nobody else can run.
 */

const MINT = "8KWea9MNs6rzsTa1DczecKfEYtTBDx5S12H3jEbXpump";
const trades = [
  { timestamp: 1_795_000_000, price: 0.000031, baseSize: 10n, quoteSize: 20n, quoteMint: "synthetic-quote", quoteDecimals: 6 },
  { timestamp: 1_795_000_060, price: 0.000038, baseSize: 10n, quoteSize: 20n, quoteMint: "synthetic-quote", quoteDecimals: 6 },
  { timestamp: 1_795_000_120, price: 0.000036, baseSize: 10n, quoteSize: 20n, quoteMint: "synthetic-quote", quoteDecimals: 6 },
];

const launch = { targetLamports: 85_000_000_000n, raisedLamports: 40_000_000_000n, reservedReleasedBps: 0 };
const risks = [
  { id: "mint-authority", severity: "high" as const, sentence: "the mint authority can still print tokens" },
  { id: "thin-liquidity", severity: "medium" as const, sentence: "liquidity is thin enough to move the price sharply" },
];
const holders = {
  supply: 1_000_000n,
  holders: [
    { owner: "A".repeat(32), amount: 420_000n },
    { owner: "B".repeat(32), amount: 180_000n },
    { owner: "C".repeat(32), amount: 60_000n },
  ],
};

test("a full page invocation prints exactly the golden output", () => {
  const candles = buildCandles(trades, "1m");
  const facts = summarisePage(trades, candles, launch, risks, holders);
  const text =
    renderPageFacts(facts, MINT, "fixture://store") +
    String.fromCharCode(10) +
    String.fromCharCode(10) +
    renderCandleSummary(summariseCandles(candles), MINT, "fixture://store") +
    String.fromCharCode(10);
  if (process.env["UPDATE_GOLDEN"] === "1") {
    writeFileSync("docs/page-golden.txt", text);
    return;
  }
  const golden = readFileSync("docs/page-golden.txt", "utf8");
  assert.equal(text, golden, "the page surface changed; regenerate with UPDATE_GOLDEN=1 npm test");
});
