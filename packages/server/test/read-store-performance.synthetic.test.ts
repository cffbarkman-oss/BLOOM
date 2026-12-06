import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs, { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { deriveTokenMetrics } from "@bark/market-intel";
import { FileEventStore } from "@bark/runner";
import type { EventEnvelope } from "@bark/stream";
import { createServer } from "../src/server.js";

const A = "synthetic-observations-a";
const B = "synthetic-observations-b";
const C = "synthetic-observations-c";
const quoteMint = "synthetic-observations-quote";
type SyntheticEvent = EventEnvelope & { synthetic: true };

function observation(slot: number, blockTime: number, mint: string | undefined,
  kind: EventEnvelope["kind"] = "trade", payload: unknown = {
    baseSize: 1n, quoteSize: 1n, price: 1, quoteMint, quoteDecimals: 6,
  }, source: EventEnvelope["source"] = "pumpfun"): SyntheticEvent {
  const signature = "synthetic-observation-" + slot;
  return {
    synthetic: true, id: signature + ":" + source + ":" + kind + ":0", signature,
    slot, transactionIndex: 0, index: 0, kind, source, blockTime,
    ...(mint === undefined ? {} : { mint }), payload,
  };
}

function fixture(t: TestContext, rows: SyntheticEvent[]) {
  const dir = mkdtempSync(join(tmpdir(), "bark-read-perf-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  const writer = new FileEventStore(path, { logger: { log() {} } });
  writer.append(rows);
  const store = new FileEventStore(path, { logger: { log() {} } });
  const server = createServer({ store, now: () => 1_700_000_000, logger: { log() {} } });
  const snapshot = store.snapshot.bind(store);
  let fullReads = 0;
  store.snapshot = () => { fullReads++; return snapshot(); };
  return {
    path, writer, store, snapshot, fullReads: () => fullReads,
    get(path: string): unknown {
      let status = 0;
      let body: unknown;
      const response = Object.assign(new EventEmitter(), {
        headersSent: false,
        writeHead(code: number) { status = code; response.headersSent = true; },
        end(payload: string) {
          body = JSON.parse(payload);
          response.emit("finish");
          response.emit("close");
        },
        destroy() { response.emit("close"); },
      });
      server.emit("request", { method: "GET", url: path, headers: {} }, response);
      assert.equal(status, 200);
      return body;
    },
  };
}

type Launch = { mint: string; firstTradeAt: number; lastTradeAt: number; trades: number; creator: string | null; sources: string[] };
type LaunchPage = { launches: Launch[]; total: number; missing: string[]; nextCursor?: string };
const launch = (mint: string, firstTradeAt: number, lastTradeAt: number, trades: number,
  creator: string | null, sources: string[]): Launch => ({ mint, firstTradeAt, lastTradeAt, trades, creator, sources });
const searched = (mint: string, trades: number, lastTradeAt: number) => ({ mint, trades, lastTradeAt });
const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, item) =>
  typeof item === "bigint" ? item.toString() : item));

