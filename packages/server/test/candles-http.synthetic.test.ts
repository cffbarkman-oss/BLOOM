import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import { MARKET_CANDLE_DISCLOSURE, MARKET_CANDLE_MAX_BUCKETS, MARKET_CANDLE_PATH, matchRoute, WIRE_ROUTES } from "@bark/api";
import { DISPLAY_ONLY, MAX_MARKET_CANDLES, MARKET_INTERVAL_SECONDS, MarketDataSeries,
  type MarketCandleResult, type MarketObservation } from "@bark/market";
import { createMarketHandler, type MarketOptions } from "../src/routes/market/http.js";
import { createRateLimiter } from "../src/rate-limit.js";

const fixture = {
  synthetic: true,
  chain: "solana-localnet",
  address: "synthetic-candle-asset",
  quoteMint: "synthetic-candle-quote",
  now: 500,
  base: 9007199254740993123n,
} as const;
const path = "/v1/market/" + fixture.address + "/candles";
const query = { chain: fixture.chain, interval: "1s", commitment: "finalized", from: "100", to: "104", limit: "2" };

function harness() {
  const unexpected = () => assert.fail("unexpected legacy or effect port");
  const events: MarketObservation[] = [
    { id: "synthetic-observed-a", slot: 10, blockTime: 100, commitment: "finalized",
      baseSize: fixture.base, quoteSize: fixture.base * 2n, quoteMint: fixture.quoteMint },
    { id: "synthetic-observed-b", slot: 12, blockTime: 102, commitment: "finalized",
      baseSize: 3n, quoteSize: 1n, quoteMint: fixture.quoteMint },
  ];
  let hidden = false, calls = 0;
  let transform = (result: MarketCandleResult): MarketCandleResult => result;
  const options: MarketOptions = {
    service: { search: unexpected, discovery: unexpected, project: unexpected, holders: unexpected, evidence: unexpected,
      quote: unexpected, review: unexpected, delist: unexpected,
      candles(asset, request) {
        calls++;
        if (hidden || asset.address === "synthetic-missing") return null;
        const series = new MarketDataSeries(asset);
        series.update(events.map(event => ({ ...event, commitment: request.commitment })));
        return transform({ synthetic: true, disclosure: DISPLAY_ONLY,
          candles: series.candles(request.interval, request.from, request.to), stats: series.stats24h(request.to) });
      } },
    idempotency: { begin: unexpected, complete: unexpected },
  };
  const build = (configured: MarketOptions | undefined) => createMarketHandler(undefined, configured,
    // A public read has no key to verify again, so it never asks for the time.
    createRateLimiter(fixture.now).consumeRoute, unexpected);
  const handler = build(options);
  const dispatch = async (target: string, payload?: string, configured = true) => {
    const url = new URL(target, "http://synthetic.invalid");
    const match = matchRoute("GET", url.pathname);
    assert.ok(match);
    const req = Object.assign(Readable.from(payload === undefined ? [] : [Buffer.from(payload)]),
      { synthetic: true, headers: {}, headersDistinct: {} }) as unknown as IncomingMessage;
    const response = await (configured ? handler : build(undefined))(req, url, match, fixture.now, "synthetic-candle-request");
    assert.equal(response.headers["cache-control"], "no-store");
    return response;
  };
  const read = (changes: Record<string, string> = {}, payload?: string) =>
    dispatch(path + "?" + new URLSearchParams({ ...query, ...changes }), payload);
  return { dispatch, read, events, calls: () => calls, hide: () => { hidden = true; },
    transform: (fn: typeof transform) => { transform = fn; } };
}

interface Page {
  readonly synthetic: true;
  readonly disclosure: string;
  readonly commitment: string;
  readonly candles: readonly { time: number; open: string | null; volumeBase: string | null; status: string;
    coverage: string; finality: string; priceRounding: string; priceRatios: { open: { numerator: string; denominator: string } | null } }[];
  readonly stats: { volumeBase: string | null; trades: number; coverage: string; usd: string; disclosure: string };
  readonly nextCursor: string | null;
}
const errorCode = (body: unknown) => (body as { error: { code: string } }).error.code;

