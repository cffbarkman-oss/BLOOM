#!/usr/bin/env node
/**
 * The HTTP route reference, generated from the route table.
 *
 * docs/serve.md hand-listed endpoints, and nothing checked the list against @bark/api's ROUTES. This
 * generates docs/routes.md from the table and fails when: the generated file is stale; a path is declared
 * twice; docs/serve.md mentions an endpoint the table does not have; a route has no declared CLI counterpart
 * or reason; or a declared CLI command is not in docs/commands.json. Policy scope, idempotency,
 * implementation status and evidence shapes are also required.
 *
 * validateRoutesDoc and renderRoutesDoc are pure, and importing this file reads and writes nothing.
 *
 * Usage: node scripts/routes-doc.mjs [--check]
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const NL = String.fromCharCode(10);

// Every route field that carries a policy scope. A field missing here fails validation, so a new
// route family cannot be left out of the policy table unnoticed.
const SCOPE_FIELDS = [
  "launchpadScope", "marketScope", "intelScope", "socialScope", "r1Scope", "r2Scope", "notifyScope",
  "webhookScope", "watchlistScope", "searchScope", "walletTrackingScope", "moderationScope", "creatorScope",
  "supportScope", "listingScope", "paperScope", "rankingScope", "privacyScope", "helpContentScope",
];
// requiredScope is an ordinary key scope of an infrastructure route, not a policy of a route family.
const KEY_SCOPE_FIELD = "requiredScope";
const SCOPED_PATH = /^\/(launchpad|market|intel|social|notifications|v1\/views\/r[12])\//;
const SERVICE_PATH = /^\/(market|intel|social)\//;
// Only a route with a policy has these fields in docs/surfaces.json.
const POLICY_FIELDS = ["method", "scope", "idempotencyRequired", "status", "whenUnconfigured", "evidenceShape"];

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.trim().length > 0;
const isCount = (value) => Number.isSafeInteger(value) && value > 0;
// A pipe or a line break inside a value would add a column or a row to a Markdown table.
const breaksTable = (value) => /[|\r\n]/.test(value);

/** The policy the route table declares. It is undefined outside the scoped families. */
function routePolicy(route) {
  const declared = SCOPE_FIELDS.filter((field) => route[field] !== undefined);
  if (declared.length === 0 && !SCOPED_PATH.test(route.path)) return undefined;
  // The launchpad table labels the fail-closed frontier stubs. Market routes instead have
  // metadata-only handlers that return a different 501 when their injected service is absent.
  const requiresConfiguration = declared.some((field) => field !== "launchpadScope") || SERVICE_PATH.test(route.path);
  const status = requiresConfiguration ? "requires-configuration"
    : route.description.endsWith("(frontier pending)") ? "frontier-pending" : "scaffold";
  return { scope: route[declared[0]], requiresConfiguration, status };
}

/** Problems that stop a route from being cross-checked or rendered as one row. */
function routeProblems(route, position) {
  if (!isRecord(route)) return ["route table entry " + position + " is not a route"];
  if (typeof route.path !== "string" || !/^\/[A-Za-z0-9:._/-]*$/.test(route.path)) return ["route table entry " + position + " has no usable path"];
  if (route.method !== "GET" && route.method !== "POST") return [route.path + " has an unknown method"];
  const problems = [];
  const name = route.method + " " + route.path;
  if (route.auth !== "none" && route.auth !== "key") problems.push(name + " has an unknown auth mode");
  if (!isCount(route.rateLimit?.max) || !isCount(route.rateLimit?.windowSeconds)) problems.push(name + " has no usable rate limit");
  if (route.responseType !== undefined && !["json", "html", "svg", "text"].includes(route.responseType)) problems.push(name + " has an unknown response type");
  if (typeof route.description !== "string" || route.description.trim().length < 8) problems.push(name + " has no description");
  else if (breaksTable(route.description)) problems.push(name + " has a description that breaks the table");
  if (route.idempotencyRequired !== undefined && typeof route.idempotencyRequired !== "boolean") problems.push(name + " has an idempotency flag that is not a boolean");
  const scopes = Object.keys(route).filter((field) => field.endsWith("Scope") && field !== KEY_SCOPE_FIELD && route[field] !== undefined);
  for (const field of scopes) {
    if (!SCOPE_FIELDS.includes(field)) problems.push(name + " has an unknown scope field: " + field);
    if (!isText(route[field]) || breaksTable(route[field])) problems.push(name + " has no usable value for " + field);
  }
  if (scopes.length > 1) problems.push(name + " has more than one policy scope: " + scopes.join(", "));
  return problems;
}

