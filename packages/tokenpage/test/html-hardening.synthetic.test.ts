import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeHtml, renderHtmlPage, type PageHtmlView } from "../src/html.js";

const view: PageHtmlView & { readonly synthetic: true } = {
  synthetic: true,
  mint: "synthetic-mint",
  facts: [],
  risks: [],
  missing: [],
  svg: null,
  store: "synthetic store",
  generatedAt: "2026-12-06T00:00:00.000Z",
};

test("HTML escaping covers both quote characters and text delimiters", () => {
  assert.equal(escapeHtml("O'Reilly & <co> \"text\""), "O&#39;Reilly &amp; &lt;co&gt; &quot;text&quot;");
});

test("runtime text in venue count or spread endpoint slots is refused and never printed as markup", () => {
  // Captured JSON is not a TypeScript guarantee. Text in a numeric slot used to be escaped and
  // printed as if it were a count or a price; it is now refused before anything renders
  // (tokenpage-html-numeric-and-escape-hardening), which keeps it out of the markup entirely.
  const capturedText = "count <unknown> & pending";
  const value = capturedText as unknown as number;
  const venue = { venue: "synthetic venue", pairs: 1, liquidityUsd: 0, volume24hUsd: 0 };
  const spread = { low: 1, high: 1, lowVenue: "venue a", highVenue: "venue b", ratio: 1 };
  const refused: Array<[string, PageHtmlView]> = [
    ["venues[0].pairs", { ...view, venues: [{ ...venue, pairs: value }] }],
    ["spread.low", { ...view, venues: [venue], spread: { ...spread, low: value } }],
    ["spread.high", { ...view, venues: [venue], spread: { ...spread, high: value } }],
  ];
  for (const [field, candidate] of refused) {
    assert.throws(() => renderHtmlPage(candidate), (error: unknown) =>
      error instanceof TypeError && error.message.startsWith(field + " must be a number") && !error.message.includes(capturedText));
  }
});
