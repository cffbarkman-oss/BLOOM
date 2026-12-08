import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { FileEventStore, MAX_HISTORY_ITEMS } from "@bark/runner";
import type { EventEnvelope } from "@bark/stream";
import { createServer, type PageRegistration } from "../src/server.js";

const mint = "synthetic-history";
const registration: PageRegistration = {
  identity: { mint, chain: "solana", symbol: "TST", name: "Synthetic", decimals: 6 },
  cost: { platformFeeBps: 0, priorityLamports: 0n, rentLamports: 0n, totalLamports: 0n },
  concentration: { holders: 1, top10Bps: 0, hhi: 0 },
  flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 },
  launch: { targetLamports: 1n, raisedLamports: 0n, reservedReleasedBps: 0 },
  authenticity: { verified: false, warnings: [] },
};

function observation(slot: number, blockTime: number, kind: "trade" | "launch" = "trade", subject = mint) {
  const signature = "synthetic-history-" + slot;
  return {
    synthetic: true as const, id: signature + ":pumpfun:" + kind + ":0", signature,
    slot, transactionIndex: 0, index: 0, kind, source: "pumpfun" as const,
    mint: subject, blockTime,
    payload: kind === "trade" ? { baseSize: 1n, quoteSize: 1n, price: slot } : { label: "Synthetic launch" },
  };
}

/** The indexer's unknown-quote row: activity without a chart price. */
function unpricedObservation(slot: number, blockTime: number) {
  return { ...observation(slot, blockTime), payload: { price: null, baseSize: 1n, quoteSize: 1n, quoteMint: "unknown" } };
}

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-history-window-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  const store = new FileEventStore(path);
  const server = createServer({ store, pages: new Map([[mint, registration]]), now: () => 1_700_000_000 });
  // Observe work at the boundary: indexed HTTP reads must not request unbounded snapshots or series.
  let fullReads = 0;
  const snapshot = store.snapshot.bind(store);
  store.snapshot = () => { fullReads++; return snapshot(); };
  const tradesFor = store.tradesFor.bind(store);
  store.tradesFor = subject => { fullReads++; return tradesFor(subject); };
  const pageTradeSeries = store.pageTradeSeries.bind(store);
  store.pageTradeSeries = subject => { fullReads++; return pageTradeSeries(subject); };
  return {
    synthetic: true as const,
    store, path, fullReads: () => fullReads,
    get(path: string, expected = 200) {
      let status = 0;
      let body = "";
      let headers: Record<string, string> = {};
      const response = Object.assign(new EventEmitter(), {
        headersSent: false,
        writeHead(code: number, values: Record<string, string>) {
          status = code;
          headers = values;
          response.headersSent = true;
        },
        end(payload: string) {
          body = payload;
          response.emit("finish");
          response.emit("close");
        },
        destroy() { response.emit("close"); },
      });
      server.emit("request", { method: "GET", url: path, headers: {} }, response);
      assert.equal(status, expected, path);
      return { headers, body };
    },
  };
}

interface ChartResponse {
  candles: Array<{ time: number; trades: number; open: number; close: number }>;
  partial?: true;
  nextCursor?: string;
}

test("AUD-177: ordinary trade and marker pages use mint-local indices and exclusive continuation", t => {
  const h = fixture(t);
  h.store.append([
    observation(3, 180), observation(2, 120), observation(4, 240), observation(5, 300, "trade", "synthetic-other"),
    observation(8, 180, "launch"), observation(7, 120, "launch"),
  ]);
  const path = "/trades?mint=" + mint + "&limit=2";
  const first = JSON.parse(h.get(path).body) as { items: EventEnvelope[]; nextCursor?: string };
  assert.deepEqual(first.items.map(row => row.slot), [4, 3]);
  assert.ok(first.nextCursor);
  const second = JSON.parse(h.get(path + "&cursor=" + first.nextCursor).body) as typeof first;
  assert.deepEqual(second.items.map(row => row.slot), [2]);
  const markerPath = "/tokens/" + mint + "/markers?limit=1";
  const markers = JSON.parse(h.get(markerPath).body);
  assert.deepEqual(markers.markers.map((row: { time: number }) => row.time), [120]);
  assert.equal(markers.events, 2);
  assert.equal(markers.partial, true);
  assert.ok(markers.nextCursor);
  const rest = JSON.parse(h.get(markerPath + "&cursor=" + markers.nextCursor).body);
  assert.deepEqual(rest.markers.map((row: { time: number }) => row.time), [180]);
  assert.equal(rest.events, 2);
  assert.equal(rest.nextCursor, undefined);
  assert.equal(h.fullReads(), 0);
});

