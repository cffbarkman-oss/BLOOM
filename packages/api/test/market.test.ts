import assert from "node:assert/strict";
import { test } from "node:test";
import { MARKET_ROUTES, matchRoute } from "../src/index.js";

test("market read contracts are public JSON and listing administration explicitly requires admin and idempotency", () => {
  assert.equal(MARKET_ROUTES.length, 9);
  for (const route of MARKET_ROUTES) {
    const match = matchRoute(route.method, route.path.replace(":projectId", "synthetic-project").replace(":asset", "synthetic-asset"));
    assert.equal(match?.route, route);
    assert.notEqual(route.responseType, "html");
    assert.notEqual(route.responseType, "svg");
    assert.equal(route.marketScope, route.method === "GET" ? "public" : "admin");
    assert.equal(route.auth, route.method === "GET" ? "none" : "key");
    assert.equal(route.idempotencyRequired === true, route.method === "POST");
  }
  assert.deepEqual(MARKET_ROUTES.filter(route => route.method === "POST").map(route => route.path),
    ["/market/projects/:projectId/admission", "/market/projects/:projectId/delist"]);
});

test("market matching distinguishes malformed parameters and does not introduce a transaction or order route", () => {
  assert.equal(matchRoute("GET", "/market/projects/%FF")?.invalidParams, true);
  assert.equal(matchRoute("GET", "/market/projects/synthetic-project/quote")?.params.projectId, "synthetic-project");
  assert.equal(matchRoute("POST", "/market/projects/synthetic-project/quote"), null);
  assert.equal(matchRoute("GET", "/v1/market/synthetic-asset/candles")?.params.asset, "synthetic-asset");
  assert.equal(matchRoute("POST", "/v1/market/synthetic-asset/candles"), null);
  assert.equal(matchRoute("POST", "/market/projects/synthetic-project/trade"), null);
  assert.equal(matchRoute("POST", "/market/orders"), null);
  assert.equal(matchRoute("POST", "/orders")?.route.marketScope, undefined);
});
