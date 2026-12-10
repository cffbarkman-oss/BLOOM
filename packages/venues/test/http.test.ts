import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError, JsonHttpClient } from "../src/http.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("builds query strings and skips undefined values", async () => {
  let seenUrl = "";
  const client = new JsonHttpClient({
    baseUrl: "https://example.invalid/",
    fetch: async (url) => {
      seenUrl = url;
      return jsonResponse({ ok: true });
    },
  });

  await client.get("/tokens", { query: "bonk", limit: 5, missing: undefined });
  assert.equal(seenUrl, "https://example.invalid/tokens?query=bonk&limit=5");
});

test("passes per-request headers", async () => {
  let auth = "";
  const client = new JsonHttpClient({
    baseUrl: "https://example.invalid",
    fetch: async (_url, init) => {
      const headers = new Headers(init?.headers);
      auth = headers.get("authorization") ?? "";
      return jsonResponse({});
    },
  });

  await client.get("/x", undefined, { authorization: "Bearer abc" });
  assert.equal(auth, "Bearer abc");
});

test("retries 5xx and succeeds", async () => {
  let attempts = 0;
  const client = new JsonHttpClient({
    baseUrl: "https://example.invalid",
    retryBaseMs: 1,
    fetch: async () => {
      attempts += 1;
      return attempts < 3 ? jsonResponse({ msg: "boom" }, 503) : jsonResponse({ ok: true });
    },
  });

  assert.deepEqual(await client.get("/x"), { ok: true });
  assert.equal(attempts, 3);
});

test("surfaces client errors immediately with a redacted body", async () => {
  let attempts = 0;
  const client = new JsonHttpClient({
    baseUrl: "https://example.invalid",
    retryBaseMs: 1,
    fetch: async () => {
      attempts += 1;
      return jsonResponse({ error: "unauthorized" }, 401);
    },
  });

  await assert.rejects(() => client.get("/x"), (error: unknown) => {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 401);
    assert.equal(error.body, "[redacted provider body]");
    assert.equal(error.host, "example.invalid");
    assert.equal(error.message, "HTTP 401 from example.invalid");
    return true;
  });
  assert.equal(attempts, 1);
});

test("AUD-113: HTTP diagnostic metadata is bounded and host-only", () => {
  const fixture = {
    synthetic: true,
    endpoint: "https://synthetic-user:synthetic-password@provider.example.invalid/private?api-key=synthetic",
    body: "synthetic diagnostic ".repeat(100),
  };
  const error = new HttpError("HTTP 503 from " + fixture.endpoint, 503, fixture.body);
  assert.equal(error.status, 503);
  assert.equal(error.host, "provider.example.invalid");
  assert.equal(error.message, "HTTP 503 from provider.example.invalid");
  assert.equal(error.body, "[redacted provider body; truncated]");
});

test("AUD-168 sleeps only between eligible read attempts", async () => {
  const delays: number[] = [];
  const client = new JsonHttpClient({
    baseUrl: "https://fixture.invalid", maxRetries: 1, retryBaseMs: 8,
    sleep: async ms => { delays.push(ms); }, fetch: async () => jsonResponse({}, 503),
  });
  await assert.rejects(client.get("/synthetic"), { status: 503 });
  assert.deepEqual(delays, [8]);
});
