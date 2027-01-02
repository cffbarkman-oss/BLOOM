import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { readFills } from "../src/commands/fill-input.js";
import { invokeCli, spawnCli } from "./cli-invoke.js";
const buy = {
  synthetic: true, id: "a", wallet: "synthetic-wallet", mint: "synthetic-mint",
  quoteMint: "synthetic-quote", quoteDecimals: 6,
  at: 10, side: "buy", baseSize: "1", quoteSize: "100",
};
const sell = { ...buy, id: "b", at: 20, side: "sell", quoteSize: "150" };

type Command = "leaderboard" | "pnlcard";

async function run(t: TestContext, command: Command, rows: string[], renderFile = false, spawn = false) {
  const dir = mkdtempSync(join(tmpdir(), "bark-fill-input-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "fills.synthetic.jsonl");
  const card = join(dir, "card.svg");
  writeFileSync(path, rows.join("\n") + "\n");
  const args = command === "leaderboard" ? ["--json"] : ["--wallet", buy.wallet];
  if (renderFile) args.push("--out", card);
  const argv = [command, path, ...args];
  const result = spawn
    ? spawnCli(argv, { timeout: 10_000, env: {} })
    : await invokeCli(argv, { env: {} });
  assert.ifError(result.error);
  return { ...result, cardExists: existsSync(card) };
}

async function assertInvalid(t: TestContext, command: Command, row: string, field: string) {
  // An earlier valid row must not be presented as a complete result if a later row is invalid.
  const result = await run(t, command, [JSON.stringify(buy), "", row], command === "pnlcard");
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /line 3\b/);
  assert.ok(result.stderr.includes(field), result.stderr);
  assert.equal(result.stdout, "");
  assert.equal(result.cardExists, false);
}

for (const command of ["leaderboard", "pnlcard"] as const) {
  test("AUD-173: " + command + " rejects unknown direction", async (t) => {
    if (command === "leaderboard") {
      const smoke = await run(t, command, [JSON.stringify(buy), "", JSON.stringify({ ...sell, side: "unknown" })], false, true);
      assert.equal(smoke.status, 2, smoke.stderr);
    }
    await assertInvalid(t, command, JSON.stringify({ ...sell, side: "unknown" }), "side");
  });

  test("AUD-173: " + command + " rejects unsafe JSON numbers instead of rounding", async (t) => {
    for (const field of ["baseSize", "quoteSize"]) {
      // Write the numeric literal rather than constructing an already-rounded JS number.
      const row = JSON.stringify({ ...sell, [field]: "9007199254740993" })
        .replace('"9007199254740993"', "9007199254740993");
      await assertInvalid(t, command, row, field);
    }
  });

  test("AUD-173: " + command + " validates base-unit amount types and signs", async (t) => {
    for (const [field, value] of [
      ["baseSize", "0"], ["baseSize", "-1"], ["baseSize", "1.5"], ["baseSize", true],
      ["quoteSize", "-1"], ["quoteSize", "0x10"], ["quoteSize", ""], ["quoteSize", null],
      ["quoteSize", 1.5], ["quoteSize", undefined],
    ] as const) {
      await assertInvalid(t, command, JSON.stringify({ ...sell, [field]: value }), field);
    }
  });

  test("AUD-173: " + command + " validates identities, timestamps and supplied order metadata", async (t) => {
    for (const [field, value] of [
      ["id", ""], ["wallet", null], ["mint", " "], ["at", -1], ["at", "20"],
      ["at", undefined], ["slot", -1], ["slot", Number.MAX_SAFE_INTEGER + 1],
      ["transactionIndex", 1.5], ["index", "0"], ["signature", ""], ["source", null],
    ] as const) {
      await assertInvalid(t, command, JSON.stringify({ ...sell, [field]: value }), field);
    }
  });

  test("AUD-021/AUD-054: " + command + " refuses unresolved and unlike quote units", async (t) => {
    for (const row of [
      { ...sell, quoteMint: undefined },
      { ...sell, quoteMint: "unknown" },
      { ...sell, quoteMint: "another-quote" },
      { ...sell, quoteDecimals: 9 },
      { ...sell, quoteDecimals: undefined },
      { ...sell, quoteDecimals: -1 },
      { ...sell, quoteDecimals: "6" },
    ]) {
      await assertInvalid(t, command, JSON.stringify(row), "quote");
    }
  });

  test("AUD-173: " + command + " keeps exact quoted amounts and accepts ordinary safe integers", async (t) => {
    const result = await run(t, command, [
      JSON.stringify({ ...buy, baseSize: 1, quoteSize: 0 }),
      JSON.stringify({ ...sell, quoteSize: "9007199254740993" }),
    ], false, command === "pnlcard");
    assert.equal(result.status, 0, result.stderr);
    if (command === "leaderboard") {
      const report = JSON.parse(result.stdout);
      assert.equal(report.quoteMint, buy.quoteMint);
      assert.equal(report.quoteDecimals, buy.quoteDecimals);
      const row = report.rows[0];
      assert.equal(row.realizedPnl, "9007199254740993");
      assert.equal(row.volume, "9007199254740993");
      assert.equal(row.incomplete, false);
    } else {
      assert.match(result.stdout, /Realized: \+9007199254740993 quote units/);
      assert.match(result.stdout, /synthetic-quote; precision 6/);
    }
  });

  test(command + " refuses a fill listed twice and names both lines", async (t) => {
    const already = "already listed for the same wallet on line 1";
    await assertInvalid(t, command, JSON.stringify(buy), already);
    // The id names the fill. Other details that disagree do not make it a second fill.
    await assertInvalid(t, command, JSON.stringify({ ...sell, id: buy.id, mint: "another-mint" }), already);
    // JSON can spell one id in two ways.
    const escaped = JSON.stringify(buy).replace('"id":"a"', '"id":"\\u0061"');
    assert.notEqual(escaped, JSON.stringify(buy));
    await assertInvalid(t, command, escaped, already);
  });

  test(command + " names the earliest repeat and the line it repeats", async (t) => {
    // Lines 5 and 6 repeat line 1. Line 4 repeats line 2, and it comes first.
    const rows = [buy, sell, null, sell, buy, buy].map(row => row === null ? "" : JSON.stringify(row));
    const result = await run(t, command, rows, command === "pnlcard");
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /: line 4: .* on line 2\n$/);
    assert.equal(result.stdout, "");
    assert.equal(result.cardExists, false);
  });

  test(command + " finds a repeat behind the other side of the trade and another fill", async (t) => {
    // Line 2 shares the id and line 3 shares the wallet. Only line 4 shares both.
    const rows = [buy, { ...sell, id: buy.id, wallet: "other-wallet" }, sell, buy].map(row => JSON.stringify(row));
    const result = await run(t, command, rows, command === "pnlcard");
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /: line 4: .* on line 1\n$/);
    assert.equal(result.stdout, "");
    assert.equal(result.cardExists, false);
  });

  test(command + " accepts one fill id for both wallets of a trade", async (t) => {
    // The first and last rows are two fills. Their wallet and id only join to the same text.
    const result = await run(t, command, [
      buy, { ...sell, wallet: "other-wallet" }, { ...sell, wallet: "other-wallet", id: buy.id, side: "buy", at: 10 },
      sell, { ...buy, wallet: "synthetic-walle", id: "ta" },
    ].map(row => JSON.stringify(row)));
    assert.equal(result.status, 0, result.stderr);
    if (command === "leaderboard") {
      const report = JSON.parse(result.stdout);
      assert.deepEqual(
        report.rows.map((row: Record<string, unknown>) => [row.wallet, row.realizedPnl, row.volume, row.trades]).sort(),
        [["other-wallet", "0", "300", 2], ["synthetic-walle", "0", "100", 1], ["synthetic-wallet", "50", "250", 2]],
      );
    } else {
      assert.match(result.stdout, /Realized: \+50 quote units/);
    }
  });

  test(command + " accepts fill ids and wallets that differ only in case", async (t) => {
    const result = await run(t, command, [
      buy, { ...buy, id: "A" }, { ...buy, wallet: "Synthetic-Wallet" }, { ...sell, baseSize: "2", quoteSize: "350" },
    ].map(row => JSON.stringify(row)));
    assert.equal(result.status, 0, result.stderr);
    if (command === "leaderboard") {
      const report = JSON.parse(result.stdout);
      assert.deepEqual(
        report.rows.map((row: Record<string, unknown>) => [row.wallet, row.realizedPnl, row.volume, row.trades]).sort(),
        [["Synthetic-Wallet", "0", "100", 1], ["synthetic-wallet", "150", "550", 3]],
      );
    } else {
      assert.match(result.stdout, /Realized: \+150 quote units/);
    }
  });
}