test("launch and search observations avoid full snapshots across refresh, replay enrichment and stale reads", t => {
  const olderLaunch = observation(1, 10, A, "launch", {});
  const unknownMint = observation(2, 50, undefined);
  const h = fixture(t, [
    olderLaunch, unknownMint,
    observation(3, 400, A),
    observation(4, 200, B, "trade", null), // observed trade, malformed payload
    observation(5, 20, A, "launch", { creator: "synthetic-newer-creator" }),
    observation(6, 100, A, "trade", {}, "bags"),
    observation(7, 300, C, "launch", { creator: "synthetic-launch-without-trades" }),
  ]);
  const a = launch(A, 100, 400, 2, "synthetic-newer-creator", ["bags", "pumpfun"]);
  const b = launch(B, 200, 200, 1, null, ["pumpfun"]);
  const initial = { launches: [b, a], total: 2, missing: ["creator (no launch event indexed)"] };
  assert.deepEqual(h.get("/launches"), initial);
  assert.deepEqual(h.get("/tokens/search"), { query: "", results: [searched(A, 2, 400), searched(B, 1, 200)], total: 2 });
  assert.deepEqual(h.get("/tokens/search?q=" + B), { query: B, results: [searched(B, 1, 200)], total: 2 });
  assert.deepEqual(h.get("/launches"), initial, "repeated read has identical facts");

  // Enrichment of an older occurrence retains its original append position, not the time of enrichment.
  h.writer.append([
    { ...olderLaunch, payload: { creator: "synthetic-older-creator" } },
    { ...unknownMint, mint: A },
    observation(8, 500, B),
  ]);
  const updatedA = { ...a, firstTradeAt: 50, trades: 3 };
  const updatedB = { ...b, lastTradeAt: 500, trades: 2 };
  const updated = { launches: [updatedB, updatedA], total: 2, missing: ["creator (no launch event indexed)"] };
  assert.deepEqual(h.get("/launches"), updated);
  const first = h.get("/launches?limit=1") as LaunchPage;
  assert.deepEqual(first.launches, [updatedB]);
  assert.ok(first.nextCursor);
  const second = h.get("/launches?limit=1&cursor=" + first.nextCursor) as LaunchPage;
  assert.deepEqual(second.launches, [updatedA]);
  assert.equal(second.nextCursor, undefined);
  const search = { query: "", results: [searched(A, 3, 400), searched(B, 2, 500)], total: 2 };
  assert.deepEqual(h.get("/tokens/search"), search);

  appendFileSync(h.path, '{"synthetic": true');
  assert.equal(h.store.healthState(), "stale-unknown");
  assert.deepEqual(h.get("/launches"), updated, "torn tail preserves previously observed facts");
  assert.deepEqual(h.get("/tokens/search"), search);
  assert.equal(h.fullReads(), 0, "discovery must not clone the full journal");
});

test("token metrics avoid full snapshots without losing malformed trades, replay enrichment or quote evidence", t => {
  // Enrichment adds the earlier canonical occurrence after an equal-time row already in the mint bucket.
  const unknownMint = observation(1, 100, undefined, "trade", { baseSize: 1n, quoteSize: 1n, price: 2, quoteMint, quoteDecimals: 6 });
  const missingOrder = { ...observation(2, 100, A), transactionIndex: undefined };
  const h = fixture(t, [
    unknownMint, missingOrder,
    observation(3, 150, A, "trade", null),
    observation(4, 200, A, "trade", { price: null, baseSize: 1n, quoteMint: "unknown" }),
    observation(5, 300, B),
    observation(6, 100, A, "launch", {}),
  ]);
  const metrics = "/tokens/" + A + "/metrics";
  function check() {
    const expected = deriveTokenMetrics([...h.snapshot()], A);
    assert.deepEqual(h.get(metrics), wire(expected));
    return expected;
  }
  const before = check();
  assert.equal(before.trades, 3);
  assert.equal(before.malformed, 1);
  assert.equal(before.unknownQuoteTrades, 1);
  assert.deepEqual(h.get("/tokens/" + C + "/metrics"), wire(deriveTokenMetrics([...h.snapshot()], C)));
  h.writer.append([{ ...unknownMint, mint: A }, { ...missingOrder, transactionIndex: 0 }, observation(7, 500, A)]);
  const after = check();
  assert.equal(after.trades, 5);
  assert.equal(after.malformed, 1);
  assert.equal(after.unknownQuoteTrades, 1);
  assert.equal(after.byQuote.find(group => group.mint === quoteMint)?.price.open, 2, "append-order enrichment must not replace the earlier replay endpoint");
  appendFileSync(h.path, '{"synthetic": true');
  assert.equal(h.store.healthState(), "stale-unknown");
  assert.deepEqual(check(), after);
  assert.equal(h.fullReads(), 0, "a mint-local read must not clone unrelated events");
});

