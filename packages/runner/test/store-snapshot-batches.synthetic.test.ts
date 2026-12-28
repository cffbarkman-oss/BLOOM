// Synthetic data. snapshotBatches() must hand over exactly what snapshot() copies: equal rows in the
// same order that share no object with the store.
import assert from "node:assert/strict";
import fs, { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { EventEnvelope } from "@bark/stream";
import { FileEventStore } from "../src/store.js";

const quiet = { log() {} };
const open = (path: string) => new FileEventStore(path, { logger: quiet });
function journal(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-snapshot-batches-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "events.synthetic.jsonl");
}
function trade(n: number, payload: unknown = { price: 1, baseSize: 10n, quoteSize: 5n, trader: "synthetic", side: "buy" }): EventEnvelope {
  const signature = "synthetic-" + n;
  return { id: signature + ":pumpfun:trade:0", signature, kind: "trade", source: "pumpfun",
    mint: "synthetic-mint-" + n % 3, slot: 1 + n, index: 0, blockTime: 1_700_000_000 + n, payload };
}
function batched(store: FileEventStore): { rows: EventEnvelope[]; clones: number } {
  const rows: EventEnvelope[] = [];
  const original = globalThis.structuredClone;
  let clones = 0;
  globalThis.structuredClone = ((value: unknown) => { clones++; return original(value); }) as typeof structuredClone;
  try { store.snapshotBatches((events) => { rows.push(...events); }); }
  finally { globalThis.structuredClone = original; }
  return { rows, clones };
}
/** Overwrites every object it can reach, so anything shared with the store shows up there. */
function scribble(value: unknown): void {
  if (typeof value !== "object" || value === null) return;
  if (value instanceof Map) { for (const inner of value.values()) scribble(inner); value.clear(); return; }
  if (value instanceof Date) { value.setTime(0); return; }
  for (const key of Object.keys(value)) {
    scribble((value as Record<string, unknown>)[key]);
    Object.defineProperty(value, key, { value: "scribbled" });
  }
}

const ownProto = Object.defineProperty({ price: 1 }, "__proto__", { value: { trader: ["nested"] }, enumerable: true, writable: true, configurable: true });
const ODD_PAYLOADS: Record<string, unknown> = {
  nested: { price: 1, evidence: { venues: ["synthetic"] } },
  "own __proto__": ownProto,
  array: [{ price: 1 }],
  map: new Map([["trader", { name: "synthetic" }]]),
  date: new Date(5),
  null: null,
  undefined: undefined,
  text: "synthetic",
  empty: {},
  "undefined field": { price: 1, trader: undefined },
};

test("synthetic: batches equal the snapshot and share no object with the store", (t) => {
  const expectedVisits: Record<number, number[]> = { 0: [], 1: [1], 255: [255], 256: [256], 257: [256, 1], 700: [256, 256, 188] };
  for (const size of [0, 1, 255, 256, 257, 700]) {
    const store = open(journal(t));
    store.append(Array.from({ length: size }, (_, n) => trade(n)));
    const before = store.all();
    const { rows, clones } = batched(store);
    assert.deepStrictEqual(rows, before);
    assert.equal(clones, 0, "flat rows need no structured clone");
    const visits: number[] = [];
    store.snapshotBatches((events) => { visits.push(events.length); });
    assert.deepStrictEqual(visits, expectedVisits[size], size + " rows: each batch stays bounded");
    scribble(rows);
    assert.deepStrictEqual(store.all(), before, "a row was shared with the store");
  }
  for (const [name, payload] of Object.entries(ODD_PAYLOADS)) {
    const store = open(journal(t));
    store.append([trade(0), { ...trade(1), payload }, trade(2)]);
    const before = store.all();
    const { rows } = batched(store);
    assert.deepStrictEqual(rows, before, name);
    assert.deepStrictEqual(Object.getOwnPropertyDescriptors(rows[1]!.payload ?? {}),
      Object.getOwnPropertyDescriptors(before[1]!.payload ?? {}), name);
    scribble(rows);
    assert.deepStrictEqual(store.all(), before, name + " was shared with the store");
  }
  // Every odd row in one batch, each between flat rows: copies must go back in their own places.
  const mixed = open(journal(t));
  mixed.append(Object.values(ODD_PAYLOADS).flatMap((payload, n) => [trade(2 * n), { ...trade(2 * n + 1), payload }]));
  assert.deepStrictEqual(batched(mixed).rows, mixed.all());
  // A typed append is not validated, so an envelope field can hold an object too.
  const store = open(journal(t));
  store.append([trade(0), { ...trade(1), pool: { synthetic: ["pool"] } as never }]);
  const before = store.all();
  const { rows } = batched(store);
  assert.deepStrictEqual(rows, before);
  scribble(rows);
  assert.deepStrictEqual(store.all(), before);
});

