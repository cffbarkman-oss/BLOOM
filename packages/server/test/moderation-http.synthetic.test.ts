import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import type { ApiError, ModerationCaseDto, ModerationCasePage, ModerationReceiptDto } from "@bark/api";
import { hashKey, KeyStore, type Scope } from "@bark/auth";
import { SocialBackend, type CommunityIdentity, type RoleGrant } from "@bark/community";
import { FileEventStore } from "@bark/runner";
import { createServer, InMemoryIdempotencyStore, type ModerationOptions, type ModerationPrincipalBinding } from "../src/index.js";

const base = "/v1/moderation";
const actorNames = ["reporter", "rotated", "affected", "moderator", "reviewer", "unassigned", "admin", "trade", "read-only", "unbound", "other"] as const;
type Actor = typeof actorNames[number];
function credential(actor: Actor) { return "bk_synthetic-moderation-fixture-" + actor; }
function credentialId(actor: Actor) { return "synthetic-moderation-key-" + actor; }
function principal(actor: Actor) { return "synthetic-moderation-user-" + (actor === "rotated" ? "reporter" : actor); }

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

function setup(t: TestContext) {
  let now = 1_700_000_000;
  const clock = () => now;
  const roles = (actor: Actor): readonly RoleGrant[] => actor === "moderator" || actor === "reporter" || actor === "rotated" || actor === "affected"
    ? [{ role: "bark-moderator" }] : actor === "reviewer" || actor === "unassigned" ? [{ role: "independent-reviewer" }] : [];
  const scopes = (actor: Actor): Scope[] => actor === "trade" ? ["trade"] : actor === "admin" ? ["read", "admin"] : ["read"];
  const identity = (actor: Actor): CommunityIdentity => ({
    principalId: principal(actor), credential: { id: credentialId(actor), scopes: scopes(actor) }, roles: roles(actor), chatProjects: [],
  });
  const backend = SocialBackend.memory(clock, { workspace: {
    synthetic: true, slaSeconds: { low: 120, medium: 60, high: 10 },
    // Deliberately assign the original moderator, reporter and affected too:
    // assignment never substitutes for independence.
    reviewers: { isAssigned: (id, scope) => scope === "moderation-workspace" &&
      [principal("reviewer"), principal("moderator"), principal("reporter"), principal("affected")].includes(id) },
    externalTargets: { ownerOf: target => target.id === "synthetic-token" ? principal("affected") : null,
      canReport: (_actor, target) => target.id === "synthetic-token" },
  } });
  backend.service.upsertProfile(identity("affected"), {
    handle: "synthetic_subject", displayName: "Synthetic subject", bio: "Fixture profile",
    privacy: { visibility: "public" },
  });
  const post = backend.service.publish(identity("affected"), {
    kind: "ruff", text: "Synthetic content", link: { kind: "asset", id: "synthetic-asset" }, visibility: "public",
  });
  const keys = new KeyStore(actorNames.map(actor => ({
    id: credentialId(actor), hash: hashKey(credential(actor)), prefix: "synthetic",
    scopes: scopes(actor), label: "synthetic local fixture", createdAt: now, expiresAt: null,
  })));
  const bindings = new Map<string, ModerationPrincipalBinding>(actorNames.filter(actor => actor !== "unbound").map(actor => [
    credentialId(actor), { principalId: principal(actor), canWrite: actor !== "read-only", roles: roles(actor) },
  ]));
  const options: ModerationOptions = { synthetic: true, backend, bind: id => bindings.get(id) ?? null };
  const dir = mkdtempSync(join(tmpdir(), "bark-moderation-http-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const logs: string[] = [];
  const create = (moderation: ModerationOptions | undefined, socialBackend = backend) => createServer({
    store, keys, now: clock, logger: { log(...args) { logs.push(JSON.stringify(args)); } },
    ...(moderation === undefined ? {} : { moderation }),
    social: { backend: socialBackend, bind: id => bindings.has(id) ? bindings.get(id)! : null,
      idempotency: new InMemoryIdempotencyStore() },
  });
  return { backend, bindings, create, options, identity, post, logs, advance: (seconds: number) => { now += seconds; } };
}
function submit(server: Server, target: { kind: "post" | "token"; id: string }, retry = "report-1", actor: Actor = "reporter",
  severity = "high") {
  return call<ModerationReceiptDto>(server, "POST", "/reports", actor, {
    target, reasonCode: "spam", policyArea: "community", severity,
    evidenceRefs: ["synthetic-private-evidence-reference"],
  }, { "idempotency-key": [retry] });
}
function decide(server: Server, id: string, actor: Actor = "moderator", action = "hide", key = "decision-1") {
  return call<ModerationCaseDto>(server, "POST", "/reports/" + id + "/decision", actor,
    { action, reason: "Synthetic review" }, { "idempotency-key": [key] });
}
function appeal(server: Server, id: string, actor: Actor = "affected") {
  return call<ModerationReceiptDto>(server, "POST", "/reports/" + id + "/appeal", actor,
    { reason: "Synthetic appeal" }, { "idempotency-key": ["appeal-1"] });
}
function review(server: Server, id: string, actor: Actor = "reviewer") {
  return call<ModerationCaseDto>(server, "POST", "/reports/" + id + "/appeal-decision", actor,
    { reason: "Synthetic independent review", outcome: "overturned" }, { "idempotency-key": ["review-1"] });
}
function queue(server: Server, actor: Actor = "moderator", query = "") {
  return call<ModerationCasePage>(server, "GET", "/queue" + query, actor);
}
function cases(server: Server, actor: Actor) {
  return call<ModerationCasePage>(server, "GET", "/cases", actor);
}

test("moderation transport requires explicit configuration and separate staff grants", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  assertError(await call(server, "GET", "/queue"), 401, "unauthorized");
  assertError(await queue(h.create(undefined)), 501, "not_implemented");
  assertError(await queue(h.create({ ...h.options, synthetic: false as true })), 501, "not_implemented");
  for (const actor of ["trade", "other", "unbound"] as const) assertError(await queue(server, actor), 403, "unauthorized");
  assertError(await call(server, "GET", "/queue", "moderator", undefined,
    { authorization: ["Bearer " + credential("moderator"), "Bearer " + credential("other")] }), 401, "unauthorized");
  assertError(await submit(server, { kind: "post", id: h.post.id }, "readonly", "read-only"), 403, "unauthorized");
  assert.deepEqual((await queue(server, "admin")).body, { synthetic: true, items: [] });
  assert.deepEqual((await cases(server, "other")).body, { synthetic: true, items: [] });
  assert.deepEqual((await queue(server, "reviewer")).body, { synthetic: true, items: [] });
  assertError(await decide(server, "missing", "admin"), 403, "unauthorized");
  assert.throws(() => h.create(h.options, SocialBackend.memory(() => 1_700_000_000)), /share a backend/);
});

test("reports stay private and replay binds the stable principal", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const target = { kind: "post", id: h.post.id } as const;
  const submitted = await submit(server, target);
  assert.equal(submitted.status, 200);
  assert.match(submitted.body.id, /^[0-9a-f]{64}$/);
  assert.deepEqual((await submit(server, target, "report-1", "rotated")).body, submitted.body);
  assertError(await submit(server, target, "report-1", "rotated", "low"), 409, "idempotency-conflict");
  assert.equal(h.backend.workspace!.auditCheckpoint().count, 1);
  const id = submitted.body.id;
  assert.deepEqual((await queue(server, "reporter")).body.items, []);
  assert.deepEqual((await queue(server, "affected")).body.items, []);
  assert.deepEqual((await cases(server, "affected")).body.items, []); // no intake disclosure
  const list = await queue(server, "admin", "?policyArea=community&severity=high");
  assert.equal(list.status, 200);
  assert.equal(list.body.items.length, 1);
  assert.equal(list.body.items[0]!.report.evidenceCount, 1);
  assert.equal(list.body.items[0]!.report.id, id);
  for (const text of [JSON.stringify(list.body), h.logs.join("\n")]) {
    assert.ok(!text.includes("synthetic-private-evidence-reference"));
    assert.ok(!text.includes(principal("reporter")));
    assert.ok(!text.includes("reporterId"));
    assert.ok(!text.includes("evidenceRefs"));
  }
  assertError(await decide(server, id, "rotated"), 403, "unauthorized");
  assertError(await decide(server, id, "affected"), 403, "unauthorized");
  assertError(await decide(server, id, "admin"), 403, "unauthorized");
  assert.equal(h.backend.workspace!.auditCheckpoint().count, 1);
});

