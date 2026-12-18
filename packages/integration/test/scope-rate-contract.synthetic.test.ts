import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test as nodeTest } from "node:test";
import { ROUTES, matchRoute, type ApiError, type LaunchpadScope, type RouteDef } from "@bark/api";
import { schemaProblems, type Schema } from "@bark/api-client";
import { hashKey, KeyStore, type Scope } from "@bark/auth";
import { FileEventStore } from "@bark/runner";
import { createServer, KeyIdentityProvider, type KeyBinding, type ServerOptions, type SocialPrincipalBinding, type NotificationPrincipalBinding, type WebhookPrincipalBinding, type WatchlistPrincipalBinding, type ModerationPrincipalBinding, type CreatorPrincipalBinding, type SupportPrincipalBinding, type PrivacyPrincipalBinding } from "@bark/server";
import { createFixture, now, projectId, token } from "./fixtures/launchpad.synthetic.js";
import { legacyFixture } from "./fixtures/legacy-contract.synthetic.js";
import { marketFixture } from "./fixtures/market-contract.synthetic.js";
import { type SearchAudience } from "@bark/search";
import { privacyFixture, privacyOwnerBinding, privacyReviewBinding } from "./fixtures/privacy-contract.synthetic.js";
import { helpFixture, helpCases, helpAuthor, helpReviewer, helpReader, helpKey } from "./fixtures/help-content-contract.synthetic.js";
import type { HelpContentActor } from "@bark/community";
import { rankingFixture, rankingCases } from "./fixtures/rankings-contract.synthetic.js";
import { paperRecordsFixture, paperBinding, type PaperBinding } from "./fixtures/paper-records-contract.synthetic.js";
import { walletTrackingFixture } from "./fixtures/wallet-tracking-contract.synthetic.js";
import { listingFixture, listingBinding, listingRequesterBinding, listingAppealBinding, syntheticListingRequest, syntheticListingProject, type ListingBinding } from "./fixtures/listing-contract.synthetic.js";
import { supportFixture, supportBinding, syntheticSupportCase } from "./fixtures/support-contract.synthetic.js";
import { creatorFixture, creatorBinding, syntheticCreatorProject, syntheticCreatorAnnouncement } from "./fixtures/creator-contract.synthetic.js";
import { moderationOptions, staffBinding, reviewBinding, ordinaryBinding } from "./fixtures/moderation-contract.synthetic.js";
import { searchFixture } from "./fixtures/search-contract.synthetic.js";
import { notificationFixture } from "./fixtures/notifications-contract.synthetic.js";
import { watchlistsFixture } from "./fixtures/watchlists-contract.synthetic.js";
import { webhooksFixture } from "./fixtures/webhooks-contract.synthetic.js";
import { socialFixture } from "./fixtures/social-contract.synthetic.js";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

const legacyScopes = ["read", "trade", "admin"] as const satisfies readonly Scope[];
const launchpadScopes = ["launchpad:read", "launchpad:draft", "launchpad:consent", "launchpad:claim"] as const satisfies readonly LaunchpadScope[];
function subsets<T>(values: readonly T[]): T[][] {
  return Array.from({ length: 2 ** values.length }, (_, mask) => values.filter((_, i) => (mask & (1 << i)) !== 0));
}
const fixture = {
  synthetic: true,
  // Inert credential for the in-process fixture only; never a live key.
  credential: "bk_synthetic-policy-contract-fixture",
  credentialId: "synthetic-policy-contract-id",
};
interface OperationPolicy {
  "x-required-scopes": string[];
  "x-rate-limit": RouteDef["rateLimit"];
  responses: Record<string, {
    content: Record<string, { schema: Schema }>;
    headers?: Record<string, { required: boolean; schema: Schema }>;
  }>;
}
const document = JSON.parse(readFileSync("docs/openapi.json", "utf8")) as {
  paths: Record<string, Record<string, OperationPolicy>>;
  components: { schemas: Record<string, Schema> };
};
function operation(route: RouteDef): OperationPolicy {
  return document.paths[route.path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, "{$1}")]![route.method.toLowerCase()]!;
}
function label(route: RouteDef): string { return `${route.method} ${route.path}`; }
function storeFor(t: Cleanup): FileEventStore {
  const dir = mkdtempSync(join(tmpdir(), "bark-http-policy-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return new FileEventStore(join(dir, "events.synthetic.jsonl"));
}
function serverFor(options: ServerOptions): Server {
  // Opt in only for this fixture's construction; never enable a real listener.
  const previous = process.env.BARK_METRICS_ENABLED;
  process.env.BARK_METRICS_ENABLED = "1";
  try { return createServer({ ...options, logger: { log() {} } }); }
  finally {
    if (previous === undefined) delete process.env.BARK_METRICS_ENABLED;
    else process.env.BARK_METRICS_ENABLED = previous;
  }
}

interface Reply { status: number; headers: Headers; payload: string }
interface RequestCase {
  target: string;
  allowedStatus: number;
  socialBinding?: SocialPrincipalBinding;
  notifyBinding?: NotificationPrincipalBinding;
  webhookBinding?: WebhookPrincipalBinding;
  watchlistBinding?: WatchlistPrincipalBinding;
  searchBinding?: SearchAudience;
  trackingBinding?: { userId: string; canWrite: boolean };
  moderationBinding?: ModerationPrincipalBinding;
  creatorBinding?: CreatorPrincipalBinding;
  supportBinding?: SupportPrincipalBinding;
  listingBinding?: ListingBinding;
  paperBinding?: PaperBinding;
  privacyBinding?: PrivacyPrincipalBinding;
  rankingBinding?: string;
  helpBinding?: HelpContentActor;
}
/** Exercise the real request event with the same fixed local request each time.
 * No listeners, sockets, provider calls, signing, or effect-capable adapters. */
function call(server: Server, route: RouteDef, request: RequestCase, authenticated: boolean): Promise<Reply> {
  const headerRecord: Record<string, string> = {};
  if (authenticated) headerRecord.authorization = "Bearer " + fixture.credential;
  // Social writes validate the host grant after requiring this header. Omitting
  // the body is an ordinary validation failure after that gate, with no mutation.
  if (route.socialScope === "read+social-write") headerRecord["idempotency-key"] = "synthetic-policy-contract";
  const req = Object.assign(Readable.from([]), {
    synthetic: true, method: route.method, url: request.target, headers: headerRecord,
    headersDistinct: Object.fromEntries(Object.entries(headerRecord).map(([name, value]) => [name, [value]])),
  });
  return new Promise((resolve, reject) => {
    let status = 0;
    let headers = new Headers();
    const res = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number, values: Record<string, string>) {
        status = code;
        headers = new Headers(values);
        res.headersSent = true;
        return res;
      },
      end(payload: string) {
        res.emit("finish");
        res.emit("close");
        resolve({ status, headers, payload });
      },
      destroy() {
        res.emit("close");
        reject(new Error("synthetic response closed"));
      },
    });
    server.emit("request", req, res);
  });
}

