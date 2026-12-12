import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import type { Server } from "node:http";
import fc from "fast-check";
import { ROUTES, R2_ROUTES, matchRoute, type PaperRecordMutationDto, type PaperViewSnapshotSource } from "@bark/api";
import { hashKey, KeyStore } from "@bark/auth";
import { ApiClientError, BarkApiClient, schemaProblems, type ApiError, type FetchTransport, type Inputs, type Operation, type Outputs, type Schema } from "@bark/api-client";
import { FileEventStore } from "@bark/runner";
import { createServer, type ServerOptions } from "@bark/server";
import { createFixture, draft, token, projectId, bigUnits, now, at } from "./fixtures/launchpad.synthetic.js";
import { privacyFixture, privacyOwnerBinding, privacyReviewBinding } from "./fixtures/privacy-contract.synthetic.js";
import { helpFixture, helpCases, helpAuthor, helpReviewer } from "./fixtures/help-content-contract.synthetic.js";
import { rankingFixture, rankingCases } from "./fixtures/rankings-contract.synthetic.js";
import { paperRecordsFixture } from "./fixtures/paper-records-contract.synthetic.js";
import { walletTrackingFixture, trackingAddress } from "./fixtures/wallet-tracking-contract.synthetic.js";
import { listingFixture, syntheticListingRequest, syntheticListingProject, listingBinding, listingRequesterBinding, listingAppealBinding, type ListingBinding } from "./fixtures/listing-contract.synthetic.js";
import { supportFixture, supportBinding, syntheticSupportCase } from "./fixtures/support-contract.synthetic.js";
import { creatorFixture, creatorBinding, syntheticCreatorProject, syntheticCreatorAnnouncement } from "./fixtures/creator-contract.synthetic.js";
import { moderationOptions } from "./fixtures/moderation-contract.synthetic.js";
import { searchFixture } from "./fixtures/search-contract.synthetic.js";
import { notificationFixture } from "./fixtures/notifications-contract.synthetic.js";
import { watchlistsFixture, syntheticWatchlistInput } from "./fixtures/watchlists-contract.synthetic.js";
import { webhooksFixture } from "./fixtures/webhooks-contract.synthetic.js";
import { socialFixture } from "./fixtures/social-contract.synthetic.js";
import { marketFixture } from "./fixtures/market-contract.synthetic.js";
import { legacyFixture } from "./fixtures/legacy-contract.synthetic.js";
import { readExample, denialExample, draftExample, verifyDocExamples, type DocExample } from "./fixtures/api-docs-contract.synthetic.js";
import { CommunityQueries, InMemoryCommunityRepository, ModerationWorkspace, PostingService, PreferenceStore, SocialBackend, type CommunityIdentity, type CommunityRecord, type RoleGrant } from "@bark/community";
import { PrivateWatchlistStore } from "@bark/market";
import { NotificationEngine } from "@bark/notify";
import type { MarketAlertObservation } from "@bark/alerts";
import { inMemoryCaseRepository } from "@bark/support";

interface OperationDocument {
  operationId: string;
  security: Record<string, string[]>[];
  "x-required-scopes": string[];
  "x-client": string;
  "x-rate-limit": { max: number; windowSeconds: number };
  parameters: { name: string; in: string; required: boolean; schema: Schema }[];
  responses: Record<string, {
    content: Record<string, { schema: Schema }>;
    headers?: Record<string, { required: boolean; schema: Schema }>;
  }>;
}
interface Document {
  openapi: string;
  info: { version: string };
  paths: Record<string, Record<string, OperationDocument>>;
  components: { schemas: Record<string, Schema>; securitySchemes: Record<string, unknown> };
}
const document = JSON.parse(readFileSync("docs/openapi.json", "utf8")) as Document;
const origin = "http://synthetic.invalid";
const docPath = (path: string) => path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, "{$1}");
const operationFor = (method: string, path: string) => document.paths[docPath(path)]?.[method.toLowerCase()];
const fixture = { synthetic: true, origin, clock: () => now };

interface ReadCase {
  path: string;
  params?: Record<string, string>;
  query?: Record<string, string | number>;
  token?: string;
  originHeader?: string;
}
const r1Cases: ReadCase[] = [
  { path: "/v1/views/r1/discovery", query: { mode: "paper", commitment: "confirmed" }, token },
  ...["studio", "project", "quote-review", "activity", "lifecycle", "claims", "community"].map(screen => ({
    path: "/v1/views/r1/" + screen + "/:projectId", params: { projectId }, query: { mode: "paper" }, token,
  })),
  ...["account", "support"].map(screen => ({
    path: "/v1/views/r1/" + screen, query: { mode: "paper" }, token,
  })),
];

const privacyReviewToken = "bk_synthetic-privacy-review-fixture";
const listingToken = "bk_synthetic-contract-request-admin";
const listingCases: ReadCase[] = [
  { path: "/v1/listing/queue", token: listingToken },
  { path: "/v1/listing/requests/:requestId", params: { requestId: syntheticListingRequest }, token: listingToken },
  { path: "/v1/listing/projects/:projectId/removal-notice", params: { projectId: syntheticListingProject } },
];
const supportCases: ReadCase[] = [
  { path: "/v1/support/cases/:caseId/export", params: { caseId: syntheticSupportCase }, token },
  { path: "/v1/support/admin/cases/:caseId/export", params: { caseId: syntheticSupportCase }, token },
  { path: "/v1/support/admin/queues", token },
  { path: "/v1/support/admin/sla", token },
];
const creatorCases: ReadCase[] = [
  { path: "/v1/creator/projects/:projectId/content", params: { projectId: syntheticCreatorProject }, token },
  { path: "/v1/creator/projects/:projectId/announcements/:announcementId",
    params: { projectId: syntheticCreatorProject, announcementId: syntheticCreatorAnnouncement }, token },
];
const moderationCases: ReadCase[] = [
  { path: "/v1/moderation/queue", query: { limit: 1, policyArea: "community", severity: "medium" }, token },
  { path: "/v1/moderation/cases", query: { limit: 1 }, token },
];
const searchCases: ReadCase[] = [{ path: "/v1/search", query: { q: "Aurora", limit: 1 }, token }];
function trackingCases(local: ReturnType<typeof walletTrackingFixture>): ReadCase[] {
  return [
    { path: "/v1/wallet-tracking", query: { limit: 1 }, token },
    { path: "/v1/wallet-tracking/:trackingId/activity", params: { trackingId: local.record.id }, query: { limit: 1 }, token },
    { path: "/v1/wallet-tracking/:trackingId/portfolio", params: { trackingId: local.record.id }, token },
    { path: "/v1/wallet-tracking/:trackingId/portfolio/history", params: { trackingId: local.record.id }, token },
  ];
}
function watchlistCases(local: ReturnType<typeof watchlistsFixture>): ReadCase[] {
  return [
    { path: "/v1/alerts/watchlists", token },
    { path: "/v1/alerts/watchlists/:watchlistId", params: { watchlistId: local.id }, token },
  ];
}
function webhookCases(local: ReturnType<typeof webhooksFixture>): ReadCase[] {
  return [
    { path: "/v1/webhooks/subscriptions", token },
    { path: "/v1/webhooks/subscriptions/:subscriptionId", params: { subscriptionId: local.id }, token },
    { path: "/v1/webhooks/subscriptions/:subscriptionId/deliveries", params: { subscriptionId: local.id }, token },
  ];
}
const notificationCases: ReadCase[] = [{ path: "/notifications/inbox", query: { limit: 1 }, token }];
const marketProject = "synthetic-contract-market-project";
const r2AdminToken = "bk_synthetic-contract-listing-fixture";
const r2Origin = "https://synthetic-partner.invalid";
const r2Cases: ReadCase[] = R2_ROUTES.map((route): ReadCase => ({
  path: route.path,
  ...(route.path.includes(":projectId") ? { params: { projectId: route.path.includes("/community/") ? projectId : marketProject } } : {}),
  ...(route.path.includes(":principalId") ? { params: { principalId: "synthetic-r2-viewer" } } : {}),
  query: { mode: route.path.includes("/embed/") ? "demo" : "paper" },
  token: route.r2Scope === "admin" ? r2AdminToken : token,
  ...(route.path.includes("/embed/") ? { originHeader: r2Origin } : {}),
}));
function r2Fixture(market: ReturnType<typeof marketFixture>, social: ReturnType<typeof socialFixture>): NonNullable<ServerOptions["r2"]> {
  social.keys.add({ id: "synthetic-r2-admin", hash: hashKey(r2AdminToken), prefix: "synthetic",
    scopes: ["admin"], label: "synthetic listing fixture", createdAt: now, expiresAt: null });
  const clock = () => new Date(now * 1000).toISOString();
  const preferences = PreferenceStore.memory(clock);
  const community = new CommunityQueries(new InMemoryCommunityRepository(clock), preferences);
  const watchlists = PrivateWatchlistStore.memory(clock);
  const account = { mode: "paper", id: "synthetic-r2-watchlist" } as const;
  watchlists.forAccount(account).add("synthetic-list", marketProject);
  const allowed = (id: string) => id === "synthetic-system-key";
  return {
    synthetic: true, market: { service: market.market.service, intel: market.intel.reader },
    flags: { watchlistAlerts: true, embed: true },
    watchlist: { store: watchlists, bind: id => allowed(id) ? { synthetic: true, account } : null, projects: market.market.service },
    embed: { bind: id => allowed(id) ? { synthetic: true, projectId: marketProject, origin: r2Origin, expiresAt: now + 100_000 } : null,
      projects: market.market.service },
    paper: { bind: id => allowed(id) ? { status: "not-created" } : null, snapshot: () => null },
    social: { bind: (id, mode) => allowed(id) && mode === "paper" ? {
      synthetic: true, credentialId: id, mode,
      viewer: { credential: { id, scopes: ["read"] }, principalId: "synthetic-r2-viewer", roles: [], chatProjects: [projectId] },
      projectIds: [projectId], profileIds: [], observedAt: now, community, preferences, social: social.social.backend,
    } : null },
  };
}

/** Keep the separate ordinary read and launchpad fixture grants bound to the same
 * synthetic principal. Pass only the existing read ports, never write/quote ports. */
function r1Fixture(launchpad: ReturnType<typeof createFixture>, keys: KeyStore): NonNullable<ServerOptions["r1"]> {
  const identity = launchpad.launchpad.identity;
  const binding = identity.authenticate("Bearer " + token, now);
  assert.ok(binding);
  keys.add({ id: binding.principalId, hash: hashKey(token), prefix: "synthetic",
    scopes: ["read"], label: "synthetic R1 contract fixture", createdAt: now, expiresAt: null });
  const { readDraft, listDiscovery, readLifecycle, readClaimStatus, listReceipts } = launchpad.launchpad.ports;
  return { synthetic: true, identity, ports: { readDraft, listDiscovery, readLifecycle, readClaimStatus, listReceipts } };
}

function storeFor(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-openapi-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return new FileEventStore(join(dir, "events.synthetic.jsonl"));
}
function serverFor(options: ServerOptions) {
  return createServer({ ...options, logger: { log() {} } });
}

/** Actual request listener, not a second implementation of the contract. The
 * injected FetchTransport builds a Request/Response but never opens a listener
 * or socket. Authentication is owned by this synthetic host transport. */
function transport(server: Server, credential?: string, beforeBody?: () => void): FetchTransport {
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.equal(url.origin, origin);
    const headers = new Headers(request.headers);
    if (credential) headers.set("authorization", "Bearer " + credential);
    const headerRecord: Record<string, string> = {};
    headers.forEach((value, name) => { headerRecord[name] = value; });
    const bytes = Buffer.from(await request.arrayBuffer());
    const data = async function* () {
      beforeBody?.();
      if (bytes.length) yield bytes;
    };
    const req = Object.assign(Readable.from(data()), {
      method: request.method, url: url.pathname + url.search, headers: headerRecord,
      headersDistinct: Object.fromEntries(Object.entries(headerRecord).map(([name, value]) => [name, [value]])),
    });
    return new Promise<Response>((resolve, reject) => {
      let status = 0;
      let responseHeaders: Record<string, string> = {};
      const res = Object.assign(new EventEmitter(), {
        headersSent: false,
        writeHead(code: number, values: Record<string, string>) {
          status = code;
          responseHeaders = values;
          res.headersSent = true;
          return res;
        },
        end(payload: string) {
          const response = new Response(payload, { status, headers: responseHeaders });
          res.emit("finish");
          res.emit("close");
          resolve(response);
        },
        destroy() { res.emit("close"); reject(new Error("synthetic response closed")); },
      });
      server.emit("request", req, res);
    });
  };
}

