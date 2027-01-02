import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { request as rawRequest, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { encodeCursor, type ApiError } from "@bark/api";
import { hashKey, KeyStore, type Scope } from "@bark/auth";
import { createEvidenceBundle, evidence } from "@bark/evidence";
import { ListingService, MarketService, type ListingRecord, type MarketProjectInputs, type MarketSort } from "@bark/market";
import { InMemoryRepository } from "@bark/project";
import {
  createVenueRegistry, discover, FixtureReplaySource, LiveBalanceFeed, liveMarketRows, LiveProjectionFeed, projectEvents,
  type FixtureEvent, type LiveBalanceFeedOptions, type PipelineResult,
} from "@bark/projection";
import { FileEventStore } from "@bark/runner";
import { PortfolioStore, WalletTrackingStore } from "@bark/wallet-tracking";
import {
  closeGracefully, createServer, InMemoryIdempotencyStore, LIVE_MARKET_TYPE, LIVE_PORTFOLIO_TYPE,
  type LiveFeedReport, type LiveMarketBody, type LiveMarketRow, type LiveMarketSource, type LivePortfolioBody, type LivePortfolioSource,
  type LiveWalletView, type MarketOptions, type ServerOptions,
} from "../src/index.js";
import { asksForLive, createLiveMarket, MAX_LIVE_MARKET_VERSIONS, type LiveMarketVersion } from "../src/server-live-market-portfolio.js";

/*
 * Synthetic and offline. The server listens on 127.0.0.1 only. The marketplace is a real MarketService over an
 * injected pipeline, and the balances come from a real LiveBalanceFeed over an injected RPC transport. The feeds
 * claim `synthetic: false`, as a host's devnet feed does. Every project, address and amount is made up.
 */

const NOW = 1_800_000_000;
const iso = (at: number): string => new Date(at * 1000).toISOString();

type Of<Body, Kind> = Extract<Body, { kind: Kind }>;
interface Answer<T> { status: number; type: string | null; headers: Headers; body: T }

const user = "synthetic-live-user", peer = "synthetic-live-peer";
const actors = ["reader", "other", "trade", "unbound", "admin"] as const;
type Actor = typeof actors[number];
const credential = (actor: Actor): string => "bk_synthetic-live-fixture-" + actor;

/** A listening server with a clock that the test moves. */
async function serve(t: TestContext, options: Partial<ServerOptions>) {
  const dir = mkdtempSync(join(tmpdir(), "bark-live-synthetic-"));
  const clock = { now: NOW };
  const scopes: Partial<Record<Actor, Scope>> = { trade: "trade", admin: "admin" };
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")), now: () => clock.now, logger: { log() {} },
    keys: new KeyStore(actors.map(actor => ({ id: "id-" + actor, hash: hashKey(credential(actor)), prefix: "synthetic",
      scopes: [scopes[actor] ?? "read"], label: "synthetic fixture", createdAt: NOW, expiresAt: null }))),
    ...options,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });
  return {
    server, clock, port,
    async get<T = ApiError>(path: string, accept?: string, actor?: Actor): Promise<Answer<T>> {
      const response = await fetch("http://127.0.0.1:" + port + path, { headers: {
        ...(accept === undefined ? {} : { accept }), ...(actor === undefined ? {} : { authorization: "Bearer " + credential(actor) }) } });
      return { status: response.status, type: response.headers.get("content-type"), headers: response.headers, body: await response.json() as T };
    },
  };
}
type Harness = Awaited<ReturnType<typeof serve>>;

/** A request that stays inside its handler: its chunked body is open until `finish`. */
async function held(harness: Harness, path: string, accept: string, actor?: Actor) {
  const arrived = once(harness.server, "request");
  const request = rawRequest({ host: "127.0.0.1", port: harness.port, path, headers: { accept, "transfer-encoding": "chunked",
    ...(actor === undefined ? {} : { authorization: "Bearer " + credential(actor) }) } });
  const answered = once(request, "response") as Promise<[IncomingMessage]>;
  request.flushHeaders();
  await arrived;
  return { async finish<T = ApiError>(): Promise<Answer<T>> {
    request.end();
    const [response] = await answered;
    const chunks: Buffer[] = [];
    for await (const chunk of response) chunks.push(chunk as Buffer);
    return { status: response.statusCode!, type: response.headers["content-type"] ?? null, headers: new Headers(response.headers as Record<string, string>),
      body: JSON.parse(Buffer.concat(chunks).toString()) as T };
  } };
}

function assertError(answer: Answer<ApiError>, status: number, code: string): void {
  assert.equal(answer.status, status, JSON.stringify(answer.body));
  assert.deepEqual(Object.keys(answer.body), ["error"]);
  assert.equal(answer.body.error.code, code);
  assert.equal(answer.type, "application/json; charset=utf-8");
  assert.equal(answer.headers.get("cache-control"), "no-store");
}

// --------------------------------------------------------------------------------------------- marketplace

const PROGRAM = "synthetic-live-program";
const registry = createVenueRegistry([{ programId: PROGRAM, name: "Fixture venue", role: "curve", accounts: {} }]);
const mint = (id: string): string => "synthetic-live-mint-" + id;
/** Bark reads each event of the marketplace this many seconds after its block. */
const READ_LATER = 90;

function chainEvent(id: string, slot: number, payload: FixtureEvent["payload"]): FixtureEvent {
  const signature = "synthetic-live-event-" + slot;
  return { synthetic: true, id: signature + ":0", signature, index: 0, slot, blockTime: NOW - 1000 + slot,
    kind: payload.type === "trade" ? "trade" : "launch", source: "bark", projectId: id, chain: "solana-devnet", mint: mint(id),
    programId: PROGRAM, commitment: "finalized", observedAt: iso(NOW - 1000 + slot + READ_LATER), payload };
}

/** A live devnet marketplace: `launch` and `trade` are what the indexer would commit, one slot after another. */
function marketplace(ids: readonly string[]) {
  const events: FixtureEvent[] = [];
  let publish = (_result: PipelineResult): void => {};
  const commit = (): void => {
    const projection = projectEvents(new FixtureReplaySource(events), registry);
    const rows = (commitment: "confirmed" | "finalized") => events.length === 0 ? []
      : discover(projection, { commitment, limit: 200, sort: "projectId" }).items;
    publish({ synthetic: true, discovery: { confirmed: rows("confirmed"), finalized: rows("finalized") } } as unknown as PipelineResult);
  };
  const context = { source: "fixture-registry", observedAt: NOW - 1000, coverage: { examined: 1, total: 1 }, confidence: null };
  const service = new MarketService({
    pipeline: { subscribe(listener) { publish = listener; commit(); return () => {}; } }, commitment: "finalized",
    listings: new ListingService(new InMemoryRepository<ListingRecord>(() => iso(NOW))), tools: { evidence, createEvidenceBundle },
    inputs: new Map(ids.map((id): [string, MarketProjectInputs] => [id, {
      origin: { status: "observed", value: "bark-launched", evidence: { id: "origin-" + id, source: "fixture-registry", observedAt: iso(NOW) } },
      identity: evidence("fact", "fixture.identity", { state: "observed", value: { name: "Token " + id, symbol: id.toUpperCase() } }, context),
    }])),
  });
  const add = (id: string, payload: FixtureEvent["payload"]): void => {
    events.push(chainEvent(id, events.length + 1, payload));
    commit();
  };
  const trade: FixtureEvent["payload"] = { type: "trade", baseSize: 9007199254740993n, quoteSize: 5n };
  const list = (id: string): void => { assert.equal(service.review(id, "synthetic-reviewer", iso(NOW))?.record.status, "listed"); };
  return {
    service,
    /** Two events: the project itself, and its first trade. The ranking by recency goes by trades. */
    launch(id: string) {
      add(id, { type: "stage", stage: "published" });
      add(id, trade);
      list(id);
    },
    /** The project itself, without a trade. */
    announce(id: string) {
      add(id, { type: "stage", stage: "published" });
      list(id);
    },
    trade: (id: string) => { add(id, trade); },
    delist: (id: string) => { assert.equal(service.delist(id, "listing-policy", "synthetic-reviewer", iso(NOW))?.record.status, "delisted"); },
  };
}

