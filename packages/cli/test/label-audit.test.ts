import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/main.js", import.meta.url));
const READY = Array.from({ length: 40 }, (_, index) => JSON.stringify({
  mint: "A".repeat(31) + "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijk"[index],
  label: index < 20 ? "rug" : "survivor", trades: 1, lastTradeAt: 100 + index,
})).join("\n") + "\n";

function audit(t: TestContext, content: string) {
  const dir = mkdtempSync(join(tmpdir(), "bark-label-audit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "dataset.jsonl");
  writeFileSync(path, content);
  const result = spawnSync(process.execPath, [CLI, "label", "audit", "--dataset", path], {
    encoding: "utf8", timeout: 10_000,
  });
  assert.ifError(result.error);
  return result;
}

function assertValidCounts(stdout: string) {
  assert.match(stdout, /\brows +40\b/);
  assert.match(stdout, /classes +rug 20, survivor 20\b/);
  assert.match(stdout, /timestamps +40 of 40 present/);
}

test("label audit rejects malformed rows even when the valid dataset is ready", (t) => {
  const invalid = [
    JSON.stringify({ mint: "B".repeat(32), label: "unclear", trades: 1, lastTradeAt: 200 }),
    JSON.stringify({ mint: "C".repeat(32), label: "survivor", lastTradeAt: 200 }),
    JSON.stringify({ mint: "D".repeat(32), label: "rug", trades: 1 }),
    "null",
    "[]",
    "not JSON",
  ];
  const result = audit(t, READY + invalid.join("\n") + "\n");
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assertValidCounts(result.stdout);
  assert.match(result.stdout, /not ready:/);
  assert.match(result.stdout, /6 malformed row\(s\)/);
  assert.doesNotMatch(result.stdout, /ready: nothing blocks scoring/);
});

test("label audit still reports a complete dataset ready, ignoring blank lines", (t) => {
  const result = audit(t, "\n  \n" + READY + "\n\t\n");
  assert.equal(result.status, 0, result.stderr);
  assertValidCounts(result.stdout);
  assert.match(result.stdout, /ready: nothing blocks scoring/);
});

const DECISIONS = [1, 2].map((index) => JSON.stringify({
  synthetic: true, mint: (index === 1 ? "A" : "B").repeat(32), verdict: "rug",
  verifier: "synthetic-reviewer", labelledAt: "2026-11-19T15:" + (index === 1 ? "00" : "10") + ":00Z",
  notes: "synthetic observation", evidence: [],
}));

function cost(t: TestContext, lines: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "bark-label-cost-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "labels.synthetic.jsonl");
  writeFileSync(path, lines.join("\n") + "\n");
  const result = spawnSync(process.execPath, [CLI, "label", "cost", "--file", path], {
    encoding: "utf8", timeout: 10_000, env: {},
  });
  assert.ifError(result.error);
  return result;
}

test("AUD-147: label cost diagnoses malformed rows and does not publish estimates", (t) => {
  const result = cost(t, [DECISIONS[0]!, "{", DECISIONS[1]!]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /line 2: not JSON/);
  assert.equal(result.stdout, "");
});

test("AUD-147: label cost estimates elapsed decision time from a complete file", (t) => {
  const result = cost(t, DECISIONS);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /decisions +2\b/);
  assert.match(result.stdout, /median +600s per label/);
});
