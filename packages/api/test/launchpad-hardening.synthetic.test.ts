import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import fc from "fast-check";
import {
  IDEMPOTENCY_KEY_HEADER, LAUNCHPAD_MODES, LAUNCHPAD_ROUTES, ROUTES, WIRE_ROUTES,
  WIRE_SCHEMAS, matchRoute, type LaunchpadScope, type Method,
} from "../src/index.js";
import { launchpadEvidence } from "../src/wire-launchpad.js";
import { obj, str, bool, int, array, nullable, union, literal, choices, page, query, ref,
  decimal, positiveDecimal, type WireSchema } from "../src/wire-schema.js";

// Independently enumerate the contract, rather than deriving the expected scope from the route.
const routeRows = [
  ["POST", "/launchpad/projects", "launchpad:draft", true, "LaunchpadDraft"],
  ["GET", "/launchpad/projects/:projectId", "launchpad:read", false, "LaunchpadDraft"],
  ["GET", "/launchpad/projects/:projectId/quote", "launchpad:read", false, "LaunchpadQuote"],
  ["GET", "/launchpad/projects/:projectId/lifecycle", "launchpad:read", false, "LaunchpadLifecycle"],
  ["GET", "/launchpad/discovery", "launchpad:read", false, "LaunchpadDiscovery"],
  ["GET", "/launchpad/projects/:projectId/claim-status", "launchpad:read", false, "LaunchpadClaimStatus"],
  ["GET", "/launchpad/projects/:projectId/receipts", "launchpad:read", false, "LaunchpadReceipts"],
  ["POST", "/launchpad/projects/:projectId/consent", "launchpad:consent", true, null],
  ["POST", "/launchpad/projects/:projectId/claims", "launchpad:claim", true, null],
] as const satisfies readonly (readonly [Method, string, LaunchpadScope, boolean, string | null])[];

interface Operation {
  security: Record<string, unknown>[];
  "x-required-scopes": string[];
  "x-surface": { status: string };
  parameters: { name: string; in: string; required: boolean; schema: WireSchema }[];
  responses: Record<string, { content: { "application/json": { schema: WireSchema } } }>;
}

test("every launchpad path has exactly its declared scope, mode, request policy and result contract", () => {
  const openapi = JSON.parse(readFileSync(new URL("../../../../docs/openapi.json", import.meta.url), "utf8")) as {
    paths: Record<string, Record<string, Operation>>;
  };
  const routePaths = routeRows.map(([, path]) => path).sort();
  assert.deepEqual(LAUNCHPAD_ROUTES.map(route => route.path).sort(), routePaths);
  assert.deepEqual(ROUTES.filter(route => route.path.startsWith("/launchpad/")).map(route => route.path).sort(), routePaths);
  assert.deepEqual(Object.keys(WIRE_ROUTES).filter(path => path.startsWith("/launchpad/")).sort(), routePaths);
  assert.deepEqual(Object.keys(openapi.paths).filter(path => path.startsWith("/launchpad/")).sort(),
    routePaths.map(path => path.replace(":projectId", "{projectId}")).sort());

  for (const [method, path, scope, idempotency, result] of routeRows) {
    const concretePath = path.replace(":projectId", "synthetic-project");
    const route = matchRoute(method, concretePath)?.route;
    assert.ok(route, path);
    assert.equal(route.path, path);
    assert.equal(route.auth, "key", path);
    assert.equal(route.launchpadScope, scope, path);
    assert.equal(route.requiredScope, undefined, path);
    assert.equal(route.marketScope, undefined, path);
    assert.equal(route.intelScope, undefined, path);
    assert.equal(route.socialScope, undefined, path);
    assert.equal(route.idempotencyRequired === true, idempotency, path);
    assert.equal(matchRoute(method === "GET" ? "POST" : "GET", concretePath), null, path);

    const wire = WIRE_ROUTES[path]!;
    assert.deepEqual(wire.query?.mode, { schema: { type: "string", enum: ["paper", "demo", "live", "event"] }, required: true }, path);
    assert.deepEqual(wire.response, result === null ? undefined : ref(result), path);
    assert.equal(wire.body !== undefined, method === "POST", path);
    assert.equal(wire.bodyOptional === true, result === null, path);

    const op = openapi.paths[path.replace(":projectId", "{projectId}")]?.[method.toLowerCase()];
    assert.ok(op, path);
    assert.deepEqual(op["x-required-scopes"], [scope], path);
    assert.deepEqual(op.security, [{ ["bark-" + scope.replace(":", "-")]: [] }], path);
    assert.equal(op["x-surface"].status, result === null ? "frontier-pending" : "scaffold", path);
    assert.deepEqual(op.parameters.filter(param => param.in === "query" && param.name === "mode"),
      [{ name: "mode", in: "query", required: true, schema: wire.query?.mode?.schema }], path);
    const idemParams = op.parameters.filter(param => param.in === "header" && param.name === IDEMPOTENCY_KEY_HEADER);
    assert.equal(idemParams.length, Number(idempotency), path);
    if (idempotency) assert.equal(idemParams[0]?.required, true, path);
    const successes = Object.keys(op.responses).filter(code => code.startsWith("2"));
    if (result === null) {
      assert.deepEqual(successes, [], path);
      assert.deepEqual(op.responses["501"]?.content["application/json"].schema, ref("FrontierPendingResponse"), path);
    } else {
      const status = method === "POST" ? "201" : "200";
      assert.deepEqual(successes, [status], path);
      assert.deepEqual(op.responses[status]?.content["application/json"].schema, ref(result), path);
    }
  }
  assert.deepEqual(LAUNCHPAD_MODES, ["paper", "demo", "live", "event"]);
  assert.deepEqual(WIRE_SCHEMAS.FrontierPendingResponse, obj({
    error: obj({ code: literal("frontier-pending"), message: str, requestId: str }),
    mode: choices("paper", "demo", "live", "event"),
  }));
});