const unread = (): never => { throw new Error("the plain service must not be read"); };
/** The ordinary marketplace. A live read must never touch it. */
const plainService: MarketOptions["service"] = { search: unread, discovery: unread, project: unread, holders: unread,
  evidence: unread, quote: unread, review: unread, delist: unread };
const liveSource = (service: LiveMarketSource["service"], feed?: () => LiveFeedReport): LiveMarketSource => ({
  network: "solana-devnet", maxAgeSeconds: 30, service, feed: feed ?? (() => ({ status: "live", synthetic: false, observedAt: NOW })) });
const market = (live?: LiveMarketSource, service = plainService): MarketOptions =>
  ({ service, idempotency: new InMemoryIdempotencyStore(), ...(live === undefined ? {} : { live }) });

const readMarket = <Kind extends LiveMarketBody["kind"]>(harness: Harness, kind: Kind, query = "") =>
  harness.get<LiveMarketBody>("/market/discovery" + query, LIVE_MARKET_TYPE).then(answer => {
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(answer.type, LIVE_MARKET_TYPE);
    assert.equal(answer.headers.get("cache-control"), "no-store");
    assert.equal(answer.body.kind, kind, JSON.stringify(answer.body));
    return answer.body as Of<LiveMarketBody, Kind>;
  });

/** What the module's header comment tells a client to do. */
function applyUpdates(rows: readonly LiveMarketRow[], { set, removed, order }: Of<LiveMarketBody, "updates">): readonly LiveMarketRow[] {
  const held = new Map(rows.map(row => [row.id, row]));
  for (const row of set) held.set(row.id, row);
  for (const id of removed) held.delete(id);
  return order === null ? [...held.values()] : order.map(id => held.get(id)!);
}
const ids = (rows: readonly { readonly id: string }[]): string[] => rows.map(({ id }) => id);

test("marketplace pages stay one snapshot while the market moves, and resume brings a client up to date", async t => {
  const live = marketplace(["a", "b", "c", "d", "e", "f"]);
  for (const id of ["a", "b", "c", "d", "e"]) live.launch(id);
  const harness = await serve(t, { market: market(liveSource(live.service)) });

  const first = await readMarket(harness, "snapshot", "?limit=2");
  assert.deepEqual({ ...first, items: ids(first.items), nextCursor: typeof first.nextCursor, resume: typeof first.resume, streamCoverage: first.streamCoverage?.value }, {
    kind: "snapshot", synthetic: false, network: "solana-devnet", status: "live", staleReasons: [], observedAt: NOW, asOf: NOW,
    sort: "recency", total: 5, truncated: false, resync: false, items: ["e", "d"], nextCursor: "string", resume: "string",
    streamCoverage: { chain: "solana-devnet", commitment: "finalized", window: { from: 1, to: 10 }, coverage: "partial", gaps: [], missingSlots: 0 },
  });
  assert.equal(first.items[0]!.name.value, "Token e");
  assert.deepEqual(first.items[0]!.address.value, { chain: "solana-devnet", address: mint("e") });
  assert.equal(first.items[0]!.observedAt, NOW - 990);

  // Between two pages: the last row becomes the best one, a project arrives and one is delisted.
  live.trade("a");
  live.launch("f");
  live.delist("b");
  const second = await readMarket(harness, "snapshot", "?limit=2&cursor=" + first.nextCursor);
  assert.deepEqual(ids(second.items), ["c"], "the delisted project is not shown again, and nothing moved into the page");
  assert.equal(second.total, 5, "the page belongs to the first snapshot");
  assert.equal(second.resume, first.resume);
  const third = await readMarket(harness, "snapshot", "?limit=2&cursor=" + second.nextCursor);
  assert.deepEqual(ids(third.items), ["a"]);
  assert.equal(third.items[0]!.observedAt, NOW - 998, "the row as it was in the first snapshot");
  assert.equal(third.nextCursor, undefined);

  const updates = await readMarket(harness, "updates", "?resume=" + first.resume);
  assert.deepEqual([ids(updates.set), updates.removed, updates.order], [["f", "a"], ["b"], ["f", "a", "e", "d", "c"]]);
  const shown = applyUpdates([first, second, third].flatMap(page => page.items), updates);
  const fresh = await readMarket(harness, "snapshot");
  assert.deepEqual(shown, fresh.items);
  assert.equal(updates.resume, fresh.resume);
  assert.equal(updates.total, 5);

  const quiet = await readMarket(harness, "updates", "?resume=" + updates.resume);
  assert.deepEqual([quiet.set, quiet.removed, quiet.order, quiet.resume], [[], [], null, updates.resume]);
});

/** Discovery results in the public shape, without the cost of a real projection. A trade moves `recency`, as in the
 * real service. The reading time stays where it is, so a row that shows it cannot pass. */
function madeUpMarket(template: ReturnType<MarketService["discovery"]>) {
  const rows: { id: string; at: number }[] = [];
  return { rows, discovery: ((sort: MarketSort = "recency", limit = 50) => {
    const listed = [...rows].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
    return { ...template, sort, total: listed.length, results: listed.slice(0, limit).map(({ id, at }) => {
      const row = structuredClone(template.results[0]!);
      return { ...row, id, rankingInputs: { ...row.rankingInputs, recency: { ...row.rankingInputs.recency, value: at } } };
    }) };
  }) as MarketService["discovery"] };
}
function template(): ReturnType<MarketService["discovery"]> {
  const live = marketplace(["a"]);
  live.launch("a");
  return live.service.discovery("recency", 200);
}

