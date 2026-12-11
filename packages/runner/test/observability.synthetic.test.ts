import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { EventEnvelope } from "@bark/stream";
import type { RpcTransaction } from "@bark/indexer";
import { createLogger, createObservabilityMetrics, currentRequestId, newRequestId, withRequestId } from "@bark/telemetry";
import { FileEventStore } from "../src/store.js";
import { prepareRun } from "../src/runner.js";
import { startScheduler } from "../src/scheduler.js";

const ADDRESS = "A".repeat(32);
const BODY = "synthetic-private-body-marker";
const SIGNATURE = "synthetic-only-signature";
const path = (t: TestContext): string => {
  const dir = mkdtempSync(join(tmpdir(), "bark-observe-store-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "events.synthetic.jsonl");
};
const fixture = (): EventEnvelope & { synthetic: true } => ({
  synthetic: true, id: SIGNATURE + ":pumpfun:launch:0", signature: SIGNATURE, mint: ADDRESS,
  kind: "launch", source: "pumpfun", slot: 1, index: 0, blockTime: 1_700_000_001,
  payload: { body: BODY },
});
function observers() {
  const lines: string[] = [];
  const metrics = createObservabilityMetrics();
  const logger = createLogger("event-store", { sink: line => lines.push(line) });
  const records = () => lines.map(line => JSON.parse(line) as {
    event: string; component: string; requestId: string | null; fields: Record<string, unknown>;
  });
  return { lines, metrics, logger, records };
}
function noSensitiveDiagnostic(output: string, file: string): void {
  for (const text of [file, ADDRESS, BODY, SIGNATURE]) {
    assert.equal(output.includes(text), false, "diagnostics must not echo a path or row");
  }
}

test("event-store observes an uncertain append and recovery without changing retry semantics", t => {
  const file = path(t);
  const o = observers();
  const store = new FileEventStore(file, o);
  assert.equal(store.healthState(), "ok");
  mkdirSync(file);
  const id = newRequestId();
  assert.throws(() => withRequestId(id, () => store.append([fixture()])), { code: "EISDIR" });
  assert.equal(store.healthState(), "degraded");
  assert.deepEqual(store.snapshot(), []);
  assert.deepEqual(o.records().map(r => [r.event, r.requestId]), [
    ["store.write_failed", id], ["store.poisoned", id],
  ]);
  rmdirSync(file);
  assert.deepEqual(store.append([fixture()]), { added: 1, duplicates: 0 });
  assert.equal(store.healthState(), "ok");
  assert.deepEqual(store.snapshot(), [fixture()]);
  assert.equal(o.records().at(-1)?.event, "store.recovered");
  const scrape = o.metrics.exposition();
  for (const event of ["write-failed", "poisoned", "recovered"]) {
    assert.ok(scrape.includes(`bark_store_events_total{store="event",event="${event}"} 1\n`));
  }
  noSensitiveDiagnostic(o.lines.join("\n") + scrape, file);
});

test("malformed event-store data and sidecars are degraded and observed without leaking record contents", t => {
  const file = path(t);
  const o = observers();
  const malformed = JSON.stringify({ synthetic: true, address: ADDRESS, body: BODY });
  writeFileSync(file, JSON.stringify(fixture()) + "\n" + malformed);
  const store = new FileEventStore(file, o);
  assert.equal(store.healthState(), "degraded");
  assert.deepEqual(store.snapshot(), [fixture()]);
  writeFileSync(file + ".decode-failures.jsonl", malformed);
  assert.equal(store.historyStatus().malformedRows, 2);
  assert.equal(store.historyStatus().malformedRows, 2);
  const poison = o.records().filter(r => r.event === "store.poisoned");
  assert.deepEqual(poison.map(r => [r.fields.operation, r.fields.malformedRows]), [["load", 1], ["history_status", 1]]);
  assert.ok(o.metrics.exposition().includes('bark_store_events_total{store="event",event="poisoned"} 2\n'));
  noSensitiveDiagnostic(o.lines.join("\n") + o.metrics.exposition(), file);
});

test("event-store reports failed diagnostic writes and clears local write-failure state on retry", t => {
  const file = path(t);
  const o = observers();
  const store = new FileEventStore(file, o);
  const sidecar = file + ".decode-failures.jsonl";
  const failures = [{ synthetic: true, source: "pumpfun" as const, signature: SIGNATURE,
    slot: 1, reason: "decode-error" as const, attempts: 2 }];
  mkdirSync(sidecar);
  assert.throws(() => store.recordDecodeFailures(failures), { code: "EISDIR" });
  assert.equal(store.healthState(), "degraded");
  assert.equal(o.records()[0]?.event, "store.write_failed");
  assert.equal(o.records()[0]?.fields.operation, "decode_failures");
  rmdirSync(sidecar);
  store.recordDecodeFailures(failures);
  const history = store.historyStatus();
  assert.equal(history.quarantined, 1);
  assert.equal(store.healthState(history), "ok", "healthy local persistence is not complete chain coverage");
  assert.equal(o.records().at(-1)?.event, "store.recovered");
  store.append([fixture()]);
  const conflict = { ...fixture(), slot: 2 };
  assert.deepEqual(store.append([conflict]), { added: 0, duplicates: 1 });
  assert.deepEqual(store.snapshot(), [fixture()]);
  assert.equal(store.healthState(), "degraded");
  assert.equal(o.records().at(-1)?.event, "store.poisoned");
  assert.equal(o.records().at(-1)?.fields.conflicts, 1);
  noSensitiveDiagnostic(o.lines.join("\n") + o.metrics.exposition(), file);
});

test("constructor read failure is observed but still fails closed", t => {
  const file = path(t);
  const o = observers();
  mkdirSync(file);
  assert.throws(() => new FileEventStore(file, o), { code: "EISDIR" });
  assert.equal(o.records()[0]?.event, "store.read_failed");
  assert.ok(o.metrics.exposition().includes('bark_store_events_total{store="event",event="read-failed"} 1\n'));
  noSensitiveDiagnostic(o.lines.join("\n") + o.metrics.exposition(), file);
});

test("event-store observer failures never replace the write error or prevent a retry", t => {
  const file = path(t);
  const store = new FileEventStore(file, {
    logger: { log() { throw Error("synthetic observer"); } },
    metrics: { ...createObservabilityMetrics(), store() { throw Error("synthetic observer"); } },
  });
  mkdirSync(file);
  assert.throws(() => store.append([fixture()]), { code: "EISDIR" });
  rmdirSync(file);
  assert.deepEqual(store.append([fixture()]), { added: 1, duplicates: 0 });
  assert.equal(store.healthState(), "ok");
});

test("legacy indexing keeps a request id across decode, quarantine, failed write and delayed retry", t => {
  const file = path(t);
  const o = observers();
  const store = new FileEventStore(file, o);
  const batch: (RpcTransaction & { synthetic: true })[] = [SIGNATURE, SIGNATURE + "-bad"].map(signature => ({
    synthetic: true, signature, slot: 1, blockTime: 1_700_000_001,
    transaction: { message: { accountKeys: [ADDRESS] } }, meta: { err: null, logMessages: [BODY] },
  }));
  const requestId = newRequestId();
  let decodes = 0;
  const write = withRequestId(requestId, () => prepareRun(store, batch, "pumpfun", tx => {
    decodes++;
    assert.equal(currentRequestId(), requestId);
    if (tx.signature.endsWith("-bad")) throw new Error(BODY);
    return [{ mint: ADDRESS, price: 1, baseSize: 1n, quoteSize: 1n }];
  }, {
    logger: createLogger("runner", { sink: line => o.lines.push(line) }),
    metrics: o.metrics, maxDecodeAttempts: 2,
  }));
  assert.equal(currentRequestId(), null);
  mkdirSync(file);
  assert.throws(write, { code: "EISDIR" });
  rmdirSync(file);
  assert.equal(write().stats.stored, 1);
  assert.equal(decodes, 3, "retry reused decoded batch");
  assert.equal(currentRequestId(), null);
  const records = o.records();
  assert.ok(records.every(r => r.requestId === requestId));
  for (const event of ["pipeline.start", "pipeline.stage", "pipeline.quarantine", "pipeline.failure", "store.write_failed", "store.recovered", "pipeline.end"]) {
    assert.ok(records.some(r => r.event === event), "expected event: " + event);
  }
  for (const [stage, count] of Object.entries({
    "legacy-source": 2, "legacy-decoded": 1, "legacy-deduplicated": 0,
    "legacy-quarantined": 1, "legacy-failed": 1, "legacy-persisted": 1,
  })) {
    assert.ok(o.metrics.exposition().includes(`bark_pipeline_events_total{stage="${stage}",venue="pumpfun"} ${count}\n`), stage);
  }
  noSensitiveDiagnostic(o.lines.join("\n") + o.metrics.exposition(), file);
});

test("legacy scheduler reports one fixed diagnostic per failure, without provider text, stack or cause", async t => {
  const file = path(t);
  const o = observers();
  const store = new FileEventStore(file, o);
  let notify!: (error: unknown) => void;
  const notice = new Promise<unknown>(resolve => { notify = resolve; });
  let fetchId: string | null = null;
  const handle = startScheduler({
    store, source: "pumpfun", intervalMs: 1,
    fetchBatch: async () => {
      fetchId = currentRequestId();
      throw Object.assign(new Error(BODY, { cause: { synthetic: true, address: ADDRESS } }), { code: BODY });
    },
    decode: () => [],
    sleep: () => new Promise(() => {}),
    onError: notify,
    logger: createLogger("scheduler", { sink: line => o.lines.push(line) }),
    metrics: o.metrics,
  });
  try {
    const diagnostic = await notice;
    assert.ok(diagnostic instanceof Error);
    assert.equal(diagnostic.message, "indexer operation failed");
    assert.equal((diagnostic as NodeJS.ErrnoException).code, "internal");
    assert.equal(diagnostic.cause, undefined);
    assert.equal(diagnostic.stack, undefined);
    assert.notEqual(fetchId, null);
    const record = o.records().find(r => r.component === "scheduler" && r.event === "pipeline.failure");
    assert.equal(record?.requestId, fetchId);
    assert.equal(record?.fields.stage, "legacy-scheduler-failed");
    assert.ok(o.metrics.exposition().includes('bark_pipeline_events_total{stage="legacy-scheduler-failed",venue="pumpfun"} 1\n'));
    noSensitiveDiagnostic(String(diagnostic) + JSON.stringify(diagnostic) + o.lines.join("\n") + o.metrics.exposition(), file);
  } finally {
    await handle.stop();
  }
});
