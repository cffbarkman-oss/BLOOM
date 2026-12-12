import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { after, before, test, type TestContext } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { FileEventStore, runOnce } from "@bark/runner";
import type { EventEnvelope } from "@bark/stream";
import { issueKey, KeyStore } from "@bark/auth";
import { createServer } from "../src/server.js";
import { createMetrics } from "../src/metrics.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const UNREGISTERED = "So11111111111111111111111111111111111111112";
let server: Server;
let base = "";
// a trade-scoped key and a read-only one, issued once for the suite
const tradeKey = issueKey({ scopes: ["read", "trade"], label: "suite", now: 1 });
const readKey = issueKey({ scopes: ["read"], label: "suite-read", now: 1 });
const adminKey = issueKey({ scopes: ["admin"], label: "suite-admin", now: 1 });
const otherAdminKey = issueKey({ scopes: ["admin"], label: "suite-admin-other", now: 1 });
const records: Array<{ route: string; status: number }> = [];

function withMetricsEnabled<T>(create: () => T): T {
  const prior = process.env.BARK_METRICS_ENABLED;
  process.env.BARK_METRICS_ENABLED = "1";
  try { return create(); }
  finally {
    if (prior === undefined) delete process.env.BARK_METRICS_ENABLED;
    else process.env.BARK_METRICS_ENABLED = prior;
  }
}

before(async () => {
  const store = new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-server-")), "events.jsonl"));
  const transactions = [1, 2, 3, 4].map((n) => ({
    signature: "sig-" + n,
    slot: 100 + n,
    blockTime: 1_700_000_000 + n * 30,
    transaction: { message: { accountKeys: ["A", "B"] } },
    meta: { err: null },
  }));
  runOnce(store, transactions, "pumpfun", () => [
    { mint: MINT, price: 1.5, baseSize: 10n, quoteSize: 15n, quoteMint: UNREGISTERED },
  ]);

  const keys = new KeyStore([tradeKey.record, readKey.record, adminKey.record, otherAdminKey.record]);
  const pages = new Map([
    [
      MINT,
      {
        identity: { mint: MINT, symbol: "BONK", name: "Bonk", decimals: 5 },
        cost: { platformFeeBps: 95, priorityLamports: 1_000n, rentLamports: 2_000n, totalLamports: 3_000n },
        concentration: { holders: 1, top10Bps: 0, hhi: 0 },
        flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 },
        launch: { targetLamports: 85_000_000_000n, raisedLamports: 1n, reservedReleasedBps: 0 },
        authenticity: { verified: false, warnings: [] },
      },
    ],
  ]);
  server = withMetricsEnabled(() => createServer({
    store,
    pages,
    keys,
    now: () => 1_700_000_000,
    sink: (record) => records.push({ route: record.route, status: record.status }),
  }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  base = "http://127.0.0.1:" + address.port;
});

after(() => {
  server.close();
});

/** Exercise the read HTTP handler without a listening socket, at an explicit clock time. */
function rateLimitFixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-rate-limit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let at = 1_000;
  const own = withMetricsEnabled(() => createServer({
    store: new FileEventStore(join(dir, "events.jsonl")),
    keys: new KeyStore([readKey.record, tradeKey.record, adminKey.record, otherAdminKey.record]),
    now: () => at,
  }));
  return {
    setTime: (time: number) => { at = time; },
    get(path: string, authorization?: string) {
      let status = 0;
      let headers: Record<string, string> = {};
      const res = Object.assign(new EventEmitter(), {
        writeHead(code: number, values: Record<string, string>) {
          status = code;
          headers = values;
        },
        end() {
          res.emit("finish");
          res.emit("close");
        },
      });
      own.emit("request", { method: "GET", url: path, headers: { authorization } }, res);
      return {
        status,
        limit: headers["RateLimit-Limit"],
        remaining: headers["RateLimit-Remaining"],
        reset: headers["RateLimit-Reset"],
      };
    },
  };
}

test("public route budgets follow the route table and reset independently", (t) => {
  const fixture = rateLimitFixture(t);
  assert.deepEqual(fixture.get("/health"), { status: 200, limit: "600", remaining: "599", reset: "1060" });
  fixture.setTime(1_001);
  assert.deepEqual(fixture.get("/trades"), { status: 200, limit: "120", remaining: "119", reset: "1061" });
  assert.deepEqual(fixture.get("/tokens/search"), { status: 200, limit: "60", remaining: "59", reset: "1061" });
  fixture.setTime(1_060);
  assert.deepEqual(fixture.get("/health"), { status: 200, limit: "600", remaining: "599", reset: "1120" });
  assert.deepEqual(fixture.get("/trades"), { status: 200, limit: "120", remaining: "118", reset: "1061" });
  fixture.setTime(1_061);
  assert.deepEqual(fixture.get("/trades"), { status: 200, limit: "120", remaining: "119", reset: "1121" });
});

test("public route templates share a budget across parameter values", (t) => {
  const fixture = rateLimitFixture(t);
  assert.deepEqual(fixture.get("/tokens/example-a/candles"), { status: 200, limit: "120", remaining: "119", reset: "1060" });
  assert.deepEqual(fixture.get("/tokens/example-b/candles"), { status: 200, limit: "120", remaining: "118", reset: "1060" });
});

test("authenticated budgets belong to a verified caller and route, not anonymous requests", (t) => {
  const fixture = rateLimitFixture(t);
  const admin = "Bearer " + adminKey.key;
  const other = "Bearer " + otherAdminKey.key;
  const reader = "Bearer " + readKey.key;
  assert.deepEqual(fixture.get("/metrics"), { status: 401, limit: "60", remaining: "59", reset: "1060" });
  assert.deepEqual(fixture.get("/health"), { status: 200, limit: "600", remaining: "599", reset: "1060" });
  assert.deepEqual(fixture.get("/metrics", admin), { status: 200, limit: "60", remaining: "59", reset: "1060" });
  assert.deepEqual(fixture.get("/metrics", other), { status: 200, limit: "60", remaining: "59", reset: "1060" });
  assert.deepEqual(fixture.get("/orders/example", reader), { status: 501, limit: "120", remaining: "119", reset: "1060" });
  assert.deepEqual(fixture.get("/metrics", admin), { status: 200, limit: "60", remaining: "58", reset: "1060" });
  fixture.setTime(1_060);
  assert.deepEqual(fixture.get("/metrics", admin), { status: 200, limit: "60", remaining: "59", reset: "1120" });
  // CLAUDE-server-api-007: an anonymous flood larger than the process-wide ceiling is refused by
  // its own route bucket and spends neither that ceiling nor the verified callers' share.
  let refused = 0;
  for (let i = 0; i < 6_100; i++) {
    const flood = fixture.get("/health");
    if (flood.status === 429) {
      refused++;
      assert.equal(flood.limit, "600");
    }
  }
  assert.equal(refused, 6_100 - 600);
  assert.deepEqual(fixture.get("/metrics", admin), { status: 200, limit: "60", remaining: "58", reset: "1120" });
  assert.deepEqual(fixture.get("/trades"), { status: 200, limit: "120", remaining: "119", reset: "1120" });
});