test("independent appeal cannot self-review after a grant change", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const id = (await submit(server, { kind: "post", id: h.post.id })).body.id;
  const decision = await decide(server, id);
  assert.equal(decision.status, 200);
  assert.equal(decision.body.decision!.action, "hide");
  assert.equal(decision.body.decision!.policyVersion, "conservative-Q04-local-v1");
  assert.equal(h.backend.service.post(h.identity("other"), h.post.id), null);
  assert.deepEqual((await decide(server, id)).body, decision.body);
  assertError(await decide(server, id, "moderator", "label"), 409, "idempotency-conflict");
  assert.equal((await cases(server, "affected")).body.items[0]!.report.id, id);
  assert.deepEqual((await cases(server, "reporter")).body.items, []);
  assertError(await appeal(server, id, "reporter"), 403, "unauthorized");
  const filed = await appeal(server, id);
  assert.equal(filed.status, 200);
  assert.deepEqual((await appeal(server, id)).body, filed.body);
  assert.deepEqual((await queue(server, "unassigned")).body.items, []);
  assert.equal((await queue(server, "reviewer")).body.items[0]!.status, "appeal-pending");
  for (const actor of ["affected", "moderator", "rotated"] as const) {
    // Stable identity persists when its effective grants change.
    h.bindings.set(credentialId(actor), { principalId: principal(actor), canWrite: true, roles: [{ role: "independent-reviewer" }] });
    assertError(await review(server, id, actor), 403, "unauthorized");
  }
  assertError(await review(server, id, "unassigned"), 403, "unauthorized");
  const reviewed = await review(server, id);
  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.body.status, "appeal-overturned");
  assert.equal(reviewed.body.appeal!.review!.reviewerId, principal("reviewer"));
  assert.ok(h.backend.service.post(h.identity("other"), h.post.id));
  assert.deepEqual((await review(server, id)).body, reviewed.body);
  assert.equal(h.backend.workspace!.auditCheckpoint().count, 4);
});

