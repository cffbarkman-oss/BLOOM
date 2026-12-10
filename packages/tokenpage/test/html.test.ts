import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeHtml, renderHtmlPage, type PageHtmlView } from "../src/html.js";
import { renderCandlesSvg } from "@bark/chart";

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

test("AUD-093: the HTML chart slot accepts the static candle renderer's output", () => {
  const chart = renderCandlesSvg([]);
  assert.ok(renderHtmlPage({ ...view, svg: chart }).includes(chart));
  const candles = renderCandlesSvg([
    { time: 1_700_000_000, open: 1, high: 2, low: 1, close: 2, volumeBase: 1n, volumeQuote: 2n, trades: 1 },
  ]);
  assert.ok(renderHtmlPage({ ...view, svg: candles }).includes(candles));
  // The chart slot isn't a general SVG document renderer.
  assert.throws(() => renderHtmlPage({ ...view, svg: '<svg><circle r="2"/></svg>' }), /invalid chart SVG/);
  assert.throws(() => renderHtmlPage({ ...view, svg: '<svg><rect class="bar" width="2" height="2"/></svg>' }), /invalid chart SVG/);
});

test("AUD-179: every supplied authenticity caution is shown as escaped text", () => {
  const candidate = {
    ...view, authenticity: { verified: false, warnings: ["synthetic <unverified>", "creator & publisher pending"] },
  };
  const html = renderHtmlPage(candidate);
  assert.match(html, /synthetic &lt;unverified&gt;/);
  assert.match(html, /creator &amp; publisher pending/);
  assert.match(html, /not verified/i);
});

test("AUD-179: empty or absent authenticity evidence is explicit, not an all-clear", () => {
  const unknown = { ...view, authenticity: { verified: false, warnings: [] } };
  const verified = { ...view, authenticity: { verified: true, warnings: [] } };
  assert.match(renderHtmlPage(view), /cautions unavailable/i);
  assert.match(renderHtmlPage(unknown), /cautions unavailable/i);
  assert.match(renderHtmlPage(verified), /verified \(supplied\)/i);
});
