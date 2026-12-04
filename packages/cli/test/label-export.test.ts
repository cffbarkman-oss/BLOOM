import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/main.js", import.meta.url));
const MINT = "A".repeat(32);
const PREVIOUS = "existing dataset\n";
const STORE = JSON.stringify({ kind: "trade", mint: MINT, blockTime: 123 }) + "\n";
const LABELS = JSON.stringify({
  mint: MINT, verdict: "rug", verifier: "fixture", labelledAt: "2026-11-19T15:00:00Z",
  notes: "synthetic label fixture", evidence: [],
}) + "\n";
const DATASET = JSON.stringify({ mint: MINT, label: "rug", trades: 1, lastTradeAt: 123 }) + "\n";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-label-export-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = join(dir, "events.jsonl");
  const labels = join(dir, "labels.jsonl");
  const out = join(dir, "dataset.jsonl");
  writeFileSync(store, STORE);
  writeFileSync(labels, LABELS);
  writeFileSync(out, PREVIOUS);
  return { dir, store, labels, out };
}

function exportDataset(store: string, labels: string, out?: string) {
  return spawnSync(process.execPath, [
    CLI, "label", "export", "--store", store, "--labels", labels,
    ...(out === undefined ? [] : ["--out", out]),
  ], { encoding: "utf8", timeout: 10_000 });
}

function assertRejected(result: ReturnType<typeof exportDataset>, out: string) {
  assert.ifError(result.error);
  assert.equal(readFileSync(out, "utf8"), PREVIOUS, "preserve the existing dataset");
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, "");
}

test("label export preserves the dataset when the store is missing", (t) => {
  const { store, labels, out } = fixture(t);
  rmSync(store);
  const result = exportDataset(store, labels, out);
  assertRejected(result, out);
  assert.ok(result.stderr.includes(store));
});

test("label export preserves the dataset when the labels file is missing", (t) => {
  const { store, labels, out } = fixture(t);
  rmSync(labels);
  const result = exportDataset(store, labels, out);
  assertRejected(result, out);
  assert.ok(result.stderr.includes(labels));
});

test("label export preserves the dataset when a source cannot be read as a file", (t) => {
  const { dir, store, labels, out } = fixture(t);
  assertRejected(exportDataset(dir, labels, out), out);
  assertRejected(exportDataset(store, dir, out), out);
});

test("label export does not publish partial data from malformed labels", (t) => {
  const { store, labels, out } = fixture(t);
  writeFileSync(labels, LABELS + "not JSON\n");
  const result = exportDataset(store, labels, out);
  assertRejected(result, out);
  assert.match(result.stderr, /line 2: not JSON/);
});

test("label export does not publish partial data from a malformed store", (t) => {
  const { store, labels, out } = fixture(t);
  writeFileSync(store, STORE + "not JSON\n");
  const result = exportDataset(store, labels, out);
  assertRejected(result, out);
  assert.match(result.stderr, /malformed store 1 line\(s\)/);
  const streamed = exportDataset(store, labels);
  assert.ifError(streamed.error);
  assert.equal(streamed.status, 1);
  assert.equal(streamed.stdout, "");
});

test("label export preserves the dataset when a label has no observation", (t) => {
  const { store, labels, out } = fixture(t);
  writeFileSync(labels, LABELS + LABELS.replace(MINT, "B".repeat(32)));
  const result = exportDataset(store, labels, out);
  assertRejected(result, out);
  assert.match(result.stderr, /labels w\/o data 1/);
});

test("label export still publishes a valid dataset to a file or stdout", (t) => {
  const { dir, store, labels, out } = fixture(t);
  const result = exportDataset(store, labels, out);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /rows +1/);
  assert.equal(readFileSync(out, "utf8"), DATASET);
  assert.deepEqual(readdirSync(dir).sort(), ["dataset.jsonl", "events.jsonl", "labels.jsonl"]);
  const streamed = exportDataset(store, labels);
  assert.ifError(streamed.error);
  assert.equal(streamed.status, 0, streamed.stderr);
  assert.equal(streamed.stdout, DATASET);
  assert.match(streamed.stderr, /rows +1/);
});

test("label export permits two genuinely empty source files", (t) => {
  const { store, labels, out } = fixture(t);
  writeFileSync(store, "");
  writeFileSync(labels, "");
  const result = exportDataset(store, labels, out);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(out, "utf8"), "");
});

test("label export cleans up its staging files when output replacement fails", (t) => {
  const { dir, store, labels, out } = fixture(t);
  rmSync(out);
  mkdirSync(out);
  const previous = join(out, "previous.jsonl");
  writeFileSync(previous, PREVIOUS);
  const result = exportDataset(store, labels, out);
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.equal(readFileSync(previous, "utf8"), PREVIOUS);
  assert.deepEqual(readdirSync(dir).sort(), ["dataset.jsonl", "events.jsonl", "labels.jsonl"]);
});

test.todo("TODO(frontier: F16) AUD-089: CLI label add validates the reader contract and current file before append");

test.todo("TODO(frontier: F16) AUD-030: label export refuses output paths aliasing either input by path or filesystem identity");
test.todo("TODO(frontier: F16) AUD-134: CLI export passes label import diagnostics into the dataset join and reports rejected counts");
