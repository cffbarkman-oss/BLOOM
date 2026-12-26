import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs, { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { encodeCursor, paginate } from "@bark/api";
import { FileEventStore, type TradeObservationSummary } from "@bark/runner";
import type { EventEnvelope } from "@bark/stream";
import { createServer } from "../src/server.js";

// SYNTHETIC DATA ONLY. Differential test: /launches, /tokens/search and the summaries must equal a
// plain rescan, clone and sort of the same store's snapshot after every kind of accepted change.

type SyntheticEvent = EventEnvelope & { synthetic: true };
const quiet = { logger: { log() {} } };

/** Reference: rescan everything, in append order. */
function rescan(events: readonly EventEnvelope[]): TradeObservationSummary[] {
  const byMint = new Map<string, TradeObservationSummary>();
  const creators = new Map<string, string>();
  for (const event of events) {
    if (event.mint === undefined) continue;
    if (event.kind === "launch") {
      const creator = (event.payload as { creator?: string } | undefined)?.creator;
      if (creator !== undefined) creators.set(event.mint, creator);
    }
    if (event.kind !== "trade") continue;
    let row = byMint.get(event.mint);
    if (row === undefined) {
      row = { mint: event.mint, trades: 0, firstTradeAt: event.blockTime, lastTradeAt: event.blockTime,
        searchLastTradeAt: 0, creator: null, sources: [] };
      byMint.set(event.mint, row);
    }
    row.trades++;
    if (!row.sources.includes(event.source)) row.sources.push(event.source);
    if (event.blockTime < row.firstTradeAt) row.firstTradeAt = event.blockTime;
    if (event.blockTime > row.lastTradeAt) row.lastTradeAt = event.blockTime;
    if (event.blockTime > row.searchLastTradeAt) row.searchLastTradeAt = event.blockTime;
  }
  return [...byMint.values()].map(row => ({ ...row, creator: creators.get(row.mint) ?? null }));
}

/** Reference: the /launches body, by sorting and paging the whole list. */
function launchesBody(rows: TradeObservationSummary[], limit: number, cursor?: string): unknown {
  const ordered = [...rows]
    .sort((a, b) => b.firstTradeAt - a.firstTradeAt || (a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0))
    .map(row => ({ id: row.mint, row }));
  const { items, nextCursor } = paginate(ordered, limit, cursor, "/launches");
  return {
    launches: items.map(({ row }) => ({ mint: row.mint, firstTradeAt: row.firstTradeAt, lastTradeAt: row.lastTradeAt,
      trades: row.trades, creator: row.creator, sources: [...row.sources].sort() })),
    total: rows.length,
    ...(nextCursor === undefined ? {} : { nextCursor }),
    missing: items.some(({ row }) => row.creator === null) ? ["creator (no launch event indexed)"] : [],
  };
}

/** Reference: the /tokens/search body, by filtering and sorting the whole list. */
function searchBody(rows: TradeObservationSummary[], query: string, limit: number): unknown {
  return { query, results: rows
    .filter(({ mint }) => query.length === 0 || mint.includes(query))
    .map(({ mint, trades, searchLastTradeAt }) => ({ mint, trades, lastTradeAt: searchLastTradeAt }))
    .sort((a, b) => b.trades - a.trades || a.mint.localeCompare(b.mint))
    .slice(0, limit), total: rows.length };
}

function reader(store: FileEventStore) {
  let clock = 1_700_000_000;
  // A fresh minute per request keeps the route quotas out of this test.
  const server = createServer({ store, now: () => clock, ...quiet });
  return (url: string): { body: unknown; stale: boolean; text: string } => {
    clock += 61;
    let status = 0, text = "", headers: Record<string, string> = {};
    const response = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number, values: Record<string, string>) { status = code; headers = values; response.headersSent = true; },
      end(payload: string) { text = payload; response.emit("finish"); response.emit("close"); },
      destroy() { response.emit("close"); },
    });
    server.emit("request", { method: "GET", url, headers: {} }, response);
    assert.equal(status, 200, url);
    const stale = headers["x-bark-history-stale"] === "true";
    assert.equal(headers["cache-control"] === "no-store", stale, "a stale view is marked and not cached");
    return { body: JSON.parse(text), stale, text };
  };
}

function random(seed: number): (below: number) => number {
  let state = seed;
  return below => {
    state = (state + 0x6d2b79f5) | 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % below;
  };
}

