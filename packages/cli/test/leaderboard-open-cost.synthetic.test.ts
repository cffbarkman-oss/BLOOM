import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { invokeCli } from "./cli-invoke.js";

// Synthetic, offline fixtures only.
const row = (id: string, wallet: string, mint: string, side: "buy" | "sell", baseSize: string, quoteSize: string, at: number) => ({
  synthetic: true, id, wallet, mint, side, baseSize, quoteSize, at, quoteMint: "synthetic-quote", quoteDecimals: 6,
});

const FILLS = [
  // Holds a token bought for 5,000 beside a small realized win.
  row("a1", "holder", "mint-win", "buy", "10", "100", 1), row("a2", "holder", "mint-win", "sell", "10", "160", 2),
  row("a3", "holder", "mint-held", "buy", "1000", "5000", 3),
  // Sold everything.
  row("b1", "seller", "mint-win", "buy", "10", "100", 1), row("b2", "seller", "mint-win", "sell", "10", "120", 2),
  // Sold more than was recorded, then bought past 2^53.
  row("c1", "partial", "mint-win", "sell", "5", "50", 1), row("c2", "partial", "mint-win", "buy", "5", "9007199254740993", 2),
];

async function leaderboard(t: TestContext, fills: readonly object[], args: readonly string[]): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "bark-open-cost-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "fills.synthetic.jsonl");
  writeFileSync(path, fills.map((each) => JSON.stringify(each)).join("\n") + "\n");
  const result = await invokeCli(["leaderboard", path, ...args], { env: {} });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test("leaderboard --json states open cost as an exact string, apart from realized PnL", async (t) => {
  const expected = {
    count: 3, quoteMint: "synthetic-quote", quoteDecimals: 6, rows: [
      { wallet: "holder", realizedPnl: "60", openCost: "5000", volume: "5260", trades: 3, mints: 2, incomplete: false },
      { wallet: "seller", realizedPnl: "20", openCost: "0", volume: "220", trades: 2, mints: 1, incomplete: false },
      { wallet: "partial", realizedPnl: "0", openCost: "9007199254740993", volume: "9007199254741043", trades: 2, mints: 1, incomplete: true },
    ],
  };
  assert.deepEqual(JSON.parse(await leaderboard(t, FILLS, ["--json"])), expected);
  assert.deepEqual(JSON.parse(await leaderboard(t, [...FILLS].reverse(), ["--json"])), expected, "reversed file");
});

test("leaderboard text says it ranks by realized PnL and open cost is no loss", async (t) => {
  assert.deepEqual((await leaderboard(t, FILLS, [])).split("\n"), [
    "quote mint synthetic-quote (precision 6)",
    "holder  pnl 60  volume 5260  trades 3  open cost 5000",
    "seller  pnl 20  volume 220  trades 2  open cost 0",
    "partial  pnl 0  volume 9007199254741043  trades 2  open cost 9007199254740993  INCOMPLETE",
    "ranked 3 wallets by realized PnL; open cost is what was paid for tokens still held, not a loss",
    "",
  ]);
});
