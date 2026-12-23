import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ROUTES, WIRE_ROUTES, WIRE_SCHEMAS } from "@bark/api";
import { breakingChanges, contractDigest } from "./openapi-compat.mjs";
import { generateOpenAPI } from "./openapi.mjs";

// Synthetic contract: no route, scope grant or schema below describes a deployed service.
const ref = name => ({ $ref: "#/components/schemas/" + name });
const text = () => ({ type: "string" });
const object = (properties, required = Object.keys(properties)) => ({ type: "object", properties, required, additionalProperties: false });
const rateLimit = () => ({ windowSeconds: 60, max: 5 });
const route = (extra = {}) => ({ method: "GET", path: "/things/:thingId", auth: "key", rateLimit: rateLimit(), description: "read a synthetic thing", ...extra });
const legacy = () => ({ cli: null, why: "synthetic" });
const configured = (method, scope, idempotencyRequired = false) => ({ cli: null, why: "synthetic", method, scope, idempotencyRequired,
  status: "requires-configuration", whenUnconfigured: { status: 501, code: "not_implemented" }, evidenceShape: "synthetic" });
const schemas = () => ({
  ApiError: object({ error: object({ code: text(), message: text() }) }),
  FrontierPendingResponse: object({ code: { const: "frontier-pending" } }),
  NotImplemented: object({ code: { const: "not_implemented" } }),
  Thing: object({ id: text(), parent: { anyOf: [ref("Thing"), { type: "null" }] }, tags: { type: "array", items: text() } }, ["id"]),
});
/** One route per shape the generator treats differently. */
const contract = () => ({
  routes: [
    route({ method: "GET", path: "/health", auth: "none", description: "read synthetic liveness" }),
    route(),
    route({ method: "GET", path: "/watch", watchlistScope: "read", description: "list synthetic watches" }),
    route({ method: "POST", path: "/watch/:watchlistId", watchlistScope: "read+watchlist-write", idempotencyRequired: true, description: "write a synthetic watch" }),
    route({ method: "POST", path: "/launch/:projectId/claims", launchpadScope: "launchpad:claim", idempotencyRequired: true, description: "claim (frontier pending)" }),
  ],
  wire: {
    "/health": { response: ref("Thing") },
    "/things/:thingId": { response: ref("Thing"), query: { limit: { schema: { type: "integer", minimum: 1 } }, asset: { schema: text(), required: true } } },
    "/watch": { response: { type: "array", items: ref("Thing") } },
    "/watch/:watchlistId": { response: ref("Thing"), body: ref("Thing"), bodyOptional: true },
    "/launch/:projectId/claims": { body: object({ note: text() }) },
  },
  schemas: schemas(),
  surfaces: {
    "/health": legacy(),
    "/things/:thingId": legacy(),
    "/watch": configured("GET", "read"),
    "/watch/:watchlistId": configured("POST", "read+watchlist-write", true),
    "/launch/:projectId/claims": { cli: null, why: "synthetic", method: "POST", scope: "launchpad:claim", idempotencyRequired: true, status: "frontier-pending", evidenceShape: "synthetic" },
  },
  version: "0.0.1",
});
const generate = ({ routes, wire, schemas: components, surfaces, version }) => generateOpenAPI(routes, wire, components, surfaces, version);
const bytes = input => JSON.stringify(generate(input), null, 2);
/** The one-route contract that every refusal case below breaks in exactly one way. */
const single = (routeExtra = {}, wireExtra = {}, surface = legacy()) => {
  const only = route(routeExtra);
  return { routes: [only], wire: { [only.path]: { response: ref("Thing"), ...wireExtra } }, schemas: schemas(), surfaces: { [only.path]: surface }, version: "0.0.1" };
};
const withThing = thing => ({ ...single(), schemas: { ...schemas(), Thing: thing } });
const refuses = (input, message) => assert.throws(() => generate(input), error => {
  assert.equal(error.constructor, Error, "an unplanned " + error.constructor.name + ": " + error.message);
  assert.match(error.message, message);
  return true;
});
const reversed = value => Object.fromEntries(Object.entries(value).reverse());
const frozen = value => {
  if (value !== null && typeof value === "object") Object.values(Object.freeze(value)).forEach(frozen);
  return value;
};

