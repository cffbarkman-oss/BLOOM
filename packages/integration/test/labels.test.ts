import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function isAddress(value: string): boolean {
  try {
    let n = 0n;
    for (const character of value) {
      const digit = ALPHABET.indexOf(character);
      if (digit < 0) return false;
      n = n * 58n + BigInt(digit);
    }
    const hex = n === 0n ? "" : n.toString(16);
    const bytes = hex.length === 0 ? 0 : Math.ceil(hex.length / 2);
    const leadingZeros = value.length - value.replace(/^1+/, "").length;
    return bytes + leadingZeros === 32;
  } catch {
    return false;
  }
}

interface LabelRow { mint: string; verdict: string; verifier: string; capturedAt?: number }

const rows: LabelRow[] = readFileSync(join(process.cwd(), "labels.jsonl"), "utf8")
  .split(String.fromCharCode(10))
  .filter((line) => line.trim().length > 0)
  .map((line) => JSON.parse(line) as LabelRow);

test("every labelled row names a 32-byte mint, a valid verdict and a verifier", () => {
  for (const row of rows) {
    assert.equal(isAddress(row.mint), true, "not an address: " + row.mint);
    assert.equal(["rug", "survivor", "unclear"].includes(row.verdict), true, "bad verdict on " + row.mint);
    assert.equal(typeof row.verifier === "string" && row.verifier.length > 0, true, "no verifier on " + row.mint);
    assert.equal(row.capturedAt === undefined || (Number.isInteger(row.capturedAt) && (row.capturedAt as number) > 0), true, "bad capture time on " + row.mint);
    if (/structured|uniform|random/.test(row.verifier)) assert.equal(Number.isInteger(row.capturedAt), true, "structured row without capture time: " + row.mint);
  }
});

test("no mint is labelled twice and the target of 200 is still met", () => {
  const seen = new Set<string>();
  for (const row of rows) {
    assert.equal(seen.has(row.mint), false, "duplicate label for " + row.mint);
    seen.add(row.mint);
  }
  assert.ok(rows.length >= 200, "expected at least 200 labels, found " + rows.length);
  const decidable = rows.filter((row) => row.verdict === "rug" || row.verdict === "survivor").length;
  assert.ok(decidable >= 150, "expected the decidable set, found " + decidable);
  const untimed = rows.filter((row) => !Number.isInteger(row.capturedAt)).length;
  assert.ok(untimed <= 30, "the untimed backlog grew to " + untimed + "; new rows must carry a capture time");
});