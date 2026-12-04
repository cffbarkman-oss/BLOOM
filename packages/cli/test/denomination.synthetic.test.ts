import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFills } from "../src/commands/fill-input.js";
import { chartQuote } from "../src/chart-page.js";

test("AUD-021/AUD-054: CLI fill imports preserve quote mint and never aggregate unresolved or mixed quote units", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-fill-units-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "fills.synthetic.jsonl");
  const first = { synthetic: true, id: "buy", wallet: "wallet", mint: "base", at: 1,
    side: "buy", baseSize: "1", quoteSize: "9007199254740993", quoteMint: "synthetic-quote" };
  const second = { ...first, id: "sell", at: 2, side: "sell" };
  const write = (rows: object[]) => writeFileSync(path, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
  write([first, second]);
  const report = readFills(path);
  assert.deepEqual(report.quote, { mint: first.quoteMint, decimals: null });
  assert.equal(report.fills[0]?.quoteSize, 9007199254740993n);
  assert.equal(report.fills[0]?.quoteMint, first.quoteMint);
  for (const invalid of [{ ...second, quoteMint: undefined }, { ...second, quoteMint: "different-quote" }, { ...second, quoteDecimals: 6 }]) {
    write([first, invalid]);
    assert.throws(() => readFills(path), /line 2.*quote/);
  }
});
test("AUD-021/AUD-066: CLI dry-run thresholds require a compatible explicit denomination", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-alert-units-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const mint = "11111111111111111111111111111111";
  const quoteMint = "So11111111111111111111111111111111111111112";
  const rule = { synthetic: true, id: "r", source: { kind: "token", mint }, firstTouchOnly: true, throttleSeconds: 100,
    minQuote: "1", quoteMint, quoteDecimals: 9 };
  const events = [
    { quoteSize: "10" },
    { quoteSize: "20", quoteMint: mint, quoteDecimals: 6 },
    { quoteSize: "30", quoteMint },
  ].map((payload, index) => ({ synthetic: true, id: "synthetic-" + index, kind: "trade", mint, blockTime: index + 1, payload }));
  const cli = fileURLToPath(new URL("../src/main.js", import.meta.url));
  const store = join(dir, "history.synthetic.jsonl"), rules = join(dir, "rules.synthetic.json");
  writeFileSync(store, events.map(event => JSON.stringify(event)).join("\n") + "\n");
  const replay = () => spawnSync(process.execPath, [cli, "alerts", "--rules", rules, "--store", store, "--json",
    "--channel", "webhook", "--webhook", "https://example.test/preview"], { encoding: "utf8", timeout: 10_000, env: {} });
  writeFileSync(rules, JSON.stringify([{ ...rule, quoteMint: undefined, quoteDecimals: undefined }]));
  const unavailable = replay();
  assert.equal(unavailable.status, 2);
  assert.match(unavailable.stderr, /quoteMint/);
  writeFileSync(rules, JSON.stringify([rule]));
  const result = replay();
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.events, 3);
  assert.equal(summary.wouldDeliver, 1);
  assert.equal(summary.previews[0].body.at, 3);
  assert.deepEqual(summary.perRule[0].suppressed, [
    { reason: "quote denomination unavailable", count: 1 },
    { reason: "incompatible quote denomination", count: 1 },
  ]);
});
test.todo("TODO(frontier: F16) AUD-033: protected quote JSON preserves exact decimal strings with observed mint and precision");
test("AUD-021/AUD-064: legacy CLI candles and chart summaries refuse missing denomination and select a named quote series", () => {
  const quote = { quoteMint: "synthetic-quote", quoteDecimals: 6 };
  assert.deepEqual(chartQuote([quote, quote]), { mint: quote.quoteMint, decimals: 6 });
  assert.equal(chartQuote([]), null);
  assert.throws(() => chartQuote([{}]), /quote denomination/);
  assert.throws(() => chartQuote([quote, { quoteMint: "different-quote" }]), /mixed quote denomination/);
});
test.todo("TODO(frontier: F16) AUD-021/AUD-053/AUD-054: wallet reports need reviewed per-denomination grouping before FIFO and valuation");
test.todo("TODO(frontier: F16) AUD-021/AUD-064: scoped legacy chart selection and coverage for multiple quote assets need a reviewed contract");