test("the real tables still produce the committed contract byte for byte", () => {
  const surfaces = JSON.parse(readFileSync(new URL("../docs/surfaces.json", import.meta.url), "utf8")).routes;
  const { version } = JSON.parse(readFileSync(new URL("../packages/api/package.json", import.meta.url), "utf8"));
  const rendered = JSON.stringify(generateOpenAPI(ROUTES, WIRE_ROUTES, WIRE_SCHEMAS, surfaces, version), null, 2) + "\n";
  // A plain comparison: a diff of two documents this size would hang the reporter.
  assert.ok(rendered === readFileSync(new URL("../docs/openapi.json", import.meta.url), "utf8"), "docs/openapi.json differs from the generated contract");
});

test("repeated runs on fresh or frozen input give identical bytes", () => {
  const expected = bytes(contract());
  assert.equal(bytes(contract()), expected);
  assert.equal(bytes(frozen(contract())), expected);
});

test("lookup map order and route key order never reach the output", () => {
  const input = contract();
  const shuffled = { ...input, wire: reversed(input.wire), surfaces: reversed(input.surfaces),
    routes: input.routes.map(item => reversed({ ...item, rateLimit: reversed(item.rateLimit) })) };
  assert.notEqual(JSON.stringify(shuffled), JSON.stringify(input));
  assert.equal(bytes(shuffled), bytes(contract()));
});

test("routes and schemas keep their declared order, and reordering them changes nothing else", () => {
  const input = contract();
  const declared = generate(input);
  assert.deepEqual(Object.keys(declared.paths), ["/health", "/things/{thingId}", "/watch", "/watch/{watchlistId}", "/launch/{projectId}/claims"]);
  assert.deepEqual(Object.keys(declared.components.schemas), ["ApiError", "FrontierPendingResponse", "NotImplemented", "Thing"]);
  for (let turn = 1; turn < input.routes.length; turn += 1) {
    const routes = [...input.routes.slice(turn), ...input.routes.slice(0, turn)];
    const moved = generate({ ...input, routes, schemas: reversed(input.schemas) });
    assert.deepEqual(Object.keys(moved.paths), routes.map(item => item.path.replace(/:(\w+)/g, "{$1}")));
    assert.equal(contractDigest(moved), contractDigest(declared));
  }
});

test("the document is detached from the tables it was built from", () => {
  const input = contract();
  const document = generate(input);
  document.components.schemas.Thing.properties.id.type = "number";
  document.paths["/watch"].get["x-surface"].status = "edited";
  document.paths["/things/{thingId}"].get["x-rate-limit"].max = 0;
  assert.deepEqual(input, contract());
});

test("each scope maps to its own bearer scheme and grants", () => {
  const cases = [
    [{}, legacy(), ["read"]],
    [{ requiredScope: "admin" }, legacy(), ["admin"]],
    [{ marketScope: "admin" }, configured("GET", "admin"), ["admin"]],
    [{ r1Scope: "read" }, configured("GET", "read"), ["read", "launchpad:read"]],
    [{ socialScope: "read" }, configured("GET", "read"), ["read", "social:principal"]],
    [{ socialScope: "read+social-write" }, configured("GET", "read+social-write"), ["read", "social:principal", "social:write"]],
    [{ watchlistScope: "read+watchlist-write" }, configured("GET", "read+watchlist-write"), ["read", "watchlist:principal", "watchlist:write"]],
    [{ listingScope: "admin+listing-reviewer" }, configured("GET", "admin+listing-reviewer"), ["admin", "listing:principal", "listing:reviewer"]],
    [{ privacyScope: "admin+privacy-run" }, configured("GET", "admin+privacy-run"), ["admin", "privacy:principal", "privacy:review", "privacy:run"]],
    [{ helpContentScope: "read+help-author" }, configured("GET", "read+help-author"), ["read", "help:principal", "help:author"]],
  ];
  for (const [scope, surface, grants] of cases) {
    const document = generate(single(scope, {}, surface));
    const operation = document.paths["/things/{thingId}"].get;
    const names = grants.map(grant => "bark-" + grant.replaceAll(":", "-"));
    assert.deepEqual(operation["x-required-scopes"], grants);
    assert.deepEqual(operation.security, [Object.fromEntries(names.map(name => [name, []]))]);
    assert.deepEqual(Object.keys(document.components.securitySchemes), names);
    assert.ok(Object.values(document.components.securitySchemes).every(scheme => scheme.type === "http" && scheme.scheme === "bearer"));
    assert.ok(operation.responses["401"]);
  }
  const open = generate(single({ auth: "none", marketScope: "public" }, {}, configured("GET", "public")));
  const operation = open.paths["/things/{thingId}"].get;
  assert.deepEqual([operation.security, operation["x-required-scopes"], open.components.securitySchemes], [[], [], {}]);
  assert.equal(operation.responses["401"], undefined);
  // An unscoped POST needs trade authority, never the weaker read grant.
  assert.deepEqual(generate(single({ method: "POST" })).paths["/things/{thingId}"].post["x-required-scopes"], ["trade"]);
});

