import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import { encodeCursor, paginate, MAX_CURSOR_LENGTH, R1_DISCOVERY_CURSOR_SCOPE, R1_ROUTES, type LaunchpadScope, type R1Discovery, type R1Activity, type R1Claims } from "@bark/api";
import { hashKey, KeyStore, type Scope } from "@bark/auth";
import { FileEventStore } from "@bark/runner";
import { createServer, KeyIdentityProvider, type R1Options, type DraftRecord, type AccountContext } from "../src/index.js";
import { account, beneficiaryId, credential, projectId, draftInput, observed, scoped, receipt, lifecycle, discoveryRow } from "./fixtures/launchpad.synthetic.js";

const prefix = "/v1/views/r1/";
const keyId = "synthetic-view-key";
const now = 1_700_000_000;
const draft: DraftRecord = {
  id: projectId, chain: "localnet", identity: draftInput.identity, templateVersion: draftInput.templateVersion,
  path: { kind: "curve", quoteReference: { status: "unknown" }, poolId: { status: "unknown" },
    lpControl: { status: "unknown" }, curveStateReference: { status: "unknown" }, migrationTime: { status: "unknown" } },
  supply: { fixedSupply: { asset: { kind: "projectToken", projectId, chain: "localnet", decimals: 6 },
    units: 9007199254740993123456n }, team: { kind: "none", allocationBps: 0 }, ecosystemBps: 0 },
};

interface Setup {
  scopes?: Scope[];
  grants?: LaunchpadScope[];
  context?: AccountContext;
  ports?: Partial<R1Options["ports"]>;
  configured?: boolean;
  bound?: boolean;
}
/** In-memory HTTP boundary: no listen, sockets, real keys, or provider IO. */
function fixture(t: TestContext, config: Setup = {}) {
  const context = config.context ?? { account, beneficiaryId };
  const keys = new KeyStore([{ id: keyId, prefix: "synthetic", hash: hashKey(credential),
    scopes: config.scopes ?? ["read"], label: "synthetic R1 fixture", createdAt: now, expiresAt: null }]);
  const identity = new KeyIdentityProvider(keys, new Map(config.bound === false ? [] :
    [[keyId, { ...context, scopes: config.grants ?? ["launchpad:read"] }]]));
  const calls = { draft: 0, lifecycle: 0, discovery: 0, status: 0, receipts: 0 };
  const ports: R1Options["ports"] = {
    readDraft(ctx, id) { calls.draft++; return ctx.account.id === context.account.id && id === projectId ? scoped(ctx, observed(draft)) : null; },
    readLifecycle(ctx, id) { calls.lifecycle++; return id === projectId ? scoped(ctx, observed(lifecycle)) : null; },
    listDiscovery(ctx) { calls.discovery++; return scoped(ctx, observed({ synthetic: true as const, items: [] })); },
    readClaimStatus(ctx, id) {
      calls.status++;
      return id === projectId ? scoped(ctx, observed({ status: "observed" as const, facts: [receipt(1, "synthetic-other"), receipt(2, ctx.beneficiaryId)] })) : null;
    },
    listReceipts(ctx, id) {
      calls.receipts++;
      return id === projectId ? scoped(ctx, observed([receipt(1, "synthetic-other"), receipt(3, ctx.beneficiaryId), receipt(2, ctx.beneficiaryId)])) : null;
    },
    ...config.ports,
  };
  const dir = mkdtempSync(join(tmpdir(), "bark-r1-views-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")), now: () => now, keys,
    ...(config.configured === false ? {} : { r1: { synthetic: true as const, identity, ports } }),
  });
  return { calls, get<T = { error?: { code: string; message: string }; mode?: string }>(path: string, options: {
    method?: string; token?: string | null; body?: string;
  } = {}) {
    return new Promise<{ status: number; headers: Record<string, string>; body: T }>((resolve, reject) => {
      const req = Object.assign(Readable.from(options.body === undefined ? [] : [Buffer.from(options.body)]), {
        method: options.method ?? "GET", url: path,
        headers: options.token === null ? {} : { authorization: "Bearer " + (options.token ?? credential) },
      });
      let status = 0;
      let headers: Record<string, string> = {};
      const res = Object.assign(new EventEmitter(), {
        headersSent: false,
        writeHead(code: number, values: Record<string, string>) {
          status = code; headers = values; res.headersSent = true; return res;
        },
        end(payload: string) {
          try { resolve({ status, headers, body: JSON.parse(payload) as T }); }
          catch (cause) { reject(cause); }
          res.emit("finish"); res.emit("close");
        },
        destroy() { reject(new Error("unexpected response abort")); res.emit("close"); },
      });
      server.emit("request", req, res);
    });
  } };
}

