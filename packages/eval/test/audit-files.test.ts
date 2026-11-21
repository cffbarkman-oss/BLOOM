import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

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
