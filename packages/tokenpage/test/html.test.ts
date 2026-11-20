import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeHtml, renderHtmlPage, type PageHtmlView } from "../src/html.js";

const view: PageHtmlView = {
  mint: "8KWea9MNs6rz",
  facts: [{ label: "trades", value: "3" }, { label: "phase", value: "curve" }],
  risks: [{ id: "mint-authority", severity: "high", sentence: "the mint authority can still print tokens" }],
  missing: ["identity", "authenticity"],
  svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  store: "fixture://store",
  generatedAt: "2026-11-20T16:00:00.000Z",
};

test("the renderer escapes user text in the title, header and footer too", () => {
  const html = renderHtmlPage({ ...view, mint: '<b>"x"</b>', store: "<i>s</i>" });
  assert.equal(html.includes("<b>"), false);
  assert.equal(html.includes("&lt;b&gt;&quot;x&quot;&lt;/b&gt;"), true);
  assert.equal(html.includes("store &lt;i&gt;s&lt;/i&gt;"), true);
});

test("the document has no script tags, whatever the inputs", () => {
  const html = renderHtmlPage({ ...view, risks: [{ id: "x", severity: "low", sentence: "<script>alert(1)</script>" }] });
  assert.equal(/<script/i.test(html), false);
});

test("a view with no svg says so instead of drawing nothing", () => {
  const html = renderHtmlPage({ ...view, svg: null });
  assert.match(html, /No trades for this mint in this store/);
  assert.equal(html.includes("<svg"), false);
});

test("facts, risks, missing and chart appear in that order", () => {
  const html = renderHtmlPage(view);
  const order = ["Facts", "Risks", "Not shown", "Chart"].map((heading) => html.indexOf("<h2>" + heading));
  assert.equal(order.every((at) => at > 0), true);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test("venues are printed with the spread, or the absence of one", () => {
  const withVenues = renderHtmlPage({ ...view, venues: [{ venue: "orca", pairs: 10, liquidityUsd: 392847, volume24hUsd: 311355 }], spread: { low: 0.000002056, high: 0.000002719, lowVenue: "orca", highVenue: "raydium", ratio: 1.3225 } });
  assert.match(withVenues, /<h2>Venues<\/h2>/);
  assert.match(withVenues, /Spread 32\.25% between orca/);
  const withoutSpread = renderHtmlPage({ ...view, venues: [{ venue: "orca", pairs: 1, liquidityUsd: 1, volume24hUsd: 1 }], spread: null });
  assert.match(withoutSpread, /No spread measured/);
  assert.equal(renderHtmlPage(view).includes("<h2>Venues</h2>"), false);
});