async function checkResponse(method: string, path: string, response: Response, status: number): Promise<unknown> {
  assert.equal(response.status, status, method + " " + path);
  const operation = operationFor(method, path);
  assert.ok(operation, method + " " + path + " in document");
  const mime = response.headers.get("content-type")?.split(";")[0] ?? "";
  const content = operation.responses[String(status)]?.content[mime];
  assert.ok(content, method + " " + path + " has documented status and media type");
  for (const [name, header] of Object.entries(operation.responses[String(status)]!.headers ?? {})) {
    const value = response.headers.get(name);
    if (header.required) assert.notEqual(value, null, method + " " + path + " requires " + name);
    if (value !== null) assert.deepEqual(schemaProblems(header.schema, value, document.components.schemas), [],
      method + " " + path + " header " + name);
  }
  if (status === 401) {
    assert.equal(response.headers.get("WWW-Authenticate"), "Bearer");
    const challenge = operation.responses["401"]?.headers?.["WWW-Authenticate"];
    assert.equal(challenge?.required, true);
    assert.deepEqual(schemaProblems(challenge!.schema, response.headers.get("WWW-Authenticate"),
      document.components.schemas), [], "challenge matches OpenAPI");
  }
  assert.ok(response.headers.get("x-request-id"), "server supplies correlation id");
  const route = ROUTES.find(value => value.method === method && value.path === path)!;
  // These response policies are stated in the launchpad, marketplace,
  // intelligence, social and observability documentation. Legacy partial
  // history windows have conditional cache semantics, not a blanket rule.
  if (route.launchpadScope || route.marketScope || route.intelScope || route.socialScope || route.r1Scope || route.r2Scope || route.notifyScope || route.webhookScope || route.watchlistScope || route.searchScope || route.walletTrackingScope || route.moderationScope || route.creatorScope || route.supportScope || route.listingScope || route.paperScope || route.privacyScope || route.rankingScope || route.helpContentScope ||
      route.requiredScope === "admin" || (path === "/health" && status === 200)) {
    assert.equal(response.headers.get("cache-control"), "no-store", method + " " + path);
  }
  const body: unknown = mime === "application/json" ? await response.json() : await response.text();
  assert.deepEqual(schemaProblems(content.schema, body, document.components.schemas), [], method + " " + path);
  return body;
}

async function readCase(server: Server, value: ReadCase) {
  const fetch = transport(server, value.token);
  let response: Response | undefined;
  const client = new BarkApiClient(origin, async (input, init) => {
    const headers = new Headers(init?.headers);
    if (value.originHeader) headers.set("origin", value.originHeader);
    const raw = await fetch(input, { ...init, headers });
    response = raw.clone();
    return raw;
  });
  const operation = ("GET " + value.path) as Operation;
  const args = { ...(value.params ? { params: value.params } : {}), ...(value.query ? { query: value.query } : {}) };
  let result: unknown;
  let caught: unknown;
  try { result = await client.request(operation, args as Inputs[Operation]); }
  catch (error) { caught = error; }
  assert.ok(response, operation + " reached the actual server");
  const raw = await checkResponse("GET", value.path, response, 200);
  if (caught) throw caught;
  assert.deepEqual(result, raw, operation + " typed client returns validated wire value");
  if (value.path.startsWith("/v1/views/r2/")) {
    assert.equal((raw as { synthetic: true }).synthetic, true);
    assert.equal((raw as { action: string }).action, "blocked");
  }
  if (value.path.startsWith("/v1/views/r1/")) {
    const screen = raw as { synthetic: true; mode: string; freshness: string; action: string; state: string };
    assert.equal(screen.synthetic, true);
    assert.equal(screen.mode, "paper");
    assert.equal(screen.freshness, "not-established");
    assert.equal(screen.action, "blocked");
    if (value.path.includes("/quote-review/") || value.path.includes("/claims/")) assert.equal(screen.state, "frontier-pending");
  }
  return readExample(value, response, raw);
}

test("OpenAPI paths and registered server routes are identical, with matching policy and media types", () => {
  assert.equal(document.openapi, "3.1.0");
  assert.equal(document.info.version, JSON.parse(readFileSync("packages/api/package.json", "utf8")).version);
  const operations = Object.entries(document.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map(method => method.toUpperCase() + " " + path));
  assert.deepEqual(operations.sort(), ROUTES.map(route => route.method + " " + docPath(route.path)).sort());
  const ids = new Set<string>();
  for (const route of ROUTES) {
    const op = operationFor(route.method, route.path)!;
    assert.ok(!ids.has(op.operationId), "unique operation ID");
    ids.add(op.operationId);
    // Real dispatcher resolves the same concrete endpoint, not just a table key.
    const actual = route.path.replace(/:[A-Za-z][A-Za-z0-9]*/g, "synthetic-id");
    assert.equal(matchRoute(route.method, actual)?.route, route);
    const pathNames = [...route.path.matchAll(/:([A-Za-z][A-Za-z0-9]*)/g)].map(m => m[1]);
    assert.deepEqual(op.parameters.filter(p => p.in === "path" && p.required).map(p => p.name), pathNames);
    assert.equal(op.parameters.some(p => p.in === "header" && p.name === "Idempotency-Key" && p.required), route.idempotencyRequired === true);
    assert.equal(op.security.length > 0, route.auth === "key");
    assert.deepEqual(op["x-rate-limit"], route.rateLimit);
    assert.equal(op.responses["401"]?.headers?.["WWW-Authenticate"]?.required, route.auth === "key" ? true : undefined);
    for (const requirement of op.security) for (const key of Object.keys(requirement)) {
      assert.ok(document.components.securitySchemes[key]);
    }
    const requiredScope = route.launchpadScope ?? route.marketScope ?? route.intelScope ?? route.requiredScope ?? route.r1Scope ?? route.r2Scope ?? route.searchScope ?? (route.listingScope && route.listingScope !== "public-notice" ? "admin" : undefined);
    if (requiredScope && route.auth === "key") assert.ok(op["x-required-scopes"].includes(requiredScope));
    if (route.privacyScope) {
      const admin = route.path.includes("/admin/");
      assert.deepEqual(op["x-required-scopes"], admin
        ? ["admin", "privacy:principal", "privacy:review", ...(route.method === "POST" ? ["privacy:run"] : [])]
        : ["read", "privacy:principal", "privacy:owner", ...(route.method === "POST" ? ["privacy:write"] : [])]);
      assert.ok(op.responses["403"]);
      assert.ok(op.responses["501"]);
      for (const response of Object.values(op.responses)) assert.equal(response.headers?.["Cache-Control"]?.required, true);
    }
    if (route.helpContentScope) {
      assert.deepEqual(op["x-required-scopes"], ["read", "help:principal", "help:" + route.helpContentScope.split("+help-")[1]]);
      assert.ok(op.responses["403"]);
      assert.ok(op.responses["501"]);
      if (route.method === "POST") assert.ok(op.responses["409"]);
      for (const response of Object.values(op.responses)) assert.equal(response.headers?.["Cache-Control"]?.required, true);
    }
    if (route.rankingScope) {
      assert.equal(route.method, "GET");
      assert.deepEqual(op["x-required-scopes"], ["read", "ranking:principal"]);
      assert.ok(op.responses["403"]);
      assert.ok(op.responses["501"]);
      for (const response of Object.values(op.responses)) assert.equal(response.headers?.["Cache-Control"]?.required, true);
    }
    if (route.paperScope) {
      assert.deepEqual(op["x-required-scopes"], ["read", "paper:principal", ...(route.method === "POST" ? ["paper:write"] : [])]);
      assert.ok(op.responses["403"]);
      assert.ok(op.responses["501"]);
      for (const response of Object.values(op.responses)) assert.equal(response.headers?.["Cache-Control"]?.required, true);
    }
    if (route.r1Scope) {
      assert.equal(route.method, "GET");
      assert.deepEqual(op["x-required-scopes"], ["read", "launchpad:read"]);
      assert.deepEqual(op.security, [{ "bark-read": [], "bark-launchpad-read": [] }]);
      assert.ok(op.responses["403"]);
      assert.ok(op.responses["501"]);
      for (const response of Object.values(op.responses)) {
        assert.equal(response.headers?.["Cache-Control"]?.required, true);
      }
    }
  }
});

test("every registered GET succeeds on seed data via the standalone client and validates against OpenAPI", async t => {
  const store = storeFor(t);
  const legacy = legacyFixture(store, fixture.clock);
  const social = socialFixture(fixture.clock);
  const market = marketFixture(fixture.clock);
  social.keys.add(market.intelKey);
  const launchpad = createFixture();
  launchpad.appendReceiptFixture();
  const wasMetrics = process.env.BARK_METRICS_ENABLED;
  process.env.BARK_METRICS_ENABLED = "1";
  let legacyServer: Server;
  try { legacyServer = serverFor({ store, now: fixture.clock, ...legacy.options }); }
  finally {
    if (wasMetrics === undefined) delete process.env.BARK_METRICS_ENABLED;
    else process.env.BARK_METRICS_ENABLED = wasMetrics;
  }
  const tracking = walletTrackingFixture(now);
  const webhooks = webhooksFixture();
  const watchlists = watchlistsFixture();
  const paper = paperRecordsFixture(now);
  const privacy = privacyFixture(now);
  social.keys.add({ id: "synthetic-privacy-review-key", hash: hashKey(privacyReviewToken), prefix: "synthetic",
    scopes: ["admin"], label: "synthetic privacy review", createdAt: now, expiresAt: null });
  const privacyCases: ReadCase[] = ROUTES.filter(route => route.privacyScope !== undefined && route.method === "GET").map(route => ({
    path: route.path, params: { requestId: privacy.requestId }, token: route.path.includes("/admin/") ? privacyReviewToken : token,
  }));
  const listing = listingFixture(fixture.clock);
  social.keys.add({ id: "synthetic-listing-contract-key", hash: hashKey(listingToken), prefix: "synthetic",
    scopes: ["admin"], label: "synthetic listing contract", createdAt: now, expiresAt: null });
  const serviceServer = serverFor({ store, now: fixture.clock, keys: social.keys, social: social.social,
    market: market.market, intel: market.intel, launchpad: launchpad.launchpad, r1: r1Fixture(launchpad, social.keys), r2: r2Fixture(market, social),
    notifications: notificationFixture(now).options("synthetic-system-key"), webhooks: webhooks.options("synthetic-system-key"), watchlists: watchlists.options("synthetic-system-key"), search: searchFixture(now).options("synthetic-system-key"), walletTracking: tracking.options("synthetic-system-key"),
    moderation: moderationOptions(social.social.backend, "synthetic-system-key"),
    creator: creatorFixture(fixture.clock, social.social.backend.workspace).options("synthetic-system-key"),
    support: supportFixture(fixture.clock).options("synthetic-system-key"),
    paperRecords: paper.options("synthetic-system-key"),
    rankings: rankingFixture().options("synthetic-system-key"),
    helpContent: helpFixture().options("synthetic-system-key"),
    privacy: { synthetic: true, backend: privacy.backend, bind: id => id === "synthetic-system-key" ? privacyOwnerBinding :
      id === "synthetic-privacy-review-key" ? privacyReviewBinding : null } });
  const listingServer = serverFor({ store, now: fixture.clock, keys: social.keys, listing: listing.options("synthetic-listing-contract-key", listingBinding) });

  const draftClient = new BarkApiClient(origin, transport(serviceServer, token));
  await draftClient.request("POST /launchpad/projects", { body: draft.body, query: { mode: "paper" }, idempotencyKey: "synthetic-seed-draft" });
  const launchCases: ReadCase[] = [
    ...["", "/quote", "/lifecycle", "/claim-status", "/receipts"].map(suffix => ({
      path: "/launchpad/projects/:projectId" + suffix, params: { projectId }, query: { mode: "paper" }, token,
    })),
    { path: "/launchpad/discovery", query: { mode: "paper", commitment: "confirmed" }, token },
  ];
  const paperCases: ReadCase[] = ROUTES.filter(r => r.paperScope !== undefined && r.method === "GET").map(r => ({
    path: r.path, params: { accountId: r.path.endsWith("/archive") ? paper.old.id : paper.account.id },
    query: { mode: "paper", ...(r.path.endsWith("/export") ? { format: "json" } : {}) }, token,
  }));
  const serviceCases = [...helpCases, ...rankingCases, ...paperCases, ...social.cases, ...market.cases, ...launchCases, ...r1Cases, ...r2Cases, ...notificationCases, ...webhookCases(webhooks), ...watchlistCases(watchlists), ...searchCases, ...trackingCases(tracking), ...moderationCases, ...creatorCases, ...supportCases, ...privacyCases];
  const covered = [...legacy.cases, ...serviceCases, ...listingCases].map(c => c.path).sort();
  assert.deepEqual(covered, ROUTES.filter(r => r.method === "GET").map(r => r.path).sort());
  const examples: DocExample[] = [];
  for (const value of legacy.cases) examples.push(await readCase(legacyServer, value));
  for (const value of serviceCases) examples.push(await readCase(serviceServer, value));
  for (const value of listingCases) examples.push(await readCase(listingServer, value));
  verifyDocExamples("reads", examples);
});

test("every state and error code the order route returns passes the standalone client and the OpenAPI order schema", async t => {
  const legacy = legacyFixture(storeFor(t), fixture.clock);
  const server = serverFor({ store: storeFor(t), now: fixture.clock, ...legacy.options });
  const schema = document.components.schemas.LegacyOrder as { properties: Record<string, Schema> };
  const documentedStates = (schema.properties.state as { enum: string[] }).enum;
  const documentedErrors = ((schema.properties.error as { anyOf: Schema[] }).anyOf[0] as { enum: string[] }).enum;
  const states = new Set<string>();
  const errors = new Set<string | null>();
  const bodies = new Map<string, { state: string; error: string | null; history: { state: string }[] }>();
  for (const value of [...legacy.cases.filter(c => c.path === "/orders/:requestId"), ...legacy.orderCases]) {
    // BarkApiClient throws on a body outside the schema; checkResponse checks the raw body against OpenAPI.
    let response: Response | undefined;
    const client = new BarkApiClient(origin, async (input, init) => {
      const raw = await transport(server, value.token)(input, init);
      response = raw.clone();
      return raw;
    });
    const result = await client.request("GET /orders/:requestId", { params: { requestId: value.params!.requestId! } });
    const body = await checkResponse("GET", value.path, response!, 200) as { state: string; error: string | null; history: { state: string }[] };
    assert.deepEqual(result, body, value.params!.requestId + ": typed client returns the validated wire value");
    bodies.set(value.params!.requestId!, body);
    states.add(body.state);
    for (const step of body.history) states.add(step.state);
    errors.add(body.error);
  }
  assert.deepEqual([...states].sort(), [...documentedStates].sort(), "the fixture covers every documented order state");
  assert.deepEqual([...errors].sort(), [null, ...documentedErrors].sort(), "the fixture covers null and every documented error code");
  const parked = bodies.get("synthetic-contract-order-parked")!;
  assert.equal(parked.state, "unknown-pending-reconciliation");
  const landed = bodies.get("synthetic-contract-order-landed-after-unknown")!;
  assert.equal(landed.state, "landed");
  assert.ok(landed.history.some(step => step.state === "unknown-pending-reconciliation"), "the held state stays in a landed order's history");
  // An undocumented state or a raw stored error object is still refused by the schema check.
  assert.notDeepEqual(schemaProblems(document.components.schemas.LegacyOrder!, { ...parked, state: "undocumented" }, document.components.schemas), []);
  assert.notDeepEqual(schemaProblems(document.components.schemas.LegacyOrder!, { ...parked, error: { raw: "upstream" } }, document.components.schemas), []);
});

