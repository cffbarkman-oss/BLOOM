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

test.todo("TODO(frontier: F16) AUD-147: CLI label cost exposes malformed source rows and rejects a complete estimate");