test("synthetic: batches follow another writer, enrichment and a stale view like snapshot()", (t) => {
  const path = journal(t);
  const reader = open(path);
  assert.deepEqual(batched(reader).rows, []);
  const { trader: _trader, ...partial } = trade(1).payload as Record<string, unknown>;
  open(path).append([trade(0), trade(1, partial)]);
  assert.deepStrictEqual(batched(reader).rows, [trade(0), trade(1, partial)]);
  open(path).append([trade(1)]);
  assert.deepStrictEqual(batched(reader).rows, [trade(0), trade(1)]);
  truncateSync(path, 10);
  assert.deepStrictEqual(batched(reader).rows, [trade(0), trade(1)]);
  assert.equal(reader.healthState(), "stale-unknown");
});

test("synthetic: a visit that changes the view fails instead of mixing two points in time", (t) => {
  const { side: _side, ...partial } = trade(400).payload as Record<string, unknown>;
  const changes: Record<string, (store: FileEventStore, path: string) => void> = {
    append: (store) => { store.append([trade(900)]); },
    "enrichment in place": (store) => { store.append([trade(400)]); },
    "other writer": (store, path) => { open(path).append([trade(900)]); store.size(); },
    "view goes stale": (store, path) => { truncateSync(path, 10); store.size(); },
  };
  for (const [name, change] of Object.entries(changes)) {
    const path = journal(t);
    open(path).append(Array.from({ length: 500 }, (_, n) => trade(n, n === 400 ? partial : undefined)));
    const store = open(path);
    let visits = 0;
    assert.throws(() => store.snapshotBatches(() => { visits++; change(store, path); }),
      /event store changed during a batched read/, name);
    assert.equal(visits, 1, name);
  }
});

test("synthetic: a view change is caught even when failed file checks leave the stamp and stale state as they were", (t) => {
  // The read starts stale because the file check fails. The check then works until the visit has
  // written, and fails again: same stamp, stale as before, but another view or another row count.
  const cases: Record<string, { tail: string; write: EventEnvelope[]; rows: number }> = {
    "row count": { tail: "", write: [trade(900)], rows: 301 },
    // Another writer also changed a stored row, so recovery has to build a new view of the same length.
    "view replaced by recovery of a torn row": { tail: '{"synthetic":true', write: [], rows: 300 },
  };
  const patched = fs as { statSync: typeof fs.statSync };
  const original = fs.statSync;
  t.after(() => { patched.statSync = original; syncBuiltinESMExports(); });
  for (const [name, { tail, write, rows }] of Object.entries(cases)) {
    const path = journal(t);
    open(path).append(Array.from({ length: 300 }, (_, n) => trade(n)));
    appendFileSync(path, tail);
    const store = open(path);
    const size = statSync(path).size;
    let fails = (_size: number): boolean => true;
    patched.statSync = ((...args: Parameters<typeof fs.statSync>) => {
      const result = original(...args);
      if (args[0] === path && fails(Number(result!.size))) throw new Error("synthetic file check failure");
      return result;
    }) as typeof fs.statSync;
    syncBuiltinESMExports();
    let visits = 0;
    assert.throws(() => store.snapshotBatches(() => {
      visits++;
      fails = (now) => now > size;
      if (tail !== "") writeFileSync(path, readFileSync(path, "utf8").replace('"synthetic-mint-1"', '"synthetic-mint-7"'));
      store.append(write);
    }), /event store changed during a batched read/, name);
    assert.equal(visits, 1, name);
    patched.statSync = original;
    syncBuiltinESMExports();
    assert.equal(store.all().length, rows, name);
  }
});

test("synthetic: an in-place enrichment is caught even when failed file checks leave the stamp and stale state as they were", (t) => {
  // Rows 0 and 290 lack their side. The read starts stale because the file check fails. The check then
  // works until the visit has written both enrichments, and fails again afterwards: same view, same row
  // count, same stamp and stale as before, but two stored rows changed in place.
  const { side: _side, ...partial } = trade(0).payload as Record<string, unknown>;
  const path = journal(t);
  open(path).append(Array.from({ length: 300 }, (_, n) => trade(n, n === 0 || n === 290 ? partial : undefined)));
  const store = open(path);
  const size = statSync(path).size;
  const patched = fs as { statSync: typeof fs.statSync };
  const original = fs.statSync;
  t.after(() => { patched.statSync = original; syncBuiltinESMExports(); });
  let fails = (_size: number): boolean => true;
  patched.statSync = ((...args: Parameters<typeof fs.statSync>) => {
    const result = original(...args);
    if (args[0] === path && fails(Number(result!.size))) throw new Error("synthetic file check failure");
    return result;
  }) as typeof fs.statSync;
  syncBuiltinESMExports();
  let visits = 0;
  assert.throws(() => store.snapshotBatches(() => {
    visits++;
    fails = (now) => now > size;
    store.append([trade(0), trade(290)]);
  }), /event store changed during a batched read/);
  assert.equal(visits, 1);
  patched.statSync = original;
  syncBuiltinESMExports();
  assert.equal(store.all().length, 300);
  assert.deepStrictEqual(store.all()[290], trade(290), "the enrichment itself was stored");
});