function directory(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-trade-observations-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "events.synthetic.jsonl");
}

// Case and accents separate locale order from code-unit order. The last two are different strings
// that localeCompare calls equal, so only the append position decides between them.
const MINTS = ["a", "A", "b", "B", "ab", "Ab", "aB", "Z", "z", "1", "10", "2", "_a", "syn-a", "syn-B", "syn-\u00e9", "syn-e\u0301"];
const SOURCES = ["pumpfun", "bags", "raydium"] as const;

function event(n: number, over: Partial<EventEnvelope>): SyntheticEvent {
  const { source = "pumpfun", kind = "trade" } = over, signature = "synthetic-" + n;
  return { synthetic: true, id: signature + ":" + source + ":" + kind + ":0", signature, slot: n, transactionIndex: 0,
    index: 0, blockTime: 100, payload: {}, ...over, source, kind };
}

function check(store: FileEventStore, get: ReturnType<typeof reader>, pick: (below: number) => number, label: string): void {
  const rows = rescan(store.snapshot());
  const stale = store.markerHistoryPage("", 1).stale === true;
  const same = (url: string, expected: unknown): void => {
    const actual = get(url);
    // The response text itself, not the parsed body: field order is part of it.
    assert.equal(actual.text, JSON.stringify(expected), label + " " + url);
    assert.equal(actual.stale, stale, label + " stale " + url);
  };
  const limit = 1 + pick(6);
  same("/launches", launchesBody(rows, 50));
  same("/launches?limit=" + limit, launchesBody(rows, limit));
  const position = pick(4) === 0 ? "synthetic-unknown-mint" : MINTS[pick(MINTS.length)]!;
  const cursor = encodeCursor(position, "/launches");
  same("/launches?limit=" + limit + "&cursor=" + cursor, launchesBody(rows, limit, cursor));
  for (const query of ["", MINTS[pick(MINTS.length)]!, "syn", "synthetic-no-hit"]) {
    same("/tokens/search?limit=" + limit + "&q=" + encodeURIComponent(query), searchBody(rows, query, limit));
  }
  assert.deepEqual(store.tradeObservationSummaries(), rows, label + " summaries");
}

test("randomised: discovery pages equal a full rescan across append, enrichment, another writer and a stale view", t => {
  for (let seed = 1; seed <= 16; seed++) {
    const pick = random(seed);
    const path = directory(t);
    const writer = new FileEventStore(path, quiet);
    const other = new FileEventStore(path, quiet);
    const views = [[writer, reader(writer), "writer"], [other, reader(other), "other"]] as const;
    const partial: SyntheticEvent[] = [];
    let n = 0;
    const next = (): SyntheticEvent => {
      n++;
      const mint = MINTS[pick(MINTS.length)]!, source = SOURCES[pick(SOURCES.length)]!, blockTime = 100 + pick(12);
      const roll = pick(12);
      if (roll < 6) return event(n, { mint, source, blockTime });
      if (roll < 8) return event(n, { mint, source, blockTime, kind: "launch", payload: { creator: "synthetic-creator-" + n } });
      const complete = roll === 8 ? event(n, { mint, source, blockTime })
        : roll === 9 ? event(n, { mint, source, blockTime, kind: "launch", payload: { creator: "synthetic-creator-" + n } })
        : event(n, { mint, source, blockTime, kind: roll === 10 ? "launch" : "trade" });
      partial.push(complete);
      if (roll === 9) return { ...complete, payload: {} }; // launch without a creator yet
      if (roll === 10) return { ...complete, transactionIndex: undefined }; // position only: no discovery fact
      const { mint: _mint, ...without } = complete;
      return without;
    };
    for (let step = 0; step < 25; step++) {
      const batch = Array.from({ length: pick(5) }, next);
      // Complete some older occurrences, out of order and mixed with new ones.
      while (partial.length > 0 && pick(3) === 0) batch.push(partial.splice(pick(partial.length), 1)[0]!);
      if (batch.length > 0 && pick(4) === 0) batch.push(batch[0]!);
      writer.append(batch);
      for (const [store, get, name] of views) {
        if (pick(3) > 0) check(store, get, pick, "seed " + seed + " step " + step + " " + name);
      }
    }
    writer.append(partial.reverse());
    for (const [store, get, name] of views) check(store, get, pick, "seed " + seed + " end " + name);
    const reopened = new FileEventStore(path, quiet);
    check(reopened, reader(reopened), pick, "seed " + seed + " reopened");
    appendFileSync(path, '{"synthetic": true');
    for (const [store, get, name] of views) check(store, get, pick, "seed " + seed + " stale " + name);
    assert.equal(other.markerHistoryPage("", 1).stale, true);
  }
});

