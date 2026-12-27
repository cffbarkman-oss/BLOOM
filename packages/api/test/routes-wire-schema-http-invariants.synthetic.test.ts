import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  apiError, consume, isExhausted, mapRequestError, rateLimitHeaders, type RateLimitState, type RequestFailureCode,
} from "../src/http.js";
import { TokenBucketService } from "../src/limits.js";
import { MAX_LIMIT } from "../src/pagination.js";
import * as routeModule from "../src/routes.js";
import { ROUTES, matchRoute, type RouteDef } from "../src/routes.js";
import { WIRE_ROUTES, WIRE_SCHEMAS } from "../src/wire.js";
import {
  array, bool, choices, decimal, int, literal, nil, nonnegative, nullable, num, obj, page, pagination,
  positiveDecimal, query, ref, str, union, unknown, type WireSchema,
} from "../src/wire-schema.js";
import { candleSchemas, candleWire } from "../src/wire-candles.js";
import { creatorSchemas, creatorWire } from "../src/wire-creator.js";
import { helpContentSchemas, helpContentWire } from "../src/wire-help-content.js";
import { launchpadEvidence, launchpadSchemas, launchpadWire } from "../src/wire-launchpad.js";
import { legacySchemas, legacyWire } from "../src/wire-legacy.js";
import { listingSchemas, listingWire } from "../src/wire-listing.js";
import { marketIntelSchemas, marketIntelWire } from "../src/wire-market.js";
import { moderationSchemas, moderationWire } from "../src/wire-moderation.js";
import { notifySchemas, notifyWire } from "../src/wire-notify.js";
import { paperRecordSchemas, paperRecordWire } from "../src/wire-paper-records.js";
import { privacySchemas, privacyWire } from "../src/wire-privacy.js";
import { rankingSchemas, rankingWire } from "../src/wire-rankings.js";
import { searchSchemas, searchWire } from "../src/wire-search.js";
import { socialSchemas, socialWire } from "../src/wire-social.js";
import { supportSchemas, supportWire } from "../src/wire-support.js";
import { walletTrackingSchemas, walletTrackingWire } from "../src/wire-wallet-tracking.js";
import { watchlistSchemas, watchlistWire } from "../src/wire-watchlists.js";
import { webhookSchemas, webhookWire } from "../src/wire-webhooks.js";
import { r1Schemas, r1Wire } from "../src/views/r1/wire.js";
import { r1CoreSchemas } from "../src/views/r1/core.js";
import { marketSchemas, marketWire } from "../src/views/r2/market.js";
import { socialSchemas as r2SocialSchemas, socialWire as r2SocialWire } from "../src/views/r2/social.js";
import { paperSchemas, paperWire } from "../src/views/r2/paper.js";
import { conditionalSchemas, conditionalWire } from "../src/views/r2/conditional.js";

// Synthetic and offline: fixed seeds and caller-supplied clocks, with no network or keys.
// The route table and wire contract are data, so their invariants are pinned here.

const REF_PREFIX = "#/components/schemas/";