const params = "?mode=paper";
const route = (name: string) => prefix + name + "/" + projectId + params;

test("R1 routes are exactly ten new private GETs, with explicit read scope", () => {
  assert.equal(R1_ROUTES.length, 10);
  for (const r of R1_ROUTES) {
    assert.equal(r.method, "GET");
    assert.equal(r.auth, "key");
    assert.equal(r.r1Scope, "read");
    assert.equal(r.idempotencyRequired, undefined);
  }
});

test("all ten R1 handlers return scoped synthetic and effect-blocked DTOs", async t => {
  const h = fixture(t);
  const paths = [prefix + "discovery" + params + "&commitment=finalized", route("studio"), route("project"),
    route("quote-review"), route("activity"), route("lifecycle"), route("claims"), prefix + "account" + params,
    route("community"), prefix + "support" + params];
  for (const [index, path] of paths.entries()) {
    const result = await h.get<{ screen: string; mode: string; action: string; synthetic: boolean; freshness: string }>(path);
    assert.equal(result.status, 200, path + ": " + JSON.stringify(result.body));
    assert.equal(result.body.screen, "R1-" + String(index + 1).padStart(2, "0"));
    assert.equal(result.body.mode, "paper");
    assert.equal(result.body.action, "blocked");
    assert.equal(result.body.freshness, "not-established");
    assert.equal(result.body.synthetic, true);
    assert.equal(result.headers["cache-control"], "no-store");
    assert.ok(result.headers["RateLimit-Reset"]);
    assert.ok(!JSON.stringify(result.body).includes("synthetic-hidden-"));
    assert.ok(!JSON.stringify(result.body).includes(beneficiaryId));
    assert.ok(!JSON.stringify(result.body).includes(account.id));
  }
  assert.deepEqual(h.calls, { draft: 2, lifecycle: 3, discovery: 1, status: 1, receipts: 2 });
});

test("R1 auth denies missing bearer, trade/admin-only keys, absent binding and absent launchpad grant before reads", async t => {
  const noKey = fixture(t);
  const missing = await noKey.get(route("studio"), { token: null });
  assert.equal(missing.status, 401);
  assert.equal(missing.headers["WWW-Authenticate"], "Bearer");
  for (const [config, status] of [
    [{ scopes: ["trade", "admin"] as Scope[] }, 403],
    [{ bound: false }, 401],
    [{ grants: ["launchpad:draft"] as LaunchpadScope[] }, 403],
  ] as const) {
    const h = fixture(t, config);
    const result = await h.get(route("studio"));
    assert.equal(result.status, status);
    assert.equal(result.headers["cache-control"], "no-store");
    assert.equal(h.calls.draft, 0);
  }
});

test("unconfigured R1 service is a typed 501, without implicit legacy fallback", async t => {
  const h = fixture(t, { configured: false });
  const result = await h.get(route("studio"));
  assert.equal(result.status, 501);
  assert.equal(result.body.error?.code, "not_implemented");
  assert.equal(result.headers["cache-control"], "no-store");
  assert.equal(h.calls.draft, 0);
});

test("mode, extra or repeated params, missing commitment and GET bodies fail before any port", async t => {
  const h = fixture(t);
  for (const path of [
    prefix + "studio/" + projectId,
    route("studio") + "&mode=paper",
    prefix + "studio/" + projectId + "?mode=live",
    route("studio") + "&beneficiaryId=synthetic-other",
    route("activity") + "&limit=1&limit=2",
    prefix + "discovery" + params,
    prefix + "discovery" + params + "&commitment=finalized&commitment=confirmed",
    prefix + "discovery" + params + "&commitment=finalized&cursor=%25",
  ]) {
    const result = await h.get(path);
    assert.equal(result.status, 400, path);
    assert.equal(result.body.mode, "paper");
  }
  assert.equal((await h.get(route("studio"), { body: "{}" })).status, 400);
  const wrongMethod = await h.get(route("quote-review"), { method: "POST" });
  assert.equal(wrongMethod.status, 405);
  assert.equal(new Headers(wrongMethod.headers).get("allow"), "GET");
  assert.deepEqual(h.calls, { draft: 0, lifecycle: 0, discovery: 0, status: 0, receipts: 0 });
});

