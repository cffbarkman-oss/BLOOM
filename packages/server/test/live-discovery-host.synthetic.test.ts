import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import fc from "fast-check";
import { createEvidenceBundle, evidence } from "@bark/evidence";
import { ListingService, MarketService, type ListingRecord } from "@bark/market";
import { InMemoryRepository } from "@bark/project";
import { createVenueRegistry, liveMarketRows, LiveProjectionFeed, type LiveNetwork, type LiveObservation } from "@bark/projection";
import { FileEventStore } from "@bark/runner";
import type * as Indexer from "../../indexer/dist/src/index.js";
import { createServer, InMemoryIdempotencyStore, LIVE_MARKET_TYPE, type LiveMarketBody, type LiveMarketSource, type MarketOptions } from "../src/index.js";
import {
  startLiveDiscoveryHost, type LiveDiscoveryFailure, type LiveDiscoveryFeed, type LiveDiscoveryHostOptions,
} from "../src/live-discovery-host.js";
import { createLiveMarket } from "../src/server-live-market-portfolio.js";

/*
 * Synthetic and offline. The server listens on 127.0.0.1 only, every timer is virtual, and nothing sleeps. The tokens
 * pass a real LiveProjectionFeed and a real MarketService. That feed marks its model `synthetic: false`, as a host's
 * devnet feed does. Every mint, signature and amount is made up. The last part runs the real feed and chain clock.
 */

// @bark/server does not depend on @bark/indexer, so its build is loaded by path.
const { createLiveClock, startMultiMarketFeed } =
  await import(new URL("../../../indexer/dist/src/index.js", import.meta.url).href) as typeof Indexer;

const NOW = 1_800_000_000, LIMIT = 60;
const DIGITS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const digits = (n: number): string => DIGITS[Math.floor(n / 3364)]! + DIGITS[Math.floor(n / 58) % 58]! + DIGITS[n % 58]!;
/** Base58 text of 32 and of 64 bytes. Both are almost only zero bytes. */
const mint = (n: number): string => "1".repeat(29) + digits(65_536 + n);
const signature = (n: number): string => "1".repeat(61) + digits(65_536 + n);
const SOL = mint(60_000), TRADER = mint(60_001);
const PUMP = [...createVenueRegistry().values()].find(venue => venue.name === "pump.fun")!.programId;
const idOf = (n: number, network: LiveNetwork = "devnet"): string => "solana-" + network + ":" + mint(n);
const iso = (at: number): string => new Date(at * 1000).toISOString();
/** Lets every promise settle that needs no timer. */
const settle = () => new Promise<void>(resolve => void setImmediate(resolve));
const never = () => new Promise<never>(() => {});

/** One trade of token `n`. */
const trade = (n: number, slot = 100, blockTime = NOW - 100): LiveObservation => ({ commitment: "finalized", programId: PUMP, events: [{
  id: signature(n) + ":pumpfun:trade:0", kind: "trade", source: "pumpfun", slot, index: 0, blockTime, signature: signature(n), mint: mint(n),
  payload: { price: 0.5, baseSize: 9_007_199_254_740_993n, quoteSize: 5n, quoteMint: SOL, trader: TRADER, side: "buy" } }] });

/** A live marketplace that lists the tokens 1 to 9. It shows each one after its first trade. */
function marketplace(wall: { readonly now: number }, network: LiveNetwork = "devnet") {
  const model = new LiveProjectionFeed({ network, now: () => wall.now * 1000 });
  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => iso(NOW)));
  for (let n = 1; n < 10; n += 1) listings.review({ projectId: idOf(n, network), origin: { status: "observed", value: "bark-launched",
    evidence: { id: "synthetic-origin", source: "synthetic-registry", observedAt: iso(NOW) } } }, "synthetic-operator", iso(NOW));
  const service = new MarketService({ live: { network, feed: model, rows: liveMarketRows }, commitment: "finalized", listings,
    tools: { evidence, createEvidenceBundle }, clock: () => wall.now });
  return { model, service };
}

