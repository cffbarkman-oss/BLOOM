import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import { hashKey, KeyStore, type ApiKey, type Scope } from "@bark/auth";
import { MESSAGING_ROUTES, SOCIAL_ROUTES, type ApiError } from "@bark/api";
import { SocialBackend } from "@bark/community";
import { MessagingBackend, type MessagingBackendOptions } from "@bark/messaging";
import { FileEventStore } from "@bark/runner";
import { createServer } from "../src/server.js";
import { InMemoryIdempotencyStore, type IdempotencyStore } from "../src/routes/launchpad/idempotency.js";
import type { SocialOptions, SocialPrincipalBinding } from "../src/routes/social/http.js";

type Credential = "owner" | "rotated" | "member" | "stranger" | "readonly" | "trade" | "moderator" | "reviewer";
type Reply = { status: number; headers: Record<string, string>; body: unknown };
const NOW = 1_700_000_000;
const token = (name: Credential) => "bk_synthetic-messaging-fixture-credential-" + name;
const principal = (name: Credential) => "synthetic-" + (name === "rotated" ? "owner" : name);

function fixture(t: TestContext, config: {
  messaging?: "none" | "different-social";
  domain?: Partial<MessagingBackendOptions>;
  idempotency?: IdempotencyStore;
} = {}) {
  let now = NOW;
  const clock = () => now;
  const names: Credential[] = ["owner", "rotated", "member", "stranger", "readonly", "trade", "moderator", "reviewer"];
  const records: ApiKey[] = names.map(name => {
    const scopes: Scope[] = name === "trade" ? ["trade", "admin"] : name === "readonly" ? ["read", "admin", "trade"] : ["read"];
    return {
      id: "synthetic-credential-" + name, hash: hashKey(token(name)), prefix: "synthetic",
      label: "synthetic test credential", scopes, createdAt: NOW, expiresAt: null,
    };
  });
  const bindings = new Map(names.map(name => ["synthetic-credential-" + name, {
    principalId: principal(name), canWrite: name !== "readonly",
    roles: name === "moderator" ? [{ role: "bark-moderator" }] :
      name === "reviewer" ? [{ role: "independent-reviewer" }] :
        name === "owner" || name === "rotated" ? [{ role: "creator", projectId: "synthetic-project" }] : [],
    chatProjects: name === "owner" || name === "rotated" ? ["synthetic-project"] : [],
  } satisfies SocialPrincipalBinding]));
  const backend = SocialBackend.memory(clock);
  const messaging = MessagingBackend.memory(config.messaging === "different-social" ? SocialBackend.memory(clock) : backend, clock, {
    retentionSeconds: 300, windowSeconds: 60, accountMax: 15, roomMax: 10, requestMax: 3, inviteMax: 15,
    holderFreshnessSeconds: 10, subscriptionFreshnessSeconds: 10, allowedHosts: ["example.org"],
    reviewers: { isAssigned: id => id === principal("reviewer") },
    ...config.domain,
  });
  const social: SocialOptions = {
    bind: id => bindings.get(id) ?? null, backend,
    messaging: config.messaging === "none" ? undefined : messaging,
    idempotency: config.idempotency ?? new InMemoryIdempotencyStore(),
  };
  const dir = mkdtempSync(join(tmpdir(), "bark-messaging-http-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
    now: clock, keys: new KeyStore(records), social,
  });
  let nextKey = 0;
  let bodyAdvance = 0;
  function request(method: "GET" | "POST", path: string, name: Credential | null, body?: unknown,
    keys: readonly string[] = ["synthetic-message-write-" + ++nextKey]): Promise<Reply> {
    // In-process dispatcher; no network listener, socket, or real credential.
    const stream = body === undefined || bodyAdvance === 0
      ? Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
      : Readable.from((async function* () {
        now += bodyAdvance;
        bodyAdvance = 0;
        yield Buffer.from(JSON.stringify(body));
      })());
    const authorization = name === null ? [] : ["Bearer " + token(name)];
    const req = Object.assign(stream, {
      method, url: path, headers: { authorization: authorization[0] },
      headersDistinct: {
        ...(authorization.length ? { authorization } : {}),
        ...(method === "POST" ? { "idempotency-key": [...keys] } : {}),
      },
    });
    return new Promise((resolve, reject) => {
      let status = 0;
      let headers: Record<string, string> = {};
      const response = Object.assign(new EventEmitter(), {
        headersSent: false,
        writeHead(code: number, values: Record<string, string>) {
          status = code; headers = values; response.headersSent = true;
        },
        end(payload: string) {
          resolve({ status, headers, body: JSON.parse(payload) });
          response.emit("finish"); response.emit("close");
        },
        destroy() { reject(new Error("synthetic response closed")); response.emit("close"); },
      });
      server.emit("request", req, response);
    });
  }
  const get = (path: string, name: Credential | null) => request("GET", path, name);
  const post = (path: string, name: Credential, body: unknown, keys?: readonly string[]) =>
    request("POST", path, name, body, keys);
  const profile = (name: Credential) => post("/social/profile", name, {
    handle: name, displayName: "Synthetic " + name, bio: "Synthetic bio",
  });
  const group = async () => recorded(await post("/social/rooms/create", "owner", { kind: "group", title: "Synthetic room" }));
  const makeFriends = async () => {
    check(await profile("owner"), 200);
    check(await profile("member"), 200);
    check(await post("/social/friendships/" + principal("member"), "owner", { action: "request" }), 200);
    check(await post("/social/friendships/" + principal("owner"), "member", { action: "accept" }), 200);
  };
  const beginDM = async () => {
    await makeFriends();
    return recorded(await post("/social/dm/conversations/open", "owner", { peerId: principal("member") }));
  };
  return { synthetic: true, get, post, profile, group, makeFriends, beginDM, messaging, bindings,
    advance: (seconds: number) => { now += seconds; }, advanceBody: (seconds: number) => { bodyAdvance = seconds; } };
}

