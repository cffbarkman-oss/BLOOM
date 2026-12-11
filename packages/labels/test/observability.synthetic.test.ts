import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createLogger, createObservabilityMetrics, newRequestId, withRequestId } from "@bark/telemetry";
import { FileLabelStore } from "../src/store.js";
import type { LabelRecord } from "../src/labels.js";

const ADDRESS = "A".repeat(32);
const LABEL = "synthetic-private-label-marker";
const EVIDENCE = "https://synthetic.invalid/private-evidence";
const BODY = "synthetic-only-opaque-error";
const fixture = (observedAt: number): LabelRecord & { synthetic: true } => ({
  synthetic: true, address: ADDRESS, label: LABEL, kind: "exchange",
  source: "synthetic-manual-review", observedAt, confidence: 0.8, evidence: EVIDENCE,
});
const path = (t: TestContext): string => {
  const dir = mkdtempSync(join(tmpdir(), "bark-observe-labels-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "labels.synthetic.jsonl");
};
function observations() {
  const lines: string[] = [];
  const metrics = createObservabilityMetrics();
  const logger = createLogger("label-store", { sink: line => lines.push(line) });
  const records = () => lines.map(line => JSON.parse(line) as {
    event: string; requestId: string | null; fields: Record<string, unknown>;
  });
  return { lines, metrics, logger, records };
}
function noPrivateText(output: string, file: string): void {
  for (const value of [file, ADDRESS, LABEL, EVIDENCE, BODY]) assert.equal(output.includes(value), false);
}

test("label-store logs partial write poisoning and recovery while preserving acknowledged records", t => {
  const file = path(t);
  const o = observations();
  const store = new FileLabelStore(file, o);
  assert.equal(store.add([fixture(1)]).added, 1);
  const append = fs.appendFileSync;
  const failure = new Error(BODY);
  const id = newRequestId();
  const mocked = t.mock.method(fs, "appendFileSync", ((target, data, options) => {
    assert.equal(target, file);
    assert.equal(typeof data, "string");
    const content = String(data);
    append(target, content.slice(0, content.indexOf("\n") + 5), options);
    throw failure;
  }) as typeof fs.appendFileSync);
  syncBuiltinESMExports();
  try {
    assert.throws(() => withRequestId(id, () => store.add([fixture(2), fixture(3)])), failure);
    assert.equal(store.healthState(), "degraded");
    assert.deepEqual(store.all(), [fixture(1)]);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  const observed = o.records();
  assert.deepEqual(observed.map(r => [r.event, r.requestId]), [["store.write_failed", id], ["store.poisoned", id]]);
  assert.deepEqual(store.add([fixture(2), fixture(3)]), { added: 1, duplicates: 1, rejected: [] });
  assert.deepEqual(store.all(), [fixture(1), fixture(2), fixture(3)]);
  assert.equal(store.healthState(), "degraded", "a torn row remains visible after recovery");
  assert.ok(o.records().some(r => r.event === "store.recovered"));
  const scrape = o.metrics.exposition();
  assert.ok(scrape.includes('bark_store_events_total{store="label",event="write-failed"} 1\n'));
  assert.ok(scrape.includes('bark_store_events_total{store="label",event="recovered"} 1\n'));
  noPrivateText(o.lines.join("\n") + scrape, file);
});

test("label-store observes rejected rows once across refreshes and keeps import coverage partial", t => {
  const file = path(t);
  const o = observations();
  writeFileSync(file, JSON.stringify(fixture(1)) + "\n" + JSON.stringify({
    synthetic: true, address: ADDRESS, label: LABEL, evidence: EVIDENCE,
  }) + "\n");
  const store = new FileLabelStore(file, o);
  assert.equal(store.healthState(), "degraded");
  assert.equal(store.size(), 1);
  assert.equal(store.resolveFor(ADDRESS, 10).coverage?.status, "partial");
  assert.equal(o.records().filter(r => r.event === "store.poisoned").length, 1);
  assert.equal(o.records()[0]?.fields.rejectedRows, 1);
  assert.ok(o.metrics.exposition().includes('bark_store_events_total{store="label",event="poisoned"} 1\n'));
  noPrivateText(o.lines.join("\n") + o.metrics.exposition(), file);
});

test("label-store read failure is observed without exposing paths or pretending an empty view", t => {
  const file = path(t);
  const o = observations();
  mkdirSync(file);
  assert.throws(() => new FileLabelStore(file, o), { code: "EISDIR" });
  assert.equal(o.records()[0]?.event, "store.read_failed");
  assert.ok(o.metrics.exposition().includes('bark_store_events_total{store="label",event="read-failed"} 1\n'));
  noPrivateText(o.lines.join("\n") + o.metrics.exposition(), file);
});