test("discovery summaries and mint snapshots: detachment and acknowledged recovery", t => {
  const first = observation(1, 100, A);
  const h = fixture(t, [first, observation(2, 80, A, "launch", { creator: "synthetic-creator" })]);
  const summaries = h.writer.tradeObservationSummaries();
  const trades = h.writer.tradeSnapshotFor(A);
  assert.equal(summaries[0]?.trades, 1);
  assert.equal(trades.length, 1);
  summaries[0]!.sources.push("synthetic-mutated");
  summaries[0]!.creator = null;
  summaries.pop();
  (trades[0]!.payload as { price: number }).price = 42;
  trades.pop();
  assert.deepEqual(h.writer.tradeObservationSummaries(), [{
    ...launch(A, 100, 100, 1, "synthetic-creator", ["pumpfun"]), searchLastTradeAt: 100,
  }]);
  assert.deepEqual(h.writer.tradeSnapshotFor(A), [first]);

  const second = observation(3, 200, A);
  const third = observation(4, 300, B);
  const append = fs.appendFileSync;
  const diskFailure: typeof fs.appendFileSync = (path, data, options) => {
    assert.equal(path, h.path);
    assert.ok(typeof data === "string");
    // One complete record reached disk, but the append never acknowledged it.
    append(path, data.slice(0, data.indexOf("\n") + 5), options);
    throw new Error("synthetic partial append");
  };
  const mocked = t.mock.method(fs, "appendFileSync", diskFailure);
  syncBuiltinESMExports();
  try {
    assert.throws(() => h.writer.append([second, third]), /synthetic partial append/);
    assert.equal(h.writer.tradeObservationSummaries()[0]?.trades, 1);
    assert.deepEqual(h.writer.tradeSnapshotFor(A), [first]);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  h.writer.append([second, third]); // reconciles complete rows and ignores the torn tail
  assert.deepEqual(h.writer.tradeSnapshotFor(A), [first, second]);
  assert.deepEqual(h.writer.tradeSnapshotFor(B), [third]);
  assert.deepEqual(h.writer.tradeObservationSummaries(), [
    { ...launch(A, 100, 200, 2, "synthetic-creator", ["pumpfun"]), searchLastTradeAt: 200 },
    { ...launch(B, 300, 300, 1, null, ["pumpfun"]), searchLastTradeAt: 300 },
  ]);
  assert.deepEqual(new FileEventStore(h.path, { logger: { log() {} } }).tradeObservationSummaries(),
    h.writer.tradeObservationSummaries(), "reopen rebuilds the same accepted summary");
});

test("mint trade index: compatible enrichment of malformed typed rows", t => {
  const h = fixture(t, []);
  const complete = observation(1, 100, A);
  // The legacy direct typed append path retains malformed rows with explicit diagnostics.
  // Replay supplies the missing kind without changing the qualified occurrence ID.
  const incomplete = { ...complete, kind: undefined } as unknown as SyntheticEvent;
  h.writer.append([incomplete]);
  assert.equal(h.writer.healthState(), "degraded");
  assert.deepEqual(h.writer.tradeObservationSummaries(), []);
  assert.deepEqual(h.writer.tradeSnapshotFor(A), []);
  h.writer.append([complete]);
  assert.equal(h.writer.healthState(), "degraded", "accepted enrichment does not clear prior diagnostics");
  assert.deepEqual(h.writer.tradeSnapshotFor(A), [complete]);
  assert.equal(h.writer.tradeObservationSummaries()[0]?.trades, 1);
});

test("mint trade buckets follow a valid correction of a malformed typed row on refresh", t => {
  const h = fixture(t, []);
  const corrected = observation(1, 100, B);
  const malformed = { ...corrected, blockTime: -1, mint: A };
  h.writer.append([malformed]);
  assert.equal(h.writer.healthState(), "degraded");
  assert.deepEqual(h.writer.tradeSnapshotFor(A), [malformed]);
  assert.equal(h.writer.tradeObservationSummaries()[0]?.mint, A);

  // A reopened writer rejects the persisted malformed row, then accepts the valid
  // observation at the same occurrence. The old instance is now only reading.
  new FileEventStore(h.path, { logger: { log() {} } }).append([corrected]);
  assert.deepEqual(h.writer.snapshot(), [corrected]);
  assert.equal(h.writer.healthState(), "degraded");
  assert.deepEqual(h.writer.tradeObservationSummaries(), [{
    ...launch(B, 100, 100, 1, null, ["pumpfun"]), searchLastTradeAt: 100,
  }]);
  assert.deepEqual(h.writer.tradeSnapshotFor(A), [], "old mint loses the corrected occurrence");
  assert.deepEqual(h.writer.tradeSnapshotFor(B), [corrected], "new mint gains the corrected occurrence");
  assert.equal(h.writer.tradeCountFor(A), 0);
  assert.equal(h.writer.tradeCountFor(B), 1);
});
