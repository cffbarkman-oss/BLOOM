import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeHtml, renderPageHtml } from "../src/page-html.js";

const facts = {
  trades: 3, candles: 2, quoteMint: "synthetic-quote", quoteDecimals: 6, firstAt: 1, lastAt: 2, spanSeconds: 60, lastPrice: 0.0000381632,
  phase: "curve", risks: [{ id: "mint-authority", severity: "high" as const, sentence: "the mint authority can still print tokens" }],
  concentration: { top10Share: 0.66, hhi: 0.212 }, missing: ["identity", "authenticity"],
};
const candles = { candles: 2, quoteMint: "synthetic-quote", quoteDecimals: 6, firstClose: 1, lastClose: 2, high: 2, low: 1, change: 1 };
const base = { facts, candles, svg: "<svg></svg>", mint: "8KWea9MNs6rz", store: "events.jsonl", generatedAt: "2026-11-20T16:00:00Z" };

test("user-supplied text is escaped everywhere it appears", () => {
  assert.equal(escapeHtml('<script>"x"&</script>'), "&lt;script&gt;&quot;x&quot;&amp;&lt;/script&gt;");
  const html = renderPageHtml({ ...base, mint: 'A"><script>alert(1)</script>' });
  assert.equal(html.includes("<script>alert(1)</script>"), false);
  assert.match(html, /&lt;script&gt;alert\(1\)/);
});

test("the document carries the same three parts in the same order", () => {
  const html = renderPageHtml(base);
  const factsAt = html.indexOf("<h2>Facts</h2>");
  const missingAt = html.indexOf("<h2>Not shown</h2>");
  const chartAt = html.indexOf("<h2>Chart</h2>");
  assert.equal(factsAt > 0 && factsAt < missingAt && missingAt < chartAt, true);
});

test("risks are listed with their severity class and labelled as supplied", () => {
  const html = renderPageHtml(base);
  assert.match(html, /Risks \(supplied, not fetched\)/);
  assert.match(html, /class="risk high"/);
  assert.match(html, /mint-authority/);
});

test("no trades means no chart section content, not an empty drawing", () => {
  const html = renderPageHtml({ ...base, svg: null });
  assert.match(html, /No trades for this mint in this store/);
  assert.equal(html.includes("<svg>"), false);
});

test("the document contains no script tags at all", () => {
  assert.equal(/<script/i.test(renderPageHtml(base)), false);
});
