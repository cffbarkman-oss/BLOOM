import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import type { Server } from "node:http";
import type { ApiError, SearchPage } from "@bark/api";
import { KeyStore, hashKey, type Scope } from "@bark/auth";
import { SearchIndex, RANKING_VERSION, type SearchDocument } from "@bark/search";
import { FileEventStore } from "@bark/runner";
import { createServer } from "../src/server.js";
import type { SearchOptions } from "../src/routes/search/http.js";

const now = 1_800_000_000;
const path = "/v1/search";
const viewer = "synthetic-search-viewer";
const other = "synthetic-other-viewer";
const owner = "synthetic-project-owner";
const actors = ["reader", "rotation", "other", "trade", "admin", "unbound"] as const;
type Actor = typeof actors[number];
const credential = (actor: Actor) => "bk_synthetic-search-fixture-" + actor;
const credentialId = (actor: Actor) => "synthetic-search-credential-" + actor;

interface Reply<T> { status: number; headers: Record<string, string>; body: T }

/** Exercise the actual server listener, with in-memory streams and no sockets. */
function call<T = unknown>(server: Server, method: "GET" | "POST", url: string, actor?: Actor,
  body?: string, extra?: Record<string, string[]>): Promise<Reply<T>> {
  const headersDistinct: Record<string, string[]> = {
    ...(actor === undefined ? {} : { authorization: ["Bearer " + credential(actor)] }), ...extra,
  };
  const headers = Object.fromEntries(Object.entries(headersDistinct).map(([name, values]) => [name, values.join(", ")]));
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(body)]), {
    method, url, headers, headersDistinct, synthetic: true,
  });
  return new Promise((resolve, reject) => {
    let status = 0;
    let responseHeaders: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number, values: Record<string, string>) {
        status = code;
        responseHeaders = values;
        res.headersSent = true;
      },
      end(payload: string) {
        res.emit("finish");
        res.emit("close");
        resolve({ status, headers: responseHeaders, body: JSON.parse(payload) as T });
      },
      destroy() { reject(new Error("synthetic response closed")); },
    });
    server.emit("request", req, res);
  });
}