function check(response: Reply, status: number, code?: string) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(typeof response.headers["RateLimit-Remaining"], "string");
  if (code) assert.equal((response.body as ApiError).error.code, code);
  if (status === 429) assert.match(response.headers["Retry-After"]!, /^[1-9][0-9]*$/);
  return response.body;
}

function recorded(response: Reply): string {
  check(response, 200);
  assert.deepEqual(Object.keys(response.body as object).sort(), ["id", "recorded"]);
  const ack = response.body as { id: string; recorded: boolean };
  assert.equal(ack.recorded, true);
  assert.equal(typeof ack.id, "string");
  return ack.id;
}

const roomPath = (id: string) => "/social/rooms/" + id;
const dmPath = (id: string) => "/social/dm/conversations/" + id;
const includes = (body: unknown, text: string) => JSON.stringify(body).includes(text);

test("messaging routes require current identity/read/write grants and explicit matching backend", async t => {
  const h = fixture(t);
  assert.equal(h.synthetic, true);
  check(await h.get("/social/dm/conversations", null), 401, "unauthorized");
  check(await h.get("/social/dm/conversations", "trade"), 403, "unauthorized");
  check(await h.post("/social/rooms/create", "readonly", { kind: "group", title: "Synthetic room" }), 403, "unauthorized");
  check(await h.post("/social/rooms/create", "owner", { kind: "group", title: "Synthetic room" }, []), 400, "bad_request");
  check(await h.post("/social/rooms/create", "owner", { kind: "group", title: "Synthetic room" }, ["one", "two"]), 400, "bad_request");
  for (const messaging of ["none", "different-social"] as const) {
    const detached = fixture(t, { messaging });
    check(await detached.get("/social/rooms/list", "owner"), 501, "not_implemented");
    check(await detached.post("/social/rooms/create", "owner", { kind: "group", title: "Synthetic room" }), 501, "not_implemented");
    check(await detached.profile("owner"), 200); // preexisting social routes remain configured
  }
});

