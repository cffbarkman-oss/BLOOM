/**
 * Class C3 invariants: runner history guards, read index and limits.
 *
 * Everything runs on in-memory values. HistoryReadIndex takes synthetic events.
 * prepareRun writes into a recording stand-in for the store.
 *
 * scheduler-history-gap-invariants already sweeps the guards and unknownIntervals.
 * The first describe block only adds what stays open.
 * No other test drives the read index directly.
 * So most of this file is about it.
 *
 * "current behaviour" in a title marks an edge. A follow-up may change it.
 * Devnet and synthetic data only.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { INTERVAL_SECONDS, type Interval } from "@bark/chart";
import type { DecodedTrade, RpcTransaction } from "@bark/indexer";
import { canonicalEventId, type EventEnvelope, type EventKind, type EventSource } from "@bark/stream";
import { createLogger, createObservabilityMetrics } from "@bark/telemetry";
import { PageIdentityMismatch } from "@bark/tokenpage";
import { isRecord, isSlot, unknownIntervals, type HistoryGap } from "../src/history.js";
import { HistoryReadIndex, MAX_HISTORY_ITEMS, type HistoryPage } from "../src/history-read.js";
import { decodeAttemptLimit, fetchEvidence, prepareRun, runOnce, unknownFetchGap,
  type HistoryBatch, type RunOptions } from "../src/runner.js";
import type { DecodeFailure, FileEventStore } from "../src/store.js";

const SOURCES: readonly EventSource[] = ["pumpfun", "pumpswap", "bags", "raydium", "meteora", "bark"];
const INTERVALS = Object.keys(INTERVAL_SECONDS) as Interval[];
/** Midnight UTC, so every candle interval starts a bucket here. */
const BASE = 19_676 * 86_400;
const MINT = "SyntheticMint";
const OTHER = "SyntheticOtherMint";
/** More than two full pages, so a walk has a middle page as well as both ends. */
const LARGE = 2 * MAX_HISTORY_ITEMS + 203;

/** A deterministic Fisher-Yates shuffle. The same seed always gives the same order. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const result = [...items];
  let state = seed;
  for (let i = result.length - 1; i > 0; i -= 1) {
    state = (state * 48_271) % 2_147_483_647;
    const j = state % (i + 1);
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

interface RowSpec {
  slot: number;
  kind?: EventKind;
  mint?: string | undefined;
  index?: number;
  transactionIndex?: number;
  blockTime?: number;
  payload?: unknown;
}

/** One synthetic envelope. An omitted transactionIndex means the block position is unknown. */
function row(signature: string, spec: RowSpec): EventEnvelope {
  const kind = spec.kind ?? "trade";
  const index = spec.index ?? 0;
  return {
    id: signature + ":pumpfun:" + kind + ":" + index,
    signature, kind, source: "pumpfun", slot: spec.slot, index,
    ...(spec.transactionIndex === undefined ? {} : { transactionIndex: spec.transactionIndex }),
    blockTime: spec.blockTime ?? BASE + spec.slot,
    ...("mint" in spec && spec.mint === undefined ? {} : { mint: spec.mint ?? MINT }),
    payload: "payload" in spec ? spec.payload : { price: 2, baseSize: 3n, quoteSize: 6n },
  };
}

/** Trades or markers for one mint, one per minute, oldest first. */
function minuteRows(count: number, kind: EventKind = "trade"): EventEnvelope[] {
  return Array.from({ length: count }, (_, i) => row(kind + "-" + i,
    { slot: i + 1, kind, transactionIndex: 0, blockTime: BASE + 60 * i }));
}

const ids = (items: readonly EventEnvelope[]) => items.map((event) => event.id);

/**
 * Follows nextPosition to the end.
 * The index matches positions by reference.
 * So each id resolves to the indexed object.
 * FileEventStore does the same.
 */
