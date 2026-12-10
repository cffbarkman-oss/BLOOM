import assert from "node:assert/strict";
import fs, { appendFileSync, mkdtempSync, readFileSync, rmSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { EventEnvelope } from "@bark/stream";
import { FileEventStore } from "../src/store.js";

const MINT = "synthetic-freshness-mint";
function path(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-store-freshness-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "events.synthetic.jsonl");
}
function trade(signature: string, blockTime: number): EventEnvelope & { synthetic: true } {
  return {
    synthetic: true, id: signature + ":pumpfun:trade:0", signature, source: "pumpfun",
    kind: "trade", mint: MINT, slot: blockTime, index: 0, blockTime,
    payload: { price: 1, baseSize: 1n, quoteSize: 1n },
  };
}
function encode(event: ReturnType<typeof trade>): string {
  return JSON.stringify(event, (_key, value) => typeof value === "bigint" ? value.toString() : value) + "\n";
}
const store = (file: string): FileEventStore => new FileEventStore(file);

test("AUD-169 a running reader reflects a separate writer's append and restart", t => {
  const file = path(t);
  const reader = store(file);
  const tradeReader = store(file);
  const first = trade("synthetic-first", 200);
  const second = trade("synthetic-second", 100);
  assert.equal(reader.size(), 0);
  store(file).append([first]);
  assert.equal(reader.size(), 1);
  assert.deepEqual(reader.snapshot(), [first]);
  assert.equal(tradeReader.tradeCountFor(MINT), 1);
  assert.deepEqual(tradeReader.tradesFor(MINT).map(trade => trade.timestamp), [200]);
  store(file).append([second]); // writer restart, same append-only file
  assert.deepEqual(reader.all(), [first, second]);
  assert.deepEqual(tradeReader.tradesFor(MINT).map(trade => trade.timestamp), [100, 200]);
  assert.equal(reader.healthState(), "ok");
  assert.equal(reader.lastEvent()?.blockTime, 100);
  assert.equal(readFileSync(file, "utf8"), encode(first) + encode(second), "readers must not write");

  // server-api-004: an unpriced row (price null, unknown quote) is excluded from candles and
  // counted; it no longer makes the reader's whole-mint chart unavailable.
  const unpriced = (event: ReturnType<typeof trade>, mint = MINT) => ({ ...event, mint,
    payload: { price: null, baseSize: 1n, quoteSize: 1n, quoteMint: "unknown" } }) as unknown as ReturnType<typeof trade>;
  const unavailable = (reason: string) => ({
    name: "ChartHistoryUnavailable", code: "chart-history-unavailable", reason, message: "chart history unavailable",
  });
  const charted = path(t);
  const chartReader = store(charted);
  store(charted).append([first, unpriced(trade("synthetic-unpriced", 150)), second]);
  const page = chartReader.candleHistoryPage(MINT, "1m", 10);
  assert.deepEqual(page.items.map(candle => [candle.time, candle.trades]), [[60, 1], [180, 1]]);
  assert.equal(page.unpricedTrades, 1);
  assert.equal(page.total, 2);
  assert.equal(chartReader.tradeHistoryPage(MINT, 10).total, 3, "the unpriced row is still retained as activity");
  // A mint with only unpriced rows has no chart price; it is unavailable, not an empty chart.
  store(charted).append([unpriced(trade("synthetic-unpriced-only", 300), "synthetic-unpriced-mint")]);
  assert.throws(() => chartReader.candleHistoryPage("synthetic-unpriced-mint", "1m", 10), unavailable("unpriced-only"));
  // Two quote denominations are never merged into one series: a typed, distinguishable condition.
  const usdc = trade("synthetic-second-quote", 400);
  store(charted).append([{ ...usdc, payload: { price: 1, baseSize: 1n, quoteSize: 1n, quoteMint: "synthetic-quote-mint", quoteDecimals: 6 } }]);
  assert.throws(() => chartReader.candleHistoryPage(MINT, "1m", 10), unavailable("mixed-denominations"));
});