/** Virtual timers. `fire` runs the next one that is due and moves the time to it. */
function virtualTimers() {
  const active = new Map<number, { readonly at: number; readonly ms: number; readonly run: () => void }>();
  let id = 0, now = 0;
  const clock = {
    active,
    now: () => now,
    timers: {
      set(run: () => void, ms: number): number { active.set((id += 1), { at: now + ms, ms, run }); return id; },
      clear: (timer: unknown) => void active.delete(timer as number),
    },
    async fire(): Promise<void> {
      await settle();
      const [next] = [...active].sort(([, a], [, b]) => a.at - b.at);
      assert.ok(next, "no timer is set");
      active.delete(next[0]);
      now = next[1].at;
      next[1].run();
      await settle();
    },
    /** Lets `ms` go by and fires every timer that is due on the way. */
    async pass(ms: number): Promise<void> {
      const end = now + ms;
      for (await settle(); [...active.values()].some(timer => timer.at <= end);) await clock.fire();
      now = end;
    },
  };
  return clock;
}

const A = "market-a", B = "market-b";
type Claim = { readonly throughSeconds: number } | null;
/** A host on a made-up feed and chain clock. The feed vouches for two markets, and the first proof is 20 seconds old. */
function scripted(given: Partial<LiveDiscoveryHostOptions> = {}, first: Claim = { throughSeconds: NOW - 20 }) {
  const wall = { now: NOW };
  const { model, service } = marketplace(wall);
  model.observe(trade(1));
  const virtual = virtualTimers(), failures: LiveDiscoveryFailure[] = [];
  const state = {
    phase: "running", confirmed: { [A]: { from: 1, to: 200 }, [B]: { from: 1, to: 200 } } as Record<string, { from: number; to: number } | null | undefined>,
    claim: (): Claim | Promise<Claim> => first, asked: 0,
  };
  const feed: LiveDiscoveryFeed = { status: () => ({ phase: state.phase,
    markets: Object.values(state.confirmed).map(confirmed => ({ confirmed: confirmed as { to: number } | null })) }) };
  const host = startLiveDiscoveryHost({ service, feed, chainClock: { read: async () => { state.asked += 1; return state.claim(); } },
    replay: Promise.resolve(), clock: () => wall.now, maxAgeSeconds: LIMIT, timers: virtual.timers,
    onFailure: failure => { failures.push(failure); }, ...given });
  return { host, wall, model, service, state, virtual, failures, read: reader(host.source, wall) };
}

/** Reads the source as GET /market/discovery does, but without HTTP. */
function reader(source: LiveMarketSource, wall: { readonly now: number }) {
  const live = createLiveMarket(source, new Map());
  return () => live({ sort: "recency", limit: 50 }, wall.now);
}
/** What a client is told: the status, the reasons for doubt, the time of the list and its tokens. */
const told = (body: LiveMarketBody) => body.kind === "unavailable" ? [body.status, body.reason]
  : [body.status, body.staleReasons, body.observedAt, body.kind === "snapshot" ? body.items.map(item => item.id) : []];

const unread = (): never => { throw new Error("the plain service must not be read"); };
/** A listening server with this live source. It keeps every log line. */
async function serve(t: TestContext, source: LiveMarketSource, wall: { readonly now: number }) {
  const dir = mkdtempSync(join(tmpdir(), "bark-live-host-")), lines: unknown[] = [];
  const service: MarketOptions["service"] = { search: unread, discovery: unread, project: unread, holders: unread, evidence: unread,
    quote: unread, review: unread, delist: unread };
  const server = createServer({ store: new FileEventStore(join(dir, "events.synthetic.jsonl")), now: () => wall.now,
    logger: { log: (...line) => { lines.push(line); } }, market: { service, idempotency: new InMemoryIdempotencyStore(), live: source } });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });
  const { port } = server.address() as AddressInfo;
  return { lines, async get() {
    const response = await fetch("http://127.0.0.1:" + port + "/market/discovery", { headers: { accept: LIVE_MARKET_TYPE } });
    const text = await response.text();
    let headers = "";
    response.headers.forEach((value, name) => { headers += name + ": " + value + "\n"; });
    return { status: response.status, type: response.headers.get("content-type"), seen: text + headers, body: JSON.parse(text) as LiveMarketBody };
  } };
}

