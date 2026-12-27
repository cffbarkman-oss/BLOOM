#!/usr/bin/env node
/** Deterministic OpenAPI + standalone TypeScript client contract generator (no dependencies). */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { ROUTES, WIRE_ROUTES, WIRE_SCHEMAS, IDEMPOTENCY_KEY_HEADER, MARKET_CANDLE_PATH, MARKET_CANDLE_IDENTIFIER_PATTERN, WEBHOOK_SUBSCRIPTION_ID_PATTERN, WATCHLIST_ID_PATTERN, HELP_CONTENT_SLUG_PATTERN } from "@bark/api";
import { breakingChanges, changelogCovers, contractDigest } from "./openapi-compat.mjs";
import { resolveBaseRef } from "./base-ref.mjs";
import { generateApiClient, renderClient } from "./gen-api-client.mjs";
export { renderClient } from "./gen-api-client.mjs";

const readJSON = path => JSON.parse(readFileSync(path, "utf8"));
const ref = name => ({ $ref: "#/components/schemas/" + name });
const schemaContent = (schema, mime = "application/json") => ({ [mime]: { schema } });
const idempotency = { type: "string", minLength: 1, maxLength: 128, pattern: "^[!-+\\x2D-~]+$" };
// Bearer credentials are supplied by the host/transport, not by generated client methods.
// Use distinct named HTTP schemes for non-OAuth scopes; security arrays stay empty per OAS.
const scopesFor = route => route.auth === "none" ? [] : [
  route.launchpadScope ?? route.requiredScope ?? route.marketScope ?? route.intelScope ?? route.r1Scope ?? route.r2Scope ??
  (route.listingScope !== undefined || route.privacyScope?.startsWith("admin+") ? "admin" : route.privacyScope !== undefined || route.helpContentScope !== undefined || route.socialScope !== undefined || route.notifyScope !== undefined || route.webhookScope !== undefined || route.watchlistScope !== undefined || route.searchScope !== undefined || route.walletTrackingScope !== undefined || route.moderationScope !== undefined || route.creatorScope !== undefined || route.supportScope !== undefined || route.paperScope !== undefined ? "read" : route.method === "POST" ? "trade" : "read"),
  ...(route.socialScope !== undefined ? ["social:principal"] : []),
  ...(route.notifyScope !== undefined ? ["notification:principal"] : []),
  ...(route.watchlistScope !== undefined ? ["watchlist:principal", ...(route.watchlistScope === "read+watchlist-write" ? ["watchlist:write"] : [])] : []),
  ...(route.webhookScope !== undefined ? ["webhook:principal", ...(route.webhookScope === "read+webhook-write" ? ["webhook:write"] : [])] : []),
  ...(route.searchScope !== undefined ? ["search:principal"] : []),
  ...(route.walletTrackingScope !== undefined ? ["wallet-tracking:principal"] : []),
  ...(route.moderationScope !== undefined ? ["moderation:principal",
    ...(route.moderationScope === "read+moderation-queue" ? ["moderation:queue"] : []),
    ...(route.moderationScope === "read+moderation-staff" ? ["moderation:staff"] : []),
    ...(route.moderationScope === "read+moderation-decision" ? ["moderation:moderator"] : []),
    ...(route.moderationScope === "read+appeal-review" ? ["moderation:independent-reviewer"] : []),
    ...(route.method === "POST" ? ["moderation:write"] : [])] : []),
  ...(route.listingScope !== undefined ? ["listing:principal",
    ...(route.listingScope === "admin+listing-reviewer" ? ["listing:reviewer"] : []),
    ...(route.listingScope === "admin+listing-requester" ? ["listing:requester"] : []),
    ...(route.listingScope === "admin+listing-independent-reviewer" ? ["listing:independent-reviewer"] : []),
    ...(route.method === "POST" ? ["listing:write"] : [])] : []),
  ...(route.supportScope !== undefined ? ["support:principal",
    ...(route.supportScope.includes("-admin") ? ["support:admin"] : ["support:owner"]),
    ...(route.method === "POST" ? ["support:write"] : [])] : []),
  ...(route.creatorScope !== undefined ? ["creator:principal", ...(route.creatorScope === "read+creator-write" ? ["creator:write"] : [])] : []),
  ...(route.rankingScope !== undefined ? ["ranking:principal"] : []),
  ...(route.helpContentScope !== undefined ? ["help:principal", "help:" + route.helpContentScope.split("+help-")[1]] : []),
  ...(route.paperScope !== undefined ? ["paper:principal", ...(route.paperScope === "read+paper-write" ? ["paper:write"] : [])] : []),
  ...(route.privacyScope !== undefined ? ["privacy:principal",
    ...(route.privacyScope.startsWith("admin+") ? ["privacy:review"] : ["privacy:owner"]),
    ...(route.privacyScope === "admin+privacy-run" ? ["privacy:run"] : []),
    ...(route.privacyScope === "read+privacy-owner-write" ? ["privacy:write"] : [])] : []),
  ...(route.r1Scope !== undefined ? ["launchpad:read"] : []),
  ...(route.socialScope === "read+social-write" || route.notifyScope === "read+social-write" || route.walletTrackingScope === "read+social-write" ? ["social:write"] : []),
];
const scopeScheme = scope => "bark-" + scope.replaceAll(":", "-");
const response = (description, schema, mime) => ({ description, content: schemaContent(schema, mime) });
const error = description => response(description, ref("ApiError"));
const responseTypes = { json: "application/json", html: "text/html", svg: "image/svg+xml", text: "text/plain" };

