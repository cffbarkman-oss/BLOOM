import assert from "node:assert/strict";
import { test } from "node:test";
import { ROUTES, WIRE_ROUTES } from "../src/index.js";

const fixture = { synthetic: true, base: "/v1/webhooks/subscriptions" };
test("webhook management routes are read-scope authenticated and declare closed wire contracts", () => {
  const expected = [
    ["GET", "", false], ["POST", "/create", true], ["GET", "/:subscriptionId", false],
    ["POST", "/:subscriptionId/update", true], ["POST", "/:subscriptionId/delete", true], ["GET", "/:subscriptionId/deliveries", false],
  ] as const;
  for (const [method, suffix, write] of expected) {
    const path = fixture.base + suffix;
    const route = ROUTES.find(item => item.method === method && item.path === path);
    assert.ok(route, path);
    assert.equal(route.auth, "key");
    assert.equal(route.webhookScope, write ? "read+webhook-write" : "read");
    assert.equal(route.complianceTag, write ? "effectful" : "publication");
    assert.equal(route.rateLimit.max, write ? 20 : 120);
    assert.ok(WIRE_ROUTES[path]?.response, path);
    assert.equal(WIRE_ROUTES[path]?.body !== undefined, suffix === "/create" || suffix === "/:subscriptionId/update");
  }
});
