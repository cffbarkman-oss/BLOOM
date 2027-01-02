import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { request as rawRequest, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ApiError } from "@bark/api";
import { hashKey, KeyStore, type Scope } from "@bark/auth";
import { FileEventStore } from "@bark/runner";
import {
  SearchIndex, type LiveAssetObservation, type LiveLiquidityObservation, type LiveRiskLevel, type LiveRiskObservation, type LiveTradingObservation,
  type SearchDocument, type SearchSources,
} from "@bark/search";
import { createServer, type LiveFeedReport, type SearchOptions } from "../src/index.js";
import { createLiveSearch, LIVE_SEARCH_TYPE, type LiveSearchBody, type LiveSearchSource } from "../src/server-live-search.js";

/*
 * Synthetic and offline. The server listens on 127.0.0.1 only, and the index is a real SearchIndex. The live tokens
 * claim `synthetic: false`, as those of a host's devnet feed do. Every mint, name and amount is made up.
 */

const NOW = 1_800_000_000, MAX_AGE = 60;
const iso = (at: number): string => new Date(at * 1000).toISOString();
const DIGITS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Distinct synthetic mints. A smaller number sorts first. */
function mint(n: number): string {
  const value = 65_536 + n;
  return "1".repeat(29) + DIGITS[Math.floor(value / 3364)]! + DIGITS[Math.floor(value / 58) % 58]! + DIGITS[value % 58]!;
}
const id = (n: number): string => "solana-devnet:" + mint(n);
const SOL = mint(60_000), USD = mint(60_001);

const market = (value: "open" | "paused" | "closed" = "open", age = 5): LiveTradingObservation =>
  ({ state: "observed", value, venue: "pumpswap", observedAt: iso(NOW - age) });
const pool = (quoteUnits: bigint, age = 5, quoteMint = SOL): LiveLiquidityObservation =>
  ({ state: "observed", venue: "pumpswap", quoteMint, quoteUnits, role: "pool", observedAt: iso(NOW - age) });
const scored = (level: LiveRiskLevel, age = 5, observed = 6, transfersChecked = true): LiveRiskObservation =>
  ({ state: "observed", level, coverage: { observed, total: 6 }, transfersChecked, observedAt: iso(NOW - age) });
/** A tradable token with known liquidity and risk, unless a field says otherwise. */
const token = (n: number, fields: Partial<LiveAssetObservation> = {}): LiveAssetObservation => ({
  synthetic: false, source: "live-projection", chain: "solana-devnet", commitment: "finalized", slot: 100, observedAt: iso(NOW - 5),
  mint: mint(n), name: "Cedar Coin", symbol: "CED" + n, origin: "external", ownerId: null, visibility: "public", state: "visible",
  trading: market(), liquidity: pool(1_000n), risk: scored("low"), ...fields,
});
function observe(index: SearchIndex, ...batch: LiveAssetObservation[]): void {
  assert.deepEqual(index.observeLiveAssets(batch).refused, []);
}

// What the JSON holds: every exact amount is decimal text.
type Wire<T> = T extends bigint ? string : T extends object ? { readonly [K in keyof T]: Wire<T[K]> } : T;
type Body = Wire<LiveSearchBody>;
type Of<Kind> = Extract<Body, { kind: Kind }>;
type Page = Of<"page">;

const actors = ["reader", "other", "trade", "unbound"] as const;
type Actor = typeof actors[number];
const credential = (actor: Actor): string => "bk_synthetic-live-search-" + actor;
const blocked = "synthetic-blocked-owner";

interface Answer<T> { readonly status: number; readonly headers: Headers; readonly text: string; readonly body: T }

