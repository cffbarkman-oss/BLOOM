import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

const read = (name: string): Array<Record<string, unknown>> =>
  readFileSync(join(process.cwd(), "docs/audit", name), "utf8")
    .split(String.fromCharCode(10))
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);

test("the audit sheet does not carry the rule verdict", () => {
  const sheet = read("labels-audit-sheet.jsonl");
  assert.equal(sheet.length, 30);
  for (const row of sheet) {
    assert.equal("rule" in row, false, "sheet row carries a rule field");
    assert.equal("verdict" in row, false, "sheet row carries a verdict field");
    assert.equal(row.humanVerdict, "");
  }
});

test("sheet and key name the same 30 mints in the same order, with no duplicates", () => {
  const sheet = read("labels-audit-sheet.jsonl");
  const key = read("labels-audit-key.jsonl");
  const sheetMints = sheet.map((row) => String(row.mint));
  const keyMints = key.map((row) => String(row.mint));
  assert.deepEqual(keyMints, sheetMints);
  assert.equal(new Set(sheetMints).size, sheetMints.length);
  for (const row of key) assert.ok(["rug", "survivor", "unclear"].includes(String(row.rule)));
});

test("the measurements on the sheet are usable numbers or an explicit null", () => {
  const sheet = read("labels-audit-sheet.jsonl");
  for (const row of sheet) {
    for (const field of ["liquidityUsd", "volume24hUsd"]) {
      const value = row[field];
      assert.equal(value === null || (typeof value === "number" && value >= 0), true, field + " on " + String(row.mint));
    }
  }
});

function runAgreement(t: TestContext, sheet: unknown[], key: unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), "bark-audit-agree-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sheetPath = join(dir, "sheet.jsonl");
  const keyPath = join(dir, "key.jsonl");
  const jsonl = (rows: unknown[]) => rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
  writeFileSync(sheetPath, jsonl(sheet));
  writeFileSync(keyPath, jsonl(key));
  const result = spawnSync(process.execPath, ["scripts/audit-agree.mjs", "--sheet", sheetPath, "--key", keyPath], {
    encoding: "utf8", timeout: 10_000,
  });
  assert.ifError(result.error);
  return result;
}

const humanRow = { mint: "sample1", humanVerdict: "rug" };
const otherRow = { mint: "sample2", humanVerdict: "survivor" };
const answerKey = [{ mint: "sample1", rule: "rug" }, { mint: "sample2", rule: "survivor" }];

function assertRefused(result: ReturnType<typeof runAgreement>) {
  assert.equal(result.signal, null);
  assert.notEqual(result.status, 0, result.stdout);
  assert.equal(result.stdout, "", "an incomplete audit must not report agreement");
  assert.ok(result.stderr, "explain why agreement could not be computed");
}

test("audit-agree refuses partially completed sheets with blank, missing or invalid verdicts", (t) => {
  for (const row of [
    { mint: "sample2", humanVerdict: "" },
    { mint: "sample2" },
    { mint: "sample2", humanVerdict: "typo" },
  ]) {
    assertRefused(runAgreement(t, [humanRow, row], answerKey));
  }
  const unfilled = runAgreement(t, [{ ...humanRow, humanVerdict: "" }, { ...otherRow, humanVerdict: "" }], answerKey);
  assertRefused(unfilled);
  assert.equal(unfilled.status, 2);
});

test("audit-agree refuses mismatched or duplicate IDs in the sheet or key", (t) => {
  assertRefused(runAgreement(t, [humanRow, { ...otherRow, mint: "typo" }], answerKey));
  assertRefused(runAgreement(t, [humanRow], answerKey));
  assertRefused(runAgreement(t, [humanRow, otherRow], answerKey.slice(0, 1)));
  assertRefused(runAgreement(t, [humanRow, humanRow], answerKey));
  assertRefused(runAgreement(t, [humanRow, otherRow], [answerKey[0], answerKey[0]]));
});

test("audit-agree counts all rows in a complete sheet, including unclear verdicts", (t) => {
  const result = runAgreement(t,
    [humanRow, otherRow, { mint: "sample3", humanVerdict: "unclear" }],
    [{ mint: "sample3", rule: "unclear" }, ...answerKey],
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /audited 3 rows, agreed on 3 \(100\.0%\)/);
  assert.match(result.stdout, /kappa \(decidable pairs\): 1\.00/);
});
