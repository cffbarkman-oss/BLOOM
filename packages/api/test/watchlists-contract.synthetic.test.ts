import assert from "node:assert/strict";
import { test } from "node:test";
import { ROUTES, WIRE_ROUTES } from "../src/index.js";

const fixture = { synthetic: true, base: "/v1/alerts/watchlists" };
test("watchlist management routes are read-scope authenticated and declare closed wire contracts", () => {
  const expected = [
    ["GET", "", false], ["POST", "/create", true], ["GET", "/:watchlistId", false],
    ["POST", "/:watchlistId/update", true], ["POST", "/:watchlistId/delete", true],
  ] as const;
  for (const [method, suffix, write] of expected) {
    const path = fixture.base + suffix;
    const route = ROUTES.find(item => item.method === method && item.path === path);
    assert.ok(route, path);
    assert.equal(route.auth, "key");
    assert.equal(route.watchlistScope, write ? "read+watchlist-write" : "read");
    assert.equal(route.complianceTag, write ? "effectful" : "publication");
    assert.equal(route.rateLimit.max, write ? 20 : 120);
    assert.ok(WIRE_ROUTES[path]?.response, path);
    assert.equal(WIRE_ROUTES[path]?.body !== undefined, suffix === "/create" || suffix === "/:watchlistId/update");
  }
});