test("actual projection candles page through the standalone client and respect current listing visibility", async t => {
  const market = marketFixture(fixture.clock);
  const info = market.cases.find(value => value.path === "/v1/market/:asset/candles")!;
  const registered = serverFor({ store: storeFor(t), now: fixture.clock, market: market.market });
  const client = new BarkApiClient(origin, transport(registered));
  // Use the same generated operation as the exhaustive GET inventory.
  const operation = ("GET " + info.path) as Operation;
  type DisplayPage = { synthetic: true; disclosure: string; candles: readonly {
    time: number; status: string; volumeBase: string | null; open: string | null;
    finality: string; priceRatios: { open: { numerator: string; denominator: string } | null };
  }[]; stats: { volumeBase: string; trades: number; usd: string }; nextCursor: string | null };
  const read = async (extra: Record<string, string> = {}) =>
    await client.request(operation, { params: info.params, query: { ...info.query, ...extra } } as Inputs[Operation]) as unknown as DisplayPage;
  const first = await read();
  assert.equal(first.synthetic, true);
  assert.equal(first.disclosure, "display-only: not an executable price");
  assert.equal(first.candles[0]?.status, "no-observations");
  assert.equal(first.candles[0]?.open, null);
  const trade = first.candles[1]!;
  assert.equal(trade.status, "observed");
  assert.equal(trade.volumeBase, "9007199254740993123");
  assert.equal(trade.finality, "finalized");
  assert.notEqual(trade.open, "1.25", "the provider's legacy float is not used for observed OHLC");
  assert.deepEqual(trade.priceRatios.open, { numerator: "7", denominator: "9007199254740993123" });
  assert.deepEqual(first.stats.volumeBase, trade.volumeBase);
  assert.equal(first.stats.trades, 1);
  assert.equal(first.stats.usd, "unavailable");
  assert.ok(first.nextCursor);
  const tail = await read({ cursor: first.nextCursor });
  assert.deepEqual(tail.candles.map(c => c.status), ["no-observations"]);
  assert.equal(tail.nextCursor, null);
  assert.deepEqual(tail.stats, first.stats);
  await assert.rejects(read({ chain: "different-localnet" }), (error: unknown) =>
    error instanceof ApiClientError && error.status === 404);
  const project = market.cases.find(value => value.path === "/market/projects/:projectId")!.params!.projectId!;
  assert.ok(await market.market.service.delist(project, "administrative", "synthetic-reviewer", new Date(now * 1000).toISOString()));
  await assert.rejects(read({ cursor: first.nextCursor }), (error: unknown) =>
    error instanceof ApiClientError && error.status === 404);
});

test("all registered POSTs are gated by the actual server; existing financial stubs deny with documented 501", async t => {
  const launchpad = createFixture();
  const identity = launchpad.launchpad.identity;
  const server = serverFor({ store: storeFor(t), now: fixture.clock,
    launchpad: { ...launchpad.launchpad, identity: {
      authenticate(authorization, at) {
        const authenticated = identity.authenticate(authorization, at);
        return authenticated && { ...authenticated, scopes: [...authenticated.scopes, "launchpad:consent", "launchpad:claim"] };
      },
    } },
  });
  const unauth = transport(server);
  const postDenials: DocExample[] = [];
  const frontierDenials: DocExample[] = [];
  for (const route of ROUTES.filter(r => r.method === "POST")) {
    const concrete = route.path.replace(/:[A-Za-z][A-Za-z0-9]*/g, "synthetic-id");
    const reply = await unauth(origin + concrete, { method: "POST" });
    const denied = await checkResponse("POST", route.path, reply, 401);
    postDenials.push(denialExample(route.path, 401, denied, "unauthenticated-no-body"));
  }
  verifyDocExamples("postDenials", postDenials);
  const auth = transport(server, token);
  const effects = ROUTES.filter(route => route.description.endsWith("(frontier pending)"));
  assert.deepEqual(effects.map(route => route.path).sort(), [
    "/launchpad/projects/:projectId/claims", "/launchpad/projects/:projectId/consent",
  ]);
  for (const route of effects) {
    const url = origin + route.path.replace(":projectId", projectId) + "?mode=paper";
    const field = route.path.endsWith("/consent") ? "quoteId" : "beneficiaryInstructionId";
    const init = { method: route.method, headers: { "Idempotency-Key": "synthetic-denial-" + field } };
    const result = await auth(url, init);
    const body = await checkResponse(route.method, route.path, result, 501) as { error: { code: string } };
    assert.equal(body.error.code, "frontier-pending");
    frontierDenials.push(denialExample(route.path, 501, body, "configured-frontier-denial"));
    const replay = await checkResponse(route.method, route.path, await auth(url, init), 501);
    assert.deepEqual(replay, body, "the denied result is replayed verbatim");
    const conflict = await checkResponse(route.method, route.path, await auth(url, { ...init,
      body: JSON.stringify({ [field]: "synthetic-reference" }) }), 409) as { error: { code: string } };
    assert.equal(conflict.error.code, "idempotency-conflict");
  }
  assert.equal(launchpad.drafts.history(projectId).length, 0);

  // Unconfigured read services and the legacy order POST have a distinct existing
  // not_implemented response. The generator must not present them as financial stubs.
  const store = storeFor(t);
  const legacy = legacyFixture(store, fixture.clock);
  const unconfigured = serverFor({ store, ...legacy.options });
  const call = transport(unconfigured, legacy.token);
  for (const [method, path, url] of [
    ["POST", "/orders", "/orders"],
    ["GET", "/market/discovery", "/market/discovery"],
    ["GET", "/v1/market/:asset/candles", "/v1/market/synthetic-asset/candles?chain=solana-localnet&interval=1s&commitment=finalized&from=1&to=2"],
    ["GET", "/intel/tokens/:mint/evidence", "/intel/tokens/synthetic-mint/evidence"],
    ["GET", "/social/relations", "/social/relations"],
    ["GET", "/v1/views/r1/discovery", "/v1/views/r1/discovery?mode=paper&commitment=confirmed"],
    ["GET", "/v1/views/r2/marketplace", "/v1/views/r2/marketplace?mode=paper"],
    ["GET", "/notifications/inbox", "/notifications/inbox"],
    ["GET", "/v1/search", "/v1/search?q=Aurora"],
    ["GET", "/v1/moderation/queue", "/v1/moderation/queue"],
    ["GET", "/v1/moderation/cases", "/v1/moderation/cases"],
    ["POST", "/v1/moderation/reports", "/v1/moderation/reports"],
    ["POST", "/v1/moderation/reports/:reportId/decision", "/v1/moderation/reports/synthetic-id/decision"],
    ["POST", "/v1/moderation/reports/:reportId/appeal", "/v1/moderation/reports/synthetic-id/appeal"],
    ["POST", "/v1/moderation/reports/:reportId/appeal-decision", "/v1/moderation/reports/synthetic-id/appeal-decision"],
    ["POST", "/v1/moderation/escalate-overdue", "/v1/moderation/escalate-overdue"],
    ...ROUTES.filter(route => route.creatorScope || route.supportScope || route.listingScope || route.paperScope || route.privacyScope || route.webhookScope || route.watchlistScope || route.helpContentScope).map(route => [route.method, route.path, route.path.replace(/:[A-Za-z][A-Za-z0-9]*/g, "synthetic-id")] as const),
    ["GET", "/v1/paper/leaderboard", "/v1/paper/leaderboard?period=day"],
    ["GET", "/v1/creators/rankings", "/v1/creators/rankings"],
    ["GET", "/v1/wallet-tracking", "/v1/wallet-tracking"],
    ["GET", "/v1/wallet-tracking/:trackingId/activity", "/v1/wallet-tracking/" + "f".repeat(64) + "/activity"],
    ["GET", "/v1/wallet-tracking/:trackingId/portfolio", "/v1/wallet-tracking/" + "f".repeat(64) + "/portfolio"],
    ["GET", "/v1/wallet-tracking/:trackingId/portfolio/history", "/v1/wallet-tracking/" + "f".repeat(64) + "/portfolio/history"],
    ["POST", "/v1/wallet-tracking/track", "/v1/wallet-tracking/track"],
    ["POST", "/v1/wallet-tracking/:trackingId/delete", "/v1/wallet-tracking/" + "f".repeat(64) + "/delete"],
    ["POST", "/notifications/inbox/:notificationId/ack", "/notifications/inbox/" + "a".repeat(64) + "/ack"],
  ] as const) {
    const body = await checkResponse(method, path, await call(origin + url, { method }), 501) as { error: { code: string } };
    assert.equal(body.error.code, "not_implemented");
    if (method === "POST" && path === "/orders") frontierDenials.push(denialExample(path, 501, body, "unconfigured-service-denial"));
  }
  verifyDocExamples("frontierDenials", frontierDenials);
});

test("help CRUD wire contract and read-client exclusions", async t => {
  const local = helpFixture();
  const reviewerToken = "bk_synthetic-help-review-contract";
  const keys = new KeyStore([
    { id: "synthetic-author-key", hash: hashKey(token), prefix: "synthetic", scopes: ["read"], label: "synthetic help author", createdAt: now, expiresAt: null },
    { id: "synthetic-review-key", hash: hashKey(reviewerToken), prefix: "synthetic", scopes: ["read"], label: "synthetic help reviewer", createdAt: now, expiresAt: null },
  ]);
  const server = serverFor({ store: storeFor(t), now: fixture.clock, keys, helpContent: {
    ...local.options("synthetic-author-key"), bind: id => id === "synthetic-author-key" ? helpAuthor :
      id === "synthetic-review-key" ? helpReviewer : null,
  } });
  const path = "/v1/help-content";
  const key = { slug: "synthetic-help-checklist", locale: "en" };
  const concrete = path + "/" + key.slug;
  const author = transport(server, token);
  const reviewer = transport(server, reviewerToken);
  const post = (suffix: string, url: string, body: unknown, status = 200, actor = author) =>
    actor(origin + url, { method: "POST", body: JSON.stringify(body) })
      .then(response => checkResponse("POST", path + suffix, response, status));
  const draftCopy = { ...key, kind: "checklist", title: "Read a token page", body: "- Inspect the observation time" };
  const draft = await post("/create", path + "/create", draftCopy) as { version: number; status: string };
  assert.equal(draft.status, "draft");
  const edited = await post("/:slug/update", concrete + "/update", { locale: key.locale, expectedVersion: draft.version,
    title: "Read a token page", body: "- Check the source" }) as { version: number; status: string };
  assert.equal(edited.status, "draft");
  assert.equal(edited.version, draft.version + 1);
  await post("/:slug/update", concrete + "/update", { locale: key.locale, expectedVersion: draft.version,
    title: "Old revision", body: "- Check timestamps" }, 409);
  const review = await post("/:slug/review", concrete + "/review", { locale: key.locale, expectedVersion: edited.version }) as { version: number; status: string };
  assert.equal(review.status, "review");
  await post("/:slug/publish", concrete + "/publish", { locale: key.locale, expectedVersion: review.version }, 403);
  const publication = await post("/:slug/publish", concrete + "/publish", { locale: key.locale, expectedVersion: review.version }, 200, reviewer) as { version: number; status: string };
  assert.equal(publication.status, "published");
  const client = new BarkApiClient(origin, author);
  const article = await client.request("GET /v1/help-content/:slug", { params: { slug: key.slug }, query: { locale: key.locale } });
  assert.equal(article.status, "published");
  assert.equal(Object.hasOwn(article, "authorId"), false);
  assert.equal(Object.hasOwn(article, "reviewerId"), false);
  const search = await client.request("GET /v1/help-content/search", { query: { locale: key.locale, q: "token page" } });
  assert.deepEqual(search.items.map(row => row.slug), [key.slug]);
  await post("/:slug/delete", concrete + "/delete", { locale: key.locale, expectedVersion: publication.version });
  await checkResponse("GET", path + "/:slug", await author(origin + concrete + "?locale=en", { method: "GET" }), 404);
  assert.equal((await client.request("GET /v1/help-content/search", { query: { locale: key.locale, q: "token page" } })).total, 0);
  for (const route of ROUTES.filter(route => route.helpContentScope && route.method === "POST")) {
    assert.equal(operationFor(route.method, route.path)!["x-client"], "excluded");
  }
});

