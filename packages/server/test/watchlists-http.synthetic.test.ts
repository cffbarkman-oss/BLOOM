import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import type { ApiError, MarketWatchlistDto, MarketWatchlistListDto, MarketWatchlistInputDto } from "@bark/api";
import { KeyStore, hashKey, type Scope } from "@bark/auth";
import { FileEventStore } from "@bark/runner";
import { MarketAlertService } from "@bark/alerts";
import { createServer, type WatchlistOptions, type WatchlistPrincipalBinding } from "../src/index.js";

const now = 1_800_000_000;
const base = "/v1/alerts/watchlists";
const fixture = {
  synthetic: true, owner: "synthetic-watchlist-owner", other: "synthetic-watchlist-other",
  missing: "00000000-0000-4000-8000-000000000000",
} as const;
const actors = ["writer", "reader", "other", "unbound", "trade", "admin"] as const;
type Actor = typeof actors[number];
const credential = (actor: Actor) => "bk_synthetic-watchlist-http-fixture-" + actor;

interface Reply<T> { status: number; headers: Record<string, string>; body: T }
/** In-memory HTTP listener: no network, no chain and no external receiver. */
function call<T = unknown>(server: Server, method: "GET" | "POST", path: string, actor?: Actor,
  body?: string, extra?: Record<string, string[]>): Promise<Reply<T>> {
  const headersDistinct: Record<string, string[]> = {
    ...(actor === undefined ? {} : { authorization: ["Bearer " + credential(actor)] }), ...extra,
  };
  const headers = Object.fromEntries(Object.entries(headersDistinct).map(([key, value]) => [key, value.join(", ")]));
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(body)]), {
    synthetic: true, method, url: path, headers, headersDistinct,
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
  const backend = new MarketAlertService({ synthetic: true, maxWatchlistsPerUser: 2 });
  const keys = new KeyStore(actors.map(actor => ({
    id: actor, hash: hashKey(credential(actor)), prefix: "synthetic", label: "synthetic HTTP fixture",
    scopes: [actor === "trade" ? "trade" : actor === "admin" ? "admin" : "read"] satisfies Scope[],
    createdAt: now, expiresAt: null,
  })));
  const bind = (id: string): WatchlistPrincipalBinding | null => {
    if (id === "unbound") return null;
    return { ownerId: id === "other" ? fixture.other : fixture.owner, canWrite: id !== "reader" };
  };
  const options = { synthetic: true, backend, bind } satisfies WatchlistOptions;
  const dir = mkdtempSync(join(tmpdir(), "bark-watchlists-http-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const create = (watchlists?: WatchlistOptions) => createServer({ store, keys, now: () => now, logger: { log() {} },
    ...(watchlists === undefined ? {} : { watchlists }) });
  return { synthetic: true, backend, options, create };
}
function assertError(reply: Reply<unknown>, status: number, code: ApiError["error"]["code"]) {
  assert.equal(reply.status, status);
  assert.equal(reply.headers["cache-control"], "no-store");
  assert.equal(reply.headers["WWW-Authenticate"], status === 401 ? "Bearer" : undefined);
  const error = (reply.body as ApiError).error;
  assert.equal(error.code, code);
  assert.equal(error.requestId, reply.headers["x-request-id"]);
  assert.deepEqual(Object.keys(error).sort(), ["code", "message", "requestId"]);
}
const asset = { chain: "solana-localnet", address: "synthetic-asset" };
const rule = { asset, metric: "price", sourceId: "market-candles-finalized", unit: "quote:synthetic-quote-per-base-unit",
  intervalSeconds: 60, cooldownSeconds: 60, condition: { kind: "above", threshold: "9007199254740993.1" } } as const;
const data: MarketWatchlistInputDto = { assets: [asset], rules: [rule] };
const input = JSON.stringify(data);

test("watchlist HTTP management is default off and needs separate owner and write grants", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  assertError(await call(h.create(), "GET", base, "reader"), 501, "not_implemented");
  assertError(await call(h.create({ ...h.options, synthetic: false as unknown as true }), "POST", base + "/create", "writer", input), 501, "not_implemented");
  assertError(await call(server, "GET", base), 401, "unauthorized");
  assertError(await call(server, "GET", base, "reader", undefined, { authorization: ["Bearer " + credential("reader"), "Bearer " + credential("writer")] }), 401, "unauthorized");
  for (const actor of ["trade", "admin", "unbound"] as const) {
    assertError(await call(server, "GET", base, actor), 403, "unauthorized");
    assertError(await call(server, "POST", base + "/create", actor, input), 403, "unauthorized");
  }
  assertError(await call(server, "POST", base + "/create", "reader", input), 403, "unauthorized");
  assert.deepEqual((await call(server, "GET", base, "reader")).body, { synthetic: true, items: [] });
});