const KEYWORDS = new Set([
  "type", "$ref", "properties", "required", "additionalProperties", "minItems", "maxItems", "uniqueItems", "items",
  "oneOf", "anyOf", "enum", "const", "pattern", "minLength", "maxLength", "minimum", "maximum", "description",
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const typeChecks: Readonly<Record<NonNullable<WireSchema["type"]>, (value: unknown) => boolean>> = {
  object: isRecord,
  array: Array.isArray,
  string: value => typeof value === "string",
  integer: value => Number.isInteger(value),
  number: value => typeof value === "number" && Number.isFinite(value),
  boolean: value => typeof value === "boolean",
  null: value => value === null,
};

/**
 * A test-local reading of the JSON Schema subset that `WireSchema` declares.
 * Unknown keywords and dangling references throw. No constraint is ever skipped silently.
 */
function admits(schema: WireSchema, value: unknown): boolean {
  for (const key of Object.keys(schema)) {
    if (!KEYWORDS.has(key)) throw new Error("unsupported keyword: " + key);
  }
  if (schema.$ref !== undefined && !admits(target(schema.$ref), value)) return false;
  if (schema.type !== undefined && !typeChecks[schema.type](value)) return false;
  if (schema.const !== undefined && value !== schema.const) return false;
  if (schema.enum !== undefined && !(schema.enum as readonly unknown[]).includes(value)) return false;
  if (typeof value === "string") {
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value)) return false;
    if (schema.minLength !== undefined && [...value].length < schema.minLength) return false;
    if (schema.maxLength !== undefined && [...value].length > schema.maxLength) return false;
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) return false;
    if (schema.maximum !== undefined && value > schema.maximum) return false;
  }
  if (Array.isArray(value)) {
    if (schema.items !== undefined && !value.every(item => admits(schema.items!, item))) return false;
    if (schema.minItems !== undefined && value.length < schema.minItems) return false;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return false;
    if (schema.uniqueItems === true && new Set(value.map(item => JSON.stringify(item))).size !== value.length) return false;
  }
  if (isRecord(value)) {
    const properties = schema.properties ?? {};
    if ((schema.required ?? []).some(key => !Object.hasOwn(value, key) || value[key] === undefined)) return false;
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      if (Object.hasOwn(properties, key)) {
        if (!admits(properties[key]!, item)) return false;
      } else if (schema.additionalProperties === false) {
        return false;
      } else if (typeof schema.additionalProperties === "object" && !admits(schema.additionalProperties, item)) {
        return false;
      }
    }
  }
  if (schema.anyOf !== undefined && !schema.anyOf.some(option => admits(option, value))) return false;
  if (schema.oneOf !== undefined && schema.oneOf.filter(option => admits(option, value)).length !== 1) return false;
  return true;
}

function target(reference: string): WireSchema {
  const name = reference.slice(REF_PREFIX.length);
  assert.ok(reference.startsWith(REF_PREFIX) && Object.hasOwn(WIRE_SCHEMAS, name), "dangling reference " + reference);
  return WIRE_SCHEMAS[name]!;
}

const accepts = (schema: WireSchema, values: readonly unknown[]) => {
  for (const value of values) assert.equal(admits(schema, value), true, "must accept " + String(value));
};
const rejects = (schema: WireSchema, values: readonly unknown[]) => {
  for (const value of values) assert.equal(admits(schema, value), false, "must reject " + String(value));
};

/** Every schema node reachable inside a schema, with a readable trail for failure messages. */
function nodes(schema: WireSchema, trail: string): Array<[string, WireSchema]> {
  const children: Array<[string, WireSchema]> = [
    ...Object.entries(schema.properties ?? {}).map(([key, child]): [string, WireSchema] => [trail + "." + key, child]),
    ...(schema.items === undefined ? [] : [[trail + "[]", schema.items] as [string, WireSchema]]),
    ...(typeof schema.additionalProperties === "object"
      ? [[trail + ".*", schema.additionalProperties] as [string, WireSchema]] : []),
    ...[...(schema.oneOf ?? []), ...(schema.anyOf ?? [])].map((child, n): [string, WireSchema] => [trail + "|" + n, child]),
  ];
  return [[trail, schema], ...children.flatMap(([name, child]) => nodes(child, name))];
}

/** Every schema the wire contract publishes: named components plus each route's inline shapes. */
const publishedSchemas = (): Array<[string, WireSchema]> => [
  ...Object.entries(WIRE_SCHEMAS),
  ...Object.entries(WIRE_ROUTES).flatMap(([path, shape]) => [
    ...(shape.response === undefined ? [] : [[path + " response", shape.response] as [string, WireSchema]]),
    ...(shape.body === undefined ? [] : [[path + " body", shape.body] as [string, WireSchema]]),
    ...Object.entries(shape.query ?? {}).map(([name, def]): [string, WireSchema] => [path + " ?" + name, def.schema]),
  ]),
];

