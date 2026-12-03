import assert from "node:assert/strict";
import { test } from "node:test";
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FileLabelStore } from "../src/store.js";
import { labelsFromLaunches } from "../src/from-launches.js";
import { validateLabel, type LabelRecord } from "../src/labels.js";

const ADDRESS = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const NOW = 1_700_000_000;

function path(): string {
  return join(mkdtempSync(join(tmpdir(), "bark-labels-")), "labels.jsonl");
}

function label(overrides: Partial<LabelRecord> = {}): LabelRecord {
  return {
    address: ADDRESS,
    label: "Exchange hot wallet",
    kind: "exchange",
    source: "manual-review",
    confidence: 0.8,
    observedAt: NOW - 100,
    ...overrides,
  };
}

test("the store persists and reloads labels", () => {
  const file = path();
  const store = new FileLabelStore(file);
  assert.equal(store.add([label()]).added, 1);

  const reloaded = new FileLabelStore(file);
  assert.equal(reloaded.size(), 1);
  assert.equal(reloaded.resolveFor(ADDRESS, NOW).best?.label, "Exchange hot wallet");
});

test("adding the same label twice is a duplicate, not a second record", () => {
  const store = new FileLabelStore(path());
  store.add([label()]);
  const again = store.add([label()]);
  assert.equal(again.added, 0);
  assert.equal(again.duplicates, 1);
  assert.equal(store.size(), 1);
});

test("a failed label write can be retried with the same store and batch", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const store = new FileLabelStore(file);
  const first = label();
  const second = label({ observedAt: NOW - 50 });
  const batch = [first, first, second];

  mkdirSync(file);
  assert.throws(() => store.add(batch, NOW), { code: "EISDIR" });
  assert.equal(store.size(), 0);
  rmdirSync(file);

  assert.deepEqual(store.add(batch, NOW), { added: 2, duplicates: 1, rejected: [] });
  assert.deepEqual(store.add(batch, NOW), { added: 0, duplicates: 3, rejected: [] });
  assert.deepEqual(store.all(), [first, second]);
  assert.deepEqual(new FileLabelStore(file).all(), [first, second]);
});

test("a partial label write is reconciled before retrying", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const store = new FileLabelStore(file);
  const existing = label({ observedAt: NOW - 200 });
  const first = label();
  const second = label({ observedAt: NOW - 50 });
  store.add([existing], NOW);

  const append = fs.appendFileSync;
  const partialAppend: typeof fs.appendFileSync = (path, data, options) => {
    assert.equal(path, file);
    assert.ok(typeof data === "string");
    const boundary = data.indexOf("\n") + 1;
    append(path, data.slice(0, boundary + 5), options);
    throw new Error("simulated partial write");
  };
  const mocked = t.mock.method(fs, "appendFileSync", partialAppend);
  syncBuiltinESMExports();
  try {
    assert.throws(() => store.add([first, second], NOW), /simulated partial write/);
    assert.deepEqual(store.all(), [existing]);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }

  assert.deepEqual(store.add([first, second], NOW), { added: 1, duplicates: 1, rejected: [] });
  assert.deepEqual(store.add([first, second], NOW), { added: 0, duplicates: 2, rejected: [] });
  assert.deepEqual(store.all(), [existing, first, second]);
  assert.deepEqual(new FileLabelStore(file).all(), store.all());
});

test("an unsourced label is rejected before it reaches the file", () => {
  const file = path();
  const store = new FileLabelStore(file);
  const result = store.add([label({ source: " " })]);
  assert.equal(result.added, 0);
  assert.ok(result.rejected.some((e) => e.code === "empty-source"));
  // nothing accepted means no file written at all, which is stronger than an empty one
  assert.equal(existsSync(file), false);
});

test("a torn final line does not prevent loading", () => {
  const file = path();
  const store = new FileLabelStore(file);
  store.add([label()]);
  writeFileSync(file, readFileSync(file, "utf8") + '{"torn":');
  assert.equal(new FileLabelStore(file).size(), 1);
});

test("a torn label tail does not consume the next append after reopening", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const first = label();
  const second = label({ observedAt: NOW - 50 });
  const store = new FileLabelStore(file);
  assert.equal(store.add([first], NOW).added, 1);
  writeFileSync(file, readFileSync(file, "utf8") + '{"torn":');

  const reloaded = new FileLabelStore(file);
  assert.deepEqual(reloaded.all(), [first]);
  assert.deepEqual(reloaded.add([second], NOW), { added: 1, duplicates: 0, rejected: [] });
  assert.deepEqual(reloaded.all(), [first, second]);
  assert.deepEqual(new FileLabelStore(file).all(), [first, second]);
});

test("a torn first label does not consume the next append after reopening", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const first = label();
  writeFileSync(file, '{"torn":');

  const reloaded = new FileLabelStore(file);
  assert.equal(reloaded.size(), 0);
  assert.deepEqual(reloaded.add([first], NOW), { added: 1, duplicates: 0, rejected: [] });
  assert.deepEqual(reloaded.all(), [first]);
  assert.deepEqual(new FileLabelStore(file).all(), [first]);
});

test("a complete label without a final newline survives the next append", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const first = label();
  const second = label({ observedAt: NOW - 50 });
  writeFileSync(file, JSON.stringify(first));

  const reloaded = new FileLabelStore(file);
  assert.deepEqual(reloaded.all(), [first]);
  assert.deepEqual(reloaded.add([first, second], NOW), { added: 1, duplicates: 1, rejected: [] });
  assert.deepEqual(reloaded.all(), [first, second]);
  assert.deepEqual(new FileLabelStore(file).all(), [first, second]);
});

test("launch records produce valid creator labels with evidence", () => {
  const labels = labelsFromLaunches([
    { mint: MINT, symbol: "BONK", creator: ADDRESS, observedAt: NOW - 50 },
  ]);
  assert.equal(labels.length, 1);
  const record = labels[0]!;
  assert.equal(record.kind, "creator");
  assert.equal(record.confidence, 1);
  assert.match(record.evidence ?? "", /^mint:/);
  assert.deepEqual(validateLabel(record, NOW), []);
  assert.match(record.label, /creator of DezXAZ/);
});

test("a launch without a creator or mint is skipped", () => {
  assert.equal(labelsFromLaunches([{ mint: "", creator: ADDRESS, observedAt: NOW }]).length, 0);
  assert.equal(labelsFromLaunches([{ mint: MINT, creator: "", observedAt: NOW }]).length, 0);
});

test("stored launch labels resolve for the creator", () => {
  const store = new FileLabelStore(path());
  store.add(labelsFromLaunches([{ mint: MINT, creator: ADDRESS, observedAt: NOW - 50 }]), NOW);
  const resolution = store.resolveFor(ADDRESS, NOW);
  assert.equal(resolution.best?.kind, "creator");
  assert.equal(resolution.stale, false);
});
