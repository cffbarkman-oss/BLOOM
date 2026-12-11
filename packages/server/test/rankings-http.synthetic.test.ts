import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import { hashKey, KeyStore, type Scope } from "@bark/auth";
import { PaperRecords, SyntheticPaperLeaderboard } from "@bark/paper";
import type { CreatorRankingSnapshot } from "@bark/community";
import { FileEventStore } from "@bark/runner";
import { createServer, type ServerOptions, type RankingOptions } from "../src/index.js";
import type { ApiError, CreatorRankingsDto, PaperLeaderboardDto } from "@bark/api";

const actors = ["reader", "trade", "admin", "unbound"] as const;
type Actor = typeof actors[number];
const credential = (actor: Actor) => "bk_synthetic-ranking-fixture-" + actor;
const credentialId = (actor: Actor) => "synthetic-ranking-key-" + actor;
const owner = "synthetic-ranking-owner";
const fixture = { synthetic: true, paperSeed: 42, baseAssetId: "synthetic-rank-asset" } as const;
const now = 1_800_000_000;
const paperPath = "/v1/paper/leaderboard";
const creatorPath = "/v1/creators/rankings";

interface Reply<T = unknown> { status: number; headers: Record<string, string>; body: T }
function call<T = unknown>(server: Server, path: string, actor?: Actor, body?: unknown,
  beforeBody?: () => void, extra?: Record<string, string[]>): Promise<Reply<T>> {
  const headersDistinct: Record<string, string[]> = {
    ...(actor === undefined ? {} : { authorization: ["Bearer " + credential(actor)] }), ...extra,
  };
  const headers = Object.fromEntries(Object.entries(headersDistinct).map(([name, values]) => [name, values.join(", ")]));
  const data = async function* () {
    beforeBody?.();
    if (body !== undefined) yield Buffer.from(JSON.stringify(body));
  };
  const req = Object.assign(Readable.from(data()), { method: "GET", url: path, headers, headersDistinct, synthetic: true });
  return new Promise((resolve, reject) => {
    let status = 0;
    let responseHeaders: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number, values: Record<string, string>) {
        status = code; responseHeaders = values; res.headersSent = true;
      },
      end(payload: string) {
        res.emit("finish"); res.emit("close");
        resolve({ status, headers: responseHeaders, body: JSON.parse(payload) as T });
      },
      destroy() { reject(new Error("synthetic response closed")); },
    });
    server.emit("request", req, res);
  });
}
function setup(t: TestContext) {
  const keys = new KeyStore(actors.map(actor => ({
    id: credentialId(actor), prefix: "synthetic", hash: hashKey(credential(actor)),
    scopes: [actor === "trade" ? "trade" : actor === "admin" ? "admin" : "read"] satisfies Scope[],
    label: "synthetic ranking fixture", createdAt: now, expiresAt: null,
  })));
  const dir = mkdtempSync(join(tmpdir(), "bark-rankings-http-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const make = (options: Partial<ServerOptions> = {}) => createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
    keys, now: () => now, logger: { log() {} }, ...options,
  });
  return { make };
}
function expectedError(reply: Reply, status: number, code: ApiError["error"]["code"]) {
  assert.equal(reply.status, status, JSON.stringify(reply.body));
  assert.equal(reply.headers["cache-control"], "no-store");
  assert.equal(reply.headers["referrer-policy"], "no-referrer");
  assert.equal(reply.headers["WWW-Authenticate"], status === 401 ? "Bearer" : undefined);
  assert.equal((reply.body as ApiError).error.code, code);
}
test("ranking transport refuses both unconfigured read lanes", async t => {
  const server = setup(t).make();
  for (const path of [paperPath + "?period=day", creatorPath]) {
    expectedError(await call(server, path, "reader"), 501, "not_implemented");
    expectedError(await call(server, path), 401, "unauthorized");
    expectedError(await call(server, path, "trade"), 403, "unauthorized");
    expectedError(await call(server, path, "admin"), 403, "unauthorized");
  }
});

function configured() {
  const records = new PaperRecords(fixture.paperSeed);
  const start = now * 1000 - 10_000;
  const account = records.createAccount(owner, start);
  for (let i = 0; i < 3; i++) {
    const order = records.createOrder({
      mode: "paper", simulator: "reference-naive", accountId: account.id, kind: "market", side: "buy",
      baseAssetId: fixture.baseAssetId, baseUnits: 1n, limitQuoteUnits: null,
      quoteRequestId: "synthetic-quote-" + i, createdAtMs: start + i * 1000,
    });
    const filled = records.simulate(account.id, order.id, {
      status: "observed",
      value: { mode: "paper", accountId: account.id, orderId: order.id, requestId: order.quoteRequestId,
        baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits,
        allInQuoteUnits: 100n, quotedAtMs: order.createdAtMs },
    });
    assert.equal(filled.status, "filled");
  }
  const paper = new SyntheticPaperLeaderboard({ profile: "test", synthetic: true, records });
  const observed = { synthetic: true, observed: true } as const;
  const evidence = (id: string, observedAtMs: number) => ({ ...observed, source: "synthetic-ranking-source", id, observedAtMs });
  const end = now * 1000;
  const holder = (id: string, at: number, count: number) => ({
    ...observed, status: "observed" as const, coverage: "complete" as const,
    method: "distinct-nonzero-token-owners" as const, count, evidence: evidence(id, at),
  });
  const snapshotAt = (end: number): CreatorRankingSnapshot => ({
    ...observed, coverage: "complete", startsAtMs: start, endsAtMs: end,
    projects: [{
      ...observed, visibility: "public", projectId: "synthetic-project", creatorPublicId: "creator:public:synthetic",
      canonicalTokenId: "synthetic:token", launchedAtMs: start, launchEvidence: evidence("synthetic-launch", start),
      holdersStart: holder("synthetic-holder-start", start, 5), holdersEnd: holder("synthetic-holder-end", end, 3),
      moderation: { ...observed, status: "observed", value: "no-active-restriction", evidence: evidence("synthetic-moderation", end) },
    }],
  });
  let snapshot: CreatorRankingSnapshot | null = snapshotAt(end);
  let reads = 0;
  let bound = true;
  const options: RankingOptions = {
    synthetic: true, paper,
    creator: () => { reads++; return snapshot; },
    bind: id => id !== credentialId("reader") || !bound ? null : owner,
  };
  return {
    account, paper, options,
    reads: () => reads,
    withdraw: () => { bound = false; },
    removeObservation: () => { snapshot = null; },
    futureObservation: () => { snapshot = snapshotAt(end + 1000); },
  };
}