test("watchlist HTTP CRUD isolates owners, preserves exact observed thresholds and bounds lists", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const created = await call<MarketWatchlistDto>(server, "POST", base + "/create", "writer", input);
  assert.equal(created.status, 200);
  assert.equal(created.headers["cache-control"], "no-store");
  assert.equal(created.headers["referrer-policy"], "no-referrer");
  const row = created.body;
  assert.equal(row.synthetic, true);
  assert.deepEqual(Object.keys(row).sort(), ["assets", "id", "rules", "synthetic"]);
  assert.deepEqual(row.assets, [asset]);
  assert.deepEqual(row.rules, [{ ...rule, id: row.rules[0]!.id }]);
  const item = base + "/" + row.id;
  const list = await call<MarketWatchlistListDto>(server, "GET", base, "reader");
  assert.deepEqual(list.body.items, [row]);
  assert.deepEqual((await call(server, "GET", base, "other")).body, { synthetic: true, items: [] });
  assertError(await call(server, "GET", item, "other"), 404, "not_found");
  assertError(await call(server, "POST", item + "/update", "other", input), 404, "not_found");
  assertError(await call(server, "POST", item + "/delete", "other"), 404, "not_found");
  assertError(await call(server, "POST", item + "/delete", "reader"), 403, "unauthorized");
  assertError(await call(server, "POST", item + "/update", "reader", input), 403, "unauthorized");
  assert.deepEqual((await call(server, "GET", item, "reader")).body, row);
  const newRule = { ...rule, condition: { kind: "below", threshold: "0.5" } };
  const newInput = { assets: [asset], rules: [newRule] };
  const changed = await call<MarketWatchlistDto>(server, "POST", item + "/update", "writer", JSON.stringify(newInput));
  assert.equal(changed.status, 200);
  assert.notEqual(changed.body.rules[0]!.id, row.rules[0]!.id);
  assert.deepEqual(changed.body, { ...row, assets: [asset], rules: [{ ...newRule, id: changed.body.rules[0]!.id }] });
  assert.equal((await call(server, "POST", base + "/create", "writer", input)).status, 200);
  assertError(await call(server, "POST", base + "/create", "writer", input), 400, "bad_request");
  assert.equal((await call(server, "POST", base + "/create", "other", input)).status, 200, "per-owner capacity");
  assert.ok(!JSON.stringify(list.body).includes(fixture.owner));
  assert.deepEqual((await call(server, "POST", item + "/delete", "writer")).body, { synthetic: true, deleted: true, id: row.id });
  assertError(await call(server, "POST", item + "/delete", "writer"), 404, "not_found");
  assertError(await call(server, "GET", item, "reader"), 404, "not_found");
  assert.equal(h.backend.list(fixture.owner).length, 1);
  assert.equal(h.backend.list(fixture.other).length, 1);
});

test("watchlist HTTP rejects unclosed metadata, unsupported rules and imprecise numbers before mutation", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  for (const body of [
    undefined, "null", "[]", "{}",
    JSON.stringify({ ...data, ownerId: fixture.other }),
    JSON.stringify({ ...data, synthetic: true }),
    JSON.stringify({ assets: [asset, asset], rules: [] }),
    JSON.stringify({ assets: [], rules: [rule] }),
    JSON.stringify({ assets: [asset], rules: [{ ...rule, metric: "market-cap" }] }),
    JSON.stringify({ assets: [asset], rules: [{ ...rule, unit: "base-units" }] }),
    JSON.stringify({ assets: [asset], rules: [{ ...rule, condition: { kind: "above", threshold: 1.01 } }] }),
    JSON.stringify({ assets: [asset], rules: [{ ...rule, condition: { kind: "above", threshold: "1e2" } }] }),
    JSON.stringify({ assets: [asset], rules: [{ ...rule, condition: { kind: "above", threshold: "1", direction: "increase" } }] }),
    JSON.stringify({ assets: [asset], rules: [{ ...rule, command: "trade" }] }),
    JSON.stringify({ assets: [asset], rules: [{ ...rule, id: fixture.missing }] }),
    '{"assets":[],"assets":[],"rules":[]}',
    input.replace('"intervalSeconds":60', '"intervalSeconds":60.000000000000001'),
  ]) assertError(await call(server, "POST", base + "/create", "writer", body), 400, "bad_request");
  assertError(await call(server, "POST", base + "/create?ownerId=other", "writer", input), 400, "bad_request");
  assertError(await call(server, "POST", base + "/create", "writer", input, { "idempotency-key": ["synthetic-retry"] }), 400, "bad_request");
  assertError(await call(server, "GET", base, "reader", "{}"), 400, "bad_request");
  assertError(await call(server, "GET", base + "/not-a-uuid", "reader"), 400, "bad_request");
  assertError(await call(server, "GET", base + "/" + fixture.missing + "%0A", "reader"), 400, "bad_request");
  assertError(await call(server, "GET", base + "/" + fixture.missing, "reader"), 404, "not_found");
  assert.deepEqual(h.backend.list(fixture.owner), []);
});

test("watchlist HTTP rechecks the current host grant after reading a body", async t => {
  const h = setup(t);
  let binds = 0;
  const server = h.create({ ...h.options, bind: () => ++binds === 1 ? { ownerId: fixture.owner, canWrite: true } : null });
  assertError(await call(server, "POST", base + "/create", "writer", input), 403, "unauthorized");
  assert.deepEqual(h.backend.list(fixture.owner), []);
});

test("watchlist HTTP non-test profiles refuse an already configured backend", async t => {
  const h = setup(t);
  const row = h.backend.create(fixture.owner, data);
  const server = h.create(h.options);
  const previous = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = previous; });
  for (const profile of ["paper", "localnet", "devnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    assertError(await call(server, "POST", base + "/create", "writer", input), 501, "compliance-pending");
    assertError(await call(server, "GET", base + "/" + row.id, "reader"), 501, "compliance-pending");
    assertError(await call(server, "POST", base + "/" + row.id + "/delete", "writer"), 501, "compliance-pending");
  }
  process.env.BARK_FRONTIER_PROFILE = "test";
  assert.deepEqual(h.backend.list(fixture.owner), [row]);
});
