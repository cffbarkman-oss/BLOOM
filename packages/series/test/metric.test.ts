import assert from "node:assert/strict";
import { test } from "node:test";
import { detectMetric } from "../src/index.js";

const line = (metric: string | null, at = "2026-11-19T15:00:00Z") =>
  JSON.stringify(metric === null ? { at, spread: 1 } : { at, metric, spread: 1 });

test("a consistent file reports its metric", () => {
  const scan = detectMetric([line("basis"), line("basis")].join(String.fromCharCode(10)));
  assert.equal(scan.metric, "basis");
  assert.deepEqual(scan.seen, ["basis"]);
  assert.equal(scan.unlabelled, 0);
});

test("a mixed file reports no single metric and lists both", () => {
  const scan = detectMetric([line("basis"), line("lag")].join(String.fromCharCode(10)));
  assert.equal(scan.metric, null);
  assert.deepEqual(scan.seen, ["basis", "lag"]);
});

test("unlabelled lines are counted, not treated as agreement", () => {
  const scan = detectMetric([line(null), line("lag")].join(String.fromCharCode(10)));
  assert.equal(scan.metric, "lag");
  assert.equal(scan.unlabelled, 1);
});

test("an empty file reports nothing rather than a default", () => {
  const scan = detectMetric("");
  assert.equal(scan.metric, null);
  assert.deepEqual(scan.seen, []);
});