test("paper intent, cancel and reset receipts match their declared contracts without exposing fill authority", async t => {
  const paper = paperRecordsFixture(now);
  const ownerCredential = "bk_synthetic-paper-contract-owner";
  const strangerCredential = "bk_synthetic-paper-contract-stranger";
  const keys = new KeyStore([
    { id: "synthetic-owner", hash: hashKey(ownerCredential), prefix: "synthetic", scopes: ["read"], label: "synthetic owner", createdAt: now, expiresAt: null },
    { id: "synthetic-stranger", hash: hashKey(strangerCredential), prefix: "synthetic", scopes: ["read"], label: "synthetic stranger", createdAt: now, expiresAt: null },
  ]);
  const options = paper.options("synthetic-owner");
  const server = serverFor({ store: storeFor(t), now: fixture.clock, keys, paperRecords: {
    ...options, bind: id => id === "synthetic-stranger" ? { creatorId: "synthetic-other-creator", canWrite: true } : options.bind(id),
  } });
  const path = "/v1/paper/accounts";
  const account = path + "/:accountId";
  const concrete = path + "/" + encodeURIComponent(paper.account.id);
  const fetch = transport(server, ownerCredential);
  const post = async (suffix: string, url: string, body: unknown, key: string, status = 200, actor = fetch) =>
    checkResponse("POST", path + suffix, await actor(origin + url, {
      method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify(body),
    }), status);
  const create = await post("", path, { mode: "paper" }, "synthetic-new-account", 200, transport(server, strangerCredential)) as PaperRecordMutationDto;
  assert.equal(create.action, "created-account");
  assert.notEqual(create.accountId, paper.account.id);
  const body = { mode: "paper", kind: "market", side: "buy", baseAssetId: "synthetic-paper-asset",
    baseUnits: "9007199254740993123", quoteRequestId: "synthetic-paper-review", limitQuoteUnits: null };
  const before = paper.records.snapshot(paper.account.id);
  for (const mode of ["live", "demo"]) {
    const refusal = await post("/:accountId/orders/create", concrete + "/orders/create", { ...body, mode }, "synthetic-other-mode", 400);
    assert.equal((refusal as { error: { code: string } }).error.code, "mode-mismatch");
  }
  await post("/:accountId/orders/create", concrete + "/orders/create", { ...body, allInQuoteUnits: "1" }, "synthetic-caller-quote", 400);
  assert.deepEqual(paper.records.snapshot(paper.account.id), before);
  const record = await post("/:accountId/orders/create", concrete + "/orders/create", body, "synthetic-paper-create") as PaperRecordMutationDto;
  assert.deepEqual(await post("/:accountId/orders/create", concrete + "/orders/create", body, "synthetic-paper-create"), record);
  assert.ok(record.orderId);
  assert.deepEqual(paper.records.snapshot(paper.account.id).balance, before.balance);
  assert.deepEqual(paper.records.snapshot(paper.account.id).fills, before.fills);
  const cancelled = await post("/:accountId/orders/:orderId/cancel", concrete + "/orders/" + encodeURIComponent(record.orderId) + "/cancel",
    { mode: "paper" }, "synthetic-paper-cancel") as PaperRecordMutationDto;
  assert.equal(cancelled.action, "cancelled-order");
  const reset = await post("/:accountId/reset", concrete + "/reset", { mode: "paper", confirm: true }, "synthetic-paper-reset") as PaperRecordMutationDto;
  assert.equal(reset.archiveAccountId, paper.account.id);
  assert.deepEqual(await post("/:accountId/reset", concrete + "/reset", { mode: "paper", confirm: true }, "synthetic-paper-reset"), reset);
  const client = new BarkApiClient(origin, fetch);
  const query = { mode: "paper" as const };
  const params = { accountId: paper.account.id };
  const history = await client.request("GET /v1/paper/accounts/:accountId/orders", { params, query: { ...query, limit: 1 } });
  assert.equal(history.records[0]?.status, "cancelled");
  assert.equal(history.records[0]?.baseUnits, body.baseUnits);
  assert.equal(history.records[0]?.simulator, "reference-naive");
  assert.ok(history.nextCursor);
  const tail = await client.request("GET /v1/paper/accounts/:accountId/orders", { params, query: { ...query, cursor: history.nextCursor } });
  assert.equal(tail.records[0]?.reason, "account-reset");
  const archive = await client.request("GET /v1/paper/accounts/:accountId/archive", { params, query });
  assert.equal(archive.status, "retired");
  const exportParams = { accountId: paper.old.id };
  const json = await client.request("GET /v1/paper/accounts/:accountId/export", { params: exportParams, query: { ...query, format: "json" } });
  const csv = await client.request("GET /v1/paper/accounts/:accountId/export", { params: exportParams, query: { ...query, format: "csv" } });
  assert.ok(json.content.includes(body.baseUnits) && csv.content.includes(body.baseUnits));
  assert.ok(!json.content.includes("creatorId") && !csv.content.includes("creatorId"));
  const report = await client.request("GET /v1/paper/accounts/:accountId/performance", { params: exportParams, query });
  assert.equal(report.purpose, "reporting-only");
  assert.equal(report.performance.status, "observed");
  if (report.performance.status !== "observed") assert.fail("expected local report");
  assert.equal(report.performance.value.weightedAverageCost.purpose, "reporting-only");
  assert.equal(report.performance.value.roundTrips.purpose, "reporting-only");
  assert.equal(report.performance.value.moneyWeightedReturn.purpose, "reporting-only");
  const rules = await client.request("GET /v1/paper/accounts/:accountId/rules", { params, query });
  assert.equal(rules.status, "unavailable");
  await checkResponse("GET", account + "/export", await transport(server, strangerCredential)(origin + concrete + "/export?mode=paper&format=csv"), 404);
  assert.equal((await fetch(origin + concrete + "/simulate", { method: "POST" })).status, 404, "no simulation transport");
});

test("listing lifecycle mutations, appeal and redacted notice match their HTTP contracts", async t => {
  const secondProject = "synthetic-new-listing-project";
  const secondAsset = { chain: "solana-localnet", address: "synthetic-new-listing-mint" };
  const local = listingFixture(fixture.clock, { projectId: secondProject, asset: secondAsset });
  const roles = [listingRequesterBinding, listingBinding, listingAppealBinding];
  const credential = (identity: ListingBinding) => "bk_synthetic-listing-" + identity.role;
  const keys = new KeyStore(roles.map(identity => ({ id: identity.role, hash: hashKey(credential(identity)), prefix: "synthetic",
    scopes: ["admin"], label: "synthetic listing fixture", createdAt: now, expiresAt: null })));
  const server = serverFor({ store: storeFor(t), now: fixture.clock, keys, listing: {
    ...local.options("unused"), bind: id => roles.find(role => role.role === id) ?? null,
    canPublishNotice: id => id === secondProject,
  } });
  const prefix = "/v1/listing";
  const perform = async (actor: ListingBinding, suffix: string, concrete: string, body: unknown, key: string, expected = 200) => checkResponse(
    "POST", prefix + suffix, await transport(server, credential(actor))(origin + prefix + concrete, {
      method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify(body),
    }), expected);
  const submitBody = { projectId: secondProject, asset: secondAsset, evidenceRefs: ["synthetic-private-reference"] };
  const receipt = await perform(listingRequesterBinding, "/requests", "/requests", submitBody, "synthetic-submit") as { id: string };
  const suffix = "/requests/:requestId";
  const concrete = "/requests/" + encodeURIComponent(receipt.id);
  const replay = await perform(listingRequesterBinding, "/requests", "/requests", submitBody, "synthetic-submit");
  assert.deepEqual(replay, receipt);
  await perform(listingRequesterBinding, "/requests", "/requests", { ...submitBody, evidenceRefs: ["synthetic-other-reference"] }, "synthetic-submit", 409);
  await perform(listingBinding, suffix + "/review", concrete + "/review", {}, "synthetic-review");
  await perform(listingBinding, suffix + "/decide", concrete + "/decide", {}, "synthetic-decision");
  assert.equal(local.workflow.get(receipt.id)?.state, "admitted");
  await perform(listingBinding, suffix + "/remove", concrete + "/remove", { reason: "listing-policy" }, "synthetic-removal");
  await perform(listingRequesterBinding, suffix + "/appeal", concrete + "/appeal", { evidenceRefs: ["synthetic-appeal-reference"] }, "synthetic-appeal");
  await perform(listingAppealBinding, suffix + "/appeal-decision", concrete + "/appeal-decision", { outcome: "reconsideration-requested" }, "synthetic-appeal-decision");
  assert.equal(local.workflow.get(receipt.id)?.state, "removed", "no implicit relisting");
  const noticePath = prefix + "/projects/:projectId/removal-notice";
  const notice = await checkResponse("GET", noticePath,
    await transport(server)(origin + prefix + "/projects/" + secondProject + "/removal-notice"), 200);
  assert.deepEqual(notice, { synthetic: true, projectId: secondProject, asset: secondAsset, reason: "listing-policy", at: new Date(now * 1000).toISOString() });
});