/** Where the declared policy of a scoped route differs from the compiled route table. */
function policyProblems(route, entry, policy) {
  const problems = [];
  if (entry.method !== route.method) problems.push(route.path + " has a method that disagrees with the route table");
  if (policy.scope === undefined || entry.scope !== policy.scope) problems.push(route.path + " has a scope that disagrees with the route table");
  if (entry.idempotencyRequired !== (route.idempotencyRequired === true)) {
    problems.push(route.path + " has an idempotency requirement that disagrees with the route table");
  }
  if (entry.status !== policy.status) problems.push(route.path + " has an incorrect implementation status; expected " + policy.status);
  if (policy.requiresConfiguration && (entry.whenUnconfigured?.status !== 501 || entry.whenUnconfigured?.code !== "not_implemented")) {
    problems.push(route.path + " must document the unconfigured-service 501 not_implemented response");
  }
  if (!policy.requiresConfiguration && entry.whenUnconfigured !== undefined) {
    problems.push(route.path + " must distinguish a launchpad denial from the service configuration error");
  }
  if (!isText(entry.evidenceShape)) problems.push(route.path + " has no evidence shape");
  else if (breaksTable(entry.evidenceShape)) problems.push(route.path + " has an evidence shape that breaks the table");
  return problems;
}

/**
 * Every disagreement between the route table and the documents that describe it, in a fixed order.
 * An empty list is the only passing result. Missing or malformed input is a problem, never a throw.
 *
 * `routes` is ROUTES of @bark/api, `surfaces` the routes object of docs/surfaces.json, `commands` the
 * commands list of docs/commands.json and `serve` the text of docs/serve.md.
 */
export function validateRoutesDoc(input) {
  const { routes, surfaces, commands, serve } = input ?? {};
  const problems = [];
  if (!Array.isArray(routes) || routes.length === 0) problems.push("the route table is missing or empty");
  if (!isRecord(surfaces)) problems.push("docs/surfaces.json has no routes object");
  if (!Array.isArray(commands) || commands.length === 0) problems.push("docs/commands.json has no commands");
  if (!isText(serve)) problems.push("docs/serve.md is missing or empty");
  // Cross-checks against an absent document would only repeat one cause once per route.
  if (problems.length > 0) return problems;

  for (const [index, route] of routes.entries()) problems.push(...routeProblems(route, index + 1));
  for (const [index, command] of commands.entries()) {
    if (!isText(command?.name) || breaksTable(command.name)) problems.push("docs/commands.json entry " + (index + 1) + " has no usable name");
  }
  // The checks below read these fields of every route and command.
  if (problems.length > 0) return problems;

  // a Set collapses duplicates; a route declared twice would answer once and hide its second handler, unseen
  const pathList = routes.map((route) => route.path);
  const paths = new Set(pathList);
  for (const path of pathList.filter((value, index, all) => all.indexOf(value) !== index)) {
    problems.push("the route table repeats " + path);
  }

  // every route has a documented CLI counterpart or a stated reason, and nothing extra is declared
  const names = new Set(commands.map((command) => command.name));
  for (const path of paths) {
    if (!Object.hasOwn(surfaces, path)) problems.push("route " + path + " has no entry in docs/surfaces.json");
  }
  for (const [path, entry] of Object.entries(surfaces)) {
    if (!paths.has(path)) problems.push("docs/surfaces.json describes " + path + ", which is not a route");
    if (!isRecord(entry)) {
      problems.push(path + " has a malformed entry in docs/surfaces.json");
      continue;
    }
    if (entry.cli === null) {
      if (typeof entry.why !== "string" || entry.why.trim().length < 10) problems.push(path + " has no CLI counterpart and no reason");
    } else if (typeof entry.cli !== "string") problems.push(path + " has a cli value that is not text or null");
    else if (!names.has(entry.cli)) problems.push(path + " names CLI command " + entry.cli + ", which docs/commands.json does not have");
  }

  // The newer surfaces carry policies beyond auth mode. Check the declared metadata against
  // the compiled API contract, not just the existence of a CLI mapping.
  for (const route of routes) {
    const entry = Object.hasOwn(surfaces, route.path) ? surfaces[route.path] : undefined;
    if (!isRecord(entry)) continue; // reported above
    const policy = routePolicy(route);
    if (policy !== undefined) {
      problems.push(...policyProblems(route, entry, policy));
      continue;
    }
    // A route that loses its scope would otherwise just vanish from the policy table.
    for (const field of POLICY_FIELDS) {
      if (entry[field] !== undefined) problems.push(route.path + " documents " + field + " but the route table gives it no policy scope");
    }
  }

  // every endpoint serve.md mentions must exist in the table
  const endpoints = new Set(routes.map((route) => route.method + " " + route.path));
  const mentions = [...serve.matchAll(/\b(GET|POST|PUT|PATCH|DELETE) (\/[A-Za-z0-9:._/-]+)/g)];
  if (mentions.length === 0) problems.push("docs/serve.md mentions no route");
  for (const [, method, mentioned] of mentions) {
    const endpoint = method + " " + mentioned.replace(/[.,)]+$/, "");
    if (!endpoints.has(endpoint)) problems.push("docs/serve.md mentions " + endpoint + " but the route table does not have it");
  }
  return problems;
}

