import assert from "node:assert/strict";
import { chmodSync, existsSync, linkSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ProductAnalyticsRecord } from "../src/product-events.js";
import { FileProductAnalyticsSink, InMemoryProductAnalyticsSink } from "../src/product-sinks.js";

const base = { synthetic: true, schemaVersion: 1, hour: "2026-12-05T12:00:00.000Z" } as const;
const event: ProductAnalyticsRecord = { ...base, kind: "page_view", page: "home" };
const other: ProductAnalyticsRecord = { ...base, kind: "support", step: "opened" };

test("product memory sink snapshots are independent and immutable", () => {
  const sink = new InMemoryProductAnalyticsSink();
  const caller = { ...event };
  assert.equal(sink.append(caller), true);
  const snapshot = sink.snapshot();
  assert.deepEqual(snapshot, [event]);
  assert.notEqual(snapshot[0], caller);
  Object.assign(caller, { email: "someone@example.invalid", page: "claims" });
  sink.append(other);
  assert.deepEqual(snapshot, [event]);
  assert.deepEqual(sink.snapshot(), [event, other]);
  assert.throws(() => Object.assign(snapshot[0]!, { page: "claims" }), TypeError);
  assert.throws(() => Object.assign(snapshot, { 0: other }), TypeError);
});

test("built-in product sinks reject unvalidated records without retaining any input or touching a file", t => {
  const directory = mkdtempSync(join(tmpdir(), "bark-product-sink-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const path = join(directory, "events.synthetic.jsonl");
  const memory = new InMemoryProductAnalyticsSink();
  const file = new FileProductAnalyticsSink(path);
  const rejected = [
    { ...event, synthetic: false },
    { ...event, email: "someone@example.invalid" },
    { ...event, walletHash: "A".repeat(32) },
    { ...event, amount: 42n },
    { ...event, page: "someone@example.invalid" },
  ] as unknown as ProductAnalyticsRecord[];
  for (const invalid of rejected) {
    for (const sink of [memory, file]) {
      assert.throws(() => sink.append(invalid), { message: "invalid product analytics record" });
    }
  }
  assert.deepEqual(memory.snapshot(), []);
  assert.equal(existsSync(path), false);
  file.append(event);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), event);
});

test("product file sink appends only canonical JSONL records to a private local file", t => {
  const directory = mkdtempSync(join(tmpdir(), "bark-product-sink-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const path = join(directory, "events.synthetic.jsonl");
  const sink = new FileProductAnalyticsSink(path);
  assert.equal(sink.append(event), true);
  sink.append(other);
  const newSink = new FileProductAnalyticsSink(path);
  newSink.append(event);
  const lines = readFileSync(path, "utf8").split("\n");
  assert.equal(lines.pop(), "");
  assert.deepEqual(lines.map(line => JSON.parse(line)), [event, other, event]);
  assert.equal(statSync(path).mode & 0o077, 0);
});

test("product file sink refuses symlinks, hard links, directories and non-private files", t => {
  const directory = mkdtempSync(join(tmpdir(), "bark-product-sink-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const target = join(directory, "target.synthetic.jsonl");
  const original = JSON.stringify(event) + "\n";
  writeFileSync(target, original, { mode: 0o600 });
  const symlink = join(directory, "symlink.synthetic.jsonl");
  symlinkSync(target, symlink);
  assert.throws(() => new FileProductAnalyticsSink(symlink).append(event), { message: "product analytics sink unavailable" });
  const hardlink = join(directory, "hardlink.synthetic.jsonl");
  linkSync(target, hardlink);
  assert.throws(() => new FileProductAnalyticsSink(hardlink).append(event), { message: "product analytics sink unavailable" });
  assert.throws(() => new FileProductAnalyticsSink(target).append(event), { message: "product analytics sink unavailable" });
  rmSync(hardlink);
  chmodSync(target, 0o644);
  assert.throws(() => new FileProductAnalyticsSink(target).append(event), { message: "product analytics sink unavailable" });
  assert.throws(() => new FileProductAnalyticsSink(directory).append(event), { message: "product analytics sink unavailable" });
  assert.equal(readFileSync(target, "utf8"), original);
});

test("product file sink redacts I/O failure and latches unavailable on that instance", t => {
  const directory = mkdtempSync(join(tmpdir(), "bark-product-sink-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const path = join(directory, "synthetic-private-path.synthetic.jsonl");
  writeFileSync(path, JSON.stringify(event) + "\n", { mode: 0o644 });
  chmodSync(path, 0o644);
  const sink = new FileProductAnalyticsSink(path);
  assert.throws(() => sink.append(other), { message: "product analytics sink unavailable" });
  chmodSync(path, 0o600);
  assert.throws(() => sink.append(other), { message: "product analytics sink unavailable" });
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), event);
});
