/** tradeFoldFor: which synthetic rows a kept fold receives, counted, never timed. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { EventEnvelope } from "@bark/stream";
import { FileEventStore, type TradeFold } from "../src/store.js";

const A = "synthetic-fold-a";
const B = "synthetic-fold-b";

function trade(slot: number, mint: string | undefined, transactionIndex?: number): EventEnvelope {
  const signature = "synthetic-fold-" + slot;
  return {
    id: signature + ":pumpfun:trade:0", signature, slot, index: 0, kind: "trade", source: "pumpfun", blockTime: slot,
    ...(mint === undefined ? {} : { mint }), ...(transactionIndex === undefined ? {} : { transactionIndex }),
    payload: { price: 1, baseSize: 1n, quoteSize: 1n },
  } as EventEnvelope;
}

function open(t: TestContext): { path: string; store: FileEventStore } {
  const dir = mkdtempSync(join(tmpdir(), "bark-trade-fold-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  return { path, store: new FileEventStore(path, { logger: { log() {} } }) };
}

class Batches implements TradeFold {
  readonly batches: number[] = [];
  readonly slots: number[] = [];
  add(rows: readonly EventEnvelope[]): void {
    this.batches.push(rows.length);
    this.slots.push(...rows.map(row => row.slot));
  }
}
const create = () => new Batches();

test("synthetic trade fold: a read after an append receives only the appended rows of its mint", t => {
  const { path, store } = open(t);
  store.append([trade(1, A), trade(2, B), trade(3, A)]);
  const first = store.tradeFoldFor(A, create);
  assert.deepEqual(first.batches, [2]);
  assert.equal(store.tradeFoldFor(A, create), first);
  assert.deepEqual(first.batches, [2], "an unchanged mint costs nothing");
  store.append([trade(4, B), trade(5, A)]);
  store.append([trade(5, A)]); // unwritten duplicate
  assert.equal(store.tradeFoldFor(A, create), first);
  assert.deepEqual(first.batches, [2, 1]);

  // Rows appended by another process reach the same fold through refresh().
  const reader = new FileEventStore(path, { logger: { log() {} } });
  const read = reader.tradeFoldFor(A, create);
  store.append([trade(6, A), trade(7, A)]);
  assert.equal(reader.tradeFoldFor(A, create), read);
  assert.deepEqual(read.batches, [3, 2]);
  assert.deepEqual(read.slots, [1, 3, 5, 6, 7]);
});

test("synthetic trade fold: a changed row starts a new fold for its mint, and joins another mint as an appended row", t => {
  const { store } = open(t);
  store.append([trade(1, A), trade(2, A), trade(3, B), trade(4, undefined)]);
  const a = store.tradeFoldFor(A, create);
  const b = store.tradeFoldFor(B, create);
  store.append([trade(1, A, 0)]); // the old row gains its transaction position
  const enriched = store.tradeFoldFor(A, create);
  assert.notEqual(enriched, a);
  assert.deepEqual(enriched.batches, [2]);
  assert.equal(store.tradeFoldFor(B, create), b);
  store.append([trade(4, B)]); // the row without a mint joins B
  assert.equal(store.tradeFoldFor(B, create), b);
  assert.deepEqual(b.slots, [3, 4]);
  assert.equal(store.tradeFoldFor(A, create), enriched);
});

test("synthetic trade fold: a corrected row leaves the fold of its old mint", t => {
  const { path, store } = open(t);
  store.append([trade(1, A), { ...trade(2, A), blockTime: -1 }]); // a malformed typed append is retained
  assert.deepEqual(store.tradeFoldFor(A, create).slots, [1, 2]);
  // A reopened writer rejects the malformed row and accepts the valid observation at the same place.
  new FileEventStore(path, { logger: { log() {} } }).append([trade(2, B)]);
  assert.deepEqual(store.tradeFoldFor(A, create).slots, [1]);
  assert.deepEqual(store.tradeFoldFor(B, create).slots, [2]);
});

test("synthetic trade fold: retained folds are bounded and unknown mints keep none", t => {
  const { store } = open(t);
  const mint = (i: number) => "synthetic-fold-mint-" + i;
  store.append(Array.from({ length: 257 }, (_, i) => trade(i + 1, mint(i))));
  const unknown = store.tradeFoldFor("synthetic-absent", create);
  assert.deepEqual(unknown.batches, []);
  assert.notEqual(store.tradeFoldFor("synthetic-absent", create), unknown);
  const folds = Array.from({ length: 256 }, (_, i) => store.tradeFoldFor(mint(i), create));
  for (let i = 0; i < 300; i += 1) store.tradeFoldFor("synthetic-absent-" + i, create);
  assert.equal(store.tradeFoldFor(mint(0), create), folds[0], "unknown mints evict nothing");
  store.tradeFoldFor(mint(256), create); // one over the bound: the least recently read goes
  assert.notEqual(store.tradeFoldFor(mint(1), create), folds[1]);
  assert.equal(store.tradeFoldFor(mint(0), create), folds[0]);
});

test("synthetic trade fold: a failed fold is not kept, and another reader gets its own", t => {
  const { store } = open(t);
  store.append([trade(1, A)]);
  let failing = true;
  const flaky = () => {
    const fold = new Batches();
    return { add(rows: readonly EventEnvelope[]) { fold.add(rows); if (failing) throw new Error("synthetic fold failure"); }, fold };
  };
  assert.throws(() => store.tradeFoldFor(A, flaky), /synthetic fold failure/);
  failing = false;
  assert.deepEqual(store.tradeFoldFor(A, flaky).fold.batches, [1]);
  assert.deepEqual(store.tradeFoldFor(A, create).batches, [1]);
});
