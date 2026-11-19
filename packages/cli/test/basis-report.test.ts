import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSeries, detectGaps, renderSeriesReport, summarizeBasis } from "../src/basis.js";

const line = (at: string, bps: number) => JSON.stringify({ at, venuePrice: 75, chainPrice: 75.1, bps });

test("a series parses valid lines and counts the rest instead of skipping them", () => {
  const parsed = parseSeries([line("2026-11-19T14:00:00Z", 1), "not json", '{"at":"bad"}', line("2026-11-19T14:00:05Z", 2)].join(String.fromCharCode(10)));
  assert.equal(parsed.samples.length, 2);
  assert.equal(parsed.malformed, 2);
});

test("samples are sorted by time, not trusted in file order", () => {
  const parsed = parseSeries([line("2026-11-19T14:00:10Z", 3), line("2026-11-19T14:00:00Z", 1)].join(String.fromCharCode(10)));
  assert.equal(parsed.samples[0]?.bps, 1);
});

test("a gap is detected only past twice the expected interval", () => {
  const samples = parseSeries([line("2026-11-19T14:00:00Z", 1), line("2026-11-19T14:00:11Z", 2), line("2026-11-19T14:00:16Z", 3)].join(String.fromCharCode(10))).samples;
  const gaps = detectGaps(samples, 5000);
  assert.equal(gaps.length, 1, "11s > 10s is a gap; the 5s step is not");
  assert.equal(gaps[0]?.gapSeconds, 11);
});

test("the report states its gaps and its malformed count", () => {
  const samples = parseSeries([line("2026-11-19T14:00:00Z", 1), line("2026-11-19T14:00:30Z", 3)].join(String.fromCharCode(10))).samples;
  const text = renderSeriesReport({
    summary: summarizeBasis(samples), gaps: detectGaps(samples, 5000), malformed: 1,
    path: "/tmp/basis.jsonl", expectedIntervalMs: 5000,
  });
  assert.match(text, /samples   2 over 30s/);
  assert.match(text, /malformed 1 line\(s\)/);
  assert.match(text, /gaps      1 \(nobody was watching\)/);
  assert.match(text, /30s/);
});

test("an empty file reports that, rather than a zero summary", () => {
  const text = renderSeriesReport({ summary: null, gaps: [], malformed: 2, path: "x.jsonl", expectedIntervalMs: 5000 });
  assert.match(text, /no usable samples \(2 malformed line\(s\)\)/);
});

