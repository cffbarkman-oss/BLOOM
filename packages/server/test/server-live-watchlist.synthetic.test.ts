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
import { PrivateWatchlistStore, type SavedWatchlist } from "@bark/market";
import type { AccountReference } from "@bark/project";
import { createVenueRegistry, LiveProjectionFeed, type LiveObservation } from "@bark/projection";
import { FileEventStore } from "@bark/runner";
import type { liveTokenFacts as LiveTokenFacts } from "../../market/dist/src/live-token-facts.js";
import { createServer, type LiveFeedReport, type R2Options, type R2WatchlistPorts } from "../src/index.js";
import {
  createLiveWatchlists, LIVE_WATCHLIST_TYPE, type LiveWatchedToken, type LiveWatchlistBody, type LiveWatchlistFacts, type LiveWatchlistSource,
} from "../src/server-live-watchlist.js";

/*
 * Synthetic and offline. The server listens on 127.0.0.1 only. The lists are in a real PrivateWatchlistStore, and the
 * facts come from the real liveTokenFacts over a real LiveProjectionFeed. That feed marks its model `synthetic: false`,
 * as a host's devnet feed does. Every mint, signature and amount is made up.
 */

// @bark/market does not export this lookup from its root yet. The type above proves that it fits the source.
const { liveTokenFacts } = await import(new URL("../../../market/dist/src/live-token-facts.js", import.meta.url).href) as
  { liveTokenFacts: typeof LiveTokenFacts };

const NOW = 1_800_000_000, MAX_AGE = 30, MAX_TRADE_AGE = 60;
const DIGITS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const digits = (n: number): string => DIGITS[Math.floor(n / 3364)]! + DIGITS[Math.floor(n / 58) % 58]! + DIGITS[n % 58]!;
/** Base58 text of 32 and of 64 bytes. Both are almost only zero bytes. */
const mint = (n: number): string => "1".repeat(29) + digits(65_536 + n);
const signature = (n: number): string => "1".repeat(61) + digits(65_536 + n);
const id = (n: number): string => "solana-devnet:" + mint(n);
const SOL = mint(60_000), HOLDER = mint(60_001);
const PUMP = [...createVenueRegistry().values()].find(entry => entry.name === "pump.fun")!.programId;
/** Above 2^53, where a JavaScript number is already wrong. */
const BASE = 9_007_199_254_740_993n, QUOTE = 9_007_199_254_740_995n;

/** One trade of each token, `age` seconds ago. */
const trades = (tokens: readonly number[], age = 10): LiveObservation => ({
  commitment: "finalized", programId: PUMP,
  events: tokens.map(n => ({ id: signature(n) + ":pumpfun:trade:0", kind: "trade", source: "pumpfun", slot: 1_000 - age, index: 0,
    blockTime: NOW - age, signature: signature(n), mint: mint(n),
    payload: { price: 0.5, baseSize: BASE, quoteSize: QUOTE, quoteMint: SOL, quoteDecimals: 9, trader: HOLDER, side: "buy" } })),
  transactions: tokens.map(n => ({ signature: signature(n), slot: 1_000 - age,
    transaction: { message: { accountKeys: [HOLDER] }, signatures: [signature(n)] },
    meta: { err: null, preTokenBalances: [], postTokenBalances: [{ accountIndex: 0, mint: mint(n), uiTokenAmount: { amount: "7", decimals: 6 } }] } })),
});

type Of<Kind> = Extract<LiveWatchlistBody, { kind: Kind }>;
interface Answer<T> { readonly status: number; readonly headers: Headers; readonly text: string; readonly body: T }

const actors = ["reader", "other", "expiring", "trade", "unbound"] as const;
type Actor = typeof actors[number];
const credential = (actor: Actor): string => "bk_synthetic-live-watchlist-" + actor;
const account = (actor: Actor, mode: "live" | "paper" = "live"): AccountReference => ({ id: "synthetic-user-" + actor, mode });
const PATH = "/v1/views/r2/watchlist";

