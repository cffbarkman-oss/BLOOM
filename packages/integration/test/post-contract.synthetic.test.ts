import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import type { Server } from "node:http";
import { MARKET_ROUTES, MESSAGING_ROUTES, SOCIAL_ROUTES, matchRoute, type RouteDef } from "@bark/api";
import { schemaProblems, type Schema } from "@bark/api-client";
import { hashKey, KeyStore, type ApiKey } from "@bark/auth";
import { SocialBackend, type CommunityIdentity } from "@bark/community";
import { MessagingBackend } from "@bark/messaging";
import { FileEventStore } from "@bark/runner";
import { createServer, InMemoryIdempotencyStore, type IdempotencyStore, type SocialPrincipalBinding, type ServerOptions } from "@bark/server";
import { marketFixture } from "./fixtures/market-contract.synthetic.js";

interface Content {
  content: Record<string, { schema: Schema }>;
}

interface Document {
  paths: Record<string, { post?: {
    "x-client": string;
    requestBody?: Content & { required: boolean };
    responses: Record<string, Content>;
  } }>;
  components: { schemas: Record<string, Schema> };
}

const document = JSON.parse(readFileSync("docs/openapi.json", "utf8")) as Document;
const operationFor = (path: string) => {
  const operation = document.paths[path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, "{$1}")]?.post;
  assert.ok(operation, path + " has a documented POST");
  assert.equal(operation["x-client"], "excluded", path + " is not forwarded by the read/draft client");
  return operation;
};

const clock = () => 1_700_000_000;
type Actor = "owner" | "member" | "stranger" | "bystander" | "moderator" | "reviewer" | "admin";
const principal = (actor: Actor) => "synthetic-contract-" + actor;
const token = (actor: Actor) => "bk_synthetic-contract-write-fixture-" + actor;
const credentialId = (actor: Actor) => "synthetic-write-key-" + actor;
const keyFor = (actor: Actor): ApiKey => ({
  id: credentialId(actor), hash: hashKey(token(actor)), prefix: "synthetic",
  label: "synthetic local contract fixture", scopes: actor === "admin" ? ["admin"] : ["read"],
  createdAt: clock(), expiresAt: null,
});

function serverFor(t: TestContext, options: Omit<ServerOptions, "store">): Server {
  const dir = mkdtempSync(join(tmpdir(), "bark-post-contract-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")), now: clock,
    logger: { log() {} }, ...options,
  });
}

interface Reply {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

/** Exercise the real listener with an inert stream and response DTO. No sockets,
 * listener startup, global fetch, provider interaction, or signing operations. */
function dispatch(server: Server, path: string, actor: Actor, body: unknown, key: string): Promise<Reply> {
  const authorization = "Bearer " + token(actor);
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    method: "POST", url: path, headers: { authorization, "idempotency-key": key },
    headersDistinct: { authorization: [authorization], "idempotency-key": [key] },
  });
  return new Promise((resolve, reject) => {
    let status = 0;
    let headers: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number, values: Record<string, string>) {
        status = code;
        headers = values;
        res.headersSent = true;
        return res;
      },
      end(payload: string) {
        const value: unknown = JSON.parse(payload);
        res.emit("finish");
        res.emit("close");
        resolve({ status, headers, body: value });
      },
      destroy() { res.emit("close"); reject(new Error("synthetic response closed")); },
    });
    server.emit("request", req, res);
  });
}

function checkReply(template: string, reply: Reply, status: 200 | 409): unknown {
  assert.equal(reply.status, status, template + " returned status " + reply.status);
  const mime = reply.headers["content-type"]?.split(";")[0];
  assert.equal(mime, "application/json", template);
  const content = operationFor(template).responses[String(status)]?.content[mime];
  assert.ok(content, template + " has a documented response for " + status);
  assert.deepEqual(schemaProblems(content.schema, reply.body, document.components.schemas), [], template);
  assert.equal(reply.headers["cache-control"], "no-store", template);
  assert.ok(reply.headers["x-request-id"], template + " has a correlation id");
  if (status === 409) {
    const { error } = reply.body as { error: { code: string; requestId: string } };
    assert.equal(error.code, "idempotency-conflict", template);
    assert.equal(error.requestId, reply.headers["x-request-id"], template);
  }
  return reply.body;
}