test("snapshot plus updates always equals the newest list, however often a client reads", () => {
  let state = 7;
  const random = (below: number): number => { state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return (state >>> 0) % below; };
  const base = template();
  const tally = { updates: 0, resyncs: 0, truncated: 0, removed: 0, reordered: 0, quiet: 0 };
  // Mostly a short list, then one at the bound of 200 rows, where projects also fall off its end.
  for (const [projects, steps] of [[6, 500], [200, 15]] as const) {
    const fake = madeUpMarket(base);
    const versions = new Map<string, LiveMarketVersion>();
    const read = createLiveMarket(liveSource(fake), versions);
    const clients = Array.from({ length: 4 }, () => ({ rows: [] as readonly LiveMarketRow[], resume: undefined as string | undefined }));
    let clock = 1;
    while (clock <= projects) fake.rows.push({ id: "p" + clock, at: clock++ });

    for (let step = 0; step < steps; step += 1) {
      for (let change = random(3); change > 0; change -= 1) {
        const pick = random(fake.rows.length);
        if (random(4) === 0) fake.rows.push({ id: "n" + clock, at: clock++ });
        else if (random(3) === 0 && fake.rows.length > 1) fake.rows.splice(pick, 1);
        else fake.rows[pick]!.at = clock++;
      }
      // Client 0 reads at most steps, client 3 at one in twenty steps.
      const turn = random(100);
      const client = clients[turn < 60 ? 0 : turn < 85 ? 1 : turn < 95 ? 2 : 3]!;
      const body = read({ sort: "recency", limit: 200, ...(client.resume === undefined ? {} : { resume: client.resume }) }, NOW);
      if (body.kind === "updates") {
        client.rows = applyUpdates(client.rows, body);
        tally.updates += 1; tally.removed += body.removed.length; tally.reordered += body.order === null ? 0 : 1;
        tally.quiet += body.resume === client.resume ? 1 : 0;
      } else {
        assert.ok(body.kind === "snapshot" && body.resync === (client.resume !== undefined));
        tally.resyncs += body.resync ? 1 : 0;
        client.rows = body.items;
      }
      client.resume = body.resume;
      tally.truncated += body.truncated ? 1 : 0;
      assert.deepEqual(client.rows.map(({ id, observedAt }) => ({ id, at: observedAt })),
        [...fake.rows].sort((a, b) => b.at - a.at).slice(0, 200), "step " + step);
      assert.deepEqual([body.total, body.truncated], [fake.rows.length, fake.rows.length > 200]);
      assert.ok(versions.size <= MAX_LIVE_MARKET_VERSIONS);
    }
  }
  for (const [name, count] of Object.entries(tally)) assert.ok(count > 3, "the sequence must reach: " + name + " " + JSON.stringify(tally));
});

// A real LiveProjectionFeed takes the trades of the next tests, as in a host. It keeps the block time of a trade apart from
// the time at which it read the trade.
const PUMP = [...createVenueRegistry().values()].find(venue => venue.name === "pump.fun")!.programId;
/** Base58 text of 32 and of 64 bytes, almost all of them zero. */
const address32 = (id: string): string => "1".repeat(31) + id;
const signature64 = (slot: number): string => "1".repeat(61) + String(slot).replaceAll("0", "z");
function liveFeed() {
  const wall = { now: NOW };
  const feed = new LiveProjectionFeed({ network: "devnet", now: () => wall.now * 1000 });
  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => iso(NOW)));
  const service = new MarketService({ live: { network: "devnet", feed, rows: liveMarketRows }, commitment: "confirmed", listings,
    tools: { evidence, createEvidenceBundle }, clock: () => wall.now });
  const read = createLiveMarket({ ...liveSource(service), feed: () => ({ status: "live", synthetic: false, observedAt: wall.now }) },
    new Map<string, LiveMarketVersion>());
  return {
    wall, feed,
    list: (id: string) => { listings.review({ projectId: "solana-devnet:" + address32(id), origin: { status: "observed", value: "bark-launched",
      evidence: { id: "synthetic-origin", source: "fixture-registry", observedAt: iso(NOW) } } }, "synthetic-reviewer", iso(NOW)); },
    /** Bark reads this trade now. Its block can be older, or a little ahead of Bark's clock. */
    trade: (id: string, slot: number, blockTime: number, payload: object = {}) => { feed.observe({ commitment: "confirmed", programId: PUMP, events: [{
      id: signature64(slot) + ":pumpfun:trade:0", kind: "trade", source: "pumpfun", slot, index: 0, blockTime, signature: signature64(slot), mint: address32(id),
      payload: { price: 0.5, baseSize: 9_007_199_254_740_993n, quoteSize: 5n, quoteMint: address32("9"), trader: address32("8"), side: "buy", ...payload } }] }); },
    get: <Kind extends LiveMarketBody["kind"]>(kind: Kind, resume?: string) => {
      const body = read({ sort: "recency", limit: 50, ...(resume === undefined ? {} : { resume }) }, wall.now);
      assert.equal(body.kind, kind);
      return body as Of<LiveMarketBody, Kind>;
    },
  };
}
const times = (rows: readonly LiveMarketRow[]) => rows.map(({ id, observedAt }) => [id.at(-1), observedAt]);

test("a row shows when its last trade happened, not when Bark read it", () => {
  const live = liveFeed(), T = NOW;
  live.list("2");
  live.wall.now = T + READ_LATER;
  live.trade("2", 100, T);
  const first = live.get("snapshot");
  assert.deepEqual(times(first.items), [["2", T]]);
  assert.equal(first.items[0]!.rankingInputs.recency.observedAt, T + READ_LATER, "the fact itself still says when it was read");
  assert.deepEqual([first.status, first.observedAt, first.asOf], ["live", T + READ_LATER, T + READ_LATER], "the feed has a time of its own");

  // A new trade reaches a client that resumes. An older one that is read later moves nothing back.
  live.wall.now += 10;
  live.trade("2", 102, T + 60);
  const newer = live.get("updates", first.resume);
  assert.deepEqual(times(newer.set), [["2", T + 60]]);
  live.wall.now += 10;
  live.trade("2", 101, T + 30);
  assert.deepEqual(times(live.get("snapshot").items), [["2", T + 60]]);
  assert.deepEqual(times(applyUpdates(newer.set, live.get("updates", newer.resume))), [["2", T + 60]]);
});

test("after a rollback the row shows the trade before it, also to a client that resumes", () => {
  const live = liveFeed();
  for (const id of ["2", "3"]) live.list(id);
  live.trade("2", 100, NOW - 300);
  live.trade("3", 101, NOW - 200);
  live.trade("2", 102, NOW - 100);
  const before = live.get("snapshot");
  assert.deepEqual(times(before.items), [["2", NOW - 100], ["3", NOW - 200]]);

  live.feed.rollback({ slot: 101 });
  const after = live.get("updates", before.resume);
  assert.deepEqual([times(after.set), after.removed], [[["2", NOW - 300]], []]);
  assert.deepEqual(times(applyUpdates(before.items, after)), [["3", NOW - 200], ["2", NOW - 300]]);
  live.feed.rollback({ slot: 100 });
  const last = live.get("updates", after.resume);
  assert.deepEqual([last.set, last.removed.map(id => id.at(-1)), last.total], [[], ["3"], 1], "without a trade left there is no row and no time");

  // The trade lands again on the new fork, in another block.
  live.trade("2", 103, NOW - 50);
  assert.deepEqual(times(live.get("updates", last.resume).set), [["2", NOW - 50]]);
});

test("a block time ahead of the server's clock is sent as the chain gave it", () => {
  for (const ahead of [0, 1, 5, 6, 3_600]) {
    const live = liveFeed();
    live.list("2");
    live.trade("2", 100, NOW + ahead);
    const body = live.get("snapshot");
    assert.deepEqual([times(body.items), body.asOf, body.observedAt, body.status], [[["2", NOW + ahead]], NOW, NOW, "live"]);
  }
});