/** A real listening server over one index. The test moves the clock and the feed. */
async function serve(t: TestContext, change: (live: LiveSearchSource) => Partial<SearchOptions> = live => ({ live })) {
  const index = new SearchIndex(), plain = new SearchIndex();
  const host = {
    now: NOW, feed: (): LiveFeedReport => ({ status: "live", synthetic: false, observedAt: NOW - 1 }), reads: 0, expiresAt: null as number | null,
    viewer: (actor: string): string | null => actor === "id-unbound" ? null : "viewer-" + actor,
  };
  const live: LiveSearchSource = {
    network: "solana-devnet", maxAgeSeconds: MAX_AGE, feed: () => { host.reads += 1; return host.feed(); },
    index: { searchLiveMarket: (...args) => { host.reads += 1; return index.searchLiveMarket(...args); } },
    // A viewer who blocked an owner no longer sees the tokens of that owner.
    canView: (viewerId, asset) => viewerId !== "viewer-id-reader" || asset.ownerId !== blocked,
  };
  const dir = mkdtempSync(join(tmpdir(), "bark-live-search-synthetic-"));
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")), now: () => host.now, logger: { log() {} },
    keys: new KeyStore(actors.map(actor => ({ id: "id-" + actor, hash: hashKey(credential(actor)), prefix: "synthetic",
      scopes: [actor === "trade" ? "trade" : "read"] satisfies Scope[], label: "synthetic fixture", createdAt: NOW,
      expiresAt: actor === "other" ? NOW + 30 : null }))),
    search: { synthetic: true, backend: plain, ...change(live),
      bind: credentialId => { const viewerId = host.viewer(credentialId); return viewerId === null ? null : { viewerId, canView: () => true }; } },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });
  const get = async <T = ApiError>(query: string, accept: string | null = LIVE_SEARCH_TYPE, actor: Actor | null = "reader"): Promise<Answer<T>> => {
    const response = await fetch("http://127.0.0.1:" + port + "/v1/search" + query, { headers: {
      ...(accept === null ? {} : { accept }), ...(actor === null ? {} : { authorization: "Bearer " + credential(actor) }) } });
    const text = await response.text();
    return { status: response.status, headers: response.headers, text, body: JSON.parse(text) as T };
  };
  return {
    index, plain, host, get,
    async read<Kind extends Body["kind"]>(kind: Kind, query = "", actor: Actor = "reader"): Promise<Of<Kind>> {
      const answer = await get<Body>(query, LIVE_SEARCH_TYPE, actor);
      assert.deepEqual([answer.status, answer.headers.get("content-type"), answer.headers.get("cache-control"), answer.body.kind],
        [200, LIVE_SEARCH_TYPE, "no-store", kind], answer.text);
      return answer.body as Of<Kind>;
    },
    /** A request that stays inside its handler: its chunked body is open until `finish`. */
    async held(actor: Actor) {
      const arrived = once(server, "request");
      const request = rawRequest({ host: "127.0.0.1", port, path: "/v1/search?q=cedar", headers: { accept: LIVE_SEARCH_TYPE,
        "transfer-encoding": "chunked", authorization: "Bearer " + credential(actor) } });
      const answered = once(request, "response") as Promise<[IncomingMessage]>;
      request.flushHeaders();
      await arrived;
      return { async finish() {
        request.end();
        const [response] = await answered;
        const chunks: Buffer[] = [];
        for await (const chunk of response) chunks.push(chunk as Buffer);
        return { status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) as Page & ApiError };
      } };
    },
  };
}

function assertError(answer: Answer<ApiError>, status: number, code: string): void {
  assert.deepEqual([answer.status, answer.body.error?.code, answer.headers.get("content-type"), answer.headers.get("cache-control")],
    [status, code, "application/json; charset=utf-8", "no-store"], answer.text);
}
const ids = (page: Page): string[] => page.items.map(item => item.id);
const next = (page: Page): string => "&cursor=" + encodeURIComponent(page.nextCursor ?? assert.fail("no next page"));