test("launchpad and market responses follow the same route quota and clock contract", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-rate-limit-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let at = 1_000;
  const own = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
    now: () => at,
  });
  // Synthetic HTTP objects, no listening socket or provider calls.
  const get = (path: string) => new Promise((resolve) => {
    let status = 0;
    let headers: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      writeHead(code: number, values: Record<string, string>) {
        status = code;
        headers = values;
      },
      end() {
        res.emit("finish");
        res.emit("close");
        resolve({ status, limit: headers["RateLimit-Limit"], remaining: headers["RateLimit-Remaining"],
          reset: headers["RateLimit-Reset"] });
      },
    });
    const req = Object.assign(Readable.from([]), { method: "GET", url: path, headers: {} });
    own.emit("request", req, res);
  });
  assert.deepEqual(await get("/health"), { status: 200, limit: "600", remaining: "599", reset: "1060" });
  at = 1_001;
  assert.deepEqual(await get("/launchpad/discovery"), { status: 401, limit: "60", remaining: "59", reset: "1061" });
  at = 1_002;
  assert.deepEqual(await get("/market/discovery"), { status: 501, limit: "60", remaining: "59", reset: "1062" });
  at = 1_061;
  assert.deepEqual(await get("/launchpad/discovery"), { status: 401, limit: "60", remaining: "59", reset: "1121" });
  assert.deepEqual(await get("/market/discovery"), { status: 501, limit: "60", remaining: "58", reset: "1062" });
  at = 1_062;
  assert.deepEqual(await get("/market/discovery"), { status: 501, limit: "60", remaining: "59", reset: "1122" });
});

test("health reports the store size", async () => {
  const response = await fetch(base + "/health");
  assert.equal(response.status, 200);
  const body = (await response.json()) as { status: string; events: number };
  assert.equal(body.status, "ok");
  assert.equal(body.events, 4);
  assert.ok(response.headers.get("ratelimit-limit"));
});

test("health says null when this server does not fill the store", async () => {
  const response = await fetch(base + "/health");
  const body = (await response.json()) as { indexer: unknown };
  assert.equal(body.indexer, null, "no indexer here is not the same as a healthy one");
});

test("health reports degraded and a lag when the indexer is failing", async () => {
  const stub = {
    status: () => ({
      running: true,
      runs: 3,
      failures: 2,
      consecutiveFailures: 2,
      lastRunAt: 1_700_000_000_000,
      // last success was five seconds before the server's clock
      lastSuccessAt: 1_700_000_000_000 - 5_000,
      nextDelayMs: 4_000,
      lastError: "provider down",
      lastBatch: { seen: 12, indexed: 11, failed: 1, unclassified: 1, unclassifiedReasons: { "no-program-data": 1 }, deduped: 0, stored: 11, duplicates: 0, unverifiedMint: 9, versions: { "0": 10, "1": 2 } },
    }),
  };
  const own = createServer({
    store: new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-health-")), "e.jsonl")),
    indexer: stub,
    now: () => 1_700_000_000,
  });
  await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
  const address = own.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  try {
    const response = await fetch("http://127.0.0.1:" + address.port + "/health");
    const body = (await response.json()) as {
      status: string;
      indexer: {
        consecutiveFailures: number;
        lagSeconds: number;
        lastError: string;
        lastBatch: { unverifiedMint: number; versions: Record<string, number> } | null;
      };
    };
    assert.equal(body.status, "degraded");
    assert.equal(body.indexer.consecutiveFailures, 2);
    assert.equal(body.indexer.lagSeconds, 5);
    assert.equal(body.indexer.lastError, "internal", "health exposes a stable failure code, not diagnostics");
    assert.equal(body.indexer.lastBatch?.unverifiedMint, 9);
    assert.deepEqual(body.indexer.lastBatch?.versions, { "0": 10, "1": 2 });
  } finally {
    own.close();
  }
});

test("trades paginate with a cursor", async () => {
  const first = await fetch(base + "/trades?limit=2");
  const page = (await first.json()) as { items: Array<{ id: string }>; nextCursor?: string };
  assert.equal(page.items.length, 2);
  assert.ok(page.nextCursor);

  const second = await fetch(base + "/trades?limit=2&cursor=" + encodeURIComponent(page.nextCursor!));
  const next = (await second.json()) as { items: Array<{ id: string }>; nextCursor?: string };
  assert.equal(next.items.length, 2);
  assert.equal(next.nextCursor, undefined);
  assert.notEqual(next.items[0]?.id, page.items[0]?.id);
});

test("candles come from stored trades", async () => {
  const response = await fetch(base + "/tokens/" + MINT + "/candles?interval=1m");
  const body = (await response.json()) as { candles: Array<{ trades: number }> };
  assert.equal(response.status, 200);
  assert.ok(body.candles.length >= 1);
});

async function assertUnsupportedIntervals(route: string) {
  for (const mint of [MINT, UNREGISTERED]) {
    for (const interval of ["7m", "", "toString"]) {
      const response = await fetch(base + "/tokens/" + mint + "/" + route + "?interval=" + interval);
      assert.equal(response.status, 400, `invalid interval: ${JSON.stringify(interval)}`);
      const body = (await response.json()) as { error: { code: string; message: string } };
      assert.equal(body.error.code, "bad_request");
      assert.match(body.error.message, /1m, 5m, 15m, 1h, 4h, 1d/);
    }
  }
}

test("candles rejects unsupported intervals even without trades", async () => {
  await assertUnsupportedIntervals("candles");
});

test("chart.svg rejects unsupported intervals even without trades", async () => {
  await assertUnsupportedIntervals("chart.svg");
});