test("a row without a known trade time says null, never the time of reading", async t => {
  // Bark has seen the project, but no trade of it.
  const announced = marketplace(["a", "b"]);
  announced.launch("a");
  announced.announce("b");
  const harness = await serve(t, { market: market(liveSource(announced.service)) });
  const first = await readMarket(harness, "snapshot");
  assert.deepEqual(times(first.items), [["a", NOW - 998], ["b", null]]);
  assert.equal(first.items[1]!.stage.observedAt, NOW - 997 + READ_LATER, "the time of reading is known, and is not used");
  announced.trade("b");
  assert.deepEqual(times((await readMarket(harness, "updates", "?resume=" + first.resume)).set), [["b", NOW - 996]]);

  // Bark has seen a trade, but could not read it.
  const unreadable = liveFeed();
  unreadable.list("2");
  unreadable.trade("2", 100, NOW - 300, { baseSize: "synthetic-nonsense" });
  const [row] = unreadable.get("snapshot").items;
  assert.deepEqual([row!.address.state, row!.rankingInputs.recency.state, row!.observedAt], ["observed", "unknown", null]);

  // Every state other than "observed" has no time.
  const good = template();
  for (const state of ["unknown", "unavailable"] as const) {
    const results = good.results.map(hit => ({ ...hit, rankingInputs: { ...hit.rankingInputs, recency: { ...hit.rankingInputs.recency, state, value: null } } }));
    const read = createLiveMarket(liveSource({ discovery: () => ({ ...good, results }) as typeof good }), new Map<string, LiveMarketVersion>());
    const body = read({ sort: "recency", limit: 1 }, NOW);
    assert.ok(body.kind === "snapshot");
    assert.deepEqual(times(body.items), [["a", null]]);
  }
});

test("a snapshot that is no longer held refuses its pages and turns a resume into a marked new snapshot", () => {
  const fake = madeUpMarket(template());
  for (let index = 0; index < 5; index += 1) fake.rows.push({ id: "p" + index, at: index });
  const versions = new Map<string, LiveMarketVersion>();
  const read = createLiveMarket(liveSource(fake), versions);
  const first = read({ sort: "volume", limit: 2 }, NOW);
  assert.ok(first.kind === "snapshot" && first.nextCursor !== undefined);
  let trades = 100;
  const move = (times: number): void => {
    for (; times > 0; times -= 1) { fake.rows[0]!.at = trades++; read({ sort: "volume", limit: 2 }, NOW); }
    assert.equal(versions.size, MAX_LIVE_MARKET_VERSIONS);
  };
  move(MAX_LIVE_MARKET_VERSIONS - 1);
  const page = read({ sort: "volume", limit: 2, cursor: first.nextCursor }, NOW);
  assert.ok(page.kind === "snapshot");
  assert.deepEqual(ids(page.items), ["p2", "p1"], "still the first snapshot, in its own order");
  // Unchanged rows are shared, so holding many snapshots does not hold many copies.
  const [oldest, newest] = [[...versions.values()].at(0)!, [...versions.values()].at(-1)!];
  assert.equal(oldest.rows.find(({ item }) => item.id === "p3"), newest.rows.find(({ item }) => item.id === "p3"));

  // The market comes back to the first list. It is then the newest one, and outlives the others.
  fake.rows[0]!.at = 0;
  const again = read({ sort: "volume", limit: 2 }, NOW);
  assert.ok(again.kind === "snapshot" && again.resume === first.resume);
  move(MAX_LIVE_MARKET_VERSIONS - 1);
  assert.equal(read({ sort: "volume", limit: 2, resume: first.resume }, NOW).kind, "updates");

  move(1);
  assert.throws(() => read({ sort: "volume", limit: 2, cursor: first.nextCursor! }, NOW), { code: "invalid_cursor" });
  const resumed = read({ sort: "volume", limit: 2, resume: first.resume }, NOW);
  assert.ok(resumed.kind === "snapshot");
  assert.deepEqual([resumed.resync, ids(resumed.items), resumed.total], [true, ["p0", "p4"], 5]);
});

test("updates send a row again that a page left out, however pages and market changes interleave", () => {
  const fake = madeUpMarket(template());
  const read = createLiveMarket(liveSource(fake), new Map<string, LiveMarketVersion>());
  const get = <Kind extends LiveMarketBody["kind"]>(kind: Kind, position: { cursor?: string; resume?: string } = {}) => {
    const body = read({ sort: "recency", limit: 2, ...position }, NOW);
    assert.equal(body.kind, kind);
    return body as Of<LiveMarketBody, Kind>;
  };
  /** Every page of one snapshot. The market can change before each later page. */
  const readAll = (between: (page: number) => void): { rows: readonly LiveMarketRow[]; resume: string } => {
    let page = get("snapshot");
    const { resume } = page;
    let rows = page.items;
    for (let next = 1; page.nextCursor !== undefined; next += 1) {
      between(next);
      page = get("snapshot", { cursor: page.nextCursor });
      rows = [...rows, ...page.items];
    }
    return { rows, resume };
  };
  const newest = () => [...fake.rows].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
  const shown = (rows: readonly LiveMarketRow[]) => rows.map(({ id, observedAt }) => ({ id, at: observedAt }));
  const five = (): void => { fake.rows.splice(0, Infinity, ...[1, 2, 3, 4, 5].map(at => ({ id: "p" + at, at }))); };

  // The market is back at the very list of the snapshot, so nothing but the memory of the page tells the difference.
  five();
  const away = { id: "p2", at: 2 };
  const back = readAll(page => { if (page === 1) fake.rows.splice(1, 1); });
  assert.deepEqual(ids(back.rows), ["p5", "p4", "p3", "p1"]);
  fake.rows.push(away);
  const updates = get("updates", { resume: back.resume });
  assert.deepEqual([ids(updates.set), updates.removed, updates.order], [["p2"], [], ["p5", "p4", "p3", "p2", "p1"]]);
  assert.deepEqual(shown(applyUpdates(back.rows, updates)), newest());
  const quiet = get("updates", { resume: updates.resume });
  assert.deepEqual([quiet.set, quiet.removed, quiet.order, quiet.resume], [[], [], null, updates.resume], "it is sent once");

  // The same, but the snapshot is dropped in between. What its pages left out is then unknown, so start over.
  five();
  const dropped = readAll(page => { if (page === 1) fake.rows.splice(1, 1); });
  for (let at = 100; at < 100 + MAX_LIVE_MARKET_VERSIONS; at += 1) { fake.rows[0]!.at = at; get("snapshot"); }
  five();
  assert.equal(get("snapshot", { resume: dropped.resume }).resync, true);

  // Any mix: projects leave, return unchanged, trade and arrive while clients page and follow.
  let state = 11;
  const random = (below: number): number => { state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return (state >>> 0) % below; };
  const gone: { id: string; at: number }[] = [];
  let [clock, returned, unchanged] = [1_000, 0, 0];
  const move = (): void => {
    const pick = random(fake.rows.length);
    const what = random(5);
    if (what < 2 && fake.rows.length > 3) gone.push(...fake.rows.splice(pick, 1));
    else if (what < 4 && gone.length > 0) fake.rows.push(...gone.splice(random(gone.length), 1));
    else if (random(4) === 0) fake.rows.push({ id: "n" + clock, at: clock++ });
    else if (random(4) === 0) fake.rows[pick]!.at = clock++;
  };
  for (let round = 0; round < 400; round += 1) {
    let { rows, resume } = readAll(move);
    for (let step = 0; step < 2; step += 1) {
      if (step > 0 || random(2) === 0) move();
      const before = ids(rows);
      const next = get("updates", { resume });
      rows = applyUpdates(rows, next);
      assert.deepEqual(shown(rows), newest(), "round " + round + " step " + step);
      if (step === 0) returned += next.set.filter(({ id, observedAt }) => !before.includes(id) && observedAt! < clock - 1).length;
      unchanged += next.order === null ? 1 : 0;
      resume = next.resume;
    }
    fake.rows.splice(8);
  }
  assert.ok(returned > 50 && unchanged > 50, "the mix must reach both: " + returned + " " + unchanged);
});