function walkPages(indexed: readonly EventEnvelope[],
  readPage: (position: EventEnvelope | undefined) => HistoryPage<EventEnvelope>): HistoryPage<EventEnvelope>[] {
  const byId = new Map(indexed.map((event) => [canonicalEventId(event), event]));
  const pages: HistoryPage<EventEnvelope>[] = [];
  let position: EventEnvelope | undefined;
  do {
    assert.ok(pages.length <= indexed.length, "the walk must end");
    const page = readPage(position);
    pages.push(page);
    position = page.nextPosition === undefined ? undefined : byId.get(page.nextPosition);
    assert.equal(position === undefined, page.nextPosition === undefined, "every nextPosition names a row");
  } while (position !== undefined);
  return pages;
}

describe("slot guards and gap intervals", () => {
  test("isSlot and isRecord refuse negative, fractional, non-finite, null, array inputs", () => {
    for (const value of [-1, -0.5, 1.5, Number.NaN, Infinity, -Infinity, null, [], [1]]) {
      assert.equal(isSlot(value), false, "isSlot " + String(value));
      assert.equal(isRecord(value), false, "isRecord " + String(value));
    }
  });

  test("current behaviour: isRecord accepts exotic objects", () => {
    for (const value of [new Date(0), new Map(), new Set(), new Uint8Array(1), /slot/, new Error("x"),
      new Number(1)]) {
      assert.equal(isRecord(value), true, Object.prototype.toString.call(value));
      assert.equal(isSlot(value), false, Object.prototype.toString.call(value));
    }
  });

  test("unknownIntervals is exact on empty, contiguous, duplicated and unordered slots", () => {
    const span = (from: number, to: number) => ({ from, to, status: "unknown" });
    assert.deepEqual(unknownIntervals([]), []);
    assert.deepEqual(unknownIntervals([5, 6, 7]), [span(5, 7)]);
    assert.deepEqual(unknownIntervals([9, 9, 9]), [span(9, 9)]);
    assert.deepEqual(unknownIntervals([12, 3, 11, 4, 3, 20, 10]), [span(3, 4), span(10, 12), span(20, 20)]);
    assert.deepEqual(unknownIntervals(new Set([0, -0, 1])), [span(0, 1)]);
  });

  test("unknownIntervals matches a set-membership oracle on shuffled inputs", () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      // The seed picks slots below 600. Run lengths vary.
      const slots = Array.from({ length: 600 }, (_, i) => i).filter((i) => (i * i * seed + i) % 23 > 7);
      assert.ok(slots.length > 200 && slots.length < 600, "both runs and holes, seed " + seed);
      const present = new Set(slots);
      // An interval starts where the previous slot is absent and ends where the next one is.
      const starts = slots.filter((slot) => !present.has(slot - 1));
      const ends = slots.filter((slot) => !present.has(slot + 1));
      const input = shuffled([...slots, ...slots.slice(0, 50)], seed);
      const before = [...input];
      const first = unknownIntervals(input);
      assert.deepEqual(first, starts.map((from, i) => ({ from, to: ends[i]!, status: "unknown" })), "seed " + seed);
      assert.deepEqual(input, before, "the input is not reordered");
      // Results are owned by the caller: editing one cannot change the next answer.
      first[0]!.to = -1;
      assert.equal(unknownIntervals(input)[0]!.to, ends[0]);
    }
  });

  test("current behaviour: unknownIntervals does not validate slots", () => {
    assert.deepEqual(unknownIntervals([-1, -2]), [{ from: -2, to: -1, status: "unknown" }]);
    assert.deepEqual(unknownIntervals([2, 1.5, 1]).map(({ from }) => from), [1, 1.5, 2]);
    assert.deepEqual(unknownIntervals([Number.NaN, Number.NaN]),
      [{ from: Number.NaN, to: Number.NaN, status: "unknown" }]);
  });
});