test("a live search finds, filters, sorts and pages live tokens with exact amounts", async t => {
  const h = await serve(t);
  observe(h.index, token(1, { liquidity: pool(9_007_199_254_740_993n) }), token(2, { liquidity: pool(9_007_199_254_740_992n), risk: scored("medium") }),
    token(3, { liquidity: pool(5_000n) }), token(4, { liquidity: pool(4_999n) }), token(5, { trading: market("paused") }),
    token(6, { liquidity: pool(9_000n), risk: scored("high") }), token(7, { liquidity: pool(9_000n, 5, USD) }), token(8, { name: "Birch", symbol: "BIR" }));
  const query = "?q=cedar&tradableOnly=true&quoteMint=" + SOL + "&minimumLiquidityUnits=5000&maximumRisk=medium&sort=liquidity";
  const first = await h.read("page", query + "&limit=2");
  assert.deepEqual([ids(first), first.total, first.unknownExcluded, first.query], [[id(1), id(2)], 3, 1, { kind: "text" }]);
  assert.deepEqual([first.synthetic, first.network, first.status, first.staleReasons, first.observedAt, first.asOf],
    [false, "solana-devnet", "live", [], NOW - 1, NOW]);
  // The page size may change. The amounts differ by one unit, which a JSON number could not show.
  const second = await h.read("page", query + "&limit=50" + next(first));
  assert.deepEqual([ids(second), second.total, "nextCursor" in second], [[id(3)], 3, false]);
  assert.deepEqual(first.items.map(item => item.liquidity.lastObserved?.quoteUnits), ["9007199254740993", "9007199254740992"]);

  const [item] = first.items;
  assert.ok(item);
  assert.deepEqual([item.availability, item.trading.state, item.risk.state, item.age.freshness, item.sale.state, item.open],
    [{ state: "tradable", reason: null }, "open", "known", "fresh", "unknown", { kind: "asset", id: id(1) }]);
  // A token's owner, visibility and moderation state stay on the server.
  assert.deepEqual(Object.keys(item).sort(), ["age", "availability", "chain", "id", "liquidity", "match", "mint", "name", "open", "origin",
    "risk", "sale", "sharedSymbol", "slot", "source", "symbol", "synthetic", "trading"]);

  assert.deepEqual(ids(await h.read("page", "?sort=risk")), [1, 3, 4, 5, 7, 8, 2, 6].map(id));
  assert.deepEqual([ids(await h.read("page", "?q=" + mint(8))), ids(await h.read("page", "?q=pine"))], [[id(8)], []]);
  // Without a query, or with an empty search box, every token is listed. The default page holds 20.
  for (const all of ["", "?q=", "?q=%20", "?tradableOnly=false"]) {
    const page = await h.read("page", all);
    assert.deepEqual([page.query, page.total, page.items.length], [null, 8, 8], all);
  }
  const link = await h.read("page", "?q=" + encodeURIComponent("https://example.com/token/x"));
  assert.deepEqual([link.query, link.total], [{ kind: "not-recognised", reason: "unsupported-host" }, 0]);
});

test("a token that is for sale opens its listing, with the exact price", async t => {
  const offer = { id: "synthetic-listing", quoteMint: SOL, price: { totalUnits: 9_007_199_254_740_993n } };
  const listings = { search: () => ({ state: "observed", total: 1, results: [{ address: { state: "observed", value: { chain: "solana-devnet", address: mint(2) } },
    sale: { state: "available", available: 1, offers: [offer] } }] }) } as unknown as NonNullable<LiveSearchSource["listings"]>;
  const h = await serve(t, live => ({ live: { ...live, listings } }));
  observe(h.index, token(1), token(2));
  const page = await h.read("page", "?q=cedar");
  assert.deepEqual(page.items.map(item => [item.id, item.sale.state, item.open]),
    [[id(1), "none", { kind: "asset", id: id(1) }], [id(2), "available", { kind: "listing", id: "synthetic-listing" }]]);
  assert.equal(page.items[1]?.sale.offers[0]?.price.totalUnits, "9007199254740993");
});

test("a misspelled filter gives 400, also while the feed is down", async t => {
  const h = await serve(t);
  observe(h.index, token(1));
  const working = h.host.feed;
  const misspelled = ["tradeableOnly=true", "TradableOnly=true", "tradableOnly=yes", "tradableOnly=", "tradableOnly=true&tradableOnly=true", "maxRisk=low",
    "maximumRisk=lwo", "maximumRisk=LOW", "maximumRisk=unknown", "minLiquidity=5", "minimumLiquidityUnits=5",
    "sort=liquidity", "sort=volume", "sort=", "limit=0", "limit=51", "limit=1.5", "limit=020", "query=cedar", "viewerId=other",
    "quoteMint=SOL", "quoteMint=" + SOL + "&minimumLiquidityUnits=-1", "quoteMint=" + SOL + "&minimumLiquidityUnits=1e3",
    "quoteMint=" + SOL + "&minimumLiquidityUnits=18446744073709551616", "q=%E0%A4", "q=" + "x".repeat(2_049)];
  for (const feed of [working, (): LiveFeedReport => ({ status: "unavailable" })]) {
    h.host.feed = feed;
    h.host.reads = 0;
    for (const query of misspelled) assertError(await h.get("?" + query), 400, "bad_request");
    assert.equal(h.host.reads, 0, "a refused request reads nothing");
    h.host.now += 60;
  }
  h.host.now = NOW + 120;
  h.host.feed = () => ({ status: "live", synthetic: false, observedAt: NOW + 119 });
  // The same filters, spelled right, are served.
  for (const query of ["tradableOnly=true", "maximumRisk=low", "sort=liquidity&quoteMint=" + SOL, "limit=50",
    "quoteMint=" + SOL + "&minimumLiquidityUnits=18446744073709551615"]) await h.read("page", "?" + query);
  assertError(await h.get("?q=!!!"), 400, "bad_request");
  assertError(await h.get("?q=cedar&tradableOnly=true", null), 400, "bad_request");
});