test("a live market read refuses malformed, foreign and conflicting positions", async t => {
  const live = marketplace(["a", "b", "c"]);
  for (const id of ["a", "b", "c"]) live.launch(id);
  const harness = await serve(t, { market: market(liveSource(live.service)) });
  const { nextCursor, resume } = await readMarket(harness, "snapshot", "?limit=1");
  const scope = "live-market:solana-devnet:recency";
  const version = "0".repeat(64);
  for (const query of ["cursor=" + resume, "resume=" + nextCursor, "cursor=" + nextCursor + "&sort=volume", "resume=" + resume + "&sort=volume",
    "cursor=", "resume=", "cursor=%00", "resume=" + nextCursor + "A", "cursor=" + encodeCursor(version + ":1", scope + ":page"),
    "cursor=" + encodeCursor(version + ":0", scope + ":page"), "resume=" + encodeCursor("__proto__", scope + ":resume")])
    assertError(await harness.get("/market/discovery?" + query, LIVE_MARKET_TYPE), 400, "invalid_cursor");
  for (const query of ["cursor=" + nextCursor + "&resume=" + resume, "cursor=" + nextCursor + "&cursor=" + nextCursor, "limit=0", "limit=201",
    "limit=1.5", "sort=paid", "q=a", "mode=live"])
    assertError(await harness.get("/market/discovery?" + query, LIVE_MARKET_TYPE), 400, "bad_request");
  // The plain JSON takes no position, live or not.
  assertError(await harness.get("/market/discovery?resume=" + resume), 400, "bad_request");
  // A well-formed position of a snapshot that this server never had: another process, or a restart.
  const unknown = await readMarket(harness, "snapshot", "?resume=" + encodeCursor(version, scope + ":resume"));
  assert.deepEqual([unknown.resync, ids(unknown.items)], [true, ["c", "b", "a"]]);
});

test("a stale or unavailable marketplace says so, and never falls back to other data", async t => {
  const live = marketplace(["a"]);
  live.launch("a");
  let report: () => LiveFeedReport = () => ({ status: "live", synthetic: false, observedAt: NOW });
  let service: LiveMarketSource["service"] = live.service;
  const harness = await serve(t, { market: market({ ...liveSource({ discovery: (...query) => service.discovery(...query) }), feed: () => report() }) });

  const stale = async (observedAt: number, status: "live" | "stale" = "live") => {
    report = () => ({ status, synthetic: false, observedAt });
    const body = await readMarket(harness, "snapshot");
    assert.equal(body.items.length, 1, "the last good list stays visible");
    assert.equal(body.observedAt, observedAt);
    return [body.status, ...body.staleReasons];
  };
  assert.deepEqual(await stale(NOW - 30), ["live"], "exactly the age limit is still live");
  assert.deepEqual(await stale(NOW - 31), ["stale", "expired"]);
  assert.deepEqual(await stale(NOW, "stale"), ["stale", "feed-stale"]);
  assert.deepEqual(await stale(NOW - 31, "stale"), ["stale", "feed-stale", "expired"]);
  assert.deepEqual(await stale(NOW + 5), ["live"], "two clocks may differ a little");
  assert.deepEqual(await stale(NOW + 6), ["stale", "clock-mismatch"]);

  const gone = async (reason: string) => assert.deepEqual(await readMarket(harness, "unavailable"),
    { kind: "unavailable", synthetic: false, network: "solana-devnet", status: "unavailable", reason, asOf: NOW });
  report = () => ({ status: "unavailable" });
  await gone("feed-unavailable");
  report = () => { throw new Error("synthetic feed failure at provider.invalid"); };
  await gone("read-failed");
  report = () => ({ status: "live", synthetic: false, observedAt: NOW });
  service = { discovery: () => { throw new Error("synthetic index failure"); } };
  await gone("read-failed");
  service = marketplace([]).service;
  await gone("nothing-observed");

  // Nobody listed anything, but the source has seen a project: an empty list is then a fact.
  const unlisted = marketplace(["z"]);
  unlisted.launch("z");
  unlisted.delist("z");
  service = unlisted.service;
  assert.deepEqual((await readMarket(harness, "snapshot")).items, []);

  // No live source: not the plain service, which would throw here.
  const without = await serve(t, { market: market() });
  assertError(await without.get("/market/discovery", LIVE_MARKET_TYPE), 501, "not_implemented");
  assertError(await (await serve(t, {})).get("/market/discovery", LIVE_MARKET_TYPE), 501, "not_implemented");
});

test("a public live row holds public fields only, and a source that breaks its contract shows nothing", async t => {
  const good = template();
  const marker = "synthetic-private-marker";
  let result: unknown = good;
  let report: unknown = { status: "live", synthetic: false, observedAt: NOW };
  const harness = await serve(t, { market: market(liveSource({ discovery: () => result as typeof good }, () => report as LiveFeedReport)) });
  const row = good.results[0]!;
  const withRow = (extra: object): unknown => ({ ...good, results: [{ ...row, ...extra }] });

  result = { ...good, operatorNote: marker, results: [{ ...row, ownerWallet: marker, listing: { ...row.listing, value: { ...row.listing.value, actorId: marker } } }] };
  const body = await readMarket(harness, "snapshot");
  assert.ok(!JSON.stringify(body).includes(marker), "fields without a public name are withheld");
  assert.deepEqual(Object.keys(body.items[0]!).sort(),
    ["address", "commitment", "group", "id", "listing", "name", "observedAt", "rankingInputs", "stage", "symbol"]);

  const mainnet = { ...row.address, value: { chain: "solana", address: marker } };
  for (const [name, value] of Object.entries({
    "a record marked private": withRow({ visibility: "private", id: marker }),
    "a project on mainnet": withRow({ address: mainnet }),
    "a stream on another network": withRow({ streamCoverage: { ...row.streamCoverage, value: { ...row.streamCoverage.value, chain: "solana-localnet" } } }),
    "a repeated project": { ...good, results: [row, row] },
    "a list over the bound": { ...good, results: Array.from({ length: 201 }, (_, index) => ({ ...row, id: "p" + index })) },
    "a promise": Promise.resolve(good),
    "a wrong type": withRow({ name: marker }),
  })) {
    result = value;
    const refused = await harness.get("/market/discovery", LIVE_MARKET_TYPE);
    assertError(refused, 500, "internal");
    assert.ok(!JSON.stringify(refused.body).includes(marker), name);
  }
  result = good;
  for (const value of [{ status: "live", synthetic: true, observedAt: NOW }, { status: "live", observedAt: NOW }, { status: "fine", synthetic: false, observedAt: NOW },
    { status: "live", synthetic: false, observedAt: NaN }, { status: "live", synthetic: false, observedAt: iso(NOW) }]) {
    report = value;
    assertError(await harness.get("/market/discovery", LIVE_MARKET_TYPE), 500, "internal");
  }
  report = { status: "live", synthetic: false, observedAt: NOW };
  assert.equal((await readMarket(harness, "snapshot")).items.length, 1, "the next good answer is served again");
});

