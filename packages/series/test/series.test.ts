import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSeries, summarize, detectGaps } from "../src/index.js";

const line = (at: string, value: number, extra = "") =>
  JSON.stringify({ at, spread: value }) + extra;

test("valid lines parse, malformed lines are counted", () => {
  const text = [line("2026-11-19T14:00:00Z", 1), "not json", '{"at":"bad"}', JSON.stringify({ at: "2026-11-19T14:00:05Z" }), line("2026-11-19T14:00:10Z", 2)].join(String.fromCharCode(10));
  const parsed = parseSeries(text, ["spread"]);
  assert.equal(parsed.samples.length, 2);
  assert.equal(parsed.malformed, 3);
});

test("samples are ordered by time, not by file order", () => {
  const parsed = parseSeries([line("2026-11-19T14:00:10Z", 3), line("2026-11-19T14:00:00Z", 1)].join(String.fromCharCode(10)), ["spread"]);
  assert.deepEqual(parsed.samples.map((sample) => sample.values.spread), [1, 3]);
});

test("summary reports median and range", () => {
  const parsed = parseSeries([line("2026-11-19T14:00:00Z", -7.6), line("2026-11-19T14:00:05Z", 15), line("2026-11-19T14:00:10Z", 5)].join(String.fromCharCode(10)), ["spread"]);
  const summary = summarize(parsed.samples, "spread");
  assert.equal(summary?.median, 5);
  assert.equal(summary?.min, -7.6);
  assert.equal(summary?.max, 15);
  assert.equal(summary?.spanSeconds, 10);
});

test("an empty series summarises to null, not zeros", () => {
  assert.equal(summarize([], "spread"), null);
});

test("a gap is only past twice the expected interval", () => {
  const parsed = parseSeries([
    line("2026-11-19T14:00:00Z", 1),
    line("2026-11-19T14:00:11Z", 2),
    line("2026-11-19T14:00:16Z", 3),
  ].join(String.fromCharCode(10)), ["spread"]);
  const gaps = detectGaps(parsed.samples, 5_000);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0]?.gapSeconds, 11);
});

test("a different metric is the same code", () => {
  const text = [JSON.stringify({ at: "2026-11-19T14:00:00Z", lagSeconds: 2 }), JSON.stringify({ at: "2026-11-19T14:00:05Z", lagSeconds: 4 })].join(String.fromCharCode(10));
  const parsed = parseSeries(text, ["lagSeconds"]);
  assert.equal(summarize(parsed.samples, "lagSeconds")?.median, 3);
});