test("at the age limit the list is live, one second later it is stale", async t => {
  const { host, wall, state, virtual } = scripted();
  const server = await serve(t, host.source, wall);
  await settle();
  const proven = NOW - 20;
  state.claim = () => null;
  const expected = { kind: "snapshot", synthetic: false, network: "solana-devnet", observedAt: proven, total: 1 };
  for (const [now, status, staleReasons] of [
    [NOW, "live", []], [proven + 60, "live", []], [proven + 61, "stale", ["expired"]], [proven + 100_000, "stale", ["expired"]],
  ] as const) {
    wall.now = now;
    const { status: code, type, body } = await server.get();
    assert.deepEqual([code, type], [200, LIVE_MARKET_TYPE]);
    assert.partialDeepStrictEqual(body, { ...expected, status, staleReasons, asOf: now });
    assert.deepEqual(told(body).at(-1), [idOf(1)], "the last good list stays");
  }
  // A new proof makes the same list live again.
  state.claim = () => ({ throughSeconds: wall.now - 60 });
  await virtual.fire();
  assert.deepEqual(told((await server.get()).body), ["live", [], wall.now - 60, [idOf(1)]]);
});

test("before the replay ends the answer is unavailable", async t => {
  const unavailable = ["unavailable", "feed-unavailable"];
  let end = (): void => {};
  const { host, wall, model, state, virtual, failures } = scripted({ replay: new Promise<void>(resolve => { end = resolve; }) });
  const server = await serve(t, host.source, wall);
  // The feed vouches for both markets, and the chain clock has its proof. Only the stored events are still on their way.
  for (let i = 0; i < 3; i += 1) {
    await virtual.fire();
    const { seen, body } = await server.get();
    assert.deepEqual(told(body), unavailable);
    assert.ok(!seen.includes(mint(1)), "no token is shown, not even as an old one");
  }
  model.replay(trade(2, 50, NOW - 500));
  end();
  await settle();
  assert.deepEqual(told((await server.get()).body), ["live", [], NOW - 20, [idOf(1), idOf(2)]]);

  // After the replay the first confirmation can still be missing. The feed then reads what came after the last run.
  const unproven = scripted({}, null);
  for (let i = 0; i < 3; i += 1) {
    await unproven.virtual.fire();
    assert.deepEqual(told(unproven.read()), unavailable);
  }
  unproven.state.claim = () => ({ throughSeconds: NOW - 5 });
  await unproven.virtual.fire();
  assert.deepEqual(told(unproven.read()), ["live", [], NOW - 5, [idOf(1)]]);

  // A replay that fails has put back only a part. It does not count as one that has ended.
  const failed = scripted({ replay: Promise.reject(new Error("disk")) });
  for (let i = 0; i < 3; i += 1) {
    await failed.virtual.fire();
    assert.deepEqual(told(failed.read()), unavailable);
  }
  assert.deepEqual([failures, failed.failures], [[], ["replay"]]);
});

test("a dead feed never reads as live, and the last list keeps its time", async () => {
  const { state, wall, virtual, read, failures } = scripted();
  await settle();
  const live = ["live", [], NOW - 20, [idOf(1)]], stale = ["stale", ["feed-stale"], NOW - 20, [idOf(1)]];
  const good = { ...state.confirmed };
  const check = (what: string, change: () => void): void => {
    assert.deepEqual(told(read()), live, "before: " + what);
    change();
    assert.deepEqual(told(read()), stale, what);
    Object.assign(state, { phase: "running", confirmed: { ...good } });
  };
  for (const phase of ["stopping", "stopped", "failed", "unheard-of", ""]) check("the feed is " + phase, () => { state.phase = phase; });
  for (const market of [A, B]) check("one of two markets is behind, failed or connects again", () => { state.confirmed[market] = null; });
  check("a feed that does not confirm anything", () => { state.confirmed = { [A]: undefined }; });
  check("a feed without markets", () => { state.confirmed = {}; });
  assert.deepEqual(told(read()), live, "it is live again once every market is confirmed");

  // While the feed is down the chain clock has no proof. Time goes on, but the list gets no newer.
  Object.assign(state, { phase: "failed", claim: () => null });
  for (let second = 1; second <= 200; second += 1) {
    wall.now = NOW + second;
    if (second % 5 === 0) await virtual.fire();
    assert.deepEqual(told(read()), ["stale", second > 40 ? ["feed-stale", "expired"] : ["feed-stale"], NOW - 20, [idOf(1)]]);
  }
  assert.deepEqual(failures, [], "no proof is not an error");
});