describe("HistoryReadIndex page cap", () => {
  test("no request returns more than MAX_HISTORY_ITEMS rows or candles", () => {
    assert.equal(MAX_HISTORY_ITEMS, 500);
    const index = new HistoryReadIndex([...minuteRows(LARGE), ...minuteRows(LARGE, "liquidity")]);
    const pages: ReadonlyArray<readonly [string, (limit: number) => { items: unknown[]; total: number }]> = [
      ["all trades", (limit) => index.tradePage(undefined, limit)],
      ["mint trades", (limit) => index.tradePage(MINT, limit)],
      ["markers", (limit) => index.markerPage(MINT, limit)],
      ["candles", (limit) => index.candlePage(MINT, "1m", limit)],
    ];
    // Current behaviour: any non-finite limit asks for a full page.
    // That includes -Infinity.
    const sizes: ReadonlyArray<readonly [number, number]> = [
      [500, 500], [501, 500], [10_000, 500], [Number.MAX_SAFE_INTEGER, 500], [Infinity, 500], [-Infinity, 500],
      [Number.NaN, 500], [499.9, 499], [2.999, 2], [1.999, 1], [1, 1], [0.2, 1], [0, 1], [-7, 1],
    ];
    for (const [name, page] of pages) {
      for (const [limit, expected] of sizes) {
        const result = page(limit);
        assert.equal(result.items.length, expected, name + " at limit " + limit);
        assert.equal(result.total, LARGE, name + " keeps the full total");
      }
    }
  });

  test("trade and marker page walks return every row once", () => {
    const trades = minuteRows(LARGE);
    const markers = minuteRows(LARGE, "graduation");
    const index = new HistoryReadIndex(shuffled([...trades, ...markers], 3));
    for (const [name, mint] of [["all trades", undefined], ["mint trades", MINT]] as const) {
      const pages = walkPages(trades, (position) => index.tradePage(mint, MAX_HISTORY_ITEMS, position));
      assert.deepEqual(pages.map((page) => page.items.length), [500, 500, 203], name);
      assert.deepEqual(pages.flatMap((page) => ids(page.items)), ids(trades).reverse(), name);
      for (const page of pages.slice(0, -1)) assert.equal(page.nextPosition, page.items.at(-1)!.id);
    }
    const forward = walkPages(markers, (position) => index.markerPage(MINT, MAX_HISTORY_ITEMS, position));
    assert.deepEqual(forward.map((page) => page.items.length), [500, 500, 203]);
    assert.deepEqual(forward.flatMap((page) => ids(page.items)), ids(markers));
    // A page that ends exactly on the last row offers no further position.
    const exact = new HistoryReadIndex(trades.slice(0, 6));
    const byThree = walkPages(trades.slice(0, 6), (position) => exact.tradePage(MINT, 3, position));
    assert.deepEqual(byThree.map((page) => page.items.length), [3, 3]);
    const byOne = walkPages(trades.slice(0, 6), (position) => exact.tradePage(MINT, 1, position));
    assert.deepEqual(byOne.flatMap((page) => ids(page.items)), ids(trades.slice(0, 6)).reverse());
  });

  test("candle page walks cover every bucket once, ascending per page", () => {
    const times = Array.from({ length: LARGE }, (_, i) => BASE + 60 * i);
    const index = new HistoryReadIndex(shuffled(minuteRows(LARGE), 5));
    const sizes: number[] = [];
    let seen: number[] = [];
    let position: string | undefined;
    do {
      assert.ok(sizes.length < 4, "the walk must end");
      const page = index.candlePage(MINT, "1m", MAX_HISTORY_ITEMS, position);
      sizes.push(page.items.length);
      seen = [...page.items.map((candle) => candle.time), ...seen];
      if (page.nextPosition !== undefined) assert.equal(page.nextPosition, String(page.items[0]!.time));
      position = page.nextPosition;
    } while (position !== undefined);
    assert.deepEqual(sizes, [500, 500, 203]);
    assert.deepEqual(seen, times);
    const full = new HistoryReadIndex(minuteRows(MAX_HISTORY_ITEMS)).candlePage(MINT, "1m", MAX_HISTORY_ITEMS);
    assert.equal(full.nextPosition, undefined, "exactly one full page");
    const over = new HistoryReadIndex(minuteRows(MAX_HISTORY_ITEMS + 1));
    const newest = over.candlePage(MINT, "1m", MAX_HISTORY_ITEMS);
    assert.deepEqual(over.candlePage(MINT, "1m", MAX_HISTORY_ITEMS, newest.nextPosition).items.map((c) => c.time),
      [BASE]);
  });

  test("current behaviour: an unknown position restarts at page one", () => {
    const trades = minuteRows(5);
    const markers = minuteRows(5, "fee-claim");
    const index = new HistoryReadIndex([...trades, ...markers]);
    const newest = index.tradePage(MINT, 2);
    assert.deepEqual(ids(newest.items), ids([trades[4]!, trades[3]!]));
    // An equal copy is not a position. Returned items are copies, so callers resolve the id.
    assert.deepEqual(index.tradePage(MINT, 2, newest.items[1]), newest);
    assert.deepEqual(index.tradePage(MINT, 2, row("unindexed", { slot: 3 })), newest);
    assert.deepEqual(index.markerPage(MINT, 2, structuredClone(markers[3]!)), index.markerPage(MINT, 2));
    assert.deepEqual(ids(index.markerPage(MINT, 2, markers[3]).items), ids([markers[4]!]));
    const candles = index.candlePage(MINT, "1m", 2);
    const time = BASE + 120;
    assert.deepEqual(index.candlePage(MINT, "1m", 2, String(time)).items.map((c) => c.time), [BASE, BASE + 60]);
    for (const position of ["", "abc", "0" + time, time + ".0", String(time + 1), String(BASE - 60)]) {
      assert.deepEqual(index.candlePage(MINT, "1m", 2, position), candles, JSON.stringify(position));
    }
  });

  test("views stay separate and return detached copies", () => {
    const mine = row("a", { slot: 1 });
    const other = row("b", { slot: 2, mint: OTHER });
    const unminted = row("c", { slot: 3, mint: undefined });
    const marker = row("d", { slot: 4, kind: "launch" });
    const lost = row("e", { slot: 5, kind: "launch", mint: undefined });
    const index = new HistoryReadIndex([mine, other, unminted, marker, lost]);
    assert.deepEqual(ids(index.tradePage(undefined, 9).items), ids([unminted, other, mine]));
    assert.deepEqual(ids(index.tradePage(MINT, 9).items), ids([mine]));
    assert.deepEqual(ids(index.tradePage(OTHER, 9).items), ids([other]));
    assert.deepEqual(ids(index.markerPage(MINT, 9).items), ids([marker]));
    assert.deepEqual(index.markerPage(OTHER, 9), { items: [], total: 0 });
    assert.deepEqual(index.tradePage("SyntheticUnseenMint", 9), { items: [], total: 0 });
    assert.deepEqual(index.candlePage("SyntheticUnseenMint", "1m", 9),
      { items: [], total: 0, orderingUncertain: false, unpricedTrades: 0 });
    const page = index.tradePage(MINT, 9);
    (page.items[0]!.payload as { price: number }).price = 999;
    index.candlePage(MINT, "1m", 9).items[0]!.close = 999;
    assert.equal((index.tradePage(MINT, 9).items[0]!.payload as { price: number }).price, 2);
    assert.equal(index.candlePage(MINT, "1m", 9).items[0]!.close, 2);
  });
});

