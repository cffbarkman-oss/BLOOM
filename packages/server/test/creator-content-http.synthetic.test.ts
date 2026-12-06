import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import { matchRoute, type ApiError } from "@bark/api";
import { hashKey, KeyStore, type Scope } from "@bark/auth";
import {
  AnnouncementScheduler, CreatorContent, InMemoryCommunityRepository, ModerationWorkspace, SocialBackend,
  type ModerationAuditEntry, type DraftVersion, type MediaRecord, type LaunchRequest,
} from "@bark/community";
import { FileEventStore } from "@bark/runner";
import { createServer, InMemoryIdempotencyStore, type CreatorOptions, type CreatorPrincipalBinding, type ModerationOptions, type SocialOptions } from "../src/index.js";

const base = "/v1/creator/projects";
const project = "synthetic-fox";
const otherProject = "synthetic-elk";
const actorNames = ["owner", "rotated", "read-only", "other", "unbound", "trade", "admin", "expiring"] as const;
type Actor = typeof actorNames[number];
const credential = (actor: Actor) => "bk_synthetic-creator-fixture-" + actor;
const credentialId = (actor: Actor) => "synthetic-creator-key-" + actor;
const principal = (actor: Actor) => "synthetic-creator-principal-" +
  (["rotated", "read-only", "expiring"].includes(actor) ? "owner" : actor);