test("room pull endpoints use live membership and gated visibility, including event paging", async t => {
  const h = fixture(t);
  await h.profile("owner");
  await h.profile("member");
  const room = await h.group(), path = roomPath(room);
  check(await h.get(path + "/messages", "stranger"), 403);
  check(await h.post(path + "/memberships/" + principal("member"), "owner", { active: true }), 200);
  check(await h.get(path + "/messages", "member"), 403);
  check(await h.get(path + "/eligibility", "member"), 200);
  check(await h.post(path + "/memberships/" + principal("member"), "member", { active: true }), 200);
  check(await h.get(path + "/memberships", "member"), 200);
  const firstId = recorded(await h.post(path + "/messages/send", "owner", { text: "First synthetic note" }));
  const secondId = recorded(await h.post(path + "/messages/send", "member", { text: "Second synthetic note" }));
  const first = await h.get(path + "/messages?limit=1", "member");
  const page = check(first, 200) as { items: { id: string }[]; nextCursor?: string };
  assert.equal(page.items.length, 1);
  assert.ok(page.nextCursor);
  const cursor = encodeURIComponent(page.nextCursor);
  const second = check(await h.get(path + "/messages?limit=1&cursor=" + cursor, "member"), 200) as typeof page;
  assert.equal(second.items.length, 1);
  assert.deepEqual(new Set([page.items[0]!.id, second.items[0]!.id]), new Set([firstId, secondId]));
  check(await h.get(path + "/messages?cursor=" + cursor, "owner"), 400, "invalid_cursor");
  check(await h.get(path + "/events?cursor=" + cursor, "member"), 400, "invalid_cursor");
  const events = check(await h.get(path + "/events", "member"), 200);
  assert.equal(includes(events, "First synthetic note"), false);
  assert.equal(includes(events, "Second synthetic note"), false);
  const editPath = path + "/messages/" + firstId + "/edit";
  check(await h.post(editPath, "owner", { text: "Edited room note" }), 200);
  const differentRoom = roomPath(await h.group());
  check(await h.post(differentRoom + "/messages/" + firstId + "/edit", "owner", { restoreRevision: 1 }), 403);
  assert.deepEqual(check(await h.post(editPath, "owner", { restoreRevision: 1 }), 200), { recorded: true });
  assert.equal(includes(check(await h.get(path + "/messages", "member"), 200), "Edited room note"), false);
  assert.equal(includes(check(await h.get(path + "/messages", "member"), 200), "First synthetic note"), true);
  check(await h.post(path + "/memberships/" + principal("member"), "owner", { active: false }), 200);
  check(await h.get(path + "/messages", "member"), 403);
  check(await h.get(path + "/events", "member"), 403);
});

test("project chat grants and unknown evidence produce explicit ineligibility instead of inferred access", async t => {
  const h = fixture(t);
  await h.profile("owner");
  await h.profile("member");
  for (const kind of ["project", "holder-gated", "tier-gated"] as const) {
    const room = recorded(await h.post("/social/rooms/create", "owner", {
      kind, title: "Gated room", projectId: "synthetic-project",
      ...(kind === "holder-gated" ? { assetId: "synthetic-asset" } : {}),
    }));
    const path = roomPath(room);
    check(await h.post(path + "/memberships/" + principal("member"), "owner", { active: true }), 200);
    const state = check(await h.get(path + "/eligibility", "member"), 200);
    assert.deepEqual(state, { eligible: false, reason: kind === "project" ? "project-grant-required" : "eligibility-unknown" });
    check(await h.post(path + "/memberships/" + principal("member"), "member", { active: true }), 403);
    check(await h.get(path + "/messages", "member"), 403);
  }
});