interface ReadCase { path: string; params?: Record<string, string>; query?: Record<string, string | number>; token?: string }
function target(route: RouteDef, read?: ReadCase): string {
  const path = route.path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, (_, name: string) =>
    encodeURIComponent(read?.params?.[name] ?? "synthetic-policy-subject"));
  const url = new URL(path, "http://synthetic.invalid");
  for (const [name, value] of Object.entries(read?.query ?? {})) url.searchParams.set(name, String(value));
  assert.equal(matchRoute(route.method, url.pathname)?.route, route, label(route));
  return url.pathname + url.search;
}

function setup(t: Cleanup) {
  let time = now;
  const clock = () => time;
  const store = storeFor(t);
  const legacy = legacyFixture(store, clock);
  const market = marketFixture(clock);
  const social = socialFixture(clock);
  const notifications = notificationFixture(now);
  const webhooks = webhooksFixture();
  const watchlists = watchlistsFixture();
  const search = searchFixture(now);
  const tracking = walletTrackingFixture(now);
  const creator = creatorFixture(clock, social.social.backend.workspace);
  const support = supportFixture(clock);
  const listing = listingFixture(clock);
  const paper = paperRecordsFixture(now);
  const rankings = rankingFixture();
  const help = helpFixture();
  const privacy = privacyFixture(now);
  const launchpad = createFixture();
  const launchpadIdentity = launchpad.launchpad.identity.authenticate("Bearer " + token, now);
  assert.ok(launchpadIdentity);
  const reads = new Map<string, ReadCase>([...legacy.cases, ...market.cases, ...social.cases].map(read => [read.path, read]));
  function requestFor(route: RouteDef): RequestCase {
    if (route.privacyScope !== undefined) {
      const info: ReadCase = { path: route.path, params: { requestId: privacy.requestId } };
      // A registered completed export is read-only on retry, so running it
      // repeatedly solely exercises admin authorization and the rate window.
      return { target: target(route, info), allowedStatus: route.path === "/v1/privacy/requests" ? 400 : 200,
        privacyBinding: route.privacyScope.startsWith("admin+") ? privacyReviewBinding : privacyOwnerBinding };
    }
    if (route.helpContentScope !== undefined) {
      const info = helpCases.find(value => value.path === route.path) ??
        { path: route.path, params: { slug: helpKey.slug } };
      return { target: target(route, info), allowedStatus: route.method === "POST" ? 400 : 200,
        helpBinding: route.helpContentScope === "read+help-reviewer" ? helpReviewer :
          route.helpContentScope === "read+help-reader" ? helpReader : helpAuthor };
    }
    if (route.rankingScope !== undefined) {
      const info = rankingCases.find(value => value.path === route.path);
      assert.ok(info);
      return { target: target(route, info), allowedStatus: 200, rankingBinding: "synthetic-ranking-reader" };
    }
    if (route.paperScope !== undefined) {
      const info: ReadCase = { path: route.path,
        params: { accountId: route.path.endsWith("/archive") ? paper.old.id : paper.account.id, orderId: paper.current.id },
        query: route.method === "GET" ? { mode: "paper", ...(route.path.endsWith("/export") ? { format: "json" } : {}) } : {} };
      return { target: target(route, info), allowedStatus: route.method === "POST" ? 400 : 200, paperBinding };
    }
    if (route.listingScope !== undefined) {
      const info: ReadCase = { path: route.path, params: { requestId: syntheticListingRequest, projectId: syntheticListingProject } };
      return { target: target(route, info), allowedStatus: route.method === "POST" ? 400 : 200,
        listingBinding: route.listingScope === "admin+listing-requester" ? listingRequesterBinding :
          route.listingScope === "admin+listing-independent-reviewer" ? listingAppealBinding : listingBinding };
    }
    if (route.supportScope !== undefined) {
      const info: ReadCase = { path: route.path, params: { caseId: syntheticSupportCase } };
      return { target: target(route, info), allowedStatus: route.method === "POST" ? 400 : 200, supportBinding };
    }
    if (route.creatorScope !== undefined) {
      const info: ReadCase = { path: route.path, params: { projectId: syntheticCreatorProject, announcementId: syntheticCreatorAnnouncement } };
      // Mutations still require their retry key and body after the host grant.
      return { target: target(route, info), allowedStatus: route.method === "POST" ? 400 : 200, creatorBinding };
    }
    if (route.moderationScope !== undefined) {
      return { target: target(route), allowedStatus: route.method === "GET" || route.path.endsWith("/escalate-overdue") ? 200 : 400,
        moderationBinding: route.moderationScope === "read+appeal-review" ? reviewBinding : staffBinding };
    }
    if (route.walletTrackingScope !== undefined) {
      const deleting = route.path.endsWith("/delete");
      const info: ReadCase = { path: route.path, params: { trackingId: deleting ? "f".repeat(64) : tracking.record.id } };
      return { target: target(route, info), allowedStatus: deleting ? 404 : route.method === "POST" ? 400 : 200,
        trackingBinding: tracking.binding };
    }
    if (route.searchScope !== undefined) {
      const info: ReadCase = { path: route.path, query: { q: "Aurora" } };
      return { target: target(route, info), allowedStatus: 200, searchBinding: search.binding };
    }
    if (route.watchlistScope !== undefined) {
      const deleting = route.path.endsWith("/delete");
      const missingId = "00000000-0000-4000-8000-000000000000";
      const info: ReadCase = { path: route.path, params: { watchlistId: deleting ? missingId : watchlists.id } };
      return { target: target(route, info), allowedStatus: deleting ? 404 : route.method === "POST" ? 400 : 200,
        watchlistBinding: watchlists.binding };
    }
    if (route.webhookScope !== undefined) {
      const deleting = route.path.endsWith("/delete");
      const missingId = "00000000-0000-4000-8000-000000000000";
      const info: ReadCase = { path: route.path, params: { subscriptionId: deleting ? missingId : webhooks.id } };
      return { target: target(route, info), allowedStatus: deleting ? 404 : route.method === "POST" ? 400 : 200,
        webhookBinding: webhooks.binding };
    }
    if (route.notifyScope !== undefined) {
      const info: ReadCase = { path: route.path, params: { notificationId: notifications.id } };
      return { target: target(route, info), allowedStatus: 200, notifyBinding: notifications.binding };
    }
    if (route.r2Scope !== undefined) {
      // The R2 configuration is deliberately absent; exact grants still gate every attempt.
      return { target: target(route, { path: route.path, query: { mode: "paper" } }), allowedStatus: 501 };
    }
    if (route.r1Scope !== undefined) {
      // No drafts exist and no peripheral read ports are configured. The two
      // required-draft views return 404; the other views expose pending or
      // unavailable facts rather than implying that the absent records are zero.
      const info: ReadCase = { path: route.path, params: { projectId }, query: route.path === "/v1/views/r1/discovery"
        ? { mode: "paper", commitment: "confirmed" } : { mode: "paper" } };
      const requiresDraft = route.path === "/v1/views/r1/studio/:projectId" || route.path === "/v1/views/r1/project/:projectId";
      return { target: target(route, info), allowedStatus: requiresDraft ? 404 : 200 };
    }
    if (route.launchpadScope !== undefined) {
      // The fixture's draft repository is deliberately empty. A permitted read
      // can reach a real 404 (or discovery 200); writes need a missing idempotency
      // header before any draft or frontier handling would be attempted.
      const info: ReadCase = { path: route.path, params: { projectId }, query: route.path === "/launchpad/discovery"
        ? { mode: "paper", commitment: "confirmed" } : { mode: "paper" } };
      return { target: target(route, info), allowedStatus: route.method === "POST" ? 400 : route.path === "/launchpad/discovery" ? 200 : 404 };
    }
    const read = reads.get(route.path);
    if (route.method === "GET") assert.ok(read, label(route) + " has a synthetic read case");
    let socialBinding: SocialPrincipalBinding | undefined;
    if (route.socialScope !== undefined) {
      const actor = read?.token ?? social.cases[0]!.token;
      const verified = social.keys.verify(actor, { now, requiredScope: "read" });
      assert.ok(verified.ok);
      const binding = social.social.bind(verified.key.id);
      assert.ok(binding);
      socialBinding = binding;
    }
    return {
      target: target(route, read), socialBinding,
      allowedStatus: route.method === "GET" ? 200 : route.path === "/orders" ? 501 : 400,
    };
  }
  function create(scopes: Scope[], binding?: KeyBinding | null, socialBinding?: SocialPrincipalBinding | null,
    notifyBinding?: NotificationPrincipalBinding | null, searchBinding?: SearchAudience | null, trackingBinding?: RequestCase["trackingBinding"] | null, moderationBinding?: ModerationPrincipalBinding | null, contentBinding?: CreatorPrincipalBinding | null, supportGrant?: SupportPrincipalBinding | null, listingGrant?: ListingBinding | null, paperGrant?: PaperBinding | null, privacyGrant?: PrivacyPrincipalBinding | null, webhookGrant?: WebhookPrincipalBinding | null, watchlistGrant?: WatchlistPrincipalBinding | null, rankingGrant?: string | null, helpGrant?: HelpContentActor | null) {
    const keys = new KeyStore([{
      id: fixture.credentialId, prefix: "bk_synthetic", hash: hashKey(fixture.credential),
      scopes, label: "synthetic policy fixture", createdAt: now, expiresAt: null,
    }]);
    if (helpGrant !== undefined) return serverFor({ store, now: clock, keys, helpContent: help.options(fixture.credentialId, helpGrant) });
    if (rankingGrant !== undefined) return serverFor({ store, now: clock, keys, rankings: rankings.options(fixture.credentialId, rankingGrant) });
    if (watchlistGrant !== undefined) return serverFor({ store, now: clock, keys, watchlists: watchlists.options(fixture.credentialId, watchlistGrant) });
    if (webhookGrant !== undefined) return serverFor({ store, now: clock, keys, webhooks: webhooks.options(fixture.credentialId, webhookGrant) });
    if (privacyGrant !== undefined) return serverFor({ store, now: clock, keys, privacy: privacy.options(fixture.credentialId, privacyGrant) });
    if (paperGrant !== undefined) return serverFor({ store, now: clock, keys, paperRecords: paper.options(fixture.credentialId, paperGrant) });
    if (listingGrant !== undefined) return serverFor({ store, now: clock, keys, listing: listing.options(fixture.credentialId, listingGrant) });
    const bindings = new Map<string, KeyBinding>();
    if (binding) bindings.set(fixture.credentialId, binding);
    const identity = new KeyIdentityProvider(keys, bindings);
    return serverFor({ ...legacy.options, store, now: clock, keys, market: market.market, intel: market.intel,
      launchpad: { ...launchpad.launchpad, identity },
      r1: { synthetic: true, identity, ports: launchpad.launchpad.ports },
      social: { ...social.social, bind: id => id === fixture.credentialId ? socialBinding ?? null : null },
      notifications: { synthetic: true, backend: notifications.backend, bind: id => id === fixture.credentialId ? notifyBinding ?? null : null },
      search: { synthetic: true, backend: search.backend, bind: id => id === fixture.credentialId ? searchBinding ?? null : null },
      walletTracking: { synthetic: true, backend: tracking.backend, portfolio: tracking.portfolio, bind: id => id === fixture.credentialId ? trackingBinding ?? null : null },
      moderation: moderationOptions(social.social.backend, fixture.credentialId, moderationBinding ?? null),
      creator: creator.options(fixture.credentialId, contentBinding ?? null),
      support: support.options(fixture.credentialId, supportGrant ?? null),
    });
  }
  const binding = (scopes: LaunchpadScope[]): KeyBinding => ({
    account: launchpadIdentity.account, beneficiaryId: launchpadIdentity.beneficiaryId, scopes,
  });
  return { create, requestFor, binding, setTime: (at: number) => { time = at; } };
}