/** Every bounded view of one index. A chart refusal keeps its reason. */
function observe(index: HistoryReadIndex, mint: string) {
  return {
    all: index.tradePage(undefined, MAX_HISTORY_ITEMS),
    trades: index.tradePage(mint, MAX_HISTORY_ITEMS),
    markers: index.markerPage(mint, MAX_HISTORY_ITEMS),
    candles: INTERVALS.map((interval) => chartOrRefusal(index, mint, interval)),
  };
}

function chartOrRefusal(index: HistoryReadIndex, mint: string, interval: Interval) {
  try {
    return index.candlePage(mint, interval, MAX_HISTORY_ITEMS);
  } catch (error) {
    return { refused: (error as { reason?: string }).reason };
  }
}

describe("HistoryReadIndex ordering and maintenance", () => {
  test("replay order: slot, known position, signature, numeric ordinal", () => {
    const expected = [
      row("y", { slot: 4 }),
      row("z", { slot: 5, transactionIndex: 2 }),
      row("a", { slot: 5, transactionIndex: 10 }),
      row("b", { slot: 5, index: 2 }),
      row("b", { slot: 5, index: 10 }),
      row("c", { slot: 5 }),
      row("a2", { slot: 6, transactionIndex: 0 }),
    ];
    const markers = expected.map((event) => row(event.signature,
      { slot: event.slot, index: event.index, kind: "settlement",
        ...(event.transactionIndex === undefined ? {} : { transactionIndex: event.transactionIndex }) }));
    for (const seed of [1, 2, 3, 4, 5]) {
      const batch = new HistoryReadIndex(shuffled([...expected, ...markers], seed));
      const appended = new HistoryReadIndex();
      for (const event of shuffled([...expected, ...markers], seed + 100)) appended.add(event);
      for (const index of [batch, appended]) {
        assert.deepEqual(ids(index.tradePage(undefined, 9).items), ids(expected).reverse(), "seed " + seed);
        assert.deepEqual(ids(index.tradePage(MINT, 9).items), ids(expected).reverse(), "seed " + seed);
        assert.deepEqual(ids(index.markerPage(MINT, 9).items), ids(markers), "seed " + seed);
      }
    }
  });

  test("candle open and close follow replay order, not delivery", () => {
    const trade = (signature: string, price: number, transactionIndex: number) => row(signature, {
      slot: 7, transactionIndex, blockTime: BASE, payload: { price, baseSize: 1n, quoteSize: BigInt(price) },
    });
    // Signature order disagrees with transaction order on purpose.
    const first = trade("z", 4, 0), middle = trade("m", 9, 1), low = trade("k", 1, 2), last = trade("a", 5, 3);
    const candle = { time: BASE, open: 4, high: 9, low: 1, close: 5, volumeBase: 4n, volumeQuote: 19n, trades: 4 };
    const batch = new HistoryReadIndex([last, low, middle, first]);
    const appended = new HistoryReadIndex();
    for (const event of [low, last, first, middle]) appended.add(event);
    appended.prepare([MINT]);
    for (const interval of INTERVALS) {
      assert.deepEqual(batch.candlePage(MINT, interval, 9).items, [candle], interval);
      assert.deepEqual(appended.candlePage(MINT, interval, 9).items, [candle], interval);
    }
  });

  test("shuffled batch loads and single appends give identical views", () => {
    const events = Array.from({ length: 360 }, (_, i) => row("s" + i, {
      slot: 100 + (i % 40), blockTime: BASE + (i % 40) * 37,
      kind: i % 5 === 0 ? "liquidity" : "trade", mint: i % 3 === 0 ? OTHER : MINT,
      ...(i % 7 === 0 ? {} : { transactionIndex: i % 4 }),
      payload: { price: 1 + (i % 11), baseSize: BigInt(i), quoteSize: BigInt(i * 3) },
    }));
    const reference = new HistoryReadIndex(events);
    for (const seed of [11, 12, 13]) {
      const batch = new HistoryReadIndex(shuffled(events, seed));
      const appended = new HistoryReadIndex();
      for (const event of shuffled(events, seed + 50)) {
        appended.add(event);
        // Preparing after every append exercises the in-place replacement of a candle.
        appended.prepare([event.mint!]);
      }
      for (const mint of [MINT, OTHER]) {
        assert.deepEqual(observe(batch, mint), observe(reference, mint), "batch, seed " + seed);
        assert.deepEqual(observe(appended, mint), observe(reference, mint), "appended, seed " + seed);
      }
    }
    const trades = events.filter((event) => event.kind === "trade");
    assert.equal(reference.tradePage(undefined, 1).total, trades.length);
    const volume = reference.candlePage(MINT, "1d", 9).items[0]!.volumeBase;
    assert.equal(volume, trades.filter((event) => event.mint === MINT)
      .reduce((sum, event) => sum + (event.payload as { baseSize: bigint }).baseSize, 0n));
  });

  test("remove undoes every row, candle and evidence counter from add", () => {
    const seeded = [row("a", { slot: 1, transactionIndex: 0 }), row("b", { slot: 90, transactionIndex: 0 })];
    const index = new HistoryReadIndex(seeded);
    const clean = observe(index, MINT);
    assert.deepEqual(clean.candles.map((page) => "refused" in page), INTERVALS.map(() => false));
    const extra = (payload: object, spec: Partial<RowSpec> = {}) => row("x",
      { slot: 2, transactionIndex: 0, payload: { price: 2, baseSize: 3n, quoteSize: 6n, ...payload }, ...spec });
    const invalid = { refused: "invalid-history" };
    // What each added row does to every interval. A null marks a row that still charts.
    const cases: ReadonlyArray<readonly [string, EventEnvelope, object | null]> = [
      ["unpriced", extra({ price: null }), null],
      ["bad precision", extra({ quoteDecimals: 256 }), invalid],
      ["bad quote mint type", extra({ quoteMint: 7 }), invalid],
      ["zero price", extra({ price: 0 }), invalid],
      ["negative time", extra({}, { blockTime: -1 }), invalid],
      ["second quote mint apart", extra({ quoteMint: "SyntheticQuote" }, { blockTime: BASE + 3 * 86_400 }),
        { refused: "mixed-denominations" }],
      // Current behaviour: one shared bucket reports the broader reason.
      ["second quote mint sharing a bucket", extra({ quoteMint: "SyntheticQuote" }), invalid],
      ["unknown position", row("x", { slot: 2 }), null],
    ];
    for (const [label, event, refusal] of cases) {
      index.add(event);
      index.prepare([MINT]);
      assert.equal(index.tradePage(MINT, 9).total, 3, label + " is retained as activity");
      for (const [i, interval] of INTERVALS.entries()) {
        const page = chartOrRefusal(index, MINT, interval);
        if (refusal !== null) {
          assert.deepEqual(page, refusal, label + " " + interval);
          continue;
        }
        assert.ok("items" in page, label + " " + interval);
        assert.equal(page.unpricedTrades, label === "unpriced" ? 1 : 0, label);
        assert.equal(page.orderingUncertain, label === "unknown position", label);
        const before = clean.candles[i]!;
        assert.ok("items" in before);
        if (label === "unpriced") assert.deepEqual(page.items, before.items, "no price, no candle change");
      }
      index.remove(event);
      index.prepare([MINT]);
      assert.deepEqual(observe(index, MINT), clean, label + " leaves no trace");
    }
    const marker = row("x", { slot: 2, kind: "graduation" });
    index.add(marker);
    assert.equal(index.markerPage(MINT, 9).total, 1);
    index.remove(marker);
    assert.deepEqual(observe(index, MINT), clean);
  });

  test("unpriced-only and foreign-chain charts are refused, not shown empty", () => {
    const unpriced = row("u", { slot: 1, payload: { price: null } });
    assert.throws(() => new HistoryReadIndex([unpriced]).candlePage(MINT, "1m", 9),
      { name: "ChartHistoryUnavailable", code: "chart-history-unavailable", reason: "unpriced-only" });
    const foreign = { ...row("f", { slot: 1, transactionIndex: 0 }), chain: "base" };
    const index = new HistoryReadIndex([foreign]);
    assert.throws(() => index.candlePage(MINT, "1m", 9, undefined, true), PageIdentityMismatch);
    assert.equal(index.candlePage(MINT, "1m", 9).total, 1, "only a page subject asserts the chain");
    index.remove(foreign);
    index.prepare([MINT]);
    assert.equal(index.candlePage(MINT, "1m", 9, undefined, true).total, 0);
    assert.throws(() => index.candlePage(MINT, "2m" as Interval, 9), { message: "unsupported candle interval" });
  });

  test("candles wait for prepare while trade pages update immediately", () => {
    const index = new HistoryReadIndex([row("a", { slot: 1, transactionIndex: 0 })]);
    index.add(row("b", { slot: 100, transactionIndex: 0, blockTime: BASE + 600 }));
    assert.equal(index.tradePage(MINT, 9).total, 2);
    assert.equal(index.candlePage(MINT, "1m", 9).total, 1);
    index.prepare([OTHER]);
    assert.equal(index.candlePage(MINT, "1m", 9).total, 1, "another mint's refresh");
    index.prepare([MINT]);
    assert.equal(index.candlePage(MINT, "1m", 9).total, 2);
  });

  test("current behaviour: the index trusts callers on add and remove", () => {
    const unknown = row("b", { slot: 2 });
    const index = new HistoryReadIndex([row("a", { slot: 1, transactionIndex: 0 }), unknown]);
    // A copy removes no row, yet its evidence counter still comes off the mint.
    index.remove(structuredClone(unknown));
    index.prepare([MINT]);
    assert.equal(index.tradePage(MINT, 9).total, 2);
    assert.equal(index.candlePage(MINT, "1m", 9).orderingUncertain, false);
    const unpriced = row("u", { slot: 3, payload: { price: null } });
    const only = new HistoryReadIndex([unpriced]);
    only.remove(structuredClone(unpriced));
    assert.equal(only.tradePage(MINT, 9).total, 1);
    assert.deepEqual(only.candlePage(MINT, "1m", 9),
      { items: [], total: 0, orderingUncertain: false, unpricedTrades: 0 });
    // De-duplication by canonical id is the store's job.
    const twice = new HistoryReadIndex([unknown]);
    twice.add(unknown);
    assert.equal(twice.tradePage(MINT, 9).total, 2);
  });
});

