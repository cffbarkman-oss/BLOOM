import assert from "node:assert/strict";
import { test } from "node:test";
import { ThroughputMeter, summarizeStream } from "../src/benchmark.js";

test("throughput and lag are computed from arrival samples", () => {
  const samples = [
    { eventTimeMs: 1_000, receivedAtMs: 1_010 },
    { eventTimeMs: 1_100, receivedAtMs: 1_120 },
    { eventTimeMs: 1_200, receivedAtMs: 1_230 },
    { eventTimeMs: 1_300, receivedAtMs: 1_340 },
  ];
  const summary = summarizeStream(samples);
  assert.equal(summary.count, 4);
  assert.equal(summary.durationMs, 330);
  assert.equal(Math.round(summary.eventsPerSecond ?? 0), 9);
  assert.equal(summary.lagP50Ms, 20);
  assert.equal(summary.lagMaxMs, 40);
  assert.equal(summary.maxGapMs, 110);
  assert.equal(summary.clockSkewCount, 0);
});

test("negative lag is counted as clock skew, not folded into a percentile", () => {
  const summary = summarizeStream([
    { eventTimeMs: 2_000, receivedAtMs: 1_990 },
    { eventTimeMs: 2_000, receivedAtMs: 2_050 },
  ]);
  assert.equal(summary.clockSkewCount, 1);
  assert.equal(summary.lagP50Ms, 50);
  assert.equal(summary.lagMaxMs, 50);
});

test("an empty benchmark is refused and the meter refuses non-finite timestamps", () => {
  assert.throws(() => summarizeStream([]), /at least one sample/);
  const meter = new ThroughputMeter();
  meter.record(1, 2);
  assert.equal(meter.size, 1);
  assert.throws(() => meter.record(Number.NaN, 2), /finite/);
});