function setup(t: TestContext) {
  const backend = new SearchIndex();
  const doc: SearchDocument = {
    synthetic: true, kind: "project", id: "synthetic-aurora-project", title: "Aurora", ticker: "AUR",
    text: "Synthetic searchable text", address: null, ownerId: owner,
    visibility: "public", state: "visible", observedAt: now, barkLaunched: true, verifiedProject: true,
  };
  backend.upsert(doc);
  backend.upsert({ ...doc, kind: "token", id: "synthetic-aurora-token", title: "Aurora token", verifiedProject: null });
  let allow = true;
  const keys = new KeyStore(actors.map(actor => ({
    id: credentialId(actor), hash: hashKey(credential(actor)), prefix: "synthetic",
    scopes: [actor === "trade" ? "trade" : actor === "admin" ? "admin" : "read"] satisfies Scope[],
    label: "synthetic in-process fixture", createdAt: now, expiresAt: null,
  })));
  const options: SearchOptions = {
    synthetic: true, backend, bind(id) {
      if (id === credentialId("unbound")) return null;
      const viewerId = id === credentialId("other") ? other : viewer;
      return { viewerId, canView: item => item.visibility === "public" &&
        (viewerId === other || (allow && item.ownerId === owner)) };
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "bark-search-http-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const logs: string[] = [];
  const create = (search: SearchOptions | undefined) => createServer({
    store, now: () => now, keys, logger: { log(...args) { logs.push(JSON.stringify(args)); } },
    ...(search === undefined ? {} : { search }),
  });
  return { synthetic: true, backend, options, create, doc, logs, block: () => { allow = false; } };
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

function read(server: Server, actor: Actor, suffix = "?q=AUR") {
  return call<SearchPage>(server, "GET", path + suffix, actor);
}

test("search requires exact read, a current bound viewer and synthetic configuration", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  for (const actor of ["trade", "admin", "unbound"] as const) {
    assertError(await read(server, actor), 403, "unauthorized");
  }
  assertError(await call(server, "GET", path + "?q=AUR"), 401, "unauthorized");
  assertError(await call(server, "GET", path + "?q=AUR", "reader", undefined, {
    authorization: ["Bearer " + credential("reader"), "Bearer " + credential("other")],
  }), 401, "unauthorized");
  assertError(await read(h.create(undefined), "reader"), 501, "not_implemented");
  assertError(await read(h.create({ ...h.options, synthetic: false as unknown as true }), "reader"), 501, "not_implemented");
  assert.equal((await read(server, "reader")).status, 200);
});

test("search pages bind current visibility to a viewer and exact query", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const first = await read(server, "reader", "?q=AUR&limit=1");
  assert.equal(first.status, 200);
  assert.equal(first.headers["cache-control"], "no-store");
  assert.equal(first.headers["referrer-policy"], "no-referrer");
  assert.equal(first.body.synthetic, true);
  assert.equal(first.body.rankingVersion, RANKING_VERSION);
  assert.equal(first.body.total, 2);
  assert.equal(first.body.items[0]?.subjectId, h.doc.id);
  assert.ok(first.body.items[0]?.components.verifiedMatch);
  assert.ok(first.body.nextCursor);
  const suffix = "&limit=1&cursor=" + encodeURIComponent(first.body.nextCursor);
  const second = await read(server, "rotation", "?q=AUR" + suffix);
  assert.equal(second.status, 200);
  assert.equal(second.body.total, 2);
  assert.equal(second.body.items[0]?.kind, "token");
  assert.equal(second.body.items[0]?.label, "similar name");
  assert.equal(second.body.nextCursor, undefined);
  assertError(await read(server, "other", "?q=AUR" + suffix), 400, "invalid_cursor");
  assertError(await read(server, "reader", "?q=Aurora" + suffix), 400, "invalid_cursor");
  // A stale page cannot grant access after blocks or moderation.
  h.block();
  const blocked = await read(server, "reader", "?q=AUR" + suffix);
  assert.equal(blocked.status, 200);
  assert.deepEqual(blocked.body, { synthetic: true, rankingVersion: RANKING_VERSION, items: [], total: 0, suggestions: [] });
});

test("invisible matches cannot alter visible search pages, totals or suggestions", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const baseline = await read(server, "reader");
  for (const [name, state, visibility, ownerId] of [
    ["hidden", "hidden", "public", owner], ["removed", "removed", "public", owner],
    ["private", "visible", "private", viewer], ["blocked", "visible", "public", "synthetic-blocked-owner"],
    ["unknown", "unknown", "public", owner],
  ] as const) {
    h.backend.upsert({ ...h.doc, id: "synthetic-" + name, title: "Aurora " + name, state, visibility, ownerId });
    assert.deepEqual((await read(server, "reader")).body, baseline.body, name);
  }
  assert.equal(baseline.body.total, 2);
  assert.equal(baseline.body.items.length, 2);
  for (const item of baseline.body.items) {
    assert.deepEqual(Object.keys(item).sort(), ["address", "components", "id", "kind", "label", "subjectId", "ticker", "title"]);
    assert.deepEqual(Object.keys(item.components).sort(), ["barkLaunched", "exactAddress", "recency", "textMatch", "verifiedMatch"]);
  }
  assert.ok(!JSON.stringify(baseline.body).includes(owner));
  assert.ok(!JSON.stringify(baseline.body).includes("Synthetic searchable text"));
});

test("search query shape and diagnostic privacy", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  for (const suffix of ["", "?q=", "?q=%20", "?q=%E0%A4", "?q=AUR&q=other", "?q=AUR&limit=0",
    "?q=AUR&limit=201", "?q=AUR&limit=1&limit=2", "?q=AUR&viewerId=other", "?q=" + "x".repeat(257)]) {
    assertError(await read(server, "reader", suffix), 400, "bad_request");
  }
  assertError(await read(server, "reader", "?q=AUR&cursor=example&cursor=other"), 400, "invalid_cursor");
  assertError(await read(server, "reader", "?q=AUR&cursor=not-a-cursor"), 400, "invalid_cursor");
  assertError(await call(server, "GET", path + "?q=AUR", "reader", "{}"), 400, "bad_request");
  assertError(await call(server, "GET", path + "?q=AUR", "reader", undefined,
    { "idempotency-key": ["synthetic-unexpected-retry"] }), 400, "bad_request");
  const phrase = "synthetic-private-search-phrase";
  const available = await read(server, "reader", "?q=" + phrase);
  assert.equal(available.status, 200);
  assert.deepEqual(available.body.items, []);
  const malformed = await read(server, "reader", "?q=" + phrase + "&bad=1");
  assertError(malformed, 400, "bad_request");
  assert.ok(!JSON.stringify(malformed.body).includes(phrase));
  assert.ok(!JSON.stringify(available.body).includes(phrase));
  assert.ok(!h.logs.join("").includes(phrase));
});