interface Reply<T> { status: number; headers: Record<string, string>; body: T }
interface CallOptions {
  actor?: Actor;
  key?: string;
  body?: unknown;
  raw?: Buffer;
  headers?: Record<string, string[]>;
  beforeBody?: () => void;
}
/** In-process synthetic transport, no listener, sockets, DNS or provider. */
function call<T = unknown>(server: Server, method: "GET" | "POST", path: string, options: CallOptions = {}): Promise<Reply<T>> {
  const { actor, body, raw, key, beforeBody } = options;
  const headersDistinct: Record<string, string[]> = {
    ...(actor === undefined ? {} : { authorization: ["Bearer " + credential(actor)] }),
    ...(key === undefined ? {} : { "idempotency-key": [key] }), ...options.headers,
  };
  const headers = Object.fromEntries(Object.entries(headersDistinct).map(([name, values]) => [name, values.join(", ")]));
  const data = async function* () {
    beforeBody?.();
    if (raw !== undefined) yield raw;
    else if (body !== undefined) yield Buffer.from(JSON.stringify(body));
  };
  const req = Object.assign(Readable.from(data()), { method, url: base + path, headers, headersDistinct, synthetic: true });
  return new Promise((resolve, reject) => {
    let status = 0;
    let responseHeaders: Record<string, string> = {};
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
function setup(t: TestContext, withModeration = true) {
  let now = 1_700_000_000;
  const clock = () => now;
  const owners = new Map([[project, principal("owner")], [otherProject, principal("other")]]);
  const content = new CreatorContent({ synthetic: true, clock, ownerOf: id => owners.get(id) ?? null,
    existingTickers: () => [] });
  const workspace = new ModerationWorkspace(new InMemoryCommunityRepository<ModerationAuditEntry>(() => new Date(now * 1000).toISOString()), {
    synthetic: true, clock, ownerOf: () => null, canReport: () => false, slaSeconds: { low: 120, medium: 60, high: 10 },
  });
  const announcements = new AnnouncementScheduler({ synthetic: true, clock, content, ...(withModeration ? { moderation: workspace } : {}) });
  const keys = new KeyStore(actorNames.map(actor => ({
    id: credentialId(actor), hash: hashKey(credential(actor)), prefix: "synthetic",
    scopes: (actor === "trade" ? ["trade"] : actor === "admin" ? ["admin"] : ["read"]) as Scope[],
    label: "synthetic local fixture", createdAt: now, expiresAt: actor === "expiring" ? now + 1 : null,
  })));
  const bindings = new Map<string, CreatorPrincipalBinding>(actorNames.filter(actor => actor !== "unbound").map(actor => [
    credentialId(actor), { principalId: principal(actor), canWrite: actor !== "read-only" },
  ]));
  const options: CreatorOptions = { synthetic: true, content, announcements, bind: id => bindings.get(id) ?? null };
  const dir = mkdtempSync(join(tmpdir(), "bark-creator-content-http-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const logs: string[] = [];
  const create = (creator: CreatorOptions | undefined, moderation?: ModerationOptions, social?: SocialOptions) => createServer({
    store, keys, now: clock, logger: { log(...args) { logs.push(JSON.stringify(args)); } },
    ...(creator === undefined ? {} : { creator }),
    ...(moderation === undefined ? {} : { moderation }),
    ...(social === undefined ? {} : { social }),
  });
  return { content, announcements, owners, bindings, options, create, logs, clock,
    advance: (seconds: number) => { now += seconds; } };
}
const contentPath = "/" + project + "/content";
const draftPath = "/" + project + "/drafts";
const mediaPath = "/" + project + "/media";
const submitPath = "/" + project + "/submit";
const announcementPath = "/" + project + "/announcements/synthetic-news";
const announcementRevisions = announcementPath + "/revisions";
const announcementPublish = announcementPath + "/publish";
function initialDraft() {
  return { expectedVersion: 0, metadata: { name: "Synthetic Fox", ticker: "FOX", description: "Synthetic description",
    links: [], mediaIds: [] as string[] } };
}

test("creator transport is synthetic, default-off, read-scope and host-bound owner only", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  assertError(await call(server, "GET", contentPath), 401, "unauthorized");
  assertError(await call(h.create(undefined), "GET", contentPath, { actor: "owner" }), 501, "not_implemented");
  assertError(await call(h.create({ ...h.options, synthetic: false as true }), "GET", contentPath,
    { actor: "owner" }), 501, "not_implemented");
  for (const actor of ["trade", "admin", "other", "unbound"] as const)
    assertError(await call(server, "GET", contentPath, { actor }), 403, "unauthorized");
  assertError(await call(server, "GET", "/" + otherProject + "/content", { actor: "owner" }), 403, "unauthorized");
  assertError(await call(server, "GET", "/missing/content", { actor: "owner" }), 403, "unauthorized");
  assertError(await call(server, "POST", draftPath, { actor: "read-only", key: "attempt", body: initialDraft() }), 403, "unauthorized");
  assertError(await call(server, "GET", contentPath, { actor: "owner", headers: {
    authorization: ["Bearer " + credential("owner"), "Bearer " + credential("other")],
  } }), 401, "unauthorized");
  const read = await call(server, "GET", contentPath, { actor: "read-only" });
  assert.equal(read.status, 200);
  assert.equal(read.headers["cache-control"], "no-store");
  assert.equal(read.headers["referrer-policy"], "no-referrer");
  assert.deepEqual(read.body, { synthetic: true, projectId: project, drafts: [], media: [], launchRequests: [] });
});

test("creator transport rejects split content ownership and moderation workspaces", async t => {
  const h = setup(t);
  const foreign = new CreatorContent({ synthetic: true, clock: h.clock, ownerOf: () => principal("owner"),
    existingTickers: () => [] });
  assertError(await call(h.create({ ...h.options, content: foreign }), "GET", contentPath, { actor: "owner" }),
    501, "not_implemented");
  const backend = SocialBackend.memory(h.clock, { workspace: { synthetic: true, slaSeconds: { low: 120, medium: 60, high: 10 } } });
  const moderation: ModerationOptions = { synthetic: true, backend, bind: () => null };
  const social: SocialOptions = { backend, bind: () => null, idempotency: new InMemoryIdempotencyStore() };
  assert.throws(() => h.create(h.options, moderation), /share a workspace/);
  assert.throws(() => h.create(h.options, undefined, social), /share a workspace/);
  // Moderation-off and workspace-free social options remain valid.
  const socialWithoutWorkspace = { ...social, backend: SocialBackend.memory(h.clock) };
  assert.equal((await call(h.create(h.options, undefined, socialWithoutWorkspace), "GET", contentPath, { actor: "owner" })).status, 200);
  const announcements = new AnnouncementScheduler({ synthetic: true, content: h.content, clock: h.clock, moderation: backend.workspace! });
  const shared = h.create({ ...h.options, announcements }, moderation, social);
  assert.equal((await call(shared, "GET", contentPath, { actor: "owner" })).status, 200);
});

test("creator metadata, media and submit use bounded immutable content records only", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const mediaInput = { sha256: "a".repeat(64), mimeType: "image/png", sizeBytes: 123 };
  const added = await call<MediaRecord>(server, "POST", mediaPath, { actor: "owner", key: "media", body: mediaInput });
  assert.equal(added.status, 200);
  assert.deepEqual(added.body, { synthetic: true, id: added.body.id, ...mediaInput });
  assert.deepEqual((await call(server, "POST", mediaPath, { actor: "rotated", key: "media", body: mediaInput })).body, added.body);
  const input = initialDraft();
  input.metadata.mediaIds = [added.body.id];
  const saved = await call<DraftVersion>(server, "POST", draftPath, { actor: "owner", key: "draft", body: input });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.validation.status, "valid");
  assert.deepEqual(saved.body.metadata, input.metadata);
  assert.equal(saved.body.version, 1);
  assert.deepEqual((await call(server, "POST", draftPath, { actor: "rotated", key: "draft", body: input })).body, saved.body);
  assertError(await call(server, "POST", draftPath, { actor: "rotated", key: "draft",
    body: { ...input, metadata: { ...input.metadata, name: "Changed" } } }), 409, "idempotency-conflict");
  const edited = await call<DraftVersion>(server, "POST", draftPath, { actor: "owner", key: "edit",
    body: { expectedVersion: 1, metadata: { ...input.metadata, name: "Synthetic Fox revised" } } });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.version, 2);
  const submit = await call<LaunchRequest>(server, "POST", submitPath, { actor: "owner", key: "submit", body: { draftVersion: 2 } });
  assert.equal(submit.status, 200);
  assert.deepEqual(submit.body, { synthetic: true, id: submit.body.id, projectId: project, draftVersion: 2,
    createdAt: h.clock(), status: "frontier-pending (F6/F8/F9)" });
  assert.deepEqual((await call(server, "POST", submitPath, { actor: "rotated", key: "submit", body: { draftVersion: 2 } })).body, submit.body);
  const read = await call(server, "GET", contentPath, { actor: "owner" });
  assert.equal(read.status, 200);
  assert.deepEqual(read.body, { synthetic: true, projectId: project, drafts: [saved.body, edited.body], media: [added.body], launchRequests: [submit.body] });
  const other = await call(server, "GET", "/" + otherProject + "/content", { actor: "other" });
  assert.deepEqual(other.body, { synthetic: true, projectId: otherProject, drafts: [], media: [], launchRequests: [] });
  for (const secret of [principal("owner"), credential("owner"), input.metadata.description, added.body.sha256, submit.body.id])
    assert.ok(!h.logs.join("\n").includes(secret), "creator records must not enter telemetry");
});

test("announcement revisions are owner-only, scheduled and published locally with a moderation workspace", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const publishAt = h.clock() + 60;
  const input = { expectedVersion: 0, text: "Synthetic update", publishAt };
  const save = await call<ReturnType<AnnouncementScheduler["read"]>>(server, "POST", announcementRevisions,
    { actor: "owner", key: "schedule", body: input });
  assert.equal(save.status, 200);
  assert.equal(save.body.status, "scheduled");
  const edit = await call<ReturnType<AnnouncementScheduler["read"]>>(server, "POST", announcementRevisions,
    { actor: "owner", key: "edit", body: { ...input, expectedVersion: 1, text: "Synthetic revised update" } });
  assert.equal(edit.status, 200);
  assert.deepEqual(edit.body.revisions.map(r => r.version), [1, 2]);
  assertError(await call(server, "GET", announcementPath, { actor: "other" }), 403, "unauthorized");
  h.advance(60);
  const due = await call<ReturnType<AnnouncementScheduler["read"]>>(server, "GET", announcementPath, { actor: "owner" });
  assert.equal(due.status, 200);
  assert.equal(due.body.status, "due");
  const publish = await call<ReturnType<AnnouncementScheduler["read"]>>(server, "POST", announcementPublish,
    { actor: "owner", key: "publish", body: { expectedVersion: 2 } });
  assert.equal(publish.status, 200);
  assert.equal(publish.body.status, "published-local");
  assert.deepEqual(publish.body.publication, { version: 2, publishedAt: h.clock() });
  assert.deepEqual((await call(server, "POST", announcementPublish,
    { actor: "rotated", key: "publish", body: { expectedVersion: 2 } })).body, publish.body);
  assert.equal(publish.body.revisions.length, 2);
});