/** Observe storage completions, in addition to equality of replayed bodies. A
 * duplicate or conflicting request must not produce another stored result. */
function countedStore() {
  const store = new InMemoryIdempotencyStore();
  let completions = 0;
  const idempotency: IdempotencyStore = {
    begin(...args) {
      return store.begin(...args);
    },
    complete(...args) {
      store.complete(...args);
      completions++;
    },
  };
  return { idempotency, count: () => completions };
}

function checks(server: Server, count: () => number) {
  let sequence = 0;
  const covered = new Set<string>();
  function checkInput(template: string, body: unknown) {
    const schema = operationFor(template).requestBody?.content["application/json"]?.schema;
    assert.ok(schema, template + " request schema");
    assert.deepEqual(schemaProblems(schema, body, document.components.schemas), [], template);
  }
  async function post(path: string, actor: Actor, body: unknown, conflict:
    { body: unknown; path?: string }): Promise<unknown> {
    const route = matchRoute("POST", path)?.route;
    assert.ok(route, path + " resolves to registered POST");
    const template = route.path;
    assert.equal(route.idempotencyRequired, true, template);
    checkInput(template, body);
    const key = "synthetic-post-contract-" + ++sequence;
    const before = count();
    const first = checkReply(template, await dispatch(server, path, actor, body, key), 200);
    assert.equal(count(), before + 1, template);
    const replay = checkReply(template, await dispatch(server, path, actor, body, key), 200);
    assert.deepEqual(replay, first, template + " same-body replay returns the stored body");
    assert.equal(count(), before + 1, template + " replay did not complete a second reservation");
    const changedPath = conflict.path ?? path;
    const changedTemplate = matchRoute("POST", changedPath)?.route.path;
    assert.ok(changedTemplate, changedPath);
    checkInput(changedTemplate, conflict.body);
    checkReply(changedTemplate, await dispatch(server, changedPath, actor, conflict.body, key), 409);
    assert.equal(count(), before + 1, template + " conflict did not complete a second reservation");
    covered.add(template);
    return first;
  }
  const id = async (...args: Parameters<typeof post>) => {
    const body = await post(...args) as { id?: unknown };
    assert.equal(typeof body.id, "string");
    return body.id as string;
  };
  const assertCoverage = (routes: readonly RouteDef[]) => assert.deepEqual(
    [...covered].sort(), routes.filter(route => route.method === "POST").map(route => route.path).sort(),
  );
  return { post, id, assertCoverage };
}

function socialSetup(t: TestContext) {
  const actors: Actor[] = ["owner", "member", "stranger", "bystander", "moderator", "reviewer"];
  const binding = (actor: Actor): SocialPrincipalBinding => ({
    principalId: principal(actor), canWrite: true,
    roles: actor === "moderator" ? [{ role: "bark-moderator" }] :
      actor === "reviewer" ? [{ role: "independent-reviewer" }] : [],
  });
  const bindings = new Map(actors.map(actor => [credentialId(actor), binding(actor)]));
  const reviewers = { isAssigned: (id: string) => id === principal("reviewer") };
  const backend = SocialBackend.memory(clock, { reviewers });
  const messaging = MessagingBackend.memory(backend, clock, {
    retentionSeconds: 300, windowSeconds: 60, accountMax: 15, roomMax: 10, requestMax: 3, inviteMax: 15,
    holderFreshnessSeconds: 10, subscriptionFreshnessSeconds: 10, reviewers,
  });
  const store = countedStore();
  const server = serverFor(t, {
    keys: new KeyStore(actors.map(keyFor)), social: {
      backend, messaging, bind: id => bindings.get(id) ?? null, idempotency: store.idempotency,
    },
  });
  const identity = (actor: Actor): CommunityIdentity => ({
    ...binding(actor), credential: { id: credentialId(actor), scopes: ["read"] }, chatProjects: [],
  });
  // Prepare ordinary local profiles and an accepted friendship for messaging.
  for (const actor of ["owner", "member", "stranger", "bystander"] as const) {
    backend.service.upsertProfile(identity(actor), {
      handle: actor, displayName: "Synthetic " + actor, bio: "Synthetic profile",
      privacy: { visibility: "public" },
    });
  }
  return { synthetic: true, backend, identity, ...checks(server, store.count) };
}

