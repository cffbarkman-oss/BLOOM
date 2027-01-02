import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import type { ApiError, NotificationInboxPage, WalletActivityPage, WalletTrackingPage, WalletTrackingRecord, PortfolioSnapshot, PortfolioHistory } from "@bark/api";
import { KeyStore, hashKey, type Scope } from "@bark/auth";
import { NotificationEngine } from "@bark/notify";
import { createVenueRegistry, FixtureReplaySource, type FixtureEvent } from "@bark/projection";
import { FileEventStore } from "@bark/runner";
import { PortfolioStore, WalletTrackingStore, walletActivityNotificationAccess, walletActivityNotificationEvent } from "@bark/wallet-tracking";
import { createServer, type NotificationOptions, type WalletTrackingOptions } from "../src/index.js";

const now = 1_800_000_000;
const base = "/v1/wallet-tracking";
const address = "1".repeat(31) + "2";
const otherAddress = "1".repeat(31) + "3";
const pump = [...createVenueRegistry().values()].find(venue => venue.name === "pump.fun")!;
const actors = ["writer", "reader", "other", "trade", "admin", "unbound"] as const;
type Actor = typeof actors[number];
const user = "synthetic-tracking-user";
const peer = "synthetic-tracking-peer";
const credential = (actor: Actor) => "bk_synthetic-tracking-fixture-" + actor;
const credentialId = (actor: Actor) => "synthetic-tracking-credential-" + actor;

interface Reply<T> { status: number; headers: Record<string, string>; body: T }

/** In-process server listener with synthetic key grants and no sockets. */
function call<T = unknown>(server: Server, method: "GET" | "POST", url: string, actor?: Actor,
  body?: string, extra?: Record<string, string[]>): Promise<Reply<T>> {
  const headersDistinct: Record<string, string[]> = {
    ...(actor === undefined ? {} : { authorization: ["Bearer " + credential(actor)] }), ...extra,
  };
  const headers = Object.fromEntries(Object.entries(headersDistinct).map(([name, values]) => [name, values.join(", ")]));
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(body)]), {
    method, url, headers, headersDistinct, synthetic: true,
  });
  return new Promise((resolve, reject) => {
    let status = 0;
    let responseHeaders: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number, values: Record<string, string>) {
        status = code;
        responseHeaders = values;
        res.headersSent = true;
      },
      end(payload: string) {
        res.emit("finish");
        res.emit("close");
        resolve({ status, headers: responseHeaders, body: JSON.parse(payload) as T });
      },
      destroy() { reject(new Error("synthetic response closed")); },
    });
    server.emit("request", req, res);
  });
}