function requiresNoStore(route: RouteDef, status: number): boolean {
  return Boolean(route.launchpadScope || route.marketScope || route.intelScope || route.socialScope || route.r1Scope || route.r2Scope || route.notifyScope || route.webhookScope || route.watchlistScope || route.searchScope || route.walletTrackingScope || route.moderationScope || route.creatorScope || route.supportScope || route.listingScope || route.paperScope || route.privacyScope || route.rankingScope || route.helpContentScope || route.requiredScope ||
      (route.path === "/health" && status === 200));
}

function assertResponse(reply: Reply, route: RouteDef, expected: number, context: string) {
  assert.equal(reply.status, expected, context);
  const declared = operation(route).responses[String(expected)];
  assert.ok(declared, context + " documented status");
  assert.ok(reply.headers.get("x-request-id"), context + " correlation");
  const mime = reply.headers.get("content-type")?.split(";")[0] ?? "";
  const content = declared.content[mime];
  assert.ok(content, context + " documented media type");
  const body: unknown = mime === "application/json" ? JSON.parse(reply.payload) : reply.payload;
  assert.deepEqual(schemaProblems(content.schema, body, document.components.schemas), [], context);
  for (const [name, header] of Object.entries(declared.headers ?? {})) {
    const value = reply.headers.get(name);
    if (value === null) assert.equal(header.required, false, context + " missing required header " + name);
    else assert.deepEqual(schemaProblems(header.schema, value, document.components.schemas), [], context + " " + name);
  }
  const expectedCode: Partial<Record<number, ApiError["error"]["code"]>> = {
    400: "bad_request", 401: "unauthorized", 403: "unauthorized", 404: "not_found", 429: "rate_limited", 501: "not_implemented",
  };
  if (expected >= 400) {
    const error = (body as ApiError).error;
    assert.equal(error.code, expectedCode[expected], context);
    assert.equal(error.requestId, reply.headers.get("x-request-id"), context);
    assert.equal(reply.headers.get("www-authenticate"), expected === 401 ? "Bearer" : null, context);
  }
}

