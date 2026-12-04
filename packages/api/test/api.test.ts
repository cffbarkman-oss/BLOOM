import assert from "node:assert/strict";
import { test } from "node:test";
import { ROUTES, matchRoute } from "../src/routes.js";
import { clampLimit, decodeCursor, encodeCursor, paginate } from "../src/pagination.js";
import { apiError, consume, isExhausted, rateLimitHeaders } from "../src/http.js";

test("routes match with params extracted", () => {
  const match = matchRoute("GET", "/tokens/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
  assert.ok(match);
  assert.equal(match.route.path, "/tokens/:mint");
  assert.equal(match.params.mint, "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
});

test("query strings are not part of matching", () => {
  assert.ok(matchRoute("GET", "/trades"));
  assert.equal(matchRoute("GET", "/trades/extra"), null);
});

test("an unknown path or wrong method returns null, not a throw", () => {
  assert.equal(matchRoute("GET", "/nope"), null);
  assert.equal(matchRoute("POST", "/health"), null);
  assert.notEqual(matchRoute("POST", "/orders"), null);
});

test("every route declares auth and a rate limit", () => {
  for (const route of ROUTES) {
    assert.ok(route.auth === "none" || route.auth === "key", route.path);
    assert.ok(route.rateLimit.max > 0, route.path);
    assert.ok(route.description.length > 10, route.path);
  }
});

test("the scrape route explicitly requires an admin key and serves text", () => {
  const route = matchRoute("GET", "/metrics")?.route;
  assert.equal(route?.auth, "key");
  assert.equal(route?.requiredScope, "admin");
  assert.equal(route?.responseType, "text");
  assert.equal(matchRoute("GET", "/tokens/synthetic-mint/metrics")?.route.auth, "none");
});

test("cursors round-trip and malformed ones decode to null", () => {
  const cursor = encodeCursor("sig-123:0");
  assert.equal(decodeCursor(cursor), "sig-123:0");
  assert.equal(decodeCursor(""), null);
});

test("limits are clamped into range", () => {
  assert.equal(clampLimit(undefined), 50);
  assert.equal(clampLimit(0), 1);
  assert.equal(clampLimit(10_000), 200);
  assert.equal(clampLimit(12.7), 12);
});

test("pagination returns a cursor only when more exists", () => {
  const items = Array.from({ length: 5 }, (_, i) => ({ id: "id-" + i }));
  const first = paginate(items, 2);
  assert.deepEqual(first.items.map((i) => i.id), ["id-0", "id-1"]);
  assert.ok(first.nextCursor);
  const second = paginate(items, 2, first.nextCursor);
  assert.deepEqual(second.items.map((i) => i.id), ["id-2", "id-3"]);
  const third = paginate(items, 2, second.nextCursor);
  assert.deepEqual(third.items.map((i) => i.id), ["id-4"]);
  assert.equal(third.nextCursor, undefined);
});

test("an unknown cursor yields the first page rather than an error", () => {
  const items = [{ id: "a" }, { id: "b" }];
  const page = paginate(items, 1, encodeCursor("missing"));
  assert.deepEqual(page.items.map((i) => i.id), ["a"]);
});

test("errors carry a stable code and a request id", () => {
  const error = apiError("rate_limited", "too many requests", "req-1");
  assert.equal(error.error.code, "rate_limited");
  assert.equal(error.error.requestId, "req-1");
});

test("rate limit headers expose limit, remaining and reset", () => {
  const headers = rateLimitHeaders({ limit: 120, remaining: -3, resetAt: 1_700_000_060 });
  assert.equal(headers["RateLimit-Limit"], "120");
  assert.equal(headers["RateLimit-Remaining"], "0");
  assert.equal(headers["RateLimit-Reset"], "1700000060");
});

test("consuming a request decrements, and an exhausted window is a 429", () => {
  const first = consume(2, 2, 1_000, 900);
  assert.deepEqual(first, { limit: 2, remaining: 1, resetAt: 1_000 });
  assert.equal(isExhausted(first), false);
  const spent = consume(2, 0, 1_000, 900);
  assert.equal(spent.remaining, -1);
  assert.equal(isExhausted(spent), true);
});

test("a request after the reset starts a fresh window", () => {
  const next = consume(2, -1, 1_000, 1_001);
  assert.deepEqual(next, { limit: 2, remaining: 1, resetAt: 1_061 });
});

test("a fresh rate-limit window uses the declared duration", () => {
  assert.deepEqual(consume(2, 0, 1_000, 1_000, 30), { limit: 2, remaining: 1, resetAt: 1_030 });
});
