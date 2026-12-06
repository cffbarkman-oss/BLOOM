import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import type { ApiError, PrivacyBundleDto, PrivacyRequestDto } from "@bark/api";
import { hashKey, KeyStore, type Scope } from "@bark/auth";
import { PRIVACY_STORES, PrivacyRequests, type PrivacyStorePort } from "@bark/compliance";
import { FileEventStore } from "@bark/runner";
import { createServer } from "../src/server.js";
import type { PrivacyOptions, PrivacyPrincipalBinding } from "../src/routes/privacy/http.js";

const base = "/v1/privacy/requests";
const admin = "/v1/privacy/admin/requests";
const owner = "synthetic-rights-owner";
const other = "synthetic-rights-other";
const actors = ["owner", "rotated", "reader", "other", "reviewer", "runner", "trade", "ordinary-admin", "unbound"] as const;
type Actor = typeof actors[number];
const credential = (actor: Actor) => "bk_synthetic-rights-fixture-" + actor;
const credentialId = (actor: Actor) => "synthetic-rights-key-" + actor;
const initialTime = 1_800_000_000;
interface Reply<T> { status: number; headers: Record<string, string>; body: T }

/** Real request listener via synthetic in-process streams; no socket or provider. */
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

function setup(t: TestContext, configuredRetention = true, extraBind?: (value: PrivacyPrincipalBinding | null) => PrivacyPrincipalBinding | null) {
  let time = initialTime;
  const effects: string[] = [];
  const adapters: PrivacyStorePort[] = PRIVACY_STORES.filter(store => store.id !== "privacy-requests").map(({ id }, index) => ({
    id, synthetic: true,
    exportRows(subject) {
      if (index !== 0) return [];
      return [{ fields: [
        { name: "label", subject, disclosure: "subject-only", value: "synthetic-own-label" },
        { name: "exact", subject, disclosure: "subject-only", value: 900719925474099312345n },
        { name: "thirdParty", subject: other, disclosure: "subject-only", value: "synthetic-third-party-value" },
        { name: "mixed", subject, disclosure: "withhold", value: "synthetic-unclassified-value" },
      ] }];
    },
    retentionFacts: () => ({ triggerAt: 0n, hold: false }),
    tombstone: () => { effects.push(id + ":tombstone"); },
    purge: () => { effects.push(id + ":purge"); },
    pseudonymize: () => { effects.push(id + ":pseudonymize"); },
  }));
  const backend = new PrivacyRequests({ synthetic: true, adapters,
    retention: configuredRetention ? Object.fromEntries(PRIVACY_STORES.map(({ retentionKey }) => [retentionKey, 100n])) : {} });
  const binding = (id: string): PrivacyPrincipalBinding | null => {
    let value: PrivacyPrincipalBinding | null = null;
    if (id === credentialId("owner") || id === credentialId("rotated") || id === credentialId("trade"))
      value = { role: "owner", principalId: owner, canWrite: true };
    if (id === credentialId("reader")) value = { role: "owner", principalId: owner, canWrite: false };
    if (id === credentialId("other")) value = { role: "owner", principalId: other, canWrite: true };
    if (id === credentialId("reviewer")) value = { role: "reviewer", principalId: "synthetic-reviewer", canRun: false };
    if (id === credentialId("runner")) value = { role: "reviewer", principalId: "synthetic-runner", canRun: true };
    if (id === credentialId("ordinary-admin")) value = { role: "owner", principalId: owner, canWrite: true };
    return extraBind ? extraBind(value) : value;
  };
  const keys = new KeyStore(actors.map(actor => ({
    id: credentialId(actor), hash: hashKey(credential(actor)), prefix: "synthetic",
    scopes: [actor === "trade" ? "trade" :
      actor === "reviewer" || actor === "runner" || actor === "ordinary-admin" ? "admin" : "read"] satisfies Scope[],
    label: "synthetic in-process fixture", createdAt: initialTime, expiresAt: null,
  })));
  const options: PrivacyOptions = { synthetic: true, backend, bind: binding };
  const dir = mkdtempSync(join(tmpdir(), "bark-rights-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const create = (privacy: PrivacyOptions | undefined) => createServer({
    store, now: () => time, keys, logger: { log() {} }, ...(privacy === undefined ? {} : { privacy }),
  });
  return { backend, options, create, effects, advance: (seconds: number) => { time += seconds; } };
}

function assertPrivate(reply: Reply<unknown>) {
  assert.equal(reply.headers["cache-control"], "no-store");
  assert.equal(reply.headers["referrer-policy"], "no-referrer");
  assert.equal(reply.headers["WWW-Authenticate"], reply.status === 401 ? "Bearer" : undefined);
}
function assertError(reply: Reply<unknown>, status: number, code: ApiError["error"]["code"]) {
  assert.equal(reply.status, status);
  assertPrivate(reply);
  const error = (reply.body as ApiError).error;
  assert.equal(error.code, code);
  assert.equal(error.requestId, reply.headers["x-request-id"]);
  assert.deepEqual(Object.keys(error).sort(), ["code", "message", "requestId"]);
}
function register(server: Server, kind: "export" | "delete", actor: Actor = "owner") {
  return call<PrivacyRequestDto>(server, "POST", base, actor, JSON.stringify({ kind }));
}
const digest = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");