test("every market administration POST returns a documented result, replays it and rejects conflicting reuse", async t => {
  const fixture = marketFixture(clock);
  const projectId = fixture.cases.find(entry => entry.path === "/market/projects/:projectId")!.params!.projectId!;
  const path = "/market/projects/" + projectId;
  const store = countedStore();
  const server = serverFor(t, {
    market: { ...fixture.market, idempotency: store.idempotency }, keys: new KeyStore([keyFor("admin")]),
  });
  const h = checks(server, store.count);
  // Admission has one valid body ({}). A distinct mutation in the same
  // namespace is the schema-valid conflict case for that operation.
  const admitted = await h.post(path + "/admission", "admin", {}, {
    path: path + "/delist", body: { reason: "owner-request" },
  }) as { history: unknown[]; record: { status: string } };
  assert.equal(admitted.record.status, "listed");
  const delisted = await h.post(path + "/delist", "admin", { reason: "owner-request" }, {
    body: { reason: "administrative" },
  }) as typeof admitted;
  assert.equal(delisted.record.status, "delisted");
  assert.equal(delisted.history.length, admitted.history.length + 1);
  h.assertCoverage(MARKET_ROUTES);
});

test("all social authoring and moderation POSTs match the document and implement stored result/conflict semantics", async t => {
  const h = socialSetup(t);
  const profile = { handle: "owner", displayName: "Synthetic author", bio: "Local profile" };
  await h.post("/social/profile", "owner", profile, { body: { ...profile, bio: "Updated synthetic profile" } });
  const association = { walletId: "synthetic-wallet-association", visible: true };
  await h.post("/social/profile/wallet", "owner", association, { body: { ...association, visible: false } });
  const owner = principal("owner"), member = principal("member");
  await h.post("/social/follows/" + owner, "member", { enabled: true }, { body: { enabled: false } });
  await h.post("/social/friendships/" + member, "owner", { action: "request" }, { body: { action: "revoke" } });
  await h.post("/social/friendships/" + owner, "member", { action: "accept" }, { body: { action: "revoke" } });
  await h.post("/social/preferences/" + principal("stranger"), "owner", { kind: "mute", enabled: true },
    { body: { kind: "mute", enabled: false } });
  const content = { kind: "ruff", text: "Synthetic post", link: { kind: "asset", id: "synthetic-linked-asset" }, visibility: "public" };
  const post = await h.id("/social/posts", "owner", content, { body: { ...content, text: "Different synthetic post" } });
  const postPath = "/social/posts/" + post;
  await h.post(postPath + "/edit", "owner", { text: "Synthetic revised post" }, { body: { text: "Another synthetic revision" } });
  await h.post(postPath + "/consent", "owner", { granted: true }, { body: { granted: false } });
  async function moderationAction() {
    const action = { target: { kind: "post", id: post }, action: "hide", ground: "spam", reason: "Synthetic moderation note" };
    return h.id("/social/moderation/actions", "moderator", action, { body: { ...action, reason: "Another synthetic note" } });
  }
  const appealable = await moderationAction();
  const appeal = await h.id("/social/moderation/" + appealable + "/appeal", "owner", { reason: "Synthetic appeal" },
    { body: { reason: "Another synthetic appeal" } });
  await h.post("/social/appeals/" + appeal + "/decision", "reviewer", { outcome: "overturned", reason: "Synthetic independent review" },
    { body: { outcome: "upheld", reason: "Synthetic independent review" } });
  const reversible = await moderationAction();
  await h.post("/social/moderation/" + reversible + "/reversal", "moderator", { reason: "Synthetic reversal" },
    { body: { reason: "Another synthetic reversal" } });
  h.assertCoverage(SOCIAL_ROUTES);
});

