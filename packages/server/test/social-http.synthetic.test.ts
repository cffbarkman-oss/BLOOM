import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import { KeyStore, hashKey, type ApiKey, type Scope } from "@bark/auth";
import { encodeCursor, type ApiError, type Page } from "@bark/api";
import {
  SocialBackend, socialFeedScope, type Profile, type Post,
} from "@bark/community";
import { FileEventStore } from "@bark/runner";
import { createServer } from "../src/server.js";
import { InMemoryIdempotencyStore, type IdempotencyStore } from "../src/routes/launchpad/idempotency.js";
import type { SocialOptions, SocialPrincipalBinding } from "../src/routes/social/http.js";

type Credential = "owner" | "rotated" | "follower" | "stranger" | "readonly" | "trade" | "unbound" | "moderator" | "reviewer";
type Reply = { status: number; headers: Record<string, string>; body: unknown };
const NOW = 1_700_000_000;
const token = (name: Credential) => "bk_synthetic-fixture-credential-" + name;
const principal = (name: Credential) => "synthetic-" + (name === "rotated" ? "owner" : name);

function fixture(t: TestContext, config: { configured?: boolean; idempotency?: IdempotencyStore; clock?: () => number; ownerExpiresAt?: number } = {}) {
  const names: Credential[] = ["owner", "rotated", "follower", "stranger", "readonly", "trade", "unbound", "moderator", "reviewer"];
  const records: ApiKey[] = names.map(name => {
    const scopes: Scope[] = name === "trade" ? ["trade", "admin"] :
      name === "readonly" ? ["read", "trade", "admin"] : ["read"];
    return {
      id: "synthetic-credential-" + name, hash: hashKey(token(name)), prefix: "synthetic",
      label: "synthetic test credential", scopes, createdAt: NOW, expiresAt: name === "owner" ? config.ownerExpiresAt ?? null : null,
    };
  });
  const bindings = new Map<string, SocialPrincipalBinding>();
  for (const name of names) {
    if (name === "unbound") continue;
    bindings.set("synthetic-credential-" + name, {
      principalId: principal(name), canWrite: name !== "readonly",
      roles: name === "moderator" ? [{ role: "bark-moderator" }] :
        name === "reviewer" ? [{ role: "independent-reviewer" }] : [],
    });
  }

  const clock = config.clock ?? (() => NOW);
  const backend = SocialBackend.memory(clock, { reviewers: { isAssigned: id => id === principal("reviewer") } });
  const social: SocialOptions = {
    bind: id => bindings.get(id) ?? null, backend,
    idempotency: config.idempotency ?? new InMemoryIdempotencyStore(),
  };
  const dir = mkdtempSync(join(tmpdir(), "bark-social-http-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")), now: clock,
    keys: new KeyStore(records), ...(config.configured === false ? {} : { social }),
  });

  let nextKey = 0;
  function request(method: "GET" | "POST", path: string, name: Credential | null, body?: unknown,
    keys: readonly string[] = ["synthetic-write-" + ++nextKey]): Promise<Reply> {
    // In-process transport only. No listener, socket, provider, real credential or network.
    const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    const authorization = name === null ? [] : ["Bearer " + token(name)];
    const req = Object.assign(stream, {
      method, url: path,
      headers: { authorization: authorization[0] }, headersDistinct: {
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
  const createProfile = (name: Credential, visibility: "private" | "public" = "public") =>
    request("POST", "/social/profile", name, {
      handle: name, displayName: "Synthetic " + name, bio: "Synthetic bio", privacy: { visibility },
    });
  const publish = (name: Credential, text: string, visibility: "public" | "followers" | "friends" | "private" = "public") =>
    request("POST", "/social/posts", name, {
      kind: "thesis", link: { kind: "asset", id: "synthetic-asset" }, text, visibility,
      evidenceReferences: ["synthetic-evidence"],
    });
  return { synthetic: true, request, createProfile, publish, backend, bindings };
}

function check(response: Reply, status: number, code?: string) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.equal(response.headers["cache-control"], "no-store");
  assert.ok(typeof response.headers["RateLimit-Remaining"] === "string");
  if (code !== undefined) {
    assert.equal((response.body as ApiError).error.code, code);
    assert.deepEqual(Object.keys(response.body as object), ["error"]);
  }
}

function recorded(response: Reply): string {
  check(response, 200);
  assert.deepEqual(Object.keys(response.body as object).sort(), ["id", "recorded"]);
  assert.equal((response.body as { recorded: true }).recorded, true);
  const id = (response.body as { id?: string }).id;
  assert.ok(id);
  return id;
}

test("social HTTP denies absent credentials, missing read scope and missing explicit host grants", async t => {
  const h = fixture(t);
  for (const name of [null, "trade", "unbound"] as const) {
    const status = name === null ? 401 : 403;
    const response = await h.request("GET", "/social/profiles/synthetic-owner", name);
    check(response, status, "unauthorized");
    assert.equal(response.headers["WWW-Authenticate"], status === 401 ? "Bearer" : undefined);
  }
  check(await h.createProfile("readonly"), 403, "unauthorized");
  check(await h.request("POST", "/social/profile", "owner", {
    handle: "owner", displayName: "Synthetic name", bio: "Bio",
  }, []), 400, "bad_request");
  check(await h.request("POST", "/social/profile", "owner", {
    handle: "owner", displayName: "Synthetic name", bio: "Bio",
  }, ["synthetic-a", "synthetic-b"]), 400, "bad_request");
  check(await h.createProfile("owner"), 200);
  check(await h.request("GET", "/social/profiles/synthetic-owner", "readonly"), 200);
});

test("unconfigured social routes explicitly return unavailable rather than empty content", async t => {
  const h = fixture(t, { configured: false });
  check(await h.request("GET", "/social/feed/home", null), 401, "unauthorized");
  check(await h.request("GET", "/social/feed/home", "owner"), 501, "not_implemented");
  check(await h.request("POST", "/social/profile", "owner", {
    handle: "owner", displayName: "Owner", bio: "",
  }, []), 400, "bad_request");
  check(await h.createProfile("owner"), 501, "not_implemented");
});

test("bound principal budgets and verified unbound credential budgets are separate subjects", async t => {
  const h = fixture(t);
  // Subject identifiers are host-defined strings, not necessarily disjoint labels.
  h.bindings.set("synthetic-credential-owner", {
    principalId: "synthetic-credential-unbound", canWrite: true, roles: [],
  });
  const body = { handle: "owner", displayName: "Synthetic", bio: "" };
  const unbound = await h.request("POST", "/social/profile", "unbound", body);
  check(unbound, 403, "unauthorized");
  const bound = await h.request("POST", "/social/profile", "owner", body);
  check(bound, 200);
  assert.equal(bound.headers["RateLimit-Limit"], unbound.headers["RateLimit-Limit"]);
  assert.equal(bound.headers["RateLimit-Remaining"], unbound.headers["RateLimit-Remaining"]);
});

test("HTTP profile privacy and per-wallet opt-in are read from current viewer-filtered state", async t => {
  const h = fixture(t);
  check(await h.createProfile("owner", "private"), 200);
  check(await h.createProfile("follower"), 200);
  const privateProfile = await h.request("GET", "/social/profiles/synthetic-owner", "follower");
  check(privateProfile, 404, "not_found");
  const absentProfile = await h.request("GET", "/social/profiles/synthetic-absent", "follower");
  check(absentProfile, 404, "not_found");
  // Nothing about a profile should distinguish unavailable private data from
  // an absent record on this normal viewer-scoped read; request ids differ.
  const { code, message } = (privateProfile.body as ApiError).error;
  assert.deepEqual({ code, message }, {
    code: (absentProfile.body as ApiError).error.code,
    message: (absentProfile.body as ApiError).error.message,
  });
  check(await h.createProfile("owner"), 200);
  for (const [walletId, visible] of [["synthetic-hidden-wallet", false], ["synthetic-shown-wallet", true]] as const) {
    check(await h.request("POST", "/social/profile/wallet", "owner", { walletId, visible }), 200);
  }
  const profile = await h.request("GET", "/social/profiles/synthetic-owner", "follower");
  check(profile, 200);
  assert.deepEqual((profile.body as Profile).wallets, [{ walletId: "synthetic-shown-wallet", association: "user-statement" }]);
  assert.ok(!JSON.stringify(profile.body).includes("synthetic-hidden-wallet"));
  check(await h.request("POST", "/social/profile/wallet", "owner", {
    walletId: "synthetic-shown-wallet", visible: false,
  }), 200);
  const revokedProfile = await h.request("GET", "/social/profiles/synthetic-owner", "follower");
  check(revokedProfile, 200);
  assert.deepEqual(revokedProfile.body, { ...profile.body as Profile, wallets: [] });
});

test("HTTP feed pagination is viewer and list scoped; direct reads enforce follows, block and mute", async t => {
  const h = fixture(t);
  for (const name of ["owner", "follower", "stranger"] as const) check(await h.createProfile(name), 200);
  const older = recorded(await h.publish("owner", "Synthetic first thesis", "followers"));
  const newest = recorded(await h.publish("owner", "Synthetic latest thesis", "followers"));
  check(await h.request("GET", "/social/posts/" + older, "stranger"), 404, "not_found");
  check(await h.request("POST", "/social/follows/synthetic-owner", "follower", { enabled: true }), 200);

  const first = await h.request("GET", "/social/feed/home?limit=1", "follower");
  check(first, 200);
  const page = first.body as Page<Post>;
  assert.deepEqual(page.items.map(item => item.id), [newest]);
  assert.ok(page.nextCursor);
  const cursor = encodeURIComponent(page.nextCursor);
  recorded(await h.publish("owner", "Synthetic newer thesis", "followers"));
  const next = await h.request("GET", "/social/feed/home?limit=1&cursor=" + cursor, "follower");
  check(next, 200);
  assert.deepEqual((next.body as Page<Post>).items.map(item => item.id), [older]);
  check(await h.request("GET", "/social/feed/home?cursor=" + cursor, "stranger"), 400, "invalid_cursor");
  check(await h.request("GET", "/social/feed/asset/synthetic-asset?cursor=" + cursor, "follower"), 400, "invalid_cursor");
  const stale = encodeCursor("synthetic-missing", socialFeedScope(principal("follower"), "home"));
  const restarted = await h.request("GET", "/social/feed/home?limit=1&cursor=" + stale, "follower");
  check(restarted, 200);
  assert.equal((restarted.body as Page<Post>).items.length, 1);
  const asset = await h.request("GET", "/social/feed/asset/synthetic-asset", "follower");
  check(asset, 200);
  assert.equal((asset.body as Page<Post>).items.length, 3);
  const profileFeed = await h.request("GET", "/social/feed/profile/synthetic-owner", "follower");
  check(profileFeed, 200);
  assert.equal((profileFeed.body as Page<Post>).items.length, 3);

  check(await h.request("POST", "/social/preferences/synthetic-owner", "follower", { kind: "mute", enabled: true }), 200);
  assert.deepEqual((await h.request("GET", "/social/feed/home", "follower")).body, { items: [] });
  check(await h.request("GET", "/social/posts/" + newest, "follower"), 404, "not_found");
  check(await h.request("POST", "/social/preferences/synthetic-owner", "follower", { kind: "mute", enabled: false }), 200);
  check(await h.request("POST", "/social/preferences/synthetic-follower", "owner", { kind: "block", enabled: true }), 200);
  assert.deepEqual((await h.request("GET", "/social/feed/asset/synthetic-asset", "follower")).body, { items: [] });
  check(await h.request("GET", "/social/profiles/synthetic-owner", "follower"), 404, "not_found");
});

test("friendship HTTP requests remain pending until the recipient accepts and revoke removes access", async t => {
  const h = fixture(t);
  for (const name of ["owner", "follower"] as const) check(await h.createProfile(name), 200);
  const id = recorded(await h.publish("owner", "Only accepted friends", "friends"));
  check(await h.request("POST", "/social/friendships/synthetic-follower", "owner", { action: "request" }), 200);
  const relations = await h.request("GET", "/social/relations", "follower");
  check(relations, 200);
  assert.equal((relations.body as { friendships: { state: string }[] }).friendships[0]?.state, "pending");
  check(await h.request("GET", "/social/posts/" + id, "follower"), 404);
  check(await h.request("POST", "/social/friendships/synthetic-follower", "owner", { action: "accept" }), 403);
  check(await h.request("POST", "/social/friendships/synthetic-owner", "follower", { action: "accept" }), 200);
  check(await h.request("GET", "/social/posts/" + id, "follower"), 200);
  check(await h.request("POST", "/social/friendships/synthetic-owner", "follower", { action: "revoke" }), 200);
  check(await h.request("GET", "/social/posts/" + id, "follower"), 404);
});

test("HTTP mutation idempotency is stable through credential rotation and replays acknowledgements, not content", async t => {
  const h = fixture(t);
  check(await h.createProfile("owner"), 200);
  check(await h.createProfile("follower"), 200);
  const path = "/social/posts", keys = ["synthetic-post-request"];
  const input = {
    kind: "ruff", text: "Original synthetic body", link: { kind: "asset", id: "synthetic-asset" }, visibility: "public",
  };
  const first = await h.request("POST", path, "owner", input, keys);
  const id = recorded(first);
  check(await h.request("POST", "/social/posts/" + id + "/edit", "owner", {
    text: "Current synthetic private body", visibility: "private",
  }), 200);
  const replay = await h.request("POST", path, "rotated", input, keys);
  assert.deepEqual(replay.body, first.body);
  assert.ok(!JSON.stringify(replay.body).includes(input.text));
  check(await h.request("POST", path, "owner", { ...input, text: "Changed" }, keys), 409, "idempotency-conflict");
  check(await h.request("GET", "/social/posts/" + id, "follower"), 404, "not_found");
  const history = await h.request("GET", "/social/posts/" + id + "/history", "owner");
  check(history, 200);
  assert.equal((history.body as Post[]).length, 2);
  check(await h.request("GET", "/social/posts/" + id + "/history", "follower"), 403, "unauthorized");
});

test("HTTP completion failure keeps an uncertain mutation non-retriable", async t => {
  const store = new InMemoryIdempotencyStore();
  let completions = 0;
  const idempotency: IdempotencyStore = {
    begin: (key, hash) => store.begin(key, hash),
    complete(key, hash, response) {
      completions++;
      if (completions === 2) throw new Error("synthetic completion unavailable");
      store.complete(key, hash, response);
    },
  };
  const h = fixture(t, { idempotency });
  check(await h.createProfile("owner"), 200);
  const key = ["synthetic-completion"];
  const path = "/social/posts";
  const body = { kind: "ruff", link: { kind: "asset", id: "synthetic-asset" }, text: "Synthetic" };
  check(await h.request("POST", path, "owner", body, key), 409, "reconciliation-required");
  check(await h.request("POST", path, "rotated", body, key), 409, "reconciliation-required");
  const feed = await h.request("GET", "/social/feed/profile/synthetic-owner", "owner");
  check(feed, 200);
  assert.equal((feed.body as Page<Post>).items.length, 1, "an ambiguous response must not cause a second post");
  assert.equal(completions, 2);
});

test("social HTTP consent is owner-only and revocation stays audited", async t => {
  const h = fixture(t);
  check(await h.createProfile("owner"), 200);
  check(await h.createProfile("follower"), 200);
  const id = recorded(await h.publish("owner", "Synthetic consent post"));
  const consent = "/social/posts/" + id + "/consent";
  check(await h.request("POST", consent, "follower", { granted: true }), 403);
  check(await h.request("GET", consent + "s", "follower"), 403);
  check(await h.request("POST", consent, "owner", { granted: true }), 200);
  check(await h.request("POST", consent, "owner", { granted: false }), 200);
  const read = await h.request("GET", consent + "s", "owner");
  check(read, 200);
  const body = read.body as { current: { granted: boolean }; history: { granted: boolean }[] };
  assert.equal(body.current.granted, false);
  assert.deepEqual(body.history.map(row => row.granted), [true, false]);
});

test("social moderation routes reuse trusted host roles and independent appeal assignment", async t => {
  const h = fixture(t);
  for (const name of ["owner", "follower"] as const) check(await h.createProfile(name), 200);
  const id = recorded(await h.publish("owner", "Synthetic visible thesis"));
  const action = { target: { kind: "post", id }, action: "hide", ground: "spam", reason: "Synthetic moderation reason" };
  check(await h.request("POST", "/social/moderation/actions", "follower", action), 403);
  check(await h.request("GET", "/social/posts/" + id, "follower"), 200);
  const actionId = recorded(await h.request("POST", "/social/moderation/actions", "moderator", action));
  check(await h.request("GET", "/social/posts/" + id, "follower"), 404, "not_found");
  const affected = await h.request("GET", "/social/moderation", "owner");
  check(affected, 200);
  assert.equal((affected.body as unknown[]).length, 1);
  const appealId = recorded(await h.request("POST", "/social/moderation/" + actionId + "/appeal", "owner", { reason: "Synthetic appeal" }));
  const appeals = await h.request("GET", "/social/appeals", "owner");
  assert.equal((appeals.body as unknown[]).length, 1);
  check(await h.request("GET", "/social/appeals/" + appealId, "follower"), 403);
  check(await h.request("GET", "/social/appeals/" + appealId, "reviewer"), 200);
  const decision = { outcome: "overturned", reason: "Synthetic independent decision" };
  check(await h.request("POST", "/social/appeals/" + appealId + "/decision", "moderator", decision), 403);
  check(await h.request("POST", "/social/appeals/" + appealId + "/decision", "reviewer", decision), 200);
  check(await h.request("GET", "/social/posts/" + id, "follower"), 200);
  const another = recorded(await h.request("POST", "/social/moderation/actions", "moderator", action));
  check(await h.request("POST", "/social/moderation/" + another + "/reversal", "moderator", { reason: "Synthetic reversal" }), 200);
  check(await h.request("GET", "/social/posts/" + id, "follower"), 200);
});

test("social HTTP rejects undeclared DTO fields, malformed cursors and unsafe markup without reflecting input", async t => {
  const h = fixture(t);
  check(await h.createProfile("owner"), 200);
  const unexpected = await h.request("POST", "/social/profile", "owner", {
    handle: "owner", displayName: "Synthetic owner", bio: "Bio", principalId: "synthetic-other-principal",
  });
  check(unexpected, 400, "bad_request");
  assert.ok(!JSON.stringify(unexpected.body).includes("synthetic-other-principal"));
  check(await h.request("POST", "/social/profile", "owner", {
    handle: "owner", displayName: "Synthetic owner", bio: "<invalid synthetic markup>",
  }), 400, "bad_request");
  check(await h.request("GET", "/social/feed/home?limit=1&limit=2", "owner"), 400, "bad_request");
  check(await h.request("GET", "/social/feed/home?cursor=not-a-cursor", "owner"), 400, "invalid_cursor");
  check(await h.request("GET", "/social/feed/home?cursor=a&cursor=b", "owner"), 400, "invalid_cursor");
  check(await h.request("GET", "/social/posts/%FF", "owner"), 400, "bad_request");
  check(await h.request("GET", "/social/feed/home", "owner", {}), 400, "bad_request");
});

test("current host binding is checked again after awaiting request input", async t => {
  const h = fixture(t);
  const pending = h.createProfile("owner");
  h.bindings.set("synthetic-credential-owner", { principalId: principal("owner"), canWrite: false, roles: [] });
  check(await pending, 403, "unauthorized");
  check(await h.request("GET", "/social/profiles/synthetic-owner", "owner"), 404, "not_found");
  await t.test("an API key that expires while the body is awaited is refused on the current clock", keyExpiresDuringBody);
  await t.test("a non-expiring API key still writes when the clock advances during the body", keyOutlivesBody);
});

test("a persisted mutation replay may never return a historical private response", async t => {
  const idempotency: IdempotencyStore = {
    begin() { return { state: "completed", response: { status: 200, body: { recorded: true, bio: "Old private synthetic body" } } }; },
    complete() { assert.fail("a completed reservation must not mutate"); },
  };
  const h = fixture(t, { idempotency });
  const replay = await h.createProfile("owner");
  check(replay, 409, "reconciliation-required");
  assert.ok(!JSON.stringify(replay.body).includes("Old private synthetic body"));
  check(await h.request("GET", "/social/profiles/synthetic-owner", "owner"), 404, "not_found");
});

test("social HTTP compliance refuses publication, edit and receipt replay outside test profiles", async t => {
  const priorProfile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (priorProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = priorProfile; });
  for (const profile of ["devnet", "localnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = "test";
    const h = fixture(t);
    check(await h.createProfile("owner"), 200);
    check(await h.createProfile("follower"), 200);
    const profileBody = { handle: "owner", displayName: "Synthetic owner", bio: "Synthetic bio", privacy: { visibility: "public" } };
    const profileWrite = () => h.request("POST", "/social/profile", "owner", profileBody, ["synthetic-public-profile"]);
    const associationWrite = () => h.request("POST", "/social/profile/wallet", "owner", { walletId: "synthetic-wallet", visible: true }, ["synthetic-association"]);
    check(await profileWrite(), 200);
    check(await associationWrite(), 200);
    const body = { kind: "thesis", link: { kind: "asset", id: "synthetic-asset" }, text: "Synthetic publication", visibility: "public" };
    const publish = (key: string) => h.request("POST", "/social/posts", "owner", body, [key]);
    const id = recorded(await publish("synthetic-publish"));
    const edit = () => h.request("POST", "/social/posts/" + id + "/edit", "owner", { text: "Synthetic edit", visibility: "public" }, ["synthetic-edit"]);
    check(await edit(), 200);
    process.env.BARK_FRONTIER_PROFILE = profile;
    check(await publish("synthetic-publish"), 501, "compliance-pending");
    check(await publish("synthetic-new-publication"), 501, "compliance-pending");
    check(await edit(), 501, "compliance-pending");
    check(await profileWrite(), 501, "compliance-pending");
    check(await associationWrite(), 501, "compliance-pending");
    check(await h.request("GET", "/social/profiles/synthetic-owner", "follower"), 501, "compliance-pending");
    check(await h.request("GET", "/social/posts/" + id, "follower"), 501, "compliance-pending");
    for (const path of ["/social/feed/home", "/social/feed/asset/synthetic-asset", "/social/feed/profile/synthetic-owner"])
      check(await h.request("GET", path, "follower"), 501, "compliance-pending");
    check(await h.request("GET", "/social/profiles/synthetic-owner", "owner"), 200);
    check(await h.request("GET", "/social/posts/" + id, "owner"), 200);
    check(await h.request("GET", "/social/posts/" + id + "/history", "owner"), 200);
  }
});

/** The host clock is read again after the body await (finding server-api-014). */
async function keyExpiresDuringBody(t: TestContext) {
  let current = NOW;
  const h = fixture(t, { clock: () => current, ownerExpiresAt: NOW + 60 });
  for (const name of ["owner", "follower"] as const) check(await h.createProfile(name), 200);
  // The handler verifies synchronously at request start; the key expires
  // before the request body has been read.
  const pending = h.publish("owner", "Synthetic thesis sent before expiry");
  current = NOW + 60;
  const late = await pending;
  check(late, 401, "unauthorized");
  // Exactly what a key already expired at request start receives.
  const expired = await h.publish("owner", "Synthetic thesis sent after expiry");
  check(expired, 401, "unauthorized");
  const outcome = (reply: Reply) => ({ status: reply.status, challenge: reply.headers["WWW-Authenticate"],
    code: (reply.body as ApiError).error.code, message: (reply.body as ApiError).error.message });
  assert.deepEqual(outcome(late), outcome(expired));
  assert.equal(outcome(late).challenge, "Bearer");
  // No post was stored: the asset feed shows only a control post by a live key.
  const control = recorded(await h.publish("follower", "Synthetic control thesis"));
  const feed = await h.request("GET", "/social/feed/asset/synthetic-asset", "follower");
  check(feed, 200);
  assert.deepEqual((feed.body as Page<Post>).items.map(item => item.id), [control]);
}

async function keyOutlivesBody(t: TestContext) {
  let current = NOW;
  const h = fixture(t, { clock: () => current });
  check(await h.createProfile("owner"), 200);
  const pending = h.publish("owner", "Synthetic thesis across a slow upload");
  current = NOW + 3600;
  const id = recorded(await pending);
  check(await h.request("GET", "/social/posts/" + id, "owner"), 200);
}