function legacyRequired(route: RouteDef): Scope | null {
  if (route.auth === "none") return null;
  if (route.requiredScope === "admin" || route.marketScope === "admin") return "admin";
  return route.method === "POST" ? "trade" : "read";
}

// A rate-limit worker (see the end of this file) loads this module only for its helpers, so
// there the tests below are not declared again.
const test = isMainThread ? nodeTest : ((() => undefined) as unknown as typeof nodeTest);

test("OpenAPI route policy: exact scopes, budgets and cache declarations", () => {
  for (const route of ROUTES) {
    const scopes: string[] = route.launchpadScope !== undefined ? [route.launchpadScope]
      : route.r1Scope !== undefined ? ["read", "launchpad:read"]
      : route.r2Scope !== undefined ? [route.r2Scope]
      : route.privacyScope !== undefined ? route.privacyScope.startsWith("admin+")
        ? ["admin", "privacy:principal", "privacy:review", ...(route.privacyScope === "admin+privacy-run" ? ["privacy:run"] : [])]
        : ["read", "privacy:principal", "privacy:owner", ...(route.privacyScope === "read+privacy-owner-write" ? ["privacy:write"] : [])]
      : route.helpContentScope !== undefined ? ["read", "help:principal", "help:" + route.helpContentScope.split("+help-")[1]]
      : route.rankingScope !== undefined ? ["read", "ranking:principal"]
      : route.paperScope !== undefined ? ["read", "paper:principal", ...(route.paperScope === "read+paper-write" ? ["paper:write"] : [])]
      : route.listingScope !== undefined ? route.listingScope === "public-notice" ? [] : ["admin", "listing:principal",
        ...(route.listingScope === "admin+listing-reviewer" ? ["listing:reviewer"] : []),
        ...(route.listingScope === "admin+listing-requester" ? ["listing:requester"] : []),
        ...(route.listingScope === "admin+listing-independent-reviewer" ? ["listing:independent-reviewer"] : []),
        ...(route.method === "POST" ? ["listing:write"] : [])]
      : route.supportScope !== undefined ? ["read", "support:principal",
        route.supportScope.includes("-admin") ? "support:admin" : "support:owner",
        ...(route.method === "POST" ? ["support:write"] : [])]
      : route.creatorScope !== undefined ? ["read", "creator:principal", ...(route.creatorScope === "read+creator-write" ? ["creator:write"] : [])]
      : route.moderationScope !== undefined ? ["read", "moderation:principal",
        ...(route.moderationScope === "read+moderation-queue" ? ["moderation:queue"] : []),
        ...(route.moderationScope === "read+moderation-staff" ? ["moderation:staff"] : []),
        ...(route.moderationScope === "read+moderation-decision" ? ["moderation:moderator"] : []),
        ...(route.moderationScope === "read+appeal-review" ? ["moderation:independent-reviewer"] : []),
        ...(route.method === "POST" ? ["moderation:write"] : [])]
      : route.walletTrackingScope !== undefined ? ["read", "wallet-tracking:principal", ...(route.walletTrackingScope === "read+social-write" ? ["social:write"] : [])]
      : route.searchScope !== undefined ? ["read", "search:principal"]
      : route.watchlistScope !== undefined ? ["read", "watchlist:principal", ...(route.watchlistScope === "read+watchlist-write" ? ["watchlist:write"] : [])]
      : route.webhookScope !== undefined ? ["read", "webhook:principal", ...(route.webhookScope === "read+webhook-write" ? ["webhook:write"] : [])]
      : route.notifyScope !== undefined ? ["read", "notification:principal", ...(route.notifyScope === "read+social-write" ? ["social:write"] : [])]
      : route.socialScope !== undefined ? ["read", "social:principal", ...(route.socialScope === "read+social-write" ? ["social:write"] : [])]
      : legacyRequired(route) === null ? [] : [legacyRequired(route)!];
    assert.deepEqual(operation(route)["x-required-scopes"], scopes, label(route));
    assert.deepEqual(operation(route)["x-rate-limit"], route.rateLimit, label(route));
    const retry = operation(route).responses["429"]?.headers?.["Retry-After"];
    assert.equal(retry?.required, true, label(route));
    assert.deepEqual(retry?.schema, { type: "string", pattern: "^[1-9][0-9]*$" }, label(route));
    for (const [status, response] of Object.entries(operation(route).responses)) {
      const cache = response.headers?.["Cache-Control"];
      if (requiresNoStore(route, Number(status))) {
        assert.equal(cache?.required, true, label(route));
        assert.deepEqual(cache?.schema, { type: "string", const: "no-store" }, label(route));
      } else assert.equal(cache?.required, undefined, label(route));
    }
  }
});

