import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import { matchRoute, MARKET_ROUTES } from "@bark/api";
import { hashKey, KeyStore, type Scope } from "@bark/auth";
import { createMarketHandler, type MarketOptions } from "../src/routes/market/http.js";
import { InMemoryIdempotencyStore } from "../src/routes/launchpad/idempotency.js";
import { createRateLimiter } from "../src/rate-limit.js";
import { admin, read, trade, adminId, now, projectId } from "./fixtures/market.synthetic.js";

test("market administration requires admin scope before accessing listing or reservation ports", async () => {
  const record = (fixture: string, id: string, scopes: Scope[]) => ({
    id, prefix: "bk_synthetic", hash: hashKey(fixture), scopes, label: "inert fixture", createdAt: now, expiresAt: null,
  });
  const records = new KeyStore([
    record(admin, adminId, ["admin"]),
    record(read, "synthetic-read", ["read"]),
    record(trade, "synthetic-trade", ["trade"]),
  ]);
  const calls: string[][] = [];
  const notRead = () => assert.fail("unexpected read port");
  const service: MarketOptions["service"] = {
    search: notRead, discovery: notRead, project: notRead, holders: notRead, evidence: notRead, quote: notRead,
    review(id, actor) { calls.push(["review", id, actor]); return null; },
    delist(id, reason, actor) { calls.push(["delist", id, reason, actor]); return null; },
  };
  const memory = new InMemoryIdempotencyStore();
  let reservations = 0;
  const handler = createMarketHandler(records, {
    service,
    idempotency: {
      begin(...args) { reservations++; return memory.begin(...args); },
      complete(...args) { memory.complete(...args); },
    },
  }, createRateLimiter(now).consumeRoute, () => now);
  for (const operation of ["admission", "delist"] as const) {
    const path = "/market/projects/" + projectId + "/" + operation;
    const match = matchRoute("POST", path)!;
    assert.equal(match.route.marketScope, "admin");
    const invoke = (credential: string | null) => {
      const body = operation === "admission" ? {} : {reason: "administrative"};
      const req = Object.assign(Readable.from([JSON.stringify(body)]), {
        synthetic: true,
        headers: credential === null ? {} : {authorization: "Bearer " + credential},
        headersDistinct: {"idempotency-key": ["synthetic-" + operation]},
      }) as unknown as IncomingMessage;
      return handler(req, new URL(path, "http://localhost"), match, now, "synthetic-request");
    };
    const before = calls.length;
    const reservedBefore = reservations;
    for (const [fixture, expected] of [[null, 401], [read, 403], [trade, 403]] as const) {
      const response = await invoke(fixture);
      assert.equal(response.status, expected);
      assert.equal(response.headers["cache-control"], "no-store");
    }
    assert.equal(calls.length, before);
    assert.equal(reservations, reservedBefore);
    // The authorized call reaches the listing port. The synthetic port
    // reports no record (no listing mutation), so its status is 404.
    assert.equal((await invoke(admin)).status, 404);
    assert.equal(calls.length, before + 1);
    assert.equal(reservations, reservedBefore + 1);
  }
  assert.deepEqual(calls, [
    ["review", projectId, adminId],
    ["delist", projectId, "administrative", adminId],
  ]);
});

test("market route inventory exposes no private watchlist or account selector", () => {
  assert.equal(MARKET_ROUTES.length, 9);
  assert.equal(MARKET_ROUTES.filter(route => route.method === "POST").length, 2);
  for (const route of MARKET_ROUTES) {
    assert.ok(!/watchlist|accountId|eventId/.test(route.path));
    assert.equal(route.marketScope, route.method === "POST" ? "admin" : "public");
  }
});

test("legacy market HTTP compliance refuses listing and replay before reservation or read ports", async t => {
  const priorProfile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (priorProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = priorProfile; });
  for (const profile of ["devnet", "localnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    const keys = new KeyStore([{ id: adminId, prefix: "bk_synthetic", hash: hashKey(admin), scopes: ["admin"],
      label: "synthetic fixture", createdAt: now, expiresAt: null }]);
    const unexpected = () => assert.fail("restricted operation reached a listing or promotional catalogue port");
    const handler = createMarketHandler(keys, {
      service: { search: unexpected, discovery: unexpected, review: unexpected, delist: unexpected,
        project: () => null, holders: () => null, evidence: () => null, quote: async () => null },
      idempotency: { begin: unexpected, complete: unexpected },
    }, createRateLimiter(now).consumeRoute, () => now);
    const call = (method: "GET" | "POST", path: string, body?: unknown) => handler(Object.assign(
      Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), {
        synthetic: true, headers: { authorization: "Bearer " + admin }, headersDistinct: { "idempotency-key": ["synthetic-write"] },
      }) as unknown as IncomingMessage, new URL(path, "http://localhost"), matchRoute(method, path)!, now, "synthetic-request");
    for (const [method, path, body] of [
      ["POST", "/market/projects/" + projectId + "/admission", {}],
      ["POST", "/market/projects/" + projectId + "/delist", { reason: "administrative" }],
      ["GET", "/market/discovery", undefined], ["GET", "/market/search", undefined],
    ] as const) {
      const response = await call(method, path, body);
      assert.equal(response.status, 501, path);
      assert.equal((response.body as { error: { code: string } }).error.code, "compliance-pending");
    }
    assert.equal((await call("GET", "/market/projects/" + projectId)).status, 404);
  }
});