test("the idempotency header is attached exactly where a route demands it", () => {
  const { paths } = generate(contract());
  const headers = operation => operation.parameters.filter(parameter => parameter.in === "header");
  for (const operation of [paths["/watch/{watchlistId}"].post, paths["/launch/{projectId}/claims"].post]) {
    assert.deepEqual(headers(operation), [{ name: "Idempotency-Key", in: "header", required: true,
      schema: { type: "string", minLength: 1, maxLength: 128, pattern: "^[!-+\\x2D-~]+$" } }]);
    assert.ok(operation.responses["409"]);
  }
  for (const operation of [paths["/health"].get, paths["/things/{thingId}"].get, paths["/watch"].get]) {
    assert.deepEqual(headers(operation), []);
    assert.equal(operation.responses["409"], undefined);
  }
});

test("query, body and frontier shapes reach the operation unchanged", () => {
  const { paths } = generate(contract());
  assert.deepEqual(paths["/things/{thingId}"].get.parameters, [
    { name: "thingId", in: "path", required: true, schema: { type: "string", minLength: 1 } },
    { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1 } },
    { name: "asset", in: "query", required: true, schema: { type: "string" } },
  ]);
  assert.deepEqual(paths["/watch/{watchlistId}"].post.requestBody, { required: false, content: { "application/json": { schema: ref("Thing") } } });
  const claim = paths["/launch/{projectId}/claims"].post;
  assert.equal(claim["x-client"], "frontier-pending");
  assert.deepEqual(Object.keys(claim.responses).filter(status => /^2/.test(status)), []);
  assert.deepEqual(claim.responses["501"].content["application/json"].schema, ref("FrontierPendingResponse"));
});