interface Change {
  readonly live?: Partial<LiveWatchlistSource> | null;
  readonly ports?: Partial<R2WatchlistPorts>;
  readonly options?: Partial<R2Options>;
}

/** A real listening server. The test moves the clock, the feed and the store. */
async function serve(t: TestContext, change: Change = {}) {
  const feed = new LiveProjectionFeed({ network: "devnet", now: () => NOW * 1000 });
  const store = PrivateWatchlistStore.memory(() => new Date(NOW * 1000).toISOString());
  const host = {
    now: NOW, reads: 0, asked: [] as string[][],
    report: (): LiveFeedReport => ({ status: "live", synthetic: false, observedAt: host.now - 1 }),
    facts: (ids: readonly string[], asOf: number): readonly LiveWatchlistFacts[] =>
      liveTokenFacts(feed.read(), ids, { commitment: "finalized", asOf, maxAgeSeconds: MAX_TRADE_AGE }),
  };
  const live: LiveWatchlistSource = {
    network: "solana-devnet", maxAgeSeconds: MAX_AGE, clock: () => host.now, canView: () => true,
    feed: () => { host.reads += 1; return host.report(); },
    facts: (ids, asOf) => { host.reads += 1; host.asked.push([...ids]); return host.facts(ids, asOf); },
    ...change.live,
  };
  const keys = new KeyStore(actors.map(actor => ({ id: "id-" + actor, hash: hashKey(credential(actor)), prefix: "synthetic",
    scopes: [actor === "trade" ? "trade" : "read"] satisfies Scope[], label: "synthetic fixture", createdAt: NOW,
    expiresAt: actor === "expiring" ? NOW + 30 : null })));
  const dir = mkdtempSync(join(tmpdir(), "bark-live-watchlist-synthetic-"));
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")), now: () => host.now, logger: { log() {} }, keys,
    r2: { synthetic: true, flags: { watchlistAlerts: true }, ...change.options, watchlist: {
      bind: credentialId => credentialId === "id-unbound" ? null : { synthetic: true, account: { id: "synthetic-user-" + credentialId.slice(3), mode: "live" } },
      store, ...(change.live === null ? {} : { live }), ...change.ports,
    } },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });
  const get = async <T = ApiError>(query = "?mode=live", accept: string | null = LIVE_WATCHLIST_TYPE, actor: Actor | null = "reader"): Promise<Answer<T>> => {
    const response = await fetch("http://127.0.0.1:" + port + PATH + query, { headers: {
      ...(accept === null ? {} : { accept }), ...(actor === null ? {} : { authorization: "Bearer " + credential(actor) }) } });
    const text = await response.text();
    return { status: response.status, headers: response.headers, text, body: JSON.parse(text) as T };
  };
  return {
    feed, store, host, keys, get,
    lists: store.forAccount(account("reader")),
    async read<Kind extends LiveWatchlistBody["kind"]>(kind: Kind, actor: Actor = "reader"): Promise<Of<Kind>> {
      const answer = await get<LiveWatchlistBody>("?mode=live", LIVE_WATCHLIST_TYPE, actor);
      assert.deepEqual([answer.status, answer.headers.get("content-type"), answer.headers.get("cache-control"), answer.body.kind],
        [200, LIVE_WATCHLIST_TYPE, "no-store", kind], answer.text);
      return answer.body as Of<Kind>;
    },
    /** A request that stays inside its handler: its chunked body is open until `finish`. */
    async held(actor: Actor) {
      const arrived = once(server, "request");
      const request = rawRequest({ host: "127.0.0.1", port, path: PATH + "?mode=live", headers: { accept: LIVE_WATCHLIST_TYPE,
        "transfer-encoding": "chunked", authorization: "Bearer " + credential(actor) } });
      const answered = once(request, "response") as Promise<[IncomingMessage]>;
      request.flushHeaders();
      await arrived;
      return { async finish(): Promise<Answer<LiveWatchlistBody & ApiError>> {
        request.end();
        const [response] = await answered;
        const chunks: Buffer[] = [];
        for await (const chunk of response) chunks.push(chunk as Buffer);
        const text = Buffer.concat(chunks).toString();
        return { status: response.statusCode!, headers: new Headers(response.headers as Record<string, string>), text, body: JSON.parse(text) };
      } };
    },
  };
}

