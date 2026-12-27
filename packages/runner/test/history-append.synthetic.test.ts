/**
 * Changing trades must give the candles a full rebuild gives.
 *
 * The read index rebuilds a changed minute from its trades and each coarser candle from finer ones.
 * Everything here compares it with a reference that keeps no state: sort the live rows,
 * group them by bucket and call buildCandles. All rows are made up (seeded, synthetic data).
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { bucketStart, buildCandles, INTERVAL_SECONDS, type Candle, type Interval, type Trade } from "@bark/chart";
import { compareEvents, type EventEnvelope } from "@bark/stream";
import { HistoryReadIndex, MAX_HISTORY_ITEMS } from "../src/history-read.js";
import { FileEventStore } from "../src/store.js";

const INTERVALS = Object.keys(INTERVAL_SECONDS) as Interval[];
/** 40 s before midnight UTC, so a run crosses a boundary of every interval. */
const START = 19_676 * 86_400 - 40;
const MINTS = ["SyntheticMintA", "SyntheticMintB"];

function random(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
}

type Payload = { price: number | null; baseSize: bigint; quoteSize: bigint; quoteMint?: string; quoteDecimals?: number | null };

function trade(n: number, mint: string, slot: number, blockTime: number, payload: Payload, transactionIndex?: number): EventEnvelope {
  const signature = "synthetic-" + String(n).padStart(6, "0");
  return {
    id: signature + ":pumpfun:trade:0", signature, kind: "trade", source: "pumpfun", mint, slot, index: 0, blockTime,
    ...(transactionIndex === undefined ? {} : { transactionIndex }), payload,
  } as EventEnvelope;
}

/** What candlePage must say, derived from the live rows alone. */
function reference(live: readonly EventEnvelope[], mint: string, interval: Interval): Candle[] | string {
  const buckets = new Map<number, Trade[]>();
  const denominations = new Set<string>();
  let unpriced = 0;
  for (const event of live.filter(row => row.mint === mint).sort(compareEvents)) {
    const payload = event.payload as Payload;
    if (payload.price === null) { unpriced += 1; continue; }
    denominations.add(JSON.stringify([payload.quoteMint ?? null, payload.quoteDecimals ?? null]));
    const time = bucketStart(event.blockTime, interval);
    const trades = buckets.get(time) ?? [];
    buckets.set(time, trades);
    trades.push({ timestamp: event.blockTime, ...payload, price: payload.price });
  }
  const candles: Candle[] = [];
  for (const [, trades] of [...buckets].sort(([a], [b]) => a - b)) {
    try { candles.push(...buildCandles(trades, interval)); } catch { return "invalid-history"; }
  }
  if (denominations.size > 1) return "mixed-denominations";
  return unpriced > 0 && denominations.size === 0 ? "unpriced-only" : candles;
}

/** Key order counts too: a response body is these objects serialized. */
const text = (value: unknown) => JSON.stringify(value, (_, item: unknown) => typeof item === "bigint" ? item + "n" : item);

function assertPages(read: (mint: string, interval: Interval) => { items: Candle[]; total: number },
  live: readonly EventEnvelope[], label: string): { charts: number; refusals: number } {
  const seen = { charts: 0, refusals: 0 };
  for (const mint of MINTS) for (const interval of INTERVALS) {
    const expected = reference(live, mint, interval);
    let actual: Candle[] | string;
    try {
      const page = read(mint, interval);
      actual = page.items;
      if (typeof expected !== "string") assert.equal(page.total, expected.length, label);
    } catch (error) {
      actual = (error as { reason?: string }).reason ?? String(error);
    }
    assert.equal(text(actual), text(typeof expected === "string" ? expected : expected.slice(-MAX_HISTORY_ITEMS)),
      label + " " + mint + " " + interval);
    if (typeof expected === "string") seen.refusals += 1; else seen.charts += 1;
  }
  return seen;
}

/** A seeded stream: mostly in order, with the irregular rows a real feed can carry. */
function stream(seed: number, irregular: { late: number; backwards: number; bad: number; mixed: number; unpriced: number }) {
  const next = random(seed);
  let n = 0, slot = 1_000, clock = START;
  return { next, make(): EventEnvelope {
    if (next() < 0.6) { slot += 1; clock += next() < 0.05 ? 900 : Math.floor(next() * 4); }
    const late = next() < irregular.late;
    const blockTime = clock - (next() < irregular.backwards ? Math.floor(next() * 90) : 0);
    const back = late ? Math.floor(next() * 200) : 0;
    const price = next() < irregular.unpriced ? null
      : next() < irregular.bad ? [0, -1, Infinity, Number.NaN][Math.floor(next() * 4)]! : 1e-7 * (0.1 + next());
    // null and absent precision are the same unknown, but the first row decides which one a candle shows.
    const precision = seed % 3 === 0 ? (next() < 0.5 ? {} : { quoteDecimals: null }) : { quoteDecimals: 9 };
    return trade(n++, MINTS[next() < 0.8 ? 0 : 1]!, slot - back, blockTime - back, {
      price, baseSize: BigInt(Math.floor(next() * 1e15)) * 1_000_003n, quoteSize: BigInt(Math.floor(next() * 1e12)),
      quoteMint: next() < irregular.mixed ? "SyntheticOtherQuote" : "SyntheticQuote", ...precision,
    }, next() < 0.1 ? undefined : Math.floor(next() * 50));
  } };
}

