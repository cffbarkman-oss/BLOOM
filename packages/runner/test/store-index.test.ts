import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { FileEventStore } from "../src/store.js";
import type { EventEnvelope } from "@bark/stream";
import { buildCandles } from "@bark/chart";

const MINT_A = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINT_B = "So11111111111111111111111111111111111111112";

function path(): string {
  return join(mkdtempSync(join(tmpdir(), "bark-store-")), "events.jsonl");
}

function trade(id: string, mint: string, slot: number, index: number): EventEnvelope {
  const signature = id.split(":")[0]!;
  return {
    id: id.includes(":") ? id : signature + ":pumpfun:trade:" + index,
    signature,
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

test("stored trades and candles follow transaction position before event ordinal within a slot", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const store = new FileEventStore(file);
  const event = (signature: string, transactionIndex: number, index: number, price: number) => ({
    ...trade(signature + ":" + index, MINT_A, 2, index),
    signature,
    transactionIndex,
    payload: { price, baseSize: 10n, quoteSize: 10n },
  });
  const earlier = [event("z-earlier", 3, 0, 1), event("z-earlier", 3, 1, 2)];
  const later = [event("a-later", 10, 0, 3), event("a-later", 10, 1, 4)];
  // Backfilled trades can arrive after live trades from the same slot.
  store.append(later);
  store.append(earlier);

  for (const reader of [store, new FileEventStore(file)]) {
    const trades = reader.tradesFor(MINT_A);
    assert.deepEqual(trades.map((trade) => trade.price), [1, 2, 3, 4]);
    const candles = buildCandles(trades, "1m");
    assert.equal(candles.length, 1);
    assert.equal(candles[0]?.open, 1);
    assert.equal(candles[0]?.close, 4);
    assert.equal(candles[0]?.volumeBase, 40n);
  }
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

test("reload deduplicates repeated JSONL rows by canonical id and retains the first published id", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const first = { ...trade("sig:0", MINT_A, 1, 0), signature: "sig" };
  const qualified = { ...first, id: "sig:pumpfun:trade:0" };
  const otherVenue = { ...first, source: "pumpswap" as const, mint: MINT_B };
  const content = [first, first, qualified, otherVenue].map((event) =>
    JSON.stringify(event, (_key, value) => typeof value === "bigint" ? value.toString() : value) + "\n"
  ).join("");
  writeFileSync(file, content);
  const warning = t.mock.method(process, "emitWarning", () => {});

  const reloaded = new FileEventStore(file);
  assert.equal(reloaded.size(), 2);
  assert.deepEqual(reloaded.all(), [first, otherVenue]);
  assert.deepEqual(reloaded.snapshot(), [first, otherVenue]);
  assert.equal(reloaded.tradeCountFor(MINT_A), 1);
  assert.equal(reloaded.tradeCountFor(MINT_B), 1);
  assert.deepEqual(reloaded.append([qualified, otherVenue]), { added: 0, duplicates: 2 });
  assert.equal(readFileSync(file, "utf8"), content, "reload must not rewrite the file");
  assert.equal(warning.mock.callCount(), 0, "identical legacy and qualified rows do not conflict");
});

test("reload keeps the first event and reports conflicting persisted duplicates", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const first = { ...trade("sig:0", MINT_A, 1, 0), signature: "sig" };
  const conflict = { ...first, id: "sig:pumpfun:trade:0", mint: MINT_B,
    payload: { price: 2, baseSize: 20n, quoteSize: 40n } };
  const content = [first, conflict].map((event) =>
    JSON.stringify(event, (_key, value) => typeof value === "bigint" ? value.toString() : value) + "\n"
  ).join("");
  writeFileSync(file, content);
  const warning = t.mock.method(process, "emitWarning", () => {});

  const reloaded = new FileEventStore(file);
  assert.deepEqual(reloaded.all(), [first]);
  assert.deepEqual(reloaded.lastEvent(), first);
  assert.equal(reloaded.tradeCountFor(MINT_A), 1);
  assert.equal(reloaded.tradeCountFor(MINT_B), 0);
  assert.equal(readFileSync(file, "utf8"), content);
  assert.equal(warning.mock.callCount(), 1);
  assert.match(String(warning.mock.calls[0]?.arguments[0]), /conflicting persisted duplicate/);
});

test("reload does not double-count trades persisted by overlapping store instances", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const first = new FileEventStore(file);
  const second = new FileEventStore(file);
  const event = { ...trade("sig:pumpfun:trade:0", MINT_A, 1, 0), signature: "sig" };
  assert.deepEqual(first.append([event]), { added: 1, duplicates: 0 });
  assert.deepEqual(second.append([event]), { added: 1, duplicates: 0 });

  const reloaded = new FileEventStore(file);
  assert.equal(reloaded.size(), 1);
  assert.equal(reloaded.tradeCountFor(MINT_A), 1);
  assert.deepEqual(reloaded.all(), [event]);
  assert.deepEqual(reloaded.tradesFor(MINT_A), first.tradesFor(MINT_A));
  assert.equal(buildCandles(reloaded.tradesFor(MINT_A), "1m")[0]?.volumeBase, 10n);
  assert.deepEqual(reloaded.append([event]), { added: 0, duplicates: 1 });
});