test("a changed list gives reset, and an unchanged one goes on", async t => {
  const h = await serve(t);
  const query = "?q=cedar&tradableOnly=true&limit=2";
  const fill = (slot: number, ...changed: LiveAssetObservation[]) => observe(h.index, ...[2, 3, 4, 5].map(n => token(n, { slot })), ...changed);
  fill(100);
  const first = await h.read("page", query);
  assert.deepEqual(ids(first), [id(2), id(3)]);
  const more = query + next(first);
  // A poll that changes nothing, and a token behind the page, move no token that was shown.
  fill(101, token(6, { slot: 101 }));
  const second = await h.read("page", more);
  assert.deepEqual([ids(second), second.total], [[id(4), id(5)], 5]);

  const changes: readonly [string, LiveAssetObservation, LiveAssetObservation][] = [
    ["a shown token was hidden", token(2, { slot: 102, state: "hidden" }), token(2, { slot: 103 })],
    ["a shown token stopped trading", token(3, { slot: 104, trading: market("paused", 4) }), token(3, { slot: 105, trading: market("open", 3) })],
    ["a new token comes first", token(1, { slot: 106 }), token(1, { slot: 107, state: "removed" })],
  ];
  for (const [name, change, undo] of changes) {
    observe(h.index, change);
    const reset = await h.read("reset", more);
    assert.deepEqual(Object.keys(reset).sort(), ["asOf", "kind", "network", "observedAt", "reason", "staleReasons", "status", "synthetic"], name);
    assert.equal(reset.reason, "results-changed");
    // Starting again gives the changed list.
    const again = await h.read("page", query);
    assert.notDeepEqual(ids(again), ids(first), name);
    assert.equal((await h.read("page", query + next(again))).items.length, 2);
    observe(h.index, undo);
    assert.equal((await h.read("page", more)).items.length, 2, name);
  }

  // A cursor belongs to one viewer, query, filter and order. Any other use is the client's mistake, not a change.
  for (const wrong of ["?q=coin&tradableOnly=true" + next(first), "?q=cedar" + next(first), query + "&sort=risk" + next(first), query + "&cursor=",
    query + "&cursor=lm1.2.x.y", more + next(first), "?q=!!!" + next(first)]) assertError(await h.get(wrong), 400, "invalid_cursor");
  assertError(await h.get(more, LIVE_SEARCH_TYPE, "other"), 400, "invalid_cursor");
  // The cursor outlives an outage.
  const working = h.host.feed;
  h.host.feed = () => ({ status: "unavailable" });
  await h.read("unavailable", more);
  h.host.feed = working;
  assert.deepEqual(ids(await h.read("page", more)), [id(4), id(5)]);
});