test("announcement publication is held without a moderation workspace", async t => {
  const h = setup(t, false);
  const server = h.create(h.options);
  const saved = await call<ReturnType<AnnouncementScheduler["read"]>>(server, "POST", announcementRevisions,
    { actor: "owner", key: "draft", body: { expectedVersion: 0, text: "Synthetic update", publishAt: h.clock() + 1 } });
  assert.equal(saved.status, 200);
  h.advance(1);
  const held = await call<ReturnType<AnnouncementScheduler["read"]>>(server, "GET", announcementPath, { actor: "owner" });
  assert.equal(held.status, 200);
  assert.equal(held.body.status, "held");
  assert.equal(held.body.admission, "unavailable");
  assert.equal(held.body.publication, null);
});

test("creator body contracts reject extra economic fields, imprecise record integers and duplicate keys", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const input = initialDraft();
  for (const body of [
    { ...input, supply: "100" }, { ...input, metadata: { ...input.metadata, fee: "synthetic" } },
    { ...input, metadata: { ...input.metadata, allocations: [] } },
    { ...input, metadata: { ...input.metadata, curve: "synthetic" } },
    { ...input, ownerId: principal("owner") }, { ...input, expectedVersion: -1 },
  ]) assertError(await call(server, "POST", draftPath, { actor: "owner", key: "invalid", body }), 400, "bad_request");
  const raw = (value: string) => Buffer.from(value);
  const normal = JSON.stringify(input);
  for (const number of ["-0", "0.00000000000000000000000000000001", "1e-1000", "1.00000000000000000001"]) {
    assertError(await call(server, "POST", draftPath, { actor: "owner", key: "invalid",
      raw: raw(normal.replace('"expectedVersion":0', '"expectedVersion":' + number)) }), 400, "bad_request");
  }
  assertError(await call(server, "POST", draftPath, { actor: "owner", key: "invalid",
    raw: raw(normal.replace('"expectedVersion":0', '"expectedVersion":1,"\\u0065xpectedVersion":0')) }), 400, "bad_request");
  assertError(await call(server, "POST", draftPath, { actor: "owner", key: "invalid",
    raw: raw(normal.replace('"name":"Synthetic Fox"', '"name":"First","name":"Synthetic Fox"')) }), 400, "bad_request");
  assertError(await call(server, "POST", draftPath, { actor: "owner", key: "invalid", raw: Buffer.from([0xff]) }), 400, "bad_request");
  const oversized = await call(server, "POST", draftPath, { actor: "owner", key: "invalid", raw: Buffer.alloc(65 * 1024, 0x20) });
  assertError(oversized, 413, "bad_request");
  assert.equal(oversized.headers.connection, "close");
  assertError(await call(server, "POST", draftPath, { actor: "owner", key: "invalid",
    body: { ...input, seed: "synthetic placeholder" } }), 400, "secret-fields-forbidden");
  assert.equal(h.content.read(principal("owner"), project).drafts.length, 0);
  // Exact integer literal syntax may differ from JSON.stringify. Distinct
  // object scopes can reuse a member name.
  const exact = await call(server, "POST", draftPath, { actor: "owner", key: "exact",
    raw: raw(normal.replace('"expectedVersion":0', '"expectedVersion":0e0')) });
  assert.equal(exact.status, 200);
});

