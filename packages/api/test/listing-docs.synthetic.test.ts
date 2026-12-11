import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { LISTING_ROUTES, ROUTES, WIRE_ROUTES } from "../src/index.js";

test("listing route registry has exclusive grants and closed mutation inputs", () => {
  const surfaces = JSON.parse(readFileSync(new URL("../../../../docs/surfaces.json", import.meta.url), "utf8")).routes;
  assert.equal(LISTING_ROUTES.length, 9);
  assert.deepEqual(ROUTES.filter(row => row.listingScope !== undefined), LISTING_ROUTES);
  for (const route of LISTING_ROUTES) {
    const publicNotice = route.listingScope === "public-notice";
    assert.equal(route.auth, publicNotice ? "none" : "key");
    assert.equal(route.idempotencyRequired === true, route.method === "POST");
    assert.equal(surfaces[route.path].scope, route.listingScope);
    assert.equal(surfaces[route.path].whenUnconfigured.status, 501);
    assert.ok(WIRE_ROUTES[route.path]?.response);
    if (route.method === "POST") assert.equal(WIRE_ROUTES[route.path]?.response?.$ref, "#/components/schemas/ListingMutationReceipt");
  }
  assert.equal(LISTING_ROUTES.find(route => route.path.endsWith("/decide"))?.listingScope, "admin+listing-reviewer");
  assert.equal(LISTING_ROUTES.find(route => route.path.endsWith("/appeal-decision"))?.listingScope, "admin+listing-independent-reviewer");
  assert.deepEqual(WIRE_ROUTES["/v1/listing/requests/:requestId/decide"]?.body,
    { type: "object", properties: {}, required: [], additionalProperties: false });
});
