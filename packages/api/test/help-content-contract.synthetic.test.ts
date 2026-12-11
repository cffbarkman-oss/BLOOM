import assert from "node:assert/strict";
import { test } from "node:test";
import { matchRoute, ROUTES, WIRE_ROUTES, LIMIT_POLICY_V1 } from "../src/index.js";

const base = "/v1/help-content";

test("help content route contracts pin static precedence and role boundaries", () => {
  assert.equal(matchRoute("GET", base + "/search")?.route.path, base + "/search");
  assert.equal(matchRoute("GET", base + "/editor")?.route.path, base + "/editor");
  assert.equal(matchRoute("GET", base + "/editor/discovery")?.route.path, base + "/editor/:slug");
  assert.equal(matchRoute("GET", base + "/discovery")?.route.path, base + "/:slug");
  const declared = ROUTES.filter(route => route.path.startsWith(base));
  assert.equal(declared.length, 10);
  for (const route of declared) {
    assert.equal(route.auth, "key");
    assert.ok(WIRE_ROUTES[route.path]?.response);
    assert.deepEqual(route.rateLimit, LIMIT_POLICY_V1.routes[route.method + " " + route.path]);
    if (route.method === "POST") {
      assert.ok(WIRE_ROUTES[route.path]?.body);
      assert.equal(route.idempotencyRequired, undefined);
    }
  }
  const scopes = declared.map(route => [route.path.slice(base.length), Reflect.get(route, "helpContentScope")]);
  assert.deepEqual(scopes, [
    ["", "read+help-reader"], ["/search", "read+help-reader"], ["/:slug", "read+help-reader"],
    ["/editor", "read+help-editor"], ["/editor/:slug", "read+help-editor"],
    ["/create", "read+help-author"], ["/:slug/update", "read+help-author"],
    ["/:slug/review", "read+help-author"], ["/:slug/publish", "read+help-reviewer"], ["/:slug/delete", "read+help-author"],
  ]);
  assert.deepEqual(declared.filter(route => route.complianceTag === "publication").map(route => route.path.slice(base.length)),
    ["", "/search", "/:slug", "/editor", "/editor/:slug", "/:slug/publish"]);
  assert.deepEqual(declared.filter(route => route.complianceTag === "effectful").map(route => route.path.slice(base.length)),
    ["/create", "/:slug/update", "/:slug/review", "/:slug/delete"]);
});
