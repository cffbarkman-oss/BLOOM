import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import type { ApiError, ListingMutationReceipt, ListingRemovalNoticeDto, ListingRequestDto, ListingRequestPage } from "@bark/api";
import { hashKey, KeyStore, type Scope } from "@bark/auth";
import { ListingWorkflow, type ListingRequest } from "@bark/market";
import { InMemoryRepository } from "@bark/project";
import { FileEventStore } from "@bark/runner";
import { SearchIndex } from "@bark/search";
import { createServer, InMemoryIdempotencyStore, type ListingWorkflowOptions, type ListingPrincipalBinding, type MarketOptions } from "../src/index.js";

const base = "/v1/listing";
const actorNames = ["requester", "rotated", "reviewer", "independent", "unassigned", "other", "read", "trade", "unbound", "read-only"] as const;
type Actor = typeof actorNames[number];
const credential = (actor: Actor) => "bk_synthetic-listing-fixture-" + actor;
const credentialId = (actor: Actor) => "synthetic-listing-key-" + actor;
const principal = (actor: Actor) => "synthetic-listing-user-" + (actor === "rotated" ? "requester" : actor);

interface Reply<T> { status: number; headers: Record<string, string>; body: T }
function call<T = unknown>(server: Server, method: "GET" | "POST", path: string, actor?: Actor,
  body?: unknown, extra?: Record<string, string[]>, beforeBody?: () => void): Promise<Reply<T>> {
  const headersDistinct: Record<string, string[]> = {
    ...(actor === undefined ? {} : { authorization: ["Bearer " + credential(actor)] }), ...extra,
  };
  const headers = Object.fromEntries(Object.entries(headersDistinct).map(([name, values]) => [name, values.join(", ")]));
  const data = async function* () {
    if (beforeBody) beforeBody();
    if (body !== undefined) yield Buffer.from(JSON.stringify(body));
  };
  const req = Object.assign(Readable.from(data()), { method, url: base + path, headers, headersDistinct, synthetic: true });
  return new Promise((resolve, reject) => {
    let status = 0; let responseHeaders: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number, values: Record<string, string>) {
        status = code; responseHeaders = values; res.headersSent = true;
      },
      end(payload: string) {
        res.emit("finish"); res.emit("close");
        resolve({ status, headers: responseHeaders, body: JSON.parse(payload) as T });
      },
      destroy() { reject(new Error("synthetic response closed")); },
    });
    server.emit("request", req, res);
  });
}
function assertError(reply: Reply<unknown>, status: number, code: ApiError["error"]["code"]) {
  assert.equal(reply.status, status);
  assert.equal(reply.headers["cache-control"], "no-store");
  assert.equal(reply.headers["referrer-policy"], "no-referrer");
  assert.equal(reply.headers["WWW-Authenticate"], status === 401 ? "Bearer" : undefined);
  const error = (reply.body as ApiError).error;
  assert.equal(error.code, code);
  assert.equal(error.requestId, reply.headers["x-request-id"]);
  assert.deepEqual(Object.keys(error).sort(), ["code", "message", "requestId"]);
}