test("moderation workflow responses match OpenAPI and preserve privacy", async t => {
  const roles = (name: string): readonly RoleGrant[] => name === "mod" ? [{ role: "bark-moderator" }] :
    name === "review" ? [{ role: "independent-reviewer" }] : [];
  const makeIdentity = (name: string): CommunityIdentity => ({
    principalId: "synthetic-moderation-" + name, credential: { id: "synthetic-contract-" + name, scopes: ["read"] },
    roles: roles(name), chatProjects: [],
  });
  const identities = [makeIdentity("owner"), makeIdentity("report"), makeIdentity("mod"), makeIdentity("review")] as const;
  const [owner, reporter, moderator, reviewer] = identities;
  const actorKey = (identity: CommunityIdentity) => "bk_synthetic-contract-" + identity.principalId;
  const keys = new KeyStore(identities.map(actor => ({
    id: actor.credential.id, hash: hashKey(actorKey(actor)), prefix: "synthetic", scopes: ["read"],
    label: "synthetic fixture", createdAt: now, expiresAt: null,
  })));
  let time = now;
  const backend = SocialBackend.memory(() => time, { workspace: {
    synthetic: true, slaSeconds: { low: 120, medium: 60, high: 10 },
    reviewers: { isAssigned: (id, scope) => id === reviewer.principalId && scope === "moderation-workspace" },
  } });
  backend.service.upsertProfile(owner, {
    handle: "synthetic_mod_owner", displayName: "Synthetic owner", bio: "Fixture",
    privacy: { visibility: "public" },
  });
  const post = backend.service.publish(owner, {
    kind: "ruff", text: "Synthetic post", visibility: "public", link: { kind: "asset", id: "synthetic-asset" },
  });
  const server = serverFor({ store: storeFor(t), keys, now: () => time,
    moderation: { synthetic: true, backend, bind(id) {
      const actor = identities.find(value => value.credential.id === id);
      return actor ? { principalId: actor.principalId, canWrite: true, roles: actor.roles } : null;
    } },
  });
  const route = "/v1/moderation";
  const perform = async <T>(actor: CommunityIdentity, method: "GET" | "POST", suffix: string,
    concrete = suffix, body?: unknown, retry?: string): Promise<T> => {
    const response = await transport(server, actorKey(actor))(origin + route + concrete, {
      method, ...(retry === undefined ? {} : { headers: { "Idempotency-Key": retry } }),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return await checkResponse(method, route + suffix, response, 200) as T;
  };
  const report = await perform<{ id: string }>(reporter, "POST", "/reports", "/reports", {
    target: { kind: "post", id: post.id }, reasonCode: "spam",
    severity: "high", policyArea: "community", evidenceRefs: ["synthetic-private-evidence"],
  }, "new-report");
  const queue = await perform<{ items: readonly { status: string }[] }>(moderator, "GET", "/queue");
  assert.equal(queue.items[0]!.status, "queued");
  assert.ok(!JSON.stringify(queue).includes(reporter.principalId));
  assert.ok(!JSON.stringify(queue).includes("synthetic-private-evidence"));
  time += 10;
  assert.deepEqual(await perform(moderator, "POST", "/escalate-overdue"), { synthetic: true, recorded: true });
  const concrete = "/reports/" + report.id;
  await perform(moderator, "POST", "/reports/:reportId/decision", concrete + "/decision",
    { action: "hide", reason: "Synthetic review" }, "decision");
  const ownerCases = await perform<{ items: readonly { status: string }[] }>(owner, "GET", "/cases");
  assert.equal(ownerCases.items[0]!.status, "decided");
  assert.ok(!JSON.stringify(ownerCases).includes(reporter.principalId));
  await perform(owner, "POST", "/reports/:reportId/appeal", concrete + "/appeal",
    { reason: "Synthetic appeal" }, "appeal");
  const result = await perform<{ status: string }>(reviewer, "POST", "/reports/:reportId/appeal-decision", concrete + "/appeal-decision",
    { outcome: "overturned", reason: "Synthetic review" }, "independent-review");
  assert.equal(result.status, "appeal-overturned");
  assert.ok(backend.service.post(reporter, post.id));
  assert.equal(backend.workspace!.auditCheckpoint().count, 5);
});

test("creator content mutations match OpenAPI and record only local synthetic metadata and publication", async t => {
  let time = now;
  const clock = () => time;
  const moderation = new ModerationWorkspace(new InMemoryCommunityRepository(() => new Date(time * 1000).toISOString()), {
    synthetic: true, clock, ownerOf: () => creatorBinding.principalId, canReport: () => false,
    slaSeconds: { low: 120, medium: 60, high: 10 },
  });
  const local = creatorFixture(clock, moderation);
  const keys = new KeyStore([{
    id: "synthetic-creator-key", hash: hashKey(token), prefix: "synthetic", scopes: ["read"],
    label: "synthetic creator fixture", createdAt: now, expiresAt: null,
  }]);
  const server = serverFor({ store: storeFor(t), keys, now: clock, creator: local.options("synthetic-creator-key") });
  const call = transport(server, token);
  const prefix = "/v1/creator/projects/:projectId";
  const concrete = (path: string) => origin + (prefix + path)
    .replace(":projectId", syntheticCreatorProject).replace(":announcementId", syntheticCreatorAnnouncement);
  const write = async (path: string, retry: string, body: unknown, status = 200) => {
    const route = prefix + path;
    const op = operationFor("POST", route)!;
    assert.equal(op["x-client"], "excluded");
    const response = await call(concrete(path), { method: "POST", headers: {
      "Content-Type": "application/json", "Idempotency-Key": retry,
    }, body: JSON.stringify(body) });
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    return checkResponse("POST", route, response, status);
  };
  const media = await write("/media", "synthetic-media", { sha256: "a".repeat(64), mimeType: "image/png", sizeBytes: 640 }) as { id: string };
  const metadata = { ...local.metadata, mediaIds: [media.id] };
  const draft = await write("/drafts", "synthetic-draft-edit", { expectedVersion: 1, metadata }) as
    { version: number; validation: { status: string } };
  assert.equal(draft.version, 2);
  assert.equal(draft.validation.status, "valid");
  const pending = await write("/submit", "synthetic-submit-pending", { draftVersion: 2 }) as { status: string };
  assert.equal(pending.status, "frontier-pending (F6/F8/F9)");
  assert.deepEqual(await write("/submit", "synthetic-submit-pending", { draftVersion: 2 }), pending);
  await write("/submit", "synthetic-submit-pending", { draftVersion: 1 }, 409);
  const history = await checkResponse("GET", prefix + "/content", await call(concrete("/content")), 200) as {
    drafts: unknown[]; media: unknown[]; launchRequests: unknown[];
  };
  assert.equal(history.drafts.length, 2);
  assert.deepEqual(history.media, [media]);
  assert.deepEqual(history.launchRequests, [pending]);

  const path = "/announcements/:announcementId";
  const schedule = await write(path + "/revisions", "synthetic-schedule", {
    expectedVersion: 1, text: "Synthetic announcement update", publishAt: now + 10,
  }) as { status: string };
  assert.equal(schedule.status, "scheduled");
  await write(path + "/publish", "synthetic-publish-early", { expectedVersion: 2 }, 409);
  time += 10;
  const publication = await write(path + "/publish", "synthetic-publish-due", { expectedVersion: 2 }) as
    { status: string; publication: { version: number; publishedAt: number } };
  assert.equal(publication.status, "published-local");
  assert.deepEqual(publication.publication, { version: 2, publishedAt: time });
  assert.deepEqual(await checkResponse("GET", prefix + path, await call(concrete(path)), 200), publication);
  assert.equal(moderation.auditCheckpoint().count, 0, "local publication did not create a staff decision");
});

test("support routes record only routing and screened attachment metadata", async t => {
  let time = now;
  const clock = () => time;
  const local = supportFixture(clock);
  const principal = supportBinding.principalId;
  const stranger = "synthetic-other-support-user";
  const binding = new Map([
    ["synthetic-support-owner-key", { principalId: principal, isAdmin: false, canWrite: true }],
    ["synthetic-support-admin-key", { principalId: "synthetic-support-reviewer", isAdmin: true, canWrite: true }],
    ["synthetic-support-stranger-key", { principalId: stranger, isAdmin: false, canWrite: true }],
  ]);
  const owner = "bk_synthetic-support-owner-fixture";
  const admin = "bk_synthetic-support-admin-fixture";
  const other = "bk_synthetic-support-other-fixture";
  const keys = new KeyStore([
    ["synthetic-support-owner-key", owner], ["synthetic-support-admin-key", admin], ["synthetic-support-stranger-key", other],
  ].map(([id, credential]) => ({ id: id!, hash: hashKey(credential!), prefix: "synthetic", scopes: ["read"],
    label: "synthetic fixture", createdAt: now, expiresAt: null })));
  const logs: string[] = [];
  const store = storeFor(t);
  const options = { synthetic: true as const, workspace: local.workspace, bind: (id: string) => binding.get(id) ?? null };
  const server = createServer({ store, keys, now: clock, support: options, logger: { log(...args) { logs.push(JSON.stringify(args)); } } });
  const ownPath = "/v1/support/cases/:caseId/export";
  const adminPath = "/v1/support/admin/cases/:caseId/export";
  const attachments = "/v1/support/cases/:caseId/attachments";
  const assignment = "/v1/support/admin/cases/:caseId/assignment";
  const queues = "/v1/support/admin/queues";
  const sla = "/v1/support/admin/sla";
  const path = (name: string) => origin + name.replace(":caseId", syntheticSupportCase);
  const request = async (method: "GET" | "POST", route: string, credential: string, status: number, body?: unknown, beforeBody?: () => void) => {
    const response = await transport(server, credential, beforeBody)(path(route), { method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) });
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    return checkResponse(method, route, response, status);
  };
  await request("GET", ownPath, other, 403);
  await request("GET", ownPath, admin, 403);
  await request("GET", adminPath, owner, 403);
  await request("GET", ownPath, owner, 200);
  const original = local.repository.history(syntheticSupportCase);
  const content = "Private note from the requester";
  const add = { mimeType: "text/plain", content, expectedVersion: 0 };
  const row = await request("POST", attachments, owner, 200, add) as { sha256: string; version: number };
  assert.equal(row.version, 1);
  assert.deepEqual(Object.keys(row).sort(), ["mimeType", "sha256", "sizeBytes", "synthetic", "version"]);
  await request("POST", attachments, owner, 409, add);
  await request("POST", attachments, other, 403, { ...add, expectedVersion: 1 });
  await request("POST", attachments, owner, 400, { ...add, content: "authorization: fabricated-placeholder", expectedVersion: 1 });
  await request("POST", attachments, owner, 400, { ...add, expectedVersion: 1, role: "admin" });
  const duplicate = await transport(server, owner)(path(attachments), { method: "POST",
    body: '{"mimeType":"text/plain","content":"note","expectedVersion":0,"expectedVersion":1}' });
  await checkResponse("POST", attachments, duplicate, 400);
  const invalidVersion = await transport(server, owner)(path(attachments), { method: "POST",
    body: '{"mimeType":"text/plain","content":"note","expectedVersion":1.0000000000000001}' });
  await checkResponse("POST", attachments, invalidVersion, 400);
  await request("POST", attachments, owner, 403, { ...add, expectedVersion: 1 }, () => {
    binding.set("synthetic-support-owner-key", { principalId: principal, isAdmin: false, canWrite: false });
  });

  await request("POST", assignment, owner, 403, { kind: "route", category: "fees", language: "en", expectedVersion: 0 });
  const routed = await request("POST", assignment, admin, 200,
    { kind: "route", category: "fees", language: "en", expectedVersion: 0 }) as { assignment: unknown; version: number };
  assert.equal(routed.version, 1);
  assert.deepEqual(routed.assignment, { state: "assigned", queueId: "fees-review" });
  const moved = await request("POST", assignment, admin, 200,
    { kind: "reassign", queueId: "language-review", expectedVersion: 1 }) as { history: unknown[]; version: number };
  assert.equal(moved.version, 2);
  assert.equal(moved.history.length, 2);
  await request("POST", assignment, admin, 409, { kind: "reassign", queueId: "fees-review", expectedVersion: 1 });
  await request("GET", queues, owner, 403);
  const queueSnapshot = await request("GET", queues, admin, 200) as { queues: { queueId: string; cases: unknown[] }[] };
  assert.deepEqual(queueSnapshot.queues.find(q => q.queueId === "language-review")?.cases, [moved]);
  time += 3600;
  const report = await request("GET", sla, admin, 200) as { basis: string; categories: { category: string; caseCount: number }[] };
  assert.equal(report.basis, "reporting-only");
  assert.equal(report.categories.find(category => category.category === "fees")?.caseCount, 1);

  const requesterExport = await request("GET", ownPath, owner, 200) as { status: string; attachments: unknown[]; audience: string };
  const adminExport = await request("GET", adminPath, admin, 200) as { status: string; attachments: unknown[]; audience: string };
  assert.equal(requesterExport.audience, "requester");
  assert.deepEqual(adminExport, { ...requesterExport, audience: "admin" });
  assert.equal(requesterExport.status, "unresolved: frontier-pending (F10/F15)");
  assert.equal(requesterExport.attachments.length, 1);
  const output = JSON.stringify([requesterExport, adminExport]);
  for (const value of [content, principal, "synthetic-private-subject", "synthetic-private-receipt", "Private synthetic issue",
    "authorization: fabricated-placeholder", "synthetic-support-reviewer"]) assert.ok(!output.includes(value));
  for (const value of [content, owner, admin, principal, row.sha256, "authorization: fabricated-placeholder"])
    assert.ok(!logs.join("\n").includes(value));
  assert.deepEqual(local.repository.history(syntheticSupportCase), original);
  for (const effect of ["approve-payment", "execute-payment", "compensation", "delete"]) {
    assert.equal((await transport(server, admin)(path(adminPath).replace("/export", "/" + effect), { method: "POST" })).status, 404);
  }
});

test("notification acknowledgement returns a documented owned result and is naturally replay-safe", async t => {
  const local = notificationFixture(now);
  const keys = new KeyStore([{
    id: "synthetic-notification-key", hash: hashKey(token), prefix: "synthetic",
    scopes: ["read"], label: "synthetic fixture only", createdAt: now, expiresAt: null,
  }]);
  let time = now;
  const server = serverFor({ store: storeFor(t), keys, now: () => time,
    notifications: local.options("synthetic-notification-key") });
  const call = transport(server, token);
  const path = "/notifications/inbox/:notificationId/ack";
  const url = origin + path.replace(":notificationId", local.id);
  const first = await checkResponse("POST", path, await call(url, { method: "POST" }), 200);
  assert.deepEqual(first, { synthetic: true, acknowledged: true, id: local.id, acknowledgedAt: now });
  time++;
  assert.deepEqual(await checkResponse("POST", path, await call(url, { method: "POST" }), 200), first);
  const read = await checkResponse("GET", "/notifications/inbox", await call(origin + "/notifications/inbox"), 200) as
    { items: { id: string; acknowledgedAt: number | null }[] };
  assert.equal(read.items[0]?.acknowledgedAt, now);
  assert.equal(read.items.length, 1);
  assert.ok(!JSON.stringify(read).includes("900719925474099312345"), "recorded amount is not on the notification wire");
  assert.ok(!JSON.stringify(read).includes("synthetic-claim-proof"), "raw evidence is not on the notification wire");
  assert.equal(operationFor("POST", path)?.["x-client"], "excluded", "read/draft client cannot author an acknowledgement");
});

test("market alert notice links its observed candle through actual inbox contract and disappears on source tombstone", async t => {
  const local = watchlistsFixture();
  const source = local.backend;
  const owner = local.binding.ownerId;
  const rule = syntheticWatchlistInput.rules[0]!;
  const { asset, sourceId, unit } = rule;
  const observation = (closedAt: number, numerator: string): MarketAlertObservation => ({
    synthetic: true, asset, sourceId, unit, metric: "price", intervalSeconds: 60, closedAt,
    value: { numerator, denominator: "1" },
    sourceHref: `/v1/market/${asset.address}/candles?chain=${asset.chain}&interval=1m&commitment=finalized&from=${closedAt - 60}&to=${closedAt}`,
  });
  source.ingest(observation(now - 60, "9007199254740993"), now - 60);
  const [fire] = source.ingest(observation(now, "9007199254740994"), now);
  assert.ok(fire);
  const notifications = new NotificationEngine({ synthetic: true, maxEntries: 10,
    retentionSeconds: 300, dedupeWindowSeconds: 0 }, undefined, source);
  notifications.setPreference(owner, { category: "market-alert", channel: "in-app", enabled: true });
  notifications.ingestMarketAlert(fire, now);
  const id = "synthetic-watchlist-notification-reader";
  const keys = new KeyStore([{ id, hash: hashKey(token), prefix: "synthetic",
    scopes: ["read"], label: "synthetic fixture only", createdAt: now, expiresAt: null }]);
  const server = serverFor({ store: storeFor(t), keys, now: () => now,
    notifications: { synthetic: true, backend: notifications, bind: key => key === id ? { userId: owner, canWrite: true } : null } });
  const call = transport(server, token);
  const page = await checkResponse("GET", "/notifications/inbox", await call(origin + "/notifications/inbox"), 200);
  const client = new BarkApiClient(origin, call);
  const read = await client.request("GET /notifications/inbox", {});
  assert.deepEqual(read, page);
  assert.equal(read.items.length, 1);
  const item = read.items[0]!;
  assert.equal(item.category, "market-alert");
  assert.equal(item.href, fire.sourceHref);
  assert.equal(item.body, fire.message);
  assert.match(item.body, /observed/i);
  assert.ok(!JSON.stringify(item).includes(owner));
  source.privacyPort().tombstone(owner);
  assert.deepEqual((await client.request("GET /notifications/inbox", {})).items, []);
  const ackPath = "/notifications/inbox/:notificationId/ack";
  await checkResponse("POST", ackPath, await call(origin + ackPath.replace(":notificationId", item.id), { method: "POST" }), 404);
});

test("watchlist contract: observed rule metadata; read client excludes mutations", async t => {
  const local = watchlistsFixture();
  const keys = new KeyStore([{
    id: "synthetic-watchlist-key", hash: hashKey(token), prefix: "synthetic",
    scopes: ["read"], label: "synthetic watchlist contract", createdAt: now, expiresAt: null,
  }]);
  const server = serverFor({ store: storeFor(t), keys, now: fixture.clock, watchlists: local.options("synthetic-watchlist-key") });
  const call = transport(server, token);
  const path = "/v1/alerts/watchlists";
  const recordPath = path + "/:watchlistId";
  const created = await checkResponse("POST", path + "/create", await call(origin + path + "/create", {
    method: "POST", body: JSON.stringify(syntheticWatchlistInput),
  }), 200) as { synthetic: true; id: string; assets: unknown[]; rules: { id: string; condition: unknown }[] };
  assert.equal(created.synthetic, true);
  assert.deepEqual(created.assets, syntheticWatchlistInput.assets);
  assert.deepEqual(created.rules.map(rule => rule.condition), syntheticWatchlistInput.rules.map(rule => rule.condition));
  const concrete = origin + path + "/" + created.id;
  const updatedInput = { ...syntheticWatchlistInput, rules: syntheticWatchlistInput.rules.slice(0, 1) };
  const updated = await checkResponse("POST", recordPath + "/update", await call(concrete + "/update", {
    method: "POST", body: JSON.stringify(updatedInput),
  }), 200) as typeof created;
  assert.equal(updated.id, created.id);
  assert.equal(updated.rules.length, 1);
  assert.notEqual(updated.rules[0]?.id, created.rules[0]?.id);
  const read = await checkResponse("GET", recordPath, await call(concrete), 200);
  assert.deepEqual(read, updated);
  assert.ok(!JSON.stringify(read).includes(local.binding.ownerId));
  const deleted = await checkResponse("POST", recordPath + "/delete", await call(concrete + "/delete", { method: "POST" }), 200);
  assert.deepEqual(deleted, { synthetic: true, deleted: true, id: created.id });
  await checkResponse("GET", recordPath, await call(concrete), 404);
  for (const endpoint of [path + "/create", recordPath + "/update", recordPath + "/delete"])
    assert.equal(operationFor("POST", endpoint)?.["x-client"], "excluded");
});

test("webhook management contract reveals a secret once and keeps delivery configuration private", async t => {
  const local = webhooksFixture();
  const keys = new KeyStore([{
    id: "synthetic-webhook-key", hash: hashKey(token), prefix: "synthetic",
    scopes: ["read"], label: "synthetic webhook contract", createdAt: now, expiresAt: null,
  }]);
  const server = serverFor({ store: storeFor(t), keys, now: fixture.clock, webhooks: local.options("synthetic-webhook-key") });
  const call = transport(server, token);
  const path = "/v1/webhooks/subscriptions";
  const recordPath = path + "/:subscriptionId";
  const input = { url: "https://receiver.example.invalid/new", scopes: ["project.observed"] };
  const created = await checkResponse("POST", path + "/create", await call(origin + path + "/create", {
    method: "POST", body: JSON.stringify(input),
  }), 200) as { synthetic: true; subscription: { id: string; url: string; scopes: string[] }; secret: string };
  assert.equal(created.synthetic, true);
  assert.match(created.secret, /^[A-Za-z0-9_-]{43}$/);
  const concrete = origin + path + "/" + created.subscription.id;
  const update = await checkResponse("POST", recordPath + "/update", await call(concrete + "/update", {
    method: "POST", body: JSON.stringify({ ...input, scopes: ["listing.status.changed"] }),
  }), 200);
  assert.deepEqual(update, { ...created.subscription, scopes: ["listing.status.changed"] });
  const read = await checkResponse("GET", recordPath, await call(concrete), 200);
  assert.deepEqual(read, update);
  assert.ok(!JSON.stringify(read).includes(created.secret));
  const logs = await checkResponse("GET", recordPath + "/deliveries", await call(concrete + "/deliveries"), 200);
  assert.deepEqual(logs, { synthetic: true, items: [] });
  const deleted = await checkResponse("POST", recordPath + "/delete", await call(concrete + "/delete", { method: "POST" }), 200);
  assert.deepEqual(deleted, { synthetic: true, deleted: true, id: created.subscription.id });
  await checkResponse("GET", recordPath, await call(concrete), 404);
  for (const endpoint of [path + "/create", recordPath + "/update", recordPath + "/delete"])
    assert.equal(operationFor("POST", endpoint)?.["x-client"], "excluded");
});

test("wallet metadata contract preserves deletion", async t => {
  const local = walletTrackingFixture(now);
  const keys = new KeyStore([{
    id: "synthetic-tracking-key", hash: hashKey(token), prefix: "synthetic",
    scopes: ["read"], label: "synthetic fixture only", createdAt: now, expiresAt: null,
  }]);
  const server = serverFor({ store: storeFor(t), keys, now: fixture.clock, walletTracking: local.options("synthetic-tracking-key") });
  const call = transport(server, token);
  const track = "/v1/wallet-tracking/track";
  const init = { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": "synthetic-new-tracking" },
    body: JSON.stringify({ address: trackingAddress, label: "Local fixture", visibility: "private" }) };
  const first = await checkResponse("POST", track, await call(origin + track, init), 200) as { id: string };
  assert.equal(first.id, local.record.id);
  const replay = await checkResponse("POST", track, await call(origin + track, init), 200);
  assert.deepEqual(replay, first);
  const conflict = await checkResponse("POST", track, await call(origin + track, {
    ...init, body: JSON.stringify({ address: trackingAddress, label: "Different label" }),
  }), 409) as { error: { code: string } };
  assert.equal(conflict.error.code, "idempotency-conflict");
  const deletion = "/v1/wallet-tracking/:trackingId/delete";
  const url = origin + deletion.replace(":trackingId", first.id);
  await checkResponse("POST", deletion, await call(url, { method: "POST" }), 200);
  await checkResponse("POST", track, await call(origin + track, init), 404);
  const result = await checkResponse("GET", "/v1/wallet-tracking", await call(origin + "/v1/wallet-tracking"), 200);
  assert.deepEqual(result, { synthetic: true, items: [] });
  assert.equal(operationFor("POST", track)?.["x-client"], "excluded");
  assert.equal(operationFor("POST", deletion)?.["x-client"], "excluded");
});

test("client draft replay preserves exact decimal amounts and maps actual server errors", async t => {
  const setup = createFixture();
  const server = serverFor({ store: storeFor(t), launchpad: setup.launchpad, now: fixture.clock });
  const fetch = transport(server, token);
  let recorded: Response | undefined;
  const client = new BarkApiClient(origin, async (input, init) => {
    const result = await fetch(input, init);
    recorded = result.clone();
    return result;
  });
  const args = { body: draft.body, query: { mode: "paper" }, idempotencyKey: "synthetic-replay-key" } as const;
  const first = await client.request("POST /launchpad/projects", args);
  assert.ok(recorded);
  const draftBody = await checkResponse("POST", "/launchpad/projects", recorded, 201);
  verifyDocExamples("draft", [draftExample(recorded, draftBody)]);
  const replay = await client.request("POST /launchpad/projects", args);
  assert.deepEqual(replay, first);
  assert.equal(setup.drafts.history(projectId).length, 1);
  assert.equal(first.evidence.state, "observed");
  if (first.evidence.state === "observed") {
    const amount = first.evidence.value.supply.fixedSupply;
    assert.equal(amount.units, bigUnits.toString());
    assert.equal(amount.asset.decimals, draft.body.fixedSupply.decimals);
  }
  const changed = { ...args, body: { ...draft.body, identity: { ...draft.body.identity, name: "Changed synthetic draft" } } };
  await assert.rejects(client.request("POST /launchpad/projects", changed), (error: unknown) =>
    error instanceof ApiClientError && error.status === 409 && error.code === "idempotency-conflict" && typeof error.requestId === "string");
  assert.ok(recorded);
  await checkResponse("POST", "/launchpad/projects", recorded, 409);
  assert.equal(setup.drafts.history(projectId).length, 1);

  await assert.rejects(client.request("GET /launchpad/projects/:projectId", { params: { projectId: "synthetic-missing" }, query: { mode: "paper" } }),
    (error: unknown) => error instanceof ApiClientError && error.code === "not_found" && error.status === 404);
  assert.ok(recorded);
  await checkResponse("GET", "/launchpad/projects/:projectId", recorded, 404);
  const anonymous = new BarkApiClient(origin, transport(server));
  await assert.rejects(anonymous.request("GET /launchpad/projects/:projectId", { params: { projectId }, query: { mode: "paper" } }),
    (error: unknown) => error instanceof ApiClientError && error.code === "unauthorized" && error.status === 401);
});

test("seeded ordinary request variations preserve every registered route contract", async t => {
  const store = storeFor(t);
  const legacy = legacyFixture(store, fixture.clock);
  const market = marketFixture(fixture.clock);
  const social = socialFixture(fixture.clock);
  social.keys.add(market.intelKey);
  social.keys.add(legacy.key);
  const launchpad = createFixture();
  const launchIdentity = launchpad.launchpad.identity;
  const launchCases: ReadCase[] = [
    ...["", "/quote", "/lifecycle", "/claim-status", "/receipts"].map(suffix => ({
      path: "/launchpad/projects/:projectId" + suffix, params: { projectId }, query: { mode: "paper" }, token,
    })),
    { path: "/launchpad/discovery", query: { mode: "paper", commitment: "confirmed" }, token },
  ];
  const tracking = walletTrackingFixture(now);
  const webhooks = webhooksFixture();
  const watchlists = watchlistsFixture();
  const reads = new Map<string, ReadCase>([...helpCases, ...rankingCases, ...legacy.cases, ...market.cases, ...social.cases, ...launchCases, ...r1Cases, ...r2Cases, ...notificationCases, ...webhookCases(webhooks), ...watchlistCases(watchlists), ...searchCases, ...trackingCases(tracking), ...moderationCases, ...creatorCases, ...supportCases].map(value => [value.path, value]));
  let requestNow = now;
  const wasMetrics = process.env.BARK_METRICS_ENABLED;
  process.env.BARK_METRICS_ENABLED = "1";
  let server: Server;
  try {
    server = serverFor({ store, ...legacy.options, now: () => requestNow, keys: social.keys, market: market.market, intel: market.intel,
      r1: r1Fixture(launchpad, social.keys), r2: r2Fixture(market, social),
      notifications: notificationFixture(now).options("synthetic-system-key"), webhooks: webhooks.options("synthetic-system-key"), watchlists: watchlists.options("synthetic-system-key"),
      rankings: rankingFixture().options("synthetic-system-key"),
      helpContent: helpFixture().options("synthetic-system-key"),
      search: searchFixture(now).options("synthetic-system-key"),
      walletTracking: tracking.options("synthetic-system-key"),
      moderation: moderationOptions(social.social.backend, "synthetic-system-key"),
      creator: creatorFixture(() => requestNow, social.social.backend.workspace).options("synthetic-system-key"),
      support: supportFixture(() => requestNow).options("synthetic-system-key"),
      social: { ...social.social, bind(id) {
        const binding = social.social.bind(id);
        return binding && { ...binding, canWrite: true };
      } },
      launchpad: { ...launchpad.launchpad, identity: { authenticate(authorization, at) {
        const identity = launchIdentity.authenticate(authorization, at);
        return identity && { ...identity, scopes: [...identity.scopes, "launchpad:consent", "launchpad:claim"] };
      } } },
    });
  } finally {
    if (wasMetrics === undefined) delete process.env.BARK_METRICS_ENABLED;
    else process.env.BARK_METRICS_ENABLED = wasMetrics;
  }
  // Only ordinary synthetic requests are generated. The shared transport's
  // decoder has separate byte-limit/encoding tests in the server package.
  // This test uses no socket, external target, or live credentials.
  const seeded = await transport(server, token)(origin + "/launchpad/projects?mode=paper", {
    method: "POST", headers: { "Idempotency-Key": "synthetic-property-draft" }, body: JSON.stringify(draft.body),
  });
  await checkResponse("POST", "/launchpad/projects", seeded, 201);
  const sampleText = fc.string({ unit: fc.constantFrom("a", "b", "9", "Z", "é", "界"), maxLength: 24 });
  const variations = fc.record({
    registeredMethod: fc.boolean(),
    knownSubject: fc.boolean(),
    authenticated: fc.boolean(),
    normalQuery: fc.boolean(),
    keyPresent: fc.boolean(),
    accept: fc.constantFrom("application/json", "text/plain", "*/*"),
    bodyKind: fc.constantFrom("metadata", "array", "text", "null"),
    number: fc.nat({ max: 99999 }),
    text: sampleText,
    values: fc.array(sampleText, { maxLength: 4 }),
  });
  const covered = new Set<string>();
  for (const [index, route] of ROUTES.entries()) {
    requestNow += route.rateLimit.windowSeconds;
    const read = reads.get(route.path);
    const credential = read?.token ?? ((route.launchpadScope || route.r1Scope || route.notifyScope || route.webhookScope || route.watchlistScope || route.searchScope || route.walletTrackingScope || route.moderationScope || route.creatorScope || route.supportScope || route.rankingScope || route.helpContentScope) ? token : route.socialScope
      ? social.cases[0]!.token : legacy.token);
    await fc.assert(fc.asyncProperty(variations, async sample => {
      const actualMethod = sample.registeredMethod ? route.method : "PUT";
      const path = route.path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, (_param, name: string) =>
        encodeURIComponent(sample.knownSubject && read?.params?.[name] !== undefined ? read.params[name]!
          : "synthetic-missing-" + sample.number));
      const url = new URL(path, origin);
      if (sample.normalQuery) {
        for (const [key, value] of Object.entries(read?.query ?? {})) url.searchParams.set(key, String(value));
        if (route.launchpadScope || route.r1Scope) url.searchParams.set("mode", "paper");
        if (route.r2Scope && !read) url.searchParams.set("mode", "paper");
      } else {
        // An optional user-entered list/search value. Strict query handlers
        // may reject an undeclared field, while legacy routes may ignore it.
        url.searchParams.set("q", sample.text);
      }
      const headers = new Headers({ accept: sample.accept });
      if (read?.originHeader) headers.set("origin", read.originHeader);
      if (sample.keyPresent && route.idempotencyRequired) headers.set("Idempotency-Key", "synthetic-" + sample.number);
      let body: string | undefined;
      if (actualMethod === "POST") {
        headers.set("Content-Type", "application/json");
        // Ordinary incomplete metadata is not a valid mutation. Effect
        // stubs accept an empty reference object and still deny the effect.
        const metadata = route.description.endsWith("(frontier pending)") ? {} : {
          synthetic: true, description: sample.text, values: sample.values,
        };
        body = JSON.stringify(sample.bodyKind === "metadata" ? metadata : sample.bodyKind === "array" ? sample.values
          : sample.bodyKind === "text" ? sample.text : null);
      }
      const response = await transport(server, sample.authenticated ? credential : undefined)(url, {
        method: actualMethod, headers, ...(body === undefined ? {} : { body }),
      });
      const text = await response.clone().text();
      assert.ok(!/(?:\n|\\n)\s+at\s+\S|node:internal\/|[\\/](?:home|tmp|Users)[\\/]/.test(text), "no private diagnostics");
      if (!sample.registeredMethod) {
        assert.equal(response.status, 405, route.path);
        assert.equal(response.headers.get("allow"), route.method, route.path);
        const unregistered: unknown = await response.json();
        assert.deepEqual(schemaProblems(document.components.schemas.ApiError!, unregistered, document.components.schemas), []);
        return;
      }
      assert.equal(matchRoute(route.method, url.pathname)?.route, route);
      covered.add(route.method + " " + route.path);
      // 501 is a deliberate documented denial, not an unexpected handler failure.
      assert.ok(response.status < 500 || response.status === 501, route.method + " " + route.path);
      await checkResponse(route.method, route.path, response, response.status);
    }), {
      seed: 5500 + index, numRuns: 16,
      examples: [[{ registeredMethod: true, knownSubject: true, authenticated: true, normalQuery: true,
        keyPresent: true, accept: "application/json", bodyKind: "metadata", number: 1, text: "Local sample", values: ["a"] }]],
    });
  }
  assert.deepEqual([...covered].sort(), ROUTES.map(route => route.method + " " + route.path).sort());
  assert.equal(launchpad.drafts.history(projectId).length, 1, "ordinary variations did not create another draft");
});

