import assert from "node:assert/strict";
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { Readable } from "node:stream";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import fc from "fast-check";
import { MARKET_CANDLE_DISCLOSURE, MARKET_CANDLE_MAX_BUCKETS, MARKET_CANDLE_PATH, matchRoute, WIRE_ROUTES } from "@bark/api";
import { DISPLAY_ONLY, MAX_MARKET_CANDLES, MARKET_INTERVAL_SECONDS, MarketDataSeries,
  type MarketCandleResult, type MarketInterval, type MarketObservation } from "@bark/market";
import { fingerprint } from "../src/routes/launchpad/idempotency.js";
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

// ---- The cursor fingerprint ----

type Row = MarketCandleResult["candles"][number];
type Commitment = MarketObservation["commitment"];
const WIRE_KEYS = ["time", "open", "high", "low", "close", "volumeBase", "volumeQuote", "quoteMint", "trades", "status",
  "coverage", "finality", "orderingUncertain", "priceStatus", "priceRounding", "priceRatios"] as const satisfies readonly (keyof Row)[];
const asset = { chain: fixture.chain, address: fixture.address };
const upTo = (count: number) => Array.from({ length: count }, (_, index) => index);
const overJson = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (_key, item: unknown) => typeof item === "bigint" ? item.toString() : item));
/** The rows as a client gets them. The order of the keys counts too. */
const onTheWire = (rows: readonly Row[]) => overJson(rows.map(row => Object.fromEntries(WIRE_KEYS.map(key => [key, row[key]])))) as Page["candles"];

interface Range { readonly interval: MarketInterval; readonly commitment: Commitment; readonly from: number; readonly to: number }
const tenSeconds: Range = { interval: "1s", commitment: "finalized", from: 100, to: 110 };

function observed(events: readonly Omit<MarketObservation, "commitment">[], range: Range): MarketCandleResult {
  const series = new MarketDataSeries(asset);
  series.update(events.map(event => ({ ...event, commitment: range.commitment })));
  return { synthetic: true, disclosure: DISPLAY_ONLY, candles: series.candles(range.interval, range.from, range.to), stats: series.stats24h(range.to) };
}

/** One request against a service that answers with `result`. */
function ask(result: () => MarketCandleResult, range: Range, changes: Record<string, string>) {
  const h = harness();
  h.events.length = 0;
  h.transform(result);
  return h.read({ interval: range.interval, commitment: range.commitment, from: String(range.from), to: String(range.to), ...changes });
}

/** The scope as it was computed until now. The whole answer went through JSON, then the keys were sorted at every level. */
const formerScope = (result: MarketCandleResult, range: Range): string => fingerprint("market:candles:v1", fixture.address, overJson({
  synthetic: true, disclosure: DISPLAY_ONLY, asset, ...range, stats: result.stats,
  candles: result.candles.map(row => Object.fromEntries(WIRE_KEYS.map(key => [key, row[key]]))),
}));
const cursorParts = (cursor: string | null): unknown => cursor === null ? null : JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));

/** Follows the cursors to the end. Each page must be the next slice and must carry the former scope. */
async function walk(result: MarketCandleResult, range: Range, limit: number): Promise<number[]> {
  const rows = onTheWire(result.candles), scope = formerScope(result, range), sizes: number[] = [];
  let cursor: string | null = null, at = 0;
  do {
    const response = await ask(() => result, range, { limit: String(limit), ...(cursor === null ? {} : { cursor }) });
    assert.equal(response.status, 200);
    const page = response.body as Page, next = at + page.candles.length;
    assert.equal(JSON.stringify(page.candles), JSON.stringify(rows.slice(at, at + limit)));
    assert.deepEqual(page.stats, overJson(result.stats));
    assert.deepEqual(cursorParts(page.nextCursor), next === rows.length ? null : [1, scope, String(rows[next - 1]!.time)]);
    sizes.push(page.candles.length);
    [cursor, at] = [page.nextCursor, next];
  } while (cursor !== null);
  assert.equal(at, rows.length);
  return sizes;
}