test("a failed append can be retried without losing events or double-counting duplicates", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const store = new FileEventStore(file);
  const first = trade("a", MINT_A, 1, 0);
  const second = trade("b", MINT_B, 2, 0);
  const batch = [first, first, second];

  mkdirSync(file);
  assert.throws(() => store.append(batch), { code: "EISDIR" });
  assert.equal(store.size(), 0);
  assert.equal(store.tradeCountFor(MINT_A), 0);
  assert.equal(store.tradeCountFor(MINT_B), 0);
  rmdirSync(file);

  assert.deepEqual(store.append(batch), { added: 2, duplicates: 1 });
  assert.deepEqual(store.append(batch), { added: 0, duplicates: 3 });
  assert.deepEqual(store.all(), [first, second]);
  assert.equal(store.tradeCountFor(MINT_A), 1);
  assert.equal(store.tradeCountFor(MINT_B), 1);
  const reloaded = new FileEventStore(file);
  assert.deepEqual(reloaded.all(), [first, second]);
  assert.equal(reloaded.tradeCountFor(MINT_A), 1);
  assert.equal(reloaded.tradeCountFor(MINT_B), 1);
});

test("retry reconciles complete records from a partial append and writes the remaining events", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const store = new FileEventStore(file);
  const previous = trade("before", MINT_A, 1, 0);
  const first = trade("a", MINT_A, 2, 0);
  const second = trade("b", MINT_B, 3, 0);
  const batch = [previous, first, second];
  store.append([previous]);

  const append = fs.appendFileSync;
  const failure = new Error("simulated partial append");
  const partialAppend: typeof fs.appendFileSync = (path, data, options) => {
    assert.equal(path, file);
    assert.ok(typeof data === "string");
    // Persist the first complete record and only the start of the next one.
    append(path, data.slice(0, data.indexOf("\n") + 5), options);
    throw failure;
  };
  const mocked = t.mock.method(fs, "appendFileSync", partialAppend);
  syncBuiltinESMExports();
  try {
    assert.throws(() => store.append(batch), failure);
    assert.deepEqual(store.all(), [previous]);
    assert.equal(store.tradeCountFor(MINT_A), 1);
    assert.equal(store.tradeCountFor(MINT_B), 0);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }

  assert.deepEqual(store.append(batch), { added: 1, duplicates: 2 });
  assert.deepEqual(store.append(batch), { added: 0, duplicates: 3 });
  assert.deepEqual(store.all(), batch);
  assert.equal(store.tradeCountFor(MINT_A), 2);
  assert.equal(store.tradeCountFor(MINT_B), 1);
  const reloaded = new FileEventStore(file);
  assert.deepEqual(reloaded.all(), batch);
  assert.equal(reloaded.tradeCountFor(MINT_A), 2);
  assert.equal(reloaded.tradeCountFor(MINT_B), 1);
});

test("snapshot reads current appends, and all() hands out a separate array", () => {
  const store = new FileEventStore(path());
  store.append([trade("a", MINT_A, 1, 0)]);
  const snapshot = store.snapshot();
  assert.equal(snapshot.length, 1);
  const copy = store.all();
  copy.push(trade("b", MINT_A, 2, 0));
  assert.equal(store.size(), 1, "all() hands out a copy");
  assert.equal(store.snapshot().length, 1);
});

test("lastEvent is the most recent without copying the array", () => {
  const store = new FileEventStore(path());
  assert.equal(store.lastEvent(), undefined);
  store.append([trade("a", MINT_A, 1, 0), trade("b", MINT_A, 2, 0)]);
  assert.equal(store.lastEvent()?.id, "b:pumpfun:trade:0");
});

test("non-trade events are not in the mint index", () => {
  const store = new FileEventStore(path());
  store.append([
    { id: "g:pumpfun:graduation:0", signature: "g", kind: "graduation", source: "pumpfun", mint: MINT_A, slot: 1, index: 0, blockTime: 1, payload: {} },
    trade("t", MINT_A, 2, 0),
  ]);
  assert.equal(store.size(), 2);
  assert.equal(store.tradeCountFor(MINT_A), 1);
});

test("AUD-156 stored records and query snapshots independently own their event data", (t) => {
  const file = path();
  t.after(() => rmSync(dirname(file), { recursive: true, force: true }));
  const event = {
    ...trade("snapshot", MINT_A, 1, 0),
    payload: { price: 1, baseSize: 10n, quoteSize: 10n, evidence: { venues: ["sample"] } },
  };
  const store = new FileEventStore(file);
  store.append([event]);
  const persisted = structuredClone(event);
  // The caller can continue working with its own draft observation after append.
  event.payload.evidence.venues.push("another-sample");

  for (const reader of [store, new FileEventStore(file)]) {
    const all = reader.all();
    const snapshot = reader.snapshot();
    const recent = reader.lastEvent()!;
    assert.deepEqual(all, [persisted]);
    assert.deepEqual(snapshot, all);
    assert.deepEqual(recent, persisted);
    assert.notEqual(all[0], event);
    assert.notEqual(snapshot[0], all[0]);
    assert.notEqual(recent, snapshot[0]);
    assert.notEqual(recent.payload, event.payload);
    assert.notEqual((recent.payload as typeof event.payload).evidence, event.payload.evidence);
    (recent.payload as typeof event.payload).evidence.venues.push("local-note");
    assert.deepEqual(reader.all(), [persisted]);
    assert.equal(reader.tradeCountFor(MINT_A), 1);
    assert.equal(reader.tradesFor(MINT_A)[0]?.baseSize, 10n);
  }
});