test("conditional R2 capabilities require opted-in configuration and exact host binding", async t => {
  const market = marketFixture(fixture.clock);
  const social = socialFixture(fixture.clock);
  const launchpad = createFixture();
  r1Fixture(launchpad, social.keys);
  const r2 = r2Fixture(market, social);
  let watchReads = 0;
  let embedReads = 0;
  const counters: NonNullable<ServerOptions["r2"]> = {
    ...r2,
    watchlist: { ...r2.watchlist!, bind(id) { watchReads++; return r2.watchlist!.bind(id); } },
    embed: { ...r2.embed!, projects: { project(id) { embedReads++; return market.market.service.project(id); } } },
  };
  const store = storeFor(t);
  const server = (options: NonNullable<ServerOptions["r2"]>) =>
    serverFor({ store, keys: social.keys, r2: options, now: fixture.clock });
  const watchPath = "/v1/views/r2/watchlist";
  const embedPath = "/v1/views/r2/embed/:projectId";
  const embedUrl = origin + "/v1/views/r2/embed/" + marketProject + "?mode=demo";
  const watchUrl = origin + watchPath + "?mode=paper";
  const disabled = transport(server({ ...counters, flags: {} }), token);
  await checkResponse("GET", watchPath, await disabled(watchUrl), 501);
  await checkResponse("GET", embedPath, await disabled(embedUrl, { headers: { origin: r2Origin } }), 501);
  assert.deepEqual([watchReads, embedReads], [0, 0]);
  const enabled = transport(server(counters), token);
  await checkResponse("GET", watchPath, await enabled(watchUrl + "&accountId=other"), 400);
  await checkResponse("GET", watchPath, await enabled(watchUrl + "&mode=paper"), 400);
  await checkResponse("GET", watchPath, await enabled(origin + watchPath + "?mode=live"), 403);
  assert.equal(watchReads, 1);
  await checkResponse("GET", embedPath, await enabled(embedUrl), 403);
  await checkResponse("GET", embedPath, await enabled(embedUrl, { headers: { origin: "https://other.invalid" } }), 403);
  const expired = transport(server({ ...counters, embed: { ...counters.embed!,
    bind: id => { const grant = counters.embed!.bind(id); return grant && { ...grant, expiresAt: now }; } } }), token);
  await checkResponse("GET", embedPath, await expired(embedUrl, { headers: { origin: r2Origin } }), 403);
  assert.equal(embedReads, 0);
  await checkResponse("GET", watchPath, await enabled(watchUrl), 200);
  await checkResponse("GET", embedPath, await enabled(embedUrl, { headers: { origin: r2Origin } }), 200);
  assert.deepEqual([watchReads, embedReads], [2, 1]);
});

