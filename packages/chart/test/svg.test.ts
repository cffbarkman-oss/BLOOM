import assert from "node:assert/strict";
import { test } from "node:test";
import { renderCandlesSvg, formatPrice, formatTime } from "../src/svg.js";
import type { Candle } from "../src/candles.js";

function candle(overrides: Partial<Candle> = {}): Candle {
  return {
    time: 1_700_000_000,
    open: 10,
    high: 12,
    low: 9,
    close: 11,
    volumeBase: 100n,
    volumeQuote: 1_000n,
    trades: 3,
    ...overrides,
  };
}

function series(count: number): Candle[] {
  return Array.from({ length: count }, (_, index) =>
    candle({ time: 1_700_000_000 + index * 60, open: 10 + index, high: 12 + index, low: 9 + index, close: 11 + index }),
  );
}

test("an empty series renders a labelled placeholder, not a blank box", () => {
  const svg = renderCandlesSvg([]);
  assert.match(svg, /^<svg /);
  assert.match(svg, /no trades yet/);
  assert.equal(svg.endsWith("</svg>"), true);
});

test("a series renders one body and one wick per candle", () => {
  const svg = renderCandlesSvg(series(5));
  const bodies = svg.match(/<rect /g) ?? [];
  const wicks = svg.match(/<line /g) ?? [];
  // one background rect + five bodies + five volume bars
  assert.equal(bodies.length, 11);
  // three grid lines + five wicks
  assert.equal(wicks.length, 8);
});

test("volume bars are omitted when there is no volume", () => {
  const svg = renderCandlesSvg([candle({ volumeQuote: 0n })]);
  const bodies = svg.match(/<rect /g) ?? [];
  assert.equal(bodies.length, 2, "background plus one body, no volume bar");
});

test("rendering is deterministic", () => {
  assert.equal(renderCandlesSvg(series(7)), renderCandlesSvg(series(7)));
});

test("a flat series still produces a visible body", () => {
  const svg = renderCandlesSvg([candle({ open: 5, high: 5, low: 5, close: 5 })]);
  assert.match(svg, /<rect x=/);
  assert.doesNotMatch(svg, /NaN|Infinity/);
});

test("prices are formatted by magnitude", () => {
  assert.equal(formatPrice(1234.5), "1235");
  assert.equal(formatPrice(1.234), "1.23");
  assert.equal(formatPrice(0.0123), "0.0123");
  assert.match(formatPrice(0.0000123), /e-5/);
  assert.equal(formatPrice(Number.NaN), "-");
});

test("timestamps render as UTC hours, not raw seconds", () => {
  assert.equal(formatTime(1_700_000_000), "11-14 22:13 UTC");
  assert.equal(formatTime(Number.NaN), "-");
});

test("labels are escaped", () => {
  const svg = renderCandlesSvg([candle({ time: 1 })]);
  assert.doesNotMatch(svg, /<script/);
});

test("AUD-093: chart styling accepts only supported paint values", () => {
  const svg = renderCandlesSvg(series(2), {
    background: "#fff",
    gridColor: "#123456",
    upColor: "red",
    downColor: "blue",
  });
  assert.match(svg, /fill="#fff"/);
  assert.match(svg, /stroke="#123456"/);
  assert.match(svg, /fill="red"/);
  assert.throws(() => renderCandlesSvg([], { background: "not a color" }), /unsupported chart color/);
});

test("AUD-093: chart dimensions and plot spacing are finite and bounded", () => {
  const svg = renderCandlesSvg(series(2), {
    width: 100_000,
    height: -1,
    padding: 1_000,
    volumeHeight: Number.NaN,
  });
  assert.match(svg, /width="4096" height="64" viewBox="0 0 4096 64"/);
  assert.doesNotMatch(svg, /NaN|Infinity|(?:width|height)="-/);
  assert.match(renderCandlesSvg([], { width: Number.NaN, height: Number.POSITIVE_INFINITY }), /width="960" height="360"/);
});