test("AUD-175 newest event time is a monotonic maximum independent of append order", t => {
  const file = path(t);
  const writer = store(file);
  const newest = trade("synthetic-newest", 200);
  const older = trade("synthetic-older", 100);
  assert.equal(writer.newestEventTime(), null);
  assert.equal(writer.lastAppendedAt(), null);
  writer.append([newest]);
  const reader = store(file);
  assert.equal(reader.newestEventTime(), 200);
  assert.equal(reader.lastAppendedAt(), 200);
  writer.append([older]);
  for (const view of [writer, reader, store(file)]) {
    assert.equal(view.newestEventTime(), 200);
    assert.equal(view.lastAppendedAt(), 100);
  }
  writer.append([newest]); // no durable row for an identical replay
  assert.equal(writer.lastAppendedAt(), 100);
  const enriched = { ...newest, transactionIndex: 1 };
  writer.append([enriched]); // a compatible enrichment does add a persisted row
  for (const view of [writer, reader, store(file)]) {
    assert.equal(view.newestEventTime(), 200);
    assert.equal(view.lastAppendedAt(), 200);
    assert.equal(view.size(), 2);
  }
});

test("AUD-169 a torn external tail is explicitly stale until a complete record can be read", t => {
  const file = path(t);
  store(file).append([trade("synthetic-first", 100)]);
  const reader = store(file);
  const record = encode(trade("synthetic-second", 200));
  appendFileSync(file, record.slice(0, -5));
  assert.equal(reader.healthState(), "stale-unknown");
  assert.equal(reader.size(), 1);
  appendFileSync(file, record.slice(-5));
  assert.equal(reader.size(), 2);
  assert.equal(reader.healthState(), "ok");
});

test("AUD-169 a changed oversized file or disappearing path is not a fresh empty view", t => {
  const file = path(t);
  const first = trade("synthetic-first", 100);
  store(file).append([first]);
  const reader = store(file);
  truncateSync(file, 64 * 1024 * 1024);
  assert.equal(reader.healthState(), "stale-unknown");
  assert.deepEqual(reader.snapshot(), [first]);
  rmSync(file);
  assert.equal(reader.healthState(), "stale-unknown");
  assert.deepEqual(reader.snapshot(), [first]);
  writeFileSync(file, encode(trade("synthetic-replacement", 50)));
  assert.equal(reader.healthState(), "stale-unknown");
  assert.deepEqual(reader.snapshot(), [first]);
});

test("AUD-169 same-size external edits and truncation are unsupported, not silently reloaded", t => {
  const file = path(t);
  const first = trade("synthetic-first", 100);
  const replacement = trade("synthetic-other", 100);
  store(file).append([first]);
  const reader = store(file);
  assert.equal(encode(first).length, encode(replacement).length);
  writeFileSync(file, encode(replacement));
  // Guarantee an observable change in metadata even on coarse-timestamp filesystems.
  utimesSync(file, 1, 2);
  assert.deepEqual(reader.healthObservation(), {
    state: "stale-unknown", history: null, events: null, lastAppendedAt: null, newestEventTime: null,
  });
  assert.deepEqual(reader.snapshot(), [first]);
  assert.throws(() => reader.append([trade("synthetic-attempt", 200)]), /stale/);
  assert.equal(readFileSync(file, "utf8"), encode(replacement));
  truncateSync(file, 0);
  assert.equal(reader.healthState(), "stale-unknown");
});

test("AUD-169 a finished corrupt line is observed as degraded without inventing recency", t => {
  const file = path(t);
  const first = trade("synthetic-first", 100);
  store(file).append([first]);
  const reader = store(file);
  appendFileSync(file, '{"synthetic": true, "malformed": true}\n');
  const observation = reader.healthObservation();
  assert.equal(observation.state, "degraded");
  assert.equal(observation.events, 1);
  assert.equal(observation.history?.malformedRows, 1);
  assert.equal(observation.newestEventTime, 100);
  assert.equal(observation.lastAppendedAt, 100);
});

test("AUD-169 concurrent append during a refresh does not publish a mismatched image", t => {
  const file = path(t);
  const writer = store(file);
  writer.append([trade("synthetic-first", 100)]);
  const reader = store(file);
  writer.append([trade("synthetic-second", 200)]);
  const originalRead = fs.readSync;
  // Simulate an ordinary writer append after the reader has captured its bounded bytes.
  const race = t.mock.method(fs, "readSync", ((...args: Parameters<typeof fs.readSync>) => {
    const n = originalRead(...args);
    writer.append([trade("synthetic-third", 300)]);
    return n;
  }) as typeof fs.readSync);
  syncBuiltinESMExports();
  try {
    assert.deepEqual(reader.healthObservation(), {
      state: "stale-unknown", history: null, events: null, lastAppendedAt: null, newestEventTime: null,
    });
  } finally {
    race.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(reader.size(), 3);
  assert.equal(reader.healthState(), "ok");
  assert.equal(reader.newestEventTime(), 300);
});