test("only an Accept header that prefers a live type gets it, and both forms share one limit", async t => {
  assert.equal(asksForLive(undefined, LIVE_MARKET_TYPE), false);
  for (const [accept, expected] of [["", false], ["*/*", false], ["application/json", false], [LIVE_PORTFOLIO_TYPE, false], [LIVE_MARKET_TYPE, true],
    [LIVE_MARKET_TYPE.toUpperCase() + " ; q=0.5, */*", true], ["application/json, " + LIVE_MARKET_TYPE, false], [LIVE_MARKET_TYPE + ", application/json", true],
    ["application/json;q=0.4, " + LIVE_MARKET_TYPE + ";q=0.6", true], [LIVE_MARKET_TYPE + ";q=0", false], [LIVE_MARKET_TYPE + ";q=x", false]] as const)
    assert.equal(asksForLive(accept, LIVE_MARKET_TYPE), expected, accept);

  const live = marketplace(["a"]);
  live.launch("a");
  const plain = marketplace(["b"]);
  plain.launch("b");
  const harness = await serve(t, { market: market(liveSource(live.service), { ...plainService, discovery: plain.service.discovery.bind(plain.service) }) });
  const json = await harness.get<{ results: { id: string }[] }>("/market/discovery", "application/json");
  assert.deepEqual([json.status, json.type, ids(json.body.results)], [200, "application/json; charset=utf-8", ["b"]]);
  const search = await harness.get("/market/search", LIVE_MARKET_TYPE);
  assert.equal(search.type, "application/json; charset=utf-8", "search has no live form");
  let last = json.headers.get("ratelimit-remaining");
  assert.equal(last, "59");
  for (let left = 58; left >= 0; left -= 1) {
    last = (await harness.get("/market/discovery", LIVE_MARKET_TYPE)).headers.get("ratelimit-remaining");
    assert.equal(last, String(left));
  }
  assertError(await harness.get("/market/discovery", LIVE_MARKET_TYPE), 429, "rate_limited");
  assertError(await harness.get("/market/discovery"), 429, "rate_limited");
});

// ----------------------------------------------------------------------------------------------- portfolio

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** The address whose 32 bytes are zero except the last one. */
const at = (value: number): string => "1".repeat(31) + BASE58[value];
const bytesOf = (value: number): Buffer => { const bytes = Buffer.alloc(32); bytes[31] = value; return bytes; };
const SPL = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const SYSTEM = "11111111111111111111111111111111";
const CLOCK = "SysvarC1ock11111111111111111111111111111111";
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MINE = 1, THEIRS = 2, MINT = 40;
const LARGE = 18_446_744_073_709_551_615n;

/** An in-memory devnet node with one wallet's SOL and token accounts, by the public account layouts. */
function devnet() {
  const node = { slot: 1_000, lamports: 9_007_199_254_740_993n, amounts: [LARGE, 7n, 0n] as bigint[], down: false, requests: 0 };
  const account = (owner: string, data: Buffer, lamports: bigint | number = 2_039_280) =>
    ({ owner, lamports, executable: false, rentEpoch: 0, space: data.length, data: [data.toString("base64"), "base64"] });
  const token = (index: number) => {
    const data = Buffer.alloc(165);
    bytesOf(MINT).copy(data, 0);
    bytesOf(MINE).copy(data, 32);
    data.writeBigUInt64LE(node.amounts[index]!, 64);
    data[108] = 1;
    return account(SPL, data);
  };
  const image = (address: string) => {
    const index = node.amounts.findIndex((_, position) => at(20 + position) === address);
    if (index >= 0) return token(index);
    if (address === at(MINE)) return account(SYSTEM, Buffer.alloc(0), node.lamports);
    if (address === at(MINT)) { const data = Buffer.alloc(82); data[44] = 6; data[45] = 1; return account(SPL, data); }
    if (address === CLOCK) {
      const data = Buffer.alloc(40);
      data.writeBigUInt64LE(BigInt(node.slot), 0);
      data.writeBigInt64LE(BigInt(NOW - 2), 32);
      return account("Sysvar1111111111111111111111111111111111111", data);
    }
    return null;
  };
  const fetchImpl: NonNullable<LiveBalanceFeedOptions["fetchImpl"]> = async (_url, init) => {
    node.requests += 1;
    const { id, method, params } = JSON.parse(init.body) as { id: number; method: string; params: unknown[] };
    if (node.down) return { ok: false, status: 503, text: async () => "synthetic outage" };
    const context = { slot: node.slot };
    const programId = (params[1] as { programId?: string } | undefined)?.programId;
    const result = method === "getGenesisHash" ? DEVNET_GENESIS
      : method === "getBalance" ? { context, value: node.lamports }
      : method === "getMultipleAccounts" ? { context, value: (params[0] as string[]).map(image) }
      : { context, value: programId !== SPL ? [] : node.amounts.map((_, index) => ({ pubkey: at(20 + index), account: token(index) })) };
    const text = JSON.stringify({ jsonrpc: "2.0", id, result }, (_key, value: unknown) =>
      typeof value === "bigint" ? (JSON as unknown as { rawJSON(text: string): unknown }).rawJSON(String(value)) : value);
    return { ok: true, status: 200, text: async () => text };
  };
  return { node, fetchImpl };
}

const track = (backend: WalletTrackingStore, userId: string, wallet: number): string =>
  backend.add(userId, { address: at(wallet), label: "Synthetic wallet" }, NOW, "retry-" + userId + wallet)!.id;

async function portfolio(t: TestContext, read: LivePortfolioSource["read"] | undefined, bind?: (id: string) => { userId: string; canWrite: boolean } | null) {
  const backend = new WalletTrackingStore({ enabled: true, chain: "solana-devnet" });
  const store = new PortfolioStore({ tracking: backend, quoteMint: at(50), quoteDecimals: 9, staleSeconds: 60 });
  const asked: string[] = [];
  const harness = await serve(t, { walletTracking: {
    synthetic: true, backend, portfolio: store,
    bind: bind ?? (id => id === "id-unbound" ? null : { userId: id === "id-other" ? peer : user, canWrite: false }),
    ...(read === undefined ? {} : { livePortfolio: { network: "solana-devnet", maxAgeSeconds: 30,
      read: (address: string) => { asked.push(address); return read(address); } } }),
  } });
  const mine = track(backend, user, MINE);
  const path = (id: string, query = ""): string => "/v1/wallet-tracking/" + id + "/portfolio" + query;
  return { ...harness, backend, store, asked, mine, theirs: track(backend, peer, THEIRS), path,
    async read<Kind extends LivePortfolioBody["kind"]>(kind: Kind, query = "") {
      const answer = await harness.get<LivePortfolioBody>(path(mine, query), LIVE_PORTFOLIO_TYPE, "reader");
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      assert.equal(answer.type, LIVE_PORTFOLIO_TYPE);
      assert.equal(answer.headers.get("cache-control"), "no-store");
      assert.equal(answer.headers.get("referrer-policy"), "no-referrer");
      assert.equal(answer.body.kind, kind, JSON.stringify(answer.body));
      return answer.body as Of<LivePortfolioBody, Kind>;
    } };
}