test("SLA status and financial escalation remain records only", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const target = { kind: "token", id: "synthetic-token" } as const;
  const id = (await submit(server, target)).body.id;
  assert.equal((await queue(server)).body.items[0]!.overdue, false);
  h.advance(10);
  const overdue = await queue(server);
  assert.equal(overdue.body.items[0]!.overdue, true);
  assert.equal(overdue.body.items[0]!.status, "queued");
  const sweep = await call(server, "POST", "/escalate-overdue", "admin");
  assert.deepEqual(sweep.body, { synthetic: true, recorded: true });
  assert.deepEqual((await call(server, "POST", "/escalate-overdue", "admin")).body, sweep.body);
  assert.equal((await queue(server)).body.items[0]!.status, "escalated");
  const result = await decide(server, id);
  assert.equal(result.body.status, "escalated");
  assert.equal(result.body.decision!.action, "escalated: policy-pending (Q04)");
  assert.equal(h.backend.workspace!.isHidden(target), false);
  assert.equal(h.backend.workspace!.auditCheckpoint().count, 3);
});

test("moderation input and pagination are bound and checked", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const target = { kind: "post", id: h.post.id } as const;
  const input = { target, reasonCode: "spam", policyArea: "community", severity: "medium", evidenceRefs: [] };
  for (const body of [{ ...input, reporterId: "forged" }, { ...input, target: { ...target, kind: "dm" } },
    { ...input, policyArea: "invented" }, { ...input, severity: "critical" }, { ...input, evidenceRefs: ["not an identifier"] }])
    assertError(await call(server, "POST", "/reports", "reporter", body, { "idempotency-key": ["invalid"] }), 400, "bad_request");
  for (const key of [undefined, ["a", "b"], [""], ["x,y"]])
    assertError(await call(server, "POST", "/reports", "reporter", input, key ? { "idempotency-key": key } : {}), 400, "bad_request");
  assertError(await decide(server, "%FF"), 400, "bad_request");
  assertError(await queue(server, "moderator", "?severity=high&severity=low"), 400, "bad_request");
  assertError(await queue(server, "moderator", "?reporterId=synthetic"), 400, "bad_request");
  assertError(await queue(server, "moderator", "?limit=201"), 400, "bad_request");
  assert.equal(h.backend.workspace!.auditCheckpoint().count, 0);
  await submit(server, target, "report-1"); await submit(server, target, "report-2");
  const page = await queue(server, "moderator", "?severity=high&limit=1");
  assert.equal(page.body.items.length, 1);
  assert.ok(page.body.nextCursor);
  const next = "&cursor=" + page.body.nextCursor;
  const second = await queue(server, "moderator", "?severity=high&limit=1" + next);
  assert.equal(second.status, 200);
  assert.notEqual(second.body.items[0]!.report.id, page.body.items[0]!.report.id);
  assert.equal(second.body.nextCursor, undefined);
  assertError(await queue(server, "moderator", "?severity=low" + next), 400, "invalid_cursor");
  assertError(await queue(server, "admin", "?severity=high" + next), 400, "invalid_cursor");
  assertError(await call(server, "POST", "/escalate-overdue", "moderator", {}), 400, "bad_request");
});

test("moderation grants are rechecked after input arrives", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const body = { target: { kind: "post", id: h.post.id }, reasonCode: "spam", policyArea: "community", severity: "high", evidenceRefs: [] };
  const response = await call(server, "POST", "/reports", "reporter", body, { "idempotency-key": ["current-grant"] },
    () => h.bindings.delete(credentialId("reporter")));
  assertError(response, 403, "unauthorized");
  assert.equal(h.backend.workspace!.auditCheckpoint().count, 0);
});