test("trade history uses transaction position within a slot", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-server-order-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.jsonl"));
  const event = (signature: string, transactionIndex: number, index: number, price: number) => ({
    id: signature + ":" + index,
    kind: "trade" as const,
    source: "pumpfun" as const,
    slot: 100,
    transactionIndex,
    index,
    signature,
    blockTime: 1_700_000_000,
    mint: MINT,
    payload: { price, baseSize: 10n, quoteSize: 10n },
  });
  store.append([event("a-later", 10, 0, 3), event("a-later", 10, 1, 4)]);
  store.append([event("z-earlier", 3, 0, 1), event("z-earlier", 3, 1, 2)]);
  const own = createServer({ store });
  await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
  const address = own.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  try {
    const root = "http://127.0.0.1:" + address.port;
    const response = await fetch(root + "/trades");
    assert.equal(response.status, 200);
    const history = (await response.json()) as { items: Array<{ id: string }> };
    assert.deepEqual(history.items.map((event) => event.id), [
      "a-later:pumpfun:trade:1", "a-later:pumpfun:trade:0", "z-earlier:pumpfun:trade:1", "z-earlier:pumpfun:trade:0",
    ]);
  } finally {
    own.close();
  }
});

test("a configured label store is served and the missing entry disappears", async () => {
  const { FileLabelStore } = await import("@bark/labels");
  const wallet = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
  const labelStore = new FileLabelStore(join(mkdtempSync(join(tmpdir(), "bark-labels-srv-")), "labels.jsonl"));
  labelStore.add([
    {
      address: wallet,
      label: "creator of DezXAZ",
      kind: "creator",
      source: "launch-index",
      confidence: 1,
      observedAt: 1_700_000_000,
      evidence: "mint:" + MINT,
    },
  ]);

  const own = createServer({
    store: new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-labels-store-")), "e.jsonl")),
    keys: new KeyStore([readKey.record]),
    labels: labelStore,
    now: () => 1_700_000_100,
  });
  await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
  const address = own.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  try {
    const response = await fetch("http://127.0.0.1:" + address.port + "/wallets/" + wallet, {
      headers: { authorization: "Bearer " + readKey.key },
    });
    const body = (await response.json()) as {
      labels: { best: { label: string; evidence: string } | null; stale: boolean } | null;
      missing: string[];
    };
    assert.ok(body.labels !== null, "a store means labels are served");
    assert.equal(body.labels!.best?.label, "creator of DezXAZ");
    assert.equal(body.labels!.best?.evidence, "mint:" + MINT);
    assert.equal(body.missing.some((entry) => entry.startsWith("labels")), false);
    assert.ok(body.missing.some((entry) => entry.startsWith("unrealised")));
  } finally {
    own.close();
  }
});