const HEADING = [
  "# Routes",
  "",
  "Generated from the route table in @bark/api. Regenerate with node scripts/routes-doc.mjs.",
  "",
  "The CLI column is the counterpart a local operator has, or none with a reason in docs/surfaces.json.",
  "",
  "| Method | Path | Auth | Rate limit | Type | CLI | What it does |",
  "| --- | --- | --- | --- | --- | --- | --- |",
];
const POLICY_HEADING = [
  "",
  "## Launchpad, market, intelligence, social, notifications, webhooks, watchlists, search, wallet tracking, moderation, creator content, support, listing workflow, paper records, privacy, help content and R1/R2 view route policies",
  "",
  "These are scaffold contracts, not production approval. A launchpad scaffold needs the injected account-scoped ports and explicit grant; the frontier-pending routes always deny valid effect requests with 501. All market, intelligence and social routes need a configured service; otherwise a valid request returns 501 not_implemented, distinct from a financial frontier denial. Social routes also require a verified read credential with an explicit trusted host principal binding; read+social-write additionally requires an explicit host write grant. Trade and admin do not imply social authority. Social mutations return acknowledgement only, not a historical private response or permission to publish. R1 views additionally require an explicit launchpad:read account binding and an opt-in synthetic-only read service; all financial effects remain unavailable. R2 views require explicit synthetic configuration and exact read scope (admin for listing operations); private data also requires host binding, and watchlist alerts and embed are off by default. Notification inbox reads and acknowledgements require explicit synthetic configuration, exact read scope and a separate host-bound user; acknowledgement additionally requires the explicit social-write grant. Acknowledgement by owned item is inherently idempotent and accepts no body or retry key; all notification responses are private and no-store. Webhook subscriptions and delivery logs require an explicitly configured synthetic-only host, an exact read credential and current owner binding; mutations additionally require the distinct webhook write grant. Creation discloses a generated secret once and never dispatches an event. Non-test publication is refused, and all webhook responses are no-store. Watchlists and observed market threshold rules require an explicitly configured synthetic backend and current owner binding with exact read scope; mutations additionally need a distinct watchlist write grant. All responses are no-store. HTTP manages metadata only, with no observation ingest, evaluation or dispatch. Search requires explicit synthetic configuration and a bound read principal. All search responses are no-store; current visibility is applied before ranks, counts and suggestions. Wallet tracking is private, synthetic-only and off by default (Q14); read and host principal binding are required, and list mutations additionally need the explicit social-write grant. Moderation requires a current host-bound read principal and synthetic workspace; queue and overdue sweep require admin or global moderation grants; decisions require the global Bark moderator role; assigned independent reviewers can read only their assigned cases, and all mutations require an explicit host write grant. Report and affected-user appeal paths confer no staff authority. Raw evidence references, reporter identities and audit journals are never HTTP responses. Overdue escalation records status only. Creator content is synthetic-only, private and no-store, requires exact read scope and a trusted current host-bound owner; mutations require the separate creator write grant and a retry key. Metadata validation is not launch approval. Submission records a pending request only; publication is local, not a delivery service. Support is synthetic-only, private and no-store; exact read scope and host binding are required. User paths require opening requester ownership, admin paths require a trusted support admin grant and both mutations require a write grant and expected version. Attachment content is screened and never persisted, only metadata. SLA is reporting only; exports are redacted; no approval, compensation, deletion or payment route exists. Listing workflow requires exact admin credentials and a distinct current host-bound requester, listing reviewer or assigned independent reviewer role. Mutations need explicit write grant and retry key; receipts alone acknowledge recorded transitions. Default admission is unchanged; appeals never relist. Removal notices are redacted, separately granted synthetic public reads, off by default. Paper records require explicit synthetic configuration, exact read credentials and a current owner binding; record mutations require a separate write grant and retry key. No HTTP quote or fill submission, limit matching or real execution is available. History and exports are private, simulated and no-store. Privacy requests require explicit synthetic configuration and a current owner binding plus exact read scope; creation also needs the privacy write grant. The separate exact admin scope and review grant permit status metadata only; running a registered request needs the run grant. Only the current bound owner may fetch a completed unexpired export bundle. The request status indicates review-required for unresolved retention, never implies actual legal erasure, and privacy responses are no-store. Help content requires an explicitly configured synthetic host with a read credential and current principal role. Editorial reads are restricted to authors and reviewers; publication requires a different reviewer and Q05 compliance. Draft or review copy cannot appear on published reads or search; revisions are bound to locale and expected version. Responses are no-store.",
  "",
  "A true idempotency requirement means an Idempotency-Key is required. Evidence has explicit state (observed, unknown or unavailable), source, observation time and coverage. Missing observation values remain null. Market and intelligence evidence entries also carry method, kind, confidence and modelCard; market coverage counts may be unknown. Base-unit amounts are decimal strings on the wire.",
  "",
  "| Method | Path | Scope | Idempotency-Key required | Status | Evidence shape |",
  "| --- | --- | --- | --- | --- | --- |",
];
const tableRow = (cells) => "| " + cells.join(" | ") + " |";