test("friend DMs are participant-only, edits and tombstones are current, replay is acknowledgement only", async t => {
  const h = fixture(t);
  const dm = await h.beginDM(), path = dmPath(dm);
  const keys = ["synthetic-dm-idempotency"];
  const first = await h.post(path + "/messages/send", "owner", { text: "Synthetic original DM" }, keys);
  const id = recorded(first);
  check(await h.get(path + "/messages", "member"), 200);
  check(await h.get(path + "/messages", "moderator"), 403);
  check(await h.get(path + "/events", "moderator"), 403);
  check(await h.get(path + "/messages", "stranger"), 403);
  check(await h.post(path + "/messages/" + id + "/edit", "member", { text: "Not the author" }), 403);
  const editPath = path + "/messages/" + id + "/edit";
  check(await h.post(editPath, "owner", { text: "Synthetic edited DM" }), 200);
  for (const input of [{ text: "Synthetic ambiguous", restoreRevision: 1 }, { restoreRevision: 0 }, { restoreRevision: 1.2 }, { restoreRevision: "1" }])
    check(await h.post(editPath, "owner", input), 400, "bad_request");
  check(await h.post(editPath, "member", { restoreRevision: 1 }), 403, "unauthorized");
  const revert = await h.post(editPath, "owner", { restoreRevision: 1 }, ["synthetic-edit-undo"]);
  assert.deepEqual(check(revert, 200), { recorded: true });
  const restored = check(await h.get(path + "/messages", "member"), 200);
  assert.equal(includes(restored, "Synthetic original DM"), true);
  assert.equal(includes(restored, "Synthetic edited DM"), false);
  assert.deepEqual(check(await h.post(editPath, "rotated", { restoreRevision: 1 }, ["synthetic-edit-undo"]), 200), { recorded: true });
  check(await h.post(editPath, "owner", { restoreRevision: 2 }), 200);
  const replay = await h.post(path + "/messages/send", "rotated", { text: "Synthetic original DM" }, keys);
  assert.deepEqual(replay.body, first.body);
  assert.equal(includes(replay.body, "Synthetic original DM"), false);
  check(await h.post(path + "/messages/send", "rotated", { text: "Changed" }, keys), 409, "idempotency-conflict");
  check(await h.post(path + "/messages/" + id + "/deletion", "owner", { deleted: true }), 200);
  const tombstone = check(await h.get(path + "/messages", "member"), 200);
  assert.equal(includes(tombstone, "Synthetic original DM"), false);
  assert.equal(includes(tombstone, "Synthetic edited DM"), false);
  assert.equal(includes(tombstone, id), true);
  check(await h.post(path + "/messages/" + id + "/deletion", "owner", { deleted: false }), 200);
  assert.equal(includes(check(await h.get(path + "/messages", "member"), 200), "Synthetic edited DM"), true);
  h.advance(301);
  assert.equal(includes(check(await h.get(path + "/messages", "member"), 200), "Synthetic edited DM"), false);
});

test("nonfriend requests carry no chat content and require recipient decision", async t => {
  const h = fixture(t);
  for (const name of ["owner", "member", "stranger"] as const) check(await h.profile(name), 200);
  check(await h.post("/social/dm/conversations/open", "owner", { peerId: principal("member") }), 403);
  const id = recorded(await h.post("/social/dm/requests/send", "owner", { peerId: principal("member") }));
  const decision = "/social/dm/requests/" + id + "/decision";
  assert.equal(includes(check(await h.get("/social/dm/requests", "member"), 200), id), true);
  assert.equal(includes(check(await h.get("/social/dm/requests", "stranger"), 200), id), false);
  check(await h.post(decision, "owner", { decision: "accepted" }), 403);
  check(await h.post(decision, "stranger", { decision: "accepted" }), 403);
  check(await h.post(decision, "member", { decision: "accepted" }), 200);
  const conversations = check(await h.get("/social/dm/conversations", "owner"), 200) as { id: string }[];
  assert.equal(conversations.length, 1);
  const dm = dmPath(conversations[0]!.id);
  const message = recorded(await h.post(dm + "/messages/send", "owner", { text: "Accepted request DM" }));
  assert.equal(includes(check(await h.get(dm + "/messages", "member"), 200), message), true);
  assert.equal(includes(check(await h.get("/social/dm/conversations", "stranger"), 200), conversations[0]!.id), false);
  check(await h.post(decision, "member", { decision: "declined" }), 403);
});

test("current social block closes existing friend DM reads and sends", async t => {
  const h = fixture(t);
  const path = dmPath(await h.beginDM());
  check(await h.post(path + "/messages/send", "member", { text: "Synthetic prior message" }), 200);
  check(await h.post("/social/preferences/" + principal("member"), "owner", { kind: "block", enabled: true }), 200);
  for (const author of ["member", "owner"] as const) {
    check(await h.get(path + "/messages", author), 403, "unauthorized");
    check(await h.get(path + "/events", author), 403, "unauthorized");
    assert.deepEqual(check(await h.get("/social/dm/conversations", author), 200), []);
    check(await h.post(path + "/messages/send", author, { text: "Synthetic message" }), 403, "unauthorized");
  }
});