function assertError(answer: Answer<ApiError>, status: number, code: string, why?: string): void {
  assert.deepEqual([answer.status, Object.keys(answer.body), answer.body.error?.code, answer.headers.get("content-type"), answer.headers.get("cache-control")],
    [status, ["error"], code, "application/json; charset=utf-8", "no-store"], why ?? answer.text);
}
const range = (from: number, count: number): number[] => Array.from({ length: count }, (_, at) => from + at);
const states = (body: LiveWatchlistBody) => body.lists.map(list => [list.id, list.tokens.map(token => [token.id, token.status])]);
function observed(body: Of<"lists">, n: number): Extract<LiveWatchedToken, { status: "observed" }> {
  const token = body.lists.flatMap(list => list.tokens).find(found => found.id === id(n));
  assert.equal(token?.status, "observed");
  return token as Extract<LiveWatchedToken, { status: "observed" }>;
}

test("every saved list comes back with the exact live facts of its tokens", async t => {
  const h = await serve(t);
  h.lists.create("b-list", "Curve watch");
  h.lists.addToken("b-list", id(2), 1);
  h.lists.addToken("b-list", id(1), 2);
  h.lists.add("a-list", id(1));
  h.lists.add("a-list", id(3));
  h.lists.create("c-list", "Nothing yet");
  h.lists.create("d-list", "Deleted");
  h.lists.delete("d-list", 1);
  h.store.forAccount(account("other")).add("private-list", id(9));
  h.store.forAccount(account("reader", "paper")).add("paper-list", id(9));
  h.feed.observe(trades([1, 2, 9]));

  const body = await h.read("lists");
  const age = { observedAt: NOW - 10, asOf: NOW, ageSeconds: 10, freshness: "fresh", limitSeconds: MAX_TRADE_AGE };
  const fact = (n: number) => ({
    id: id(n), commitment: "finalized", status: "observed",
    lastTrade: { id: signature(n) + ":pumpfun:trade:0", commitment: "finalized", programId: PUMP, slot: 990, blockTime: NOW - 10,
      baseSize: "9007199254740993", quoteSize: "9007199254740995", quoteMint: SOL, quoteDecimals: 9, price: 0.5, side: "buy", layout: null,
      age, mayNotBeLast: false },
    stage: "curve-trading", accountsSeen: { atLeast: 1, slot: 990, age }, decimals: 6,
  });
  assert.deepEqual(body, {
    synthetic: false, network: "solana-devnet", mode: "live", asOf: NOW, kind: "lists", status: "live", staleReasons: [], observedAt: NOW - 1,
    lists: [
      { id: "a-list", name: null, version: 2, tokens: [fact(1), { id: id(3), commitment: "finalized", status: "not-observed" }] },
      { id: "b-list", name: "Curve watch", version: 3, tokens: [fact(1), fact(2)] },
      { id: "c-list", name: "Nothing yet", version: 1, tokens: [] },
    ],
  });
  // A token in two lists is looked up once. The feed hears only ids, and none that another account or mode saved.
  assert.deepEqual(h.host.asked, [[id(1), id(3), id(2)]]);
  // Another account gets its own lists.
  assert.deepEqual(states(await h.read("lists", "other")), [["private-list", [[id(9), "observed"]]]]);
});

