import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import type { ApiError, HelpContentDto, HelpContentRevisionDto, HelpContentListDto, HelpContentEditorialListDto, HelpContentSearchDto } from "@bark/api";
import { hashKey, KeyStore, type Scope } from "@bark/auth";
import { HelpContentStore, type HelpContentActor } from "@bark/community";
import { FileEventStore } from "@bark/runner";
import { createServer, type HelpContentOptions } from "../src/index.js";

const actors = ["reader", "author", "author-alias", "other-author", "reviewer", "self-reviewer", "unbound", "trade", "admin"] as const;
type Actor = typeof actors[number];
const credential = (actor: Actor) => "bk_synthetic-help-fixture-" + actor;
const credentialId = (actor: Actor) => "synthetic-help-key-" + actor;
const now = 1_800_000_000;
const base = "/v1/help-content";
const locale = "?locale=en";
const slug = "synthetic-discovery";
const item = base + "/" + slug;
const fixture = { synthetic: true, input: { slug, locale: "en", kind: "article", title: "Discovery guide", body: "Review observed discovery data." } } as const;
const next = (expectedVersion: number) => ({ locale: "en", expectedVersion });

interface Reply<T = unknown> { status: number; headers: Record<string, string>; body: T }
function call<T = unknown>(server: Server, path: string, actor?: Actor, options: {
  method?: "GET" | "POST"; body?: unknown; raw?: string; beforeBody?: () => void; headers?: Record<string, string[]>
} = {}): Promise<Reply<T>> {
  const headersDistinct: Record<string, string[]> = {
    ...(actor === undefined ? {} : { authorization: ["Bearer " + credential(actor)] }), ...options.headers,
  };
  const headers = Object.fromEntries(Object.entries(headersDistinct).map(([name, values]) => [name, values.join(", ")]));
  const data = async function* () {
    options.beforeBody?.();
    if (options.raw !== undefined) yield Buffer.from(options.raw);
    else if (options.body !== undefined) yield Buffer.from(JSON.stringify(options.body));
  };
  const req = Object.assign(Readable.from(data()), {
    method: options.method ?? "GET", url: path, headers, headersDistinct, synthetic: true,
  });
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
function setup(t: TestContext, enabled = true) {
  const keys = new KeyStore(actors.map(actor => ({
    id: credentialId(actor), prefix: "synthetic", hash: hashKey(credential(actor)),
    scopes: [actor === "trade" ? "trade" : actor === "admin" ? "admin" : "read"] satisfies Scope[],
    label: "synthetic help fixture", createdAt: now, expiresAt: null,
  })));
  const dir = mkdtempSync(join(tmpdir(), "bark-help-content-http-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const backend = new HelpContentStore();
  const bindings = new Map<string, HelpContentActor>([
    [credentialId("reader"), { id: "synthetic-reader", role: "reader" }],
    [credentialId("author"), { id: "synthetic-author", role: "author" }],
    [credentialId("author-alias"), { id: "synthetic-author", role: "author" }],
    [credentialId("other-author"), { id: "synthetic-other-author", role: "author" }],
    [credentialId("reviewer"), { id: "synthetic-independent-reviewer", role: "reviewer" }],
    [credentialId("self-reviewer"), { id: "synthetic-author", role: "reviewer" }],
  ]);
  const helpContent: HelpContentOptions = {
    synthetic: true, backend, bind: id => bindings.get(id) ?? null,
  };
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")), keys, now: () => now, logger: { log() {} },
    ...(enabled ? { helpContent } : {}),
  });
  const get = <T = unknown>(path: string, actor?: Actor, options?: Parameters<typeof call>[3]) => call<T>(server, path, actor, options);
  const post = <T = unknown>(path: string, actor: Actor, body?: unknown, beforeBody?: () => void) =>
    call<T>(server, path, actor, { method: "POST", body, ...(beforeBody ? { beforeBody } : {}) });
  return { get, post, bindings, backend };
}
function expectedError(reply: Reply, status: number, code: ApiError["error"]["code"]) {
  assert.equal(reply.status, status, JSON.stringify(reply.body));
  assert.equal(reply.headers["cache-control"], "no-store");
  assert.equal(reply.headers["referrer-policy"], "no-referrer");
  assert.equal(reply.headers["WWW-Authenticate"], status === 401 ? "Bearer" : undefined);
  assert.equal((reply.body as ApiError).error.code, code);
}
function ok<T>(reply: Reply<T>): T {
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  assert.equal(reply.headers["cache-control"], "no-store");
  assert.equal(reply.headers["referrer-policy"], "no-referrer");
  return reply.body;
}

test("help content HTTP is default-off and requires exact read scope", async t => {
  const h = setup(t, false);
  for (const path of [base + locale, base + "/search" + locale + "&q=discovery", item + locale, base + "/editor" + locale]) {
    expectedError(await h.get(path, "reader"), 501, "not_implemented");
    expectedError(await h.get(path), 401, "unauthorized");
    expectedError(await h.get(path, "trade"), 403, "unauthorized");
    expectedError(await h.get(path, "admin"), 403, "unauthorized");
  }
  expectedError(await h.post(base + "/create", "author", fixture.input), 501, "not_implemented");
});

test("help content HTTP enforces role, closed input, and current grant after body", async t => {
  const h = setup(t);
  expectedError(await h.get(base + locale, "unbound"), 403, "unauthorized");
  expectedError(await h.get(base + "/editor" + locale, "reader"), 403, "unauthorized");
  expectedError(await h.post(base + "/create", "reader", fixture.input), 403, "unauthorized");
  expectedError(await h.post(base + "/create", "reviewer", fixture.input), 403, "unauthorized");
  expectedError(await h.post(base + "/create", "author"), 400, "bad_request");
  for (const path of [base, base + "?locale=EN", base + "?locale=en&locale=en", base + locale + "&q=all",
    base + "?locale=%FF", base + "/search" + locale, base + "/search" + locale + "&q=---",
    base + "/%0A" + locale, base + "/%FF" + locale]) {
    expectedError(await h.get(path, "reader"), 400, "bad_request");
  }
  expectedError(await h.get(base + locale, "reader", { body: { synthetic: true } }), 400, "bad_request");
  expectedError(await h.get(base + locale, "reader", { headers: { "idempotency-key": ["synthetic-attempt"] } }), 400, "bad_request");
  expectedError(await h.get(base + locale, "reader", { headers: { authorization: ["Bearer " + credential("reader"), "Bearer " + credential("author")] } }), 401, "unauthorized");
  for (const input of [
    { ...fixture.input, role: "reviewer" },
    { ...fixture.input, reviewerId: "synthetic-spoof" },
    { ...fixture.input, slug: "search" },
    { ...fixture.input, body: "<b>unsafe</b>" },
    { ...fixture.input, body: "[unsafe](https://example.invalid/)" },
    { ...fixture.input, locale: "en-us" },
  ]) expectedError(await h.post(base + "/create", "author", input), 400, "bad_request");
  expectedError(await h.get(base + "/create", "author", { method: "POST", raw: JSON.stringify(fixture.input).replace('"locale":', '"locale":"en","locale":') }), 400, "bad_request");
  expectedError(await h.post(base + "/create", "author", fixture.input,
    () => { h.bindings.set(credentialId("author"), { id: "synthetic-author", role: "reader" }); }), 403, "unauthorized");
  assert.deepEqual(ok(await h.get<HelpContentEditorialListDto>(base + "/editor" + locale, "reviewer")).items, []);
});

test("help content HTTP separates editorial and published revisions, search and locale", async t => {
  const h = setup(t);
  const draft = ok(await h.post<HelpContentRevisionDto>(base + "/create", "author", fixture.input));
  assert.deepEqual(draft, { ...fixture.input, synthetic: true, version: 1, status: "draft", authorId: "synthetic-author", reviewerId: null });
  const translated = { ...fixture.input, locale: "sv", title: "Discovery guide SV" };
  ok(await h.post(base + "/create", "author", translated));
  for (const actor of ["reader", "author", "reviewer"] as const) {
    expectedError(await h.get(item + locale, actor), 404, "not_found");
    assert.deepEqual(ok(await h.get<HelpContentListDto>(base + locale, actor)).items, []);
    assert.deepEqual(ok(await h.get<HelpContentSearchDto>(base + "/search" + locale + "&q=discovery", actor)).items, []);
  }
  assert.deepEqual(ok(await h.get<HelpContentEditorialListDto>(base + "/editor" + locale, "other-author")).items, []);
  expectedError(await h.get(base + "/editor/" + slug + locale, "reader"), 403, "unauthorized");
  assert.deepEqual(ok(await h.get<HelpContentEditorialListDto>(base + "/editor" + locale, "author")).items, [draft]);
  expectedError(await h.post(item + "/publish", "reviewer", next(1)), 409, "idempotency-conflict");
  const review = ok(await h.post<HelpContentRevisionDto>(item + "/review", "author", next(1)));
  assert.equal(review.status, "review");
  assert.equal(review.version, 2);
  expectedError(await h.post(item + "/publish", "author", next(2)), 403, "unauthorized");
  expectedError(await h.post(item + "/publish", "self-reviewer", next(2)), 403, "unauthorized");
  expectedError(await h.post(item + "/publish", "reviewer", next(1)), 409, "idempotency-conflict");
  const published = ok(await h.post<HelpContentRevisionDto>(item + "/publish", "reviewer", next(2)));
  assert.equal(published.status, "published");
  assert.equal(published.version, 3);
  assert.equal(published.reviewerId, "synthetic-independent-reviewer");
  const expected: HelpContentDto = { ...fixture.input, synthetic: true, version: 3, status: "published" };
  for (const actor of ["reader", "author", "reviewer", "other-author"] as const) {
    assert.deepEqual(ok(await h.get<HelpContentDto>(item + locale, actor)), expected);
    assert.deepEqual(ok(await h.get<HelpContentListDto>(base + locale, actor)).items, [expected]);
    const found = ok(await h.get<HelpContentSearchDto>(base + "/search" + locale + "&q=observed", actor));
    assert.deepEqual(found.items, [expected]);
    assert.equal(found.total, 1);
    assert.deepEqual(found.suggestions, [expected.title]);
    assert.equal(found.synthetic, true);
  }
  assert.deepEqual(ok(await h.get<HelpContentEditorialListDto>(base + "/editor" + locale, "other-author")).items, []);
  expectedError(await h.get(item + "?locale=sv", "reader"), 404, "not_found");
  const foreign = ok(await h.get<HelpContentSearchDto>(base + "/search?locale=sv&q=discovery", "reader"));
  assert.equal(foreign.total, 0);
  assert.deepEqual(foreign.suggestions, []);
  const history = ok(await h.get<HelpContentEditorialListDto>(base + "/editor/" + slug + locale, "reviewer"));
  assert.deepEqual(history.items, [draft, review, published]);
});

test("help HTTP: withdrawal and stale version conflicts", async t => {
  const h = setup(t);
  ok(await h.post(base + "/create", "author", fixture.input));
  ok(await h.post(item + "/review", "author", next(1)));
  ok(await h.post(item + "/publish", "reviewer", next(2)));
  const edit = { ...next(3), title: "Revised guide", body: "Review current observations." };
  expectedError(await h.post(item + "/update", "author", { ...edit, expectedVersion: 2 }), 409, "idempotency-conflict");
  expectedError(await h.post(item + "/update", "author", { ...edit, expectedVersion: 3.5 }), 400, "bad_request");
  const revised = ok(await h.post<HelpContentRevisionDto>(item + "/update", "author", edit));
  assert.equal(revised.version, 4);
  assert.equal(revised.status, "draft");
  assert.equal(revised.reviewerId, null);
  expectedError(await h.get(item + locale, "reader"), 404, "not_found");
  const found = ok(await h.get<HelpContentSearchDto>(base + "/search" + locale + "&q=discovery", "reader"));
  assert.equal(found.total, 0);
  assert.deepEqual(found.suggestions, []);
  expectedError(await h.post(item + "/delete", "author", next(3)), 409, "idempotency-conflict");
  assert.deepEqual(ok(await h.post(item + "/delete", "author", next(4))),
    { synthetic: true, deleted: true, slug, locale: "en", version: 4 });
  expectedError(await h.post(base + "/create", "author", fixture.input), 409, "idempotency-conflict");
  expectedError(await h.get(item + locale, "reader"), 404, "not_found");
  assert.deepEqual(ok(await h.get<HelpContentEditorialListDto>(base + "/editor" + locale, "author")).items, []);
  assert.equal(ok(await h.get<HelpContentEditorialListDto>(base + "/editor/" + slug + locale, "author")).items.length, 4);
});

test("help content HTTP refuses all non-test operations and retained publication reads", async t => {
  const h = setup(t);
  ok(await h.post(base + "/create", "author", fixture.input));
  ok(await h.post(item + "/review", "author", next(1)));
  ok(await h.post(item + "/publish", "reviewer", next(2)));
  const saved = process.env.BARK_FRONTIER_PROFILE;
  try {
    for (const profile of ["localnet", "devnet", "production", "unexpected"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      for (const path of [base + locale, item + locale, base + "/search" + locale + "&q=discovery",
        base + "/editor" + locale, base + "/editor/" + slug + locale])
        expectedError(await h.get(path, "reviewer"), 501, "compliance-pending");
      expectedError(await h.post(base + "/create", "author", { ...fixture.input, slug: "other-guide" }), 501, "compliance-pending");
      for (const action of ["review", "delete", "update"] as const)
        expectedError(await h.post(item + "/" + action, "author", action === "update"
          ? { ...next(3), title: "Draft", body: "Updated guide." } : next(3)), 501, "compliance-pending");
      expectedError(await h.post(item + "/publish", "reviewer", next(3)), 501, "compliance-pending");
    }
  } finally {
    if (saved === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = saved;
  }
  assert.equal(ok(await h.get<HelpContentDto>(item + locale, "reader")).version, 3);
});

test("help content quotas are shared across author credentials", async t => {
  const h = setup(t);
  for (let i = 0; i < 20; i++) {
    const result = await h.post(base + "/create", i % 2 === 0 ? "author" : "author-alias", { ...fixture.input, slug: "guide-" + i });
    ok(result);
  }
  expectedError(await h.post(base + "/create", "author-alias", { ...fixture.input, slug: "guide-extra" }), 429, "rate_limited");
  ok(await h.post(base + "/create", "other-author", { ...fixture.input, slug: "guide-other" }));
});

// TODO(frontier: F14): qualified editorial identity, retention and authorized publication.
test.todo("qualified help publication and editorial authority");