function setup(t: TestContext) {
  const backend = new WalletTrackingStore({ enabled: true });
  const keys = new KeyStore(actors.map(actor => ({
    id: credentialId(actor), hash: hashKey(credential(actor)), prefix: "synthetic",
    scopes: [actor === "trade" ? "trade" : actor === "admin" ? "admin" : "read"] satisfies Scope[],
    label: "synthetic fixture", createdAt: now, expiresAt: null,
  })));
  const options: WalletTrackingOptions = {
    synthetic: true, backend, bind(id) {
      if (id === credentialId("unbound")) return null;
      return { userId: id === credentialId("other") ? peer : user, canWrite: id !== credentialId("reader") };
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "bark-tracking-http-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const logs: string[] = [];
  const create = (walletTracking: WalletTrackingOptions | undefined, notifications?: NotificationOptions) => createServer({
    store, now: () => now, keys, logger: { log(...args) { logs.push(JSON.stringify(args)); } },
    ...(walletTracking === undefined ? {} : { walletTracking }),
    ...(notifications === undefined ? {} : { notifications }),
  });
  return { backend, options, create, logs };
}

function assertError(reply: Reply<unknown>, status: number, code: ApiError["error"]["code"]) {
  assert.equal(reply.status, status);
  assert.equal(reply.headers["cache-control"], "no-store");
  assert.equal(reply.headers["referrer-policy"], "no-referrer");
  assert.equal(reply.headers["WWW-Authenticate"], status === 401 ? "Bearer" : undefined);
  const error = (reply.body as ApiError).error;
  assert.equal(error.code, code);
  assert.equal(error.requestId, reply.headers["x-request-id"]);
  assert.deepEqual(Object.keys(error).sort(), ["code", "message", "requestId"]);
}

function read(server: Server, actor: Actor = "reader", suffix = "") {
  return call<WalletTrackingPage>(server, "GET", base + suffix, actor);
}
function track(server: Server, label: string, key: string, actor: Actor = "writer", publicAddress = address) {
  return call<WalletTrackingRecord>(server, "POST", base + "/track", actor,
    JSON.stringify({ address: publicAddress, label }), { "idempotency-key": [key] });
}
function activity(server: Server, id: string, actor: Actor = "reader", suffix = "") {
  return call<WalletActivityPage>(server, "GET", base + "/" + id + "/activity" + suffix, actor);
}
function remove(server: Server, id: string, actor: Actor = "writer") {
  return call(server, "POST", base + "/" + id + "/delete", actor);
}

function launch(i: number, actorAddress = address): FixtureEvent {
  // Observation preceded the request; historical data is not an alert or an action.
  const signature = "synthetic-http-activity-" + i;
  return {
    synthetic: true, id: signature + ":pumpfun:launch:0", kind: "launch", signature,
    source: "pumpfun", index: 0, slot: i + 10, blockTime: now - 1000 + i,
    observedAt: new Date((now - 1000 + i) * 1000).toISOString(), chain: "solana-localnet",
    commitment: "finalized", projectId: "fixture-project-" + i, mint: "synthetic-mint-" + i, programId: pump.programId,
    payload: { type: "launch", creatorAddress: actorAddress },
  };
}

test("tracking routes require opt-in, read scope and explicit write grant", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  for (const actor of ["trade", "admin", "unbound"] as const) {
    assertError(await read(server, actor), 403, "unauthorized");
  }
  assertError(await call(server, "GET", base), 401, "unauthorized");
  assertError(await call(server, "GET", base, "reader", undefined, {
    authorization: ["Bearer " + credential("reader"), "Bearer " + credential("other")],
  }), 401, "unauthorized");
  assertError(await read(h.create(undefined)), 501, "not_implemented");
  assertError(await read(h.create({ ...h.options, backend: new WalletTrackingStore({ enabled: false }) })), 501, "not_implemented");
  assertError(await read(h.create({ ...h.options, synthetic: false as true })), 501, "not_implemented");
  assertError(await track(server, "Sample", "test-1", "reader"), 403, "unauthorized");
  assertError(await remove(server, "0".repeat(64), "reader"), 403, "unauthorized");
  assert.deepEqual((await read(server)).body, { synthetic: true, items: [] });
});

test("tracking records stay private across users and rotated credentials", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const first = await track(server, "Reader note", "test-1");
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, { synthetic: true, id: first.body.id, address,
    label: "Reader note", visibility: "private", createdAt: now });
  assert.match(first.body.id, /^[0-9a-f]{64}$/);
  assert.equal(first.headers["cache-control"], "no-store");
  assert.equal(first.headers["referrer-policy"], "no-referrer");
  assert.deepEqual((await read(server)).body.items, [first.body]);
  assert.deepEqual((await read(server, "other")).body.items, []);
  assertError(await activity(server, first.body.id, "other"), 404, "not_found");
  assertError(await remove(server, first.body.id, "other"), 404, "not_found");
  const other = await track(server, "Peer note", "test-1", "other");
  assert.equal(other.status, 200);
  assert.notEqual(other.body.id, first.body.id);
  assert.deepEqual((await read(server, "other")).body.items, [other.body]);
  assert.deepEqual((await read(server)).body.items, [first.body]);
  const more = await track(server, "Second", "test-2", "writer", otherAddress);
  assert.equal(more.status, 200);
  const page = await read(server, "reader", "?limit=1");
  assert.ok(page.body.nextCursor);
  const continuation = "?limit=1&cursor=" + encodeURIComponent(page.body.nextCursor);
  const second = await read(server, "writer", continuation);
  assert.equal(second.status, 200);
  assert.equal(second.body.nextCursor, undefined);
  assert.deepEqual(new Set([page.body.items[0]?.id, second.body.items[0]?.id]), new Set([first.body.id, more.body.id]));
  assertError(await read(server, "other", continuation), 400, "invalid_cursor");
  assert.ok(!JSON.stringify(page.body).includes(user));
  assert.ok(!JSON.stringify(page.body).includes(peer));
  for (const sensitive of [address, otherAddress, user, peer, "Reader note", "Peer note", first.body.id, other.body.id])
    assert.ok(!h.logs.join("").includes(sensitive), sensitive);
});