test("the plain form keeps its bytes", async t => {
  // Recorded from main before the live form existed.
  const project = '{"id":"project:plain-project","kind":"project","subjectId":"plain-project","title":"Cedar","ticker":"CED","address":null,' +
    '"label":null,"components":{"verifiedMatch":true,"exactAddress":false,"textMatch":3,"recency":1800000000,"barkLaunched":false}}';
  const other = '{"id":"token:plain-token","kind":"token","subjectId":"plain-token","title":"Cedar token","ticker":"CED","address":null,' +
    '"label":null,"components":{"verifiedMatch":false,"exactAddress":false,"textMatch":2,"recency":1800000000,"barkLaunched":false}}';
  const head = '{"synthetic":true,"rankingVersion":"search-rank-v1","total":2,"suggestions":["Cedar","CED","Cedar token"],"items":[';
  const doc: SearchDocument = { synthetic: true, kind: "project", id: "plain-project", title: "Cedar", ticker: "CED", text: "", address: null,
    ownerId: "plain-owner", visibility: "public", state: "visible", observedAt: NOW, barkLaunched: false, verifiedProject: true };
  for (const configured of [true, false]) {
    const h = await serve(t, live => configured ? { live } : {});
    h.plain.upsert(doc);
    h.plain.upsert({ ...doc, kind: "token", id: "plain-token", title: "Cedar token", verifiedProject: null });
    observe(h.index, token(1));
    for (const accept of [null, "*/*", "application/json", "application/json, " + LIVE_SEARCH_TYPE, LIVE_SEARCH_TYPE + ";q=0"]) {
      const answer = await h.get("?q=cedar", accept);
      assert.deepEqual([answer.status, answer.headers.get("content-type"), answer.text],
        [200, "application/json; charset=utf-8", head + project + "," + other + "]}"], String(accept));
    }
    const page = await h.get<{ nextCursor: string }>("?q=cedar&limit=1", null);
    assert.ok(page.text.startsWith(head + project + '],"nextCursor":"') && page.text.endsWith('"}'));
    const rest = await h.get("?q=cedar&limit=1&cursor=" + page.body.nextCursor, null);
    assert.equal(rest.text, head + other + "]}");
    assertError(await h.get("", null), 400, "bad_request");
    assert.equal(h.host.reads, 0, "the plain form never asks the live source");
    // Without a source, the live form is refused. Synthetic rows never stand in for live ones.
    if (!configured) assertError(await h.get("?q=cedar"), 501, "not_implemented");
  }
});

test("hidden tokens change no count, page, flag or cursor", async t => {
  const h = await serve(t);
  const hidden: readonly [string, Partial<LiveAssetObservation>][] = [
    ["hidden by a moderator", { state: "hidden" }], ["removed", { state: "removed" }], ["private", { visibility: "private" }],
    ["not decided yet", { state: "unknown", visibility: "unknown" }], ["of a blocked owner", { ownerId: blocked }],
    ["a fixture", { synthetic: true }], ["on another network", { chain: "solana-localnet" }],
  ];
  const withUnknown = { trading: { state: "unknown" } } as const;
  // An index with only hidden tokens reads like an empty one.
  const empty = await h.get("?q=cedar");
  for (const [at, [name, fields]] of hidden.entries()) {
    observe(h.index, token(at + 1, fields));
    for (const query of ["?q=cedar", "?q=" + mint(at + 1)]) assert.equal((await h.get(query)).text, empty.text, name);
  }
  assert.deepEqual(JSON.parse(empty.text), { kind: "unavailable", synthetic: false, network: "solana-devnet", status: "unavailable",
    reason: "nothing-observed", asOf: NOW });

  observe(h.index, token(20), token(21), token(22), token(23, withUnknown));
  const queries = ["?tradableOnly=true&limit=2", "?q=cedar&limit=2", "?q=ced20", "?q=pine"];
  const before = await Promise.all(queries.map(query => h.get<Page>(query)));
  const second = queries[0] + next(before[0]!.body);
  const rest = await h.get(second);
  assert.deepEqual(before.map(({ body }) => [body.total, body.unknownExcluded]), [[3, 1], [4, 0], [1, 0], [0, 0]]);
  for (const [at, [name, fields]] of hidden.entries()) {
    // One sorts first and would pass every filter. The other has an unknown fact. Both copy the symbol of a shown token.
    observe(h.index, token(at + 1, { slot: 101, symbol: "CED20", ...fields }), token(at + 10, { symbol: "CED20", ...withUnknown, ...fields }));
    const after = await Promise.all(queries.map(query => h.get(query)));
    assert.deepEqual(after.map(answer => answer.text), before.map(answer => answer.text), name);
    assert.equal((await h.get(second)).text, rest.text, name);
  }
  // The block belongs to one viewer. Another one counts both tokens of that owner.
  assert.equal((await h.read("page", "", "other")).total, 6);

  // Only `true` shows a token. A host check that fails, or answers later, hides them all.
  for (const canView of [() => { throw new Error("synthetic-policy-detail"); }, () => 1, async () => true]) {
    const answer = createLiveSearch({ network: "solana-devnet", maxAgeSeconds: MAX_AGE, index: h.index, feed: h.host.feed,
      canView: canView as unknown as LiveSearchSource["canView"] })({}, "viewer", NOW);
    assert.deepEqual([answer.kind, answer.status], ["unavailable", "unavailable"]);
  }
});

