/** tradeFoldFor: which synthetic rows a kept fold receives, counted, never timed. A mint needs
 * 256 trades before anything is kept. */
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
const MIN = 256;
/** MIN synthetic trades of one mint, slots from `from`. */
const many = (mint: string, from: number) => Array.from({ length: MIN }, (_, i) => trade(from + i, mint));
const read = (store: FileEventStore, mint: string): Batches => {
  const { fold } = store.tradeFoldFor(mint, create);
  assert.ok(fold);
  return fold;
};

test("synthetic trade fold: a read after an append receives only the appended rows of its mint", t => {
  const { path, store } = open(t);
  store.append([...many(A, 1), trade(1_000, B)]);
  const first = read(store, A);
  assert.deepEqual(first.batches, [MIN]);
  assert.equal(read(store, A), first);
  assert.deepEqual(first.batches, [MIN], "an unchanged mint adds nothing");
  store.append([trade(1_001, B), trade(1_002, A)]);
  store.append([trade(1_002, A)]); // unwritten duplicate
  assert.equal(read(store, A), first);
  assert.deepEqual(first.batches, [MIN, 1]);

  // Rows appended by another process reach the same fold through refresh().
  const reader = new FileEventStore(path, { logger: { log() {} } });
  const other = read(reader, A);
  store.append([trade(1_003, A), trade(1_004, A)]);
  assert.equal(read(reader, A), other);
  assert.deepEqual(other.batches, [MIN + 1, 2]);
  assert.deepEqual(other.slots.slice(-3), [1_002, 1_003, 1_004]);
});

test("synthetic trade fold: an accepted change of an old row starts a new fold, here and in another process", t => {
  const { path, store } = open(t);
  store.append([...many(A, 1), ...many(B, 1_000), trade(5_000, undefined)]);
  const other = new FileEventStore(path, { logger: { log() {} } });
  const a = read(store, A);
  const b = read(store, B);
  const otherA = read(other, A);
  store.append([trade(1, A, 0)]); // only the transaction position is new; the payload is equal
  assert.notEqual(read(store, A), a);
  assert.deepEqual(read(store, A).batches, [MIN]);
  assert.notEqual(read(other, A), otherA);
  assert.equal(read(store, B), b, "other mints keep theirs");
  store.append([trade(5_000, B)]); // the row without a mint joins B
  assert.equal(read(store, B), b);
  assert.deepEqual(b.batches, [MIN, 1]);
});

test("synthetic trade fold: any change of a stored row that no write path announced is found on the next read", t => {
  const changes: Record<string, (rows: EventEnvelope[]) => void> = {
    "payload replaced": rows => { rows[7]!.payload = { ...(rows[7]!.payload as object) }; },
    "block time": rows => { rows[7]!.blockTime += 1; },
    "slot": rows => { rows[7]!.slot += 1; },
    "transaction position": rows => { rows[7]!.transactionIndex = 3; },
    "mint": rows => { rows[7]!.mint = B; },
    "kind": rows => { rows[7]!.kind = "launch"; },
    "row replaced by an equal one": rows => { rows[7] = { ...rows[7]! }; },
    "row removed": rows => { rows.splice(7, 1); },
    "last row removed": rows => { rows.pop(); },
  };
  for (const [name, change] of Object.entries(changes)) {
    const { store } = open(t);
    store.append([...many(A, 1), trade(MIN + 1, A)]);
    const before = read(store, A);
    // Reach behind the store on purpose: this is the mistake the check exists for.
    const rows = (store as unknown as { view: { tradesByMint: Map<string, EventEnvelope[]> } }).view.tradesByMint.get(A)!;
    change(rows);
    const after = read(store, A);
    assert.notEqual(after, before, name);
    assert.deepEqual(after.batches, [rows.length], name + ": every row is read again");
  }
});

test("synthetic trade fold: a corrected row leaves the fold of its old mint", t => {
  const { path, store } = open(t);
  store.append([...many(A, 1), { ...trade(1_000, A), blockTime: -1 }]); // a malformed typed append is retained
  assert.equal(read(store, A).slots.at(-1), 1_000);
  // A reopened writer rejects the malformed row and accepts the valid observation at the same place.
  new FileEventStore(path, { logger: { log() {} } }).append([trade(1_000, B)]);
  assert.deepEqual(read(store, A).batches, [MIN]);
  assert.equal(read(store, A).slots.at(-1), MIN);
});

