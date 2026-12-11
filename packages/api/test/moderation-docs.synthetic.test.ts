import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MODERATION_ROUTES, matchRoute, WIRE_ROUTES, WIRE_SCHEMAS } from "../src/index.js";

test("moderation route scopes, request schemas and surfaces agree", () => {
  const surfaces = JSON.parse(readFileSync(new URL("../../../../docs/surfaces.json", import.meta.url), "utf8")) as {
    routes: Record<string, { method: string; scope: string; idempotencyRequired: boolean; status: string; whenUnconfigured: unknown }>;
  };
  assert.equal(MODERATION_ROUTES.length, 7);
  assert.deepEqual(Object.keys(surfaces.routes).filter(path => path.startsWith("/v1/moderation/")).sort(),
    MODERATION_ROUTES.map(route => route.path).sort());
  for (const route of MODERATION_ROUTES) {
    assert.equal(route.auth, "key");
    assert.equal(matchRoute(route.method, route.path.replace(":reportId", "synthetic-id"))?.route, route);
    assert.equal(route.launchpadScope, undefined);
    assert.equal(route.marketScope, undefined);
    assert.equal(route.idempotencyRequired === true, route.method === "POST" && !route.path.endsWith("/escalate-overdue"));
    const surface = surfaces.routes[route.path]!;
    assert.equal(surface.method, route.method);
    assert.equal(surface.scope, route.moderationScope);
    assert.equal(surface.status, "requires-configuration");
    assert.equal(surface.idempotencyRequired, route.idempotencyRequired === true);
    assert.deepEqual(surface.whenUnconfigured, { status: 501, code: "not_implemented" });
    assert.ok(WIRE_ROUTES[route.path]!.response);
  }
  assert.equal(matchRoute("POST", "/v1/moderation/reports/%FF/decision")?.invalidParams, true);
  for (const schema of ["ModerationReportDto", "ModerationCaseDto", "ModerationReceiptDto"]) {
    const properties = WIRE_SCHEMAS[schema]!.properties!;
    for (const forbidden of ["reporterId", "affectedId", "evidenceRefs", "hash", "audit"])
      assert.ok(!Object.hasOwn(properties, forbidden));
  }
});