test("a feed that hangs but still calls itself confirmed turns stale with its proof", async () => {
  for (const claim of [() => null, never, () => Promise.reject(new Error("node down")), () => { throw new Error("closed"); },
    () => ({ throughSeconds: NOW - 20 })]) {
    const { state, wall, virtual, read } = scripted();
    await settle();
    state.claim = claim;
    for (wall.now = NOW; wall.now <= NOW + 45; wall.now += 5) {
      if (virtual.active.size > 0) await virtual.fire();
      assert.deepEqual(told(read()), [wall.now <= NOW + 40 ? "live" : "stale", wall.now <= NOW + 40 ? [] : ["expired"], NOW - 20, [idOf(1)]]);
    }
  }
});

test("an error with a provider URL never leaks", async t => {
  const SECRET = "made-up-path-of-a-provider";
  const error = () => new Error("connect failed: https://node.invalid/" + SECRET, { cause: new Error("https://node.invalid/" + SECRET) });
  const loose: unknown[] = [];
  const onLoose = (reason: unknown): void => { loose.push(reason); };
  process.on("unhandledRejection", onLoose);
  t.after(() => process.off("unhandledRejection", onLoose));
  const fail = (): never => { throw error(); };
  const broken = marketplace({ now: NOW });
  const cases: readonly (readonly [string, Partial<LiveDiscoveryHostOptions>, readonly unknown[], readonly LiveDiscoveryFailure[]])[] = [
    ["the replay", { replay: Promise.reject(error()) }, ["unavailable", "feed-unavailable"], ["replay"]],
    ["the chain clock", { chainClock: { read: () => Promise.reject(error()) } }, ["unavailable", "feed-unavailable"], ["confirmation"]],
    ["a chain clock that throws", { chainClock: { read: fail } }, ["unavailable", "feed-unavailable"], ["confirmation"]],
    ["the host's clock", { clock: fail }, ["unavailable", "feed-unavailable"], ["confirmation"]],
    ["the feed", { feed: { status: fail } }, ["unavailable", "read-failed"], ["feed"]],
    ["the marketplace", { service: { discovery: fail, listingWorkflow: undefined, liveNetwork: broken.service.liveNetwork } }, ["unavailable", "read-failed"], []],
    ["an endpoint in the feed's own status", { feed: { status: () => ({ phase: "https://node.invalid/" + SECRET, markets: [] }) } },
      ["stale", ["feed-stale"], NOW - 20, [idOf(1)]], []],
  ];
  for (const [what, given, answer, failed] of cases) {
    const { host, wall, failures } = scripted(given);
    const server = await serve(t, host.source, wall);
    await settle();
    const { status, seen, body } = await server.get();
    assert.deepEqual([status, told(body), failures], [200, answer, failed], what);
    assert.ok(server.lines.length > 0, "the server logs the request");
    for (const text of [seen, JSON.stringify(server.lines)]) assert.ok(!text.includes(SECRET) && !text.includes("node.invalid"), what);
  }
  // Another reader of `source.feed` gets an error without the text and without the cause.
  const { host } = scripted({ feed: { status: fail } });
  await settle();
  assert.throws(() => host.source.feed(), (thrown: Error) => thrown.message === "The live feed could not be read" && thrown.cause === undefined);

  // An observer that fails itself neither ends the host nor leaves an open rejection.
  for (const onFailure of [fail, () => Promise.reject(error()) as unknown as void]) {
    const run = scripted({ onFailure, replay: Promise.reject(error()), chainClock: { read: fail } });
    for (let i = 0; i < 3; i += 1) await run.virtual.fire();
  }
  await settle();
  assert.deepEqual(loose, [], "no rejection stays open, because Node would print it");
});