test("staff cannot read DM content until a scoped participant report; appeals restore permitted visibility", async t => {
  const h = fixture(t);
  const dm = await h.beginDM(), path = dmPath(dm);
  const messageId = recorded(await h.post(path + "/messages/send", "owner", { text: "Reported synthetic note" }));
  const report = { messageId, ground: "spam", reason: "Synthetic report ground" };
  check(await h.post("/social/dm/reports/send", "stranger", report), 403);
  check(await h.post("/social/dm/moderation/actions", "moderator", { ...report, action: "hide" }), 403);
  check(await h.post("/social/rooms/reports/send", "member", report), 403);
  const reportId = recorded(await h.post("/social/dm/reports/send", "member", report));
  check(await h.get("/social/dm/reports/" + reportId, "stranger"), 403);
  check(await h.get("/social/rooms/reports/" + reportId, "moderator"), 403);
  assert.equal(includes(check(await h.get("/social/dm/reports/" + reportId, "moderator"), 200), "Reported synthetic note"), true);
  check(await h.get(path + "/messages", "moderator"), 403);
  check(await h.get(path + "/events", "moderator"), 403);
  const action = recorded(await h.post("/social/dm/moderation/actions", "moderator", { ...report, action: "hide", reportId }));
  assert.equal(includes(check(await h.get(path + "/messages", "member"), 200), "Reported synthetic note"), false);
  const appeal = recorded(await h.post("/social/dm/moderation/" + action + "/appeal", "owner", { reason: "Synthetic appeal" }));
  check(await h.get("/social/dm/appeals/" + appeal, "owner"), 403);
  check(await h.get("/social/dm/appeals/" + appeal, "reviewer"), 200);
  const outcome = { outcome: "overturned", reason: "Synthetic independent review" };
  check(await h.post("/social/dm/appeals/" + appeal + "/decision", "moderator", outcome), 403);
  check(await h.post("/social/dm/appeals/" + appeal + "/decision", "reviewer", outcome), 200);
  assert.equal(includes(check(await h.get(path + "/messages", "member"), 200), "Reported synthetic note"), true);
  check(await h.post(path + "/messages/" + messageId + "/edit", "owner", { text: "Later private revision" }), 200);
  const expiredReport = check(await h.get("/social/dm/reports/" + reportId, "moderator"), 200) as { message: unknown };
  assert.equal(expiredReport.message, null);
  assert.equal(includes(expiredReport, "Reported synthetic note"), false);
  assert.equal(includes(expiredReport, "Later private revision"), false);
});

test("messaging input is strictly shaped and credential-like text is rejected without reservation", async t => {
  const store = new InMemoryIdempotencyStore();
  let reserves = 0;
  const h = fixture(t, { idempotency: {
    begin(key, fingerprint) { reserves++; return store.begin(key, fingerprint); },
    complete: (key, hash, response) => store.complete(key, hash, response),
  } });
  const path = roomPath(await h.group()) + "/messages";
  const before = reserves;
  // Inert synthetic strings for detector shape tests, no actual mnemonic or key.
  const suspicious = Array(12).fill("synthetic").join(" ");
  for (const body of [{ text: suspicious }, { text: "Synthetic", authorId: "forged" }, { text: "Synthetic", canModerate: true }]) {
    const rejected = await h.post(path + "/send", "owner", body);
    check(rejected, 400, "bad_request");
    assert.equal(includes(rejected.body, suspicious), false);
  }
  check(await h.post(path + "/send", "owner", { text: "[label](https://unlisted.invalid/)" }), 400);
  check(await h.post(path + "/send", "owner", { text: "<synthetic unsupported markup>" }), 400);
  assert.equal(reserves, before);
  check(await h.post(path + "/send", "owner", { text: "[label](https://example.org/)" }), 200);
  check(await h.get(path + "?limit=1&limit=2", "owner"), 400);
  check(await h.get(path + "?cursor=not-a-cursor", "owner"), 400, "invalid_cursor");
});

