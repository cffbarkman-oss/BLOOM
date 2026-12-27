/** GET /tokens/:mint/metrics keeps a running result between requests. Every body must be the bytes
 * that deriveTokenMetrics over a full snapshot gives, whatever happened to the journal in between.
 * Nothing is kept below 256 trades, so each journal starts with one mint above and one below.
 * All events are synthetic. */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs, { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { deriveTokenMetrics, TokenMetricsFold } from "@bark/market-intel";
import { FileEventStore } from "@bark/runner";
import type { EventEnvelope } from "@bark/stream";
import { createServer } from "../src/server.js";

const MINTS = ["synthetic-metrics-a", "synthetic-metrics-b", "synthetic-metrics-absent"];
const logger = { log() {} };

function reader(store: FileEventStore): (mint: string) => { body: string; stale: boolean } {
  let now = 1_700_000_000;
  const server = createServer({ store, now: () => (now += 60), logger });
  return mint => {
    let result: { body: string; stale: boolean } | undefined;
    let headers: Record<string, unknown> = {};
    const response = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(status: number, sent: Record<string, unknown>) {
        assert.equal(status, 200);
        headers = sent;
        response.headersSent = true;
      },
      end(body: string) {
        result = { body, stale: headers["x-bark-history-stale"] === "true" };
        response.emit("finish");
        response.emit("close");
      },
      destroy() { response.emit("close"); },
    });
    server.emit("request", { method: "GET", url: "/tokens/" + mint + "/metrics", headers: {} }, response);
    assert.ok(result);
    return result;
  };
}

function check(store: FileEventStore, read: ReturnType<typeof reader>, stale: boolean, at: string): void {
  for (const mint of MINTS) {
    const expected = JSON.stringify(deriveTokenMetrics([...store.snapshot()], mint),
      (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value);
    assert.deepEqual(read(mint), { body: expected, stale }, at + ", " + mint);
  }
}

function journal(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-metrics-fold-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "events.synthetic.jsonl");
}

function trade(i: number, slot: number, mint: string | undefined, transactionIndex: number | undefined, payload: unknown): EventEnvelope {
  const signature = "synthetic-metrics-" + i;
  return {
    id: signature + ":pumpfun:trade:0", signature, slot, index: 0, kind: "trade", source: "pumpfun", blockTime: slot,
    ...(mint === undefined ? {} : { mint }), ...(transactionIndex === undefined ? {} : { transactionIndex }), payload,
  } as EventEnvelope;
}

test("synthetic metrics bodies equal a full derivation after any mix of appends, late rows, enrichment and reopening", t => {
  for (let seed = 1; seed <= 2; seed += 1) {
    let state = seed;
    const pick = (below: number) => (state = (state * 48271) % 2147483647) % below;
    const path = journal(t);
    let writer = new FileEventStore(path, { logger });
    let readWriter = reader(writer);
    const other = new FileEventStore(path, { logger });
    const readOther = reader(other);
    const incomplete: EventEnvelope[] = [];
    let next = 0;
    const fresh = (): EventEnvelope => {
      const i = next++;
      const event = trade(i, 1_000 + Math.floor(i / 2) - (pick(4) === 0 ? pick(200) : 0),
        pick(12) === 0 ? undefined : MINTS[pick(2)], pick(6) === 0 ? undefined : i,
        pick(25) === 0 ? null : {
          price: pick(20) === 0 ? null : (1 + pick(30)) / 7, baseSize: BigInt(1 + pick(5)), quoteSize: BigInt(1 + pick(99)),
          ...(pick(20) === 0 ? { quoteMint: "unknown" } : { quoteMint: "synthetic-quote", quoteDecimals: 6 }),
          ...(pick(20) === 0 ? {} : { trader: "synthetic-trader-" + pick(9), side: pick(5) < 3 ? "buy" : "sell" }),
        });
      if (event.mint === undefined || event.transactionIndex === undefined) incomplete.push(event);
      return event;
    };
    while (writer.tradeCountFor(MINTS[0]!) < 256) writer.append([{ ...fresh(), mint: MINTS[0]! }]);
    for (let step = 0; step < 50; step += 1) {
      const kind = pick(8);
      if (kind === 0 && incomplete.length > 0) {
        const [old] = incomplete.splice(pick(incomplete.length), 1);
        writer.append([{ ...old!, mint: old!.mint ?? MINTS[pick(2)]!, transactionIndex: old!.transactionIndex ?? pick(500) }]);
      } else if (kind === 1 && next > 0) {
        const known = writer.snapshot()[pick(next)]!;
        writer.append([known, { ...known, slot: known.slot + 1 }]); // a duplicate, then a conflict
      } else if (kind === 2) {
        writer = new FileEventStore(path, { logger });
        readWriter = reader(writer);
      } else {
        writer.append(Array.from({ length: 1 + pick(5) }, fresh));
      }
      check(writer, readWriter, false, "seed " + seed + " step " + step + " writer");
      if (pick(2) === 0) check(other, readOther, false, "seed " + seed + " step " + step + " other process");
    }
  }
});