test("AUD-177: candle pages preserve whole buckets, including after ordinary backfill and separate-writer refresh", t => {
  const h = fixture(t);
  h.store.append([observation(3, 180), observation(1, 120), observation(4, 240), observation(2, 120)]);
  const route = "/tokens/" + mint + "/candles?interval=1m&limit=2";
  const first = JSON.parse(h.get(route).body) as ChartResponse;
  assert.deepEqual(first.candles.map(candle => candle.time), [180, 240]);
  assert.equal(first.partial, true);
  assert.ok(first.nextCursor);
  const writer = new FileEventStore(h.path);
  writer.append([observation(5, 300)]);
  const older = JSON.parse(h.get(route + "&cursor=" + first.nextCursor).body) as ChartResponse;
  assert.deepEqual(older.candles.map(candle => [candle.time, candle.trades, candle.open, candle.close]), [[120, 2, 1, 2]]);
  assert.equal(older.nextCursor, undefined);
  assert.equal(h.fullReads(), 0);
});

test("AUD-177: SVG and registered page continuation identify older complete candles without unbounded history reads", t => {
  const h = fixture(t);
  h.store.append([observation(1, 120), observation(2, 180), observation(3, 240)]);
  const root = "/tokens/" + mint;
  for (const path of [root + "?limit=2", root + "/page?limit=2", root + "/chart.svg?limit=2"]) {
    const first = h.get(path);
    const cursor = first.headers["x-bark-history-cursor"];
    assert.equal(first.headers["x-bark-history-partial"], "true");
    assert.ok(cursor);
    const next = h.get(path + "&cursor=" + cursor);
    assert.equal(next.headers["x-bark-history-cursor"], undefined);
    if (path.includes("/page")) assert.match(first.body, /history \(bounded window\)/);
    else if (path === root + "?limit=2") {
      const page = JSON.parse(first.body);
      assert.equal(page.partial, true);
      assert.equal(page.nextCursor, cursor);
      assert.deepEqual(page.page.candles.map((row: { time: number }) => row.time), [180, 240]);
    }
  }
  assert.equal(h.fullReads(), 0);

  // CLAUDE-server-api-004: unpriced trades are excluded from candles and counted on every chart route.
  h.store.append([unpricedObservation(4, 250)]);
  for (const path of [root + "/candles", root + "/chart.svg"]) {
    assert.equal(h.get(path).headers["x-bark-history-unpriced-trades"], "1", path);
  }
  const counted = "chart (trades with an unknown price excluded: 1)";
  assert.ok(JSON.parse(h.get(root).body).missing.includes(counted));
  assert.ok(h.get(root + "/page").body.includes(counted));

  // A second quote denomination makes the chart alone unavailable: no 500, the page keeps its panels.
  h.store.append([{ ...observation(5, 300), payload: { price: 1, baseSize: 1n, quoteSize: 1n, quoteMint: "synthetic-quote", quoteDecimals: 6 } }]);
  for (const path of [root + "/candles", root + "/chart.svg"]) {
    const unavailable = h.get(path, 404);
    assert.equal(unavailable.headers["x-bark-chart-unavailable"], "mixed-denominations", path);
    assert.equal(unavailable.headers["cache-control"], "no-store", path);
    assert.equal(JSON.parse(unavailable.body).error.code, "not_found", path);
  }
  const mixed = JSON.parse(h.get(root).body);
  assert.deepEqual(mixed.page.candles, []);
  assert.equal(mixed.page.identity.mint, mint);
  assert.deepEqual(mixed.page.concentration, { holders: 1, top10Bps: 0, hhi: 0 });
  assert.ok(mixed.missing.includes("chart (trades in more than one quote denomination; not merged into one series)"));
  assert.ok(mixed.missing.includes("risk"));
  assert.match(h.get(root + "/page").body, /not merged into one series/);

  // A mint whose only trades are unpriced has no chart price, which is not "no trades".
  const only = fixture(t);
  only.store.append([unpricedObservation(9, 60)]);
  for (const path of [root + "/candles", root + "/chart.svg"]) {
    assert.equal(only.get(path, 404).headers["x-bark-chart-unavailable"], "unpriced-only", path);
  }
  const unpricedOnly = JSON.parse(only.get(root).body);
  assert.deepEqual(unpricedOnly.page.candles, []);
  assert.ok(unpricedOnly.missing.includes("chart (no trade with a known price is stored)"));
  assert.match(only.get(root + "/page").body, /no trade with a known price is stored/);
});