test("market candle route contract agrees with the core's intervals, bound and disclosure", () => {
  assert.deepEqual(WIRE_ROUTES[MARKET_CANDLE_PATH]?.query?.interval?.schema.enum, Object.keys(MARKET_INTERVAL_SECONDS));
  assert.equal(MARKET_CANDLE_DISCLOSURE, DISPLAY_ONLY);
  assert.equal(MARKET_CANDLE_MAX_BUCKETS, MAX_MARKET_CANDLES);
});

test("observed candle pages retain gaps, precise string volumes and price ratios, stats and finality", async () => {
  const h = harness();
  const first = await h.read();
  assert.equal(first.status, 200);
  const page = first.body as Page;
  assert.equal(page.synthetic, true);
  assert.equal(page.disclosure, DISPLAY_ONLY);
  assert.equal(page.commitment, "finalized");
  assert.deepEqual(page.candles.map(c => c.time), [100, 101]);
  assert.equal(page.candles[0]?.open, "2");
  assert.equal(page.candles[0]?.volumeBase, fixture.base.toString());
  assert.equal(page.candles[0]?.finality, "finalized");
  assert.equal(page.candles[0]?.coverage, "partial");
  assert.deepEqual(page.candles[0]?.priceRatios.open, { numerator: (fixture.base * 2n).toString(), denominator: fixture.base.toString() });
  assert.equal(page.candles[1]?.status, "no-observations");
  assert.equal(page.candles[1]?.open, null);
  assert.equal(page.candles[1]?.volumeBase, null);
  assert.equal(page.candles[1]?.finality, "unknown");
  assert.equal(page.candles[1]?.coverage, "unknown");
  assert.equal(page.stats.usd, "unavailable");
  assert.equal(page.stats.disclosure, DISPLAY_ONLY);
  assert.equal(page.stats.trades, 2);
  assert.equal(page.stats.volumeBase, (fixture.base + 3n).toString());
  assert.ok(page.nextCursor);
  const second = await h.read({ cursor: page.nextCursor });
  assert.equal(second.status, 200);
  const tail = second.body as Page;
  assert.deepEqual(tail.candles.map(c => c.time), [102, 103]);
  assert.equal(tail.candles[0]?.priceRounding, "rounded");
  assert.deepEqual(tail.candles[0]?.priceRatios.open, { numerator: "1", denominator: "3" });
  assert.deepEqual(tail.stats, page.stats);
  assert.equal(tail.nextCursor, null);
  const confirmed = (await h.read({ commitment: "confirmed" })).body as Page;
  assert.equal(confirmed.candles[0]?.finality, "provisional");
});

test("continuations are scoped to the asset, chain, time range, commitment, and observed snapshot", async () => {
  const h = harness();
  const first = (await h.read()).body as Page;
  assert.ok(first.nextCursor);
  for (const change of [
    { chain: "other-localnet" }, { from: "101" }, { to: "105" }, { commitment: "confirmed" }, { interval: "1m", from: "60", to: "180" },
  ] as Record<string, string>[]) {
    const result = await h.read({ ...change, cursor: first.nextCursor });
    assert.equal(result.status, 400);
    assert.equal(errorCode(result.body), "invalid_cursor");
  }
  const other = await h.dispatch(path.replace(fixture.address, "other-synthetic-asset") + "?" +
    new URLSearchParams({ ...query, cursor: first.nextCursor }));
  assert.equal(other.status, 400);
  assert.equal(errorCode(other.body), "invalid_cursor");
  // A late observed trade modifying the earlier gap invalidates the cursor;
  // a caller cannot combine pages from two different aggregate snapshots.
  h.events.push({ id: "synthetic-late-observation", slot: 11, blockTime: 101, commitment: "finalized",
    baseSize: 3n, quoteSize: 5n, quoteMint: fixture.quoteMint });
  const stale = await h.read({ cursor: first.nextCursor });
  assert.equal(stale.status, 400);
  assert.equal(errorCode(stale.body), "invalid_cursor");
  const restarted = (await h.read()).body as Page;
  assert.equal(restarted.candles[1]?.status, "observed");
  h.hide();
  const removed = await h.read({ cursor: restarted.nextCursor! });
  assert.equal(removed.status, 404);
  assert.equal(errorCode(removed.body), "not_found");
});

