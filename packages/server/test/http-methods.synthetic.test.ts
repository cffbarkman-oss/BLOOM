import assert from "node:assert/strict";
import { test } from "node:test";
import { ROUTES } from "@bark/api";
import { resolveHttpMethod } from "../src/http-methods.js";

test("canonical method resolution: all registered routes", () => {
  for (const route of ROUTES) {
    const pathname = route.path.replace(/:[A-Za-z][A-Za-z0-9]*/g, "synthetic-id");
    const expected = ROUTES.filter(candidate => candidate.path === route.path)
      .map(candidate => candidate.method).sort();
    const label = route.method + " " + route.path;
    assert.equal(resolveHttpMethod(route.method, pathname).match?.route, route, label);
    assert.deepEqual([...resolveHttpMethod(route.method, pathname).allow].sort(), expected, label);
    for (const method of ["HEAD", "PUT", "DELETE", "PATCH", "OPTIONS", undefined]) {
      const denied = resolveHttpMethod(method, pathname);
      assert.equal(denied.match, null, label);
      assert.deepEqual([...denied.allow].sort(), expected, label);
    }
  }
});

test("static paths take precedence over less-specific parameter matches across methods", () => {
  for (const path of ["/social/rooms/create", "/social/rooms/reports/send", "/social/dm/reports/send"]) {
    assert.deepEqual(resolveHttpMethod("GET", path), { match: null, allow: ["POST"] });
    assert.deepEqual(resolveHttpMethod("POST", path).allow, ["POST"]);
    assert.equal(resolveHttpMethod("POST", path).match?.route.path, path);
  }
  const match = resolveHttpMethod("GET", "/tokens/search");
  assert.equal(match.match?.route.path, "/tokens/search");
  assert.deepEqual(match.allow, ["GET"]);
});

test("unknown paths and invalid params: canonical validation", () => {
  assert.deepEqual(resolveHttpMethod("GET", "/synthetic-absent-path"), { match: null, allow: [] });
  assert.deepEqual(resolveHttpMethod("POST", "/synthetic-absent-path"), { match: null, allow: [] });
  const valid = resolveHttpMethod("GET", "/tokens/synthetic%20id");
  assert.deepEqual(valid.match?.params, { mint: "synthetic id" });
  assert.equal(valid.match?.invalidParams, undefined);
  const invalid = resolveHttpMethod("GET", "/tokens/%");
  assert.equal(invalid.match?.invalidParams, true);
  assert.deepEqual(invalid.allow, ["GET"]);
});