const REGULAR = { late: 0, backwards: 0, bad: 0, mixed: 0, unpriced: 0 };

test("random appends, inserts and removals chart exactly like a full rebuild", () => {
  const total = { charts: 0, refusals: 0 };
  const profiles = [REGULAR, { ...REGULAR, late: 0.05, backwards: 0.05 }, { ...REGULAR, backwards: 0.2, unpriced: 0.1 },
    { ...REGULAR, late: 0.02, bad: 0.004 }, { ...REGULAR, mixed: 0.004 }];
  for (let seed = 1; seed <= 30; seed += 1) {
    const { next, make } = stream(seed, profiles[seed % profiles.length]!);
    const live = Array.from({ length: seed % 2 === 0 ? 0 : 120 }, make);
    const index = new HistoryReadIndex(live);
    for (let step = 0; step < 40; step += 1) {
      for (let count = next() < 0.1 ? 60 : 1 + Math.floor(next() * 4); count > 0; count -= 1) {
        // Removing one of the newest rows is what an enrichment of a fresh trade does first.
        if (live.length > 0 && next() < 0.03) {
          const at = next() < 0.5 ? live.length - 1 : Math.floor(next() * live.length);
          const [removed] = live.splice(at, 1);
          index.remove(removed!);
        } else {
          const event = make();
          live.push(event);
          index.add(event);
        }
      }
      index.prepare(MINTS);
      const seen = assertPages((mint, interval) => index.candlePage(mint, interval, MAX_HISTORY_ITEMS), live,
        "seed " + seed + " step " + step);
      total.charts += seen.charts;
      total.refusals += seen.refusals;
    }
  }
  assert.ok(total.charts > 5_000 && total.refusals > 500, "both outcomes are exercised: " + text(total));
});

test("store appends with duplicates, enrichment, a second writer and reload chart like a full rebuild", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "bark-append-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (let seed = 1; seed <= 6; seed += 1) {
    const path = join(directory, seed + ".jsonl");
    const { next, make } = stream(seed, { ...REGULAR, late: 0.03, backwards: 0.03, unpriced: 0.03 });
    let store = new FileEventStore(path);
    const live = new Map<string, EventEnvelope>();
    /** Accepted without a block position; a replay supplies it and moves the row in replay order. */
    const incomplete: EventEnvelope[] = [];
    for (let step = 0; step < 60; step += 1) {
      const batch: EventEnvelope[] = [];
      for (let count = 1 + Math.floor(next() * 8); count > 0; count -= 1) {
        const event = make();
        batch.push(event);
        live.set(event.id, event);
        if (event.transactionIndex === undefined) incomplete.push(event);
      }
      if (next() < 0.3) batch.push(...[...live.values()].slice(-20));
      if (next() < 0.3 && incomplete.length > 0) {
        const { id } = incomplete.splice(Math.floor(next() * incomplete.length), 1)[0]!;
        const enriched = { ...live.get(id)!, transactionIndex: Math.floor(next() * 50) };
        batch.push(enriched);
        live.set(id, enriched);
      }
      // A second instance writing the journal reaches this view through its refresh.
      const writer = step % 7 === 3 ? new FileEventStore(path) : store;
      writer.append(structuredClone(batch));
      if (step % 20 === 19) store = new FileEventStore(path);
      assertPages((mint, interval) => store.candleHistoryPage(mint, interval, MAX_HISTORY_ITEMS), [...live.values()],
        "store seed " + seed + " step " + step);
    }
  }
});

test("each interval is a whole number of the finer one before it, so finer candles fill a coarser bucket", () => {
  const sizes = Object.values(INTERVAL_SECONDS);
  for (const [i, size] of sizes.entries()) if (i > 0) assert.ok(size > sizes[i - 1]! && size % sizes[i - 1]! === 0, INTERVALS[i]);
});

