import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/main.js", import.meta.url));
const fill = { synthetic: true, wallet: "wallet", mint: "mint", at: 1, baseSize: "10", quoteMint: "synthetic-quote" };

function spawn(t: TestContext, command: string, fills: object[], args: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "bark-pnl-order-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "fills.synthetic.jsonl");
  writeFileSync(path, fills.map((row) => JSON.stringify(row)).join("\n") + "\n");
  const result = spawnSync(process.execPath, [CLI, command, path, ...args], {
    encoding: "utf8", timeout: 10_000, env: {},
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result;
}

function run(t: TestContext, command: string, fills: object[], args: string[]) {
  return spawn(t, command, fills, args).stdout;
}

test("leaderboard JSONL import preserves same-second transaction order", (t) => {
  const output = run(t, "leaderboard", [
    { ...fill, id: "a:0", signature: "a", source: "pumpfun", slot: 1, transactionIndex: 9, index: 0, side: "sell", quoteSize: "150" },
    { ...fill, id: "z:0", signature: "z", source: "pumpfun", slot: 1, transactionIndex: 2, index: 0, side: "buy", quoteSize: "100" },
  ], ["--json"]);
  const row = JSON.parse(output).rows[0];
  assert.equal(row.realizedPnl, "50");
  assert.equal(row.incomplete, false);
});

test("pnlcard JSONL import preserves numeric event order inside a transaction", (t) => {
  const order = { source: "pumpfun", signature: "sig", slot: 1, transactionIndex: 0 };
  const output = run(t, "pnlcard", [
    { ...fill, ...order, id: "sig:10", index: 10, side: "sell", quoteSize: "150" },
    { ...fill, ...order, id: "sig:2", index: 2, side: "buy", quoteSize: "100" },
  ], ["--wallet", fill.wallet]);
  assert.match(output, /Realized: \+50 quote units/);
  assert.doesNotMatch(output, /provisional/i);
  // Nothing is held, so zero unrealized PnL is exact and needs no price.
  assert.match(output, /Unrealized: 0 quote units/);

  // The command has no price source. A held mint has unknown unrealized PnL, on the card and in words.
  const held = spawn(t, "pnlcard", [
    { ...fill, ...order, id: "sig:2", index: 2, side: "buy", quoteSize: "100" },
  ], ["--wallet", fill.wallet]);
  assert.match(held.stdout, /Unrealized: unknown</);
  assert.doesNotMatch(held.stdout, /Unrealized: [+-]?\d/);
  assert.doesNotMatch(held.stdout, /provisional/i);
  assert.match(held.stderr, /no price source; unrealized PnL is unknown for 1 held mint\(s\)/);
});

test("pnlcard labels same-second legacy fills with unknown order as provisional", (t) => {
  const output = run(t, "pnlcard", [
    { ...fill, id: "a", side: "buy", quoteSize: "100" },
    { ...fill, id: "b", side: "sell", quoteSize: "150" },
  ], ["--wallet", fill.wallet]);
  assert.match(output, /provisional/i);
  assert.match(output, /Unknown fill order</);

  // CLAUDE-web-embed-cli-005: a sell with no recorded buy is provisional too, with its own reason.
  const oversold = spawn(t, "pnlcard", [
    { ...fill, id: "s", signature: "s", source: "pumpfun", slot: 1, transactionIndex: 0, index: 0, side: "sell", quoteSize: "150" },
  ], ["--wallet", fill.wallet]);
  assert.match(oversold.stdout, />Provisional PnL</, "was titled PnL with Realized: 0 and no marker");
  assert.match(oversold.stdout, /Sells exceed recorded buys</);
  assert.equal(oversold.stderr, "", "nothing is held, so there is no price caveat");
});