test("the order route says whether a store exists, then whether the order does", async (t) => {
  const auth = { authorization: "Bearer " + readKey.key };

  // this server has no order store, and says so instead of answering 404
  const missingStore = await fetch(base + "/orders/r-1", { headers: auth });
  assert.equal(missingStore.status, 501);
  const reason = (await missingStore.json()) as { error: { message: string } };
  assert.match(reason.error.message, /no order store is configured/);

  const { FileOrderStore } = await import("@bark/execution");
  const orderFile = join(mkdtempSync(join(tmpdir(), "bark-order-store-")), "orders.json");
  const store = new FileOrderStore(orderFile);
  store.save({
    requestId: "r-1",
    principal: readKey.record.id,
    state: "quoted",
    signature: null,
    slot: null,
    error: null,
    lastValidBlockHeight: 900719925474099n,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    history: [{ state: "quoted", at: 1_700_000_000_000 }],
  });

  // Two valid keys with the read scope: the orders below belong to readKey, and tradeKey is the other key.
  const serve = async (orders: InstanceType<typeof FileOrderStore>) => {
    const listening = createServer({ store: new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-orders-")), "e.jsonl")),
      keys: new KeyStore([readKey.record, tradeKey.record]), orders });
    await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", resolve));
    const bound = listening.address();
    if (bound === null || typeof bound === "string") throw new Error("no port");
    return { listening, origin: "http://127.0.0.1:" + bound.port };
  };
  const { listening: own, origin } = await serve(store);
  try {
    const found = await fetch(origin + "/orders/r-1", { headers: auth });
    assert.equal(found.status, 200);
    const record = (await found.json()) as { requestId: string; state: string; lastValidBlockHeight: string };
    assert.equal(record.state, "quoted");
    assert.equal(record.lastValidBlockHeight, "900719925474099", "bigints survive as exact strings");

    // CLAUDE-server-api-008 (no-store part): an order record changes as the order progresses.
    assert.equal(found.headers.get("cache-control"), "no-store");

    const unknown = await fetch(origin + "/orders/nope", { headers: auth });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.headers.get("cache-control"), "no-store");

    // CLAUDE-server-api-008 (closed DTO part): before, the stored record went out as is, with the
    // upstream error object, the sender's reason text in the history and any stored extra field.
    assert.deepEqual(Object.keys(record).sort(), ["createdAt", "error", "history", "lastValidBlockHeight",
      "requestId", "signature", "slot", "state", "updatedAt"]);
    const { OrderReconciler } = await import("@bark/execution");
    const reconciler = new OrderReconciler({ persister: store });
    const principal = readKey.record.id;
    reconciler.register({ requestId: "r-rejected", principal, lastValidBlockHeight: 20n, now: 1_700_000_000_000 });
    reconciler.markRejected("r-rejected", { upstream: "synthetic-secret-detail" }, 1_700_000_000_001);
    reconciler.register({ requestId: "r-failed", principal, lastValidBlockHeight: 20n, now: 1_700_000_000_000 });
    reconciler.markSigned("r-failed", "synthetic-signature", 1_700_000_000_001);
    reconciler.markSubmitted("r-failed", 1_700_000_000_002);
    reconciler.applyChainStatus("r-failed", { slot: 7, err: { InstructionError: [0, "synthetic"] }, confirmationStatus: "finalized" }, 21n, 1_700_000_000_003);
    reconciler.register({ requestId: "r-unknown", principal, lastValidBlockHeight: 20n, now: 1_700_000_000_000 });
    reconciler.markSigned("r-unknown", "synthetic-signature-2", 1_700_000_000_001);
    reconciler.expireStale(21n, 1_700_000_000_002);
    // rev-fable-pm-52 L1: the two remaining error codes. A processed status with an error is
    // provisional; the same stored error on an order that is then held has no state of its own.
    const provisional = { slot: 7, err: { InstructionError: [0, "synthetic-provisional-detail"] }, confirmationStatus: "processed" as const };
    for (const id of ["r-pending", "r-held"]) {
      reconciler.register({ requestId: id, principal, lastValidBlockHeight: 20n, now: 1_700_000_000_000 });
      reconciler.markSigned(id, "synthetic-signature-" + id, 1_700_000_000_001);
      reconciler.markSubmitted(id, 1_700_000_000_002);
      reconciler.applyChainStatus(id, provisional, 19n, 1_700_000_000_003);
    }
    reconciler.applyChainStatus("r-held", null, 21n, 1_700_000_000_004);
    const view = async (id: string) => {
      const response = await fetch(origin + "/orders/" + id, { headers: auth });
      assert.equal(response.status, 200);
      return (await response.json()) as { error: unknown; state: string; signature: string | null; replaceable?: unknown;
        history: Array<{ state: string; at: number; note?: string }> };
    };
    const rejected = await view("r-rejected");
    assert.equal(rejected.error, "sender-rejected");
    assert.deepEqual(rejected.history, [{ state: "quoted", at: 1_700_000_000_000 }, { state: "rejected", at: 1_700_000_000_001 }]);
    assert.equal(JSON.stringify(rejected).includes("synthetic-secret-detail"), false);
    const failed = await view("r-failed");
    assert.equal(failed.state, "failed");
    assert.equal(failed.error, "transaction-reverted");
    assert.equal(failed.signature, "synthetic-signature");
    assert.equal(failed.history.at(-1)?.note, "landed and reverted");
    const parked = await view("r-unknown");
    assert.equal(parked.state, "unknown-pending-reconciliation");
    assert.equal(parked.error, null);
    assert.equal(Object.hasOwn(parked, "replaceable"), false);

    // rev-fable-pm-52 L1: every body is the nine documented fields, with one of the four codes or null
    // for the error. The stored record has more (principal, replaceable) and none of it goes out.
    const documented = ["createdAt", "error", "history", "lastValidBlockHeight", "requestId", "signature", "slot", "state", "updatedAt"];
    const pending = await view("r-pending");
    assert.equal(pending.state, "pending");
    assert.equal(pending.error, "provisional-error");
    const held = await view("r-held");
    assert.equal(held.state, "unknown-pending-reconciliation");
    assert.equal(held.error, "upstream-error");
    assert.notEqual(store.get("r-held")?.error, null);
    assert.equal(store.get("r-held")?.replaceable, false);
    for (const body of [record, rejected, failed, parked, pending, held]) {
      assert.deepEqual(Object.keys(body).sort(), documented);
      const text = JSON.stringify(body);
      for (const kept of ["synthetic-provisional-detail", "InstructionError", "synthetic-secret-detail", principal, "principal"]) {
        assert.equal(text.includes(kept), false, kept);
      }
    }

    await t.test("CLAUDE-server-api-008: only the key that created an order can read it; every other answer is the unknown-id 404", async () => {
      const other = { authorization: "Bearer " + tradeKey.key };
      const ids = ["r-1", "r-rejected", "r-failed", "r-unknown", "r-pending", "r-held"];
      // What a caller can compare: the status, every header that is not per-request, and the body
      // without its request id.
      // The request id, the date and the caller's own rate-limit budget differ on every request,
      // whatever was asked for; their presence is compared, their values are not.
      const perRequest = ["x-request-id", "date", "ratelimit-limit", "ratelimit-remaining", "ratelimit-reset"];
      const answer = async (at: string, id: string, headers: Record<string, string>) => {
        const response = await fetch(at + "/orders/" + id, { headers });
        const body = (await response.json()) as { error?: { requestId?: string } | string | null };
        // An order has an error field of its own (a code or null); only a refusal carries the envelope.
        if (response.status !== 200 && typeof body.error === "object" && body.error !== null) {
          assert.equal(body.error.requestId, response.headers.get("x-request-id"));
          delete body.error.requestId;
        }
        const sent: Array<[string, string]> = [];
        response.headers.forEach((value, name) => sent.push([name, value]));
        sent.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
        return { status: response.status, names: sent.map(([name]) => name),
          headers: sent.filter(([name]) => !perRequest.includes(name)), body };
      };
      const unknownId = await answer(origin, "nope", other);
      assert.equal(unknownId.status, 404);
      assert.deepEqual(Object.keys(unknownId.body), ["error"]);
      assert.deepEqual(Object.keys(unknownId.body.error ?? {}).sort(), ["code", "message"]);
      assert.equal((unknownId.body.error as { code?: string }).code, "not_found");
      assert.deepEqual(unknownId.headers.find(([name]) => name === "cache-control"), ["cache-control", "no-store"]);
      for (const name of perRequest) assert.ok(unknownId.names.includes(name), name);
      for (const id of ids) {
        // The owner reads its order.
        assert.equal((await answer(origin, id, auth)).status, 200, id);
        // Another valid key with the same scope gets the answer an unknown id gets, and nothing else.
        assert.deepEqual(await answer(origin, id, other), unknownId, id);
      }
      // The owner's own unknown id is the same answer too.
      assert.deepEqual(await answer(origin, "nope", auth), unknownId);

      // An order registered without a key is bound to none: no key reads it.
      reconciler.register({ requestId: "r-nobody", lastValidBlockHeight: 20n, now: 1_700_000_000_000 });
      assert.equal(store.get("r-nobody")?.principal, null);
      for (const headers of [auth, other]) assert.deepEqual(await answer(origin, "r-nobody", headers), unknownId);
      assert.deepEqual(store.unbound(), ["r-nobody"]);

      // A restart keeps the binding: a new store and a new server over the same file.
      const restarted = await serve(new FileOrderStore(orderFile));
      try {
        for (const id of ids) {
          assert.equal((await answer(restarted.origin, id, auth)).status, 200, id);
          assert.deepEqual(await answer(restarted.origin, id, other), unknownId, id);
        }
        for (const headers of [auth, other]) assert.deepEqual(await answer(restarted.origin, "r-nobody", headers), unknownId);
      } finally {
        restarted.listening.close();
      }

      // Rows stored before the binding have no principal field. They load, bound to no key: no key
      // reads them, the store reports them, and an order created beside them is read by its key alone.
      const legacyFile = join(mkdtempSync(join(tmpdir(), "bark-order-store-")), "orders.json");
      writeFileSync(legacyFile, JSON.stringify(["old-1", "old-2"].map((requestId) => ({
        requestId, state: "quoted", signature: null, slot: null, error: null, lastValidBlockHeight: "20",
        createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000, history: [{ state: "quoted", at: 1_700_000_000_000 }],
      }))));
      const legacyStore = new FileOrderStore(legacyFile);
      assert.equal(legacyStore.complete, true);
      new OrderReconciler({ persister: legacyStore }).register({ requestId: "new-1", principal: tradeKey.record.id,
        lastValidBlockHeight: 20n, now: 1_700_000_000_000 });
      const legacy = await serve(legacyStore);
      try {
        for (const id of ["old-1", "old-2"]) {
          for (const headers of [auth, other]) assert.deepEqual(await answer(legacy.origin, id, headers), unknownId, id);
        }
        assert.deepEqual(legacyStore.unbound(), ["old-1", "old-2"]);
        assert.equal((await answer(legacy.origin, "new-1", other)).status, 200);
        assert.deepEqual(await answer(legacy.origin, "new-1", auth), unknownId);
      } finally {
        legacy.listening.close();
      }
    });
  } finally {
    own.close();
  }
});