test("combinators build exactly the documented schema shapes", () => {
  assert.deepEqual([str, int, num, bool, nil, unknown, nonnegative], [
    { type: "string" }, { type: "integer" }, { type: "number" }, { type: "boolean" }, { type: "null" }, {},
    { type: "integer", minimum: 0 },
  ]);
  assert.deepEqual(decimal, { type: "string", pattern: "^-?(0|[1-9][0-9]*)$",
    description: "Exact integer base units, not a display amount or JSON number." });
  assert.deepEqual(positiveDecimal, { type: "string", pattern: "^[1-9][0-9]*$" });
  assert.deepEqual(literal("x"), { const: "x" });
  assert.deepEqual(choices("a", "b"), { type: "string", enum: ["a", "b"] });
  assert.deepEqual(array(str), { type: "array", items: str });
  assert.deepEqual(nullable(int), { anyOf: [int, nil] });
  assert.deepEqual(union(str, int), { oneOf: [str, int] });
  assert.deepEqual(ref("ApiError"), { $ref: REF_PREFIX + "ApiError" });
  assert.deepEqual(obj({ a: str, b: int }, ["b"]),
    { type: "object", properties: { a: str, b: int }, required: ["a"], additionalProperties: false });
  assert.deepEqual(obj({}, [], nonnegative),
    { type: "object", properties: {}, required: [], additionalProperties: nonnegative });
  assert.deepEqual(page(str), obj({ items: array(str), nextCursor: str }, ["nextCursor"]));
  assert.deepEqual([query(str), query(str, true)], [{ schema: str }, { schema: str, required: true }]);
  // The published page-size bound and the server's clamp must name the same number.
  assert.deepEqual(pagination.limit, { schema: { type: "integer", minimum: 1, maximum: MAX_LIMIT } });
  assert.deepEqual(pagination.cursor, { schema: str });
});

test("integer and number schemas refuse fractions, non-finite values and strings", () => {
  accepts(int, [0, -1, 5, Number.MAX_SAFE_INTEGER]);
  rejects(int, [1.5, NaN, Infinity, -Infinity, "1", null, true]);
  accepts(nonnegative, [0, 1, Number.MAX_SAFE_INTEGER]);
  rejects(nonnegative, [-1, -0.5, 0.5, NaN, Infinity, -Infinity, "0", null]);
  accepts(num, [-1.5, 0, 2]);
  rejects(num, [NaN, Infinity, -Infinity, "2", null]);
  accepts(bool, [true, false]);
  rejects(bool, [0, 1, "true", null]);
  // JSON has no spelling for a non-finite number: each one arrives as null, which only a nullable field admits.
  const wire: unknown[] = JSON.parse(JSON.stringify([NaN, Infinity, -Infinity])) as unknown[];
  assert.deepEqual(wire, [null, null, null]);
  rejects(nonnegative, wire);
  rejects(num, wire);
  accepts(nullable(nonnegative), wire);
});

test("decimal strings are exact base units, refusing floats, exponents and padding", () => {
  accepts(decimal, ["0", "1", "-1", "9007199254740993", "-340282366920938463463374607431768211456"]);
  rejects(decimal, ["", "-", "+1", "01", "-01", "1.0", "1.5", "1e3", "0x1f", " 1", "1 ", "1\n", "1_000", "NaN",
    "Infinity", 1, 1n, null]);
  // Current behaviour: the pattern admits "-0". BigInt-based producers never print it.
  accepts(decimal, ["-0"]);
  accepts(positiveDecimal, ["1", "10", "18446744073709551616"]);
  rejects(positiveDecimal, ["0", "-0", "-1", "00", "01", "1.0", "+1", "", 1, null]);
});

test("every BigInt prints an admitted amount, and admitted amounts are canonical", () => {
  fc.assert(fc.property(fc.bigInt({ min: -(1n << 200n), max: 1n << 200n }), value => {
    assert.equal(admits(decimal, value.toString()), true);
    assert.equal(admits(positiveDecimal, value.toString()), value > 0n);
  }), { seed: 121301, numRuns: 300, examples: [[0n], [1n], [-1n], [1n << 64n]] });
  const digits = fc.string({ unit: fc.constantFrom(..."-+0123456789.e "), maxLength: 8 });
  fc.assert(fc.property(digits, text => {
    if (!admits(decimal, text)) return;
    assert.equal(BigInt(text).toString(), text === "-0" ? "0" : text);
  }), { seed: 121302, numRuns: 600, examples: [["0"], ["-0"], ["-12"], ["012"]] });
});

test("literal and choices refuse near-miss values of other types", () => {
  accepts(literal(1), [1]);
  rejects(literal(1), ["1", true, 1.0000001, null]);
  accepts(literal(true), [true]);
  rejects(literal(true), ["true", 1, false]);
  accepts(literal(null), [null]);
  rejects(literal(null), [0, "", false, "null", undefined]);
  accepts(literal("paper"), ["paper"]);
  rejects(literal("paper"), ["Paper", "paper ", "", null]);
  const state = choices("observed", "unknown");
  accepts(state, ["observed", "unknown"]);
  rejects(state, ["OBSERVED", "unavailable", "", 0, null, ["observed"]]);
});