test("twenty full lists come back whole, and so do old lists above the limits", async t => {
  const h = await serve(t);
  for (const list of range(0, 20)) for (const n of range(list * 50, 50)) h.lists.add("list-" + String(list).padStart(2, "0"), id(n));
  h.feed.observe(trades(range(0, 1_000).filter(n => n % 2 === 0)));
  const body = await h.read("lists");
  assert.deepEqual(states(body), range(0, 20).map(list => ["list-" + String(list).padStart(2, "0"),
    range(list * 50, 50).map(n => [id(n), n % 2 === 0 ? "observed" : "not-observed"])]));
  assert.ok(h.host.asked.length === 20 && h.host.asked.every(ids => ids.length === 50), "each lookup holds at most one full list");

  // A file from before the limits can hold more, and its ids can be any text. Nothing is cut off.
  const ids = [...range(0, 120).map(id), "__proto__", "constructor", "7"];
  const saved: readonly SavedWatchlist[] = range(0, 60).map(n => ({ id: "old-" + n, name: null, version: 1, projectIds: ids }));
  const old = await serve(t, { ports: { store: { forAccount: () => ({ list: () => saved, allSaved: () => saved }) } } });
  old.feed.observe(trades([119]));
  const whole = await old.read("lists");
  assert.deepEqual(states(whole), saved.map(list => [list.id, ids.map(token => [token, token === id(119) ? "observed" : "not-observed"])]));
  assert.deepEqual(old.host.asked.map(asked => asked.length), [50, 50, 23]);
});

test("a revoked key gets 401, also when it is revoked while its request arrives", async t => {
  const h = await serve(t);
  h.lists.add("list", id(1));
  h.feed.observe(trades([1]));
  // The held request itself is a valid one.
  const valid = await (await h.held("reader")).finish();
  assert.deepEqual([valid.status, valid.body.kind], [200, "lists"]);

  h.host.reads = 0;
  const revoked = await h.held("reader");
  assert.equal(h.keys.revoke("id-reader"), true);
  const answer = await revoked.finish();
  assertError(answer, 401, "unauthorized");
  assert.equal(answer.headers.get("www-authenticate"), "Bearer");
  assertError(await h.get(), 401, "unauthorized", "and so does the next request");

  // A key that ends meanwhile is refused at the time of the answer, not at that of the first byte.
  const expired = await h.held("expiring");
  h.host.now = NOW + 30;
  assertError(await expired.finish(), 401, "unauthorized");
  assert.equal(h.host.reads, 0, "a refused key reads nothing");
});

test("the second key check needs a readable clock that does not run back", async t => {
  let clock = (): number => NOW;
  const h = await serve(t, { live: { clock: () => clock() } });
  clock = () => NaN;
  assertError(await h.get(), 401, "unauthorized");
  // The key has ended by the server's clock. An earlier time from the source does not bring it back.
  const held = await h.held("expiring");
  clock = () => NOW + 30.9;
  assertError(await held.finish(), 401, "unauthorized");
  for (const time of [NOW - 100, NOW + 0.9]) {
    clock = () => time;
    assert.equal((await h.read("lists")).asOf, NOW, "in whole seconds, and never before the request");
  }
  clock = () => { throw new Error("synthetic-clock-detail"); };
  const failed = await h.get();
  assertError(failed, 500, "internal");
  assert.ok(!failed.text.includes("synthetic-clock-detail"));
});

