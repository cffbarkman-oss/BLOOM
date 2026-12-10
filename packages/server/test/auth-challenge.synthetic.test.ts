import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import { ROUTES, type ApiError, type Method } from "@bark/api";
import { KeyStore } from "@bark/auth";
import { FileEventStore } from "@bark/runner";
import { createServer } from "../src/server.js";

/** Unauthenticated in-process requests only; no credentials, provider calls or listener. */
function fixture(t: TestContext, configured: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "bark-auth-challenge-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
    ...(configured ? { keys: new KeyStore([]) } : {}),
    now: () => 1_000,
    logger: { log() {} },
  });
  return (method: Method, path: string, authorization?: string) => new Promise<{
    status: number; headers: Record<string, string>; body: unknown;
  }>((resolve) => {
    let status = 0;
    let headers: Record<string, string> = {};
    const response = Object.assign(new EventEmitter(), {
      writeHead(code: number, values: Record<string, string>) {
        status = code;
        headers = values;
      },
      end(payload: string) {
        response.emit("finish");
        response.emit("close");
        resolve({ status, headers, body: JSON.parse(payload) });
      },
    });
    const req = Object.assign(Readable.from([]), {
      method, url: path,
      headers: authorization === undefined ? {} : { authorization },
      headersDistinct: authorization === undefined ? {} : { authorization: [authorization] },
    });
    server.emit("request", req, response);
  });
}

test("all key-gated HTTP routes challenge with Bearer on missing or malformed authorization", async t => {
  for (const configured of [false, true]) {
    const request = fixture(t, configured);
    for (const route of ROUTES.filter(route => route.auth === "key")) {
      const path = route.path.replace(/:[A-Za-z][A-Za-z0-9]*/g, "synthetic-id");
      for (const [index, authorization] of [undefined, "Basic"].entries()) {
        const { status, headers, body } = await request(route.method, path, authorization);
        const label = route.method + " " + route.path;
        assert.equal(status, 401, label);
        assert.equal(headers["WWW-Authenticate"], "Bearer", label);
        assert.equal(headers["RateLimit-Limit"], String(route.rateLimit.max), label);
        assert.equal(headers["RateLimit-Remaining"], String(route.rateLimit.max - index - 1), label);
        const error = (body as ApiError).error;
        assert.equal(error.code, "unauthorized", label);
        assert.equal(error.requestId, headers["x-request-id"], label);
      }
    }
  }
});

test("ordinary success, not-found and exhausted quota responses do not carry a Bearer challenge", async t => {
  const request = fixture(t, true);
  for (const [path, status] of [["/health", 200], ["/synthetic-absent-route", 404]] as const) {
    const response = await request("GET", path);
    assert.equal(response.status, status);
    assert.equal(response.headers["WWW-Authenticate"], undefined);
  }
  const route = ROUTES.find(route => route.path === "/metrics");
  assert.ok(route);
  for (let n = 0; n < route.rateLimit.max; n++) {
    assert.equal((await request("GET", route.path)).status, 401);
  }
  const exhausted = await request("GET", route.path);
  assert.equal(exhausted.status, 429);
  assert.equal(exhausted.headers["WWW-Authenticate"], undefined);
  assert.equal(exhausted.headers["RateLimit-Remaining"], "0");
});