test("the time of the list never goes back, and never passes the question", async () => {
  const { state, wall, virtual, read, failures } = scripted();
  await settle();
  const observedAt = async (claim: () => Claim | Promise<Claim>): Promise<unknown> => {
    state.claim = claim;
    await virtual.fire();
    return told(read())[2];
  };
  assert.equal(await observedAt(() => ({ throughSeconds: NOW - 10 })), NOW - 10);
  assert.equal(await observedAt(() => ({ throughSeconds: NOW - 11 })), NOW - 10, "an older proof moves nothing");
  assert.equal(await observedAt(() => null), NOW - 10);
  assert.deepEqual(failures, []);
  for (const throughSeconds of [NaN, NOW - 5.5, NOW + 0.5, -1, Infinity, -Infinity, undefined as unknown as number])
    assert.equal(await observedAt(() => ({ throughSeconds })), NOW - 10, String(throughSeconds));
  assert.equal(await observedAt(() => undefined as unknown as null), NOW - 10);
  assert.deepEqual(failures, Array(8).fill("confirmation"));

  // A chain time from far ahead would keep a dead feed young for long. So the time of the question is the limit.
  assert.equal(await observedAt(() => ({ throughSeconds: NOW + 3_600 })), NOW);
  // So it is for a slow answer, because the feed can have died since.
  assert.equal(await observedAt(async () => { wall.now = NOW + 30; return { throughSeconds: NOW + 25 }; }), NOW);
  assert.equal(await observedAt(() => ({ throughSeconds: NOW + 25 })), NOW + 25);

  // Without a readable host clock no proof gets a time. An earlier one keeps its own.
  const clock = { now: NaN }, undated = scripted({ clock: () => clock.now });
  await settle();
  assert.deepEqual(told(undated.read()), ["unavailable", "feed-unavailable"]);
  for (const now of [NOW, NaN, Infinity, -1]) {
    clock.now = now;
    await undated.virtual.fire();
    assert.deepEqual(told(undated.read()), ["live", [], NOW - 20, [idOf(1)]], String(now));
  }
  assert.deepEqual(undated.failures, Array(4).fill("confirmation"));

  // The host's clock goes back. The age is then unknown, so the list is not live.
  wall.now = NOW;
  assert.equal(await observedAt(() => ({ throughSeconds: NOW + 25 })), NOW + 25);
  assert.deepEqual(told(read()).slice(0, 2), ["stale", ["clock-mismatch"]]);
});

test("only a live marketplace of a test network starts, with limits that can work", async () => {
  const wall = { now: NOW }, { service } = marketplace(wall);
  let asked = 0;
  const good: LiveDiscoveryHostOptions = { service, feed: { status: unread }, chainClock: { read: async () => { asked += 1; return null; } },
    replay: Promise.resolve(), clock: () => NOW, maxAgeSeconds: LIMIT, timers: virtualTimers().timers };
  const start = (given: object) => () => { startLiveDiscoveryHost({ ...good, ...given }); };
  // `liveNetwork` is null for a synthetic marketplace.
  for (const liveNetwork of [null, undefined, "mainnet", "mainnet-beta", "testnet", "solana-devnet", ["devnet"]])
    assert.throws(start({ service: { discovery: unread, liveNetwork } }), /Only a live marketplace of devnet or localnet/);
  for (const maxAgeSeconds of [0, -1, 1.5, NaN, Infinity, "60", undefined]) assert.throws(start({ maxAgeSeconds }), /maxAgeSeconds must be/);
  for (const refreshMs of [0, -1, 0.5, NaN, Infinity, "5", LIMIT * 1_000 + 1]) assert.throws(start({ refreshMs }), /refreshMs must be/);
  // Above this, setTimeout would fire after one millisecond.
  assert.throws(start({ refreshMs: 2 ** 31, maxAgeSeconds: 10_000_000 }), /refreshMs must be/);
  assert.throws(start({ replay: undefined }), TypeError, "a forgotten replay is not one that has ended");
  assert.equal(asked, 0);

  for (const network of ["devnet", "localnet"] as const) {
    const { source } = startLiveDiscoveryHost({ ...good, service: marketplace(wall, network).service, refreshMs: LIMIT * 1_000 });
    assert.deepEqual([source.network, source.maxAgeSeconds, Object.isFrozen(source)], ["solana-" + network, LIMIT, true]);
  }
  assert.equal(asked, 2);
});