test("a dead feed keeps the lists without values", async t => {
  const h = await serve(t);
  h.lists.create("first", "My tokens");
  h.lists.addToken("first", id(1), 1);
  h.lists.addToken("first", id(2), 2);
  h.lists.add("second", id(2));
  h.feed.observe(trades([1, 2]));
  const { report, facts } = h.host;
  const good = await h.read("lists");
  const real = (ids: readonly string[], asOf: number) => facts(ids, asOf) as Extract<LiveWatchlistFacts, { status: "observed" }>[];

  const reports: readonly [string, () => unknown, string][] = [
    ["the feed says that it is down", () => ({ status: "unavailable" }), "feed-unavailable"],
    ["the feed throws", () => { throw new Error("synthetic-provider-detail"); }, "read-failed"],
    ["a feed of fixtures", () => ({ ...report(), synthetic: true }), "read-failed"],
    ["a feed that does not say what it is", () => ({ status: "live", observedAt: NOW }), "read-failed"],
    ["an unknown state", () => ({ ...report(), status: "ok" }), "read-failed"],
    ["no report", () => undefined, "read-failed"],
    ["a report that comes later", async () => report(), "read-failed"],
    ...[undefined, NaN, -1, NOW - 0.5, String(NOW)].map((observedAt): [string, () => unknown, string] =>
      ["observed at " + observedAt, () => ({ ...report(), observedAt }), "read-failed"]),
  ];
  const answers: readonly [string, (ids: readonly string[], asOf: number) => unknown][] = [
    ["the lookup throws", () => { throw new Error("synthetic-provider-detail"); }],
    ["there is no model", (ids, asOf) => liveTokenFacts(null, ids, { commitment: "finalized", asOf, maxAgeSeconds: 60 })],
    ["no answer", () => undefined], ["an answer that comes later", async (ids, asOf) => facts(ids, asOf)],
    ["one token is missing", (ids, asOf) => facts(ids, asOf).slice(1)],
    ["one token too many", (ids, asOf) => [...facts(ids, asOf), ...facts(ids.slice(1), asOf)]],
    ["the facts of two tokens are swapped", (ids, asOf) => [...facts(ids, asOf)].reverse()],
    ["a hole", (ids, asOf) => [facts(ids, asOf)[0], undefined]],
    ["facts of another network", (ids, asOf) => real(ids, asOf).map(fact => ({ ...fact, network: "localnet" }))],
    ["an unknown state", (ids, asOf) => facts(ids, asOf).map(fact => ({ ...fact, status: "fine" }))],
    ["no commitment", (ids, asOf) => facts(ids, asOf).map(fact => ({ ...fact, commitment: "processed" }))],
    ["a rounded amount", (ids, asOf) => real(ids, asOf).map(fact => ({ ...fact, lastTrade: { ...fact.lastTrade, baseSize: Number(BASE) } }))],
    ["a negative amount", (ids, asOf) => real(ids, asOf).map(fact => ({ ...fact, lastTrade: { ...fact.lastTrade, quoteSize: -1n } }))],
  ];
  const assertValueless = async (reason: string, why: string) => {
    const answer = await h.get<LiveWatchlistBody>();
    const dead = (n: number) => ({ id: id(n), status: "unavailable" });
    assert.deepEqual([answer.status, answer.body], [200, {
      synthetic: false, network: "solana-devnet", mode: "live", asOf: NOW, kind: "unavailable", status: "unavailable", reason,
      lists: [{ id: "first", name: "My tokens", version: 3, tokens: [dead(1), dead(2)] }, { id: "second", name: null, version: 1, tokens: [dead(2)] }],
    }], why);
    assert.ok(!/90071992547409|curve-trading|synthetic-provider-detail/.test(answer.text), why);
  };
  for (const [why, broken, reason] of reports) {
    h.host.report = broken as typeof report;
    await assertValueless(reason, why);
  }
  h.host.report = report;
  for (const [why, broken] of answers) {
    h.host.facts = broken as typeof facts;
    await assertValueless("read-failed", why);
  }
  // Lists that are saved during the outage are there as well. Once the feed works again, the values are back.
  h.host.facts = facts;
  assert.deepEqual(await h.read("lists"), good);
  h.host.report = () => ({ status: "unavailable" });
  h.lists.add("second", id(3));
  assert.deepEqual(states(await h.read("unavailable"))[1], ["second", [[id(2), "unavailable"], [id(3), "unavailable"]]]);
});