test("each legacy, marketplace and intelligence route enforces exact key scope membership", async t => {
  const h = setup(t);
  const routes = ROUTES.filter(route => route.launchpadScope === undefined && route.socialScope === undefined && route.r1Scope === undefined && route.r2Scope === undefined && route.notifyScope === undefined && route.webhookScope === undefined && route.watchlistScope === undefined && route.searchScope === undefined && route.walletTrackingScope === undefined && route.moderationScope === undefined && route.creatorScope === undefined && route.supportScope === undefined && route.listingScope === undefined && route.paperScope === undefined && route.privacyScope === undefined && route.rankingScope === undefined && route.helpContentScope === undefined);
  for (const route of routes) {
    const request = h.requestFor(route);
    const required = legacyRequired(route);
    assertResponse(await call(h.create([]), route, request, false), route,
      required === null ? request.allowedStatus : 401, label(route) + " anonymous");
    for (const scopes of subsets(legacyScopes)) {
      const expected = required === null || scopes.includes(required) ? request.allowedStatus : required === "admin" ? 403 : 401;
      assertResponse(await call(h.create(scopes), route, request, true), route, expected, label(route) + " " + JSON.stringify(scopes));
    }
  }
});

test("every launchpad route requires its explicit host grant independently of all legacy scope combinations", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.launchpadScope !== undefined)) {
    const request = h.requestFor(route);
    assertResponse(await call(h.create([]), route, request, false), route, 401, label(route) + " anonymous");
    for (const scopes of subsets(legacyScopes)) {
      assertResponse(await call(h.create(scopes), route, request, true), route, 401, label(route) + " unbound");
      for (const grants of subsets(launchpadScopes)) {
        const context = label(route) + " " + JSON.stringify({ scopes, grants });
        const expected = grants.includes(route.launchpadScope!) ? request.allowedStatus : 403;
        assertResponse(await call(h.create(scopes, h.binding(grants)), route, request, true), route, expected, context);
      }
    }
  }
});

test("every R1 view requires the read key scope AND the explicit bound launchpad read grant", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.r1Scope !== undefined)) {
    const request = h.requestFor(route);
    assertResponse(await call(h.create([]), route, request, false), route, 401, label(route) + " anonymous");
    for (const scopes of subsets(legacyScopes)) {
      // Exact ordinary read scope is checked before selecting a launchpad
      // identity. Trade/admin alone cannot stand in for either grant.
      const read = scopes.includes("read");
      assertResponse(await call(h.create(scopes), route, request, true), route, read ? 401 : 403, label(route) + " unbound");
      for (const grants of subsets(launchpadScopes)) {
        const context = label(route) + " " + JSON.stringify({ scopes, grants });
        const expected = read && grants.includes("launchpad:read") ? request.allowedStatus : 403;
        assertResponse(await call(h.create(scopes, h.binding(grants)), route, request, true), route, expected, context);
      }
    }
  }
});

test("every R2 view enforces exact read or admin scope", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.r2Scope !== undefined)) {
    const request = h.requestFor(route);
    assertResponse(await call(h.create([]), route, request, false), route, 401, label(route));
    for (const scopes of subsets(legacyScopes)) {
      assertResponse(await call(h.create(scopes), route, request, true), route,
        scopes.includes(route.r2Scope!) ? request.allowedStatus : 403, label(route) + " " + JSON.stringify(scopes));
    }
  }
});

test("every social and messaging route requires read and principal binding, with separate write authority", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.socialScope !== undefined)) {
    const request = h.requestFor(route);
    assert.ok(request.socialBinding, label(route));
    assertResponse(await call(h.create([]), route, request, false), route, 401, label(route) + " anonymous");
    for (const scopes of subsets(legacyScopes)) {
      for (const grant of ["unbound", "read-only", "write"] as const) {
        const binding = grant === "unbound" ? null : { ...request.socialBinding, canWrite: grant === "write" };
        const permitted = scopes.includes("read") && binding !== null &&
          (route.socialScope !== "read+social-write" || binding.canWrite);
        const context = label(route) + " " + JSON.stringify({ scopes, grant });
        assertResponse(await call(h.create(scopes, null, binding), route, request, true), route,
          permitted ? request.allowedStatus : 403, context);
      }
    }
  }
});

test("notification reads and acknowledgements require exact read plus bound user and explicit write grant", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.notifyScope !== undefined)) {
    const request = h.requestFor(route);
    assert.ok(request.notifyBinding);
    assertResponse(await call(h.create([]), route, request, false), route, 401, label(route));
    for (const scopes of subsets(legacyScopes)) {
      for (const grant of ["unbound", "read-only", "write"] as const) {
        const binding = grant === "unbound" ? null : { ...request.notifyBinding, canWrite: grant === "write" };
        const permitted = scopes.includes("read") && binding !== null &&
          (route.notifyScope !== "read+social-write" || binding.canWrite);
        const context = label(route) + " " + JSON.stringify({ scopes, grant });
        assertResponse(await call(h.create(scopes, null, null, binding), route, request, true), route,
          permitted ? request.allowedStatus : 403, context);
      }
    }
  }
});