test("privacy mutations match OpenAPI and keep requester and reviewer authority separate", async t => {
  const privacy = privacyFixture(now);
  const ownerCredential = "bk_synthetic-privacy-owner-fixture";
  const ownerKey = "synthetic-privacy-owner-key";
  const reviewKey = "synthetic-privacy-review-key";
  const keys = new KeyStore([
    { id: ownerKey, hash: hashKey(ownerCredential), prefix: "synthetic", scopes: ["read"], label: "synthetic owner", createdAt: now, expiresAt: null },
    { id: reviewKey, hash: hashKey(privacyReviewToken), prefix: "synthetic", scopes: ["admin"], label: "synthetic reviewer", createdAt: now, expiresAt: null },
  ]);
  const server = serverFor({ store: storeFor(t), now: fixture.clock, keys,
    privacy: { synthetic: true, backend: privacy.backend, bind: id => id === ownerKey ? privacyOwnerBinding :
      id === reviewKey ? privacyReviewBinding : null } });
  const owner = transport(server, ownerCredential);
  const reviewer = transport(server, privacyReviewToken);
  const route = "/v1/privacy/requests";
  const input = { method: "POST", body: JSON.stringify({ kind: "export" }) };
  await checkResponse("POST", route, await reviewer(origin + route, input), 403);
  const created = await checkResponse("POST", route, await owner(origin + route, input), 200) as { id: string; status: string };
  assert.equal(created.status, "pending");
  const run = "/v1/privacy/admin/requests/:requestId/run";
  const target = origin + run.replace(":requestId", created.id);
  await checkResponse("POST", run, await owner(target, { method: "POST" }), 403);
  const completed = await checkResponse("POST", run, await reviewer(target, { method: "POST" }), 200) as { id: string; status: string };
  assert.equal(completed.status, "complete");
  assert.equal(completed.id, created.id);
  assert.ok(!Object.hasOwn(completed, "subject"));
});

// Each closure's return type is checked against the specific generated operation,
// not the union Outputs[Operation] or a handwritten fixture DTO.
type ViewOperation = Extract<Operation, `GET /v1/views/${string}`>;
const absentProject = "synthetic-absent-project";
const syntheticPaperReceipt = "paper:receipt:synthetic-view-order";
const paperQuery = { mode: "paper" } as const;
const projectParams = { projectId };
const marketParams = { projectId: marketProject };
const missingParams = { projectId: absentProject };
function viewCase<K extends ViewOperation>(
  operation: K, screen: Outputs[NoInfer<K>]["screen"],
  read: (client: BarkApiClient, sparse: boolean) => Promise<Outputs[NoInfer<K>]>,
  sparseStatus: 200 | 404,
  verify: (value: Outputs[NoInfer<K>], sparse: boolean) => void,
) {
  return {
    operation, path: operation.slice(4), screen, read, sparseStatus,
    async validate(client: BarkApiClient, sparse: boolean) {
      const value = await read(client, sparse);
      assert.equal(value.screen, screen);
      assert.equal(value.synthetic, true);
      assert.equal(value.mode, screen === "R2-11" ? "demo" : "paper");
      assert.equal(value.action, "blocked");
      assert.equal(value.freshness, value.state === "stale" ? "stale" : "not-established");
      verify(value, sparse);
      return value;
    },
  };
}