const trade = (time: number, baseSize: bigint, quoteSize: bigint, more: Partial<MarketObservation> = {}) =>
  ({ id: "synthetic-" + time, slot: time, blockTime: time, baseSize, quoteSize, quoteMint: fixture.quoteMint as string | undefined, ...more });
/** Ten buckets with one of every kind, from `start` on. The second and the last are gaps. */
const everyKind = (start: number) => [
  trade(start, fixture.base, fixture.base * 2n),
  trade(start + 2, 3n, 1n),
  trade(start + 3, 5n, 7n, { quoteMint: undefined }),
  trade(start + 4, 5n, 7n), trade(start + 4, 5n, 7n, { id: "synthetic-other-quote-" + start, quoteMint: "synthetic-other-quote" }),
  trade(start + 5, 5n, 0n),
  trade(start + 6, 5n, 7n), trade(start + 6, 5n, 8n, { id: "synthetic-same-slot-" + start }),
  trade(start + 7, 2n, 5n, { quoteMint: 'synthetic "quote" \\ / \u2028 \u00e9 \ud83d\ude00 \ud800' }),
  trade(start + 8, fixture.base + 2n, fixture.base ** 2n),
];

test("every kind of row keeps the former cursor fingerprint", async () => {
  const pinned = { finalized: "df5c05b5441b370cec58603f4118fdf4672d54fded1bb2fe54e11757123f0f4a", confirmed: "63feed368787b5cdb6dc7cac28c3c1d90b21e39272a7a8893da61fd61e85c28d" };
  for (const commitment of ["finalized", "confirmed"] as const) {
    const range = { ...tenSeconds, commitment }, result = observed(everyKind(100), range);
    assert.deepEqual(result.candles.map(row => row.priceStatus), ["observed", "no-observations", "observed", "unknown-denomination",
      "mixed-denomination", "invalid-amount", "observed", "observed", "observed", "no-observations"]);
    const uncertain = result.candles[6]!;
    assert.deepEqual([uncertain.orderingUncertain, uncertain.open, uncertain.high, uncertain.close], [true, null, "1.6", null]);
    assert.ok(result.stats.volumeBase! > BigInt(Number.MAX_SAFE_INTEGER));
    // The code before this change gave these two values.
    assert.equal(formerScope(result, range), pinned[commitment]);
    assert.deepEqual(await walk(result, range, 3), [3, 3, 3, 1]);
  }
});

test("random trades keep the former fingerprint and the former pages", async () => {
  const amount = fc.oneof(fc.bigInt(0n, 20n), fc.bigInt(2n ** 53n, 2n ** 70n));
  const event = fc.record({ second: fc.integer({ min: 0, max: 719 }), slot: fc.integer({ min: 1, max: 6 }), base: amount, quote: amount,
    mint: fc.constantFrom(undefined, fixture.quoteMint, "synthetic-other-quote"), index: fc.constantFrom(undefined, 0, 1, 2) });
  await fc.assert(fc.asyncProperty(fc.array(event, { maxLength: 40, size: "max" }), fc.integer({ min: 1, max: 13 }),
    fc.constantFrom<Commitment>("finalized", "confirmed"), fc.boolean(), async (events, limit, commitment, minutes) => {
      const range: Range = minutes ? { interval: "1m", commitment, from: 120, to: 840 } : { interval: "1s", commitment, from: 120, to: 132 };
      const result = observed(events.map(({ second, slot, base, quote, mint, index }, id) => trade(120 + (minutes ? second : second % 12),
        base, quote, { id: "synthetic-random-" + id, slot, quoteMint: mint, transactionIndex: index })), range);
      const sizes = await walk(result, range, limit);
      assert.equal(sizes.length, Math.ceil(12 / limit));
    }), { seed: 7205, numRuns: 60 });
});