test("tracking retries cannot restore deleted generations or replay private notes", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const first = await track(server, "Old note", "test-first");
  assert.equal(first.status, 200);
  assert.deepEqual((await track(server, "Old note", "test-first")).body, first.body);
  assertError(await track(server, "Different note", "test-first"), 409, "idempotency-conflict");
  const edited = await track(server, "Edited", "test-edit");
  assert.equal(edited.status, 200);
  assert.equal(edited.body.id, first.body.id);
  assert.deepEqual((await track(server, "Old note", "test-first")).body, edited.body);
  assert.deepEqual((await remove(server, first.body.id)).body, { synthetic: true, deleted: true });
  assertError(await track(server, "Old note", "test-first"), 404, "not_found");
  assertError(await track(server, "Edited", "test-edit"), 404, "not_found");
  assertError(await activity(server, first.body.id), 404, "not_found");
  assert.deepEqual((await read(server)).body.items, []);
  const fresh = await track(server, "New note", "test-fresh");
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.body.id, first.body.id);
  assertError(await remove(server, first.body.id), 404, "not_found");
  assertError(await track(server, "Edited", "test-edit"), 404, "not_found");
  assert.deepEqual((await read(server)).body.items, [fresh.body]);
});

test("tracking derives activity from finalized observations and reports gaps", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const tracked = await track(server, "Observed", "test-1");
  const id = tracked.body.id;
  const empty = await activity(server, id);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body, { synthetic: true, items: [], coverage: "unknown", window: null,
    gaps: [], gapsTruncated: false, attributionCoverage: "unknown" });
  const events = [launch(1), launch(4), launch(5, otherAddress), { ...launch(6), commitment: "confirmed" as const }];
  h.backend.refresh(new FixtureReplaySource(events));
  const observed = await activity(server, id, "reader", "?limit=1");
  assert.equal(observed.status, 200);
  assert.equal(observed.body.coverage, "partial");
  assert.equal(observed.body.attributionCoverage, "unknown");
  assert.deepEqual(observed.body.gaps, [{ from: 12, to: 13, status: "unknown" }]);
  assert.equal(observed.body.items.length, 1);
  const item = observed.body.items[0]!;
  assert.equal(item.category, "launch");
  assert.equal(item.address, address);
  assert.equal(item.coverage, "observed");
  assert.equal(item.provenance.commitment, "finalized");
  assert.equal(item.provenance.eventId, events[1]!.id);
  assert.equal(item.provenance.observedAt, events[1]!.observedAt);
  assert.ok(observed.body.nextCursor);
  const suffix = "?limit=1&cursor=" + encodeURIComponent(observed.body.nextCursor);
  const continued = await activity(server, id, "writer", suffix);
  assert.equal(continued.body.items.length, 1);
  assert.equal(continued.body.items[0]?.provenance.eventId, events[0]!.id);
  assert.equal(continued.body.nextCursor, undefined);
  const extra = await track(server, "Another", "test-2", "writer", otherAddress);
  assertError(await activity(server, extra.body.id, "reader", suffix), 400, "invalid_cursor");
  assertError(await read(server, "reader", suffix), 400, "invalid_cursor");
  const peerRecord = await track(server, "Other", "test-1", "other");
  assertError(await activity(server, peerRecord.body.id, "other", suffix), 400, "invalid_cursor");
  await remove(server, id);
  assertError(await activity(server, id, "reader", suffix), 404, "not_found");
});