test("array, nullable and union keep element, null and exclusivity rules", () => {
  const amounts = array(nonnegative);
  accepts(amounts, [[], [0, 1]]);
  rejects(amounts, [[-1], [0, "1"], [0, null], [0.5], "0", null, { 0: 1, length: 1 }]);
  accepts(nullable(nonnegative), [null, 0]);
  rejects(nullable(nonnegative), [-1, undefined, NaN, "null"]);
  // Unions are exactly-one: a value matching two members is refused.
  const overlapping = union(int, num);
  accepts(overlapping, [5.5]);
  rejects(overlapping, [5, "5"]);
  const exclusive = union(literal("a"), literal("b"));
  accepts(exclusive, ["a", "b"]);
  rejects(exclusive, ["c", null]);
});

test("launch evidence keeps unknown, unavailable and observed states exclusive", () => {
  const evidence = launchpadEvidence(nonnegative);
  const unknownState = { state: "unknown", value: null, source: null, observedAt: null, coverage: "unknown" };
  const unavailableState = { ...unknownState, state: "unavailable", source: "synthetic-rpc" };
  const observedState = { state: "observed", value: 0, source: "synthetic-rpc", observedAt: "2026-01-01", coverage: "partial" };
  accepts(evidence, [unknownState, unavailableState, observedState, { ...unavailableState, source: null }]);
  rejects(evidence, [
    { ...unknownState, value: 0 },
    { ...unknownState, source: "synthetic-rpc" },
    { ...unavailableState, value: 0 },
    { ...unavailableState, coverage: "observed" },
    { ...observedState, value: null },
    { ...observedState, source: null },
    { ...observedState, observedAt: null },
    { ...observedState, coverage: "complete" },
    { ...observedState, state: "checked" },
    { ...observedState, trusted: true },
    { state: "observed", value: 0 },
  ]);
});

const ERROR_CODES = [
  "bad_request", "unauthorized", "not_found", "rate_limited", "invalid_cursor", "upstream_unavailable",
  "not_implemented", "mode-mismatch", "identity-mismatch", "secret-fields-forbidden", "frontier-pending",
  "compliance-pending", "idempotency-conflict", "reconciliation-required", "internal",
] as const;

test("error envelopes from the HTTP helpers satisfy the published wire schemas", () => {
  const published = WIRE_SCHEMAS.ApiError!.properties!.error!.properties!.code!.enum;
  assert.deepEqual([...published!].sort(), [...ERROR_CODES].sort());
  const api = WIRE_SCHEMAS.ApiError!;
  for (const code of ERROR_CODES) accepts(api, [apiError(code, "synthetic", "req-1")]);
  const statuses: Record<RequestFailureCode, number> = {
    bad_request: 400, invalid_cursor: 400, "secret-fields-forbidden": 400, internal: 500,
  };
  for (const [code, status] of Object.entries(statuses) as Array<[RequestFailureCode, number]>) {
    const mapped = mapRequestError(code, "req-1");
    assert.deepEqual([Object.keys(mapped), mapped.status, mapped.body.error.code], [["status", "body"], status, code]);
    accepts(api, [mapped.body]);
  }
  const envelope = apiError("internal", "synthetic", "req-1");
  accepts(api, [{ ...envelope, mode: "demo" }]);
  rejects(api, [
    { ...envelope, mode: "mainnet" },
    { ...envelope, debug: "stack" },
    { error: { code: "internal", message: "synthetic" } },
    { error: { ...envelope.error, code: "teapot" } },
    { error: { ...envelope.error, stack: "synthetic" } },
  ]);
  const pending = apiError("frontier-pending", "synthetic", "req-1");
  accepts(WIRE_SCHEMAS.FrontierPendingResponse!, [{ ...pending, mode: "paper" }]);
  rejects(WIRE_SCHEMAS.FrontierPendingResponse!, [pending, { ...envelope, mode: "paper" }]);
  const missing = apiError("not_implemented", "synthetic", "req-1");
  accepts(WIRE_SCHEMAS.NotImplemented!, [missing]);
  rejects(WIRE_SCHEMAS.NotImplemented!, [{ ...missing, mode: "paper" }, envelope]);
});

test("mapRequestError hands every caller a fresh body", () => {
  const first = mapRequestError("bad_request", "req-1");
  const original = structuredClone(first);
  first.body.error.message = "altered by caller";
  first.body.error.code = "internal";
  const second = mapRequestError("bad_request", "req-1");
  assert.deepEqual(second, original);
  assert.notEqual(second.body, first.body);
  assert.notEqual(second.body.error, first.body.error);
});