const QUIET: RunOptions = {
  logger: createLogger("runner", { sink: () => {}, salt: "synthetic" }),
  metrics: createObservabilityMetrics(),
};

/** Records the three store calls that prepareRun's write closure can make. */
function recordingStore() {
  const calls: string[] = [];
  const failures: DecodeFailure[] = [];
  const surface: Pick<FileEventStore, "append" | "recordDecodeFailures" | "recordHistoryGaps"> = {
    recordHistoryGaps: () => { calls.push("gaps"); },
    recordDecodeFailures: (rows) => { calls.push("failures"); failures.push(...rows); },
    append: (events) => { calls.push("append"); return { added: events.length, duplicates: 0 }; },
  };
  return { calls, failures, store: surface as unknown as FileEventStore };
}

const tx: RpcTransaction = {
  signature: "synthetic-tx", slot: 42, blockTime: BASE,
  transaction: { message: { accountKeys: [MINT] } }, meta: { err: null },
};

/** A decoder that throws `failing` times and then returns one trade. */
function flaky(failing: number) {
  const seen = { calls: 0 };
  const decoder = (): DecodedTrade[] => {
    seen.calls += 1;
    if (seen.calls <= failing) throw new Error("synthetic unsupported record");
    return [{ mint: MINT, price: 2, baseSize: 3n, quoteSize: 6n }];
  };
  return { seen, decoder };
}

