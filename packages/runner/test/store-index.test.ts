import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileEventStore } from "../src/store.js";
import type { EventEnvelope } from "@bark/stream";

const MINT_A = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINT_B = "So11111111111111111111111111111111111111112";

function path(): string {
  return join(mkdtempSync(join(tmpdir(), "bark-store-")), "events.jsonl");
}

function trade(id: string, mint: string, slot: number, index: number): EventEnvelope {
  return {
    id,
    kind: "trade",
    source: "pumpfun",
    mint,
    slot,
    index,
    blockTime: 1_700_000_000 + slot,
    payload: { price: 1, baseSize: 10n, quoteSize: 10n },
  } as EventEnvelope;
}

test("trades are indexed by mint and returned oldest first", () => {
  const store = new FileEventStore(path());
  store.append([trade("b", MINT_A, 2, 0), trade("a", MINT_A, 1, 0), trade("c", MINT_B, 3, 0)]);

  assert.equal(store.tradeCountFor(MINT_A), 2);
  assert.equal(store.tradeCountFor(MINT_B), 1);
  assert.deepEqual(
    store.tradesFor(MINT_A).map((t) => t.timestamp),
    [1_700_000_001, 1_700_000_002],
  );
});

test("the index is rebuilt from the file on reload", () => {
  const file = path();
  const first = new FileEventStore(file);
  first.append([trade("a", MINT_A, 1, 0)]);
  const reloaded = new FileEventStore(file);
  assert.equal(reloaded.tradeCountFor(MINT_A), 1);
  assert.equal(reloaded.tradesFor(MINT_A).length, 1);
});

test("duplicates are counted and never indexed twice", () => {
  const store = new FileEventStore(path());
  store.append([trade("a", MINT_A, 1, 0)]);
  const again = store.append([trade("a", MINT_A, 1, 0)]);
  assert.equal(again.added, 0);
  assert.equal(again.duplicates, 1);
  assert.equal(store.tradeCountFor(MINT_A), 1);
});

test("snapshot reflects appends without copying, and all() still copies", () => {
  const store = new FileEventStore(path());
  store.append([trade("a", MINT_A, 1, 0)]);
  const snapshot = store.snapshot();
  assert.equal(snapshot.length, 1);
  const copy = store.all();
  copy.push(trade("b", MINT_A, 2, 0));
  assert.equal(store.size(), 1, "all() hands out a copy");
  assert.equal(store.snapshot().length, 1);
});

test("lastEvent is the most recent without a copy", () => {
  const store = new FileEventStore(path());
  assert.equal(store.lastEvent(), undefined);
  store.append([trade("a", MINT_A, 1, 0), trade("b", MINT_A, 2, 0)]);
  assert.equal(store.lastEvent()?.id, "b");
});

test("non-trade events are not in the mint index", () => {
  const store = new FileEventStore(path());
  store.append([
    { id: "g", kind: "graduation", source: "pumpfun", mint: MINT_A, slot: 1, index: 0, blockTime: 1, payload: {} } as EventEnvelope,
    trade("t", MINT_A, 2, 0),
  ]);
  assert.equal(store.size(), 2);
  assert.equal(store.tradeCountFor(MINT_A), 1);
});