test("a spent window prints zero remaining and never a negative count", () => {
  const limit = 3;
  let state: RateLimitState = consume(limit, 0, 0, 100);
  const admitted: boolean[] = [];
  const printed: string[] = [];
  for (let spend = 0; spend < 10; spend += 1) {
    admitted.push(!isExhausted(state));
    const headers = rateLimitHeaders(state);
    assert.deepEqual(Object.keys(headers), ["RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset"]);
    printed.push(headers["RateLimit-Remaining"]!);
    state = consume(limit, state.remaining, state.resetAt, 101 + spend);
  }
  assert.deepEqual(admitted, [true, true, true, false, false, false, false, false, false, false]);
  assert.deepEqual(printed, ["2", "1", "0", "0", "0", "0", "0", "0", "0", "0"]);
  // The window closes at its reset instant, so the same caller starts again with a full quota.
  const fresh = consume(limit, state.remaining, state.resetAt, state.resetAt);
  assert.deepEqual([fresh.remaining, isExhausted(fresh), rateLimitHeaders(fresh)["RateLimit-Remaining"]], [2, false, "2"]);
  const empty = consume(0, 0, 0, 100);
  assert.deepEqual([isExhausted(empty), rateLimitHeaders(empty)["RateLimit-Remaining"]], [true, "0"]);
});

test("headers print delays verbatim while bucket refusals stay whole seconds", () => {
  const base = { limit: 10, remaining: 0, resetAt: 160.5, allowed: false };
  // Current behaviour: the helper neither rounds nor floors. The published 429 header pattern is stricter.
  assert.deepEqual(rateLimitHeaders({ ...base, retryAfterSeconds: 0 }), {
    "RateLimit-Limit": "10", "RateLimit-Remaining": "0", "RateLimit-Reset": "160.5", "Retry-After": "0",
  });
  assert.equal(rateLimitHeaders({ ...base, retryAfterSeconds: 0.5 })["Retry-After"], "0.5");
  // The limiter the server relies on must therefore only ever refuse with a positive whole delay.
  const published = /^[1-9][0-9]*$/;
  let refusals = 0;
  for (const refill of ["continuous", "window"] as const) {
    fc.assert(fc.property(fc.integer({ min: 1, max: 7 }), fc.integer({ min: 1, max: 90 }),
      fc.array(fc.integer({ min: 0, max: 15 }), { minLength: 1, maxLength: 40 }), (max, windowSeconds, gaps) => {
        const limiter = new TokenBucketService();
        const key = { route: "GET /synthetic", subject: { kind: "principal" as const, id: "synthetic" } };
        let now = 1_800_000_000;
        for (const gap of gaps) {
          now += gap;
          const decision = limiter.consume(key, { max, windowSeconds, refill }, now);
          if (decision.allowed) continue;
          refusals += 1;
          assert.match(rateLimitHeaders(decision)["Retry-After"]!, published);
        }
      }), { seed: 121303, numRuns: 200 });
  }
  assert.ok(refusals > 100, "the property reached refused states");
});

const GROUPS = {
  LAUNCHPAD_ROUTES: { grant: "launchpadScope", prefixes: ["/launchpad/"] },
  MARKET_ROUTES: { grant: "marketScope", prefixes: ["/market/", "/v1/market/"] },
  INTEL_ROUTES: { grant: "intelScope", prefixes: ["/intel/"] },
  SOCIAL_ROUTES: { grant: "socialScope", prefixes: ["/social/"] },
  MESSAGING_ROUTES: { grant: "socialScope", prefixes: ["/social/"] },
  R1_ROUTES: { grant: "r1Scope", prefixes: ["/v1/views/r1/"] },
  R2_ROUTES: { grant: "r2Scope", prefixes: ["/v1/views/r2/"] },
  NOTIFY_ROUTES: { grant: "notifyScope", prefixes: ["/notifications/"] },
  SEARCH_ROUTES: { grant: "searchScope", prefixes: ["/v1/search"] },
  WALLET_TRACKING_ROUTES: { grant: "walletTrackingScope", prefixes: ["/v1/wallet-tracking"] },
  MODERATION_ROUTES: { grant: "moderationScope", prefixes: ["/v1/moderation/"] },
  CREATOR_ROUTES: { grant: "creatorScope", prefixes: ["/v1/creator/"] },
  SUPPORT_ROUTES: { grant: "supportScope", prefixes: ["/v1/support/"] },
  LISTING_ROUTES: { grant: "listingScope", prefixes: ["/v1/listing/"] },
  PAPER_ROUTES: { grant: "paperScope", prefixes: ["/v1/paper/"] },
  RANKING_ROUTES: { grant: "rankingScope", prefixes: ["/v1/paper/leaderboard", "/v1/creators/"] },
  PRIVACY_ROUTES: { grant: "privacyScope", prefixes: ["/v1/privacy/"] },
  WEBHOOK_ROUTES: { grant: "webhookScope", prefixes: ["/v1/webhooks/"] },
  WATCHLIST_ROUTES: { grant: "watchlistScope", prefixes: ["/v1/alerts/"] },
  HELP_CONTENT_ROUTES: { grant: "helpContentScope", prefixes: ["/v1/help-content"] },
} as const;