test("minutes in two denominations: no merged candle", () => {
  const known = { quoteMint: "SyntheticQuote", quoteDecimals: 9 };
  const others: Partial<Payload>[] = [{ quoteMint: "SyntheticOtherQuote", quoteDecimals: 9 }, { quoteDecimals: 9 },
    { quoteMint: "SyntheticQuote", quoteDecimals: 6 }, { quoteMint: "SyntheticQuote", quoteDecimals: null }, { quoteMint: "SyntheticQuote" }];
  const pairs = [...others.flatMap(other => [[known, other], [other, known]]),
    // Absent and null precision are one unknown denomination; the first trade decides which one shows.
    [{ quoteDecimals: null }, {}], [{}, { quoteDecimals: null }]];
  for (const pair of pairs) {
    const index = new HistoryReadIndex();
    const live = pair.map((quote, n) => trade(n, MINTS[0]!, n + 1, START + 40 + 60 * n, { price: 1 + n, baseSize: 1n, quoteSize: 1n, ...quote }, 0));
    for (const event of live) {
      index.add(event);
      index.prepare(MINTS);
    }
    assertPages((mint, interval) => index.candlePage(mint, interval, MAX_HISTORY_ITEMS), live, text(pair));
  }
});

test("a changed trade costs its own minute, however many trades the day holds", () => {
  let reads = 0;
  const day = START + 40;
  const counted = (n: number, blockTime: number): EventEnvelope => {
    const event = trade(n, MINTS[0]!, blockTime - day, blockTime, { price: 1, baseSize: 1n, quoteSize: 1n }, 0);
    const { payload } = event;
    return Object.defineProperty(event, "payload", { enumerable: true, get: () => { reads += 1; return payload; } });
  };
  const cost = (stored: number, blockTime: number): number => {
    // One trade a minute for the first `stored` minutes of one UTC day.
    const index = new HistoryReadIndex(Array.from({ length: stored }, (_, n) => counted(n, day + 60 * n)));
    const extra = counted(stored, blockTime);
    reads = 0;
    index.add(extra);
    index.prepare(MINTS);
    const added = reads;
    assert.equal(index.candlePage(MINTS[0]!, "1d", 1).items[0]!.trades, stored + 1);
    index.remove(extra);
    index.prepare(MINTS);
    assert.equal(index.candlePage(MINTS[0]!, "1d", 1).items[0]!.trades, stored);
    return added + reads;
  };
  assert.equal(cost(1_400, day + 86_399), cost(20, day + 86_399), "a new minute");
  assert.equal(cost(1_400, day + 90), cost(20, day + 90), "a late trade in an old minute");
});