test("the chain clock hears one question at a time, and none after the stop", async () => {
  const { host, state, virtual, read } = scripted();
  assert.deepEqual([state.asked, virtual.active.size], [1, 0], "no timer runs next to an open question");
  await settle();
  for (let i = 2; i < 5; i += 1) {
    assert.deepEqual([...virtual.active.values()].map(timer => timer.ms), [5_000]);
    await virtual.fire();
    assert.equal(state.asked, i);
  }
  assert.equal(told(read())[0], "live");
  host.stop();
  assert.equal(virtual.active.size, 0);
  assert.deepEqual(told(read()), ["stale", ["feed-stale"], NOW - 20, [idOf(1)]], "nobody follows the feed any more");

  // A stop during a question: its answer starts no new timer.
  const late = scripted();
  late.host.stop();
  late.host.stop();
  await settle();
  assert.deepEqual([late.state.asked, late.virtual.active.size, told(late.read())[0]], [1, 0, "stale"]);
});

test("the default timer asks again without keeping the process alive", () => {
  const script = `
    const { startLiveDiscoveryHost } = await import(${JSON.stringify(new URL("../src/live-discovery-host.js", import.meta.url).href)});
    let asked = 0;
    const work = setInterval(() => {}, 1_000);
    startLiveDiscoveryHost({ service: { liveNetwork: "devnet" }, feed: {}, replay: Promise.resolve(), clock: () => 1, maxAgeSeconds: 60, refreshMs: 1,
      chainClock: { read: async () => { if (++asked === 3) { clearInterval(work); process.stdout.write("asked three times"); } return null; } } });`;
  const { status, signal, stdout, stderr } = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: {}, encoding: "utf8", timeout: 30_000 });
  assert.deepEqual([status, signal, stdout, stderr], [0, null, "asked three times", ""]);
});

test("random histories: live only with a replay, a vouching feed and a proof within the limit", async () => {
  const step = fc.oneof(
    fc.record({ kind: fc.constant("wait" as const), seconds: fc.integer({ min: 1, max: 40 }) }),
    fc.record({ kind: fc.constant("claim" as const), age: fc.option(fc.integer({ min: -30, max: 90 })) }),
    fc.record({ kind: fc.constant("market" as const), name: fc.constantFrom(A, B), good: fc.boolean() }),
    fc.record({ kind: fc.constant("phase" as const), phase: fc.constantFrom("running", "running", "failed") }),
    fc.record({ kind: fc.constant("replay" as const) }),
    fc.record({ kind: fc.constant("stop" as const) }),
  );
  const seen: Record<string, number> = {};
  await fc.assert(fc.asyncProperty(fc.array(step, { maxLength: 25, size: "max" }), async steps => {
    let end = (): void => {};
    const { host, state, wall, virtual, read } = scripted({ replay: new Promise<void>(resolve => { end = resolve; }) });
    await settle();
    // What must hold, kept apart from the code under test.
    let [isReplayed, isStopped, provenAt] = [false, false, NOW - 20];
    for (const next of steps) {
      if (next.kind === "wait") wall.now += next.seconds;
      else if (next.kind === "market") state.confirmed[next.name] = next.good ? { from: 1, to: 2 } : null;
      else if (next.kind === "phase") state.phase = next.phase;
      else if (next.kind === "replay") { end(); await settle(); isReplayed = true; }
      else if (next.kind === "stop") { host.stop(); isStopped = true; }
      else if (!isStopped) {
        const { age } = next, throughSeconds = wall.now - (age ?? 0);
        state.claim = () => age === null ? null : { throughSeconds };
        await virtual.fire();
        if (age !== null) provenAt = Math.max(provenAt, Math.min(throughSeconds, wall.now));
      }
      const vouched = !isStopped && state.phase === "running" && state.confirmed[A] !== null && state.confirmed[B] !== null;
      const body = read();
      const expected = !isReplayed ? "unavailable" : vouched && wall.now - provenAt <= LIMIT ? "live" : "stale";
      assert.equal(body.status, expected);
      if (body.kind !== "unavailable") assert.equal(body.observedAt, provenAt);
      seen[expected] = (seen[expected] ?? 0) + 1;
    }
  }), { numRuns: 200, seed: 68 });
  for (const status of ["live", "stale", "unavailable"]) assert.ok((seen[status] ?? 0) > 100, "the histories reach " + status);
});