test("an unknown, failed, old or partial fact never passes a filter", async t => {
  const h = await serve(t);
  const risky = "maximumRisk=critical", rich = "minimumLiquidityUnits=0&quoteMint=" + SOL, tradable = "tradableOnly=true";
  const cases: readonly [string, Partial<LiveAssetObservation>, string][] = [
    ["trading not read", { trading: { state: "unknown" } }, tradable], ["trading read failed", { trading: { state: "unavailable" } }, tradable],
    ["old trading read", { trading: market("open", MAX_AGE + 1) }, tradable], ["liquidity of the open market not read", { liquidity: { state: "unknown" } }, tradable],
    ["liquidity read failed", { liquidity: { state: "unavailable" } }, rich], ["old liquidity", { liquidity: pool(10n ** 18n, MAX_AGE + 1) }, rich],
    ["liquidity in another asset", { liquidity: pool(10n ** 18n, 5, USD) }, rich], ["risk not read", { risk: { state: "unknown" } }, risky],
    ["risk read failed", { risk: { state: "unavailable" } }, risky], ["old risk", { risk: scored("low", MAX_AGE + 1) }, risky],
    ["a check without evidence", { risk: scored("low", 5, 5) }, risky], ["transfers not checked", { risk: scored("low", 5, 6, false) }, risky],
  ];
  observe(h.index, token(99), ...cases.map(([, fields], n) => token(n, fields)));
  for (const [n, [name, , filter]] of cases.entries()) {
    const page = await h.read("page", "?q=" + mint(n) + "&" + filter);
    assert.deepEqual([page.total, page.unknownExcluded, page.items], [0, 1, []], name);
  }
  // A known fact that fails the filter is no unknown one.
  const poor = await h.read("page", "?q=ced99&minimumLiquidityUnits=1001&quoteMint=" + SOL);
  assert.deepEqual([poor.total, poor.unknownExcluded], [0, 0]);
  assert.deepEqual(ids(await h.read("page", "?q=ced99&minimumLiquidityUnits=1000&quoteMint=" + SOL)), [id(99)]);
});

test("a stale or failed feed shows no token as tradable and is never an empty page", async t => {
  const h = await serve(t);
  observe(h.index, token(1), token(2));
  const more = "?tradableOnly=true&limit=1" + next(await h.read("page", "?tradableOnly=true&limit=1"));
  const report = (status: "live" | "stale", age: number) => (): LiveFeedReport => ({ status, synthetic: false, observedAt: NOW - age });
  for (const [feed, reasons] of [[report("stale", 1), ["feed-stale"]], [report("live", MAX_AGE + 1), ["expired"]], [report("live", -6), ["clock-mismatch"]],
    [report("stale", MAX_AGE + 1), ["feed-stale", "expired"]]] as const) {
    h.host.feed = feed;
    const page = await h.read("page", "?q=cedar");
    assert.deepEqual([page.status, page.staleReasons, page.total], ["stale", reasons, 2]);
    for (const item of page.items) {
      assert.deepEqual([item.availability, item.trading.state, item.liquidity.state, item.risk.state, item.age.freshness],
        [{ state: "unknown", reason: "trading-unknown" }, "unknown", "unknown", "unknown", "unknown"]);
      assert.deepEqual([item.trading.lastObserved, item.liquidity.lastObserved?.quoteUnits, item.risk.lastObserved?.level], ["open", "1000", "low"]);
    }
    const filtered = await h.read("page", "?tradableOnly=true");
    assert.deepEqual([filtered.status, filtered.total, filtered.unknownExcluded], ["stale", 0, 2]);
    assert.equal((await h.read("reset", more)).status, "stale");
  }
  for (const feed of [report("live", MAX_AGE), report("live", -5)]) {
    h.host.feed = feed;
    const page = await h.read("page", "?tradableOnly=true");
    assert.deepEqual([page.status, page.staleReasons, page.total], ["live", [], 2]);
  }

  const outages: readonly [() => LiveFeedReport, string][] = [[() => ({ status: "unavailable" }), "feed-unavailable"],
    [() => { throw new Error("synthetic-provider-detail"); }, "read-failed"]];
  for (const [feed, reason] of outages) {
    h.host.feed = feed;
    assert.deepEqual(await h.read("unavailable", "?q=cedar"), { kind: "unavailable", synthetic: false, network: "solana-devnet",
      status: "unavailable", reason, asOf: NOW });
  }
  for (const wrong of [{ status: "live", synthetic: true, observedAt: NOW }, { status: "live", observedAt: NOW }, { status: "fine", synthetic: false, observedAt: NOW },
    { status: "live", synthetic: false }, { status: "live", synthetic: false, observedAt: -1 }, { status: "live", synthetic: false, observedAt: iso(NOW) }]) {
    h.host.feed = () => wrong as unknown as LiveFeedReport;
    assertError(await h.get("?q=cedar"), 500, "internal");
  }
});