test("creator transport rejects unexpected query, body, idempotency and path parameters", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  for (const options of [{ actor: "owner", body: initialDraft() }, { actor: "owner", key: "empty-body" },
    { actor: "owner", body: initialDraft(), key: "a,b" },
    { actor: "owner", body: initialDraft(), headers: { "idempotency-key": ["a", "b"] } }] as CallOptions[])
    assertError(await call(server, "POST", draftPath, options), 400, "bad_request");
  assertError(await call(server, "GET", contentPath, { actor: "owner", body: {} }), 400, "bad_request");
  assertError(await call(server, "GET", contentPath, { actor: "owner", key: "unexpected" }), 400, "bad_request");
  assertError(await call(server, "GET", contentPath + "?owner=synthetic", { actor: "owner" }), 400, "bad_request");
  assertError(await call(server, "GET", "/%FF/content", { actor: "owner" }), 400, "bad_request");
  assertError(await call(server, "GET", "/invalid%2Fid/content", { actor: "owner" }), 400, "bad_request");
  assertError(await call(server, "POST", announcementRevisions,
    { actor: "owner", key: "invalid", body: { expectedVersion: 0, text: "Synthetic", publishAt: null, published: true } }), 400, "bad_request");
});

test("creator access, project ownership, and credential expiry are checked after body acquisition", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const write = { actor: "owner" as const, key: "revoked", body: initialDraft() };
  assertError(await call(server, "POST", draftPath, { ...write,
    beforeBody: () => h.bindings.set(credentialId("owner"), { principalId: principal("owner"), canWrite: false }) }), 403, "unauthorized");
  h.bindings.set(credentialId("owner"), { principalId: principal("owner"), canWrite: true });
  assertError(await call(server, "POST", draftPath, { ...write,
    beforeBody: () => h.owners.set(project, principal("other")) }), 403, "unauthorized");
  h.owners.set(project, principal("owner"));
  assertError(await call(server, "POST", draftPath, { ...write, actor: "expiring", beforeBody: () => h.advance(1) }), 401, "unauthorized");
  assert.equal(h.content.read(principal("owner"), project).drafts.length, 0);
});