const GRANTS = [...new Set(Object.values(GROUPS).map(group => group.grant)), "requiredScope"] as const;
const grantsOf = (route: RouteDef) => GRANTS.filter(grant => route[grant] !== undefined);
const groupRoutes = (name: keyof typeof GROUPS): readonly RouteDef[] => routeModule[name];

test("the exported route groups are exactly the parts of ROUTES, each listed once", () => {
  // A new exported group must be named here, so it cannot silently stay outside the table.
  const exported = Object.keys(routeModule).filter(name => name.endsWith("_ROUTES")).sort();
  assert.deepEqual(exported, Object.keys(GROUPS).sort());
  const seen = new Set<RouteDef>();
  for (const name of Object.keys(GROUPS) as Array<keyof typeof GROUPS>) {
    const routes = groupRoutes(name);
    assert.ok(routes.length > 0, name);
    for (const route of routes) {
      assert.equal(ROUTES.filter(entry => entry === route).length, 1, name + " " + route.method + " " + route.path);
      assert.equal(seen.has(route), false, "shared by two groups: " + route.path);
      seen.add(route);
    }
  }
  const core = ROUTES.filter(route => !seen.has(route));
  assert.deepEqual(core.map(route => route.method + " " + route.path), [
    "GET /health", "GET /tokens/:mint", "GET /tokens/:mint/page", "GET /tokens/:mint/candles", "GET /metrics",
    "GET /tokens/:mint/metrics", "GET /tokens/:mint/chart.svg", "GET /tokens/:mint/markers", "GET /tokens/search",
    "GET /trades", "GET /launches", "GET /wallets/:address", "POST /orders", "GET /orders/:requestId",
  ]);
});

test("route paths are unique across every method and well formed", () => {
  // WIRE_ROUTES keys contracts by path alone, not by method.
  const paths = ROUTES.map(route => route.path);
  assert.deepEqual(paths.filter((path, n) => paths.indexOf(path) !== n), []);
  const keys = ROUTES.map(route => route.method + " " + route.path);
  assert.equal(new Set(keys).size, keys.length);
  for (const { method, path } of ROUTES) {
    assert.ok(method === "GET" || method === "POST", path);
    const [root, ...parts] = path.split("/");
    assert.equal(root, "", "must start with a slash: " + path);
    assert.ok(parts.length > 0, path);
    const names: string[] = [];
    for (const part of parts) {
      // Parameter names follow the OpenAPI generator grammar, which truncates other spellings.
      assert.match(part, /^(?::[A-Za-z][A-Za-z0-9]*|[a-z0-9]+(?:[.-][a-z0-9]+)*)$/, path);
      if (part.startsWith(":")) names.push(part);
    }
    assert.equal(new Set(names).size, names.length, "repeated parameter: " + path);
  }
});

test("each group keeps its path prefix and exactly one grant field", () => {
  for (const name of Object.keys(GROUPS) as Array<keyof typeof GROUPS>) {
    const { grant, prefixes } = GROUPS[name];
    for (const route of groupRoutes(name)) {
      assert.ok(prefixes.some(prefix => route.path.startsWith(prefix)), name + " " + route.path);
      assert.deepEqual(grantsOf(route), [grant], name + " " + route.path);
    }
  }
  const core = ROUTES.filter(route => !Object.keys(GROUPS).some(name =>
    groupRoutes(name as keyof typeof GROUPS).includes(route)));
  for (const route of core) {
    assert.deepEqual(grantsOf(route), route.path === "/metrics" ? ["requiredScope"] : [], route.path);
  }
});