test("every webhook route requires read, current owner and a separate webhook write grant", async t => {
  const h = setup(t);
  const create = (scopes: Scope[], grant: WebhookPrincipalBinding | null) =>
    h.create(scopes, null, null, null, null, null, null, null, null, undefined, undefined, undefined, grant);
  for (const route of ROUTES.filter(route => route.webhookScope !== undefined)) {
    const request = h.requestFor(route);
    assert.ok(request.webhookBinding);
    assertResponse(await call(create([], null), route, request, false), route, 401, label(route));
    for (const scopes of subsets(legacyScopes)) for (const grant of ["unbound", "read-only", "write"] as const) {
      const binding = grant === "unbound" ? null : { ...request.webhookBinding, canWrite: grant === "write" };
      const permitted = scopes.includes("read") && binding !== null &&
        (route.webhookScope !== "read+webhook-write" || binding.canWrite);
      const context = label(route) + " " + JSON.stringify({ scopes, grant });
      assertResponse(await call(create(scopes, binding), route, request, true), route,
        permitted ? request.allowedStatus : 403, context);
    }
  }
});

test("every watchlist route requires read, current owner and a separate watchlist write grant", async t => {
  const h = setup(t);
  const create = (scopes: Scope[], grant: WatchlistPrincipalBinding | null) =>
    h.create(scopes, null, null, null, null, null, null, null, null, undefined, undefined, undefined, undefined, grant);
  for (const route of ROUTES.filter(route => route.watchlistScope !== undefined)) {
    const request = h.requestFor(route);
    assert.ok(request.watchlistBinding);
    assertResponse(await call(create([], null), route, request, false), route, 401, label(route));
    for (const scopes of subsets(legacyScopes)) for (const grant of ["unbound", "read-only", "write"] as const) {
      const binding = grant === "unbound" ? null : { ...request.watchlistBinding, canWrite: grant === "write" };
      const permitted = scopes.includes("read") && binding !== null &&
        (route.watchlistScope !== "read+watchlist-write" || binding.canWrite);
      const context = label(route) + " " + JSON.stringify({ scopes, grant });
      assertResponse(await call(create(scopes, binding), route, request, true), route,
        permitted ? request.allowedStatus : 403, context);
    }
  }
});

test("search reads require exact read scope and a current bound principal", async t => {
  const h = setup(t);
  const route = ROUTES.find(route => route.searchScope !== undefined);
  assert.ok(route);
  const request = h.requestFor(route);
  assert.ok(request.searchBinding);
  assertResponse(await call(h.create([]), route, request, false), route, 401, label(route));
  for (const scopes of subsets(legacyScopes)) {
    for (const binding of [null, request.searchBinding]) {
      const permitted = scopes.includes("read") && binding !== null;
      assertResponse(await call(h.create(scopes, null, null, null, binding), route, request, true), route,
        permitted ? request.allowedStatus : 403, label(route) + " " + JSON.stringify({ scopes, bound: binding !== null }));
    }
  }
});

test("wallet tracking requires a current principal and exact delegated scope", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.walletTrackingScope !== undefined)) {
    const request = h.requestFor(route);
    assert.ok(request.trackingBinding);
    assertResponse(await call(h.create([]), route, request, false), route, 401, label(route));
    for (const scopes of subsets(legacyScopes)) for (const grant of ["unbound", "read-only", "write"] as const) {
      const binding = grant === "unbound" ? null : { ...request.trackingBinding, canWrite: grant === "write" };
      const permitted = scopes.includes("read") && binding !== null &&
        (route.walletTrackingScope !== "read+social-write" || binding.canWrite);
      assertResponse(await call(h.create(scopes, null, null, null, null, binding), route, request, true), route,
        permitted ? request.allowedStatus : 403, label(route) + " " + JSON.stringify({ scopes, grant }));
    }
  }
});

test("workspace routes require exact read, host binding and distinct review roles", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.moderationScope !== undefined)) {
    const request = h.requestFor(route);
    assertResponse(await call(h.create([]), route, request, false), route, 401, label(route));
    for (const scopes of subsets(legacyScopes)) for (const role of [null, ordinaryBinding, staffBinding, reviewBinding,
      { ...staffBinding, canWrite: false }]) {
      const staff = scopes.includes("admin") || role?.roles.some(value => value.role === "bark-moderator");
      const review = !staff && role?.roles.some(value => value.role === "independent-reviewer");
      const access = route.moderationScope === "read+moderation-queue" ? staff || review :
        route.moderationScope === "read+moderation-staff" ? staff :
        route.moderationScope === "read+moderation-decision" ? role?.roles.some(value => value.role === "bark-moderator") :
        route.moderationScope === "read+appeal-review" ? review : true;
      const permitted = scopes.includes("read") && role !== null && access &&
        (route.method === "GET" || role.canWrite);
      assertResponse(await call(h.create(scopes, null, null, null, null, null, role), route, request, true),
        route, permitted ? request.allowedStatus : 403, label(route) + " " + JSON.stringify({ scopes, role }));
    }
  }
});

test("creator routes require exact read, current owner binding and an independent write grant", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.creatorScope !== undefined)) {
    const request = h.requestFor(route);
    assert.ok(request.creatorBinding);
    assertResponse(await call(h.create([]), route, request, false), route, 401, label(route));
    for (const scopes of subsets(legacyScopes)) for (const grant of ["unbound", "read-only", "write"] as const) {
      const binding = grant === "unbound" ? null : { ...request.creatorBinding, canWrite: grant === "write" };
      const permitted = scopes.includes("read") && binding !== null &&
        (route.creatorScope !== "read+creator-write" || binding.canWrite);
      assertResponse(await call(h.create(scopes, null, null, null, null, null, null, binding), route, request, true),
        route, permitted ? request.allowedStatus : 403, label(route) + " " + JSON.stringify({ scopes, grant }));
    }
    if (route.method === "GET") {
      const stranger = { principalId: "synthetic-unrelated-owner", canWrite: true };
      assertResponse(await call(h.create(["read", "trade", "admin"], null, null, null, null, null, null, stranger), route, request, true),
        route, 403, label(route) + " unrelated host principal");
    }
  }
});