const readModels = [
  viewCase("GET /v1/views/r1/discovery", "R1-01", (c, sparse) =>
    c.getV1ViewsR1Discovery({ query: { ...paperQuery, commitment: sparse ? "finalized" : "confirmed", ...(sparse ? { group: ["graduated"] } : {}) } }), 200, (v, sparse) => {
    const evidence = v.data?.projects.evidence;
    assert.ok(evidence?.state === "observed");
    assert.equal(v.data?.commitment, sparse ? "finalized" : "confirmed");
    assert.equal(evidence.source, "synthetic-system-fixture");
    assert.equal(evidence.observedAt, at);
    // A genuinely returned empty list still has unknown completeness.
    assert.equal(evidence.coverage, "unknown");
    assert.equal(evidence.value.items.length, sparse ? 0 : 1);
    assert.equal(v.state, sparse ? "empty" : "partial");
  }),
  viewCase("GET /v1/views/r1/studio/:projectId", "R1-02", (c, sparse) =>
    c.getV1ViewsR1StudioByProjectId({ params: sparse ? missingParams : projectParams, query: paperQuery }), 404, v => {
    const evidence = v.data.draft.evidence;
    assert.ok(evidence.state === "observed");
    assert.equal(evidence.value.id, projectId);
    assert.equal(evidence.source, "synthetic-system-fixture");
    assert.equal(evidence.observedAt, at);
    assert.equal(evidence.coverage, "unknown");
    assert.deepEqual(evidence.value.supply.fixedSupply, { status: "frontier-pending", item: "F1" });
  }),
  viewCase("GET /v1/views/r1/project/:projectId", "R1-03", (c, sparse) =>
    c.getV1ViewsR1ProjectByProjectId({ params: sparse ? missingParams : projectParams, query: paperQuery }), 404, v => {
    assert.equal(v.data.draft.evidence.state, "observed");
    assert.equal(v.data.lifecycle.evidence.state, "observed");
    assert.deepEqual(v.data.disclosures.regions, ["identity", "warnings", "authority", "fees"]);
    assert.equal(v.data.disclosures.fees.status, "frontier-pending");
  }),
  viewCase("GET /v1/views/r1/quote-review/:projectId", "R1-04", (c, sparse) =>
    c.getV1ViewsR1QuoteReviewByProjectId({ params: sparse ? missingParams : projectParams, query: paperQuery }), 200, v => {
    assert.equal(v.state, "frontier-pending");
    assert.deepEqual(v.data?.quoteId, { status: "frontier-pending", item: "F3" });
  }),
  viewCase("GET /v1/views/r1/activity/:projectId", "R1-05", c =>
    c.getV1ViewsR1ActivityByProjectId({ params: projectParams, query: paperQuery }), 200, (v, sparse) => {
    const evidence = v.data?.receipts.evidence;
    assert.ok(evidence?.state === "observed");
    assert.equal(evidence.value.items.length, sparse ? 0 : 1);
    assert.equal(evidence.source, "synthetic-system-fixture");
    assert.equal(evidence.observedAt, at);
    assert.equal(evidence.coverage, "unknown");
    assert.equal(v.state, sparse ? "empty" : "partial");
    if (!sparse) assert.equal(evidence.value.items[0]?.amount.status, "frontier-pending");
  }),
  viewCase("GET /v1/views/r1/lifecycle/:projectId", "R1-06", (c, sparse) =>
    c.getV1ViewsR1LifecycleByProjectId({ params: sparse ? missingParams : projectParams, query: paperQuery }), 200, (v, sparse) => {
    const evidence = v.data?.lifecycle.evidence;
    assert.ok(evidence);
    if (sparse) assert.deepEqual(evidence, { state: "unknown", value: null, source: null, observedAt: null, coverage: "unknown" });
    else {
      assert.ok(evidence.state === "observed");
      assert.equal(evidence.value.step.actualStage.state, "observed");
      assert.equal(evidence.value.step.actualStage.observedAt, at);
      assert.equal(evidence.value.step.finality.state, "unknown");
      assert.equal(evidence.value.step.finality.value, null);
    }
  }),
  viewCase("GET /v1/views/r1/claims/:projectId", "R1-07", c =>
    c.getV1ViewsR1ClaimsByProjectId({ params: projectParams, query: paperQuery }), 200, (v, sparse) => {
    assert.equal(v.state, "frontier-pending");
    const evidence = v.data?.receipts.evidence;
    assert.ok(evidence?.state === "observed");
    assert.equal(evidence.value.items.length, sparse ? 0 : 1);
    if (sparse) assert.equal(v.data?.claimStatus.evidence.state, "unknown");
    assert.equal(v.data?.claimable.status, "frontier-pending");
  }),
  viewCase("GET /v1/views/r1/account", "R1-08", c => c.getV1ViewsR1Account({ query: paperQuery }), 200, v => {
    assert.equal(v.state, "frontier-pending");
    assert.equal(v.data?.browserSession.status, "unavailable");
    assert.equal(v.data?.balances.status, "frontier-pending");
  }),
  viewCase("GET /v1/views/r1/community/:projectId", "R1-09", c =>
    c.getV1ViewsR1CommunityByProjectId({ params: projectParams, query: paperQuery }), 200, (v, sparse) => {
    const evidence = v.data?.snapshot.evidence;
    assert.ok(evidence?.state === "observed");
    assert.equal(evidence.observedAt, at);
    assert.equal(evidence.coverage, "observed");
    assert.equal(evidence.value.announcements.length, sparse ? 0 : 1);
    assert.equal(v.state, sparse ? "empty" : "partial");
  }),
  viewCase("GET /v1/views/r1/support", "R1-10", c => c.getV1ViewsR1Support({ query: paperQuery }), 200, (v, sparse) => {
    const evidence = v.data?.snapshot.evidence;
    assert.ok(evidence?.state === "observed");
    assert.equal(evidence.source, "support.synthetic-journal");
    assert.equal(evidence.observedAt, at);
    assert.equal(evidence.coverage, "observed");
    assert.equal(evidence.value.items.length, sparse ? 0 : 1);
    assert.equal(v.state, sparse ? "empty" : "partial");
  }),
  viewCase("GET /v1/views/r2/marketplace", "R2-01", (c, sparse) =>
    c.getV1ViewsR2Marketplace({ query: { ...paperQuery, ...(sparse ? { q: "synthetic-nonexistent-catalog-item" } : {}) } }), 200, (v, sparse) => {
    assert.ok(v.data);
    assert.equal(v.data.sourceState, "observed");
    assert.equal(v.data.results.length, sparse ? 0 : 1);
    if (sparse) assert.equal(v.state, "empty");
    else {
      const name = v.data.results[0]?.name;
      assert.equal(name?.source, "synthetic-contract-market");
      assert.equal(name?.observedAt, now - 10);
      assert.deepEqual(name?.coverage, { examined: 1, total: null });
    }
  }),
  viewCase("GET /v1/views/r2/terminal/:projectId", "R2-02", (c, sparse) =>
    c.getV1ViewsR2TerminalByProjectId({ params: sparse ? missingParams : marketParams, query: paperQuery }), 404, v => {
    assert.equal(v.data?.project.id, marketProject);
    assert.equal(v.data?.preview.state, "not-requested");
  }),
  viewCase("GET /v1/views/r2/intelligence/:projectId", "R2-03", (c, sparse) =>
    c.getV1ViewsR2IntelligenceByProjectId({ params: sparse ? missingParams : marketParams, query: paperQuery }), 404, v => {
    assert.equal(v.data?.projectId, marketProject);
    assert.equal(v.data?.address.state, "observed");
  }),
  viewCase("GET /v1/views/r2/watchlist", "R2-04", c => c.getV1ViewsR2Watchlist({ query: paperQuery }), 200, (v, sparse) => {
    assert.ok(v.data?.lists);
    assert.equal(v.data.lists.length, sparse ? 0 : 1);
    if (sparse) assert.equal(v.state, "empty");
    else assert.equal(v.data.lists[0]?.projects[0]?.name.observedAt, String(now - 10));
    assert.equal(v.data.delivery.status, "frontier-pending");
  }),
  viewCase("GET /v1/views/r2/community/:projectId", "R2-05", c =>
    c.getV1ViewsR2CommunityByProjectId({ params: projectParams, query: paperQuery }), 200, (v, sparse) => {
    const evidence = v.data?.announcements;
    assert.ok(evidence?.state === "observed");
    assert.equal(evidence.source, "community.synthetic-query");
    assert.equal(evidence.observedAt, String(now));
    assert.equal(evidence.value.length, sparse ? 0 : 1);
    assert.equal(v.state, sparse ? "empty" : "partial");
  }),
  viewCase("GET /v1/views/r2/profile/:principalId", "R2-06", c =>
    c.getV1ViewsR2ProfileByPrincipalId({ params: { principalId: "synthetic-r2-viewer" }, query: paperQuery }), 200, (v, sparse) => {
    const evidence = v.data?.identity;
    assert.ok(evidence);
    if (sparse) {
      assert.equal(evidence.state, "unavailable");
      assert.equal(evidence.value, null);
      assert.equal(evidence.observedAt, null);
      assert.equal(v.state, "partial");
    } else {
      assert.ok(evidence.state === "observed");
      assert.equal(evidence.source, "social.synthetic-profile");
      assert.equal(evidence.observedAt, String(now));
    }
  }),
  viewCase("GET /v1/views/r2/moderation", "R2-07", c => c.getV1ViewsR2Moderation({ query: paperQuery }), 200, v => {
    assert.equal(v.state, "empty");
    assert.equal(v.data?.audience, "affected-only");
    assert.equal(v.data?.social.state, "observed");
  }),
  viewCase("GET /v1/views/r2/paper/account", "R2-08", c => c.getV1ViewsR2PaperAccount({ query: paperQuery }), 200, (v, sparse) => {
    assert.equal(v.data.accountStatus, sparse ? "not-created" : "active");
    assert.equal(v.data.simulated, true);
    assert.equal(v.data.verification, "not-verified");
    if (sparse) {
      assert.equal(v.state, "empty");
      assert.equal(v.data.balance.status, "unknown");
    } else {
      const orders = v.data.orders;
      assert.ok(orders.status === "observed");
      assert.equal(orders.value.rows[0]?.baseUnits, bigUnits.toString());
      assert.equal(orders.value.coverage, "complete");
    }
  }),
  viewCase("GET /v1/views/r2/paper/trade", "R2-09", (c, sparse) =>
    c.getV1ViewsR2PaperTrade({ query: { ...paperQuery, ...(sparse ? {} : { receiptId: syntheticPaperReceipt }) } }), 200, (v, sparse) => {
    assert.equal(v.state, "frontier-pending");
    assert.equal(v.data.simulate.status, "frontier-pending");
    if (sparse) {
      assert.equal(v.data.accountStatus, "not-created");
      assert.equal(v.data.receipt.status, "unknown");
    } else {
      const receipt = v.data.receipt;
      assert.ok(receipt.status === "observed" && receipt.value.kind === "order-recorded");
      assert.equal(receipt.value.order.baseUnits, bigUnits.toString());
    }
  }),
  viewCase("GET /v1/views/r2/listing-ops/:projectId", "R2-10", (c, sparse) =>
    c.getV1ViewsR2ListingOpsByProjectId({ params: sparse ? missingParams : marketParams, query: paperQuery }), 404, v => {
    assert.equal(v.data?.projectId, marketProject);
    assert.equal(v.state, "blocked");
  }),
  viewCase("GET /v1/views/r2/embed/:projectId", "R2-11", (c, sparse) =>
    c.getV1ViewsR2EmbedByProjectId({ params: sparse ? missingParams : marketParams, query: { mode: "demo" } }), 404, v => {
    assert.equal(v.data?.distribution.status, "frontier-pending");
    assert.equal(v.data?.publicRelease, "not-approved");
    const chart = v.data?.observations?.chart;
    assert.ok(chart?.state === "observed");
    assert.equal(chart.source, "synthetic-contract-market");
    assert.equal(chart.observedAt, String(now - 10));
  }),
];

// Scripted, immutable local paper observations. No fill/quote/settlement or
// performance computation is part of this contract fixture.
function paperReadSnapshot() {
  const result = {
    synthetic: true, mode: "paper", disclosure: {
      simulated: true, verification: "not-verified", model: "reference-naive",
      latencyModel: { kind: "seeded-fixed", delayMs: 1 }, impactModel: "quote-only-no-additional-impact",
      seed: 1, statement: "Simulated results only; not live or verified performance.",
    },
  } as const;
  const accountId = "paper:account:synthetic-read-model";
  const binding = { accountId, creatorId: "synthetic-paper-reader" };
  const account = { ...result, id: accountId, creatorId: binding.creatorId, openedAtMs: 10,
    resetFrom: null, quoteAsset: "paper-usd-cent" } as const;
  const order = { ...result, id: "paper:order:synthetic-view-order", accountId, createdAtMs: 11, side: "buy",
    baseAssetId: "synthetic-paper-asset", quoteRequestId: "synthetic-paper-request", baseUnits: bigUnits } as const;
  const snapshot = {
    ...result, account, status: "active",
    balance: { ...result, accountId, quoteAsset: "paper-usd-cent", quoteUnits: 123n, baseBalances: [] },
    orders: [order], fills: [],
    receipts: [
      { ...result, id: "paper:receipt:synthetic-view-opening", accountId, atMs: 10, kind: "founding-allocation", account, quoteUnits: 123n },
      { ...result, id: syntheticPaperReceipt, accountId, atMs: 11, kind: "order-recorded", order },
    ],
  } as const;
  const snapshots = new Map<string, PaperViewSnapshotSource>([[accountId, snapshot]]);
  return { binding, snapshots };
}

async function readModelServer(t: TestContext, sparse: boolean, configured = true) {
  const store = storeFor(t);
  const launchpad = createFixture();
  const market = marketFixture(fixture.clock);
  const social = socialFixture(fixture.clock);
  const r1 = r1Fixture(launchpad, social.keys);
  const r2 = r2Fixture(market, social);
  const repo = new InMemoryCommunityRepository<CommunityRecord>(() => at);
  const queries = new CommunityQueries(repo, PreferenceStore.memory(() => at));
  const support = inMemoryCaseRepository(() => at);
  const localViewer = (id: string, principalId = id): CommunityIdentity => ({
    credential: { id, scopes: ["read"] }, principalId, roles: [], chatProjects: [projectId],
  });
  const scopedSupport = "synthetic-view-support";
  if (!sparse) {
    new PostingService(repo, fixture.clock).post({
      ...localViewer("synthetic-view-creator"), roles: [{ role: "creator", projectId }],
    }, { kind: "announcement", projectId, idempotencyKey: "synthetic-view-announcement", text: "Synthetic fixture statement", source: { origin: "bark" } });
    support.append({ synthetic: true, id: "synthetic-view-open", caseId: scopedSupport, actorId: "synthetic-system-key",
      role: "requester", at, type: "opened", category: "account", subjectId: "synthetic-view-subject",
      summary: "Synthetic account issue", financialImpact: "unknown", references: [] }, 0);
    social.social.backend.service.upsertProfile(localViewer("synthetic-system-key", "synthetic-r2-viewer"),
      { handle: "synthetic_reader", displayName: "Synthetic reader", bio: "Local test data", privacy: { visibility: "private" } });
    launchpad.appendReceiptFixture();
  }
  const paper = paperReadSnapshot();
  const server = serverFor({ store, now: fixture.clock, keys: social.keys, launchpad: launchpad.launchpad,
    ...(configured ? {
      r1: { ...r1, peripheral: {
        community(context, principalId, id) {
          return { ...context, synthetic: true, principalId, projectId: id, observedAt: at, viewer: localViewer(principalId), queries };
        },
        support(context, principalId) {
          return { ...context, synthetic: true, principalId, observedAt: at, caseIds: sparse ? [] : [scopedSupport], repository: support };
        },
      } },
      r2: { ...r2, social: { async bind(id, mode) {
        const binding = await r2.social!.bind(id, mode);
        return binding && { ...binding, community: queries };
      } }, ...(sparse ? {
        watchlist: { ...r2.watchlist!, store: PrivateWatchlistStore.memory(() => at) },
        embed: { ...r2.embed!, bind(id: string) {
          const grant = r2.embed!.bind(id);
          return grant && { ...grant, projectId: absentProject };
        } },
      } : { paper: { bind: (id: string) => id === "synthetic-system-key" ? paper.binding : null,
        snapshot: (id: string) => paper.snapshots.get(id) ?? null } }) },
    } : {}),
  });
  // Only create the synthetic draft metadata; no effect route is called.
  await new BarkApiClient(origin, transport(server, token)).request("POST /launchpad/projects",
    { body: draft.body, query: paperQuery, idempotencyKey: "synthetic-read-model-draft" });
  return server;
}

async function typedViewResponse(
  server: Server, value: typeof readModels[number], sparse: boolean,
  expectedStatus: number, expectedCode?: ApiError["error"]["code"],
  authenticated = true,
) {
  const credential = !authenticated ? undefined : value.screen === "R2-10" ? r2AdminToken : token;
  const fetch = transport(server, credential);
  let raw: Response | undefined;
  let calls = 0;
  const client = new BarkApiClient(origin, async (input, init) => {
    calls++;
    const headers = new Headers(init?.headers);
    if (value.screen === "R2-11") headers.set("origin", r2Origin);
    const response = await fetch(input, { ...init, headers });
    raw = response.clone();
    return response;
  });
  if (expectedStatus === 200) {
    const result = await value.validate(client, sparse);
    assert.ok(raw, value.operation + " reached the actual HTTP route");
    assert.deepEqual(result, await checkResponse("GET", value.path, raw, 200));
  } else {
    let caught: ApiClientError | undefined;
    await assert.rejects(value.read(client, sparse), error => {
      assert.ok(error instanceof ApiClientError);
      assert.equal(error.status, expectedStatus, value.operation);
      assert.equal(error.code, expectedCode, value.operation);
      caught = error;
      return true;
    });
    assert.ok(raw, value.operation + " reached the actual HTTP route");
    const body = await checkResponse("GET", value.path, raw, expectedStatus) as ApiError;
    assert.equal(body.error.code, caught?.code);
    assert.equal(body.error.requestId, caught?.requestId);
    assert.equal(caught?.requestId, raw.headers.get("x-request-id"));
  }
  assert.equal(calls, 1, value.operation + " must make only one request");
}

test("generated named R1 and R2 client operations cover every real read-model route with typed provenance", async t => {
  assert.deepEqual(readModels.map(value => value.operation).sort(), ROUTES.filter(route => route.r1Scope || route.r2Scope)
    .map(route => route.method + " " + route.path).sort());
  const server = await readModelServer(t, false);
  for (const value of readModels) await typedViewResponse(server, value, false, 200);
});

test("generated read-model client preserves empty observations, unknown evidence and scoped absence", async t => {
  const server = await readModelServer(t, true);
  for (const value of readModels) await typedViewResponse(server, value, true, value.sparseStatus,
    value.sparseStatus === 404 ? "not_found" : undefined);
});

test("every generated read-model client operation validates actual unauthorized and unconfigured route errors", async t => {
  // Different server instances avoid mixing unauthenticated quota with bound requests.
  const configured = await readModelServer(t, false);
  const unconfigured = await readModelServer(t, false, false);
  for (const value of readModels) {
    await typedViewResponse(configured, value, false, 401, "unauthorized", false);
    await typedViewResponse(unconfigured, value, false, 501, "not_implemented");
  }
});
