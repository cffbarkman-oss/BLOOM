import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CREATOR_ROUTES, matchRoute, WIRE_ROUTES, WIRE_SCHEMAS } from "../src/index.js";

test("creator routes are separate synthetic private authoring contracts with closed schemas", () => {
  const surfaces = JSON.parse(readFileSync(new URL("../../../../docs/surfaces.json", import.meta.url), "utf8")) as {
    routes: Record<string, { method: string; scope: string; idempotencyRequired: boolean; status: string; whenUnconfigured: unknown }>;
  };
  assert.equal(CREATOR_ROUTES.length, 7);
  assert.deepEqual(Object.keys(surfaces.routes).filter(path => path.startsWith("/v1/creator/")).sort(),
    CREATOR_ROUTES.map(route => route.path).sort());
  for (const route of CREATOR_ROUTES) {
    const write = route.method === "POST";
    assert.equal(route.auth, "key");
    assert.equal(matchRoute(route.method, route.path.replace(/:[A-Za-z][A-Za-z0-9]*/g, "synthetic-id"))?.route, route);
    assert.equal(route.launchpadScope, undefined);
    assert.equal(route.marketScope, undefined);
    assert.equal(route.creatorScope, write ? "read+creator-write" : "read+creator");
    assert.equal(route.idempotencyRequired === true, write);
    const surface = surfaces.routes[route.path]!;
    assert.equal(surface.method, route.method);
    assert.equal(surface.scope, route.creatorScope);
    assert.equal(surface.status, "requires-configuration");
    assert.equal(surface.idempotencyRequired, write);
    assert.deepEqual(surface.whenUnconfigured, { status: 501, code: "not_implemented" });
    const wire = WIRE_ROUTES[route.path]!;
    assert.ok(wire.response);
    assert.equal(wire.body !== undefined, write);
    assert.equal(wire.query, undefined);
  }
  assert.equal(matchRoute("POST", "/v1/creator/projects/%FF/drafts")?.invalidParams, true);
  for (const name of Object.keys(WIRE_SCHEMAS).filter(name => name.startsWith("Creator"))) {
    const schema = WIRE_SCHEMAS[name]!;
    // The new creator ranking response discriminates observed rows from
    // unavailable data. Each alternative is independently closed; all
    // existing creator DTOs still require closure on the object itself.
    if (name === "CreatorRankingsDto") assert.equal(schema.oneOf?.length, 2);
    const branches = name === "CreatorRankingsDto" ? schema.oneOf! : [schema];
    for (const branch of branches) {
      assert.equal(branch.additionalProperties, false, name);
      const fields = branch.properties!;
      for (const forbidden of ["ownerId", "principalId", "curve", "fee", "fixedSupply", "supply", "allocation",
        "transaction", "privateKey", "seedPhrase", "bytes", "mediaData"]) assert.ok(!Object.hasOwn(fields, forbidden), name);
    }
  }
  assert.equal(WIRE_SCHEMAS.CreatorLaunchRequest?.properties?.status?.const, "frontier-pending (F6/F8/F9)");
});