test("R1 rejects cross-account, wrong-event or unmarked records without disclosing their data", async t => {
  const eventContext = { account: { mode: "event" as const, id: "synthetic-event-account", eventId: "synthetic-event-one" }, beneficiaryId };
  for (const [context, received, synthetic] of [
    [{ account, beneficiaryId }, { ...account, id: "synthetic-other-account" }, true],
    [eventContext, { ...eventContext.account, eventId: "synthetic-event-two" }, true],
    [{ account, beneficiaryId }, account, undefined],
  ] as const) {
    const h = fixture(t, { context, ports: { readDraft: () => ({
      account: received, value: observed(draft), ...(synthetic === true ? { synthetic } : {}),
    }) } });
    const result = await h.get(prefix + "studio/" + projectId + "?mode=" + context.account.mode);
    assert.equal(result.status, 404);
    assert.equal(result.body.error?.code, "not_found");
    assert.ok(!JSON.stringify(result.body).includes(draft.identity.name));
  }
});

test("discovery requires commitment and preserves observed empty vs unavailable", async t => {
  const path = prefix + "discovery" + params + "&commitment=finalized";
  const h = fixture(t);
  const empty = await h.get<R1Discovery>(path);
  assert.equal(empty.status, 200);
  assert.equal(empty.body.data?.commitment, "finalized");
  assert.equal(empty.body.data?.projects.evidence.state, "observed");
  const observedPage = empty.body.data?.projects.evidence;
  assert.equal(observedPage?.value?.synthetic, true);
  const missing = fixture(t, { ports: { listDiscovery: () => null } });
  const partial = await missing.get<R1Discovery>(path);
  assert.equal(partial.body.state, "partial");
  assert.equal(partial.body.data?.projects.evidence.state, "unknown");

  // The shared cursor domain includes this longer HTTP scope. Keep both page
  // and detached row labels when serializing the boundary ID through R1.
  const boundary = "a".repeat(MAX_CURSOR_LENGTH * 3 / 4 -
    Buffer.byteLength(JSON.stringify([1, R1_DISCOVERY_CURSOR_SCOPE, ""])));
  const rows = [boundary, "z"].map(id => discoveryRow(id, "finalized"));
  const paged = fixture(t, { ports: { listDiscovery: (ctx, query) => scoped(ctx,
    observed({ synthetic: true as const, ...paginate(rows, query.limit ?? 50, query.cursor) })) } });
  const first = await paged.get<R1Discovery>(path + "&limit=1");
  assert.equal(first.status, 200);
  const firstEvidence = first.body.data?.projects.evidence;
  assert.ok(firstEvidence?.state === "observed");
  assert.equal(firstEvidence.value.synthetic, true);
  assert.equal(firstEvidence.value.items[0]?.synthetic, true);
  assert.equal(firstEvidence.value.items[0]?.id, boundary);
  const cursor = firstEvidence.value.nextCursor;
  assert.equal(cursor?.length, MAX_CURSOR_LENGTH);
  assert.equal(cursor, encodeCursor(boundary, R1_DISCOVERY_CURSOR_SCOPE));
  const next = await paged.get<R1Discovery>(path + "&limit=1&cursor=" + encodeURIComponent(cursor!));
  assert.equal(next.status, 200);
  assert.equal(next.body.data?.projects.evidence.value?.items[0]?.id, "z");
  assert.equal(next.body.data?.projects.evidence.value?.items[0]?.synthetic, true);

  // Do not replace independent R1 host attestation with the page flag.
  const noHost = fixture(t, { ports: { listDiscovery: ctx => ({
    account: ctx.account, value: observed({ synthetic: true as const, items: [] }),
  }) } });
  assert.equal((await noHost.get(path)).status, 404);
});