/** Values outside the integers one to ten. A null is absent here: it takes the default. */
const REFUSED_LIMITS: readonly unknown[] = [0, -0, -1, 11, 1 + Number.EPSILON, 9.5, 10.5, Number.MIN_VALUE,
  Number.NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER, "3", "", 3n, true, false, [3], {}, new Number(3)];

describe("unknownFetchGap and decodeAttemptLimit fail closed", () => {
  test("unknownFetchGap returns a fresh gap with no slot or identity", () => {
    for (const source of SOURCES) {
      const gap = unknownFetchGap(source);
      assert.deepEqual(gap, { source, slot: null, reason: "fetch-unavailable" });
      assert.deepEqual(Object.keys(gap).sort(), ["reason", "slot", "source"]);
      (gap as HistoryGap).slot = 7;
      assert.equal(unknownFetchGap(source).slot, null, "a caller's edit is not shared");
    }
  });

  test("each bad evidence row becomes its own unknown gap", () => {
    const unknown = unknownFetchGap("bags");
    // No cap applies to gap evidence: the page limit is a read bound only.
    for (const count of [0, 1, 2, MAX_HISTORY_ITEMS + 1]) {
      const rows = Array.from({ length: count }, () => ({ slot: -1, reason: "fetch-expired" }));
      const gaps = fetchEvidence({ historyGaps: rows }, "bags");
      assert.equal(gaps.length, count);
      for (const gap of gaps) assert.deepEqual(gap, unknown);
    }
    const good = { slot: 8, reason: "fetch-expired" as const };
    assert.deepEqual(fetchEvidence({ historyGaps: [good, undefined, good] }, "bags"),
      [{ source: "bags", ...good }, unknown, { source: "bags", ...good }]);
    assert.deepEqual(fetchEvidence({ historyGaps: { length: 3 } }, "bags"), [unknown]);
  });

  test("current behaviour: sparse evidence holes are not unknown gaps", () => {
    const sparse = fetchEvidence({ historyGaps: new Array(3) }, "bark");
    assert.equal(sparse.length, 3);
    assert.deepEqual(Object.keys(sparse), []);
    const rows: unknown[] = new Array(2);
    rows[1] = null;
    const mixed: HistoryGap[] = fetchEvidence({ historyGaps: rows }, "bark");
    assert.equal(0 in mixed, false);
    assert.deepEqual(mixed[1], unknownFetchGap("bark"));
  });

  test("decodeAttemptLimit accepts only the integers one through ten", () => {
    for (let attempts = 1; attempts <= 10; attempts += 1) {
      assert.equal(decodeAttemptLimit({ maxDecodeAttempts: attempts }), attempts);
    }
    for (const options of [{}, { maxDecodeAttempts: undefined }, { maxDecodeAttempts: null }]) {
      assert.equal(decodeAttemptLimit(options as RunOptions), 2);
    }
    for (const value of REFUSED_LIMITS) {
      assert.throws(() => decodeAttemptLimit({ maxDecodeAttempts: value as number }),
        { name: "RangeError", message: "maxDecodeAttempts must be an integer between 1 and 10" },
        "limit " + String(value));
    }
  });

  test("the decoder stops at the limit; the last attempt counts", () => {
    for (let limit = 1; limit <= 10; limit += 1) {
      for (const [failing, quarantined] of [[limit - 1, false], [limit, true], [Infinity, true]] as const) {
        const { seen, decoder } = flaky(failing);
        const memory = recordingStore();
        const result = runOnce(memory.store, [tx], "pumpfun", decoder, { ...QUIET, maxDecodeAttempts: limit });
        const label = "limit " + limit + ", failing " + failing;
        assert.equal(seen.calls, limit, label);
        assert.equal(result.stats.stored, quarantined ? 0 : 1, label);
        assert.deepEqual(memory.failures, quarantined
          ? [{ source: "pumpfun", signature: "synthetic-tx", slot: 42, reason: "decode-error", attempts: limit }]
          : [], label);
      }
    }
  });

  test("a refused limit blocks every decoder call and store write", () => {
    const batch = Object.assign([tx], { historyGaps: [{ slot: 1, reason: "fetch-expired" as const }] }) as HistoryBatch;
    for (const value of REFUSED_LIMITS) {
      const { seen, decoder } = flaky(0);
      const memory = recordingStore();
      const options = { ...QUIET, maxDecodeAttempts: value as number };
      assert.throws(() => prepareRun(memory.store, batch, "pumpfun", decoder, options), RangeError, String(value));
      assert.equal(seen.calls, 0, String(value));
      assert.deepEqual(memory.calls, [], String(value));
    }
    // The same batch with an accepted limit does reach both, so the zero counts above are meaningful.
    const { seen, decoder } = flaky(0);
    const memory = recordingStore();
    runOnce(memory.store, batch, "pumpfun", decoder, QUIET);
    assert.equal(seen.calls, 1);
    assert.deepEqual(memory.calls, ["gaps", "failures", "append"]);
  });
});