test("launchpad matching round-trips bounded Unicode project names and suffixes", () => {
  const parameterRoutes = routeRows.filter(([, path]) => path.includes(":projectId"));
  fc.assert(fc.property(
    fc.constantFrom(...parameterRoutes),
    fc.string({ unit: "grapheme", minLength: 1, maxLength: 24 }),
    ([method, path, scope], value) => {
      const routeMatch = matchRoute(method, path.replace(":projectId", encodeURIComponent(value)));
      assert.equal(routeMatch?.invalidParams, undefined);
      assert.equal(routeMatch?.route.path, path);
      assert.equal(routeMatch?.route.launchpadScope, scope);
      assert.deepEqual(routeMatch?.params, { projectId: value });
    }), { seed: 4901, numRuns: 250 });
});

test("confusable project labels remain distinct opaque positions, not normalized identities", () => {
  const ids = ["sample-A", "sample-Α", "sample-А", "sample-é", "sample-e\u0301"];
  const matched = ids.map(id => matchRoute("GET", "/launchpad/projects/" + encodeURIComponent(id))?.params.projectId);
  assert.deepEqual(matched, ids);
  assert.equal(new Set(matched).size, ids.length);
});

test("wire schema constructors retain all required fields and close object shapes by default", () => {
  fc.assert(fc.property(
    fc.uniqueArray(fc.stringMatching(/^[a-z]{1,12}$/), { maxLength: 12 }),
    fc.array(fc.boolean(), { maxLength: 12 }),
    fc.constantFrom(str, bool, int),
    (fields, optionalFlags, value) => {
      const properties = Object.fromEntries(fields.map(field => [field, value]));
      const optional = fields.filter((_, index) => optionalFlags[index]);
      const required = fields.filter((_, index) => !optionalFlags[index]);
      assert.deepEqual(obj(properties, optional), { type: "object", properties, required, additionalProperties: false });
      assert.deepEqual(obj(properties, optional, value), { type: "object", properties, required, additionalProperties: value });
      assert.deepEqual(array(value), { type: "array", items: value });
      assert.deepEqual(nullable(value), { anyOf: [value, { type: "null" }] });
      assert.deepEqual(union(value, literal(null)), { oneOf: [value, { const: null }] });
      assert.deepEqual(page(value), obj({ items: array(value), nextCursor: str }, ["nextCursor"]));
      assert.deepEqual(query(value), { schema: value });
      assert.deepEqual(query(value, true), { schema: value, required: true });
      assert.deepEqual(choices(...fields), { type: "string", enum: fields });
    }), { seed: 4902, numRuns: 250 });
});

test("launchpad evidence variants preserve null missing observations and typed recorded values", () => {
  fc.assert(fc.property(
    fc.oneof(fc.constant(str), fc.constant(int), fc.constant(bool), fc.string().map(literal)),
    value => {
      const schema = launchpadEvidence(value);
      assert.equal(schema.oneOf?.length, 3);
      const [unknown, unavailable, observed] = schema.oneOf!;
      for (const variant of schema.oneOf!) {
        assert.equal(variant.type, "object");
        assert.equal(variant.additionalProperties, false);
        assert.deepEqual(variant.required?.slice().sort(), ["coverage", "observedAt", "source", "state", "value"]);
      }
      assert.deepEqual(unknown?.properties, {
        state: { const: "unknown" }, value: { type: "null" }, source: { type: "null" },
        observedAt: { type: "null" }, coverage: { const: "unknown" },
      });
      assert.deepEqual(unavailable?.properties, {
        state: { const: "unavailable" }, value: { type: "null" }, source: { anyOf: [str, { type: "null" }] },
        observedAt: { anyOf: [str, { type: "null" }] }, coverage: { const: "unknown" },
      });
      assert.deepEqual(observed?.properties, {
        state: { const: "observed" }, value, source: str, observedAt: str,
        coverage: { type: "string", enum: ["unknown", "observed", "partial", "truncated"] },
      });
    }), { seed: 4903, numRuns: 250 });
});

test("wire base-unit strings preserve exact integers and draft supply accepts only positive decimal spelling", () => {
  const amountPattern = new RegExp(decimal.pattern);
  const supplyPattern = new RegExp(positiveDecimal.pattern);
  const signedUnits = WIRE_SCHEMAS.LaunchpadAmount?.properties?.units;
  const draftUnits = WIRE_SCHEMAS.LaunchpadDraftRequest?.properties?.fixedSupply?.properties?.units;
  assert.equal(signedUnits?.type, "string");
  assert.equal(signedUnits?.pattern, decimal.pattern);
  assert.equal(draftUnits?.type, "string");
  assert.equal(draftUnits?.pattern, positiveDecimal.pattern);
  fc.assert(fc.property(fc.bigInt({ min: -(1n << 127n), max: (1n << 127n) - 1n }), units => {
    const spelling = units.toString();
    assert.equal(amountPattern.test(spelling), true);
    assert.equal(supplyPattern.test(spelling), units > 0n);
    assert.equal(BigInt(spelling), units);
    assert.equal(amountPattern.test(`${spelling}.5`), false);
    assert.equal(amountPattern.test(` ${spelling}`), false);
  }), { seed: 4904, numRuns: 250 });
});
