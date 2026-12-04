import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/main.js", import.meta.url));
const MINT = "11111111111111111111111111111111";
const event = {
  synthetic: true, kind: "trade", source: "pumpfun", slot: 5, transactionIndex: 0,
  signature: "synthetic-transaction", index: 0, id: "synthetic-transaction:0",
  mint: MINT, blockTime: 100, payload: { quoteSize: "10" },
};

function replay(t: TestContext, rows: object[]) {
  const dir = mkdtempSync(join(tmpdir(), "bark-alert-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = join(dir, "history.synthetic.jsonl"), rules = join(dir, "rules.synthetic.json");
  writeFileSync(store, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
  writeFileSync(rules, JSON.stringify([{ synthetic: true, id: "r", source: { kind: "token", mint: MINT } }]));
  const result = spawnSync(process.execPath, [CLI, "alerts", "--rules", rules, "--store", store, "--json",
    "--channel", "webhook", "--webhook", "https://example.test/preview"], { encoding: "utf8", timeout: 10_000, env: {} });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("AUD-066: historical replay validates and canonicalizes occurrences before evaluating alerts", (t) => {
  const rows = [
    event,
    { ...event, id: "synthetic-transaction:pumpfun:trade:0" },
    { ...event, index: 1, id: "synthetic-transaction:pumpfun:trade:1" },
    { ...event, id: undefined, index: 2 },
    { ...event, id: "unrelated-id", index: 3 },
    { ...event, id: undefined, signature: undefined, source: undefined, index: undefined },
  ];
  const summary = replay(t, rows);
  assert.equal(summary.events, 3);
  assert.equal(summary.wouldDeliver, 3);
  assert.equal(summary.duplicates, 1);
  assert.equal(summary.malformedStoreLines, 2);
  assert.equal(summary.historyIncomplete, true);
});

test("AUD-153: conflicting replay observations retain the first accepted occurrence before time sorting", (t) => {
  const summary = replay(t, [
    event,
    { ...event, blockTime: 90, payload: { quoteSize: "20" } },
  ]);
  assert.equal(summary.events, 1);
  assert.equal(summary.conflictingTrades, 1);
  assert.equal(summary.malformedStoreLines, 1);
  assert.equal(summary.historyIncomplete, true);
  assert.equal(summary.previews[0].body.at, 100);
  assert.match(summary.previews[0].body.message, /quote 10\)/);
});

test("AUD-153: equal-time fallback order is deterministic and explicitly uncertain", (t) => {
  const lightweight = { synthetic: true, kind: "trade", mint: MINT, blockTime: 100 };
  const first = { ...lightweight, id: "a", payload: { quoteSize: "10" } };
  const second = { ...lightweight, id: "b", payload: { quoteSize: "20" } };
  const a = replay(t, [first, second]), b = replay(t, [second, first]);
  assert.equal(a.events, 2);
  assert.equal(a.orderUnknown, true);
  assert.equal(a.identityIncomplete, 2);
  assert.deepEqual(a, b);
  assert.match(a.previews[0].body.message, /quote 10\)/);
  const known = replay(t, [event, { ...event, id: "synthetic-transaction:1", index: 1 }]);
  assert.equal(known.orderUnknown, false);
});