test("oversized timestamps beyond safe integers fall back to trade-based rebuild across batch and reload", () => {
  const events = [
    trade(1, MINTS[0]!, 1, 1700000000000001000, { price: 0, baseSize: 1n, quoteSize: 1n }, 0),
    trade(2, MINTS[0]!, 2, 1700000000000002000, { price: 2, baseSize: 1n, quoteSize: 1n }, 0),
  ];
  const index = new HistoryReadIndex(events);
  index.prepare(MINTS);
  assertPages((mint, interval) => index.candlePage(mint, interval, MAX_HISTORY_ITEMS), events, "oversized batch index");
  const dir = mkdtempSync(join(tmpdir(), "bark-candle-oversized-"));
  try {
    const path = join(dir, "events.ndjson");
    const store = new FileEventStore(path);
    store.append(structuredClone(events));
    assertPages((mint, interval) => store.candleHistoryPage(mint, interval, MAX_HISTORY_ITEMS), events, "oversized batch store");
    const reloaded = new FileEventStore(path);
    assertPages((mint, interval) => reloaded.candleHistoryPage(mint, interval, MAX_HISTORY_ITEMS), events, "oversized reloaded store");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("recovered malformed row does not contaminate another mint's coarse candles after enrichment", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-candle-recover-"));
  try {
    const path = join(dir, "events.ndjson");
    const reader = new FileEventStore(path);
    const mintA = MINTS[0]!, mintB = MINTS[1]!;
    const xBad = trade(1, mintA, 1, START + 60, { price: 1000, baseSize: 1n, quoteSize: 1000n }, -1);
    reader.append([xBad]);
    const xClean: EventEnvelope = trade(1, mintA, 1, START + 60, { price: 1000, baseSize: 1n, quoteSize: 1000n });
    delete xClean.mint;
    delete xClean.transactionIndex;
    const y = trade(2, mintA, 2, START + 120, { price: 1, baseSize: 1n, quoteSize: 1n }, 0);
    new FileEventStore(path).append([xClean, y]);
    const compareAll = (label: string) => {
      const fresh = new FileEventStore(path);
      for (const mint of [mintA, mintB]) {
        for (const interval of INTERVALS) {
          assert.deepEqual(
            reader.candleHistoryPage(mint, interval, MAX_HISTORY_ITEMS),
            fresh.candleHistoryPage(mint, interval, MAX_HISTORY_ITEMS),
            `${label} ${mint} ${interval}`
          );
        }
      }
    };
    compareAll("after valid replacement without mint");
    const xEnriched = trade(1, mintB, 1, START + 60, { price: 1000, baseSize: 1n, quoteSize: 1000n, quoteMint: "SyntheticQuoteQ" }, 0);
    const z = trade(3, mintA, 3, START + 180, { price: 1, baseSize: 1n, quoteSize: 1n }, 0);
    new FileEventStore(path).append([xEnriched, z]);
    compareAll("after mintB enrichment");
    assert.deepEqual(reader.tradeHistoryPage(undefined, MAX_HISTORY_ITEMS), new FileEventStore(path).tradeHistoryPage(undefined, MAX_HISTORY_ITEMS), "global trade history parity");
    // Variant with valid transactionIndex and absent mint exposes stale-field cleanup directly.
    const staleBad = trade(4, mintA, 4, START + 240, { price: 1000, baseSize: 1n, quoteSize: 1000n }, -1);
    reader.append([staleBad]);
    const staleClean: EventEnvelope = trade(4, mintA, 4, START + 240, { price: 1000, baseSize: 1n, quoteSize: 1000n }, 0);
    delete staleClean.mint;
    new FileEventStore(path).append([staleClean]);
    compareAll("after valid replacement with txIndex and no mint");
    assert.deepEqual(reader.tradeHistoryPage(undefined, MAX_HISTORY_ITEMS), new FileEventStore(path).tradeHistoryPage(undefined, MAX_HISTORY_ITEMS), "global trade history after stale mint clear");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("trade identity survives bad enrichment + JSONL suffix", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-candle-identity-"));
  try {
    const path = join(dir, "events.ndjson");
    const reader = new FileEventStore(path);
    const mint = MINTS[0]!;
    const validFirst = { ...trade(10, mint, 10, START + 60, { price: 50, baseSize: 1n, quoteSize: 50n }), pool: "OrigPool", chain: "base" } as EventEnvelope & { chain?: string };
    delete validFirst.transactionIndex;
    reader.append([validFirst]);
    reader.append([{ ...validFirst, transactionIndex: -1 }]);
    const suffix = { ...validFirst, transactionIndex: 0 } as EventEnvelope & { chain?: string };
    delete suffix.chain;
    delete suffix.pool;
    appendFileSync(path, JSON.stringify(suffix, (_k, v) => typeof v === "bigint" ? v.toString() : v) + "\n");
    const fresh = new FileEventStore(path);
    assert.throws(() => reader.candleHistoryPage(mint, "1d", 10, undefined, true), { name: "PageIdentityMismatch" });
    assert.throws(() => fresh.candleHistoryPage(mint, "1d", 10, undefined, true), { name: "PageIdentityMismatch" });
    assert.deepEqual(reader.tradeHistoryPage(mint, 10), fresh.tradeHistoryPage(mint, 10));
    const item = reader.tradeHistoryPage(mint, 10).items[0] as (EventEnvelope & { chain?: string }) | undefined;
    assert.equal(item?.pool, "OrigPool");
    assert.equal(item?.chain, "base");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("same-batch bad enrichment keeps valid staged identity + order", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-candle-batch-"));
  try {
    const pathA = join(dir, "combined.ndjson"), pathB = join(dir, "separate.ndjson");
    const combined = new FileEventStore(pathA), separate = new FileEventStore(pathB);
    const mint = MINTS[0]!;
    const base = trade(20, mint, 20, START + 60, { price: 50, baseSize: 1n, quoteSize: 50n });
    delete base.transactionIndex;
    const badEnrich = { ...base, transactionIndex: -1 };
    const chainEnrich = { ...base, chain: "base" } as EventEnvelope & { chain?: string };
    const txEnrich = { ...base, transactionIndex: 0 };
    combined.append([base]);
    combined.append([badEnrich, chainEnrich, txEnrich]);
    separate.append([base]);
    separate.append([badEnrich]);
    separate.append([chainEnrich]);
    separate.append([txEnrich]);
    for (const store of [combined, separate, new FileEventStore(pathA), new FileEventStore(pathB)]) {
      assert.throws(() => store.candleHistoryPage(mint, "1d", 10, undefined, true), { name: "PageIdentityMismatch" });
      const item = store.tradeHistoryPage(mint, 10).items[0] as (EventEnvelope & { chain?: string }) | undefined;
      assert.equal(item?.chain, "base");
      assert.equal(item?.transactionIndex, 0);
    }
    assert.deepEqual(combined.tradeHistoryPage(mint, 10), separate.tradeHistoryPage(mint, 10));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
