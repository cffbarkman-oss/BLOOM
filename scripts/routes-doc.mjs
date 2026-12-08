#!/usr/bin/env node
/**
 * The HTTP route reference, generated from the route table.
 *
 * docs/serve.md hand-listed endpoints, and nothing checked the list against @bark/api's ROUTES. This
 * generates docs/routes.md from the table and fails when: the generated file is stale; docs/serve.md
 * mentions a path the table does not have; a route has no declared CLI counterpart or reason; or a
 * declared CLI command does not exist in docs/commands.json. Launchpad, market, intelligence and social scope,
 * idempotency, implementation status and evidence shapes are also required.
 *
 * Usage: node scripts/routes-doc.mjs [--check]
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = process.cwd();
const NL = String.fromCharCode(10);
const { ROUTES } = await import(pathToFileURL(join(ROOT, "packages/api/dist/src/routes.js")).href);
const surfaces = JSON.parse(readFileSync(join(ROOT, "docs/surfaces.json"), "utf8")).routes;
const commands = new Set(JSON.parse(readFileSync(join(ROOT, "docs/commands.json"), "utf8")).commands.map((command) => command.name));
const paths = new Set(ROUTES.map((route) => route.path));

const problems = [];
// a Set collapses duplicates; a route declared twice would answer once and hide the second handler
const pathList = ROUTES.map((route) => route.path);
for (const path of pathList.filter((value, index, all) => all.indexOf(value) !== index)) {
  problems.push("the route table repeats " + path);
}

for (const route of ROUTES) {
  if (typeof route.description !== "string" || route.description.length < 8) problems.push(route.method + " " + route.path + " has no description");
}

// every route has a documented CLI counterpart or a stated reason, and nothing extra is declared
for (const path of paths) {
  if (surfaces[path] === undefined) problems.push("route " + path + " has no entry in docs/surfaces.json");
}
for (const path of Object.keys(surfaces)) {
  if (!paths.has(path)) problems.push("docs/surfaces.json describes " + path + ", which is not a route");
  const entry = surfaces[path];
  if (entry.cli !== null && !commands.has(entry.cli)) problems.push(path + " names CLI command " + entry.cli + ", which docs/commands.json does not have");
  if (entry.cli === null && (typeof entry.why !== "string" || entry.why.length < 10)) problems.push(path + " has no CLI counterpart and no reason");
}

// The newer surfaces carry policies beyond auth mode. Check the declared metadata against
// the compiled API contract, not just the existence of a CLI mapping.
const scopedRoutes = ROUTES.filter((route) => route.webhookScope !== undefined || route.watchlistScope !== undefined || route.searchScope !== undefined || route.walletTrackingScope !== undefined || route.moderationScope !== undefined || route.creatorScope !== undefined || route.supportScope !== undefined || route.listingScope !== undefined || route.paperScope !== undefined || route.rankingScope !== undefined || route.privacyScope !== undefined || route.helpContentScope !== undefined || route.marketScope !== undefined || /^\/(launchpad|market|intel|social|notifications|v1\/views\/r[12])\//.test(route.path));
for (const route of scopedRoutes) {
  const entry = surfaces[route.path];
  if (entry === undefined) continue; // reported above
  const scope = route.launchpadScope ?? route.marketScope ?? route.intelScope ?? route.socialScope ?? route.r1Scope ?? route.r2Scope ?? route.notifyScope ?? route.webhookScope ?? route.watchlistScope ?? route.searchScope ?? route.walletTrackingScope ?? route.moderationScope ?? route.creatorScope ?? route.supportScope ?? route.listingScope ?? route.paperScope ?? route.rankingScope ?? route.privacyScope ?? route.helpContentScope;
  if (entry.method !== route.method) problems.push(route.path + " has a method that disagrees with the route table");
  if (scope === undefined || entry.scope !== scope) problems.push(route.path + " has a scope that disagrees with the route table");
  if (entry.idempotencyRequired !== (route.idempotencyRequired === true)) {
    problems.push(route.path + " has an idempotency requirement that disagrees with the route table");
  }
  // The launchpad table labels the fail-closed frontier stubs. Market routes instead have
  // metadata-only handlers that return a different 501 when their injected service is absent.
  const requiresConfiguration = route.marketScope !== undefined || route.path.startsWith("/market/") || route.path.startsWith("/intel/") || route.path.startsWith("/social/") || route.r1Scope !== undefined || route.r2Scope !== undefined || route.notifyScope !== undefined || route.webhookScope !== undefined || route.watchlistScope !== undefined || route.searchScope !== undefined || route.walletTrackingScope !== undefined || route.moderationScope !== undefined || route.creatorScope !== undefined || route.supportScope !== undefined || route.listingScope !== undefined || route.paperScope !== undefined || route.rankingScope !== undefined || route.privacyScope !== undefined || route.helpContentScope !== undefined;
  const status = requiresConfiguration ? "requires-configuration"
    : route.description.endsWith("(frontier pending)") ? "frontier-pending" : "scaffold";
  if (entry.status !== status) problems.push(route.path + " has an incorrect implementation status; expected " + status);
  if (requiresConfiguration && (entry.whenUnconfigured?.status !== 501 || entry.whenUnconfigured?.code !== "not_implemented")) {
    problems.push(route.path + " must document the unconfigured-service 501 not_implemented response");
  }
  if (!requiresConfiguration && entry.whenUnconfigured !== undefined) {
    problems.push(route.path + " must distinguish a launchpad denial from the service configuration error");
  }
  if (typeof entry.evidenceShape !== "string" || entry.evidenceShape.trim().length === 0) {
    problems.push(route.path + " has no evidence shape");
  }
}

// every path serve.md mentions must exist in the table
const serve = readFileSync(join(ROOT, "docs/serve.md"), "utf8");
for (const match of serve.matchAll(/\b(GET|POST) (\/[A-Za-z0-9:._/-]+)/g)) {
  const path = match[2].replace(/[.,)]+$/, "");
  if (!paths.has(path)) problems.push("docs/serve.md mentions " + match[1] + " " + path + " but the route table does not have it");
}

const out = [
  "# Routes",
  "",
  "Generated from the route table in @bark/api. Regenerate with node scripts/routes-doc.mjs.",
  "",
  "The CLI column is the counterpart a local operator has, or none with a reason in docs/surfaces.json.",
  "",
  "| Method | Path | Auth | Rate limit | Type | CLI | What it does |",
  "| --- | --- | --- | --- | --- | --- | --- |",
];
for (const route of ROUTES) {
  const limit = route.rateLimit.max + " / " + route.rateLimit.windowSeconds + "s";
  const entry = surfaces[route.path];
  const cliCell = entry !== undefined && entry.cli !== null ? entry.cli : "none";
  out.push("| " + route.method + " | " + route.path + " | " + route.auth + " | " + limit + " | " + (route.responseType ?? "json") + " | " + cliCell + " | " + route.description + " |");
}
out.push("",
  "## Launchpad, market, intelligence, social, notifications, webhooks, watchlists, search, wallet tracking, moderation, creator content, support, listing workflow, paper records, privacy, help content and R1/R2 view route policies",
  "",
  "These are scaffold contracts, not production approval. A launchpad scaffold needs the injected account-scoped ports and explicit grant; the frontier-pending routes always deny valid effect requests with 501. All market, intelligence and social routes need a configured service; otherwise a valid request returns 501 not_implemented, distinct from a financial frontier denial. Social routes also require a verified read credential with an explicit trusted host principal binding; read+social-write additionally requires an explicit host write grant. Trade and admin do not imply social authority. Social mutations return acknowledgement only, not a historical private response or permission to publish. R1 views additionally require an explicit launchpad:read account binding and an opt-in synthetic-only read service; all financial effects remain unavailable. R2 views require explicit synthetic configuration and exact read scope (admin for listing operations); private data also requires host binding, and watchlist alerts and embed are off by default. Notification inbox reads and acknowledgements require explicit synthetic configuration, exact read scope and a separate host-bound user; acknowledgement additionally requires the explicit social-write grant. Acknowledgement by owned item is inherently idempotent and accepts no body or retry key; all notification responses are private and no-store. Webhook subscriptions and delivery logs require an explicitly configured synthetic-only host, an exact read credential and current owner binding; mutations additionally require the distinct webhook write grant. Creation discloses a generated secret once and never dispatches an event. Non-test publication is refused, and all webhook responses are no-store. Watchlists and observed market threshold rules require an explicitly configured synthetic backend and current owner binding with exact read scope; mutations additionally need a distinct watchlist write grant. All responses are no-store. HTTP manages metadata only, with no observation ingest, evaluation or dispatch. Search requires explicit synthetic configuration and a bound read principal. All search responses are no-store; current visibility is applied before ranks, counts and suggestions. Wallet tracking is private, synthetic-only and off by default (Q14); read and host principal binding are required, and list mutations additionally need the explicit social-write grant. Moderation requires a current host-bound read principal and synthetic workspace; queue and overdue sweep require admin or global moderation grants; decisions require the global Bark moderator role; assigned independent reviewers can read only their assigned cases, and all mutations require an explicit host write grant. Report and affected-user appeal paths confer no staff authority. Raw evidence references, reporter identities and audit journals are never HTTP responses. Overdue escalation records status only. Creator content is synthetic-only, private and no-store, requires exact read scope and a trusted current host-bound owner; mutations require the separate creator write grant and a retry key. Metadata validation is not launch approval. Submission records a pending request only; publication is local, not a delivery service. Support is synthetic-only, private and no-store; exact read scope and host binding are required. User paths require opening requester ownership, admin paths require a trusted support admin grant and both mutations require a write grant and expected version. Attachment content is screened and never persisted, only metadata. SLA is reporting only; exports are redacted; no approval, compensation, deletion or payment route exists. Listing workflow requires exact admin credentials and a distinct current host-bound requester, listing reviewer or assigned independent reviewer role. Mutations need explicit write grant and retry key; receipts alone acknowledge recorded transitions. Default admission is unchanged; appeals never relist. Removal notices are redacted, separately granted synthetic public reads, off by default. Paper records require explicit synthetic configuration, exact read credentials and a current owner binding; record mutations require a separate write grant and retry key. No HTTP quote or fill submission, limit matching or real execution is available. History and exports are private, simulated and no-store. Privacy requests require explicit synthetic configuration and a current owner binding plus exact read scope; creation also needs the privacy write grant. The separate exact admin scope and review grant permit status metadata only; running a registered request needs the run grant. Only the current bound owner may fetch a completed unexpired export bundle. The request status indicates review-required for unresolved retention, never implies actual legal erasure, and privacy responses are no-store. Help content requires an explicitly configured synthetic host with a read credential and current principal role. Editorial reads are restricted to authors and reviewers; publication requires a different reviewer and Q05 compliance. Draft or review copy cannot appear on published reads or search; revisions are bound to locale and expected version. Responses are no-store.",
  "",
  "A true idempotency requirement means an Idempotency-Key is required. Evidence has explicit state (observed, unknown or unavailable), source, observation time and coverage. Missing observation values remain null. Market and intelligence evidence entries also carry method, kind, confidence and modelCard; market coverage counts may be unknown. Base-unit amounts are decimal strings on the wire.",
  "",
  "| Method | Path | Scope | Idempotency-Key required | Status | Evidence shape |",
  "| --- | --- | --- | --- | --- | --- |",
);
for (const route of scopedRoutes) {
  const entry = surfaces[route.path];
  if (entry === undefined) continue;
  const status = entry.whenUnconfigured
    ? entry.status + "; " + entry.whenUnconfigured.status + " " + entry.whenUnconfigured.code + " when unconfigured"
    : entry.status === "frontier-pending" ? "frontier-pending (501)" : entry.status;
  out.push("| " + route.method + " | " + route.path + " | " + entry.scope + " | " +
    (entry.idempotencyRequired ? "yes" : "no") + " | " + status + " | " + entry.evidenceShape + " |");
}
out.push("");

const rendered = out.join(NL);

if (process.argv.includes("--check")) {
  if (problems.length > 0) {
    console.log("route reference failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  if (readFileSync(join(ROOT, "docs/routes.md"), "utf8") !== rendered) {
    console.log("docs/routes.md is stale; run node scripts/routes-doc.mjs");
    process.exit(1);
  }
  console.log("route reference ok: " + ROUTES.length + " routes described");
} else {
  if (problems.length > 0) {
    console.log("route reference failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  writeFileSync(join(ROOT, "docs/routes.md"), rendered);
  console.log("wrote docs/routes.md: " + ROUTES.length + " routes");
}
