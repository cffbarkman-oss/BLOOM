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

test("imported labels must satisfy the same provenance rules as new labels", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const valid = label();
  const rows = [
    label({ label: "Unsourced", source: "", confidence: 0.95 }),
    label({ label: "No evidence", confidence: 0.9 }),
    valid,
    label({ label: "Blank evidence", confidence: 1, evidence: " " }),
    label({ address: "not-base58" }),
    label({ label: " " }),
    label({ confidence: 1.5, evidence: "test-evidence" }),
  ];
  const content = rows.map((row) => JSON.stringify(row) + "\n").join("");
  writeFileSync(file, content);

  const store = new FileLabelStore(file);
  assert.deepEqual(store.resolveFor(ADDRESS, NOW).best, valid);
  assert.deepEqual(store.all(), [valid]);
  assert.deepEqual(store.loadProblems(), [
    "line 1: empty-source, high-confidence-without-evidence",
    "line 2: high-confidence-without-evidence",
    "line 4: high-confidence-without-evidence",
    "line 5: invalid-address",
    "line 6: empty-label",
    "line 7: confidence-out-of-range",
  ]);
  assert.equal(readFileSync(file, "utf8"), content);
});

test("invalid imported row shapes do not prevent loading valid labels", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const valid = label({ confidence: 0.95, evidence: "test-evidence" });
  const rows = [
    null,
    [],
    "not a record",
    { ...label(), address: [ADDRESS] },
    { ...label(), label: undefined },
    { ...label(), source: 42 },
    { ...label(), kind: "unknown" },
    { ...label(), confidence: "0.9" },
    { ...label(), observedAt: undefined },
    { ...label(), observedAt: null },
    { ...label(), observedAt: "1700000000" },
    { ...label(), evidence: null },
    { ...label(), evidence: {} },
    { ...label(), version: 2 },
    { ...label(), schemaVersion: 2 },
    valid,
  ];
  const content = rows.map((row) => JSON.stringify(row) + "\n").join("") + '{"torn":';
  writeFileSync(file, content);

  const store = new FileLabelStore(file);
  assert.deepEqual(store.all(), [valid]);
  assert.deepEqual(store.loadProblems(), [
    ...rows.slice(0, -1).map((_, index) => "line " + (index + 1) + ": invalid or unsupported label schema"),
    "line " + (rows.length + 1) + ": not JSON",
  ]);
  assert.equal(readFileSync(file, "utf8"), content);
});

test("labels accepted on write must also satisfy the restored row schema", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const valid = label();
  const versioned = { ...label({ observedAt: NOW - 10 }), schemaVersion: 2 };
  const invalid = [label({ observedAt: NaN }), label({ observedAt: Infinity }), versioned];
  const store = new FileLabelStore(file);
  const result = store.add([...invalid, valid]);
  assert.equal(result.added, 1);
  assert.equal(result.duplicates, 0);
  assert.deepEqual(result.rejected.map((error) => error.code), invalid.map(() => "invalid-schema"));
  assert.deepEqual(store.all(), [valid]);
  const reloaded = new FileLabelStore(file);
  assert.deepEqual(reloaded.all(), store.all());
  assert.deepEqual(reloaded.loadProblems(), []);
});

test("an invalid imported tail does not block a corrected label during recovery", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const invalid = label({ confidence: 0.95 });
  const corrected = { ...invalid, evidence: "test-evidence" };
  const content = JSON.stringify(invalid);
  writeFileSync(file, content);

  const store = new FileLabelStore(file);
  assert.deepEqual(store.all(), []);
  assert.deepEqual(store.loadProblems(), ["line 1: high-confidence-without-evidence"]);
  assert.deepEqual(store.add([corrected], NOW), { added: 1, duplicates: 0, rejected: [] });
  assert.deepEqual(store.all(), [corrected]);
  assert.deepEqual(store.loadProblems(), ["line 1: high-confidence-without-evidence"]);
  assert.deepEqual(new FileLabelStore(file).all(), [corrected]);
  assert.equal(readFileSync(file, "utf8"), content + "\n" + JSON.stringify(corrected) + "\n");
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

test("AUD-080: label handles refresh committed records and deduplicate a persisted replay", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const a = new FileLabelStore(file);
  const b = new FileLabelStore(file);
  const first = label();
  const second = label({ observedAt: NOW - 50 });
  assert.equal(a.add([first], NOW).added, 1);
  assert.deepEqual(b.all(), [first]);
  assert.equal(b.size(), 1);
  assert.deepEqual(b.resolveFor(ADDRESS, NOW).best, first);
  assert.deepEqual(b.add([first, second], NOW), { added: 1, duplicates: 1, rejected: [] });
  assert.deepEqual(a.all(), [first, second]);
  assert.equal(readFileSync(file, "utf8").trim().split("\n").length, 2);
  writeFileSync(file, readFileSync(file, "utf8") + JSON.stringify(first) + "\n");
  assert.deepEqual(new FileLabelStore(file).all(), [first, second]);
});

test("AUD-081: incoming records and query results are independent of persisted labels", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const store = new FileLabelStore(file);
  const first = label();
  const second = label({ label: "Another exchange", confidence: 0.7 });
  const originals = [{ ...first }, { ...second }];
  store.add([first, second], NOW);
  first.label = "caller correction";
  store.all()[0]!.label = "edited query";
  const resolution = store.resolveFor(ADDRESS, NOW);
  resolution.best!.label = "edited best";
  resolution.conflicts[0]!.label = "edited conflict";
  resolution.considered[0]!.source = "edited source";
  assert.deepEqual(store.all(), originals);
  assert.deepEqual(store.all(), new FileLabelStore(file).all());
  assert.equal(store.add(originals, NOW).duplicates, 2);
});

test("AUD-134: imported conflicting claims and malformed rows are reported in the resolution", (t) => {
  const file = join(mkdtempSync(join(tmpdir(), "bark-labels-")), "labels.synthetic.jsonl");
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const valid = label();
  const rows = [valid, valid, label({ confidence: .7 }), label({ observedAt: -1 }), label({ source: "" })];
  writeFileSync(file, rows.map(row => JSON.stringify({ synthetic: true, ...row })).join("\n"));
  const store = new FileLabelStore(file);
  const resolution = store.resolveFor(ADDRESS, NOW);
  assert.equal(resolution.best?.confidence, valid.confidence);
  assert.equal(store.size(), 1);
  assert.equal(store.loadProblems().length, 3);
  assert.deepEqual((resolution as unknown as { coverage: unknown }).coverage, { status: "partial", acceptedRows: 1, rejectedRows: 3, duplicateRows: 1 });
  const written = store.add([label({ confidence: .6 })]);
  assert.equal(written.added, 0);
  assert.equal(written.duplicates, 0);
  assert.equal(written.rejected[0]?.code, "conflicting-claim");
});
