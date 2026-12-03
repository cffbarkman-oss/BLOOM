import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/main.js", import.meta.url));
const MINT = "11111111111111111111111111111111";
const WALLET = "So11111111111111111111111111111111111111112";
const RULE = { id: "min", source: { kind: "token", mint: MINT } };

function fixture(t: TestContext, quoteSize = "1") {
  const dir = mkdtempSync(join(tmpdir(), "bark-alerts-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const rules = join(dir, "rules.json");
  const store = join(dir, "events.jsonl");
  writeFileSync(store, JSON.stringify({
    id: "trade-1", mint: MINT, blockTime: 1, payload: { quoteSize, trader: WALLET },
  }) + "\n");
  return (rulesJson: string) => {
    writeFileSync(rules, rulesJson);
    const result = spawnSync(process.execPath, [
      CLI, "alerts", "--rules", rules, "--store", store, "--json",
    ], { encoding: "utf8", timeout: 10_000, env: {} });
    assert.ifError(result.error);
    return result;
  };
}

function assertRejected(result: ReturnType<ReturnType<typeof fixture>>, field: RegExp) {
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /alerts:/);
  assert.match(result.stderr, field);
}

test("alert dry run rejects a numeric minQuote instead of disabling the filter", (t) => {
  const run = fixture(t);
  assertRejected(run(JSON.stringify([{ ...RULE, minQuote: 100 }])), /minQuote/);
});

test("alert dry run applies a decimal-string minQuote to the same trade", (t) => {
  const run = fixture(t);
  const result = run(JSON.stringify([{ ...RULE, minQuote: "100" }]));
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.events, 1);
  assert.equal(summary.wouldDeliver, 0);
  assert.deepEqual(summary.perRule, [
    { ruleId: "min", fired: 0, suppressed: [{ reason: "below the value threshold", count: 1 }] },
  ]);
});

test("alert dry run preserves minQuote precision above the safe integer range", (t) => {
  const run = fixture(t, "9007199254740992");
  const result = run(JSON.stringify([
    { ...RULE, minQuote: "9007199254740993" },
    { ...RULE, id: "equal", minQuote: "9007199254740992" },
  ]));
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.wouldDeliver, 1);
  assert.deepEqual(summary.perRule.map((rule: { ruleId: string; fired: number }) => [rule.ruleId, rule.fired]), [
    ["equal", 1], ["min", 0],
  ]);
});

test("alert dry run rejects invalid explicitly supplied minQuote values", (t) => {
  const run = fixture(t);
  for (const minQuote of [null, false, "", "-1", "1.5", "0x10", " 100 "]) {
    assertRejected(run(JSON.stringify([{ ...RULE, minQuote }])), /minQuote/);
  }
});

test("alert dry run rejects invalid flags and throttles", (t) => {
  const run = fixture(t);
  for (const firstTouchOnly of ["true", 1, null]) {
    assertRejected(run(JSON.stringify([{ ...RULE, firstTouchOnly }])), /firstTouchOnly/);
  }
  for (const throttleSeconds of ["10", -1, null]) {
    assertRejected(run(JSON.stringify([{ ...RULE, throttleSeconds }])), /throttleSeconds/);
  }
  assertRejected(run(JSON.stringify([{ ...RULE, throttleSeconds: 0 }]).replace('"throttleSeconds":0', '"throttleSeconds":1e400')), /throttleSeconds/);
});

test("alert dry run validates rule IDs and source addresses without coercion", (t) => {
  const run = fixture(t);
  for (const entry of [null, "rule", []]) {
    assertRejected(run(JSON.stringify([entry])), /expected an object/);
  }
  for (const id of ["", " ", 1]) {
    assertRejected(run(JSON.stringify([{ ...RULE, id }])), /id/);
  }
  for (const source of [
    null, { kind: "trending" }, { kind: "token" }, { kind: "token", mint: 123 },
    { kind: "token", mint: "not-an-address" }, { kind: "wallet", address: [WALLET] },
    { kind: "wallet", address: "" },
  ]) {
    assertRejected(run(JSON.stringify([{ ...RULE, source }])), /source/);
  }
});

test("alert dry run accepts omitted options and valid zero and boolean options", (t) => {
  const run = fixture(t);
  const result = run(JSON.stringify([
    RULE,
    { id: "wallet", source: { kind: "wallet", address: WALLET }, minQuote: "0", firstTouchOnly: false, throttleSeconds: 0 },
    { ...RULE, id: "first", firstTouchOnly: true, throttleSeconds: 0.5 },
  ]));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).wouldDeliver, 3);
});