test("the unauthenticated route set is pinned and carries only public grants", () => {
  const open = ROUTES.filter(route => route.auth === "none");
  // The list is pinned whole. Private core routes carry no grant field to catch a switch to open.
  assert.deepEqual(open.map(route => route.path).sort(), [
    "/health", "/launches", "/market/discovery", "/market/projects/:projectId", "/market/projects/:projectId/evidence",
    "/market/projects/:projectId/holders", "/market/projects/:projectId/quote", "/market/search", "/tokens/:mint",
    "/tokens/:mint/candles", "/tokens/:mint/chart.svg", "/tokens/:mint/markers", "/tokens/:mint/metrics",
    "/tokens/:mint/page", "/tokens/search", "/trades", "/v1/listing/projects/:projectId/removal-notice",
    "/v1/market/:asset/candles",
  ]);
  for (const route of open) {
    assert.equal(route.method, "GET", route.path);
    assert.ok(route.marketScope === undefined || route.marketScope === "public", route.path);
    assert.ok(route.listingScope === undefined || route.listingScope === "public-notice", route.path);
    assert.deepEqual(grantsOf(route).filter(grant => grant !== "marketScope" && grant !== "listingScope"), [], route.path);
  }
  for (const route of ROUTES.filter(entry => entry.marketScope === "public" || entry.listingScope === "public-notice")) {
    assert.equal(route.auth, "none", route.path);
  }
});

test("same-precedence overlaps are exactly the messaging pairs won by room templates", () => {
  const parts = (path: string) => path.split("/").filter(Boolean);
  const literals = (path: string) => parts(path).filter(part => !part.startsWith(":")).length;
  const ties: string[] = [];
  for (const [index, first] of ROUTES.entries()) {
    for (const second of ROUTES.slice(index + 1)) {
      const a = parts(first.path);
      const b = parts(second.path);
      const overlaps = first.method === second.method && a.length === b.length &&
        a.every((part, n) => part === b[n] || part.startsWith(":") || b[n]!.startsWith(":"));
      if (!overlaps || literals(first.path) !== literals(second.path)) continue;
      const shared = "/" + a.map((part, n) => part.startsWith(":") ? b[n]! : part).join("/");
      assert.equal(matchRoute(first.method, shared)?.route, first, shared);
      ties.push(first.path + " over " + second.path);
    }
  }
  // Current behaviour: table order decides. Server-minted report and appeal ids
  // start with "social-record-". So they cannot spell the losing literal.
  const rooms = ["eligibility", "memberships", "messages", "events"];
  assert.deepEqual(ties.sort(), rooms.flatMap(leaf => ["appeals/:appealId", "reports/:reportId"].map(other =>
    "/social/rooms/:roomId/" + leaf + " over /social/rooms/" + other)).sort());
});

const SCHEMA_FRAGMENTS: ReadonlyArray<Readonly<Record<string, WireSchema>>> = [
  legacySchemas, launchpadSchemas, marketIntelSchemas, candleSchemas, socialSchemas, r1CoreSchemas,
  { R1Account: r1Schemas.R1Account, R1Community: r1Schemas.R1Community, R1Support: r1Schemas.R1Support },
  marketSchemas, r2SocialSchemas, paperSchemas, conditionalSchemas, notifySchemas, searchSchemas,
  walletTrackingSchemas, moderationSchemas, creatorSchemas, supportSchemas, listingSchemas, paperRecordSchemas,
  rankingSchemas, privacySchemas, webhookSchemas, watchlistSchemas, helpContentSchemas,
];
const ROUTE_FRAGMENTS = [
  legacyWire, launchpadWire, marketIntelWire, candleWire, socialWire, r1Wire, marketWire, r2SocialWire, paperWire,
  conditionalWire, notifyWire, webhookWire, watchlistWire, searchWire, walletTrackingWire, moderationWire,
  creatorWire, supportWire, listingWire, paperRecordWire, rankingWire, privacyWire, helpContentWire,
];