test("ranking transport requires current host grants and accepts only closed reads", async t => {
  const h = configured();
  const server = setup(t).make({ rankings: h.options });
  for (const path of [paperPath + "?period=day", creatorPath]) {
    expectedError(await call(server, path, "unbound"), 403, "unauthorized");
    expectedError(await call(server, path, "trade"), 403, "unauthorized");
    expectedError(await call(server, path, "reader", { synthetic: true }), 400, "bad_request");
    expectedError(await call(server, path, "reader", undefined, undefined, { "idempotency-key": ["synthetic-read"] }), 400, "bad_request");
  }
  for (const path of [
    paperPath, paperPath + "?period=live", paperPath + "?period=day&period=week",
    paperPath + "?period=day&accountId=synthetic", paperPath + "?period=%FF", creatorPath + "?creatorId=synthetic",
  ]) expectedError(await call(server, path, "reader"), 400, "bad_request");
  expectedError(await call(server, creatorPath, "reader", undefined, h.withdraw), 403, "unauthorized");
  assert.equal(h.reads(), 0);
});

test("ranking transport shows only opted-in paper pseudonyms and current public observations", async t => {
  const h = configured();
  const server = setup(t).make({ rankings: h.options });
  const read = () => call<PaperLeaderboardDto>(server, paperPath + "?period=day", "reader");
  const hidden = await read();
  assert.equal(hidden.status, 200);
  assert.equal(hidden.body.simulated, true);
  assert.equal(hidden.body.synthetic, true);
  assert.deepEqual(hidden.body.rows, []);
  h.paper.setVisibility(owner, true);
  for (const period of ["day", "week", "all-time"]) {
    const result = await call<PaperLeaderboardDto>(server, paperPath + "?period=" + period, "reader");
    assert.equal(result.status, 200);
    assert.equal(result.headers["cache-control"], "no-store");
    assert.equal(result.headers["referrer-policy"], "no-referrer");
    assert.equal(result.body.simulated, true);
    assert.equal(result.body.period, period);
    assert.equal(result.body.rows.length, 1);
    assert.equal(result.body.statement, "Simulated results only; not live or verified performance.");
    assert.deepEqual(Object.keys(result.body.rows[0]!).sort(), ["completedTrades", "handle", "rank", "simulated", "synthetic"]);
    assert.equal(result.body.rows[0]!.synthetic, true);
    assert.equal(result.body.rows[0]!.simulated, true);
    assert.equal(result.body.rows[0]!.completedTrades, 3);
    assert.match(result.body.rows[0]!.handle, /^paper-trader-/);
    assert.equal(JSON.stringify(result.body).includes(h.account.id), false);
    assert.equal(JSON.stringify(result.body).includes(owner), false);
  }
  h.paper.setVisibility(owner, false);
  assert.deepEqual((await read()).body.rows, []);
  const creator = await call<CreatorRankingsDto>(server, creatorPath, "reader");
  assert.equal(creator.status, 200);
  assert.equal(creator.headers["cache-control"], "no-store");
  assert.equal(creator.headers["referrer-policy"], "no-referrer");
  assert.deepEqual(creator.body, {
    synthetic: true, observed: true, status: "ranked", startsAtMs: now * 1000 - 10_000, endsAtMs: now * 1000,
    rows: [{ synthetic: true, observed: true, creatorPublicId: "creator:public:synthetic", rank: 1,
      projectsLaunched: 1, holderGrowth: -2, moderationStatus: "no-active-restriction" }],
  });
  h.removeObservation();
  const missing = await call<CreatorRankingsDto>(server, creatorPath, "reader");
  assert.equal(missing.status, 200);
  assert.deepEqual(missing.body, { synthetic: true, observed: true, status: "unavailable", startsAtMs: null, endsAtMs: null, rows: [] });
  assert.equal(h.reads(), 2);
});

test("configured ranking reads remain unavailable outside the test profile", async t => {
  const h = configured();
  const server = setup(t).make({ rankings: h.options });
  const saved = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "devnet";
    for (const path of [paperPath + "?period=day", creatorPath])
      expectedError(await call(server, path, "reader"), 501, "compliance-pending");
    assert.equal(h.reads(), 0);
  } finally {
    if (saved === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = saved;
  }
});


test("creator ranking transport cannot rank a cohort from the future", async t => {
  const h = configured();
  h.futureObservation();
  const response = await call<CreatorRankingsDto>(setup(t).make({ rankings: h.options }), creatorPath, "reader");
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { synthetic: true, observed: true, status: "unavailable", startsAtMs: null, endsAtMs: null, rows: [] });
  assert.equal(h.reads(), 1);
});
