import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SUPPORT_ROUTES, matchRoute, WIRE_ROUTES } from "../src/index.js";

test("support routes expose only scoped local metadata and reports", () => {
  assert.equal(SUPPORT_ROUTES.length, 6);
  const surfaces = JSON.parse(readFileSync("docs/surfaces.json", "utf8")).routes;
  for (const route of SUPPORT_ROUTES) {
    const surface = surfaces[route.path];
    assert.equal(route.auth, "key", route.path);
    const admin = route.path.startsWith("/v1/support/admin/");
    assert.equal(route.supportScope, "read+support-" + (admin ? "admin" : "owner") + (route.method === "POST" ? "-write" : ""));
    assert.equal(route.idempotencyRequired, undefined);
    assert.equal(surface.scope, route.supportScope);
    assert.equal(surface.idempotencyRequired, false);
    assert.equal(surface.status, "requires-configuration");
    assert.deepEqual(surface.whenUnconfigured, { status: 501, code: "not_implemented" });
    assert.ok(WIRE_ROUTES[route.path]?.response);
    assert.equal(Boolean(WIRE_ROUTES[route.path]?.body), route.method === "POST");
    assert.equal(matchRoute(route.method, route.path.replace(":caseId", "synthetic-case"))?.route, route);
  }
  assert.deepEqual(SUPPORT_ROUTES.filter(route => route.method === "POST").map(route => route.path),
    ["/v1/support/cases/:caseId/attachments", "/v1/support/admin/cases/:caseId/assignment"]);
});