test("HTTP maps domain account, room and stricter request limits to 429 independently of route quota", async t => {
  const h = fixture(t, { domain: { accountMax: 3, roomMax: 1, requestMax: 1 } });
  for (const name of ["owner", "member", "stranger"] as const) await h.profile(name);
  const room = await h.group(), path = roomPath(room);
  check(await h.post(path + "/memberships/" + principal("member"), "owner", { active: true }), 200);
  check(await h.post(path + "/memberships/" + principal("member"), "member", { active: true }), 200);
  check(await h.post(path + "/messages/send", "owner", { text: "Synthetic first" }), 200);
  const limited = await h.post(path + "/messages/send", "member", { text: "Synthetic second" });
  check(limited, 429, "rate_limited");
  assert.equal(limited.headers["Retry-After"], "60");
  check(await h.post("/social/dm/requests/send", "owner", { peerId: principal("member") }), 200);
  check(await h.post("/social/dm/requests/send", "owner", { peerId: principal("stranger") }), 429, "rate_limited");
  const secondRoom = roomPath(await h.group());
  check(await h.post(secondRoom + "/messages/send", "owner", { text: "Synthetic third charged write" }), 200);
  const thirdRoom = roomPath(await h.group());
  check(await h.post(thirdRoom + "/messages/send", "rotated", { text: "Synthetic over account budget" }), 429, "rate_limited");
});

test("an invite to a blocker and to an unknown person gets one response, and the invite limit maps to 429", async t => {
  const h = fixture(t, { domain: { inviteMax: 1 } });
  for (const name of ["owner", "member", "stranger"] as const) await h.profile(name);
  const path = roomPath(await h.group());
  const invite = (name: string) => h.post(path + "/memberships/" + principal(name as "member"), "owner", { active: true });
  const block = async (enabled: boolean) =>
    void check(await h.post("/social/preferences/" + principal("owner"), "member", { kind: "block", enabled }), 200);
  const shown = ({ status, body }: Reply) => {
    const { requestId: _unique, ...error } = (body as { error: Record<string, unknown> }).error;
    return { status, error };
  };
  await block(true);
  const unknown = await invite("nobody"), blocked = await invite("member");
  check(blocked, 403, "unauthorized");
  assert.deepEqual(shown(blocked), shown(unknown));
  await block(false);
  check(await invite("member"), 200);
  const limited = await invite("stranger");
  check(limited, 429, "rate_limited");
  assert.equal(limited.headers["Retry-After"], "60");
  // The invite is hidden from the person who blocked, and a repeat tells the owner nothing.
  await block(true);
  assert.deepEqual(check(await h.get("/social/rooms/list", "member"), 200), []);
  for (const read of ["", "/memberships", "/eligibility"]) check(await h.get(path + read, "member"), 403, "unauthorized");
  check(await h.post(path + "/memberships/" + principal("member"), "member", { active: true }), 403, "unauthorized");
  check(await invite("member"), 200);
  await block(false);
  check(await h.post(path + "/memberships/" + principal("member"), "member", { active: true }), 200);
});

test("recorded domain denial retains retry timing without re-executing the key", async t => {
  const h = fixture(t, { domain: { accountMax: 3, roomMax: 1, requestMax: 1 } });
  await h.profile("owner");
  const room = await h.group();
  const path = roomPath(room) + "/messages/send";
  check(await h.post(path, "owner", { text: "Synthetic first" }), 200);
  const key = ["synthetic-domain-budget-replay"];
  h.advanceBody(5);
  const limited = await h.post(path, "owner", { text: "Synthetic queued" }, key);
  check(limited, 429, "rate_limited");
  assert.equal(limited.headers["Retry-After"], "55");
  h.advance(10);
  const replay = await h.post(path, "rotated", { text: "Synthetic queued" }, key);
  check(replay, 429, "rate_limited");
  assert.equal(replay.headers["Retry-After"], "45");
  h.advance(45);
  const expired = await h.post(path, "rotated", { text: "Synthetic queued" }, key);
  check(expired, 429, "rate_limited");
  assert.equal(expired.headers["Retry-After"], "1");
  check(await h.post(path, "rotated", { text: "Synthetic queued" }), 200);
});