test("large wallet history pages remain bounded and replay-stable", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const id = (await track(server, "Large fixture", "test-1")).body.id;
  const events = Array.from({ length: 1_001 }, (_, i) => launch(i));
  h.backend.refresh(new FixtureReplaySource(events));
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const result: Reply<WalletActivityPage> = await activity(server, id, "reader",
      "?limit=200" + (cursor === undefined ? "" : "&cursor=" + encodeURIComponent(cursor)));
    assert.equal(result.status, 200);
    assert.ok(result.body.items.length <= 200);
    assert.equal(result.body.attributionCoverage, "unknown");
    for (const item of result.body.items) {
      assert.ok(!seen.has(item.id));
      seen.add(item.id);
    }
    cursor = result.body.nextCursor;
    // Replayed snapshots do not change page positions or duplicate rows.
    h.backend.refresh(new FixtureReplaySource(events));
  } while (cursor !== undefined);
  assert.equal(seen.size, events.length);
});

test("tracking validates transport shape and avoids reflecting diagnostics", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  for (const suffix of ["?userId=other", "?limit=0", "?limit=201", "?limit=01", "?limit=1&limit=2", "?limit=%E0%A4"])
    assertError(await read(server, "reader", suffix), 400, "bad_request");
  for (const suffix of ["?cursor=one&cursor=two", "?cursor=not-a-cursor"])
    assertError(await read(server, "reader", suffix), 400, "invalid_cursor");
  assertError(await call(server, "GET", base, "reader", "{}"), 400, "bad_request");
  assertError(await call(server, "GET", base, "reader", undefined, { "idempotency-key": ["test"] }), 400, "bad_request");
  for (const body of [
    { address, label: "Example", userId: peer },
    { address, label: "Example", visibility: "public" },
    { address, label: "Example", owner: user },
    { address: "invalid", label: "Example" },
    { address: "0".repeat(32), label: "Example" },
    { address: "1".repeat(31), label: "Example" },
    { address, label: "" },
    { address, label: "x".repeat(1024) },
  ]) {
    assertError(await call(server, "POST", base + "/track", "writer", JSON.stringify(body),
      { "idempotency-key": ["test-shape"] }), 400, "bad_request");
  }
  assertError(await call(server, "POST", base + "/track", "writer", JSON.stringify({ address, label: "Example", seedPhrase: "synthetic-field" }),
    { "idempotency-key": ["test-secrets"] }), 400, "secret-fields-forbidden");
  for (const headers of [{}, { "idempotency-key": ["one", "two"] }, { "idempotency-key": ["one,two"] }])
    assertError(await call(server, "POST", base + "/track", "writer", JSON.stringify({ address, label: "Example" }),
      headers as Record<string, string[]>), 400, "bad_request");
  assertError(await activity(server, address), 400, "bad_request");
  assertError(await activity(server, "%E0%A4"), 400, "bad_request");
  assertError(await call(server, "POST", base + "/" + "0".repeat(64) + "/delete", "writer", "{}"), 400, "bad_request");
  assertError(await call(server, "POST", base + "/" + "0".repeat(64) + "/delete", "writer", undefined,
    { "idempotency-key": ["test"] }), 400, "bad_request");
  assert.deepEqual((await read(server)).body.items, []);
  assert.ok(!h.logs.join("").includes("synthetic-field"));
  assert.ok(!h.logs.join("").includes(address));
});

test("tracking rechecks the host grant after reading body", async t => {
  const h = setup(t);
  for (const current of [null, { userId: peer, canWrite: true }, { userId: user, canWrite: false }]) {
    let calls = 0;
    const server = h.create({ ...h.options, bind: () => calls++ === 0 ? { userId: user, canWrite: true } : current });
    assertError(await track(server, "Example", "test-1"), 403, "unauthorized");
    assert.equal(calls, 2);
  }
  const rejected = await read(h.create({ ...h.options, bind() { throw new Error("synthetic policy detail"); } }));
  assertError(rejected, 500, "internal");
  assert.ok(!JSON.stringify(rejected.body).includes("synthetic policy detail"));
  assert.ok(!h.logs.join("").includes("synthetic policy detail"));
  assert.deepEqual((await read(h.create(h.options))).body.items, []);
});