test("privacy requires distinct host grants and exact credentials", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  assertError(await call(server, "GET", base + "/synthetic-missing"), 401, "unauthorized");
  assertError(await call(server, "GET", admin + "/synthetic-missing", "owner"), 403, "unauthorized");
  for (const actor of ["trade", "ordinary-admin", "runner", "unbound"] as const)
    assertError(await register(server, "export", actor), 403, "unauthorized");
  assertError(await register(server, "export", "reader"), 403, "unauthorized");
  assertError(await call(server, "GET", admin + "/missing", "ordinary-admin"), 403, "unauthorized");
  assertError(await call(server, "POST", admin + "/missing/run", "reviewer"), 403, "unauthorized");
  assertError(await call(server, "POST", base, "owner", '{"kind":"export"}', {
    authorization: ["Bearer " + credential("owner"), "Bearer " + credential("other")],
  }), 401, "unauthorized");
  assertError(await register(h.create(undefined), "export"), 501, "not_implemented");
  assertError(await register(h.create({ ...h.options, synthetic: false as unknown as true }), "export"), 501, "not_implemented");
});

test("privacy registration coalesces across credential rotation and is own-scoped", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const a = await register(server, "export");
  const retry = await register(server, "export", "rotated");
  assertPrivate(a);
  assert.equal(a.status, 200);
  assert.equal(a.body.status, "pending");
  assert.deepEqual(a.body, retry.body);
  assert.notEqual((await register(server, "delete")).body.id, a.body.id);
  assert.notEqual((await register(server, "export", "other")).body.id, a.body.id);
  const own = await call<PrivacyRequestDto>(server, "GET", base + "/" + a.body.id, "reader");
  assertPrivate(own);
  assert.deepEqual(own.body, a.body);
  const review = await call<PrivacyRequestDto>(server, "GET", admin + "/" + a.body.id, "reviewer");
  assertPrivate(review);
  assert.deepEqual(review.body, a.body);
  assert.ok(!Object.hasOwn(review.body, "subject"));
  assertError(await call(server, "GET", base + "/" + a.body.id, "other"), 404, "not_found");
  assertError(await call(server, "GET", base + "/" + a.body.id + "/bundle", "owner"), 404, "not_found");
  assert.deepEqual(h.effects, []);
});

test("privacy rejects client-selected subject, ambiguous body and extra input", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  for (const body of [
    '{"kind":"export","subject":"synthetic-rights-other"}', '{"kind":"export","kind":"delete"}',
    '{"kind":"unsupported"}', '{"kind":"export", "retention":0}', '[]', 'null', undefined,
  ]) assertError(await call(server, "POST", base, "owner", body), 400, "bad_request");
  assertError(await call(server, "POST", base + "?subject=other", "owner", '{"kind":"export"}'), 400, "bad_request");
  assertError(await call(server, "POST", base, "owner", '{"kind":"export"}', { "idempotency-key": ["synthetic"] }), 400, "bad_request");
  assertError(await call(server, "GET", base + "/%2F", "owner"), 400, "bad_request");
  assertError(await call(server, "GET", base + "/missing", "owner", "{}"), 400, "bad_request");
  const record = (await register(server, "export")).body;
  assertError(await call(server, "POST", admin + "/" + record.id + "/run", "runner", "{}"), 400, "bad_request");
  assert.equal(h.backend.get(owner, record.id)?.status, "pending");
});

test("privacy rechecks binding after input before acceptance", async t => {
  let calls = 0;
  const h = setup(t, true, value => ++calls === 1 ? value : null);
  assertError(await register(h.create(h.options), "export"), 403, "unauthorized");
  assert.deepEqual(h.effects, []);
});

test("privacy completed export is private, redacted, hashed and expires", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const id = (await register(server, "export")).body.id;
  const run = await call<PrivacyRequestDto>(server, "POST", admin + "/" + id + "/run", "runner");
  assertPrivate(run);
  assert.equal(run.status, 200);
  assert.equal(run.body.status, "complete");
  assert.equal(run.body.stores.length, PRIVACY_STORES.length);
  assert.deepEqual(Object.keys(run.body).sort(), ["createdAt", "id", "kind", "status", "stores", "synthetic", "updatedAt"]);
  const own = await call<PrivacyBundleDto>(server, "GET", base + "/" + id + "/bundle", "reader");
  assertPrivate(own);
  assert.equal(own.status, 200);
  assert.equal(own.body.manifest.requestId, id);
  assert.equal(own.body.manifest.stores.length, PRIVACY_STORES.length);
  assert.equal(own.body.manifestSha256, digest(own.body.manifest));
  for (const [index, entry] of own.body.manifest.stores.entries()) {
    const store = own.body.stores[index]!;
    assert.equal(entry.storeId, store.storeId);
    assert.equal(entry.rowCount, store.rows.length);
    assert.equal(entry.sha256, digest(store.rows));
  }
  assert.deepEqual(own.body.stores[0]!.rows, [{ exact: "900719925474099312345", label: "synthetic-own-label" }]);
  assert.ok(!JSON.stringify(own.body).includes("synthetic-third-party"));
  assert.ok(!JSON.stringify(own.body).includes("synthetic-unclassified"));
  assertError(await call(server, "GET", base + "/" + id + "/bundle", "other"), 404, "not_found");
  assertError(await call(server, "GET", base + "/" + id + "/bundle", "runner"), 403, "unauthorized");
  assert.equal((await call(server, "GET", admin + "/" + id + "/bundle", "runner")).status, 404);
  h.advance(100);
  assertError(await call(server, "GET", base + "/" + id + "/bundle", "owner"), 404, "not_found");
});

