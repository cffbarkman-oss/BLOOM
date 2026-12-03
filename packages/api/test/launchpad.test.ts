import assert from "node:assert/strict";
import { test } from "node:test";
import { IDEMPOTENCY_KEY_HEADER, LAUNCHPAD_ROUTES, matchRoute } from "../src/index.js";

test("launchpad contract declares nine key-gated routes with distinct grants and idempotency policy", () => {
  assert.equal(LAUNCHPAD_ROUTES.length, 9);
  assert.equal(IDEMPOTENCY_KEY_HEADER, "Idempotency-Key");
  for (const route of LAUNCHPAD_ROUTES) {
    assert.equal(route.auth, "key");
    assert.equal(route.method === "POST", route.idempotencyRequired === true);
    assert.equal(matchRoute(route.method, route.path.replace(":projectId", "synthetic-project"))?.route, route);
    if (route.method === "GET") assert.equal(route.launchpadScope, "launchpad:read");
  }
  assert.deepEqual(LAUNCHPAD_ROUTES.filter(r => r.method === "POST").map(r => r.launchpadScope),
    ["launchpad:draft", "launchpad:consent", "launchpad:claim"]);
  assert.equal(matchRoute("GET", "/launchpad/projects/%FF")?.invalidParams, true);
  assert.equal(matchRoute("GET", "/orders/synthetic-order")?.route.launchpadScope, undefined);
});
