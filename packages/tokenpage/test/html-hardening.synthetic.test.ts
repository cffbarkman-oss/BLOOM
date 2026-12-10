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

test("runtime venue counts and spread endpoints are rendered as text, not markup", () => {
  // Captured JSON is not a TypeScript guarantee. Exercise the renderer's final
  // text-escaping boundary with harmless fixture text in numeric slots.
  const capturedText = "count <unknown> & pending";
  const value = capturedText as unknown as number;
  const html = renderHtmlPage({
    ...view,
    venues: [{ venue: "synthetic venue", pairs: value, liquidityUsd: 0, volume24hUsd: 0 }],
    spread: { low: value, high: value, lowVenue: "venue a", highVenue: "venue b", ratio: 1 },
  });
  assert.equal(html.includes(capturedText), false);
  assert.equal(html.match(/count &lt;unknown&gt; &amp; pending/g)?.length, 3);
});
