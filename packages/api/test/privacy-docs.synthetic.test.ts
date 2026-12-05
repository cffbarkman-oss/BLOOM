import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PRIVACY_ROUTES, ROUTES, matchRoute, WIRE_ROUTES, WIRE_SCHEMAS } from "../src/index.js";

test("privacy route grants, bodies and responses match the surface", () => {
  const surfaces = JSON.parse(readFileSync("docs/surfaces.json", "utf8")).routes;
  const openapi = JSON.parse(readFileSync("docs/openapi.json", "utf8"));
  assert.equal(PRIVACY_ROUTES.length, 5);
  assert.deepEqual(ROUTES.filter(route => route.privacyScope !== undefined), PRIVACY_ROUTES);
  for (const route of PRIVACY_ROUTES) {
    const admin = route.path.includes("/admin/");
    const operation = openapi.paths[route.path.replace(":requestId", "{requestId}")][route.method.toLowerCase()];
    const surface = surfaces[route.path];
    assert.equal(route.auth, "key");
    assert.equal(surface.scope, route.privacyScope);
    assert.equal(surface.method, route.method);
    assert.equal(surface.idempotencyRequired, false);
    assert.equal(surface.status, "requires-configuration");
    assert.deepEqual(surface.whenUnconfigured, { status: 501, code: "not_implemented" });
    assert.equal(matchRoute(route.method, route.path.replace(":requestId", "synthetic-request"))?.route, route);
    assert.equal(Boolean(WIRE_ROUTES[route.path]?.body), route.path === "/v1/privacy/requests");
    assert.equal(WIRE_ROUTES[route.path]?.response?.$ref, "#/components/schemas/" +
      (route.path.endsWith("/bundle") ? "PrivacyBundleDto" : "PrivacyRequestDto"));
    assert.deepEqual(operation["x-required-scopes"], admin
      ? ["admin", "privacy:principal", "privacy:review", ...(route.method === "POST" ? ["privacy:run"] : [])]
      : ["read", "privacy:principal", "privacy:owner", ...(route.method === "POST" ? ["privacy:write"] : [])]);
    assert.ok(operation.responses["403"]);
    assert.ok(operation.responses["501"]);
    for (const response of Object.values(operation.responses) as { headers: Record<string, unknown> }[])
      assert.ok(response.headers["Cache-Control"]);
  }
  // Neither metadata responses nor request creation contain a subject override.
  assert.deepEqual(Object.keys(WIRE_SCHEMAS.PrivacyRequestInput!.properties!), ["kind"]);
  assert.ok(!Object.hasOwn(WIRE_SCHEMAS.PrivacyRequestDto!.properties!, "subject"));
  assert.equal(WIRE_SCHEMAS.PrivacyRequestDto!.additionalProperties, false);
});