test("tracking deletion revokes inbox and ACK access on replay", async t => {
  const h = setup(t);
  const tracked = h.backend.add(user, { address, label: "Private tag" }, now - 10, "test-add")!;
  h.backend.refresh(new FixtureReplaySource([launch(995)]));
  const item = h.backend.activity(user, tracked.id)!.items[0]!;
  const notification = walletActivityNotificationEvent(h.backend, user, tracked.id, item.id)!;
  assert.ok(notification);
  const notifications = new NotificationEngine({ synthetic: true, retentionSeconds: 100,
    dedupeWindowSeconds: 0, maxEntries: 100 }, walletActivityNotificationAccess(h.backend));
  notifications.setPreference(user, { category: "wallet-activity", channel: "in-app", enabled: true });
  notifications.ingest(notification, now);
  const server = h.create(h.options, { synthetic: true, backend: notifications, bind: h.options.bind });
  const inbox = () => call<NotificationInboxPage>(server, "GET", "/notifications/inbox", "reader");
  const first = await inbox();
  assert.equal(first.status, 200);
  assert.equal(first.body.items.length, 1);
  const notice = first.body.items[0]!;
  assert.deepEqual(notice, { synthetic: true, id: notice.id, category: "wallet-activity",
    title: "Wallet activity", body: "Wallet activity observed.", href: base, createdAt: now, acknowledgedAt: null, read: "unknown" });
  const ack = "/notifications/inbox/" + notice.id + "/ack";
  assert.equal((await remove(server, tracked.id)).status, 200);
  assert.deepEqual((await inbox()).body.items, []);
  assert.equal((await call(server, "POST", ack, "writer")).status, 404);
  notifications.ingest(notification, now);
  assert.deepEqual((await inbox()).body.items, []);
  assertError(await track(server, "Private tag", "test-add"), 404, "not_found");
  assert.equal((await track(server, "Fresh tag", "test-fresh")).status, 200);
  notifications.ingest(notification, now);
  assert.deepEqual((await inbox()).body.items, []);
  assert.equal((await call(server, "POST", ack, "writer")).status, 404);
});

// TODO(frontier: F14): Q05/Q14 approved real-data address tracking, privacy and retention.
test.todo("approved real-data tracking scope and retention");

test("portfolio routes refuse an unconfigured indicative read model", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const id = (await track(server, "Portfolio fixture", "portfolio-test-add")).body.id;
  for (const suffix of ["/portfolio", "/portfolio/history"]) {
    const path = base + "/" + id + suffix;
    assertError(await call(server, "GET", path), 401, "unauthorized");
    assertError(await call(server, "GET", path, "admin"), 403, "unauthorized");
    assertError(await call(server, "GET", path, "unbound"), 403, "unauthorized");
    assertError(await call(server, "GET", path, "reader"), 501, "not_implemented");
  }
});