test("WIRE_SCHEMAS merges its fragments without any silent overwrite", () => {
  const shared = ["ApiError", "FrontierPendingResponse", "NotImplemented"];
  const names = [...shared, ...SCHEMA_FRAGMENTS.flatMap(fragment => Object.keys(fragment))];
  assert.deepEqual(names.filter((name, n) => names.indexOf(name) !== n), [], "a later spread would replace these");
  assert.deepEqual(Object.keys(WIRE_SCHEMAS).sort(), names.sort());
  for (const fragment of SCHEMA_FRAGMENTS) {
    for (const [name, schema] of Object.entries(fragment)) assert.equal(WIRE_SCHEMAS[name], schema, name);
  }
});

test("WIRE_ROUTES merges its fragments and covers ROUTES in both directions", () => {
  const paths = ROUTE_FRAGMENTS.flatMap(fragment => Object.keys(fragment));
  assert.deepEqual(paths.filter((path, n) => paths.indexOf(path) !== n), [], "a later spread would replace these");
  assert.deepEqual(Object.keys(WIRE_ROUTES).sort(), paths.sort());
  for (const fragment of ROUTE_FRAGMENTS) {
    for (const [path, shape] of Object.entries(fragment)) assert.equal(WIRE_ROUTES[path], shape, path);
  }
  assert.deepEqual(Object.keys(WIRE_ROUTES).sort(), ROUTES.map(route => route.path).sort());
});

test("every wire schema reference resolves to a named component", () => {
  const dangling: string[] = [];
  let references = 0;
  for (const [name, schema] of publishedSchemas()) {
    for (const [trail, node] of nodes(schema, name)) {
      if (node.$ref === undefined) continue;
      references += 1;
      if (!node.$ref.startsWith(REF_PREFIX) || !Object.hasOwn(WIRE_SCHEMAS, node.$ref.slice(REF_PREFIX.length))) {
        dangling.push(trail + " -> " + node.$ref);
      }
    }
  }
  assert.deepEqual(dangling, []);
  assert.ok(references > 200, "the walk reached the referenced components");
});

test("every schema node uses known keywords and agrees with itself", () => {
  const faults: string[] = [];
  let visited = 0;
  for (const [name, schema] of publishedSchemas()) {
    for (const [trail, node] of nodes(schema, name)) {
      visited += 1;
      const fault = (what: string) => faults.push(trail + ": " + what);
      for (const key of Object.keys(node)) if (!KEYWORDS.has(key)) fault("unknown keyword " + key);
      if (node.type !== undefined && !Object.hasOwn(typeChecks, node.type)) fault("unknown type");
      if (node.type === "array" && node.items === undefined) fault("array without items");
      for (const [list, values] of [["required", node.required], ["enum", node.enum], ["oneOf", node.oneOf],
        ["anyOf", node.anyOf]] as const) {
        if (values === undefined) continue;
        if (list !== "required" && values.length === 0) fault("empty " + list);
        if (new Set<unknown>(values).size !== values.length) fault("repeated " + list);
      }
      // A closed object can never satisfy an undeclared required name.
      for (const key of node.required ?? []) {
        if (!Object.hasOwn(node.properties ?? {}, key)) fault("required " + key + " is not declared");
      }
      if (node.pattern !== undefined) {
        try { new RegExp(node.pattern, "u"); } catch { fault("pattern does not compile"); }
      }
      for (const [low, high] of [[node.minimum, node.maximum], [node.minLength, node.maxLength],
        [node.minItems, node.maxItems]]) {
        if (low !== undefined && high !== undefined && low > high) fault("inverted bounds");
      }
    }
  }
  assert.deepEqual(faults, []);
  assert.ok(visited > 1_000, "the walk reached the nested nodes");
});

test("wire entries fit their method and only known routes lack a success body", () => {
  const silent: string[] = [];
  for (const route of ROUTES) {
    const shape = WIRE_ROUTES[route.path]!;
    if (route.method === "GET") assert.equal(shape.body, undefined, route.path);
    if (shape.bodyOptional !== undefined) assert.ok(shape.body !== undefined, route.path);
    for (const [name, def] of Object.entries(shape.query ?? {})) {
      assert.ok(def.schema !== undefined && (def.required === undefined || def.required === true), route.path + " ?" + name);
    }
    if (shape.response === undefined) silent.push(route.method + " " + route.path);
  }
  // Order creation and both frontier-pending effects record no success body.
  assert.deepEqual(silent.sort(), [
    "POST /launchpad/projects/:projectId/claims", "POST /launchpad/projects/:projectId/consent", "POST /orders",
  ]);
});
