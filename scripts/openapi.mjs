#!/usr/bin/env node
/** Deterministic OpenAPI + standalone TypeScript client contract generator (no dependencies). */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { ROUTES, WIRE_ROUTES, WIRE_SCHEMAS, IDEMPOTENCY_KEY_HEADER, MARKET_CANDLE_PATH, MARKET_CANDLE_IDENTIFIER_PATTERN } from "@bark/api";
import { breakingChanges, changelogCovers, contractDigest } from "./openapi-compat.mjs";
import { resolveBaseRef } from "./base-ref.mjs";

const readJSON = path => JSON.parse(readFileSync(path, "utf8"));
const ref = name => ({ $ref: "#/components/schemas/" + name });
const schemaContent = (schema, mime = "application/json") => ({ [mime]: { schema } });
const idempotency = { type: "string", minLength: 1, maxLength: 128, pattern: "^[!-+\\x2D-~]+$" };
// Bearer credentials are supplied by the host/transport, not by generated client methods.
// Use distinct named HTTP schemes for non-OAuth scopes; security arrays stay empty per OAS.
const scopesFor = route => route.auth === "none" ? [] : [
  route.launchpadScope ?? route.requiredScope ?? route.marketScope ?? route.intelScope ?? route.r1Scope ?? route.r2Scope ??
  (route.listingScope !== undefined || route.privacyScope?.startsWith("admin+") ? "admin" : route.privacyScope !== undefined || route.socialScope !== undefined || route.notifyScope !== undefined || route.searchScope !== undefined || route.walletTrackingScope !== undefined || route.moderationScope !== undefined || route.creatorScope !== undefined || route.supportScope !== undefined || route.paperScope !== undefined ? "read" : route.method === "POST" ? "trade" : "read"),
  ...(route.socialScope !== undefined ? ["social:principal"] : []),
  ...(route.notifyScope !== undefined ? ["notification:principal"] : []),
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

export function generateOpenAPI(routes, wire, schemas, surfaces, version) {
  const paths = {};
  const seen = new Set();
  const schemes = {};
  for (const route of routes) {
    const shape = wire[route.path];
    const surface = surfaces[route.path];
    if (!shape || !surface || seen.has(route.path)) throw new Error("missing or duplicate wire/surface entry: " + route.path);
    seen.add(route.path);
    const scope = route.launchpadScope ?? route.marketScope ?? route.intelScope ?? route.socialScope ?? route.r1Scope ?? route.r2Scope ?? route.notifyScope ?? route.searchScope ?? route.walletTrackingScope ?? route.moderationScope ?? route.creatorScope ?? route.supportScope ?? route.listingScope ?? route.paperScope ?? route.privacyScope;
    if (scope !== undefined) {
      const expectedStatus = route.launchpadScope !== undefined
        ? route.description.endsWith("(frontier pending)") ? "frontier-pending" : "scaffold"
        : "requires-configuration";
      if (surface.method !== route.method || surface.scope !== scope ||
          surface.idempotencyRequired !== (route.idempotencyRequired === true) || surface.status !== expectedStatus ||
          (expectedStatus === "requires-configuration" &&
            (surface.whenUnconfigured?.status !== 501 || surface.whenUnconfigured?.code !== "not_implemented")))
        throw new Error("surface metadata disagrees with route policy: " + route.path);
    }
    const path = route.path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, "{$1}");
    const params = [...route.path.matchAll(/:([A-Za-z][A-Za-z0-9]*)/g)].map(match =>
      ({ name: match[1], in: "path", required: true, schema:
        route.walletTrackingScope !== undefined && match[1] === "trackingId"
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
      if (route.launchpadScope || route.marketScope === "admin" || route.socialScope || route.r1Scope || route.r2Scope || route.notifyScope || route.searchScope || route.walletTrackingScope || route.moderationScope || route.creatorScope || route.supportScope || route.listingScope || route.paperScope || route.privacyScope || route.requiredScope)
        responses["403"] = error("Required grant missing");
    }
    responses["404"] = error("Record not found or route disabled");
    if (route.idempotencyRequired || (route.supportScope && route.method === "POST")) responses["409"] = error("Conflicting request or uncertain recorded outcome");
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
      if (route.launchpadScope || route.marketScope || route.intelScope || route.socialScope || route.r1Scope || route.r2Scope || route.notifyScope || route.searchScope || route.walletTrackingScope || route.moderationScope || route.creatorScope || route.supportScope || route.listingScope || route.paperScope || route.privacyScope ||
          route.requiredScope === "admin" || (route.path === "/health" && code === "200")) {
        result.headers = { ...result.headers, "Cache-Control": { required: true,
          schema: { type: "string", const: "no-store" }, description: "Do not store this response." } };
      }
      // The process-wide limiter can return early before route dispatch. Only
      // a dispatched search response adds the referrer directive.
      if (route.searchScope !== undefined || route.walletTrackingScope !== undefined || route.moderationScope !== undefined || route.creatorScope !== undefined || route.supportScope !== undefined || route.listingScope !== undefined || route.paperScope !== undefined || route.privacyScope !== undefined) {
        result.headers = { ...result.headers, "Referrer-Policy": { required: false,
          schema: { type: "string", const: "no-referrer" }, description: route.privacyScope !== undefined ? "Privacy responses suppress referrer data." : route.searchScope !== undefined ? "Search responses suppress referrer data." : route.walletTrackingScope !== undefined ? "Wallet tracking responses suppress referrer data." : route.moderationScope !== undefined ? "Moderation responses suppress referrer data." : route.supportScope !== undefined ? "Support responses suppress referrer data." : route.listingScope !== undefined ? "Listing responses suppress referrer data." : route.paperScope !== undefined ? "Paper record responses suppress referrer data." : "Creator content responses suppress referrer data." } };
      }
    }
    const operation = {
      operationId: route.method.toLowerCase() + route.path.split("/").filter(Boolean).map(s => s.replace(/^:/, "by-")
        .split(/[-.]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join("")).join(""),
      summary: route.description,
      ...(route.complianceTag ? { tags: [route.complianceTag] } : {}),
      security: scopes.length ? [requirement] : [],
      "x-required-scopes": scopes,
      "x-rate-limit": route.rateLimit,
      "x-surface": surface,
      "x-client": frontier || legacyOrder ? "frontier-pending" : route.method === "GET" || route.path === "/launchpad/projects" ? "read-draft" : "excluded",
      parameters: params,
      ...(shape.body ? { requestBody: { required: !shape.bodyOptional, content: schemaContent(shape.body) } } : {}),
      responses,
    };
    paths[path] = { [route.method.toLowerCase()]: operation };
  }
  for (const path of [...Object.keys(wire), ...Object.keys(surfaces)]) {
    if (!seen.has(path)) throw new Error("wire/surface entry has no route: " + path);
  }
  const operationIds = Object.values(paths).flatMap(methods => Object.values(methods).map(op => op.operationId));
  if (new Set(operationIds).size !== operationIds.length) throw new Error("duplicate OpenAPI operation IDs");
  function checkRefs(value) {
    if (value === null || typeof value !== "object") return;
    if (typeof value.$ref === "string") {
      const prefix = "#/components/schemas/";
      if (!value.$ref.startsWith(prefix) || !Object.hasOwn(schemas, value.$ref.slice(prefix.length)))
        throw new Error("unresolved schema reference: " + value.$ref);
    }
    for (const child of Object.values(value)) checkRefs(child);
  }
  checkRefs(paths);
  checkRefs(schemas);
  return {
    openapi: "3.1.0", info: { title: "Bark HTTP API", version,
      description: "Recorded read and draft scaffold. No financial authority or production approval." },
    paths, components: { schemas, securitySchemes: schemes },
  };
}

const quote = value => JSON.stringify(value);
function tsType(schema) {
  if (schema.$ref) return schema.$ref.split("/").at(-1);
  if (Object.hasOwn(schema, "const")) return quote(schema.const);
  if (schema.enum) return schema.enum.map(quote).join(" | ");
  if (schema.oneOf || schema.anyOf) return (schema.oneOf ?? schema.anyOf).map(s => "(" + tsType(s) + ")").join(" | ");
  switch (schema.type) {
    case "string": return "string";
    case "integer": case "number": return "number";
    case "boolean": return "boolean";
    case "null": return "null";
    case "array": return "readonly (" + tsType(schema.items) + ")[]";
    case "object": {
      const props = Object.entries(schema.properties ?? {}).map(([name, s]) =>
        "readonly " + quote(name) + ((schema.required ?? []).includes(name) ? "" : "?") + ": " + tsType(s) + ";");
      if (schema.additionalProperties && schema.additionalProperties !== false)
        props.push("readonly [key: string]: " + (schema.additionalProperties === true ? "unknown" : tsType(schema.additionalProperties)) + ";");
      return props.length ? "{ " + props.join(" ") + " }" : "Readonly<Record<string, never>>";
    }
    default: return "unknown";
  }
}
const object = (properties, required = Object.keys(properties)) => ({ type: "object", properties, required, additionalProperties: false });
export function renderClient(doc) {
  const lines = [
    "// Generated by scripts/openapi.mjs --write. Do not edit.",
    'import type { Schema } from "./schema.js";',
    "",
    ...Object.entries(doc.components.schemas).map(([name, schema]) => "export type " + name + " = " + tsType(schema) + ";"),
    "",
    "export type FrontierPending = { readonly status: 501; readonly error: { readonly code: \"frontier-pending\"; readonly message: string } };",
  ];
  const inputs = [], outputs = [], contracts = {};
  for (const [path, methods] of Object.entries(doc.paths)) for (const [method, op] of Object.entries(methods)) {
    if (op["x-client"] === "excluded") continue;
    const route = method.toUpperCase() + " " + path.replace(/\{([^}]+)\}/g, ":$1");
    const groups = {}, required = [];
    for (const loc of ["path", "query"]) {
      const params = op.parameters.filter(p => p.in === loc);
      if (params.length) {
        const key = loc === "path" ? "params" : "query";
        const obligatory = params.filter(p => p.required).map(p => p.name);
        groups[key] = object(Object.fromEntries(params.map(p => [p.name, p.schema])), obligatory);
        if (obligatory.length) required.push(key);
      }
    }
    if (op["x-client"] === "frontier-pending") {
      // No effect body, auth header, or retry token is accepted by local frontier denials.
      inputs.push("  readonly " + quote(route) + ": " + tsType(object(groups, required)) + ";");
      outputs.push("  readonly " + quote(route) + ": FrontierPending;");
      contracts[route] = { path, method: method.toUpperCase(), input: object(groups, required), frontier: true };
      continue;
    }
    const header = op.parameters.find(p => p.in === "header" && p.name === "Idempotency-Key");
    if (header) { groups.idempotencyKey = header.schema; required.push("idempotencyKey"); }
    if (op.requestBody) { groups.body = op.requestBody.content["application/json"].schema; if (op.requestBody.required) required.push("body"); }
    const [status, result] = Object.entries(op.responses).find(([code]) => /^2/.test(code));
    const [mime, content] = Object.entries(result.content)[0];
    const input = object(groups, required);
    inputs.push("  readonly " + quote(route) + ": " + tsType(input) + ";");
    outputs.push("  readonly " + quote(route) + ": " + tsType(content.schema) + ";");
    const responses = Object.fromEntries(Object.entries(op.responses).map(([code, result]) => [
      code, { content: result.content, ...(result.headers ? { headers: result.headers } : {}) },
    ]));
    contracts[route] = { path, method: method.toUpperCase(), input, status: Number(status), mime, output: content.schema, responses };
  }
  lines.push("export interface Inputs {", ...inputs, "}", "export interface Outputs {", ...outputs, "}",
    "export type Operation = keyof Inputs;", "",
    "export interface ClientResponseContract { readonly content: Readonly<Record<string, { readonly schema: Schema }>>;",
    "  readonly headers?: Readonly<Record<string, { readonly required: boolean; readonly schema: Schema; readonly description?: string }>>; }",
    "export interface ClientContract { readonly path: string; readonly method: string; readonly input: Schema;",
    "  readonly frontier?: true; readonly status?: number; readonly mime?: string; readonly output?: Schema;",
    "  readonly responses?: Readonly<Record<string, ClientResponseContract>>; }",
    "export const schemas: Readonly<Record<string, Schema>> = " + JSON.stringify(doc.components.schemas) + ";",
    "export const contracts: Readonly<Record<Operation, ClientContract>> = " + JSON.stringify(contracts) + ";", "");
  return lines.join("\n");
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
    for (const [path, value] of artifacts) writeFileSync(path, value);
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
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (err) { console.error(err.message); process.exitCode = 1; }
}
