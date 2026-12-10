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

test("AUD-079: accept only valid ISO timestamps with an explicit zone", () => {
  const invalid = ["2026-03-08T01:59:00", "2026-03-08", "2026-02-30T01:00:00Z", "March 8, 2026"];
  const zoned = ["2026-03-08T06:59:00Z", "2026-03-08T03:01:00-04:00"];
  const parsed = parseSeries([...invalid, ...zoned].map((at, i) => line(at, i)).join("\n"), ["spread"]);
  assert.equal(parsed.malformed, invalid.length);
  assert.deepEqual(parsed.samples.map((sample) => sample.at), zoned);
  assert.equal(summarize(parsed.samples, "spread")?.spanSeconds, 120);
  assert.deepEqual(detectGaps(parsed.samples, 50_000).map((gap) => gap.gapSeconds), [120]);
});

test("AUD-145: summary retains finite extreme and exact integer measurements", () => {
  const at = "2026-12-01T10:00:00Z";
  for (const value of [Number.MAX_VALUE, -Number.MAX_VALUE, Number.MAX_SAFE_INTEGER]) {
    const parsed = parseSeries(line(at, value), ["spread"]);
    assert.equal(parsed.malformed, 0);
    assert.deepEqual(summarize(parsed.samples, "spread"), {
      samples: 1, mean: value, min: value, max: value, median: value, spanSeconds: 0,
    });
  }
  for (const value of [Number.MAX_VALUE, -Number.MAX_VALUE]) {
    const samples = parseSeries([line(at, value), line(at, value)].join("\n"), ["spread"]).samples;
    assert.equal(summarize(samples, "spread")?.mean, value);
    assert.equal(summarize(samples, "spread")?.median, value);
  }
  const samples = parseSeries([line(at, 1.24), line(at, 1.28)].join("\n"), ["spread"]).samples;
  assert.deepEqual(summarize(samples, "spread"), {
    samples: 2, mean: 1.3, min: 1.2, max: 1.3, median: 1.3, spanSeconds: 0,
  });
});