test("randomised: malformed typed appends and later corrections equal a full rescan", t => {
  for (let seed = 101; seed <= 112; seed++) {
    const pick = random(seed);
    const path = directory(t);
    const store = new FileEventStore(path, quiet);
    const get = reader(store);
    const partial: SyntheticEvent[] = [];
    for (let n = 1; n <= 40; n++) {
      const complete = event(n, { mint: MINTS[pick(MINTS.length)]!, blockTime: 100 + pick(9),
        ...(pick(3) === 0 ? { kind: "launch" as const, payload: { creator: "synthetic-creator-" + n } } : {}) });
      const batch: SyntheticEvent[] = [complete];
      const roll = pick(10);
      if (roll === 0) { batch[0] = { ...complete, kind: undefined } as unknown as SyntheticEvent; partial.push(complete); }
      if (roll === 1) batch[0] = { ...complete, blockTime: -1 };
      // Not a number: such times have no order, so the result depends on append order alone.
      if (roll === 2 && seed % 2 === 0) batch[0] = { ...complete, blockTime: NaN };
      if (partial.length > 0 && pick(2) === 0) batch.push(partial.pop()!);
      store.append(batch);
      check(store, get, pick, "seed " + seed + " event " + n);
      if (roll === 1) {
        // Another writer refuses that row on load and persists a valid one, here for another mint or
        // creator. On refresh, facts that were already counted are replaced.
        new FileEventStore(path, quiet).append([complete.kind === "launch"
          ? { ...complete, payload: { creator: "synthetic-corrected-" + n } }
          : { ...complete, mint: MINTS[pick(MINTS.length)]! }]);
        check(store, get, pick, "seed " + seed + " corrected " + n);
      }
    }
  }
});