const fixture = {
  synthetic: true,
  projectId: "synthetic-listing-project",
  asset: { chain: "solana-localnet", address: "synthetic-listing-asset" },
  refs: ["synthetic-request-private-reference"],
} as const;
const otherProject = "synthetic-external-project";
const otherAsset = { chain: "solana-localnet", address: "synthetic-external-asset" };
function setup(t: TestContext) {
  let now = 1_700_000_000;
  const clock = () => now;
  const at = () => new Date(clock() * 1000).toISOString();
  let publish = true, assigned = true;
  const repository = new InMemoryRepository<ListingRequest>(at);
  const workflow = new ListingWorkflow(repository, {
    synthetic: true,
    assetOf: id => id === fixture.projectId || id === otherProject ? {
      asset: id === fixture.projectId ? fixture.asset : otherAsset,
      origin: { status: "observed", value: id === fixture.projectId ? "bark-launched" : "external",
        evidence: { id: "synthetic-private-origin-reference", source: "synthetic-private-source", observedAt: at() } },
    } : null,
    legacyListing: () => null,
    independentReviewer: (_requestId, actor) => assigned &&
      (actor === principal("independent") || actor === principal("reviewer") || actor === principal("requester")),
  });
  const keys = new KeyStore(actorNames.map(actor => {
    const scopes: Scope[] = actor === "read" ? ["read"] : actor === "trade" ? ["trade"] : ["admin"];
    return { id: credentialId(actor), prefix: "synthetic", hash: hashKey(credential(actor)), scopes,
      label: "synthetic local fixture", createdAt: now, expiresAt: null };
  }));
  const bindings = new Map<string, ListingPrincipalBinding>(actorNames.filter(actor => actor !== "unbound").map(actor => [
    credentialId(actor), { principalId: principal(actor), canWrite: actor !== "read-only",
      role: actor === "reviewer" ? "listing-reviewer" : actor === "independent" || actor === "unassigned" ? "independent-reviewer" : "requester" },
  ]));
  const options: ListingWorkflowOptions = { synthetic: true, workflow, bind: id => bindings.get(id) ?? null,
    idempotency: new InMemoryIdempotencyStore(), canPublishNotice: id => publish && id === fixture.projectId };
  const dir = mkdtempSync(join(tmpdir(), "bark-listing-http-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const logs: string[] = [];
  const create = (listing?: ListingWorkflowOptions, extra = {}) => createServer({
    store, keys, now: clock, logger: { log(...args) { logs.push(JSON.stringify(args)); } },
    ...(listing === undefined ? {} : { listing }), ...extra,
  });
  return { create, options, workflow, bindings, repository, logs,
    advance: (seconds: number) => { now += seconds; }, revokePublication: () => { publish = false; },
    revokeAssignment: () => { assigned = false; } };
}
function submit(server: Server, actor: Actor = "requester", retry = "submit-1", projectId: string = fixture.projectId, asset: {chain:string;address:string} = fixture.asset) {
  return call<ListingMutationReceipt>(server, "POST", "/requests", actor,
    { projectId, asset, evidenceRefs: fixture.refs }, { "idempotency-key": [retry] });
}
function mutate(server: Server, actor: Actor, id: string, step: string, body: unknown, retry = step) {
  return call<ListingMutationReceipt>(server, "POST", "/requests/" + id + "/" + step, actor, body,
    { "idempotency-key": [retry] });
}
function detail(server: Server, actor: Actor, id: string) {
  return call<ListingRequestDto>(server, "GET", "/requests/" + id, actor);
}

test("listing routes require admin and explicit principal roles", async t => {
  const h = setup(t);
  assertError(await call(h.create(), "GET", "/queue", "reviewer"), 501, "not_implemented");
  assertError(await call(h.create(), "GET", "/projects/" + fixture.projectId + "/removal-notice"), 501, "not_implemented");
  const server = h.create(h.options);
  assertError(await call(server, "GET", "/queue"), 401, "unauthorized");
  for (const actor of ["read", "trade", "requester", "unbound", "independent"] as const)
    assertError(await call(server, "GET", "/queue", actor), 403, "unauthorized");
  assertError(await submit(server, "read-only"), 403, "unauthorized");
  assertError(await submit(server, "reviewer"), 403, "unauthorized");
  assertError(await call(server, "GET", "/queue", "reviewer", undefined,
    { authorization: ["Bearer " + credential("reviewer"), "Bearer " + credential("other")] }), 401, "unauthorized");
  assert.deepEqual((await call(server, "GET", "/queue", "reviewer")).body, { synthetic: true, items: [] });
});

test("listing records transition with scoped receipt replays and public removal", async t => {
  const h = setup(t), server = h.create(h.options);
  const submitted = await submit(server);
  assert.equal(submitted.status, 200);
  const { id } = submitted.body;
  assert.deepEqual((await submit(server, "rotated")).body, { synthetic: true, id });
  assertError(await submit(server, "requester", "submit-1", otherProject, otherAsset), 409, "idempotency-conflict");
  assertError(await detail(server, "other", id), 404, "not_found");
  assertError(await detail(server, "unassigned", id), 404, "not_found");
  let record = (await detail(server, "requester", id)).body;
  assert.equal(record.requesterId, principal("requester"));
  assert.deepEqual(record.evidenceRefs, fixture.refs);
  assert.equal(record.state, "submitted");
  assertError(await mutate(server, "reviewer", id, "decide", {}, "early"), 409, "bad_request");
  assertError(await mutate(server, "reviewer", id, "decide", {}, "early"), 409, "bad_request");
  assert.equal((await mutate(server, "reviewer", id, "review", {})).status, 200);
  assert.equal((await detail(server, "reviewer", id)).body.state, "in-review");
  assert.equal((await mutate(server, "reviewer", id, "decide", {})).status, 200);
  record = (await detail(server, "requester", id)).body;
  assert.equal(record.state, "admitted");
  assert.equal(record.decision?.admission.reason, "bark-origin-observed");
  assert.equal(record.decision?.admission.evidenceCount, 1);
  assertError(await call(server, "GET", "/projects/" + fixture.projectId + "/removal-notice"), 404, "not_found");
  assert.equal((await mutate(server, "reviewer", id, "remove", { reason: "listing-policy" })).status, 200);
  const notice = await call<ListingRemovalNoticeDto>(server, "GET", "/projects/" + fixture.projectId + "/removal-notice");
  assert.equal(notice.status, 200);
  assert.deepEqual(notice.body, { synthetic: true, projectId: fixture.projectId, asset: fixture.asset,
    reason: "listing-policy", at: "2023-11-14T22:13:20.000Z" });
  assert.equal(notice.headers["cache-control"], "no-store");
  assert.equal(notice.headers["referrer-policy"], "no-referrer");
  assert.ok(!JSON.stringify(notice.body).includes(principal("requester")));
  assert.ok(!JSON.stringify(notice.body).includes(fixture.refs[0]));
  assertError(await mutate(server, "other", id, "appeal", { evidenceRefs: [] }), 404, "not_found");
  assert.equal((await mutate(server, "requester", id, "appeal", { evidenceRefs: ["synthetic-appeal-ref"] })).status, 200);
  assert.equal((await detail(server, "independent", id)).body.state, "appealed");
  assertError(await mutate(server, "reviewer", id, "appeal-decision", { outcome: "upheld" }), 403, "unauthorized");
  h.bindings.set(credentialId("reviewer"), { principalId: principal("reviewer"), role: "independent-reviewer", canWrite: true });
  assertError(await mutate(server, "reviewer", id, "appeal-decision", { outcome: "upheld" }), 404, "not_found");
  const reviewed = await mutate(server, "independent", id, "appeal-decision", { outcome: "reconsideration-requested" });
  assert.equal(reviewed.status, 200);
  assert.deepEqual((await mutate(server, "independent", id, "appeal-decision", { outcome: "reconsideration-requested" })).body, reviewed.body);
  record = (await detail(server, "requester", id)).body;
  assert.equal(record.state, "removed");
  assert.equal(record.appeal?.review?.outcome, "reconsideration-requested");
  h.revokeAssignment();
  assertError(await mutate(server, "independent", id, "appeal-decision", { outcome: "reconsideration-requested" }), 404, "not_found");
  h.revokePublication();
  assertError(await call(server, "GET", "/projects/" + fixture.projectId + "/removal-notice"), 404, "not_found");
  assert.equal(h.repository.history(id).length, 6);
  for (const value of [fixture.refs[0], "synthetic-appeal-ref", "synthetic-private-origin-reference", "synthetic-private-source", id, credential("requester")])
    assert.ok(!h.logs.join("\n").includes(value), "private listing data must not enter telemetry");
});

test("listing admission cannot admit external origin or accept override fields", async t => {
  const h = setup(t), server = h.create(h.options);
  const opened = await submit(server, "requester", "external-submit", otherProject, otherAsset);
  assert.equal(opened.status, 200);
  const { id } = opened.body;
  assert.equal((await mutate(server, "reviewer", id, "review", {})).status, 200);
  assertError(await mutate(server, "reviewer", id, "decide", { state: "admitted" }), 400, "bad_request");
  assert.equal((await mutate(server, "reviewer", id, "decide", {})).status, 200);
  const record = (await detail(server, "requester", id)).body;
  assert.equal(record.state, "rejected");
  assert.equal(record.decision?.reason, "policy-pending (Q07)");
  assert.equal(record.decision?.admission.state, "refused");
  assertError(await mutate(server, "reviewer", id, "remove", { reason: "administrative" }), 409, "bad_request");
});

test("listing validates strict request bodies, query and current role", async t => {
  const h = setup(t), server = h.create(h.options);
  const valid = { projectId: fixture.projectId, asset: fixture.asset, evidenceRefs: fixture.refs };
  for (const body of [
    { ...valid, requesterId: "synthetic-spoof" }, { ...valid, origin: "bark-launched" },
    { ...valid, fee: 1 }, { ...valid, evidenceRefs: ["ref", "ref"] }, { ...valid, evidenceRefs: Array.from({ length: 33 }, (_, i) => "ref-" + i) },
    { ...valid, asset: { ...fixture.asset, name: "synthetic-ticker" } }, { ...valid, projectId: " " },
  ]) assertError(await call(server, "POST", "/requests", "requester", body, { "idempotency-key": ["bad"] }), 400, "bad_request");
  for (const keys of [undefined, ["one", "two"], ["one,two"], [" bad"]])
    assertError(await call(server, "POST", "/requests", "requester", valid, keys === undefined ? undefined : { "idempotency-key": keys }), 400, "bad_request");
  assertError(await call(server, "GET", "/queue?unknown=1", "reviewer"), 400, "bad_request");
  assertError(await call(server, "GET", "/queue?cursor=wrong", "reviewer"), 400, "invalid_cursor");
  assertError(await call(server, "GET", "/queue", "reviewer", {}), 400, "bad_request");
  assertError(await call(server, "POST", "/requests", "requester", valid, { "idempotency-key": ["race"] }, () => {
    h.bindings.delete(credentialId("requester"));
  }), 403, "unauthorized");
  assert.equal(h.workflow.list().length, 0);
});

test("listing queue cursors are bound to staff principal", async t => {
  const h = setup(t), server = h.create(h.options);
  await submit(server);
  await submit(server, "requester", "external-submit", otherProject, otherAsset);
  const page = await call<ListingRequestPage>(server, "GET", "/queue?limit=1", "reviewer");
  assert.equal(page.status, 200);
  assert.equal(page.body.items.length, 1);
  assert.ok(page.body.nextCursor);
  const next = await call<ListingRequestPage>(server, "GET", "/queue?limit=1&cursor=" + page.body.nextCursor, "reviewer");
  assert.equal(next.status, 200);
  assert.equal(next.body.items.length, 1);
  assert.notEqual(next.body.items[0]?.id, page.body.items[0]?.id);
  h.bindings.set(credentialId("other"), { principalId: principal("other"), role: "listing-reviewer", canWrite: false });
  assertError(await call(server, "GET", "/queue?cursor=" + page.body.nextCursor, "other"), 400, "invalid_cursor");
});

test("listing receipt completion failure denies uncertain retries", async t => {
  const h = setup(t);
  const idempotency = new InMemoryIdempotencyStore();
  const server = h.create({ ...h.options, idempotency: { begin: idempotency.begin.bind(idempotency),
    complete: () => { throw new Error("synthetic append acknowledgement failed"); } } });
  assertError(await submit(server), 409, "reconciliation-required");
  assert.equal(h.workflow.list().length, 1);
  assertError(await submit(server, "rotated"), 409, "reconciliation-required");
  assert.equal(h.workflow.list().length, 1);
});

test("listing HTTP rejects split discovery and search configuration", t => {
  const h = setup(t);
  assert.throws(() => h.create(h.options, {
    market: { service: {} as MarketOptions["service"], idempotency: new InMemoryIdempotencyStore() },
  }), /share a workflow/);
  assert.throws(() => h.create(h.options, {
    search: { synthetic: true, backend: new SearchIndex(), bind: () => null },
  }), /share a workflow/);
  assert.doesNotThrow(() => h.create(h.options, {
    market: { service: { listingWorkflow: h.workflow } as unknown as MarketOptions["service"], idempotency: new InMemoryIdempotencyStore() },
    search: { synthetic: true, backend: new SearchIndex(), bind: () => null, sources: { listingWorkflow: h.workflow, listingAllows: () => false } },
  }));
});

test.todo("TODO(frontier: F14) listing workflow requires approved real-purpose identity and public notice policy");

test("listing HTTP compliance refuses submit, transitions, replay and public notice outside test profiles", async t => {
  const priorProfile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (priorProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = priorProfile; });
  process.env.BARK_FRONTIER_PROFILE = "test";
  const h = setup(t), server = h.create(h.options);
  const { body: { id } } = await submit(server);
  assert.ok(id);
  assert.equal((await mutate(server, "reviewer", id, "review", {})).status, 200);
  assert.equal((await mutate(server, "reviewer", id, "decide", {})).status, 200);
  assert.equal((await mutate(server, "reviewer", id, "remove", { reason: "listing-policy" })).status, 200);
  assert.equal((await mutate(server, "requester", id, "appeal", { evidenceRefs: [] })).status, 200);
  assert.equal((await mutate(server, "independent", id, "appeal-decision", { outcome: "upheld" })).status, 200);
  const retained = h.workflow.get(id);
  for (const profile of ["devnet", "localnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    for (const retry of ["submit-1", "new-request"]) assertError(await submit(server, "requester", retry), 501, "compliance-pending");
    for (const [actor, step, body] of [
      ["reviewer", "review", {}], ["reviewer", "decide", {}], ["reviewer", "remove", { reason: "listing-policy" }],
      ["requester", "appeal", { evidenceRefs: [] }], ["independent", "appeal-decision", { outcome: "upheld" }],
    ] as const) {
      assertError(await mutate(server, actor, id, step, body), 501, "compliance-pending");
    }
    assertError(await call(server, "GET", "/projects/" + fixture.projectId + "/removal-notice"), 501, "compliance-pending");
    assert.equal((await detail(server, "requester", id)).status, 200);
    assert.equal((await call(server, "GET", "/queue", "reviewer")).status, 200);
    assert.deepEqual(h.workflow.get(id), retained);
    h.advance(120); // isolate route budget windows
  }
});