test("pnlcard refuses a repeat in another wallet's fills", async (t) => {
  const other = JSON.stringify({ ...buy, wallet: "other-wallet" });
  const result = await run(t, "pnlcard", [JSON.stringify(buy), other, JSON.stringify(sell), other], true);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /line 4: .* on line 2\n$/);
  assert.equal(result.cardExists, false);
});

test("readFills keeps every fill in file order when nothing repeats", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-fill-input-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "fills.synthetic.jsonl");
  const ids = ["c", "a", "b", "B", "A"];
  writeFileSync(path, ids.map(id => JSON.stringify({ ...buy, id })).join("\n\n") + "\n");
  const { fills, quote } = readFills(path);
  assert.deepEqual(fills.map(fill => fill.id), ids);
  assert.deepEqual(quote, { mint: buy.quoteMint, decimals: buy.quoteDecimals });
  writeFileSync(path, "\n");
  assert.deepEqual(readFills(path), { fills: [], quote: null });
});

test("AUD-173: non-JSON fill line is reported by its physical line number", async (t) => {
  const result = await run(t, "leaderboard", [JSON.stringify(buy), "", '{"synthetic":true']);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /line 3\b/);
  assert.match(result.stderr, /JSON/);
  assert.equal(result.stdout, "");
});

test("AUD-173: numeric base-unit inputs must be integer tokens before JSON number decoding", async (t) => {
  const row = JSON.stringify({ ...sell, quoteSize: "100.000000000000001" })
    .replace('"100.000000000000001"', "100.000000000000001");
  for (const command of ["leaderboard", "pnlcard"] as const) {
    await assertInvalid(t, command, row, "quoteSize");
  }
});

test("AUD-021: known quote mint with unavailable precision stays explicitly unknown in the report", async (t) => {
  const rows = [buy, sell].map(row => JSON.stringify({ ...row, quoteDecimals: undefined }));
  const result = await run(t, "leaderboard", rows);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.quoteMint, buy.quoteMint);
  assert.equal(report.quoteDecimals, null);
});