test("private portfolio and history are indicative, scoped and generation-bound", async t => {
  const h = setup(t);
  const portfolio = new PortfolioStore({ tracking: h.backend, quoteMint: otherAddress, quoteDecimals: 9, staleSeconds: 60 });
  const record = h.backend.add(user, { address, label: "Indicative fixture" }, now - 100, "portfolio-add")!;
  const mint = address;
  const unknownMint = "1".repeat(31) + "4";
  const common = { synthetic: true as const, chain: "solana-localnet" as const, source: "synthetic-portfolio" };
  portfolio.observeBalance({ ...common, address, mint, decimals: 6, amountBaseUnits: 9007199254740993123n, observedAt: now - 30 });
  portfolio.observeBalance({ ...common, address, mint: unknownMint, decimals: "unknown", amountBaseUnits: 7n, observedAt: now - 30 });
  portfolio.observePrice({ ...common, mint, decimals: 6, quoteMint: otherAddress, quoteDecimals: 9,
    observedAt: now - 20, numerator: 1_000_000n, denominator: 1n, candleClosed: true });
  portfolio.recordClose(user, record.id, { ...common, mint, quoteMint: otherAddress, quoteDecimals: 9, closedAt: now - 20 });
  const server = h.create({ ...h.options, portfolio });
  const path = base + "/" + record.id + "/portfolio";
  const snapshot = await call<PortfolioSnapshot>(server, "GET", path, "reader");
  assert.equal(snapshot.status, 200);
  assert.equal(snapshot.headers["cache-control"], "no-store");
  assert.equal(snapshot.headers["referrer-policy"], "no-referrer");
  assert.equal(snapshot.body.synthetic, true);
  assert.equal(snapshot.body.indicative, true);
  assert.equal(snapshot.body.coverage, "partial");
  assert.equal(snapshot.body.totalValueBaseUnits, "9007199254740993123");
  assert.equal(snapshot.body.excludedCount, 1);
  const known = snapshot.body.holdings.find(holding => holding.mint === mint)!;
  const unknown = snapshot.body.holdings.find(holding => holding.mint === unknownMint)!;
  assert.equal(known.amountBaseUnits, "9007199254740993123");
  assert.equal(known.valueBaseUnits, known.amountBaseUnits);
  assert.equal(known.indicative, true);
  assert.equal(unknown.price, "unknown");
  assert.equal(unknown.valueBaseUnits, "unknown");
  const history = await call<PortfolioHistory>(server, "GET", path + "/history", "reader");
  assert.equal(history.status, 200);
  assert.deepEqual(history.body, { synthetic: true, indicative: true,
    items: [portfolio.history(user, record.id)![0]] });
  assert.equal(history.body.items[0]!.asOf, now - 20);

  for (const suffix of ["", "/history"]) {
    const endpoint = path + suffix;
    assertError(await call(server, "GET", endpoint, "other"), 404, "not_found");
    assertError(await call(server, "GET", endpoint, "admin"), 403, "unauthorized");
    assertError(await call(server, "GET", endpoint, "reader", "{}"), 400, "bad_request");
    for (const query of ["?userId=other", "?limit=1", "?cursor=anything"])
      assertError(await call(server, "GET", endpoint + query, "reader"), 400, "bad_request");
    assertError(await call(server, "GET", endpoint, "reader", undefined, { "idempotency-key": ["synthetic-retry"] }), 400, "bad_request");
    const wrongStore = new PortfolioStore({ tracking: new WalletTrackingStore({ enabled: true }),
      quoteMint: otherAddress, quoteDecimals: 9, staleSeconds: 60 });
    assertError(await call(h.create({ ...h.options, portfolio: wrongStore }), "GET", endpoint, "reader"), 501, "not_implemented");
  }

  assert.equal((await remove(server, record.id)).status, 200);
  assertError(await call(server, "GET", path, "reader"), 404, "not_found");
  assertError(await call(server, "GET", path + "/history", "reader"), 404, "not_found");
  const readded = await track(server, "Replacement fixture", "portfolio-readd");
  assert.equal(readded.status, 200);
  assert.notEqual(readded.body.id, record.id);
  const replacementHistory = await call<PortfolioHistory>(server, "GET", base + "/" + readded.body.id + "/portfolio/history", "reader");
  assert.deepEqual(replacementHistory.body, { synthetic: true, indicative: true, items: [] });
  for (const sensitive of [user, address, record.id, "9007199254740993123"]) assert.ok(!h.logs.join("").includes(sensitive));
});

test("portfolio reads remain denied under explicit non-test profiles", async t => {
  const h = setup(t);
  const portfolio = new PortfolioStore({ tracking: h.backend, quoteMint: otherAddress, quoteDecimals: 9, staleSeconds: 60 });
  const record = h.backend.add(user, { address, label: "Policy fixture" }, now - 100, "portfolio-policy-add")!;
  const server = h.create({ ...h.options, portfolio });
  const path = base + "/" + record.id + "/portfolio";
  const previous = process.env.BARK_FRONTIER_PROFILE;
  try {
    for (const profile of ["demo", "devnet", "localnet", "production", "unrecognized"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      for (const suffix of ["", "/history"])
        assertError(await call(server, "GET", path + suffix, "reader"), 501, "compliance-pending");
    }
  } finally {
    if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = previous;
  }
  assert.equal((await call(server, "GET", path, "reader")).status, 200);
});
