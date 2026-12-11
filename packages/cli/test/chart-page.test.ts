import assert from "node:assert/strict";
import { test } from "node:test";
import { summariseCandles, renderCandleSummary, summarisePage } from "../src/chart-page.js";

const candle = (open: number, close: number, high = Math.max(open, close), low = Math.min(open, close)) => ({ timestamp: 1, open, close, high, low, volume: 0, quoteMint: "synthetic-quote", quoteDecimals: 6 });
type Candle = ReturnType<typeof candle>;

test("an empty store says so instead of drawing an empty chart", () => {
  const text = renderCandleSummary(summariseCandles([]), "MINT", "events.jsonl");
  assert.match(text, /no trades\s+nothing to draw/);
});

test("one candle has no change, and says why rather than showing 0%", () => {
  const summary = summariseCandles([candle(1, 2)] as never);
  assert.equal(summary.change, null);
  const text = renderCandleSummary(summary, "MINT", "s");
  assert.match(text, /change needs two candles/);
});

test("the summary describes the window it was given", () => {
  const summary = summariseCandles([candle(1, 2, 2, 1), candle(2, 4, 5, 2)] as never);
  assert.equal(summary.firstClose, 2);
  assert.equal(summary.lastClose, 4);
  assert.equal(summary.high, 5);
  assert.equal(summary.low, 1);
  assert.equal(summary.change, 1);
  assert.match(renderCandleSummary(summary, "MINT", "s"), /not the token's life/);
});

test("AUD-123: data summaries compute extrema over a long stored history", () => {
  const count = 160_000;
  const candles = Array.from({ length: count }, (_, i) => candle(i + 1, i + 2));
  const summary = summariseCandles(candles as never);
  assert.equal(summary.candles, count);
  assert.equal(summary.low, 1);
  assert.equal(summary.high, count + 1);
  const trades = Array.from({ length: count }, (_, i) => ({ timestamp: count - i, price: i + 1, quoteMint: "synthetic-quote", quoteDecimals: 6 }));
  const facts = summarisePage(trades, []);
  assert.equal(facts.firstAt, 1);
  assert.equal(facts.lastAt, count);
  assert.equal(facts.spanSeconds, count - 1);
});

test("AUD-021/AUD-064: CLI summaries require one known quote unit and preserve its metadata", () => {
  const first = candle(1, 2);
  const summary = summariseCandles([first] as never);
  assert.equal(summary.quoteMint, first.quoteMint);
  assert.equal(summary.quoteDecimals, first.quoteDecimals);
  assert.match(renderCandleSummary(summary, "MINT", "s"), /synthetic-quote/);
  for (const second of [
    { ...first, quoteMint: undefined },
    { ...first, quoteMint: "unknown" },
    { ...first, quoteMint: "other-quote" },
    { ...first, quoteDecimals: undefined },
  ]) {
    assert.throws(() => summariseCandles([first, second] as never), /quote denomination/);
  }
  const unresolved = summariseCandles([{ ...first, quoteDecimals: undefined }] as never);
  assert.equal(unresolved.quoteDecimals, null);
});
