import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FileEventStore } from "../src/store.js";
import { pageFromStore, runOnce } from "../src/runner.js";
import type { RpcTransaction } from "@bark/indexer";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function storePath(): string {
  return join(mkdtempSync(join(tmpdir(), "bark-runner-")), "events.jsonl");
}

function tx(signature: string, slot: number, price: number): RpcTransaction {
  return {
    signature,
    slot,
    blockTime: 1_700_000_000 + slot,
    transaction: { message: { accountKeys: ["A", "B"] } },
    meta: { err: null },
  };
}

const decode = (_tx: RpcTransaction) => [{ mint: MINT, price: 1.5, baseSize: 10n, quoteSize: 15n }];

test("the store appends, reloads and preserves bigints", () => {
  const path = storePath();
  const store = new FileEventStore(path);
  const result = runOnce(store, [tx("sig-1", 100, 1.5)], "pumpfun", decode);
  assert.equal(result.stats.stored, 1);

  const reloaded = new FileEventStore(path);
  assert.equal(reloaded.size(), 1);
  const trade = reloaded.tradesFor(MINT)[0];
  assert.equal(trade?.baseSize, 10n);
  assert.equal(trade?.quoteSize, 15n);
  assert.equal(trade?.timestamp, 1_700_000_100);
});

test("re-running the same batch stores nothing new", () => {
  const store = new FileEventStore(storePath());
  runOnce(store, [tx("sig-1", 100, 1.5)], "pumpfun", decode);
  const again = runOnce(store, [tx("sig-1", 100, 1.5)], "pumpfun", decode);
  assert.equal(again.stats.stored, 0);
  assert.equal(again.stats.duplicates, 1);
  assert.equal(store.size(), 1);
});

test("trades are filtered by mint and ordered by slot", () => {
  const store = new FileEventStore(storePath());
  const other = { ...tx("sig-other", 50, 2), transaction: { message: { accountKeys: ["X"] } } };
  runOnce(
    store,
    [tx("sig-b", 200, 1.2), other, tx("sig-a", 100, 1.1)],
    "pumpfun",
    (t) => (t.signature === "sig-other" ? [{ mint: "So11111111111111111111111111111111111111112", price: 2, baseSize: 1n, quoteSize: 2n }] : decode(t)),
  );
  const trades = store.tradesFor(MINT);
  assert.equal(trades.length, 2);
  assert.equal(trades[0]?.timestamp, 1_700_000_100);
});

test("a corrupt line does not prevent the store from loading", () => {
  const path = storePath();
  const store = new FileEventStore(path);
  runOnce(store, [tx("sig-1", 100, 1.5)], "pumpfun", decode);
  const content = readFileSync(path, "utf8");
  writeFileSync(path, content + '{"torn":');
  const reloaded = new FileEventStore(path);
  assert.equal(reloaded.size(), 1);
});

test("a torn event tail does not consume the next append after reopening", (t) => {
  const path = storePath();
  t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
  const store = new FileEventStore(path);
  runOnce(store, [tx("sig-1", 100, 1.5)], "pumpfun", decode);
  writeFileSync(path, readFileSync(path, "utf8") + '{"torn":');

  const reloaded = new FileEventStore(path);
  assert.deepEqual(reloaded.all().map((event) => event.id), ["sig-1:0"]);
  assert.deepEqual(reloaded.tradesFor(MINT), store.tradesFor(MINT));
  const result = runOnce(reloaded, [tx("sig-2", 200, 1.5)], "pumpfun", decode);
  assert.equal(result.stats.stored, 1);
  assert.equal(reloaded.size(), 2);
  const persisted = new FileEventStore(path);
  assert.deepEqual(persisted.all().map((event) => event.id), ["sig-1:0", "sig-2:0"]);
  assert.deepEqual(persisted.tradesFor(MINT), reloaded.tradesFor(MINT));
});

test("a complete event without a final newline survives the next append", (t) => {
  const path = storePath();
  t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
  const store = new FileEventStore(path);
  runOnce(store, [tx("sig-1", 100, 1.5)], "pumpfun", decode);
  const unterminated = readFileSync(path, "utf8").trimEnd();
  writeFileSync(path, unterminated);

  const reloaded = new FileEventStore(path);
  assert.deepEqual(reloaded.all().map((event) => event.id), ["sig-1:0"]);
  assert.deepEqual(reloaded.tradesFor(MINT), store.tradesFor(MINT));
  assert.equal(readFileSync(path, "utf8"), unterminated);
  const result = runOnce(reloaded, [tx("sig-1", 100, 1.5), tx("sig-2", 200, 1.5)], "pumpfun", decode);
  assert.equal(result.stats.stored, 1);
  assert.equal(result.stats.duplicates, 1);
  assert.equal(reloaded.size(), 2);
  const persisted = new FileEventStore(path);
  assert.deepEqual(persisted.all().map((event) => event.id), ["sig-1:0", "sig-2:0"]);
  assert.deepEqual(persisted.tradesFor(MINT), reloaded.tradesFor(MINT));
});

test("a page is composed from stored trades", () => {
  const store = new FileEventStore(storePath());
  runOnce(store, [tx("sig-1", 100, 1.5), tx("sig-2", 160, 1.8)], "pumpfun", decode);
  const page = pageFromStore(
    store,
    MINT,
    {
      identity: { mint: MINT, symbol: "BONK", name: "Bonk", decimals: 5 },
      cost: { platformFeeBps: 95, priorityLamports: 1n, rentLamports: 2n, totalLamports: 3n },
      risks: [],
      concentration: { holders: 2, top10Bps: 0, hhi: 0 },
      flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 },
      launch: { targetLamports: 85_000_000_000n, raisedLamports: 1n, reservedReleasedBps: 0 },
      authenticity: { verified: false, warnings: [] },
    },
    1_700_001_000,
  );
  assert.equal(page.phase, "curve");
  // the two trades fall in different minute buckets, so each candle carries one trade
  assert.equal(page.candles.length, 2);
  assert.equal(page.candles[0]?.trades, 1);
});