test("search rebinds after transport reads and hides host diagnostics", async t => {
  const h = setup(t);
  const initial = h.options.bind(credentialId("reader"))!;
  for (const second of [null, { ...initial, viewerId: other }]) {
    let calls = 0;
    const server = h.create({ ...h.options, bind: () => calls++ === 0 ? initial : second });
    assertError(await read(server, "reader"), 403, "unauthorized");
    assert.equal(calls, 2);
  }
  const response = await read(h.create({ ...h.options, bind() { throw new Error("synthetic policy detail"); } }), "reader");
  assertError(response, 500, "internal");
  assert.ok(!JSON.stringify(response.body).includes("synthetic policy detail"));
  assert.ok(!h.logs.join("").includes("synthetic policy detail"));
});

// TODO(frontier: F14): Q05 discovery, real-purpose GET query processing, retention and logging policy.
test.todo("qualified real-purpose search discovery and query policy");

test("search HTTP compliance filters stale promotional candidates before counts, rankings and suggestions", async t => {
  const priorProfile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (priorProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = priorProfile; });
  process.env.BARK_FRONTIER_PROFILE = "test";
  const h = setup(t), server = h.create(h.options);
  h.backend.upsert({ ...h.doc, id: "synthetic-factual-token", kind: "token", barkLaunched: false, verifiedProject: null });
  assert.equal((await read(server, "reader")).body.total, 3);
  for (const profile of ["devnet", "localnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    // Capture the transport intersection independently of SearchIndex's own
    // guard, which also protects direct callers.
    let audienceChecked = false;
    const originalSearch = h.backend.search.bind(h.backend);
    h.backend.search = (query, audience) => {
      assert.equal(audience.canView(h.doc), false);
      audienceChecked = true;
      return originalSearch(query, audience);
    };
    const result = await read(server, "reader");
    h.backend.search = originalSearch;
    assert.equal(result.status, 200);
    assert.equal(audienceChecked, true);
    assert.equal(result.body.total, 1);
    assert.deepEqual(result.body.items.map(item => item.subjectId), ["synthetic-factual-token"]);
    assert.equal(result.body.items[0]?.label, null);
    assert.equal(result.body.nextCursor, undefined);
  }
});

test("a profile result carries its handle, leads its copies and leaves with its visibility", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const profile = { ...h.doc, kind: "profile", ticker: null, text: "", observedAt: null, barkLaunched: null, verifiedProject: null } as const;
  const holder: SearchDocument = { ...profile, id: "synthetic-z-owner", title: "Synthetic Juniper", handle: "cedar_wren" };
  h.backend.upsert({ ...profile, id: "synthetic-a-copy", title: "cedar_wren", handle: "cedar_wren_", text: "I am @cedar_wren" });
  h.backend.upsert({ ...profile, kind: "post", id: "synthetic-post", title: "cedar_wren", text: "cedar_wren" });
  const without = await read(server, "reader", "?q=%40Cedar_Wren");
  h.backend.upsert(holder);

  const first = await read(server, "reader", "?q=%40Cedar_Wren&limit=1");
  assert.equal(first.status, 200);
  assert.equal(first.body.total, 3);
  assert.deepEqual(first.body.items, [{
    id: "profile:synthetic-z-owner", kind: "profile", subjectId: "synthetic-z-owner", title: "Synthetic Juniper",
    handle: "cedar_wren", ticker: null, address: null, label: null,
    components: { verifiedMatch: false, exactAddress: false, textMatch: 3, recency: null, barkLaunched: null },
  }]);
  const rest = await read(server, "reader", "?q=%40Cedar_Wren&limit=5&cursor=" + encodeURIComponent(first.body.nextCursor!));
  assert.deepEqual(rest.body.items.map(item => [item.kind, item.handle, Object.hasOwn(item, "handle"), item.components.textMatch]),
    [["post", undefined, false, 2], ["profile", "cedar_wren_", true, 2]]);
  const projects = await read(server, "reader");
  assert.equal(projects.body.total, 2);
  assert.ok(projects.body.items.every(item => !Object.hasOwn(item, "handle")));

  // A private or hidden owner leaves no handle or count behind.
  for (const fields of [{ visibility: "private" }, { visibility: "unknown" }, { state: "hidden" }] as const) {
    h.backend.upsert({ ...holder, ...fields });
    for (const actor of ["reader", "other"] as const) {
      assert.deepEqual((await read(server, actor, "?q=%40Cedar_Wren")).body, without.body, actor);
    }
    h.backend.upsert(holder);
    assert.equal((await read(server, "other", "?q=cedar_wren")).body.items[0]?.handle, "cedar_wren");
  }
  h.block();
  assert.equal((await read(server, "reader", "?q=cedar_wren")).body.total, 0);
});