test("synthetic metrics bodies equal a full derivation while stale, after a failed append and after recovery", t => {
  const path = journal(t);
  const payload = { price: 1, baseSize: 5n, quoteSize: 7n, quoteMint: "synthetic-quote", quoteDecimals: 6, trader: "synthetic-trader", side: "buy" };
  const row = (i: number) => trade(i, 10 + i, MINTS[0], 0, payload);
  const writer = new FileEventStore(path, { logger });
  const readWriter = reader(writer);
  const first = Array.from({ length: 300 }, (_, i) => row(i + 10));
  writer.append(first);
  check(writer, readWriter, false, "before");

  const append = fs.appendFileSync;
  const mocked = t.mock.method(fs, "appendFileSync", ((file, data, options) => {
    // One complete row reaches the disk, but the append is never acknowledged.
    append(file, String(data).slice(0, String(data).indexOf("\n") + 5), options);
    throw new Error("synthetic partial append");
  }) as typeof fs.appendFileSync);
  syncBuiltinESMExports();
  try {
    assert.throws(() => writer.append([row(3), row(4)]), /synthetic partial append/);
    assert.equal(JSON.parse(readWriter(MINTS[0]!).body).trades, 300, "an unacknowledged row is not counted");
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  writer.append([row(3), row(4)]);
  check(writer, readWriter, false, "recovered");
  assert.equal(JSON.parse(readWriter(MINTS[0]!).body).trades, 302);

  const other = new FileEventStore(path, { logger });
  const readOther = reader(other);
  check(other, readOther, false, "other process");
  const before = readOther(MINTS[0]!).body;
  appendFileSync(path, '{"synthetic": true');
  check(other, readOther, true, "torn tail");
  assert.equal(readOther(MINTS[0]!).body, before, "the retained facts are unchanged");
  appendFileSync(path, "}\n");
  check(other, readOther, false, "healed tail");
});

test("synthetic metrics bodies follow a stored row that changed without any write", t => {
  const store = new FileEventStore(journal(t), { logger });
  const read = reader(store);
  store.append(Array.from({ length: 300 }, (_, i) => trade(i, 10 + i, MINTS[0], 0, {
    price: 1 + i, baseSize: 5n, quoteSize: 7n, quoteMint: "synthetic-quote", quoteDecimals: 6, trader: "synthetic-" + i, side: "buy" })));
  check(store, read, false, "before");
  const before = read(MINTS[0]!).body;
  // Reach behind the store on purpose: a kept result must never outlive the rows it was made from.
  const rows = (store as unknown as { view: { tradesByMint: Map<string, EventEnvelope[]> } }).view.tradesByMint.get(MINTS[0]!)!;
  rows[5]!.payload = { ...(rows[5]!.payload as object), price: 9_999, baseSize: 900n };
  check(store, read, false, "after");
  assert.notEqual(read(MINTS[0]!).body, before);
});

const plain = (i: number, mint = MINTS[0]) => trade(i, 10 + i, mint, 0, {
  price: 1 + i, baseSize: 5n, quoteSize: 7n, quoteMint: "synthetic-quote", quoteDecimals: 6, trader: "synthetic-" + i, side: "buy" });

test("synthetic metrics requests reuse one fold: an appended trade is the only one added again", t => {
  const store = new FileEventStore(journal(t), { logger });
  const read = reader(store);
  store.append([...Array.from({ length: 300 }, (_, i) => plain(i)), plain(1_000, MINTS[1])]);
  const add = t.mock.method(TokenMetricsFold.prototype, "add");
  const copies = t.mock.method(store, "tradeSnapshotFor");
  const added = () => add.mock.calls.map(call => call.arguments[0].length);

  const first = read(MINTS[0]!).body;
  assert.deepEqual(added(), [300]);
  assert.equal(read(MINTS[0]!).body, first);
  store.append([plain(1_001, MINTS[1])]);
  assert.equal(read(MINTS[0]!).body, first);
  assert.deepEqual(added(), [300], "nothing new in this mint, nothing added");
  store.append([plain(300)]);
  assert.equal(JSON.parse(read(MINTS[0]!).body).trades, 301);
  assert.deepEqual(added(), [300, 1], "one appended trade is one more contribution");
  assert.equal(new Set(add.mock.calls.map(call => call.this)).size, 1, "all in the same fold");
  read(MINTS[1]!);
  assert.deepEqual(added(), [300, 1], "a small mint uses no fold");
  assert.equal(copies.mock.callCount(), 0, "and no request copies a mint's trades through a second store read");
  add.mock.restore();
  check(store, read, false, "after");
});

test("synthetic metrics requests read an unfinished journal twice, whatever the size of the mint", t => {
  const path = journal(t);
  new FileEventStore(path, { logger }).append([...Array.from({ length: 300 }, (_, i) => plain(i)), plain(1_000, MINTS[1])]);
  const store = new FileEventStore(path, { logger });
  const read = reader(store);
  appendFileSync(path, '{"synthetic": true'); // never accepted, so every refresh reads the whole file
  const opened = t.mock.method(fs, "openSync");
  syncBuiltinESMExports();
  try {
    for (const mint of MINTS) {
      opened.mock.resetCalls();
      assert.equal(read(mint).stale, true);
      // Once for the trades, once for the stale marker: as many as before folds existed.
      assert.equal(opened.mock.calls.filter(call => call.arguments[0] === path).length, 2, mint);
    }
  } finally {
    opened.mock.restore();
    syncBuiltinESMExports();
  }
});