// ---- The real feed, chain clock, read model and marketplace on a fake node ----

/** One finalized trade on the fake chain. */
interface Row { readonly n: number; readonly slot: number }
type Reply = Indexer.RpcTransaction;

/** A devnet node with two and a half slots per second. Its newest finalized slot is 13 seconds old, as on the real chain. */
function fakeNode(wall: () => number) {
  const SLOTS_PER_SECOND = 2.5, START = NOW - 10_000;
  const open = new Set<{ readonly onLogs: (notification: Indexer.LiveDevnetNotification) => void; readonly onClose: () => void }>();
  const node = {
    chain: [] as Row[],
    /** Replaced while the node is down. */
    outage: null as (() => Promise<never>) | null,
    tip: () => Math.floor((wall() - 13 - START) * SLOTS_PER_SECOND),
    secondOf: (slot: number) => START + Math.floor(slot / SLOTS_PER_SECOND),
    /** Token `n` is traded in the newest finalized slot. */
    add(n: number): void {
      const row = { n, slot: node.tip() };
      node.chain.push(row);
      if (node.outage === null) for (const { onLogs } of open) onLogs({ signature: signature(n), slot: row.slot });
    },
    /** The connection closes too, unless the node dies without a word. */
    fail(outage: () => Promise<never>, isSilent: boolean): void {
      node.outage = outage;
      if (isSilent) return;
      for (const { onClose } of open) onClose();
      open.clear();
    },
  };
  const answer = async <T>(make: () => T): Promise<T> => node.outage === null ? make() : node.outage();
  const endpoint = { id: "node-a", rpc: {
    getGenesisHash: () => answer(() => "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"),
    getSlot: () => answer(() => node.tip()),
    getBlockTime: (slot: number) => answer(() => node.secondOf(slot)),
    getSignaturesForAddress: ({ limit, before }: { readonly limit: number; readonly before?: string }) => answer(() => {
      const rows = [...node.chain].reverse();
      const from = before === undefined ? 0 : rows.findIndex(row => signature(row.n) === before) + 1;
      return rows.slice(from, from + limit).map(({ n, slot }) => ({ signature: signature(n), slot, err: null }));
    }),
    getTransaction: (wanted: string) => answer((): Reply | null => {
      const row = node.chain.find(({ n }) => signature(n) === wanted)!;
      return { signature: wanted, slot: row.slot, blockTime: node.secondOf(row.slot), transaction: { message: { accountKeys: [PUMP, TRADER] } },
        meta: { err: null, logMessages: [mint(row.n)], preTokenBalances: [], postTokenBalances: [] } } as Reply;
    }),
  }, subscriptions: { subscribeLogs: (_: unknown, handlers: Parameters<typeof open.add>[0]) => answer(() => {
    open.add(handlers);
    return { close: () => void open.delete(handlers) };
  }) } };
  return { node, endpoint };
}

/** The whole composition of a host, as the header of the module shows it. */
function running(order: Indexer.MergeOrder) {
  const virtual = virtualTimers();
  const wall = { get now() { return NOW + Math.floor(virtual.now() / 1000); } };
  const { model, service } = marketplace(wall);
  const { node, endpoint } = fakeNode(() => wall.now);
  const decode = ({ meta }: Reply) => (meta?.logMessages ?? []).map(line =>
    ({ mint: line, price: 0.5, baseSize: 7n, quoteSize: 5n, quoteMint: SOL, trader: TRADER }));
  const port = model.connectMarkets({ pumpfun: { programId: PUMP, decode } });
  let checkpoint: string | null = null;
  const failures: string[] = [];
  const feed = startMultiMarketFeed({ cluster: "devnet", order, endpoints: [endpoint], confirmQuietMarkets: true, timers: virtual.timers,
    indexers: port.indexers as unknown as Indexer.MultiMarketFeedOptions["indexers"], commit: batch => { port.commit(batch); },
    onFailure: ({ code }) => { failures.push(code); },
    markets: [{ address: PUMP, source: "pumpfun", checkpoint: { read: () => checkpoint, write: next => { checkpoint = next; } } }] });
  const chainClock = createLiveClock({ feed, markets: [PUMP], endpoints: [endpoint], timers: virtual.timers, nowSeconds: () => wall.now });
  const host = startLiveDiscoveryHost({ service, feed, chainClock, replay: Promise.resolve().then(() => { model.replay(trade(1, 5_000, NOW - 8_000)); }),
    clock: () => wall.now, maxAgeSeconds: LIMIT, timers: virtual.timers });
  const read = reader(host.source, wall);
  /** One answer per second, each with its age. */
  const watch = async (seconds: number, check: (body: LiveMarketBody, age: number, second: number) => void): Promise<void> => {
    for (let second = 1; second <= seconds; second += 1) {
      await virtual.pass(1_000);
      const body = read();
      check(body, body.kind === "unavailable" ? NaN : wall.now - body.observedAt, second);
    }
  };
  return { node, feed, host, wall, virtual, watch, read, failures };
}