test("every reference in the output resolves to a component", () => {
  const document = generate(contract());
  const targets = [...JSON.stringify(document).matchAll(/"\$ref":"([^"]*)"/g)].map(match => match[1]);
  assert.ok(targets.length > 20);
  for (const target of targets) {
    assert.match(target, /^#\/components\/schemas\/\w+$/);
    assert.ok(Object.hasOwn(document.components.schemas, target.split("/").at(-1)), target);
  }
});

test("a reference that cannot be followed is refused wherever it sits", () => {
  const missing = /unresolved schema reference: "#\/components\/schemas\/Gone"/;
  const gone = ref("Gone");
  refuses(single({}, { response: gone }), missing);
  refuses(single({ method: "POST" }, { body: gone }), missing);
  refuses(single({}, { query: { asset: { schema: gone } } }), missing);
  for (const nested of [{ type: "array", items: gone }, { oneOf: [text(), gone] }, { anyOf: [gone] }, object({ deep: gone }), { type: "object", additionalProperties: gone }])
    refuses(withThing(nested), missing);
  for (const target of ["Thing", "#/components/schemas/", "#/components/schemas/toString", "https://example.invalid/schema", "#/components/securitySchemes/bark-read", 7, null])
    refuses(single({}, { response: { $ref: target } }), /unresolved schema reference/);
  for (const name of ["ApiError", "Thing"]) {
    const input = single();
    delete input.schemas[name];
    refuses(input, new RegExp('unresolved schema reference: "#/components/schemas/' + name + '"'));
  }
});

test("a property that happens to be called $ref is data, not a reference", () => {
  const document = generate(withThing(object({ $ref: text() })));
  assert.deepEqual(document.components.schemas.Thing.properties, { $ref: { type: "string" } });
});

test("references that would blind the compatibility gate are refused", () => {
  // Why: openapi-compat.mjs follows one hop, so this narrowing behind an alias reads as compatible.
  const aliased = type => ({ openapi: "3.1.0", paths: { "/a": { get: { responses: { 200: { content: { "application/json": { schema: ref("Alias") } } } } } } },
    components: { schemas: { Alias: ref("Target"), Target: { type } } } });
  assert.deepEqual(breakingChanges(aliased("string"), aliased("number")), []);
  refuses({ ...single(), schemas: { ...schemas(), Alias: ref("Thing") } }, /schema is only an alias: Alias/);
  refuses({ ...single(), schemas: { ...schemas(), Loop: ref("Loop") } }, /schema is only an alias: Loop/);
  refuses(single({}, { response: { ...ref("Thing"), minLength: 4 } }), /schema reference has sibling keywords/);
});

test("unknown auth modes and scope values are refused, never weakened", () => {
  for (const auth of ["Key", "", "none ", undefined, null, true]) refuses(single({ auth }), /unknown auth mode/);
  refuses(single({ requiredScope: "admn" }), /unknown requiredScope admn: GET \/things\/:thingId/);
  refuses(single({ watchlistScope: "read+watchlist-wriet" }, {}, configured("GET", "read+watchlist-wriet")), /unknown watchlistScope/);
  refuses(single({ supportScope: "read" }, {}, configured("GET", "read")), /unknown supportScope/);
  refuses(single({ r1Scope: null }), /unknown r1Scope null/);
  refuses(single({ vaultScope: "admin" }), /unknown route field vaultScope/);
  refuses(single({ marketScope: "admin", requiredScope: "admin" }, {}, configured("GET", "admin")), /more than one route scope \(requiredScope, marketScope\)/);
});

test("a public route cannot carry a grant and a keyed route cannot be public", () => {
  refuses(single({ auth: "none", requiredScope: "admin" }), /auth mode disagrees with requiredScope/);
  refuses(single({ auth: "none", socialScope: "read" }, {}, configured("GET", "read")), /auth mode disagrees with socialScope/);
  refuses(single({ marketScope: "public" }, {}, configured("GET", "public")), /auth mode disagrees with marketScope/);
  refuses(single({ listingScope: "public-notice" }, {}, configured("GET", "public-notice")), /auth mode disagrees with listingScope/);
});

test("surface metadata must agree with the route policy in both directions", () => {
  const agreed = configured("GET", "read");
  for (const change of [{ method: "POST" }, { scope: "admin" }, { idempotencyRequired: true }, { status: "scaffold" }, { whenUnconfigured: { status: 200, code: "ok" } }])
    refuses(single({ socialScope: "read" }, {}, { ...agreed, ...change }), /surface metadata disagrees with route policy/);
  for (const claim of [{ scope: "admin" }, { method: "GET" }, { status: "frontier-pending" }, { idempotencyRequired: false }, { whenUnconfigured: { status: 501, code: "not_implemented" } }])
    refuses(single({}, {}, { ...legacy(), ...claim }), /surface metadata disagrees with route policy/);
});

test("duplicate, colliding and unmatched routes are refused", () => {
  const pair = (first, second) => {
    const [a, b] = [single(first), single(second)];
    return { ...a, routes: [...a.routes, ...b.routes], wire: { ...a.wire, ...b.wire }, surfaces: { ...a.surfaces, ...b.surfaces } };
  };
  refuses(pair({}, {}), /missing or duplicate wire\/surface entry: \/things\/:thingId/);
  refuses(pair({}, { method: "POST" }), /missing or duplicate wire\/surface entry/);
  refuses(pair({ path: "/a/:x" }, { path: "/a/:y" }), /ambiguous path template: \/a\/\{\}/);
  refuses(pair({ path: "/a-b" }, { path: "/a/b" }), /duplicate OpenAPI operation IDs: getAB$/);
  refuses(pair({ path: "/a/:x" }, { path: "/a/by-x" }), /duplicate OpenAPI operation IDs/);
  assert.equal(Object.keys(generate(pair({ path: "/a/:x" }, { path: "/a/b" })).paths).length, 2);
  refuses({ ...single(), wire: {} }, /missing or duplicate wire\/surface entry/);
  refuses({ ...single(), surfaces: {} }, /missing or duplicate wire\/surface entry/);
  for (const map of ["wire", "surfaces"]) {
    const input = single();
    input[map]["/ghost"] = input[map]["/things/:thingId"];
    refuses(input, /wire\/surface entry has no route: \/ghost/);
  }
});

test("malformed routes are refused before anything is emitted", () => {
  // The brace form used to overwrite the route it collides with, without any error.
  for (const path of ["/a/{x}", "/a/:x_y", "/a//b", "/a/", "a", "", "/", "/a b", "/a/:", "/a?b", "constructor", "/__proto__", undefined])
    refuses(single({ path }), /malformed route path/);
  refuses(single({ path: "/a/:x/b/:x" }), /repeated path parameter/);
  for (const method of ["FETCH", "get", "DELETE", undefined]) refuses(single({ method }), /unknown route method/);
  for (const responseType of ["xml", "constructor", null]) refuses(single({ responseType }), /unknown response type/);
  for (const idempotencyRequired of [false, "true", 1]) refuses(single({ idempotencyRequired }), /idempotencyRequired is not true or absent/);
  refuses(single({ complianceTag: "effectfull" }), /unknown compliance tag/);
  refuses(single({ idempotencyRequird: true }), /unknown route field idempotencyRequird/);
  for (const description of ["", undefined]) refuses(single({ description }), /missing route description/);
  refuses(single({ rateLimit: undefined }), /missing rate limit/);
  refuses(single({ rateLimit: { ...rateLimit(), burst: 9 } }), /unknown rate limit field burst/);
  for (const max of [0, -1, 1.5, "5", NaN, Infinity, undefined]) refuses(single({ rateLimit: { windowSeconds: 60, max } }), /not two positive integers/);
  refuses({ ...single(), routes: [null] }, /route is not an object/);
  for (const version of ["", undefined, 1]) refuses({ ...single(), version }, /API version/);
});

test("malformed wire entries are refused, not silently dropped", () => {
  refuses(single({}, { response: undefined }), /incorrect success contract/);
  refuses(single({}, { response: "Thing" }), /schema is not an object/);
  refuses({ ...single(), wire: { "/things/:thingId": "Thing" } }, /wire or surface entry is not an object/);
  refuses(single({}, {}, []), /wire or surface entry is not an object/);
  refuses(single({}, { querry: {} }), /unknown wire field querry/);
  refuses(single({}, { body: ref("Thing") }), /GET route declares a request body/);
  // A falsy body used to vanish, so the route was published without one.
  refuses(single({ method: "POST" }, { body: null }), /schema is not an object at POST \/things\/:thingId body/);
  refuses(single({ method: "POST" }, { bodyOptional: true }), /bodyOptional is not true beside a body/);
  refuses(single({}, { query: [] }), /query is not an object/);
  refuses(single({}, { query: { asset: {} } }), /query parameter has no schema: GET \/things\/:thingId query asset/);
  refuses(single({}, { query: { asset: { schema: text(), required: "yes" } } }), /query required is not true or absent/);
  refuses(single({}, { query: { asset: { schema: text(), requierd: true } } }), /unknown query field requierd/);
});

test("malformed schemas are refused with their location", () => {
  refuses(withThing(object({ id: { type: "strnig" } })), /unknown schema type at schema Thing\.id/);
  refuses(withThing(object({ id: { type: "string", minLenght: 1 } })), /unknown schema keyword minLenght: schema Thing\.id/);
  refuses(withThing({ type: "array" }), /array schema has no items/);
  refuses(withThing(object({ id: text() }, ["ghost"])), /undeclared or repeated property at schema Thing/);
  refuses(withThing(object({ id: text() }, ["id", "id"])), /undeclared or repeated property/);
  refuses(withThing({ type: "object", properties: [] }), /schema properties is not an object/);
  for (const key of ["enum", "oneOf", "anyOf"]) for (const value of [[], {}]) refuses(withThing({ [key]: value }), new RegExp("schema " + key + " is not a non-empty list"));
  for (const thing of [null, "string", []]) refuses(withThing(thing), /schema is not an object at schema Thing/);
  for (const name of ["thing", "1", "Bad Name", "Bad/Name", "__proto__"]) {
    const input = single();
    Object.defineProperty(input.schemas, name, { value: text(), enumerable: true });
    refuses(input, new RegExp("malformed schema name: " + name));
  }
});

test("values JSON would drop or rewrite are refused", () => {
  const cyclic = object({ id: text() });
  cyclic.properties.self = cyclic;
  refuses(withThing(cyclic), /not serializable as JSON: schema Thing/);
  refuses(withThing({ type: "integer", minimum: 1n }), /not serializable as JSON: schema Thing/);
  for (const minimum of [undefined, NaN, Infinity, -0, () => 1, new Date(0)])
    refuses(withThing({ type: "integer", minimum }), /value would change when written as JSON: schema Thing/);
  refuses(single({}, { response: { type: "string", pattern: undefined } }), /value would change when written as JSON: GET \/things\/:thingId/);
  refuses(single({}, {}, { cli: null, why: undefined }), /value would change when written as JSON/);
});