async function messagingModeration(h: ReturnType<typeof socialSetup>, prefix: string, messagePath: string) {
  async function moderationAction() {
    const messageId = await h.id(messagePath + "/send", "owner", { text: "Synthetic reportable note" },
      { body: { text: "Different synthetic reportable note" } });
    const report = { messageId, ground: "spam", reason: "Synthetic report note" };
    const reportId = await h.id(prefix + "/reports/send", "member", report,
      { body: { ...report, reason: "Another synthetic report note" } });
    const action = { ...report, reportId, action: "hide" };
    return h.id(prefix + "/moderation/actions", "moderator", action,
      { body: { ...action, reason: "Another synthetic moderation note" } });
  }
  const appealable = await moderationAction();
  const appeal = await h.id(prefix + "/moderation/" + appealable + "/appeal", "owner", { reason: "Synthetic appeal" },
    { body: { reason: "Another synthetic appeal" } });
  await h.post(prefix + "/appeals/" + appeal + "/decision", "reviewer", { outcome: "overturned", reason: "Synthetic independent review" },
    { body: { outcome: "upheld", reason: "Synthetic independent review" } });
  const reversible = await moderationAction();
  await h.post(prefix + "/moderation/" + reversible + "/reversal", "moderator", { reason: "Synthetic reversal" },
    { body: { reason: "Another synthetic reversal" } });
}

async function messagingEdits(h: ReturnType<typeof socialSetup>, messagePath: string) {
  const messageId = await h.id(messagePath + "/send", "owner", { text: "Synthetic original note" },
    { body: { text: "Different synthetic note" } });
  await h.post(messagePath + "/" + messageId + "/edit", "owner", { text: "Synthetic revised note" },
    { body: { text: "Another synthetic revision" } });
  // The document allows both ordinary text and restoreRevision edit forms.
  await h.post(messagePath + "/" + messageId + "/edit", "owner", { restoreRevision: 1 },
    { body: { restoreRevision: 2 } });
  await h.post(messagePath + "/" + messageId + "/deletion", "owner", { deleted: true },
    { body: { deleted: false } });
}

test("all room POSTs match the document and implement stored result/conflict semantics", async t => {
  const h = socialSetup(t);
  const input = { title: "Synthetic room", kind: "group" };
  const room = await h.id("/social/rooms/create", "owner", input, { body: { ...input, title: "Different synthetic room" } });
  const roomPath = "/social/rooms/" + room;
  const membership = roomPath + "/memberships/" + principal("member");
  await h.post(membership, "owner", { active: true }, { body: { active: false } });
  await h.post(membership, "member", { active: true }, { body: { active: false } });
  await messagingEdits(h, roomPath + "/messages");
  await messagingModeration(h, "/social/rooms", roomPath + "/messages");
  h.assertCoverage(MESSAGING_ROUTES.filter(route => route.path.startsWith("/social/rooms/")));
});

test("all direct-message POSTs match the document and implement stored result/conflict semantics", async t => {
  const h = socialSetup(t);
  h.backend.service.friendship(h.identity("owner"), principal("member"), "request");
  h.backend.service.friendship(h.identity("member"), principal("owner"), "accept");
  const conversation = await h.id("/social/dm/conversations/open", "owner", { peerId: principal("member") },
    { body: { peerId: principal("stranger") } });
  const request = await h.id("/social/dm/requests/send", "owner", { peerId: principal("stranger") },
    { body: { peerId: principal("bystander") } });
  await h.post("/social/dm/requests/" + request + "/decision", "stranger", { decision: "accepted" },
    { body: { decision: "declined" } });
  const messagePath = "/social/dm/conversations/" + conversation + "/messages";
  await messagingEdits(h, messagePath);
  await messagingModeration(h, "/social/dm", messagePath);
  h.assertCoverage(MESSAGING_ROUTES.filter(route => route.path.startsWith("/social/dm/")));
});