test("many late enrichments and a recovered failed append equal a full rescan", t => {
  const pick = random(7);
  const path = directory(t);
  const store = new FileEventStore(path, quiet);
  const get = reader(store);
  const complete = Array.from({ length: 200 }, (_, i) => event(i, { mint: MINTS[pick(MINTS.length)]!,
    source: SOURCES[pick(SOURCES.length)]!, blockTime: 100 + pick(50) }));
  store.append(complete.map(({ mint: _mint, ...without }) => without));
  check(store, get, pick, "without mints");
  store.append(complete.slice(150).reverse());
  check(store, get, pick, "50 late mints");
  store.append(complete.slice(0, 150));
  check(store, get, pick, "150 more late mints");

  // Many rows that are new or move at once, then a few, against an order that was already read.
  const wide = (from: number, count: number, blockTime: () => number): SyntheticEvent[] =>
    Array.from({ length: count }, (_, i) => event(from + i, { mint: "synthetic-wide-" + pick(120), blockTime: blockTime() }));
  store.append(wide(300, 200, () => 500 + pick(50)));
  check(store, get, pick, "many new mints");
  store.append(wide(600, 100, () => 400 + pick(200)));
  check(store, get, pick, "many earlier first trades");
  store.append(wide(800, 20, () => 300 + pick(400)));
  check(store, get, pick, "a few earlier first trades");

  const append = fs.appendFileSync;
  const mocked = t.mock.method(fs, "appendFileSync", ((file, data, options) => {
    // One complete record reaches the disk, but the append never acknowledges it.
    append(file, String(data).slice(0, String(data).indexOf("\n") + 5), options);
    throw new Error("synthetic partial append");
  }) as typeof fs.appendFileSync);
  syncBuiltinESMExports();
  const failed = [event(900, { mint: "a", blockTime: 1 }), event(901, { mint: "synthetic-new", blockTime: 2 })];
  try {
    assert.throws(() => store.append(failed), /synthetic partial append/);
    check(store, get, pick, "failed append");
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  store.append(failed);
  check(store, get, pick, "recovered");
  assert.ok(store.tradeObservationSummaries().some(row => row.mint === "synthetic-new"));
});

test("a malformed trade time cannot interrupt the publication of a persisted batch", t => {
  // JSON-compatible, but any comparison with it throws a TypeError.
  const blockTime = { toString: 0 } as unknown as number;
  const known = event(1, { mint: "a" });
  const { mint: _mint, ...unnamed } = event(2, { mint: "b", blockTime });
  const cases = [
    ["new trade of a known mint", [], event(3, { mint: "a", blockTime })],
    ["new trade of a new mint", [], event(3, { mint: "c", blockTime })],
    ["late mint of an accepted trade", [unnamed], { ...unnamed, mint: "b" }],
  ] as const;
  for (const [label, before, malformed] of cases) {
    const path = directory(t);
    const store = new FileEventStore(path, quiet);
    const get = reader(store);
    const journal = (): string[] => fs.readFileSync(path, "utf8").trimEnd().split("\n");
    store.append([known, ...before]);
    get("/launches");
    assert.notEqual(store["view"].observations, undefined, label + ": warm");
    const malformedRows = store.historyStatus().malformedRows, written = journal().length;

    const valid = event(4, { mint: "synthetic-valid", blockTime: 200 });
    const batch = [malformed, valid];
    assert.deepEqual(store.append(batch), { added: 2 - before.length, duplicates: before.length }, label);
    assert.equal(journal().length, written + 2, label);
    assert.deepEqual(store.snapshot(), [known, malformed, valid], label);
    assert.deepEqual(store.tradeSnapshotFor("synthetic-valid"), [valid], label);
    assert.equal(store.historyStatus().malformedRows, malformedRows + 1, label + ": still diagnosed");
    assert.equal(store["view"].observations, undefined, label + ": rebuilt on the next read");

    assert.deepEqual(store.append(batch), { added: 0, duplicates: 2 }, label + ": retry");
    assert.equal(journal().length, written + 2, label + ": retry writes nothing");
    assert.equal(store.snapshot().length, 3, label + ": retry");

    // A reopened store refuses the malformed row and serves the valid ones.
    const reopened = new FileEventStore(path, quiet);
    check(reopened, reader(reopened), random(1), label + " reopened");
    assert.deepEqual(reopened.tradeObservationSummaries().map(row => row.mint), ["a", "synthetic-valid"], label);
  }
});

test("a page copies only its own rows, and an ordinary append causes no rescan", t => {
  const store = new FileEventStore(directory(t), quiet);
  const get = reader(store);
  const mint = (n: number): string => "synthetic-mint-" + String(n).padStart(4, "0");
  store.append(Array.from({ length: 500 }, (_, i) => event(i, { mint: mint(i), blockTime: 100 + i })));
  get("/launches");
  const view = store["view"];
  const observations = view.observations;
  assert.notEqual(observations, undefined);
  // Every way to read the events back (a loop, an iterator or an array method) reads elements by index.
  let reads = 0;
  view.events = new Proxy(view.events, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    },
  });
  for (const _event of view.events) { /* the counter must see an ordinary loop */ }
  assert.equal(reads, 500);
  reads = 0;
  const clones = t.mock.method(globalThis, "structuredClone");
  // A trade of a known mint, a trade of a new mint, and an enrichment that adds only a position.
  store.append([event(600, { mint: mint(3), blockTime: 700 }), event(601, { mint: mint(600), blockTime: 701, transactionIndex: undefined })]);
  store.append([event(601, { mint: mint(600), blockTime: 701 })]);
  clones.mock.resetCalls();
  const page = get("/launches?limit=5&cursor=" + encodeCursor(mint(400), "/launches")).body as { launches: { mint: string }[]; total: number };
  assert.deepEqual(page.launches.map(row => row.mint), [399, 398, 397, 396, 395].map(mint));
  assert.equal(page.total, 501);
  assert.equal((get("/tokens/search?limit=5&q=synthetic").body as { results: { mint: string }[] }).results[0]?.mint, mint(3));
  const copied = clones.mock.calls.map(call => (call.arguments[0] as unknown[]).length);
  assert.deepEqual(copied.filter(length => length > 0), [6, 5], "one page, plus one row to know that more follow");
  assert.equal(reads, 0, "no accepted event is read again");
  assert.equal(store["view"].observations, observations, "the warm index is followed, not rebuilt");

  const { items } = store.newestTradeObservations(1);
  items[0]!.trades = 99;
  items[0]!.sources.push("synthetic-mutated");
  assert.equal(store.newestTradeObservations(1).items[0]!.trades, 1);
  assert.deepEqual(store.newestTradeObservations(1).items[0]!.sources, ["pumpfun"]);
});