/** Pure function of its arguments. Paths, query parameters, schemas and the inside of each surface entry keep their
 * declared order, because order is part of the published bytes. The order of the `wire` and `surfaces` lookup maps,
 * and of the keys in a route record, never shows. Input that the contract cannot express exactly is refused, not
 * dropped: see the checks below main(). */
export function generateOpenAPI(routes, wire, schemas, surfaces, version) {
  const paths = {};
  const seen = new Set();
  const schemes = {};
  const components = checkedComponents(schemas);
  for (const route of routes) {
    checkRoute(route);
    const shape = wire[route.path];
    const surface = surfaces[route.path];
    if (!shape || !surface || seen.has(route.path)) throw new Error("missing or duplicate wire/surface entry: " + route.path);
    seen.add(route.path);
    checkWire(route, shape, surface);
    const scope = route.launchpadScope ?? route.marketScope ?? route.intelScope ?? route.socialScope ?? route.r1Scope ?? route.r2Scope ?? route.notifyScope ?? route.webhookScope ?? route.watchlistScope ?? route.searchScope ?? route.walletTrackingScope ?? route.moderationScope ?? route.creatorScope ?? route.supportScope ?? route.listingScope ?? route.paperScope ?? route.rankingScope ?? route.privacyScope ?? route.helpContentScope;
    if (scope !== undefined) {
      const expectedStatus = route.launchpadScope !== undefined
        ? route.description.endsWith("(frontier pending)") ? "frontier-pending" : "scaffold"
        : "requires-configuration";
      if (surface.method !== route.method || surface.scope !== scope ||
          surface.idempotencyRequired !== (route.idempotencyRequired === true) || surface.status !== expectedStatus ||
          (expectedStatus === "requires-configuration" &&
            (surface.whenUnconfigured?.status !== 501 || surface.whenUnconfigured?.code !== "not_implemented")))
        throw new Error("surface metadata disagrees with route policy: " + route.path);
    } else if (["method", "scope", "idempotencyRequired", "status", "whenUnconfigured"].some(key => surface[key] !== undefined))
      throw new Error("surface metadata disagrees with route policy: " + route.path);
    const path = route.path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, "{$1}");
    const params = [...route.path.matchAll(/:([A-Za-z][A-Za-z0-9]*)/g)].map(match =>
      ({ name: match[1], in: "path", required: true, schema:
        route.helpContentScope !== undefined && match[1] === "slug"
          ? { type: "string", minLength: 1, maxLength: 80, pattern: HELP_CONTENT_SLUG_PATTERN }
        : route.watchlistScope !== undefined && match[1] === "watchlistId"
          ? { type: "string", minLength: 36, maxLength: 36, pattern: WATCHLIST_ID_PATTERN }
        : route.webhookScope !== undefined && match[1] === "subscriptionId"
          ? { type: "string", minLength: 36, maxLength: 36, pattern: WEBHOOK_SUBSCRIPTION_ID_PATTERN }
        : route.walletTrackingScope !== undefined && match[1] === "trackingId"
          ? { type: "string", pattern: "^[0-9a-f]{64}$" }
          : route.path === MARKET_CANDLE_PATH && match[1] === "asset"
            ? { type: "string", minLength: 1, maxLength: 128, pattern: MARKET_CANDLE_IDENTIFIER_PATTERN }
          : route.paperScope !== undefined
            ? { type: "string", minLength: match[1] === "accountId" ? 15 : 13, maxLength: 128, pattern: match[1] === "accountId" ? "^paper:account:[A-Za-z0-9:._-]+$" : "^paper:order:[A-Za-z0-9:._-]+$" }
          : (route.supportScope !== undefined && match[1] === "caseId") || route.listingScope !== undefined || route.privacyScope !== undefined
            ? { type: "string", minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$" }
          : (route.moderationScope !== undefined && match[1] === "reportId") || route.creatorScope !== undefined
            ? { type: "string", minLength: 1, maxLength: 256, pattern: "^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$" }
            : { type: "string", minLength: 1 } }));
    for (const [name, query] of Object.entries(shape.query ?? {})) params.push({
      name, in: "query", required: query.required === true, schema: query.schema,
      ...(query.schema.type === "array" ? { style: "form", explode: true } : {}),
    });
    if (route.idempotencyRequired) params.push({ name: IDEMPOTENCY_KEY_HEADER, in: "header", required: true, schema: idempotency });
    const scopes = scopesFor(route);
    const requirement = {};
    for (const scope of scopes) {
      const name = scopeScheme(scope);
      schemes[name] = { type: "http", scheme: "bearer", description: "Host verifies " + scope + " authority." };
      requirement[name] = [];
    }
    const frontier = surface.status === "frontier-pending";
    const legacyOrder = route.method === "POST" && route.path === "/orders";
    if (frontier && shape.response || legacyOrder && shape.response || !frontier && !legacyOrder && !shape.response)
      throw new Error("incorrect success contract for " + route.path);
    const status = route.path === "/launchpad/projects" ? "201" : "200";
    const responses = {};
    if (shape.response) responses[status] = response("Recorded result", shape.response, responseTypes[route.responseType ?? "json"]);
    if (["/trades", "/tokens/:mint", "/tokens/:mint/page", "/tokens/:mint/markers", "/tokens/:mint/candles", "/tokens/:mint/chart.svg"].includes(route.path)) {
      responses[status].headers = {
        "X-Bark-History-Partial": { required: false, schema: { type: "string", enum: ["true"] },
          description: "Another indexed history window is available; not a completeness attestation." },
        "X-Bark-History-Cursor": { required: false, schema: { type: "string" },
          description: "Opaque continuation for the same history query." },
        "X-Bark-History-Stale": { required: false, schema: { type: "string", enum: ["true"] },
          description: "Refresh could not establish a current view; results are retained last-known observations." },
      };
    }
    responses["400"] = error("Invalid input");
    if (route.auth === "key") {
      responses["401"] = {
        ...error("Credential missing or invalid"),
        headers: { "WWW-Authenticate": { required: true, schema: { type: "string", enum: ["Bearer"] } } },
      };
      if (route.launchpadScope || route.marketScope === "admin" || route.socialScope || route.r1Scope || route.r2Scope || route.notifyScope || route.webhookScope || route.watchlistScope || route.searchScope || route.walletTrackingScope || route.moderationScope || route.creatorScope || route.supportScope || route.listingScope || route.paperScope || route.rankingScope || route.privacyScope || route.helpContentScope || route.requiredScope)
        responses["403"] = error("Required grant missing");
    }
    responses["404"] = error("Record not found or route disabled");
    if (route.idempotencyRequired || ((route.supportScope || route.helpContentScope) && route.method === "POST")) responses["409"] = error("Conflicting request or uncertain recorded outcome");
    if (route.path === "/tokens/:mint" || route.path === "/tokens/:mint/page")
      responses["409"] = error("Token page identity mismatch");
    responses["429"] = {
      ...error("Rate limited"),
      headers: {
        "Retry-After": { required: true, schema: { type: "string", pattern: "^[1-9][0-9]*$" },
          description: "Delay in whole seconds before trying again; the refusing budget determines the delay." },
      },
    };
    responses["500"] = error("Internal failure");
    if (frontier) responses["501"] = response("Financial effect denied; frontier pending", ref("FrontierPendingResponse"));
    else if (legacyOrder || surface.whenUnconfigured || route.path === "/orders/:requestId")
      responses["501"] = response("Service not implemented or configured", ref("NotImplemented"));
    if (route.complianceTag) responses["501"] = error("Service not configured or Q05 compliance pending; restricted actions are refused");
    // Existing cache policies from api-launchpad.md, the market/intelligence
    // surface, social.md, social-messaging.md and observability.md. A bounded
    // history window has a conditional policy instead (see its headers above).
    for (const [code, result] of Object.entries(responses)) {
      if (route.launchpadScope || route.marketScope || route.intelScope || route.socialScope || route.r1Scope || route.r2Scope || route.notifyScope || route.webhookScope || route.watchlistScope || route.searchScope || route.walletTrackingScope || route.moderationScope || route.creatorScope || route.supportScope || route.listingScope || route.paperScope || route.rankingScope || route.privacyScope || route.helpContentScope ||
          route.requiredScope === "admin" || (route.path === "/health" && code === "200")) {
        result.headers = { ...result.headers, "Cache-Control": { required: true,
          schema: { type: "string", const: "no-store" }, description: "Do not store this response." } };
      }
      // The process-wide limiter can return early before route dispatch. Only
      // a dispatched search response adds the referrer directive.
      if (route.searchScope !== undefined || route.walletTrackingScope !== undefined || route.moderationScope !== undefined || route.creatorScope !== undefined || route.supportScope !== undefined || route.listingScope !== undefined || route.paperScope !== undefined || route.rankingScope !== undefined || route.privacyScope !== undefined || route.webhookScope !== undefined || route.watchlistScope !== undefined || route.helpContentScope !== undefined) {
        result.headers = { ...result.headers, "Referrer-Policy": { required: false,
          schema: { type: "string", const: "no-referrer" }, description: route.helpContentScope !== undefined ? "Help content responses suppress referrer data." : route.watchlistScope !== undefined ? "Watchlist responses suppress referrer data." : route.webhookScope !== undefined ? "Webhook responses suppress referrer data." : route.privacyScope !== undefined ? "Privacy responses suppress referrer data." : route.searchScope !== undefined ? "Search responses suppress referrer data." : route.walletTrackingScope !== undefined ? "Wallet tracking responses suppress referrer data." : route.moderationScope !== undefined ? "Moderation responses suppress referrer data." : route.supportScope !== undefined ? "Support responses suppress referrer data." : route.listingScope !== undefined ? "Listing responses suppress referrer data." : route.rankingScope !== undefined ? "Ranking responses suppress referrer data." : route.paperScope !== undefined ? "Paper record responses suppress referrer data." : "Creator content responses suppress referrer data." } };
      }
    }
    const operation = {
      operationId: route.method.toLowerCase() + route.path.split("/").filter(Boolean).map(s => s.replace(/^:/, "by-")
        .split(/[-.]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join("")).join(""),
      summary: route.description,
      ...(route.complianceTag ? { tags: [route.complianceTag] } : {}),
      security: scopes.length ? [requirement] : [],
      "x-required-scopes": scopes,
      "x-rate-limit": { windowSeconds: route.rateLimit.windowSeconds, max: route.rateLimit.max },
      "x-surface": surface,
      "x-client": frontier || legacyOrder ? "frontier-pending" : route.method === "GET" || route.path === "/launchpad/projects" ? "read-draft" : "excluded",
      parameters: params,
      ...(shape.body !== undefined ? { requestBody: { required: !shape.bodyOptional, content: schemaContent(shape.body) } } : {}),
      responses,
    };
    paths[path] = { [route.method.toLowerCase()]: checkedOperation(operation, components, route.method + " " + route.path) };
  }
  for (const path of [...Object.keys(wire), ...Object.keys(surfaces)]) {
    if (!seen.has(path)) throw new Error("wire/surface entry has no route: " + path);
  }
  const operationIds = Object.values(paths).flatMap(methods => Object.values(methods).map(op => op.operationId));
  if (new Set(operationIds).size !== operationIds.length) throw new Error("duplicate OpenAPI operation IDs: " + repeated(operationIds));
  checkTemplates(Object.keys(paths));
  if (typeof version !== "string" || !version) throw new Error("API version is not a non-empty string");
  return {
    openapi: "3.1.0", info: { title: "Bark HTTP API", version,
      description: "Recorded read and draft scaffold. No financial authority or production approval." },
    paths, components: { schemas: components, securitySchemes: schemes },
  };
}

function gitRead(refName) {
  const result = spawnSync("git", ["show", refName + ":docs/openapi.json"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.status === 0) return JSON.parse(result.stdout);
  // Distinguish initial adoption (file absent) from missing history or git failure.
  const tree = spawnSync("git", ["ls-tree", refName, "--", "docs/openapi.json"], { encoding: "utf8" });
  if (tree.status === 0 && !tree.stdout.trim()) return null;
  throw new Error("cannot read committed OpenAPI document at " + refName);
}
function baselineRefs() {
  const baseRef = resolveBaseRef();
  const refs = new Map([["HEAD", "HEAD"], [baseRef.commit, baseRef.name]]);
  // CI compares the full PR/push range, not the freshly committed generated file alone.
  if (process.env.GITHUB_EVENT_PATH) {
    const event = readJSON(process.env.GITHUB_EVENT_PATH);
    const base = event.pull_request?.base?.sha ?? event.before;
    if (base && !/^0+$/.test(base) && !refs.has(base)) refs.set(base, base);
  } else {
    // A local committed schema update must not make a missing changelog entry disappear.
    const changed = spawnSync("git", ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD", "--", "docs/openapi.json"], { encoding: "utf8" });
    if (changed.status === 0 && changed.stdout.trim()) refs.set("HEAD^", "HEAD^");
  }
  return refs;
}

function main() {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || !["--write", "--check"].includes(mode)) throw new Error("usage: node scripts/openapi.mjs --write|--check");
  const doc = generateOpenAPI(ROUTES, WIRE_ROUTES, WIRE_SCHEMAS, readJSON("docs/surfaces.json").routes, readJSON("packages/api/package.json").version);
  const artifacts = [["docs/openapi.json", JSON.stringify(doc, null, 2) + "\n"], ["packages/api-client/src/generated.ts", renderClient(doc)]];
  if (mode === "--write") {
    writeFileSync(artifacts[0][0], artifacts[0][1]);
    generateApiClient("--write");
    console.log("wrote OpenAPI and standalone client contract: " + ROUTES.length + " routes");
    return;
  }
  const changelog = readFileSync("docs/api-changelog.md", "utf8");
  const problems = [];
  for (const [baseline, name] of baselineRefs()) {
    const previous = gitRead(baseline);
    if (previous) {
      const changes = breakingChanges(previous, doc);
      if (changes.length && !changelogCovers(previous, doc, changelog)) problems.push(
        "breaking changes against " + name + ":\n  " + changes.join("\n  ") +
        "\nReview and add a changelog entry with:\n- Contract: " + contractDigest(previous) + " -> " + contractDigest(doc));
    }
  }
  for (const [path, value] of artifacts) {
    if (!existsSync(path) || readFileSync(path, "utf8") !== value) problems.push(path + " is stale; run node scripts/openapi.mjs --write");
  }
  if (problems.length) throw new Error(problems.join("\n"));
  console.log("OpenAPI and client contract ok: " + ROUTES.length + " routes");
}

// Input checks. The typed tables in @bark/api already meet every rule here. They matter when a table and this
// generator drift apart. Without them, most such inputs produced a contract that was wrong but looked complete.
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const repeated = names => names.find((name, index) => names.indexOf(name) !== index);
function checkKeys(value, known, what, at) {
  const unknown = Object.keys(value).find(key => !known.includes(key));
  if (unknown !== undefined) throw new Error("unknown " + what + " " + unknown + ": " + at);
}

/** Every scope value the generator can translate, by route field. scopesFor() derives extra grants by comparing
 * strings, so an unlisted value would publish a weaker requirement than the server enforces. It is refused here. */
const SCOPE_VALUES = {
  launchpadScope: ["launchpad:read", "launchpad:draft", "launchpad:consent", "launchpad:claim"],
  requiredScope: ["admin"],
  marketScope: ["public", "admin"],
  intelScope: ["read"],
  socialScope: ["read", "read+social-write"],
  r1Scope: ["read"],
  r2Scope: ["read", "admin"],
  notifyScope: ["read", "read+social-write"],
  webhookScope: ["read", "read+webhook-write"],
  watchlistScope: ["read", "read+watchlist-write"],
  searchScope: ["read"],
  walletTrackingScope: ["read", "read+social-write"],
  moderationScope: ["read+moderation-queue", "read+moderation-own", "read+reporter-write", "read+moderation-staff",
    "read+moderation-decision", "read+appeal-review"],
  creatorScope: ["read+creator", "read+creator-write"],
  supportScope: ["read+support-owner", "read+support-owner-write", "read+support-admin", "read+support-admin-write"],
  listingScope: ["admin+listing-principal", "admin+listing-requester", "admin+listing-reviewer",
    "admin+listing-independent-reviewer", "public-notice"],
  paperScope: ["read", "read+paper-write"],
  rankingScope: ["read"],
  privacyScope: ["read+privacy-owner", "read+privacy-owner-write", "admin+privacy-review", "admin+privacy-run"],
  helpContentScope: ["read+help-reader", "read+help-editor", "read+help-author", "read+help-reviewer"],
};
/** The only scope values an unauthenticated route may carry, and that a keyed route may not. */
const PUBLIC_SCOPES = ["public", "public-notice"];
const ROUTE_FIELDS = ["method", "path", "auth", "rateLimit", "description", "responseType", "complianceTag",
  "idempotencyRequired", ...Object.keys(SCOPE_VALUES)];
const ROUTE_PATH = /^(?:\/(?::[A-Za-z][A-Za-z0-9]*|[A-Za-z0-9]+(?:[-.][A-Za-z0-9]+)*))+$/;

function checkRoute(route) {
  if (!isRecord(route)) throw new Error("route is not an object");
  const at = String(route.method) + " " + String(route.path);
  const refuse = reason => { throw new Error(reason + ": " + at); };
  if (typeof route.path !== "string" || !ROUTE_PATH.test(route.path)) refuse("malformed route path");
  if (repeated(route.path.split("/").filter(part => part.startsWith(":"))) !== undefined) refuse("repeated path parameter");
  checkKeys(route, ROUTE_FIELDS, "route field", at);
  if (!["GET", "POST"].includes(route.method)) refuse("unknown route method");
  if (!["none", "key"].includes(route.auth)) refuse("unknown auth mode " + String(route.auth));
  const fields = Object.keys(SCOPE_VALUES).filter(field => route[field] !== undefined);
  if (fields.length > 1) refuse("more than one route scope (" + fields.join(", ") + ")");
  for (const field of fields) {
    if (!SCOPE_VALUES[field].includes(route[field])) refuse("unknown " + field + " " + String(route[field]));
    if (PUBLIC_SCOPES.includes(route[field]) !== (route.auth === "none")) refuse("auth mode disagrees with " + field);
  }
  if (route.idempotencyRequired !== undefined && route.idempotencyRequired !== true) refuse("idempotencyRequired is not true or absent");
  if (route.responseType !== undefined && !Object.hasOwn(responseTypes, route.responseType)) refuse("unknown response type");
  if (route.complianceTag !== undefined && !["effectful", "publication"].includes(route.complianceTag)) refuse("unknown compliance tag");
  if (typeof route.description !== "string" || !route.description) refuse("missing route description");
  if (!isRecord(route.rateLimit)) refuse("missing rate limit");
  checkKeys(route.rateLimit, ["windowSeconds", "max"], "rate limit field", at);
  if (![route.rateLimit.windowSeconds, route.rateLimit.max].every(value => Number.isSafeInteger(value) && value > 0))
    refuse("rate limit is not two positive integers");
}

function checkWire(route, shape, surface) {
  const at = route.method + " " + route.path;
  if (!isRecord(shape) || !isRecord(surface)) throw new Error("wire or surface entry is not an object: " + at);
  checkKeys(shape, ["response", "query", "body", "bodyOptional"], "wire field", at);
  if (route.method === "GET" && shape.body !== undefined) throw new Error("GET route declares a request body: " + at);
  if (shape.bodyOptional !== undefined && (shape.bodyOptional !== true || shape.body === undefined))
    throw new Error("bodyOptional is not true beside a body: " + at);
  if (shape.query !== undefined && !isRecord(shape.query)) throw new Error("query is not an object: " + at);
  for (const [name, query] of Object.entries(shape.query ?? {})) {
    const where = at + " query " + name;
    if (!isRecord(query) || !isRecord(query.schema)) throw new Error("query parameter has no schema: " + where);
    checkKeys(query, ["schema", "required"], "query field", where);
    if (query.required !== undefined && query.required !== true) throw new Error("query required is not true or absent: " + where);
  }
}

/** OpenAPI treats templates that differ only in parameter names as the same path. */
function checkTemplates(paths) {
  const clash = repeated(paths.map(path => path.replace(/\{[^}]+\}/g, "{}")));
  if (clash !== undefined) throw new Error("ambiguous path template: " + clash);
}

/** A detached copy that serializes to exactly what was declared. JSON drops undefined members and functions and turns
 * NaN into null, so a value that does not survive the round trip would publish a looser schema than the source. */
function plainJson(value, at) {
  let copy;
  try { copy = JSON.parse(JSON.stringify(value)); }
  catch (error) { throw new Error("not serializable as JSON: " + at, { cause: error }); }
  if (!isDeepStrictEqual(copy, value)) throw new Error("value would change when written as JSON: " + at);
  return copy;
}

/** WireSchema's vocabulary. An unlisted keyword could hide a reference that checkSchema never follows. */
const SCHEMA_KEYWORDS = ["type", "$ref", "properties", "required", "additionalProperties", "minItems", "maxItems", "uniqueItems",
  "items", "oneOf", "anyOf", "enum", "const", "pattern", "minLength", "maxLength", "minimum", "maximum", "description"];
const SCHEMA_TYPES = ["object", "array", "string", "integer", "number", "boolean", "null"];
const SCHEMA_REF = "#/components/schemas/";

function checkSchema(schema, schemas, at) {
  const refuse = reason => { throw new Error(reason + " at " + at); };
  if (!isRecord(schema)) refuse("schema is not an object");
  checkKeys(schema, SCHEMA_KEYWORDS, "schema keyword", at);
  if (schema.$ref !== undefined) {
    if (typeof schema.$ref !== "string" || !schema.$ref.startsWith(SCHEMA_REF) || !Object.hasOwn(schemas, schema.$ref.slice(SCHEMA_REF.length)))
      refuse("unresolved schema reference: " + JSON.stringify(schema.$ref));
    // The client generator and openapi-compat.mjs read only the target, so a sibling constraint would be lost.
    if (Object.keys(schema).length !== 1) refuse("schema reference has sibling keywords");
  }
  if (schema.type !== undefined && !SCHEMA_TYPES.includes(schema.type)) refuse("unknown schema type");
  if (schema.type === "array" && schema.items === undefined) refuse("array schema has no items");
  const { properties = {}, required = [] } = schema;
  if (!isRecord(properties)) refuse("schema properties is not an object");
  if (!Array.isArray(required) || repeated(required) !== undefined || required.some(name => typeof name !== "string" || !Object.hasOwn(properties, name)))
    refuse("schema requires an undeclared or repeated property");
  for (const [name, child] of Object.entries(properties)) checkSchema(child, schemas, at + "." + name);
  if (schema.items !== undefined) checkSchema(schema.items, schemas, at + "[]");
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== "boolean")
    checkSchema(schema.additionalProperties, schemas, at + ".*");
  for (const key of ["enum", "oneOf", "anyOf"]) {
    if (schema[key] === undefined) continue;
    if (!Array.isArray(schema[key]) || !schema[key].length) refuse("schema " + key + " is not a non-empty list");
    if (key !== "enum") schema[key].forEach((branch, index) => checkSchema(branch, schemas, at + " " + key + "[" + index + "]"));
  }
}

function checkedComponents(schemas) {
  const components = Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [name, plainJson(schema, "schema " + name)]));
  for (const [name, schema] of Object.entries(components)) {
    // Names become TypeScript type names. An integer-like name would also jump ahead of declaration order.
    if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) throw new Error("malformed schema name: " + name);
    checkSchema(schema, components, "schema " + name);
    // openapi-compat.mjs follows one reference, so a change behind an alias would pass as compatible.
    if (schema.$ref !== undefined) throw new Error("schema is only an alias: " + name);
  }
  return components;
}

function checkedOperation(value, schemas, at) {
  const operation = plainJson(value, at);
  for (const parameter of operation.parameters) checkSchema(parameter.schema, schemas, at + " " + parameter.in + " " + parameter.name);
  for (const { schema } of Object.values(operation.requestBody?.content ?? {})) checkSchema(schema, schemas, at + " body");
  for (const [status, { content }] of Object.entries(operation.responses))
    for (const { schema } of Object.values(content)) checkSchema(schema, schemas, at + " response " + status);
  return operation;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (err) { console.error(err.message); process.exitCode = 1; }
}