test("a live search needs the key, grant and quota of the route, checked again after the body", async t => {
  const h = await serve(t);
  observe(h.index, token(1));
  assertError(await h.get("", LIVE_SEARCH_TYPE, null), 401, "unauthorized");
  for (const actor of ["trade", "unbound"] as const) assertError(await h.get("", LIVE_SEARCH_TYPE, actor), 403, "unauthorized");
  assert.equal(h.host.reads, 0, "no refused caller reaches the source");

  const slow = await h.held("other");
  h.host.now = NOW + 20;
  const late = await slow.finish();
  assert.deepEqual([late.status, late.body.asOf, late.body.items[0]?.age.ageSeconds], [200, NOW + 20, 25], "the answer has the time at which it was read");
  const expiring = await h.held("other");
  h.host.now = NOW + 31;
  assert.deepEqual((await expiring.finish()).status, 401);
  const rebound = await h.held("reader");
  h.host.viewer = () => "someone-else";
  assert.deepEqual((await rebound.finish()).status, 403);

  h.host.viewer = () => "viewer-quota";
  // The live and the plain form share one window.
  for (let left = 59; left >= 0; left -= 1)
    assert.equal((await h.get("?q=cedar", left % 2 === 0 ? null : LIVE_SEARCH_TYPE)).headers.get("ratelimit-remaining"), String(left));
  assertError(await h.get("?q=cedar"), 429, "rate_limited");
});

test("a live search cannot be set up for mainnet, without an age limit or apart from the listing workflow", async t => {
  const workflow = {} as NonNullable<SearchSources["listingWorkflow"]>;
  for (const [change, message] of [
    [{ network: "solana" }, /only devnet and localnet/], [{ network: "solana-mainnet" }, /only devnet and localnet/],
    [{ maxAgeSeconds: 0 }, /age limit/], [{ maxAgeSeconds: 1.5 }, /age limit/], [{ maxAgeSeconds: undefined }, /age limit/],
  ] as const) await assert.rejects(serve(t, live => ({ live: { ...live, ...change } as unknown as LiveSearchSource })), message);
  const sources = { listingWorkflow: workflow, listingAllows: () => true };
  await assert.rejects(serve(t, live => ({ live, sources })), /share a listing workflow/);
  await assert.rejects(serve(t, live => ({ live: { ...live, listingWorkflow: workflow } })), /share a listing workflow/);
  await serve(t, live => ({ live: { ...live, listingWorkflow: workflow }, sources }));
});

test("the pages of any list hold each visible token once, whatever else is hidden", () => {
  // A fixed generator, so each run checks the same lists.
  let seed = 20_270_101;
  const random = (below: number): number => { seed = (seed * 48_271) % 2_147_483_647; return seed % below; };
  for (let run = 0; run < 60; run += 1) {
    const index = new SearchIndex();
    const size = 1 + random(12), limit = 1 + random(4);
    const shown = Array.from({ length: size }, (_, n) => n + 1).filter(() => random(3) !== 0);
    observe(index, ...Array.from({ length: size }, (_, n) => token(n + 1, { liquidity: pool(BigInt(random(3))) })));
    const read = createLiveSearch({ network: "solana-devnet", maxAgeSeconds: MAX_AGE, index, feed: () => ({ status: "live", synthetic: false, observedAt: NOW }),
      canView: (_viewer, asset) => shown.some(n => id(n) === asset.id) });
    const seen: string[] = [];
    for (let cursor: string | undefined, pages = 0; pages <= size; pages += 1) {
      const answer = read({ quoteMint: SOL, sort: "liquidity", limit, cursor }, "viewer", NOW);
      if (shown.length === 0) { assert.equal(answer.kind, "unavailable"); break; }
      assert.ok(answer.kind === "page" && answer.total === shown.length);
      seen.push(...answer.items.map(item => item.id));
      cursor = answer.nextCursor;
      if (cursor === undefined) break;
    }
    assert.deepEqual(seen.sort(), shown.map(id).sort(), "run " + run);
  }
});