test("a user follows the exact live devnet balances of a wallet they track", async t => {
  const { node, fetchImpl } = devnet();
  const clock = { ms: NOW * 1000 };
  const feed = new LiveBalanceFeed({ env: { BARK_RPC_URL: "https://api.devnet.solana.com" }, fetchImpl, now: () => clock.ms,
    minIntervalMs: 0, backoffMs: 0, maxAttempts: 1 });
  const h = await portfolio(t, address => address === at(MINE) ? feed.read() : null);
  assert.equal((await h.read("unavailable")).reason, "not-followed");
  feed.view(at(MINE));
  assert.equal((await h.read("unavailable")).reason, "loading");
  await feed.refresh();
  const requests = node.requests;

  const first = await h.read("snapshot", "?limit=2");
  const mintFacts = { status: "observed", decimals: 6, slot: 1_000, extensions: [] };
  const row = (index: number, amount: string) => ({ account: at(20 + index), program: "spl-token", slot: 1_000, status: "observed",
    mint: at(MINT), amount, frozen: false, mintFacts, warnings: [] });
  assert.deepEqual({ ...first, nextCursor: typeof first.nextCursor, resume: typeof first.resume }, {
    kind: "snapshot", synthetic: false, network: "solana-devnet", status: "live", staleReasons: [], observedAt: NOW, asOf: NOW,
    trackingId: h.mine, address: at(MINE), bankTime: iso(NOW - 2), slots: { from: 1_000, to: 1_000 }, failure: null,
    genesisHash: DEVNET_GENESIS, commitment: "finalized", coherent: true, coverage: "complete", gaps: [],
    sol: { status: "observed", lamports: "9007199254740993", decimals: 9, slot: 1_000 },
    total: 3, tokens: [row(0, "18446744073709551615"), row(1, "7")], nextCursor: "string", resume: "string",
  });

  // The same balances at a newer slot are the same snapshot, both for the next page and for resume.
  node.slot = 1_050; clock.ms += 10_000; h.clock.now += 10;
  await feed.refresh();
  const second = await h.read("snapshot", "?limit=2&cursor=" + first.nextCursor);
  assert.deepEqual([second.tokens, second.nextCursor, second.resume, second.total],
    [[{ ...row(2, "0"), slot: 1_050, mintFacts: { ...mintFacts, slot: 1_050 } }], undefined, first.resume, 3]);
  const same = await h.read("unchanged", "?resume=" + first.resume);
  assert.deepEqual([same.observedAt, same.slots, same.resume, "tokens" in same], [NOW + 10, { from: 1_050, to: 1_050 }, first.resume, false]);

  // One changed base unit: the old page cannot be mixed with the new balances.
  node.amounts[0] = LARGE - 1n; node.slot = 1_060;
  await feed.refresh();
  assertError(await h.get(h.path(h.mine, "?limit=2&cursor=" + first.nextCursor), LIVE_PORTFOLIO_TYPE, "reader"), 400, "invalid_cursor");
  const changed = await h.read("snapshot", "?resume=" + first.resume);
  assert.deepEqual(changed.tokens.map(token => token.status === "observed" && token.amount), ["18446744073709551614", "7", "0"]);
  assert.notEqual(changed.resume, first.resume);

  // An outage keeps the last balances and says why, but names no provider.
  node.down = true;
  await feed.refresh();
  const outage = await h.read("unchanged", "?resume=" + changed.resume);
  assert.deepEqual([outage.status, outage.staleReasons, outage.failure],
    ["stale", ["refresh-failed"], { scope: "cluster", method: "getGenesisHash", reason: "read-failed", accounts: null }]);
  h.clock.now += 100;
  assert.deepEqual((await h.read("snapshot")).staleReasons, ["refresh-failed", "expired"]);
  const plain = await h.get<{ synthetic: boolean }>(h.path(h.mine), undefined, "reader");
  assert.deepEqual([plain.status, plain.body.synthetic], [200, true], "the plain JSON is still the synthetic model");
  assert.ok(requests > 0 && h.asked.every(address => address === at(MINE)));
});

/** A minimal good view, to be bent by each case. */
function view(change: Record<string, unknown> = {}, outer: Record<string, unknown> = {}): LiveWalletView {
  return { status: "live", address: at(MINE), ...outer, snapshot: {
    synthetic: false, address: at(MINE), chain: "solana-devnet", genesisHash: DEVNET_GENESIS, commitment: "finalized", observedAt: iso(NOW), bankTime: null,
    slots: { from: 1, to: 1 }, coherent: true, coverage: "complete", sol: { status: "missing", slot: 1 }, tokens: [], gaps: [], ...change } } as unknown as LiveWalletView;
}

test("nobody reads a live portfolio without the right key, scope, grant and wallet", async t => {
  const bound: Record<string, string | undefined> = { "id-reader": user, "id-other": peer, "id-trade": user, "id-admin": user };
  const h = await portfolio(t, () => view(), id => bound[id] === undefined ? null : { userId: bound[id], canWrite: false });
  const get = (id: string, actor?: Actor) => h.get(h.path(id), LIVE_PORTFOLIO_TYPE, actor);
  assertError(await get(h.mine), 401, "unauthorized");
  for (const actor of ["trade", "admin", "unbound"] as const) assertError(await get(h.mine, actor), 403, "unauthorized");
  assertError(await get(h.mine, "other"), 404, "not_found");
  assertError(await get(h.theirs, "reader"), 404, "not_found");
  assertError(await get("0".repeat(64), "reader"), 404, "not_found");
  assertError(await get("not-a-tracking-id", "reader"), 400, "bad_request");
  assert.deepEqual(h.asked, [], "no refused request reaches the source");

  const { resume } = await h.read("snapshot");
  assertError(await h.get(h.path(h.theirs, "?resume=" + resume), LIVE_PORTFOLIO_TYPE, "other"), 400, "invalid_cursor");
  for (const query of ["limit=0", "limit=201", "quote=usd", "resume=" + resume + "&cursor=" + resume, "resume=" + resume + "&resume=" + resume])
    assertError(await h.get(h.path(h.mine, "?" + query), LIVE_PORTFOLIO_TYPE, "reader"), 400, "bad_request");
  for (const query of ["cursor=" + resume, "resume=x", "cursor=x&cursor=x"])
    assertError(await h.get(h.path(h.mine, "?" + query), LIVE_PORTFOLIO_TYPE, "reader"), 400, "invalid_cursor");
  assertError(await h.get(h.path(h.mine, "?resume=" + resume), undefined, "reader"), 400, "bad_request");
  assertError(await h.get(h.path(h.mine) + "/history", LIVE_PORTFOLIO_TYPE), 401, "unauthorized");

  // The grant ends, the subject is deleted, or the wallet leaves the list: each stops the next read.
  const reads = h.asked.length;
  const open = await held(h, h.path(h.mine), LIVE_PORTFOLIO_TYPE, "reader");
  bound["id-reader"] = undefined;
  assertError(await open.finish(), 403, "unauthorized");
  assertError(await get(h.mine, "reader"), 403, "unauthorized");
  bound["id-reader"] = user;
  h.store.tombstoneSubject(user);
  assertError(await get(h.mine, "reader"), 404, "not_found");
  assert.equal(h.backend.remove(peer, h.theirs), true);
  assertError(await get(h.theirs, "other"), 404, "not_found");
  assert.equal(h.asked.length, reads);
});