test("on the real feed a quiet market stays live, and an outage is stale until the feed has caught up", async t => {
  const outages: readonly (readonly [string, Indexer.MergeOrder, () => Promise<never>])[] = [
    ["refuses", "slots", () => Promise.reject(new Error("https://node.invalid/made-up"))], ["hangs", "markets", never]];
  for (const [what, order, outage] of outages) {
    const { node, feed, host, wall, watch, read, failures } = running(order);
    node.add(2);
    const server = await serve(t, host.source, wall);
    assert.deepEqual(told(read()), ["unavailable", "feed-unavailable"]);
    const ids = (body: LiveMarketBody) => told(body).at(-1);

    // The stored token is there at once. It is not shown before the feed has confirmed its market.
    let waited = 0;
    await watch(60, (body, _, second) => { if (body.status === "unavailable") waited = second; else assert.equal(body.status, "live"); });
    assert.ok(waited < 40, "the first confirmation comes with the second listing: " + waited);
    assert.deepEqual(told((await server.get()).body), ["live", [], (read() as { observedAt: number }).observedAt, [idOf(2), idOf(1)]]);

    // Ten minutes without a trade: live in each second, although no event says so.
    let oldest = 0, youngest = Infinity, staleAfter = 0;
    await watch(600, (body, age) => { assert.equal(body.status, "live"); oldest = Math.max(oldest, age); youngest = Math.min(youngest, age); });
    // The advice about the age limit in the header of the module rests on these two numbers.
    assert.ok(youngest >= 15 && oldest > 45 && oldest <= 55, "from " + youngest + " to " + oldest);
    node.add(3);
    await watch(5, () => {});
    assert.deepEqual(ids(read()), [idOf(3), idOf(2), idOf(1)]);

    // The node dies and a trade goes by. The list stays, and no answer after the limit is live.
    node.fail(outage, outage === never);
    node.add(4);
    const died = wall.now;
    let isStale = false;
    await watch(300, (body, age, second) => {
      if (body.status === "live") staleAfter = second;
      assert.ok(body.kind === "snapshot" && body.observedAt <= died, what);
      assert.deepEqual(ids(body), [idOf(3), idOf(2), idOf(1)]);
      assert.ok(body.status === "stale" || (!isStale && age <= LIMIT), "live again without a proof");
      isStale = body.status === "stale";
    });
    assert.ok(isStale && failures.length > 0);
    // A closed connection shows at once. A silent death shows when the next listing gets no answer.
    assert.ok(outage === never ? staleAfter > 0 && staleAfter <= LIMIT : staleAfter === 0, what + ": " + staleAfter);
    assert.deepEqual(told((await server.get()).body).slice(0, 2), ["stale", ["feed-stale", "expired"]]);

    // Back again. It is live only with the trade that it had missed.
    node.outage = null;
    let isBack = false;
    await watch(180, body => {
      if (body.status === "live") { isBack = true; assert.deepEqual(ids(body), [idOf(4), idOf(3), idOf(2), idOf(1)]); }
      else assert.equal(isBack, false, "no relapse");
    });
    assert.ok(isBack, what);

    await feed.stop();
    assert.equal(read().status, "stale", "a feed that was stopped");
    host.stop();
  }
});
