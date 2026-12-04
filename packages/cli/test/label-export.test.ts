import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { parseLabels } from "@bark/eval";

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

function labelSource(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-label-add-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "labels.synthetic.jsonl");
}

function addLabel(path: string, mint: string, user = "synthetic-reviewer") {
  const result = spawnSync(process.execPath, [
    CLI, "label", "add", mint, "--verdict", "rug", "--notes", "synthetic observation", "--file", path,
  ], { encoding: "utf8", timeout: 10_000, env: { USER: user } });
  assert.ifError(result.error);
  return result;
}

const SYNTHETIC_LABEL = JSON.stringify({ ...JSON.parse(LABELS), synthetic: true });
const NEXT_MINT = "B".repeat(32);

test("AUD-089: label add rejects a mint that does not satisfy the reader's schema", (t) => {
  const path = labelSource(t);
  const result = addLabel(path, "short");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /mint/);
  assert.equal(result.stdout, "");
  assert.equal(existsSync(path), false);
});

test("AUD-089: label add rejects an invalid verifier without appending", (t) => {
  const path = labelSource(t);
  const previous = SYNTHETIC_LABEL + "\n";
  writeFileSync(path, previous);
  const result = addLabel(path, NEXT_MINT, " ");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /verifier/);
  assert.equal(result.stdout, "");
  assert.equal(readFileSync(path, "utf8"), previous);
});

test("AUD-089: label add refuses to append to a damaged label file", (t) => {
  const path = labelSource(t);
  const previous = SYNTHETIC_LABEL + "\n" + "{\n";
  writeFileSync(path, previous);
  const result = addLabel(path, NEXT_MINT);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /line 2: not JSON/);
  assert.equal(result.stdout, "");
  assert.equal(readFileSync(path, "utf8"), previous);
});

test("AUD-089: label add writes a new valid file and keeps JSONL framing on append", (t) => {
  const path = labelSource(t);
  const result = addLabel(path, NEXT_MINT);
  assert.equal(result.status, 0, result.stderr);
  const first = parseLabels(readFileSync(path, "utf8"));
  assert.equal(first.records.length, 1);
  assert.deepEqual(first.problems, []);
  // A valid last record need not end in a newline.
  writeFileSync(path, SYNTHETIC_LABEL);
  const appended = addLabel(path, NEXT_MINT);
  assert.equal(appended.status, 0, appended.stderr);
  const all = parseLabels(readFileSync(path, "utf8"));
  assert.deepEqual(all.problems, []);
  assert.deepEqual(all.records.map(record => record.mint), [MINT, NEXT_MINT]);
});

test("AUD-030: label export preserves both source files when an output aliases a source", (t) => {
  const { dir, store, labels } = fixture(t);
  for (const input of [store, labels]) {
    const hardlink = join(dir, "hardlink.synthetic.jsonl");
    const symlink = join(dir, "symlink.synthetic.jsonl");
    linkSync(input, hardlink);
    symlinkSync(input, symlink);
    for (const output of [input, hardlink, symlink]) {
      const result = exportDataset(store, labels, output);
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /output aliases an input/);
      assert.equal(readFileSync(store, "utf8"), STORE);
      assert.equal(readFileSync(labels, "utf8"), LABELS);
    }
    rmSync(hardlink);
    rmSync(symlink);
  }
});

test("AUD-134: export diagnostics count rejected source label rows", (t) => {
  const { store, labels, out } = fixture(t);
  writeFileSync(labels, LABELS + "not JSON\n");
  const result = exportDataset(store, labels, out);
  assertRejected(result, out);
  assert.match(result.stderr, /rejected labels 1/);
  assert.doesNotMatch(result.stderr, /upstream import count unavailable/);
});
