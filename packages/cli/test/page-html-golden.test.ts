import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { renderPageHtml } from "../src/page-html.js";

/**
 * A golden file for the HTML page.
 *
 * The escaping and section tests pin behaviour; this pins the whole document, so a reordered section
 * or a dropped footer fails the build. The timestamp is fixed because a golden that changes every
 * run is not a golden.
 */
test("the html page matches the golden document", () => {
  const html = renderPageHtml({
    facts: {
      trades: 3,
      candles: 2,
      quoteMint: "synthetic-quote",
      quoteDecimals: 6,
      firstAt: 1_795_000_000,
      lastAt: 1_795_000_120,
      spanSeconds: 120,
      lastPrice: 0.0000381632,
      phase: "curve",
      risks: [
        { id: "mint-authority", severity: "high", sentence: "the mint authority can still print tokens" },
        { id: "thin-liquidity", severity: "medium", sentence: "liquidity is thin enough to move the price sharply" },
      ],
      concentration: { top10Share: 0.66, hhi: 0.212 },
      missing: ["identity", "authenticity"],
    },
    candles: { candles: 2, quoteMint: "synthetic-quote", quoteDecimals: 6, firstClose: 0.000031, lastClose: 0.0000381632, high: 0.00004, low: 0.00003, change: 0.23 },
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>',
    mint: "8KWea9MNs6rzsTa1DczecKfEYtTBDx5S12H3jEbXpump",
    store: "fixture://store",
    generatedAt: "2026-11-20T16:00:00.000Z",
  });
  if (process.env["UPDATE_GOLDEN"] === "1") {
    writeFileSync("docs/page-golden.html", html);
    return;
  }
  assert.equal(html, readFileSync("docs/page-golden.html", "utf8"), "the page layout changed; regenerate with UPDATE_GOLDEN=1");
});