test("synthetic trade fold: a mint that drops below the threshold loses its kept fold", t => {
  const { path, store } = open(t);
  store.append([...many(A, 1).slice(1), { ...trade(1_000, A), blockTime: -1 }]);
  const before = read(store, A);
  const kept = () => (store as unknown as { view: { tradeFolds: Map<string, unknown> } }).view.tradeFolds.size;
  assert.equal(kept(), 1);
  new FileEventStore(path, { logger: { log() {} } }).append([trade(1_000, B)]);
  assert.equal(store.tradeFoldFor(A, create).trades?.length, MIN - 1);
  assert.equal(kept(), 0, "the obsolete fold and its rows are gone");
  store.append([trade(1_001, A)]);
  assert.notEqual(read(store, A), before);
});

test("synthetic trade fold: nothing a fold does to its rows reaches the store or another reader", t => {
  const { store } = open(t);
  const nested = (slot: number) => ({ ...trade(slot, A),
    payload: { price: 1, baseSize: 1n, quoteSize: 1n, synthetic: { list: [{ value: 1 }] } } }) as EventEnvelope;
  store.append([...many(A, 1), nested(1_000)]);
  const stored = store.snapshot();
  const received: EventEnvelope[] = [];
  const hostile = () => ({
    add(rows: readonly EventEnvelope[]) {
      received.push(...rows);
      for (const row of rows) {
        const payload = row.payload as { price: number; synthetic?: { list: { value: number }[] } };
        payload.price = 321;
        if (payload.synthetic !== undefined) {
          payload.synthetic.list[0]!.value = 321;
          payload.synthetic.list.push({ value: 321 });
        }
        row.blockTime = 321;
        row.mint = B;
      }
      (rows as EventEnvelope[]).length = 0;
    },
  });
  const { fold } = store.tradeFoldFor(A, hostile);
  assert.equal(received.length, MIN + 1);
  assert.deepEqual(store.snapshot(), stored);
  assert.equal(store.tradeFoldFor(A, hostile).fold, fold, "its own edits do not look like a changed row");
  (received[7]!.payload as { price: number }).price = 654; // a retained row, edited between two reads
  store.append([trade(1_001, A)]);
  assert.equal(store.tradeFoldFor(A, hostile).fold, fold);
  assert.equal(received.length, MIN + 2, "only the appended row is handed over");
  assert.deepEqual(store.snapshot(), [...stored, trade(1_001, A)]);

  const seen: EventEnvelope[] = [];
  store.tradeFoldFor(A, () => ({ add(rows: readonly EventEnvelope[]) { seen.push(...rows); } }));
  assert.deepEqual(seen, store.tradeSnapshotFor(A), "another reader gets the stored values");
});

test("synthetic trade fold: small and unknown mints keep nothing, and retained folds are bounded", t => {
  const { store } = open(t);
  const mint = (i: number) => "synthetic-fold-mint-" + i;
  const kept = () => (store as unknown as { view: { tradeFolds: Map<string, unknown> } }).view.tradeFolds.size;
  store.append(Array.from({ length: 65 }, (_, i) => many(mint(i), 1 + i * MIN)).flat());
  store.append(many(A, 100_000).slice(1));
  const small = store.tradeFoldFor(A, create);
  assert.equal(small.fold, undefined);
  assert.deepEqual(small.trades, store.tradeSnapshotFor(A), "a small mint gives its trades instead");
  (small.trades![0]!.payload as { price: number }).price = 321;
  assert.equal((store.tradeSnapshotFor(A)[0]!.payload as { price: number }).price, 1, "and they are copies");
  assert.deepEqual(store.tradeFoldFor("synthetic-absent", create), { trades: [] });
  assert.equal(kept(), 0);
  store.append([trade(200_000, A)]);
  assert.deepEqual(read(store, A).batches, [MIN], "the last missing trade makes it worth keeping");
  const folds = Array.from({ length: 64 }, (_, i) => read(store, mint(i)));
  assert.equal(kept(), 64);
  assert.equal(read(store, mint(0)), folds[0]);
  read(store, mint(64)); // one over the bound: the least recently read goes
  assert.equal(kept(), 64);
  assert.equal(read(store, mint(0)), folds[0]);
  assert.notEqual(read(store, mint(1)), folds[1]);
});

test("synthetic trade fold: a failed fold is not kept, and another reader gets its own", t => {
  const { store } = open(t);
  store.append(many(A, 1));
  let failing = true;
  const flaky = () => {
    const fold = new Batches();
    return { add(rows: readonly EventEnvelope[]) { fold.add(rows); if (failing) throw new Error("synthetic fold failure"); }, fold };
  };
  assert.throws(() => store.tradeFoldFor(A, flaky), /synthetic fold failure/);
  failing = false;
  assert.deepEqual(store.tradeFoldFor(A, flaky).fold?.fold.batches, [MIN]);
  assert.deepEqual(read(store, A).batches, [MIN]);
});