test("R1 quote and claims have no economic numbers or ready actions; receipt rows are beneficiary filtered", async t => {
  const h = fixture(t);
  const quote = await h.get<{ state: string }>(route("quote-review"));
  assert.equal(quote.body.state, "frontier-pending");
  assert.deepEqual(h.calls, { draft: 0, lifecycle: 0, discovery: 0, status: 0, receipts: 0 });
  const claim = await h.get<R1Claims>(route("claims"));
  assert.equal(claim.body.state, "frontier-pending");
  for (const result of [claim, await h.get<R1Activity>(route("activity"))]) {
    assert.equal(result.status, 200);
    const body = JSON.stringify(result.body);
    assert.ok(body.includes("synthetic-receipt-2"));
    assert.ok(!body.includes("synthetic-receipt-1"));
    assert.ok(body.includes('"status":"frontier-pending"'));
    assert.ok(!body.includes('"units":'));
  }
});

test("R1 cursors remain isolated from legacy receipt scope and sibling screen", async t => {
  const h = fixture(t);
  const first = await h.get<R1Activity>(route("activity") + "&limit=1");
  assert.equal(first.status, 200);
  const cursor = encodeCursor("synthetic-receipt-3", prefix + "activity/:projectId");
  const next = await h.get<R1Activity>(route("activity") + "&limit=1&cursor=" + cursor);
  assert.equal(next.status, 200);
  assert.ok(JSON.stringify(next.body).includes("synthetic-receipt-2"));
  assert.ok(!JSON.stringify(next.body).includes("synthetic-receipt-3"));
  for (const cross of [
    route("claims") + "&cursor=" + cursor,
    route("activity") + "&cursor=" + encodeCursor("synthetic-receipt-3", "/launchpad/projects/:projectId/receipts"),
  ]) {
    const invalid = await h.get(cross);
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error?.code, "invalid_cursor");
  }
});

test("R1 service failures return sanitized typed errors, never provider or account details", async t => {
  const h = fixture(t, { ports: { readDraft: () => { throw new Error("synthetic-hidden-service-detail"); } } });
  const result = await h.get(route("studio"));
  assert.equal(result.status, 500);
  assert.equal(result.body.error?.code, "internal");
  assert.equal(result.body.error?.message, "request failed");
  assert.equal(result.body.mode, "paper");
  assert.equal(result.headers["cache-control"], "no-store");
  assert.ok(!JSON.stringify(result.body).includes("synthetic-hidden"));
});

test("a failed optional lifecycle panel preserves the draft and disclosure regions", async t => {
  const h = fixture(t, { ports: { readLifecycle: () => { throw new Error("synthetic-hidden-service-detail"); } } });
  const result = await h.get<{ data: { draft: { evidence: { state: string } }; lifecycle: { evidence: { state: string } }; disclosures: { regions: string[] } } }>(route("project"));
  assert.equal(result.status, 200);
  assert.equal(result.body.data.draft.evidence.state, "observed");
  assert.equal(result.body.data.lifecycle.evidence.state, "unavailable");
  assert.deepEqual(result.body.data.disclosures.regions, ["identity", "warnings", "authority", "fees"]);
  assert.ok(!JSON.stringify(result.body).includes("synthetic-hidden-"));
});

test("the R1 receipt and claim presence panels cannot imply an observed empty from unauthorized facts", async t => {
  const h = fixture(t, { ports: {
    listReceipts: ctx => scoped(ctx, observed([receipt(1, "synthetic-other-beneficiary")])),
    readClaimStatus: ctx => scoped(ctx, observed({ status: "observed", facts: [receipt(1, "synthetic-other-beneficiary")] })),
  } });
  const result = await h.get<R1Claims>(route("claims"));
  assert.equal(result.status, 200);
  assert.equal(result.body.state, "frontier-pending");
  assert.equal(result.body.data?.claimStatus.evidence.state, "unknown");
  assert.equal(result.body.data?.receipts.evidence.state, "unknown");
  assert.ok(!JSON.stringify(result.body).includes("synthetic-other-beneficiary"));
});

test.todo("TODO(frontier: F14): authorize actual R1 read purposes only with reviewed counsel and owner scope and transport");