test("malformed market candle ranges, selectors, query keys and read bodies fail before reading", async () => {
  const h = harness();
  const invalid: Record<string, string>[] = [
    { chain: "" }, { chain: "synthetic/chain" }, { chain: "synthetic-newline\n" }, { interval: "1ms" },
    { commitment: "processed" }, { from: "00" }, { from: "1.0" }, { from: "1e2" }, { from: "-1" },
    { to: "9007199254740992" }, { to: "100" }, { to: "1101" }, { interval: "1m" }, { limit: "0" },
    { limit: "201" }, { oracle: "none" },
  ];
  for (const change of invalid) {
    const result = await h.read(change);
    assert.equal(result.status, 400, JSON.stringify(change));
    assert.equal(errorCode(result.body), "bad_request");
  }
  for (const suffix of ["&chain=other", "&interval=1s", "&ignored=%FF", "&from=100"]) {
    const result = await h.dispatch(path + "?" + new URLSearchParams(query) + suffix);
    assert.equal(result.status, 400);
  }
  for (const asset of ["%FF", "%20", "synthetic%2Fasset"]) {
    const result = await h.dispatch(path.replace(fixture.address, asset) + "?" + new URLSearchParams(query));
    assert.equal(result.status, 400);
  }
  assert.equal((await h.dispatch(path)).status, 400);
  assert.equal((await h.read({}, "{}")).status, 400);
  assert.equal(errorCode((await h.read({ cursor: "" })).body), "invalid_cursor");
  assert.equal(errorCode((await h.read({ cursor: "a".repeat(4097) })).body), "invalid_cursor");
  assert.equal(h.calls(), 0);
  const unavailable = await h.dispatch(path + "?" + new URLSearchParams(query), undefined, false);
  assert.equal(unavailable.status, 501);
  assert.equal(errorCode(unavailable.body), "not_implemented");
});

test("malformed or wrong-commitment injected candle observations fail closed without reflecting data", async () => {
  const h = harness();
  for (const patch of [
    (r: MarketCandleResult) => ({ ...r, disclosure: "synthetic-invalid" }),
    (r: MarketCandleResult) => ({ ...r, synthetic: false }),
    (r: MarketCandleResult) => ({ ...r, candles: r.candles.slice(1) }),
    (r: MarketCandleResult) => ({ ...r, candles: [{ ...r.candles[0], finality: "provisional" }, ...r.candles.slice(1)] }),
    (r: MarketCandleResult) => ({ ...r, candles: [{ ...r.candles[0], high: "1e1" }, ...r.candles.slice(1)] }),
    (r: MarketCandleResult) => ({ ...r, candles: [r.candles[0], { ...r.candles[1], volumeBase: 0n }, ...r.candles.slice(2)] }),
    (r: MarketCandleResult) => ({ ...r, stats: { ...r.stats, asset: { ...r.stats.asset, chain: "wrong-chain" } } }),
    (r: MarketCandleResult) => ({ ...r, stats: { ...r.stats, usd: "observed" } }),
  ]) {
    h.transform(r => patch(r) as unknown as MarketCandleResult);
    const rejected = await h.read();
    assert.equal(rejected.status, 500);
    assert.equal(errorCode(rejected.body), "internal");
    assert.ok(!JSON.stringify(rejected.body).includes("synthetic-invalid"));
  }
  h.transform(r => { throw new Error(r.disclosure); });
  assert.equal((await h.read()).status, 500);
});
