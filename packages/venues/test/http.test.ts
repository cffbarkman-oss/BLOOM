import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { ReadTransportError } from "@bark/solana";
import { HttpError, JsonHttpClient, ReadJsonHttpClient } from "../src/http.js";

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

test("AUD-113: HTTP diagnostic metadata is bounded and host-only", async (t) => {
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

  await t.test("secrets-03: a failed request names the host only, never the URL's credentials, path or query", async () => {
    // Synthetic credential markers only; no request leaves the process.
    const marker = "synthetic-http-marker";
    const keyedBase = "https://synthetic-user:" + marker + "@provider.example.invalid:8443/v1/" + marker;
    const keyedUrl = keyedBase + "/quote?api-key=" + marker;
    const host = "provider.example.invalid:8443";
    const reveals = (value: unknown): boolean =>
      [String(value), value instanceof Error ? value.stack : "", inspect(value, { depth: Infinity, showHidden: true })]
        .some((text) => String(text).includes(marker));
    const hostOnly = (message: string) => (value: unknown): boolean => {
      assert.ok(value instanceof Error);
      assert.ok(!(value instanceof HttpError));
      assert.equal(value.message, message);
      assert.equal(value.cause, undefined);
      assert.ok(!reveals(value), "the error must not carry the credential markers");
      return true;
    };

    // Node's own Request refuses a URL with credentials and names the whole URL
    // (credentials and query included). Same retries and backoff as before.
    const urls: string[] = [];
    const delays: number[] = [];
    const refusing = new JsonHttpClient({
      baseUrl: keyedBase, maxRetries: 2, retryBaseMs: 1,
      sleep: async (ms) => { delays.push(ms); },
      fetch: async (url) => {
        urls.push(url);
        new Request(url);
        return jsonResponse({});
      },
    });
    await assert.rejects(refusing.get("/quote", { "api-key": marker }), hostOnly("transport failure (host=" + host + ")"));
    assert.deepEqual(urls, [keyedUrl, keyedUrl, keyedUrl], "the request itself still uses the full URL");
    assert.deepEqual(delays, [1, 2]);

    // A base that is not a URL: Node names the unparsed text. A POST is still sent once.
    let posts = 0;
    const unparsed = new JsonHttpClient({
      baseUrl: "not a url/" + marker,
      fetch: async (url) => {
        posts += 1;
        new Request(url);
        return jsonResponse({});
      },
    });
    await assert.rejects(unparsed.post("/submit/" + marker, { synthetic: true }), hostOnly("transport failure (host=unknown)"));
    assert.equal(posts, 1);

    // Before: a non-Error rejection became "Request failed for " plus the whole URL.
    const thrown = new JsonHttpClient({
      baseUrl: keyedBase, maxRetries: 0,
      fetch: async (url) => {
        throw "synthetic socket hang up at " + url;
      },
    });
    await assert.rejects(thrown.get("/quote", { "api-key": marker }), hostOnly("transport failure (host=" + host + ")"));

    // The client's own timeout still aborts the request; the abort reason names the URL here.
    const slow = new JsonHttpClient({
      baseUrl: keyedBase, maxRetries: 0, timeoutMs: 5,
      fetch: (url, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted " + url, "AbortError")));
      }),
    });
    await assert.rejects(slow.get("/quote", { "api-key": marker }), hostOnly("timeout (host=" + host + ")"));

    // A 2xx body that is not JSON: no provider text and no URL in the error.
    const html = new JsonHttpClient({
      baseUrl: keyedBase, maxRetries: 0,
      fetch: async (url) => new Response(url + " " + marker, { status: 200 }),
    });
    await assert.rejects(html.get("/quote", { "api-key": marker }), hostOnly("non-JSON response (host=" + host + ")"));

    // The read facade's explicit debug detail is the host-only error too.
    const read = new ReadJsonHttpClient({
      baseUrl: keyedBase, maxRetries: 0, debug: true,
      fetch: async (url) => {
        new Request(url);
        return jsonResponse({});
      },
    });
    await assert.rejects(read.get("/quote", { "api-key": marker }), (value: unknown) => {
      assert.ok(value instanceof ReadTransportError);
      assert.equal(value.message, "transport failure (code=0, status=unknown, host=" + host + ")");
      assert.ok(!reveals(value.debugDetail()), "the debug detail must not carry the credential markers");
      return true;
    });
  });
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
