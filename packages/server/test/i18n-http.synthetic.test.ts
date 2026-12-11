import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { FileEventStore } from "@bark/runner";
import { InMemoryIdempotencyStore } from "../src/routes/launchpad/idempotency.js";
import { startLaunchpad, projectId } from "./fixtures/launchpad.synthetic.js";
import { startMarket, admin } from "./fixtures/market.synthetic.js";
import { createServer, type ServerOptions } from "../src/server.js";

async function start(t: TestContext, configure?: Partial<ServerOptions>) {
  const dir = mkdtempSync(join(tmpdir(), "bark-server-i18n-synthetic-"));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const server = createServer({ store, now: () => 1_700_000_000, ...configure });
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address !== null && typeof address !== "string");
  return async (path: string, headers?: Record<string, string>) => {
    const response = await fetch("http://127.0.0.1:" + address.port + path, { headers });
    const body = await response.json() as { error: { code: string; message: string; requestId: string } };
    assert.equal(body.error.requestId, response.headers.get("x-request-id"));
    return { status: response.status, headers: response.headers, error: body.error };
  };
}

test("localized HTTP errors keep code, status, request id, default English and cache isolation", async t => {
  const request = await start(t);
  const path = "/synthetic-absent-i18n-path";
  const en = await request(path);
  assert.equal(en.status, 404);
  assert.equal(en.error.code, "not_found");
  assert.equal(en.error.message, "no route matches this request");
  assert.equal(en.headers.get("content-language"), "en");
  const sv = await request(path, { "accept-language": "fr-FR, sv-SE;q=0.9, en;q=0.8" });
  assert.equal(sv.status, 404);
  assert.equal(sv.error.code, en.error.code);
  assert.equal(sv.error.message, "ingen route matchar denna begäran");
  assert.equal(sv.headers.get("content-language"), "sv");
  assert.match(sv.headers.get("vary") ?? "", /\bAccept-Language\b/i);
  assert.match(en.headers.get("vary") ?? "", /\bAccept-Language\b/i);
  assert.equal(sv.headers.get("cache-control"), "no-store");
  assert.equal((await request(path, { "accept-language": "fr" })).error.message, en.error.message);
});

test("specialized HTTP request failures honor per-request locale", async t => {
  const request = await start(t);
  const results = await Promise.all(["sv", "en", "sv", "en"].map(locale =>
    request("/market/search", { "accept-language": locale })));
  for (let i = 0; i < results.length; i++) {
    const sv = i % 2 === 0;
    assert.equal(results[i]!.status, 501);
    assert.equal(results[i]!.error.code, "not_implemented");
    assert.equal(results[i]!.error.message, sv ? "marknadstjänsten är inte konfigurerad" : "market service is not configured");
    assert.equal(results[i]!.headers.get("content-language"), sv ? "sv" : "en");
  }
});

test("trusted host preference first; unavailable preference falls back to the header", async t => {
  const preferred = await start(t, { localePreference: () => "sv-FI" });
  assert.equal((await preferred("/synthetic-preference", { "accept-language": "en" })).error.message,
    "ingen route matchar denna begäran");
  const unavailable = await start(t, { localePreference: () => { throw new Error("synthetic private preference diagnostic"); } });
  const fallback = await unavailable("/synthetic-preference", { "accept-language": "en" });
  assert.equal(fallback.error.message, "no route matches this request");
  assert.equal(fallback.headers.get("content-language"), "en");
});

