import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchHealth, parseHealth, lagLine, parseLagSeries, renderLagReport } from "../src/lag.js";
import { summarize, detectGaps } from "@bark/series";

test("a server without an indexer keeps null, not zero", () => {
  const reading = parseHealth({ status: "ok", events: 0, indexer: null });
  assert.equal(reading.indexerRunning, null);
  assert.equal(reading.lagSeconds, null);
});

test("zero lag and no indexer are different states", () => {
  const reading = parseHealth({ status: "ok", events: 7, indexer: { running: true, lagSeconds: 0, runs: 3 } });
  assert.equal(reading.lagSeconds, 0);
  assert.equal(reading.indexerRunning, true);
  assert.equal(reading.batches, 3);
});

test("a health payload without a status is refused", () => {
  assert.throws(() => parseHealth({ events: 1 }), /no status field/);
  assert.throws(() => parseHealth(null), /expected an object/);
});

test("a null-lag sample is written as -1 and filtered on read, not averaged in", () => {
  const line = lagLine({ status: "ok", events: 0, indexerRunning: null, lagSeconds: null, batches: null }, "2026-11-19T15:00:00Z");
  assert.match(line, /"lagSeconds":-1/);
  const parsed = parseLagSeries([line, '{"at":"2026-11-19T15:00:05Z","lagSeconds":2,"events":7}'].join(String.fromCharCode(10)));
  assert.equal(parsed.samples.length, 1);
  assert.equal(parsed.samples[0]?.lagSeconds, 2);
});

test("the report uses the shared summary and gap detector", () => {
  const parsed = parseLagSeries([
    '{"at":"2026-11-19T15:00:00Z","lagSeconds":1,"events":5}',
    '{"at":"2026-11-19T15:00:30Z","lagSeconds":3,"events":6}',
  ].join(String.fromCharCode(10)));
  const text = renderLagReport({
    summary: summarize(parsed.samples.map((s) => ({ at: s.at, values: { lagSeconds: s.lagSeconds } })), "lagSeconds"),
    gaps: detectGaps(parsed.samples.map((s) => ({ at: s.at, values: { lagSeconds: s.lagSeconds } })), 5000),
    malformed: 0,
    path: "/tmp/lag.jsonl",
    expectedIntervalMs: 5000,
  });
  assert.match(text, /samples\s+2 over 30s/);
  assert.match(text, /median\s+2\.00s/);
  assert.match(text, /gaps      1 \(nobody was watching\)/);
});

test("a health read uses the injected fetch and keeps null lag", async () => {
  const reading = await fetchHealth({
    server: "http://127.0.0.1:9",
    fetchImpl: async (url) => ({ ok: true, status: 200, json: async () => ({ status: "ok", events: 0, indexer: null }) }),
  });
  assert.equal(reading.lagSeconds, null);
  assert.equal(reading.indexerRunning, null);
});

test("a non-200 health response throws rather than being parsed", async () => {
  await assert.rejects(
    fetchHealth({ server: "http://x", fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }) }),
    /HTTP 503/,
  );
});

test("AUD-077: event counts round trip with the lag sample and legacy absence remains unknown", () => {
  const at = "2026-11-19T15:00:00Z";
  const line = lagLine({ status: "ok", events: 42, indexerRunning: true, lagSeconds: 7, batches: 3 }, at);
  const parsed = parseLagSeries([
    '{"at":"2026-11-19T15:00:05Z","lagSeconds":2}',
    '{"at":"2026-11-19T15:00:10Z","lagSeconds":3,"events":0}',
    '{"at":"2026-11-19T15:00:15Z","lagSeconds":4,"events":2.5}',
    line,
  ].join("\n"));
  assert.equal(parsed.malformed, 0);
  assert.deepEqual(parsed.samples, [
    { at, lagSeconds: 7, events: 42 },
    { at: "2026-11-19T15:00:05Z", lagSeconds: 2, events: -1 },
    { at: "2026-11-19T15:00:10Z", lagSeconds: 3, events: 0 },
    { at: "2026-11-19T15:00:15Z", lagSeconds: 4, events: -1 },
  ]);
  for (const events of [null, -2, 2.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN, "42"]) {
    const reading = parseHealth({ status: "ok", events, indexer: { lagSeconds: 7 } });
    assert.equal(reading.events, null);
    assert.equal(parseLagSeries(lagLine(reading, at)).samples[0]?.events, -1);
  }
});

test("AUD-090: invalid health measurements remain unavailable, not observed lag or batches", () => {
  const at = "2026-11-19T15:00:00Z";
  for (const invalid of [-0.5, -1, NaN, Infinity, "2", null]) {
    const reading = parseHealth({ status: "ok", events: invalid, indexer: { lagSeconds: invalid, runs: invalid } });
    assert.deepEqual([reading.events, reading.lagSeconds, reading.batches], [null, null, null]);
    assert.equal(parseLagSeries(lagLine(reading, at)).samples.length, 0);
  }
  const measured = parseHealth({ status: "ok", events: 0, indexer: { lagSeconds: 0.5, runs: 0 } });
  assert.deepEqual([measured.events, measured.lagSeconds, measured.batches], [0, 0.5, 0]);
  for (const runs of [0.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(parseHealth({ status: "ok", indexer: { runs } }).batches, null);
  }
});

test.todo("TODO(frontier: F16) AUD-165: CLI lag watch pairs current event count and lag; an unavailable count never inherits a previous count");