test("support routes require exact read and distinct host owner, admin and write grants", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.supportScope !== undefined)) {
    const request = h.requestFor(route);
    assert.ok(request.supportBinding);
    assertResponse(await call(h.create([]), route, request, false), route, 401, label(route));
    for (const scopes of subsets(legacyScopes)) for (const grant of ["unbound", "owner-read", "owner-write", "admin-read", "admin-write"] as const) {
      const binding = grant === "unbound" ? null : {
        ...request.supportBinding, isAdmin: grant.startsWith("admin"), canWrite: grant.endsWith("write"),
      };
      const permitted = scopes.includes("read") && binding !== null &&
        (!route.supportScope!.includes("-admin") || binding.isAdmin) && (route.method === "GET" || binding.canWrite);
      assertResponse(await call(h.create(scopes, null, null, null, null, null, null, null, binding), route, request, true),
        route, permitted ? request.allowedStatus : 403, label(route) + " " + JSON.stringify({ scopes, grant }));
    }
    if (route.supportScope === "read+support-owner") {
      const stranger = { principalId: "synthetic-unrelated-owner", isAdmin: true, canWrite: true };
      assertResponse(await call(h.create(["read", "admin"], null, null, null, null, null, null, null, stranger), route, request, true),
        route, 403, label(route) + " unrelated owner");
    }
  }
});

test("listing routes intersect admin scope with the current principal and distinct role grants", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.listingScope !== undefined)) {
    const request = h.requestFor(route);
    const isPublic = route.listingScope === "public-notice";
    assertResponse(await call(h.create([], null, null, null, null, null, null, null, null, null), route, request, false), route, isPublic ? 200 : 401, label(route));
    for (const scopes of subsets(legacyScopes)) for (const grant of [null, listingBinding, listingRequesterBinding,
      listingAppealBinding, { ...request.listingBinding!, canWrite: false }]) {
      const allowedRole = route.listingScope === "admin+listing-reviewer" ? grant?.role === "listing-reviewer" :
        route.listingScope === "admin+listing-requester" ? grant?.role === "requester" :
        route.listingScope === "admin+listing-independent-reviewer" ? grant?.role === "independent-reviewer" :
        grant?.role === "listing-reviewer" || grant?.role === "requester" || grant?.role === "independent-reviewer";
      const permitted = isPublic || (scopes.includes("admin") && grant !== null && allowedRole &&
        (route.method === "GET" || grant.canWrite));
      assertResponse(await call(h.create(scopes, null, null, null, null, null, null, null, null, grant), route, request, true), route,
        permitted ? request.allowedStatus : 403, label(route) + " " + JSON.stringify({ scopes, grant }));
    }
  }
});

test("paper records: read scope intersects the current owner grant", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.paperScope !== undefined)) {
    const request = h.requestFor(route);
    assertResponse(await call(h.create([], null, null, null, null, null, null, null, null, undefined, null), route, request, false), route, 401, label(route));
    for (const scopes of subsets(legacyScopes)) for (const grant of [null, paperBinding, { ...paperBinding, canWrite: false }]) {
      const allowed = scopes.includes("read") && grant !== null && (route.method === "GET" || grant.canWrite);
      const server = h.create(scopes, null, null, null, null, null, null, null, null, undefined, grant);
      assertResponse(await call(server, route, request, true), route, allowed ? request.allowedStatus : 403,
        label(route) + " " + JSON.stringify({ scopes, grant }));
    }
  }
});

test("privacy routes require exact scope and distinct owner and reviewer grants", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.privacyScope !== undefined)) {
    const request = h.requestFor(route);
    const create = (scopes: Scope[], grant: PrivacyPrincipalBinding | null) =>
      h.create(scopes, null, null, null, null, null, null, null, null, undefined, undefined, grant);
    assertResponse(await call(create([], null), route, request, false), route, 401, label(route));
    for (const scopes of subsets(legacyScopes)) {
      for (const grant of [null, privacyOwnerBinding, { ...privacyOwnerBinding, canWrite: false },
        privacyReviewBinding, { ...privacyReviewBinding, canRun: false }] as const) {
        const allowed = route.privacyScope?.startsWith("admin+") ?
          scopes.includes("admin") && grant?.role === "reviewer" && (route.method === "GET" || grant.canRun) :
          scopes.includes("read") && grant?.role === "owner" && (route.method === "GET" || grant.canWrite);
        assertResponse(await call(create(scopes, grant), route, request, true), route,
          allowed ? request.allowedStatus : 403, label(route) + " " + JSON.stringify({ scopes, grant }));
      }
    }
    if (route.privacyScope === "read+privacy-owner") {
      const other = { ...privacyOwnerBinding, principalId: "synthetic-unrelated-owner" };
      assertResponse(await call(create(["read", "admin"], other), route, request, true), route, 404, label(route));
    }
  }
});

test("synthetic ranking routes require exact read scope and a current bound principal", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.rankingScope !== undefined)) {
    const request = h.requestFor(route);
    const create = (scopes: Scope[], grant: string | null) =>
      h.create(scopes, null, null, null, null, null, null, null, null, undefined, undefined, undefined, undefined, undefined, grant);
    assertResponse(await call(create([], null), route, request, false), route, 401, label(route));
    for (const scopes of subsets(legacyScopes)) {
      for (const grant of [null, request.rankingBinding!] as const) {
        const allowed = scopes.includes("read") && grant !== null;
        assertResponse(await call(create(scopes, grant), route, request, true), route,
          allowed ? request.allowedStatus : 403, label(route) + " " + JSON.stringify({ scopes, grant }));
      }
    }
  }
});

test("help content routes require exact read scope and a current role", async t => {
  const h = setup(t);
  for (const route of ROUTES.filter(route => route.helpContentScope !== undefined)) {
    const request = h.requestFor(route);
    const create = (scopes: Scope[], grant: HelpContentActor | null) =>
      h.create(scopes, null, null, null, null, null, null, null, null, undefined, undefined, undefined, undefined, undefined, undefined, grant);
    assertResponse(await call(create([], null), route, request, false), route, 401, label(route));
    for (const scopes of subsets(legacyScopes)) {
      for (const grant of [null, helpReader, helpAuthor, helpReviewer]) {
        const scope = route.helpContentScope;
        const permitted = scopes.includes("read") && grant !== null && (
          scope === "read+help-reader" || scope === "read+help-editor" && grant.role !== "reader" ||
          scope === "read+help-author" && grant.role === "author" || scope === "read+help-reviewer" && grant.role === "reviewer");
        assertResponse(await call(create(scopes, grant), route, request, true), route,
          permitted ? request.allowedStatus : 403, label(route) + " " + JSON.stringify({ scopes, grant }));
      }
    }
  }
});