test("a stale answer calls nothing fresh and shows no stage", async t => {
  const h = await serve(t);
  h.lists.add("list", id(1));
  h.feed.observe(trades([1]));
  const cases: readonly [string, "live" | "stale", number, readonly string[]][] = [
    ["confirmed just now", "live", NOW, []], ["at the limit", "live", NOW - MAX_AGE, []], ["past the limit", "live", NOW - MAX_AGE - 1, ["expired"]],
    ["the feed lost touch", "stale", NOW - 1, ["feed-stale"]], ["and that long ago", "stale", NOW - MAX_AGE - 1, ["feed-stale", "expired"]],
    ["a clock a little ahead", "live", NOW + 5, []], ["a clock too far ahead", "live", NOW + 6, ["clock-mismatch"]],
  ];
  for (const [why, status, observedAt, staleReasons] of cases) {
    h.host.report = () => ({ status, synthetic: false, observedAt });
    const body = await h.read("lists"), live = staleReasons.length === 0;
    assert.deepEqual([body.status, body.staleReasons, body.observedAt], [live ? "live" : "stale", staleReasons, observedAt], why);
    const { lastTrade, stage, accountsSeen } = observed(body, 1), freshness = live ? "fresh" : "stale";
    // The value last seen stays visible, with its true age.
    assert.deepEqual([lastTrade?.baseSize, lastTrade?.age.ageSeconds, lastTrade?.age.freshness, lastTrade?.mayNotBeLast, accountsSeen?.age.freshness, stage],
      ["9007199254740993", 10, freshness, !live, freshness, live ? "curve-trading" : null], why);
  }

  // The feed is live, but this token has not traded for longer than the host's limit.
  h.host.report = () => ({ status: "live", synthetic: false, observedAt: h.host.now });
  h.host.now = NOW + MAX_TRADE_AGE - 9;
  const quiet = observed(await h.read("lists"), 1);
  assert.deepEqual([quiet.lastTrade?.age.freshness, quiet.lastTrade?.mayNotBeLast, quiet.stage], ["stale", false, null]);
  // A stage that the source claims on top of an old trade, or of none, is not passed on.
  const { facts } = h.host;
  for (const lastTrade of [undefined, null]) {
    h.host.facts = (ids, asOf) => facts(ids, asOf).map(fact => ({ ...fact, stage: "graduated", ...(lastTrade === undefined ? {} : { lastTrade }) }) as LiveWatchlistFacts);
    assert.equal(observed(await h.read("lists"), 1).stage, null);
  }
});

test("a token that the host withholds stays in its list without any facts", async t => {
  const asked: unknown[] = [];
  let canView: unknown = (owner: AccountReference, projectId: string) => { asked.push([owner, projectId]); return projectId !== id(1) && projectId !== id(3); };
  const h = await serve(t, { live: { canView: (...args) => (canView as (...given: typeof args) => boolean)(...args) } });
  for (const n of [1, 2, 3]) h.lists.add("list", id(n));
  h.feed.observe(trades([1, 2]));
  // One withheld token was seen and the other was not. They read the same, and the feed is asked about neither.
  assert.deepEqual((await h.read("lists")).lists[0]?.tokens.filter(token => token.status !== "observed"),
    [{ id: id(1), status: "withheld" }, { id: id(3), status: "withheld" }]);
  assert.deepEqual(h.host.asked, [[id(2)]]);
  assert.deepEqual(asked, [1, 2, 3].map(n => [account("reader"), id(n)]));
  // Only `true` shows a token. A check that fails, or answers later, shows none.
  for (const check of [() => { throw new Error("synthetic-policy-detail"); }, () => 1, async () => true]) {
    canView = check;
    h.host.asked = [];
    const answer = await h.get<LiveWatchlistBody>();
    assert.deepEqual(states(answer.body), [["list", [1, 2, 3].map(n => [id(n), "withheld"])]]);
    assert.ok(!answer.text.includes("synthetic-policy-detail"));
    assert.deepEqual(h.host.asked, []);
  }
});

test("an account without lists gets an empty answer, but a broken store gives an error 500", async t => {
  const h = await serve(t);
  const empty = await h.read("lists");
  assert.deepEqual([empty.status, empty.lists, h.host.asked], ["live", [], []]);
  h.host.report = () => ({ status: "unavailable" });
  assert.deepEqual((await h.read("unavailable")).lists, []);
  // A store that fails must not be taken for an account without any lists.
  const failing = await serve(t, { ports: { store: { forAccount: () => ({ list: () => [], allSaved: () => { throw new Error("synthetic-store-detail"); } }) } } });
  const answer = await failing.get();
  assertError(answer, 500, "internal");
  assert.ok(!answer.text.includes("synthetic-store-detail"));
  assert.equal(failing.host.reads, 0);
});