/**
 * The bytes of docs/routes.md, from the same input as validateRoutesDoc takes. Input that does not
 * validate throws, so no page can miss a row or show undefined.
 */
export function renderRoutesDoc(input) {
  const problems = validateRoutesDoc(input);
  if (problems.length > 0) throw new Error("cannot render the route reference: " + problems.join("; "));
  const { routes, surfaces } = input;
  const out = [...HEADING];
  for (const route of routes) {
    const limit = route.rateLimit.max + " / " + route.rateLimit.windowSeconds + "s";
    out.push(tableRow([route.method, route.path, route.auth, limit, route.responseType ?? "json", surfaces[route.path].cli ?? "none", route.description]));
  }
  out.push(...POLICY_HEADING);
  for (const route of routes.filter((candidate) => routePolicy(candidate) !== undefined)) {
    const entry = surfaces[route.path];
    const status = entry.whenUnconfigured
      ? entry.status + "; " + entry.whenUnconfigured.status + " " + entry.whenUnconfigured.code + " when unconfigured"
      : entry.status === "frontier-pending" ? "frontier-pending (501)" : entry.status;
    out.push(tableRow([route.method, route.path, entry.scope, entry.idempotencyRequired ? "yes" : "no", status, entry.evidenceShape]));
  }
  out.push("");
  return out.join(NL);
}

async function main() {
  const root = process.cwd();
  const readJson = (path) => {
    try { return JSON.parse(readFileSync(join(root, path), "utf8")); }
    catch (error) { throw new Error("cannot read " + path + ": " + error.message); }
  };
  const { ROUTES: routes } = await import(pathToFileURL(join(root, "packages/api/dist/src/routes.js")).href);
  const input = {
    routes,
    surfaces: readJson("docs/surfaces.json")?.routes,
    commands: readJson("docs/commands.json")?.commands,
    serve: readFileSync(join(root, "docs/serve.md"), "utf8"),
  };
  const problems = validateRoutesDoc(input);
  if (problems.length > 0) {
    console.log("route reference failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exitCode = 1;
    return;
  }
  const rendered = renderRoutesDoc(input);
  if (!process.argv.includes("--check")) {
    writeFileSync(join(root, "docs/routes.md"), rendered);
    console.log("wrote docs/routes.md: " + routes.length + " routes");
  } else if (readFileSync(join(root, "docs/routes.md"), "utf8") !== rendered) {
    console.log("docs/routes.md is stale; run node scripts/routes-doc.mjs");
    process.exitCode = 1;
  } else {
    console.log("route reference ok: " + routes.length + " routes described");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); } catch (error) { console.error("route reference failed: " + error.message); process.exitCode = 1; }
}