test("AUD-177: history budgets cap ordinary indexed pages and detached reads preserve the next window", t => {
  const h = fixture(t);
  const observations = Array.from({ length: MAX_HISTORY_ITEMS + 2 }, (_, i) => observation(i + 1, (i + 1) * 60));
  h.store.append(observations);
  const first = h.store.candleHistoryPage(mint, "1m", MAX_HISTORY_ITEMS + 2);
  assert.equal(first.items.length, MAX_HISTORY_ITEMS);
  assert.equal(first.total, MAX_HISTORY_ITEMS + 2);
  assert.ok(first.nextPosition);
  first.items[0]!.close = 12345;
  assert.notEqual(h.store.candleHistoryPage(mint, "1m", MAX_HISTORY_ITEMS).items[0]!.close, 12345);
  const oldest = h.store.candleHistoryPage(mint, "1m", MAX_HISTORY_ITEMS, first.nextPosition);
  assert.deepEqual(oldest.items.map(candle => candle.time), [60, 120]);
  assert.equal(oldest.nextPosition, undefined);
  const response = JSON.parse(h.get("/tokens/" + mint + "/candles").body) as ChartResponse;
  assert.equal(response.candles.length, MAX_HISTORY_ITEMS);
  assert.equal(response.partial, true);
  assert.ok(response.nextCursor);
  assert.equal(h.fullReads(), 0);
});

test("AUD-177: a temporarily unavailable journal leaves explicitly stale last-known history", t => {
  const h = fixture(t);
  h.store.append([observation(1, 60)]);
  // CLAUDE-server-api-005: the other routes that read the retained view carry the same marker.
  const viewRoutes = ["/launches", "/tokens/search", "/tokens/" + mint + "/metrics"];
  for (const path of viewRoutes) assert.equal(h.get(path).headers["x-bark-history-stale"], undefined, path);
  rmSync(h.path);
  for (const path of viewRoutes) {
    const retained = h.get(path);
    assert.equal(retained.headers["x-bark-history-stale"], "true", path);
    assert.equal(retained.headers["cache-control"], "no-store", path);
  }
  assert.equal(JSON.parse(h.get("/launches").body).total, 1);
  assert.equal(JSON.parse(h.get("/tokens/" + mint + "/metrics").body).trades, 1);
  const response = h.get("/tokens/" + mint + "/candles");
  const body = JSON.parse(response.body);
  assert.equal(body.stale, true);
  assert.equal(body.candles.length, 1);
  assert.equal(response.headers["x-bark-history-stale"], "true");
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(h.get("/tokens/" + mint + "/page").headers["x-bark-history-stale"], "true");
});