test("a wallet route reports PnL it can prove and names labels it cannot supply", async () => {
  const wallet = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";

  // the main test store's trades carry no trader, so there is nothing to attribute
  const auth = { authorization: "Bearer " + readKey.key };
  const none = await fetch(base + "/wallets/" + wallet, { headers: auth });
  assert.equal(none.status, 200);
  const empty = (await none.json()) as {
    fills: number;
    unattributedTrades: number;
    positions: unknown[];
    labels: null;
    missing: string[];
  };
  assert.equal(empty.fills, 0);
  assert.equal(empty.unattributedTrades, 4, "the four trades without a trader are counted");
  assert.deepEqual(empty.positions, []);
  assert.equal(empty.labels, null, "no store means null, not an empty label list");
  assert.ok(empty.missing.some((entry) => entry.startsWith("labels")));

  const own = createServer({
    // a gated route on a server with no keys answers "no API keys configured", which is correct
    // and would hide the thing under test
    keys: new KeyStore([readKey.record]),
    store: (() => {
      const s = new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-wallet-")), "e.jsonl"));
      s.append([
        { id: "b", kind: "trade", source: "pumpfun", mint: MINT, slot: 1, index: 0, blockTime: 1_700_000_000,
          payload: { price: 10, baseSize: 100n, quoteSize: 1_000n, trader: wallet, side: "buy" } } as never,
        { id: "s", kind: "trade", source: "pumpfun", mint: MINT, slot: 2, index: 0, blockTime: 1_700_000_060,
          payload: { price: 15, baseSize: 100n, quoteSize: 1_500n, trader: wallet, side: "sell" } } as never,
      ]);
      return s;
    })(),
  });
  await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
  const address = own.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  try {
    const response = await fetch("http://127.0.0.1:" + address.port + "/wallets/" + wallet, { headers: auth });
    const body = (await response.json()) as {
      fills: number;
      realizedPnl: string;
      positions: Array<{ mint: string; baseHeld: string }>;
      missing: string[];
    };
    assert.equal(body.fills, 2);
    assert.equal(body.realizedPnl, "500", "bigints survive as strings");
    assert.equal(body.positions[0]?.mint, MINT);
    assert.equal(body.positions[0]?.baseHeld, "0");
    // One denomination, complete history: none of the denomination or oversell gaps is named.
    assert.deepEqual(body.missing, ["labels (no label store on this server)", "unrealised PnL (no price source)"]);
  } finally {
    own.close();
  }

  // CLAUDE-money-curve-004 / CLAUDE-server-api-006: quote assets are never netted or summed silently.
  const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const SECOND = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
  const THIRD = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
  const serve = async (rows: Array<[mint: string, side: "buy" | "sell", baseSize: bigint, quoteSize: bigint, quoteMint: string, quoteDecimals: number]>) => {
    const filled = new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-wallet-quote-")), "e.jsonl"));
    filled.append(rows.map(([mint, side, baseSize, quoteSize, quoteMint, quoteDecimals], n) => ({
      id: "q" + n, kind: "trade", source: "pumpfun", mint, slot: n + 1, index: 0, blockTime: 1_700_000_000 + n,
      payload: { price: 1, baseSize, quoteSize, quoteMint, quoteDecimals, trader: wallet, side },
    }) as never));
    const quoted = createServer({ keys: new KeyStore([readKey.record]), store: filled });
    await new Promise<void>((resolve) => quoted.listen(0, "127.0.0.1", resolve));
    try {
      const port = quoted.address();
      if (port === null || typeof port === "string") throw new Error("no port");
      const response = await fetch("http://127.0.0.1:" + port.port + "/wallets/" + wallet, { headers: auth });
      assert.equal(response.status, 200);
      return (await response.json()) as {
        fills: number;
        realizedPnl: string;
        positions: Array<{ mint: string; realizedPnl: string; oversold: boolean }>;
        missing: string[];
      };
    } finally {
      quoted.close();
    }
  };
  const gaps = (body: { missing: string[] }) => body.missing.filter((entry) => /PnL \(/.test(entry));
  const mixedMint = "exact PnL (mixed quote denominations)";
  const oversold = "exact PnL (sells exceed recorded buys)";
  const mixedTotal = "total PnL (positions in more than one quote denomination; not in a single unit)";
  const unpriced = "unrealised PnL (no price source)";

  // The review's scenario: 100 base bought for 1 SOL and sold for 150 USDC. Before: 200 with
  // realizedPnl "-850000000" and no entry in `missing`. After: no position, no total, the gap named.
  const solUsdc = await serve([
    [MINT, "buy", 100n, 1_000_000_000n, UNREGISTERED, 9],
    [MINT, "sell", 100n, 150_000_000n, USDC, 6],
  ]);
  assert.equal(solUsdc.fills, 2);
  assert.deepEqual(solUsdc.positions, []);
  assert.equal(solUsdc.realizedPnl, "0");
  assert.deepEqual(gaps(solUsdc), [unpriced, mixedMint]);

  // One mixed mint does not fail the request or hide the others: it is left out of the total, an
  // oversold position is named, and so is a total that spans two quote assets.
  const several = await serve([
    [MINT, "buy", 100n, 1_000_000_000n, UNREGISTERED, 9],
    [MINT, "sell", 100n, 150_000_000n, USDC, 6],
    [SECOND, "buy", 100n, 1_000n, UNREGISTERED, 9],
    [SECOND, "sell", 100n, 1_500n, UNREGISTERED, 9],
    [THIRD, "buy", 10n, 50n, USDC, 6],
    [THIRD, "sell", 20n, 200n, USDC, 6],
  ]);
  assert.equal(several.fills, 6);
  assert.deepEqual(several.positions.map((position) => [position.mint, position.realizedPnl, position.oversold]),
    [[THIRD, "50", true], [SECOND, "500", false]]);
  assert.equal(several.realizedPnl, "550", "the mixed mint adds nothing; the wire contract still carries one total");
  assert.deepEqual(gaps(several), [unpriced, mixedMint, oversold, mixedTotal]);

  // Two mints in one denomination are summed as before, with no denomination entry.
  const single = await serve([
    [MINT, "buy", 100n, 1_000n, USDC, 6],
    [MINT, "sell", 100n, 1_200n, USDC, 6],
    [SECOND, "buy", 100n, 1_000n, USDC, 6],
    [SECOND, "sell", 100n, 1_500n, USDC, 6],
  ]);
  assert.equal(single.realizedPnl, "700");
  assert.deepEqual(gaps(single), [unpriced]);
});

test("wallet PnL uses indexed same-second order and discloses unresolved fill order", async (t) => {
  const wallet = "wallet";
  const dir = mkdtempSync(join(tmpdir(), "bark-wallet-order-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.jsonl"));
  const trade = (signature: string, side: "buy" | "sell", slot: number, transactionIndex?: number): EventEnvelope => ({
    id: signature + ":pumpfun:trade:0", signature, kind: "trade", source: "pumpfun", mint: MINT,
    slot, transactionIndex, index: 0, blockTime: 1_700_000_000,
    payload: { price: side === "buy" ? 10 : 15, baseSize: 100n, quoteSize: side === "buy" ? 1_000n : 1_500n, trader: wallet, side },
  });
  store.append([trade("a", "sell", 1, 10), trade("z", "buy", 1, 2),
    trade("b", "buy", 2), trade("c", "sell", 2)]);
  const own = createServer({ store, keys: new KeyStore([readKey.record]) });
  await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
  try {
    const address = own.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    const response = await fetch("http://127.0.0.1:" + address.port + "/wallets/" + wallet, {
      headers: { authorization: "Bearer " + readKey.key },
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { realizedPnl: string; positions: Array<{ baseHeld: string; orderUnknown: boolean }>; missing: string[] };
    assert.equal(body.realizedPnl, "1000");
    assert.equal(body.positions[0]?.baseHeld, "0");
    assert.equal(body.positions[0]?.orderUnknown, true);
    assert.ok(body.missing.includes("exact PnL (unknown fill order)"));
  } finally {
    own.close();
  }
});

test("wallet PnL skips malformed trade amounts and reports incomplete coverage", async (t) => {
  const wallet = "wallet";
  const dir = mkdtempSync(join(tmpdir(), "bark-wallet-malformed-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.jsonl"));
  const trade = (slot: number, payload: unknown): EventEnvelope => ({
    id: "trade-" + slot + ":pumpfun:trade:0", signature: "trade-" + slot,
    kind: "trade", source: "pumpfun", mint: MINT, slot, index: 0,
    blockTime: 1_700_000_000 + slot, payload,
  });
  store.append([
    trade(1, { trader: wallet, side: "buy", price: 1, quoteSize: 1n }),
    trade(2, { trader: wallet, side: "buy", price: 10, baseSize: 100n, quoteSize: 1_000n }),
    trade(3, { trader: wallet, side: "buy", price: 10, baseSize: 100n }),
    trade(4, { trader: wallet, side: "sell", price: 15, baseSize: 100n, quoteSize: 1_500n }),
  ]);
  const own = createServer({ store, keys: new KeyStore([readKey.record]) });
  await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
  try {
    const address = own.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    const response = await fetch("http://127.0.0.1:" + address.port + "/wallets/" + wallet, {
      headers: { authorization: "Bearer " + readKey.key },
    });
    assert.equal(response.status, 200);
    const body = await response.json() as {
      fills: number;
      malformedTrades: number;
      unknownCostTrades: number;
      unattributedTrades: number;
      realizedPnl: string;
      positions: Array<{ baseHeld: string }>;
      missing: string[];
    };
    assert.equal(body.fills, 2);
    assert.equal(body.malformedTrades, 2);
    assert.equal(body.unknownCostTrades, 2);
    assert.equal(body.unattributedTrades, 0);
    assert.equal(body.realizedPnl, "500");
    assert.equal(body.positions[0]?.baseHeld, "0");
    assert.ok(body.missing.includes("exact PnL (malformed trades)"));
    assert.ok(body.missing.includes("exact PnL (unknown trade costs excluded)"));
    assert.equal(response.headers.get("x-bark-history-stale"), null);
    assert.ok(!body.missing.includes("history (last verified view; freshness unknown)"));
    // CLAUDE-server-api-005: a retained view is marked stale, as on the history routes.
    rmSync(join(dir, "events.jsonl"));
    const stale = await fetch("http://127.0.0.1:" + address.port + "/wallets/" + wallet, {
      headers: { authorization: "Bearer " + readKey.key },
    });
    assert.equal(stale.status, 200);
    assert.equal(stale.headers.get("x-bark-history-stale"), "true");
    assert.equal(stale.headers.get("cache-control"), "no-store");
    const retained = await stale.json() as { fills: number; missing: string[] };
    assert.equal(retained.fills, 2);
    assert.ok(retained.missing.includes("history (last verified view; freshness unknown)"));
  } finally {
    own.close();
  }
});

test("launches are derived from first trades, with a creator only when an event has one", async () => {
  const response = await fetch(base + "/launches");
  assert.equal(response.status, 200);
  const body = (await response.json()) as {
    launches: Array<{ mint: string; trades: number; creator: string | null; sources: string[]; firstTradeAt: number }>;
    total: number;
    missing: string[];
  };
  assert.equal(body.total, 1);
  assert.equal(body.launches[0]?.mint, MINT);
  assert.equal(body.launches[0]?.trades, 4);
  assert.equal(body.launches[0]?.creator, null, "no launch event is indexed, so no creator is invented");
  assert.deepEqual(body.launches[0]?.sources, ["pumpfun"]);
  assert.deepEqual(body.missing, ["creator (no launch event indexed)"]);
});

test("a launch event supplies the creator", async () => {
  const own = createServer({
    store: (() => {
      const s = new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-launches-")), "e.jsonl"));
      s.append([
        {
          id: "l-1",
          kind: "launch",
          source: "pumpfun",
          mint: MINT,
          slot: 1,
          index: 0,
          blockTime: 1_700_000_000,
          payload: { creator: "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK" },
        } as never,
        {
          id: "t-1",
          kind: "trade",
          source: "pumpfun",
          mint: MINT,
          slot: 2,
          index: 0,
          blockTime: 1_700_000_010,
          payload: { price: 1, baseSize: 10n, quoteSize: 10n },
        } as never,
      ]);
      return s;
    })(),
  });
  await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
  const address = own.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  try {
    const response = await fetch("http://127.0.0.1:" + address.port + "/launches");
    const body = (await response.json()) as {
      launches: Array<{ creator: string | null; firstTradeAt: number }>;
      missing: string[];
    };
    assert.equal(body.launches[0]?.creator, "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK");
    assert.deepEqual(body.missing, [], "the creator is known, so nothing is missing");
    assert.equal(body.launches[0]?.firstTradeAt, 1_700_000_010);
  } finally {
    own.close();
  }
});

test("search returns indexed mints by activity, not invented symbols", async () => {
  const all = await fetch(base + "/tokens/search");
  assert.equal(all.status, 200);
  const body = (await all.json()) as { results: Array<{ mint: string; trades: number }>; total: number };
  assert.equal(body.total, 1);
  assert.equal(body.results[0]?.mint, MINT);
  assert.equal(body.results[0]?.trades, 4);

  const miss = await fetch(base + "/tokens/search?q=zzz");
  const empty = (await miss.json()) as { results: unknown[] };
  assert.deepEqual(empty.results, []);

  const hit = await fetch(base + "/tokens/search?q=" + MINT.slice(0, 6));
  const found = (await hit.json()) as { results: unknown[] };
  assert.equal(found.results.length, 1);
});

test("markers come from non-trade events, not from price heuristics", async () => {
  const empty = await fetch(base + "/tokens/" + MINT + "/markers");
  assert.equal(empty.status, 200);
  const none = (await empty.json()) as { markers: unknown[]; events: number };
  assert.deepEqual(none.markers, [], "a store of trades has no markers");
  assert.equal(none.events, 0);

  // a graduation event is what makes a marker exist
  const own = createServer({
    store: (() => {
      const s = new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-markers-")), "e.jsonl"));
      s.append([
        {
          synthetic: true,
          id: "synthetic-graduation:pumpswap:graduation:0",
          signature: "synthetic-graduation",
          kind: "graduation",
          source: "pumpswap",
          mint: MINT,
          slot: 20,
          index: 0,
          blockTime: 1_700_000_060,
          payload: { label: "graduated to PumpSwap", amount: "1000" },
        } as import("@bark/stream").EventEnvelope,
      ]);
      return s;
    })(),
  });
  await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
  const address = own.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  try {
    const response = await fetch("http://127.0.0.1:" + address.port + "/tokens/" + MINT + "/markers");
    const body = (await response.json()) as {
      markers: Array<{ time: number; kind: string; label: string; source: string }>;
    };
    assert.equal(body.markers.length, 1);
    assert.equal(body.markers[0]?.kind, "graduation");
    assert.equal(body.markers[0]?.label, "graduated to PumpSwap");
    assert.equal(body.markers[0]?.source, "pumpswap");
    assert.equal(body.markers[0]?.time, 1_700_000_060);
  } finally {
    own.close();
  }
});

test("metrics are derived from stored events without registration", async () => {
  const response = await fetch(base + "/tokens/" + MINT + "/metrics");
  assert.equal(response.status, 200);
  const body = (await response.json()) as {
    trades: number;
    attributed: number;
    unattributed: number;
    uniqueTraders: number;
    volumeQuote: string;
    price: { open: number; last: number } | null;
    quoteDenomination: { mint: string; decimals: number };
    byQuote: Array<{ volume: { amount: string; mint: string; decimals: number } }>;
  };
  assert.equal(body.trades, 4);
  // the fixture's trades have no trader field, so coverage says so rather than inventing holders
  assert.equal(body.attributed, 0);
  assert.equal(body.unattributed, 4);
  assert.equal(body.uniqueTraders, 0);
  assert.equal(typeof body.volumeQuote, "string", "bigints survive as strings");
  assert.equal(body.price?.open, 1.5);
  assert.deepEqual(body.quoteDenomination, { mint: UNREGISTERED, decimals: 9 });
  assert.deepEqual(body.byQuote[0]?.volume, { amount: "60", mint: UNREGISTERED, decimals: 9 });
});

test("metrics open and last agree with candles for out-of-order trades", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-server-metrics-order-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.jsonl"));
  const event = (signature: string, blockTime: number, slot: number, transactionIndex: number, index: number, price: number): EventEnvelope => ({
    id: signature + ":" + index, signature, kind: "trade", source: "pumpfun",
    blockTime, slot, transactionIndex, index, mint: MINT,
    payload: { price, baseSize: 10n, quoteSize: 10n, quoteMint: UNREGISTERED },
  });
  store.append([
    event("later", 120, 101, 0, 10, 4),
    event("later", 120, 101, 0, 2, 3),
    event("a-later", 60, 100, 10, 0, 2),
    event("z-earlier", 60, 100, 3, 0, 1),
  ]);
  const own = createServer({ store });
  await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
  const address = own.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  try {
    const root = "http://127.0.0.1:" + address.port + "/tokens/" + MINT;
    const metricsResponse = await fetch(root + "/metrics");
    const candlesResponse = await fetch(root + "/candles?interval=1m");
    assert.equal(metricsResponse.status, 200);
    assert.equal(candlesResponse.status, 200);
    const metrics = (await metricsResponse.json()) as { price: { open: number; last: number } };
    const { candles } = (await candlesResponse.json()) as { candles: Array<{ open: number; close: number }> };
    assert.equal(candles.length, 2);
    assert.equal(candles[0]?.open, 1);
    assert.equal(candles[1]?.close, 4);
    assert.equal(metrics.price.open, candles[0]?.open);
    assert.equal(metrics.price.last, candles[1]?.close);
  } finally {
    own.close();
  }
});

test("metrics for an unknown mint are empty, not invented", async () => {
  const response = await fetch(base + "/tokens/" + UNREGISTERED + "/metrics");
  assert.equal(response.status, 200);
  const body = (await response.json()) as { trades: number; price: unknown; concentration: unknown };
  assert.equal(body.trades, 0);
  assert.equal(body.price, null);
  assert.equal(body.concentration, null);
});

test("the chart route returns SVG a browser or preview can render", async () => {
  const response = await fetch(base + "/tokens/" + MINT + "/chart.svg?interval=1m");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /image\/svg\+xml/);
  assert.match(response.headers.get("cache-control") ?? "", /max-age=30/);
  const svg = await response.text();
  assert.match(svg, /^<svg /);
  assert.match(svg, /<rect /, "candles were drawn");
  assert.doesNotMatch(svg, /no trades yet/);
});

test("an unknown interval is a 400 that names the valid ones", async () => {
  const response = await fetch(base + "/tokens/" + MINT + "/chart.svg?interval=7m");
  assert.equal(response.status, 400);
  const body = (await response.json()) as { error: { message: string } };
  assert.match(body.error.message, /1m, 5m, 15m, 1h, 4h, 1d/);
});

test("a mint with no trades renders an explicit empty chart, not a broken one", async () => {
  const response = await fetch(base + "/tokens/" + UNREGISTERED + "/chart.svg");
  assert.equal(response.status, 200);
  assert.match(await response.text(), /no trades yet/);
});

test("a registered mint returns a page and names what is missing", async () => {
  const response = await fetch(base + "/tokens/" + MINT);
  assert.equal(response.status, 200);
  const body = (await response.json()) as {
    page: { phase: string; candles: unknown[] };
    missing: string[];
  };
  assert.ok(body.page.candles.length >= 1);
  // risk was never checked, so the response says so instead of implying an all-clear
  assert.deepEqual(body.missing, ["risk", "authenticity"]);
});

test("an unregistered mint is a 404 with a reason, not an empty page", async () => {
  const response = await fetch(base + "/tokens/" + UNREGISTERED);
  assert.equal(response.status, 404);
  const body = (await response.json()) as { error: { message: string } };
  assert.match(body.error.message, /no page inputs are registered/);
});

test("an auth route without a header answers 401, not 501", async () => {
  const response = await fetch(base + "/orders", { method: "POST" });
  assert.equal(response.status, 401);
  const body = (await response.json()) as { error: { code: string; message: string } };
  assert.equal(body.error.code, "unauthorized");
  assert.match(body.error.message, /missing/);
});

test("a valid trade key authenticates and reaches the gate that is missing", async () => {
  const response = await fetch(base + "/orders", {
    method: "POST",
    headers: { authorization: "Bearer " + tradeKey.key },
  });
  // a 501 proves the key passed: an unauthenticated call is a 401
  assert.equal(response.status, 501);
  const body = (await response.json()) as { error: { code: string; message: string } };
  assert.equal(body.error.code, "not_implemented");
  assert.match(body.error.message, /not implemented/);
});

test("a read-only key cannot reach a write route", async () => {
  const response = await fetch(base + "/orders", {
    method: "POST",
    headers: { authorization: "Bearer " + readKey.key },
  });
  assert.equal(response.status, 401);
  const body = (await response.json()) as { error: { message: string } };
  assert.match(body.error.message, /insufficient-scope/);
});

test("one key exhausting its window does not silence another", async () => {
  const headers = { authorization: "Bearer " + tradeKey.key };
  // the /orders route allows 20 per window; spend them
  let last = 0;
  for (let i = 0; i < 21; i += 1) {
    const response = await fetch(base + "/orders", { method: "POST", headers });
    last = response.status;
    if (last === 429) {
      assert.equal(response.headers.get("ratelimit-limit"), "20");
      assert.equal(response.headers.get("ratelimit-remaining"), "0");
    }
  }
  assert.equal(last, 429, "the 21st request is refused");

  // a different key still gets an answer on a route it is scoped for
  const other = await fetch(base + "/orders/abc", {
    headers: { authorization: "Bearer " + readKey.key },
  });
  assert.notEqual(other.status, 429);
});

test("metrics expose per-route counts and latency histograms to an admin key holder", async () => {
  const response = await fetch(base + "/metrics", {
    headers: { authorization: "Bearer " + adminKey.key },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/plain; version=0.0.4; charset=utf-8");
  const body = await response.text();
  assert.match(body, /# TYPE bark_http_requests_total counter/);
  assert.match(body, /bark_http_requests_total\{route="\/health",status_class="2xx"\} [1-9]\d*/);
  assert.match(body, /# TYPE bark_http_request_duration_seconds histogram/);
  assert.match(body, /bark_http_request_duration_seconds_count\{route="\/health"\} [1-9]\d*/);
});

test("metrics are not served without a key", async () => {
  const response = await fetch(base + "/metrics");
  assert.equal(response.status, 401);
});

test("a fabricated key is refused as unknown", async () => {
  const response = await fetch(base + "/orders", {
    method: "POST",
    headers: { authorization: "Bearer bk_" + "z".repeat(32) },
  });
  assert.equal(response.status, 401);
  const body = (await response.json()) as { error: { message: string } };
  assert.match(body.error.message, /unknown/);
});

test("every request produces a record with the route template, not the raw path", async () => {
  records.length = 0;
  await fetch(base + "/tokens/" + MINT + "/candles");
  await fetch(base + "/tokens/" + UNREGISTERED);
  assert.equal(records.length, 2);
  assert.equal(records[0]?.route, "/tokens/:mint/candles");
  assert.equal(records[0]?.status, 200);
  assert.equal(records[1]?.route, "/tokens/:mint");
  assert.equal(records[1]?.status, 404);
});

test("unmatched requests share a single metric and log route label", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-unmatched-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const metrics = createMetrics();
  const routes: string[] = [];
  const own = createServer({
    store: new FileEventStore(join(dir, "events.jsonl")),
    metrics,
    sink: (record) => routes.push(record.route),
  });

  for (const [method, url, expected] of [
    ["GET", "/heath", 404],
    ["GET", "/trade", 404],
    ["POST", "/health", 405],
    ["GET", "/health", 200],
    ["GET", "/tokens/example", 404],
  ] as const) {
    let status = 0;
    let headers: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      writeHead(code: number, values: Record<string, string>) { status = code; headers = values; },
      end() { res.emit("finish"); res.emit("close"); },
    });
    own.emit("request", { method, url, headers: {} }, res);
    assert.equal(status, expected);
    if (expected === 405) assert.equal(new Headers(headers).get("allow"), "GET");
    else assert.equal(new Headers(headers).get("allow"), null);
  }

  assert.deepEqual(routes, ["<unmatched>", "<unmatched>", "<unmatched>", "/health", "/tokens/:mint"]);
  const snapshot = metrics.snapshot();
  assert.deepEqual(Object.keys(snapshot.byRoute).sort(), ["/health", "/tokens/:mint", "<unmatched>"]);
  assert.equal(snapshot.byRoute["<unmatched>"]?.count, 3);
  assert.equal(snapshot.byRoute["<unmatched>"]?.errors, 3);
  assert.equal(snapshot.byRoute["/tokens/:mint"]?.errors, 1);
});

test("an unknown path answers 404 with an error envelope", async () => {
  const response = await fetch(base + "/nope");
  assert.equal(response.status, 404);
  const body = (await response.json()) as { error: { code: string; requestId: string } };
  assert.equal(body.error.code, "not_found");
  assert.ok(body.error.requestId.length > 0);
});