test("cursors lead through the same pages with 1, 50 or 200 rows each", async () => {
  const range = { ...tenSeconds, to: 330 }, result = observed(upTo(23).flatMap(ten => everyKind(100 + ten * 10)), range);
  assert.deepEqual(await walk(result, range, 1), upTo(230).map(() => 1));
  assert.deepEqual(await walk(result, range, 50), [50, 50, 50, 50, 30]);
  assert.deepEqual(await walk(result, range, 200), [200, 30]);
});

test("any changed value in the result ends the cursor", async () => {
  const result = observed(everyKind(100), tenSeconds), first = result.candles[0]!, [limit, at] = ["5", 5];
  const { nextCursor } = (await ask(() => result, tenSeconds, { limit })).body as Page;
  assert.ok(nextCursor);
  const withRow = (index: number, change: Partial<Row>): MarketCandleResult =>
    ({ ...result, candles: result.candles.map((row, i) => i === index ? { ...row, ...change } : row) });
  const changed: MarketCandleResult[] = [
    withRow(0, { trades: 2 }), withRow(0, { volumeBase: first.volumeBase! + 1n }), withRow(0, { volumeQuote: first.volumeQuote! + 1n }),
    withRow(0, { quoteMint: "synthetic-other-quote" }), withRow(0, { orderingUncertain: true }), withRow(0, { priceRounding: "rounded" }),
    withRow(3, { priceStatus: "mixed-denomination" }), withRow(0, { ...result.candles[1]!, time: first.time }),
    ...(["open", "high", "low", "close"] as const).flatMap(field => [withRow(0, { [field]: "3" }),
      ...(["numerator", "denominator"] as const).map(part =>
        withRow(0, { priceRatios: { ...first.priceRatios, [field]: { ...first.priceRatios[field]!, [part]: "7" } } }))]),
    // Behind the cursor, and in the statistics of the day.
    withRow(at + 1, { trades: 3 }), { ...result, stats: { ...result.stats, trades: result.stats.trades + 1 } },
    { ...result, stats: { ...result.stats, volumeBase: result.stats.volumeBase! + 1n } },
  ];
  assert.equal(changed.length, 23);
  const scopes = new Set([formerScope(result, tenSeconds)]);
  for (const other of changed) {
    // The changed result is a good answer on its own. Only the old cursor is refused.
    const fresh = await ask(() => other, tenSeconds, { limit });
    assert.equal(fresh.status, 200);
    scopes.add((cursorParts((fresh.body as Page).nextCursor) as string[])[1]!);
    const refused = await ask(() => other, tenSeconds, { limit, cursor: nextCursor });
    assert.deepEqual([refused.status, errorCode(refused.body)], [400, "invalid_cursor"]);
  }
  assert.equal(scopes.size, changed.length + 1);
  const same = (await ask(() => result, tenSeconds, { limit, cursor: nextCursor })).body as Page;
  assert.deepEqual(same.candles, onTheWire(result.candles.slice(at)));
});

test("an answer on one page computes no hash", async () => {
  const result = observed(everyKind(100), tenSeconds), { createHash } = crypto;
  const { nextCursor } = (await ask(() => result, tenSeconds, { limit: "4" })).body as Page;
  assert.ok(nextCursor);
  let hashes = 0;
  crypto.createHash = (...args) => { hashes++; return createHash(...args); };
  syncBuiltinESMExports();
  try {
    for (const [changes, size, more, expected] of [
      [{ limit: "10" }, 10, false, 0], [{ limit: "200" }, 10, false, 0], [{ limit: "9" }, 9, true, 1],
      // A cursor is always checked, even when its range would fit on one page.
      [{ limit: "10", cursor: nextCursor }, 6, false, 1], [{ limit: "2", cursor: nextCursor }, 2, true, 1],
    ] as const) {
      hashes = 0;
      const page = (await ask(() => result, tenSeconds, changes)).body as Page;
      assert.deepEqual([page.candles.length, page.nextCursor !== null, hashes], [size, more, expected], JSON.stringify(changes));
    }
  } finally { crypto.createHash = createHash; syncBuiltinESMExports(); }
  const whole = (await ask(() => result, tenSeconds, { limit: "10" })).body as Page;
  assert.equal(JSON.stringify(whole.candles), JSON.stringify(onTheWire(result.candles)));
  assert.equal((await ask(() => result, tenSeconds, { limit: "10", cursor: "AAAA" })).status, 400);
});

