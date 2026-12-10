import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileEventStore } from "@bark/runner";
import { createServer } from "../src/server.js";
import { LaunchpadInputError } from "../src/routes/launchpad/ports.js";
import { projectId, startLaunchpad } from "./fixtures/launchpad.synthetic.js";

const fixture = {
  synthetic: true,
  diagnostic: "synthetic private diagnostic",
  path: "/synthetic/internal/storage.ts",
};
const detail = fixture.diagnostic + ": " + fixture.path;

function assertSafeFailure(response: { status: number; headers: Headers; body: unknown },
  status: number, code: string, message: string, mode?: "paper"): void {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const requestId = response.headers.get("x-request-id");
  assert.ok(requestId);
  assert.deepEqual(response.body, {
    ...(mode === undefined ? {} : { mode }),
    error: { code, message, requestId },
  });
  let wire = JSON.stringify(response.body);
  response.headers.forEach((value, name) => { wire += JSON.stringify([name, value]); });
  assert.ok(!wire.includes(fixture.diagnostic));
  assert.ok(!wire.includes(fixture.path));
  assert.ok(!wire.includes("stack"));
}

test("ordinary synchronous HTTP failure exposes only the public request-correlated envelope", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-http-errors-synthetic-"));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  store.tradeHistoryPage = () => { throw new Error(detail, { cause: fixture }); };
  const server = createServer({ store, now: () => 1_700_000_000 });
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address !== null && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port;
  const response = await fetch(base + "/trades");
  assertSafeFailure({ status: response.status, headers: response.headers, body: await response.json() },
    500, "internal", "request failed");
  assert.equal((await fetch(base + "/health")).status, 200);
});

test("awaited synthetic port rejection exposes neither a nested cause nor a stack or path", async t => {
  const h = await startLaunchpad({ overridePorts: {
    async readDraft() {
      await Promise.resolve();
      throw new Error(detail, { cause: fixture });
    },
  } });
  t.after(() => h.close());
  const response = await h.request("/launchpad/projects/" + projectId + "?mode=paper");
  assert.equal(h.counters.readDraft, 1);
  assertSafeFailure(response, 500, "internal", "request failed", "paper");
  assert.equal((await h.request("/health")).status, 200);
});

test("typed adapter input failure retains only a public code and message, not exception details", async t => {
  const h = await startLaunchpad({ overridePorts: {
    readDraft() { throw new LaunchpadInputError("bad_request", detail); },
  } });
  t.after(() => h.close());
  const response = await h.request("/launchpad/projects/" + projectId + "?mode=paper");
  assert.equal(h.counters.readDraft, 1);
  assertSafeFailure(response, 400, "bad_request", "invalid request", "paper");
});
