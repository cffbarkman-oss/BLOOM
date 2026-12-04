import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SOCIAL_ROUTES, matchRoute } from "../src/index.js";

test("social routes require verified read credentials, explicit write grants and matching documentation", () => {
  const surfaces = JSON.parse(readFileSync(new URL("../../../../docs/surfaces.json", import.meta.url), "utf8")) as {
    routes: Record<string, { method: string; scope: string; idempotencyRequired: boolean; evidenceShape: string;
      status: string; whenUnconfigured: { status: number; code: string } }>;
  };
  assert.equal(SOCIAL_ROUTES.length, 23);
  assert.deepEqual(Object.keys(surfaces.routes).filter(path => path.startsWith("/social/")).sort(),
    SOCIAL_ROUTES.map(route => route.path).sort());
  for (const route of SOCIAL_ROUTES) {
    const example = route.path.replace(/:[A-Za-z]+/g, "synthetic-id");
    assert.equal(matchRoute(route.method, example)?.route, route);
    assert.equal(route.auth, "key");
    assert.equal(route.socialScope, route.method === "GET" ? "read" : "read+social-write");
    assert.equal(route.idempotencyRequired === true, route.method === "POST");
    assert.equal(route.launchpadScope, undefined);
    assert.equal(route.marketScope, undefined);
    assert.equal(route.intelScope, undefined);
    const surface = surfaces.routes[route.path]!;
    assert.equal(surface.method, route.method);
    assert.equal(surface.scope, route.socialScope);
    assert.equal(surface.idempotencyRequired, route.idempotencyRequired === true);
    assert.equal(surface.status, "requires-configuration");
    assert.deepEqual(surface.whenUnconfigured, { status: 501, code: "not_implemented" });
    assert.ok(surface.evidenceShape.length > 0);
  }
  assert.equal(matchRoute("GET", "/social/posts/%FF")?.invalidParams, true);
});