test("a bad row is refused on every page, also when it is not shown", async () => {
  const result = observed(everyKind(100), tenSeconds);
  const { nextCursor } = (await ask(() => result, tenSeconds, { limit: "2" })).body as Page;
  assert.ok(nextCursor);
  const selections: Record<string, string>[] = [{ limit: "1" }, { limit: "200" }, { limit: "1", cursor: nextCursor }];
  for (const index of upTo(10)) for (const change of [{ coverage: "complete" }, { time: 99 }, { trades: Infinity }, { priceRatios: undefined }]) {
    const bad = { ...result, candles: result.candles.map((row, i) => i === index ? { ...row, ...change } : row) } as unknown as MarketCandleResult;
    for (const changes of selections) {
      const response = await ask(() => bad, tenSeconds, changes);
      assert.deepEqual([response.status, errorCode(response.body)], [500, "internal"], JSON.stringify([index, change, changes]));
    }
  }
});

test("a page shows the hashed values and no undeclared field", async () => {
  const result = observed(everyKind(100), tenSeconds), first = result.candles[0]!;
  // This volume is another one at each read, and the row has fields that the contract does not know.
  const restless = (): MarketCandleResult => {
    let reads = 0n;
    const row = { ...first, get volumeBase() { return first.volumeBase! + ++reads; }, verified: true, note: "synthetic-internal" };
    return { ...result, candles: [row, ...result.candles.slice(1)] };
  };
  for (const limit of ["3", "200"]) {
    const page = (await ask(restless, tenSeconds, { limit })).body as Page, shown = BigInt(page.candles[0]!.volumeBase!);
    assert.ok(shown > first.volumeBase!);
    assert.deepEqual(Object.keys(page.candles[0]!), [...WIRE_KEYS]);
    const hashed = { ...result, candles: [{ ...first, volumeBase: shown }, ...result.candles.slice(1)] };
    assert.deepEqual(cursorParts(page.nextCursor), limit === "200" ? null : [1, formerScope(hashed, tenSeconds), "102"]);
  }
});

test("budget: a page of 1,000 candles", async t => {
  const range = { ...tenSeconds, to: 1_100 }, limit = "50";
  const result = observed(upTo(1_000).map(i => trade(100 + i, fixture.base + BigInt(i), fixture.base * 3n + BigInt(7 * i))), range);
  /** The median of some reads, each from the moment that the service has answered. Other processes can take the
   * processor away, and that is not the time of this code. So a read counts with its time on the clock or its
   * processor time, whichever is smaller. */
  const median = async (runs: number): Promise<number> => {
    const times: number[] = [];
    for (const _run of upTo(runs)) {
      let cpu = process.cpuUsage(), start = process.hrtime.bigint();
      const response = await ask(() => { cpu = process.cpuUsage(); start = process.hrtime.bigint(); return result; }, range, { limit });
      const clock = Number(process.hrtime.bigint() - start) / 1e6, { user, system } = process.cpuUsage(cpu);
      assert.equal(response.status, 200);
      times.push(Math.min(clock, (user + system) / 1000));
    }
    return times.sort((a, b) => a - b)[Math.ceil(runs / 2) - 1]!;
  };
  await median(20); // warm-up
  // A busy machine only makes reads slower, so the best of a few rounds is the closest to the truth.
  const rounds: number[] = [];
  while (rounds.length < 5 && !(Math.min(...rounds) < 15)) rounds.push(await median(21));
  t.diagnostic("p50 of each round: " + rounds.map(time => time.toFixed(2) + " ms").join(", "));
  assert.ok(Math.min(...rounds) < 15, "p50 " + Math.min(...rounds).toFixed(2) + " ms, budget 15 ms");
});