test("all social writes use principal route windows", async t => {
  const h = fixture(t);
  // An incomplete ordinary request is sufficient to verify quota selection:
  // no domain state, idempotency reservation, or load generation is required.
  for (const route of [...SOCIAL_ROUTES, ...MESSAGING_ROUTES].filter(route => route.method === "POST")) {
    assert.equal(route.socialScope, "read+social-write", route.path);
    assert.equal(route.idempotencyRequired, true, route.path);
    const path = (suffix: string) => route.path.replace(/:[a-zA-Z]+/g, "synthetic-" + suffix);
    const { max, windowSeconds } = route.rateLimit;
    const expected = (response: Reply, remaining: number, resetAt: number) => {
      check(response, 400, "bad_request");
      assert.equal(response.headers["RateLimit-Limit"], String(max), route.path);
      assert.equal(response.headers["RateLimit-Remaining"], String(remaining), route.path);
      assert.equal(response.headers["RateLimit-Reset"], String(resetAt), route.path);
    };
    expected(await h.post(path("first"), "owner", undefined), max - 1, NOW + windowSeconds);
    expected(await h.post(path("second"), "rotated", undefined), max - 2, NOW + windowSeconds);
    expected(await h.post(path("first"), "member", undefined), max - 1, NOW + windowSeconds);
  }
});

test("messaging rechecks current host binding after body input before effects", async t => {
  const h = fixture(t);
  const pending = h.post("/social/rooms/create", "owner", { kind: "group", title: "Synthetic room" });
  h.bindings.set("synthetic-credential-owner", { principalId: principal("owner"), canWrite: false, roles: [], chatProjects: [] });
  check(await pending, 403, "unauthorized");
  assert.deepEqual(check(await h.get("/social/rooms/list", "owner"), 200), []);
});

test("gated room HTTP compliance refuses eligibility publication and receipt replays, not group reads or withdrawal", async t => {
  const priorProfile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (priorProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = priorProfile; });
  for (const profile of ["devnet", "localnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = "test";
    const h = fixture(t, { domain: { ports: { subscription: principalId => ({
      kind: "subscription-status", principalId, observation: { state: "observed", status: "subscribed", observedAt: NOW, evidenceReference: "synthetic-tier-evidence" },
    }) } } });
    await h.profile("owner");
    await h.profile("member");
    const input = { kind: "tier-gated", title: "Tier fixture", projectId: "synthetic-project" };
    const create = () => h.post("/social/rooms/create", "owner", input, ["synthetic-gate-create"]);
    const id = recorded(await create());
    const path = roomPath(id);
    const invite = () => h.post(path + "/memberships/" + principal("member"), "owner", { active: true }, ["synthetic-gate-invite"]);
    check(await invite(), 200);
    check(await h.post(path + "/memberships/" + principal("member"), "member", { active: true }), 200);
    const send = () => h.post(path + "/messages/send", "member", { text: "Synthetic tier content" }, ["synthetic-gated-send"]);
    const messageId = recorded(await send());
    const message = path + "/messages/" + messageId;
    const unrestricted = roomPath(await h.group());
    process.env.BARK_FRONTIER_PROFILE = profile;
    check(await create(), 501, "compliance-pending");
    check(await invite(), 501, "compliance-pending");
    check(await send(), 501, "compliance-pending");
    check(await h.post(message + "/edit", "member", { text: "Synthetic revised content" }), 501, "compliance-pending");
    check(await h.post(message + "/edit", "member", { restoreRevision: 1 }), 501, "compliance-pending");
    check(await h.post(message + "/deletion", "member", { deleted: false }), 501, "compliance-pending");
    for (const suffix of ["/eligibility", "/messages", "/events"])
      check(await h.get(path + suffix, "member"), 501, "compliance-pending");
    check(await h.post(message + "/deletion", "member", { deleted: true }), 200);
    check(await h.post(path + "/memberships/" + principal("member"), "member", { active: false }), 200);
    check(await h.get(unrestricted + "/messages", "owner"), 200);
  }
});