test("privacy retains unresolved data and refuses incomplete export", async t => {
  const h = setup(t, false);
  const server = h.create(h.options);
  let exportId = "";
  for (const kind of ["export", "delete"] as const) {
    const record = (await register(server, kind)).body;
    if (kind === "export") exportId = record.id;
    const run = await call<PrivacyRequestDto>(server, "POST", admin + "/" + record.id + "/run", "runner");
    assertPrivate(run);
    assert.equal(run.status, 200);
    assert.equal(run.body.status, "review-required");
    assert.equal(run.body.stores.length, PRIVACY_STORES.length);
    assert.ok(run.body.stores.every(store => store.status === "review-required"));
    assert.deepEqual((await register(server, record.kind, "rotated")).body, run.body);
  }
  assert.deepEqual(h.effects, []);
  assertError(await call(server, "GET", base + "/" + exportId + "/bundle", "owner"), 404, "not_found");
});


test("privacy deletion withdraws old export and records unresolved retained stores", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const exportId = (await register(server, "export")).body.id;
  assert.equal((await call<PrivacyRequestDto>(server, "POST", admin + "/" + exportId + "/run", "runner")).body.status, "complete");
  assert.equal((await call(server, "GET", base + "/" + exportId + "/bundle", "owner")).status, 200);
  const deletion = (await register(server, "delete")).body;
  // Acceptance queues work, withdraws the prior bundle, and doesn't purge anything.
  assert.deepEqual(h.effects, []);
  assertError(await call(server, "GET", base + "/" + exportId + "/bundle", "owner"), 404, "not_found");
  const first = await call<PrivacyRequestDto>(server, "POST", admin + "/" + deletion.id + "/run", "runner");
  assert.equal(first.status, 200);
  assert.equal(first.body.status, "review-required");
  assert.ok(first.body.stores.some(store => store.status === "retained-pseudonymous" && store.reason === "history-required"));
  assert.ok(first.body.stores.some(store => store.status === "purged"));
  assert.ok(first.body.stores.some(store => store.status === "review-required"));
  const effects = [...h.effects];
  const second = await call<PrivacyRequestDto>(server, "POST", admin + "/" + deletion.id + "/run", "runner");
  assert.deepEqual(second.body, first.body);
  assert.deepEqual(h.effects, effects);
  const newExport = (await register(server, "export")).body;
  const blocked = await call<PrivacyRequestDto>(server, "POST", admin + "/" + newExport.id + "/run", "runner");
  assert.equal(blocked.body.status, "review-required");
  assert.ok(blocked.body.stores.every(store => store.reason === "deletion-requested"));
});
test.todo("TODO(frontier: F14): live privacy routes await Q05 rights and retention approval");

test("privacy HTTP compliance refuses create, worker invocation, replay and export bundle outside test profiles", async t => {
  const priorProfile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (priorProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = priorProfile; });
  process.env.BARK_FRONTIER_PROFILE = "test";
  const h = setup(t), server = h.create(h.options);
  const exportId = (await register(server, "export")).body.id;
  assert.equal((await call<PrivacyRequestDto>(server, "POST", admin + "/" + exportId + "/run", "runner")).body.status, "complete");
  assert.equal((await call(server, "GET", base + "/" + exportId + "/bundle", "reader")).status, 200);
  const deleteId = (await register(server, "delete")).body.id;
  for (const profile of ["devnet", "localnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    assertError(await register(server, "export"), 501, "compliance-pending");
    assertError(await register(server, "delete"), 501, "compliance-pending");
    for (const id of [exportId, deleteId]) {
      assertError(await call(server, "POST", admin + "/" + id + "/run", "runner"), 501, "compliance-pending");
      assert.equal((await call(server, "GET", base + "/" + id, "reader")).status, 200);
      assert.equal((await call(server, "GET", admin + "/" + id, "reviewer")).status, 200);
    }
    assertError(await call(server, "GET", base + "/" + exportId + "/bundle", "reader"), 501, "compliance-pending");
    assert.equal(h.backend.get(owner, deleteId)?.status, "pending");
    assert.deepEqual(h.effects, []);
    h.advance(120);
  }
});