test("a live portfolio names every state of its source and refuses balances that do not belong", async t => {
  let answer: () => unknown = () => null;
  const h = await portfolio(t, () => answer() as LiveWalletView | null);
  const wallet = { synthetic: false, network: "solana-devnet", asOf: NOW, trackingId: h.mine, address: at(MINE) };
  const failure = { scope: "cluster", method: "getGenesisHash", reason: "read-failed", accounts: null };
  const failed = { ...failure, error: { code: -1, status: 503, host: "provider.invalid" } };
  for (const [value, reason, shown] of [
    [null, "not-followed", null], [{ status: "idle", address: null }, "not-followed", null],
    [{ status: "loading", address: at(MINE) }, "loading", null], [{ status: "unavailable", address: at(MINE), failure: failed }, "read-failed", failure],
  ] as const) {
    answer = () => value;
    assert.deepEqual(await h.read("unavailable"), { kind: "unavailable", status: "unavailable", reason, failure: shown, ...wallet });
  }
  answer = () => { throw new Error("synthetic failure at provider.invalid"); };
  assert.equal((await h.read("unavailable")).reason, "read-failed");

  answer = () => view({ observedAt: iso(NOW - 31) });
  assert.deepEqual((await h.read("snapshot")).staleReasons, ["expired"], "the server checks the age itself");
  answer = () => view({}, { status: "stale", reasons: [], failure: null });
  const unexplained = await h.read("snapshot");
  assert.deepEqual([unexplained.status, unexplained.staleReasons], ["stale", ["feed-stale"]]);
  answer = () => view({ gaps: [failed], coverage: "partial", sol: { status: "unavailable", reason: "not-read" } });
  const partial = await h.read("snapshot");
  assert.deepEqual([partial.coverage, partial.gaps, partial.sol], ["partial", [failure], { status: "unavailable", reason: "not-read" }]);
  assert.deepEqual([partial.total, partial.tokens], [0, []]);

  const token = { account: at(20), program: "spl-token", slot: 1, status: "observed", mint: at(MINT), amount: 1n, frozen: true,
    mintFacts: { status: "unavailable", reason: "missing" }, warnings: [{ code: "transfer-fee", effect: "restricted", current: { basisPoints: 100, maximumFee: LARGE } }] };
  answer = () => view({ tokens: [token, { account: at(21), program: "token-2022", slot: 1, status: "missing", reason: "closed" }] });
  assert.deepEqual((await h.read("snapshot")).tokens, [
    { ...token, amount: "1", warnings: [{ code: "transfer-fee", effect: "restricted", current: { basisPoints: 100, maximumFee: "18446744073709551615" } }] },
    { account: at(21), program: "token-2022", slot: 1, status: "missing", reason: "closed" }]);

  for (const [name, value] of Object.entries({
    "another wallet": { ...view({ address: at(THEIRS) }), address: at(THEIRS) }, "another wallet inside": view({ address: at(THEIRS) }),
    "another wallet still loading": { status: "loading", address: at(THEIRS) }, "mainnet": view({ chain: "solana" }), "localnet": view({ chain: "solana-localnet" }),
    "fixture data": view({ synthetic: true }), "an unknown state": view({}, { status: "ready" }), "an invalid time": view({ observedAt: "soon" }),
    "rounded SOL": view({ sol: { status: "observed", lamports: 1, decimals: 9, slot: 1 } }), "a rounded amount": view({ tokens: [{ ...token, amount: 1 }] }),
    "a negative amount": view({ tokens: [{ ...token, amount: -1n }] }), "more than a u64": view({ tokens: [{ ...token, amount: LARGE + 1n }] }),
  })) {
    answer = () => value;
    const refused = await h.get(h.path(h.mine), LIVE_PORTFOLIO_TYPE, "reader");
    assertError(refused, 500, "internal");
    assert.ok(!JSON.stringify(refused.body).includes(at(THEIRS)), name);
  }
  const without = await portfolio(t, undefined);
  assertError(await without.get(without.path(without.mine), LIVE_PORTFOLIO_TYPE, "reader"), 501, "not_implemented");
});

// ---------------------------------------------------------------------------------------------- deployment

test("a server with a mainnet, mismatched or unbounded live source does not start", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-live-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const good = liveSource({ discovery: unread });
  const backend = new WalletTrackingStore({ enabled: true, chain: "solana-devnet" });
  const wallet = { network: "solana-devnet", maxAgeSeconds: 30, read: () => null } as const;
  const start = (live: object, livePortfolio: object = wallet) => () => createServer({ store, market: market({ ...good, ...live }),
    walletTracking: { synthetic: true, backend, bind: () => null, livePortfolio: { ...wallet, ...livePortfolio } } });
  assert.doesNotThrow(start({}));
  for (const network of ["solana", "solana-mainnet", "solana-testnet", undefined, ["solana-devnet"]]) {
    assert.throws(start({ network }), /only devnet and localnet/);
    assert.throws(start({}, { network }), /only devnet and localnet/);
  }
  for (const maxAgeSeconds of [0, -1, 1.5, NaN, Infinity, undefined]) assert.throws(start({ maxAgeSeconds }), /age limit/);
  assert.throws(start({}, { network: "solana-localnet" }), /different chains/);

  // The live list must follow the listing removals of the marketplace.
  const [workflow, another] = [{ lookup: unread }, { lookup: unread }] as unknown as [MarketService["listingWorkflow"], MarketService["listingWorkflow"]];
  const listed = (listingWorkflow: MarketService["listingWorkflow"]) => () => createServer({ store,
    listing: { synthetic: true, workflow } as unknown as NonNullable<ServerOptions["listing"]>,
    market: market(liveSource({ discovery: unread, listingWorkflow }), { ...plainService, listingWorkflow: workflow }) });
  assert.doesNotThrow(listed(workflow));
  assert.throws(listed(another), /must share a workflow/);
  assert.throws(listed(undefined), /must share a workflow/);
});

test("neither live read passes the compliance gate outside the test profile", async t => {
  const reads: string[] = [];
  const h = await portfolio(t, address => { reads.push(address); return view(); });
  const live = marketplace(["a"]);
  live.launch("a");
  const m = await serve(t, { market: market(liveSource(live.service, () => { reads.push("feed"); return { status: "live", synthetic: false, observedAt: NOW }; })) });
  const profile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (profile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = profile; });
  process.env.BARK_FRONTIER_PROFILE = "devnet";
  assertError(await m.get("/market/discovery", LIVE_MARKET_TYPE), 501, "compliance-pending");
  assertError(await h.get(h.path(h.mine), LIVE_PORTFOLIO_TYPE, "reader"), 501, "compliance-pending");
  assert.deepEqual(reads, []);
});

test("a live read that is under way gets its full answer when the server shuts down", async t => {
  const live = marketplace(["a", "b"]);
  live.launch("a");
  const harness = await serve(t, { market: market(liveSource(live.service)) });
  const request = await held(harness, "/market/discovery", LIVE_MARKET_TYPE);
  const shutdown = closeGracefully(harness.server, { timeoutMs: 4_000 });
  live.launch("b");
  const answer = await request.finish<Of<LiveMarketBody, "snapshot">>();
  assert.deepEqual([answer.status, answer.type, ids(answer.body.items)], [200, LIVE_MARKET_TYPE, ["b", "a"]]);
  assert.equal((await shutdown).drained, true);
  await assert.rejects(harness.get("/market/discovery", LIVE_MARKET_TYPE));
});