test("interleaved awaited adapter failures are localized and redact private diagnostics", async t => {
  let entered!: () => void;
  const bothEntered = new Promise<void>(resolve => { entered = resolve; });
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  const h = await startLaunchpad({ overridePorts: {
    async readDraft() {
      if (++reads === 2) entered();
      await wait;
      throw new Error("synthetic private adapter diagnostic");
    },
  } });
  t.after(() => h.close());
  const path = "/launchpad/projects/" + projectId + "?mode=paper";
  const pending = Promise.all([h.request(path, { acceptLanguage: "sv" }), h.request(path, { acceptLanguage: "en" })]);
  await bothEntered;
  release();
  const [sv, en] = await pending;
  assert.equal(reads, 2);
  for (const [response, message, locale] of [[sv, "begäran misslyckades", "sv"], [en, "request failed", "en"]] as const) {
    assert.equal(response.status, 500);
    assert.equal(response.body.mode, "paper");
    assert.deepEqual(response.body.error, { code: "internal", message, requestId: response.headers.get("x-request-id") });
    assert.equal(response.headers.get("content-language"), locale);
    assert.ok(!JSON.stringify(response.body).includes("synthetic private adapter diagnostic"));
  }
});

test("localized frontier denial replays the canonical English record without changing status, id or effects", async t => {
  const canonical = new InMemoryIdempotencyStore();
  let saved: unknown;
  let completions = 0;
  const h = await startLaunchpad({ idempotency: {
    begin: (key, hash) => canonical.begin(key, hash),
    complete(key, hash, response) { saved = response.body; completions++; canonical.complete(key, hash, response); },
  } });
  t.after(() => h.close());
  const path = "/launchpad/projects/" + projectId + "/consent?mode=paper";
  const request = { method: "POST", key: "synthetic-locale-replay", body: {} } as const;
  const sv = await h.request(path, { ...request, acceptLanguage: "sv" });
  const en = await h.request(path, { ...request, acceptLanguage: "en" });
  assert.equal(sv.status, 501);
  assert.equal(en.status, 501);
  assert.equal(sv.body.mode, "paper");
  assert.equal(en.body.mode, "paper");
  assert.equal(sv.body.error?.code, "frontier-pending");
  assert.equal(en.body.error?.code, "frontier-pending");
  assert.equal(sv.body.error?.message,
    "TODO(frontier: F3): finansiella effekter är inte implementerade; TODO(frontier: F9): plånboksbehörighet är inte implementerad");
  assert.equal(en.body.error?.message,
    "TODO(frontier: F3): financial effects are not implemented; TODO(frontier: F9): wallet authority is not implemented");
  assert.equal(sv.body.error?.requestId, sv.headers.get("x-request-id"));
  assert.equal(sv.body.error?.requestId, en.body.error?.requestId);
  assert.equal(sv.headers.get("content-language"), "sv");
  assert.equal(en.headers.get("content-language"), "en");
  assert.equal(completions, 1);
  assert.deepEqual(saved, en.body);
  assert.ok(Object.values(h.counters).every(count => count === 0));
});

test("market idempotent missing record replays locale independently and never repeats review", async t => {
  const canonical = new InMemoryIdempotencyStore();
  let saved: unknown;
  let reviews = 0;
  const h = await startMarket({ overrides: { review() { reviews++; return null; } }, idempotency: {
    begin: (key, hash) => canonical.begin(key, hash),
    complete(key, hash, response) { saved = response.body; canonical.complete(key, hash, response); },
  } });
  t.after(() => h.close());
  const path = "/market/projects/synthetic-missing/admission";
  const request = { method: "POST", key: "synthetic-locale-replay", token: admin, body: {} } as const;
  const sv = await h.request(path, { ...request, acceptLanguage: "sv" });
  const en = await h.request(path, { ...request, acceptLanguage: "en" });
  assert.equal(sv.status, 404);
  assert.equal(en.status, 404);
  assert.equal(sv.headers.get("content-language"), "sv");
  assert.equal(en.headers.get("content-language"), "en");
  assert.deepEqual(sv.body.error, { code: "not_found", message: "posten hittades inte", requestId: sv.headers.get("x-request-id") });
  assert.deepEqual(en.body.error, { code: "not_found", message: "record not found", requestId: sv.body.error.requestId });
  assert.deepEqual(saved, en.body);
  assert.equal(reviews, 1);
});