test("creator rate-limit windows follow the stable principal across credential rotation", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const route = matchRoute("GET", base + contentPath)?.route;
  assert.ok(route?.rateLimit);
  const max = route.rateLimit.max;
  for (let index = 0; index < max; index++) {
    const result = await call(server, "GET", contentPath, { actor: index % 2 === 0 ? "owner" : "rotated" });
    assert.equal(result.status, 200);
    assert.equal(result.headers["RateLimit-Remaining"], String(max - index - 1));
  }
  assertError(await call(server, "GET", contentPath, { actor: "rotated" }), 429, "rate_limited");
  assert.equal((await call(server, "GET", "/" + otherProject + "/content", { actor: "other" })).status, 200);
  h.advance(route.rateLimit.windowSeconds);
  assert.equal((await call(server, "GET", contentPath, { actor: "owner" })).status, 200);
});

test("scheduled publication HTTP compliance refuses both new publish and replay outside test profiles", async t => {
  const priorProfile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (priorProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = priorProfile; });
  process.env.BARK_FRONTIER_PROFILE = "test";
  const h = setup(t), server = h.create(h.options);
  const save = (path: string) => call(server, "POST", path + "/revisions", { actor: "owner", key: path,
    body: { expectedVersion: 0, text: "Synthetic publication", publishAt: h.clock() + 1 } });
  const pendingPath = "/" + project + "/announcements/synthetic-pending";
  assert.equal((await save(announcementPath)).status, 200);
  assert.equal((await save(pendingPath)).status, 200);
  h.advance(1);
  const publish = (path: string) => call(server, "POST", path + "/publish",
    { actor: "owner", key: "synthetic-publish-" + path, body: { expectedVersion: 1 } });
  assert.equal((await publish(announcementPath)).status, 200);
  for (const profile of ["devnet", "localnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    assertError(await publish(announcementPath), 501, "compliance-pending");
    assertError(await publish(pendingPath), 501, "compliance-pending");
    const pending = await call<ReturnType<AnnouncementScheduler["read"]>>(server, "GET", pendingPath, { actor: "owner" });
    assert.equal(pending.status, 200);
    assert.equal(pending.body.publication, null);
    assert.equal((await call(server, "GET", contentPath, { actor: "owner" })).status, 200);
    h.advance(120);
  }
});