test("every route's declared window admits its budget, returns typed 429 at exhaustion, and resets on time", async t => {
  const blocks = rateBlocks();
  const failed = await inWorkers(blocks.length);
  // The first block in the old order that failed in a worker runs again here, so the test
  // reports that block's own assertion error, as the one-at-a-time loop did.
  for (const [index, { route, authenticated }] of blocks.entries()) {
    if (failed.has(index)) await rateBlock(t, ROUTES[route]!, authenticated);
  }
  assert.deepEqual([...failed], [], "rate-limit blocks that failed in a worker");
});

// The rate-limit test has one block per route and caller kind: anonymous, and authorized as well
// when the route needs a key. Each block sets up its own fixtures and server. Together the blocks
// take most of this file's time, so a few worker threads share them out. Every block runs once.
interface Cleanup { after(hook: () => void): void }
interface RateBlock { route: number; authenticated: boolean }

function rateBlocks(): RateBlock[] {
  return ROUTES.flatMap((route, index) =>
    (route.auth === "key" ? [false, true] : [false]).map(authenticated => ({ route: index, authenticated })));
}

async function rateBlock(t: Cleanup, route: RouteDef, authenticated: boolean): Promise<void> {
  // Each independent server has the same frozen local clock. Exercise a single
  // route budget below the distinct process-wide ceiling. Do so for both anonymous
  // and authorized callers when a route requires authentication.
  const { max, windowSeconds } = route.rateLimit;
  // Fresh domain fixtures keep each clock monotonic when the next server is constructed.
  const h = setup(t);
  const request = h.requestFor(route);
  const scopes: Scope[] = route.moderationScope === "read+appeal-review" ? ["read"] : [...legacyScopes];
  const server = h.create(scopes, h.binding([...launchpadScopes]),
    request.socialBinding ? { ...request.socialBinding, canWrite: true } : null,
    request.notifyBinding ?? null, request.searchBinding ?? null, request.trackingBinding ?? null, request.moderationBinding ?? null, request.creatorBinding ?? null, request.supportBinding ?? null, request.listingBinding, request.paperBinding, request.privacyBinding, request.webhookBinding, request.watchlistBinding, request.rankingBinding, request.helpBinding);
  const expected = !authenticated && route.auth === "key" ? 401 : request.allowedStatus;
  const context = label(route) + (authenticated ? " authorized" : " anonymous");
  for (let i = 0; i < max; i++) {
    const reply = await call(server, route, request, authenticated);
    if (i === 0) assertResponse(reply, route, expected, context);
    assert.equal(reply.status, expected, context);
    if (requiresNoStore(route, expected)) assert.equal(reply.headers.get("cache-control"), "no-store", context);
    assert.equal(reply.headers.get("ratelimit-limit"), String(max), context);
    assert.equal(reply.headers.get("ratelimit-remaining"), String(max - i - 1), context);
    assert.equal(reply.headers.get("ratelimit-reset"), String(now + windowSeconds), context);
  }
  const denied = await call(server, route, request, authenticated);
  assertResponse(denied, route, 429, context);
  assert.equal(denied.headers.get("ratelimit-remaining"), "0", context);
  assert.equal(denied.headers.get("ratelimit-limit"), String(max), context);
  assert.equal(denied.headers.get("ratelimit-reset"), String(now + windowSeconds), context);
  assert.equal(denied.headers.get("retry-after"), String(windowSeconds), context);
  h.setTime(now + windowSeconds);
  const reset = await call(server, route, request, authenticated);
  assertResponse(reset, route, expected, context);
  assert.equal(reset.headers.get("ratelimit-remaining"), String(max - 1), context);
  assert.equal(reset.headers.get("ratelimit-reset"), String(now + 2 * windowSeconds), context);
}

// Up to four workers take block numbers from one shared counter until there are none left.
// Resolves, once every worker has stopped, to the blocks that failed and their errors.
async function inWorkers(count: number): Promise<Map<number, string>> {
  const next = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  const failed = new Map<number, string>();
  const ran = new Set<number>();
  const pool = Array.from({ length: Math.max(1, Math.min(4, availableParallelism() - 1, count)) },
    () => new Worker(new URL(import.meta.url), { workerData: { rateBlocks: next } }));
  try {
    await Promise.all(pool.map(worker => new Promise<void>((resolve, reject) => {
      worker.on("message", ({ block, error }: { block: number; error?: string }) => {
        ran.add(block);
        if (error !== undefined) failed.set(block, error);
      });
      worker.on("error", reject);
      worker.on("exit", code => code === 0 ? resolve() : reject(new Error("rate-limit worker exited with code " + code)));
    })));
  } finally {
    for (const worker of pool) void worker.terminate();
  }
  assert.equal(ran.size, count, "every rate-limit block ran");
  return failed;
}

// The worker side: runs the next block until none are left and reports the outcome of each.
async function rateWorker(next: Int32Array): Promise<void> {
  const blocks = rateBlocks();
  for (let index = Atomics.add(next, 0, 1); index < blocks.length; index = Atomics.add(next, 0, 1)) {
    const { route, authenticated } = blocks[index]!;
    const hooks: (() => void)[] = [];
    try {
      await rateBlock({ after: hook => hooks.push(hook) }, ROUTES[route]!, authenticated);
      parentPort!.postMessage({ block: index });
    } catch (error) {
      parentPort!.postMessage({ block: index, error: error instanceof Error ? error.stack ?? error.message : String(error) });
    } finally {
      for (const hook of hooks) hook();
    }
  }
}

if (!isMainThread && workerData?.rateBlocks instanceof Int32Array) await rateWorker(workerData.rateBlocks);
