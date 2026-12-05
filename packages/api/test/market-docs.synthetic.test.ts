import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MARKET_ROUTES } from "../src/index.js";

test("market route policy and documentation agree for every local HTTP surface", () => {
  const surfaces = JSON.parse(readFileSync(new URL("../../../../docs/surfaces.json", import.meta.url), "utf8")) as {
    routes: Record<string, { method: string; scope: string; idempotencyRequired: boolean; evidenceShape: string }>;
  };
  const api = readFileSync(new URL("../../../../docs/api-launchpad.md", import.meta.url), "utf8");
  const rows = [...api.matchAll(/^\| (GET|POST) (?:\|) (\/(?:v1\/)?market\/[^ ]+) \| (public|admin) \| (—|Required) \|/gm)];
  assert.equal(rows.length, MARKET_ROUTES.length);
  assert.deepEqual(Object.keys(surfaces.routes).filter(path => path.startsWith("/market/") || path.startsWith("/v1/market/")).sort(),
    MARKET_ROUTES.map(route => route.path).sort());
  for (const route of MARKET_ROUTES) {
    const matches = rows.filter(row => row[2] === route.path);
    assert.equal(matches.length, 1, route.path);
    const row = matches[0]!;
    assert.equal(row[1], route.method);
    assert.equal(row[3], route.marketScope);
    assert.equal(row[4], route.idempotencyRequired ? "Required" : "—");
    const surface = surfaces.routes[route.path]!;
    assert.equal(surface.method, route.method);
    assert.equal(surface.scope, route.marketScope);
    assert.equal(surface.idempotencyRequired, route.idempotencyRequired === true);
    assert.ok(surface.evidenceShape.length > 0);
  }
});