test("the live form passes the checks of the plain form", async t => {
  const h = await serve(t);
  h.lists.add("list", id(1));
  assertError(await h.get("?mode=live", LIVE_WATCHLIST_TYPE, null), 401, "unauthorized");
  assertError(await h.get("?mode=live", LIVE_WATCHLIST_TYPE, "trade"), 403, "unauthorized");
  assertError(await h.get("?mode=live", LIVE_WATCHLIST_TYPE, "unbound"), 403, "unauthorized");
  assertError(await h.get("?mode=paper"), 403, "unauthorized", "the lists of one mode are not shown in another");
  for (const query of ["", "?mode=", "?mode=mainnet", "?mode=live&mode=live", "?mode=live&account=other", "?mode=live&limit=1", "?mode=live&x=%E0%A4"])
    assertError(await h.get(query), 400, "bad_request", query);
  assert.equal(h.host.reads, 0);

  // Without a live source, a store with versions or the feature flag, there is no live form. The synthetic view never stands in for it.
  const off: readonly Change[] = [{ live: null }, { options: { flags: {} } }, { ports: { store: { forAccount: () => ({ list: () => [] }) } } }];
  for (const change of off) {
    const closed = await serve(t, change);
    assertError(await closed.get(), 501, "not_implemented", JSON.stringify(change));
    assert.equal(closed.host.reads, 0);
  }
});

test("the plain form keeps its bytes and never reads from the live source", async t => {
  // The bytes of main, from before the live form existed.
  const unknown = (method: string) => '{"state":"unknown","value":null,"source":null,"observedAt":null,"confidence":null,' +
    '"coverage":{"examined":null,"total":null},"method":"' + method + '","kind":"fact","modelCard":null}';
  const plain = '{"screen":"R2-04","mode":"live","synthetic":true,"state":"partial","freshness":"not-established","action":"blocked","data":{"lists":[' +
    '{"id":"list","projects":[{"projectId":"' + id(1) + '","name":' + unknown("market.name") + ',"address":' + unknown("market.address") +
    ',"listingStatus":' + unknown("market.listing") + '}],"coverage":"partial"}],"coverage":"partial",';
  for (const change of [{}, { live: null }]) {
    const h = await serve(t, change);
    h.lists.add("list", id(1));
    h.feed.observe(trades([1]));
    for (const accept of [null, "*/*", "application/json", "application/json, " + LIVE_WATCHLIST_TYPE, LIVE_WATCHLIST_TYPE + ";q=0"]) {
      const answer = await h.get("?mode=live", accept);
      assert.deepEqual([answer.status, answer.headers.get("content-type"), answer.text.slice(0, plain.length)],
        [200, "application/json; charset=utf-8", plain], String(accept));
    }
    assert.equal(h.host.reads, 0);
  }
});

test("the server does not start with a source for a network other than devnet or localnet", async t => {
  for (const change of [{ network: "solana-mainnet" }, { network: "solana" }, { network: undefined }, { maxAgeSeconds: 0 }, { maxAgeSeconds: 1.5 },
    { maxAgeSeconds: Infinity }, { maxAgeSeconds: undefined }] as unknown as Partial<LiveWatchlistSource>[])
    await assert.rejects(serve(t, { live: change }), /live watchlist source refused/, JSON.stringify(change));
  // A localnet source serves no devnet token, whatever its own lookup says about it.
  const h = await serve(t, { live: { network: "solana-localnet" } });
  h.lists.add("list", id(1));
  h.feed.observe(trades([1]));
  const body = await h.read("unavailable");
  assert.deepEqual([body.network, body.reason, states(body)], ["solana-localnet", "read-failed", [["list", [[id(1), "unavailable"]]]]]);
  const claimed = createLiveWatchlists({ network: "solana-localnet", maxAgeSeconds: 30, clock: () => NOW, canView: () => true, feed: h.host.report,
    facts: (ids, asOf) => h.host.facts(ids, asOf).map(fact => ({ ...fact, network: "localnet" }) as LiveWatchlistFacts) });
  assert.equal(claimed([{ id: "list", name: null, version: 1, projectIds: [id(1)] }], account("reader"), NOW).kind, "unavailable");
});
