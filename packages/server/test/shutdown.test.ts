import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileEventStore } from "@bark/runner";
import { createServer } from "../src/server.js";
import { closeGracefully } from "../src/shutdown.js";

function store(): FileEventStore {
  return new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-shutdown-")), "e.jsonl"));
}

async function listen(server: ReturnType<typeof createServer>): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return "http://127.0.0.1:" + address.port;
}

test("shutdown stops the indexer before draining", async () => {
  const calls: string[] = [];
  const server = createServer({ store: store() });
  const base = await listen(server);

  const result = await closeGracefully(server, {
    indexer: {
      stop: async () => {
        calls.push("stop");
      },
    },
    timeoutMs: 1_000,
  });

  assert.deepEqual(calls, ["stop"]);
  assert.equal(result.stoppedIndexer, true);
  assert.equal(result.drained, true);
  await assert.rejects(fetch(base + "/health"));
});

test("shutdown without an indexer reports that it stopped none", async () => {
  const server = createServer({ store: store() });
  await listen(server);
  const result = await closeGracefully(server, { timeoutMs: 1_000 });
  assert.equal(result.stoppedIndexer, false);
  assert.equal(result.drained, true);
});

test("in-flight count is zero at rest and the hook exists", async () => {
  const server = createServer({ store: store() });
  await listen(server);
  const inFlight = (server as unknown as { inFlight?: () => number }).inFlight;
  assert.equal(typeof inFlight, "function");
  assert.equal(inFlight!(), 0);
  await closeGracefully(server, { timeoutMs: 1_000 });
});

test("a drain that cannot finish reports not-drained instead of hanging", async () => {
  const server = createServer({ store: store() });
  await listen(server);
  // pretend a request is stuck: the deadline must still end the shutdown
  Object.defineProperty(server, "inFlight", { value: () => 1, enumerable: false });
  const startedAt = Date.now();
  const result = await closeGracefully(server, { timeoutMs: 50, sleep: async () => {} });
  assert.equal(result.drained, false);
  assert.ok(Date.now() - startedAt < 2_000, "returned promptly rather than waiting forever");
});
