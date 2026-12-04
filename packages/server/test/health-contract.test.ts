import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { FileEventStore } from "@bark/runner";
import { createServer } from "../src/server.js";

/**
 * The health payload is an operational contract.
 *
 * A field disappearing from it does not fail any behaviour test: the server keeps answering, the
 * pipeline keeps running, and the dashboard that read `unverifiedMint` silently shows nothing.
 * So the shape is asserted exactly - keys, types, and the two states (no indexer, failing indexer).
 */

function store(): FileEventStore {
  return new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-contract-")), "e.jsonl"));
}

async function getHealth(server: Server): Promise<Record<string, unknown>> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  try {
    const response = await fetch("http://127.0.0.1:" + address.port + "/health");
    assert.equal(response.status, 200);
    return (await response.json()) as Record<string, unknown>;
  } finally {
    server.close();
  }
}

test("health with no indexer has exactly the documented shape", async () => {
  const body = await getHealth(createServer({ store: store() }));
  assert.deepEqual(Object.keys(body).sort(), ["components", "events", "history", "indexer", "lastAppendedAt", "lastEventAt", "newestEventTime", "status"]);
  assert.equal(typeof body.events, "number");
  assert.equal(body.status, "ok");
  assert.deepEqual(body.history, {
    status: "unknown", finality: "unverified", unknownIntervals: [], unknownExtent: false,
    malformedRows: 0, conflicts: 0, quarantined: 0, orderingUncertain: false,
  });
  assert.equal(body.indexer, null, "absent indexer is null, never an object of zeros");
  assert.deepEqual(body.components, {
    store: { state: "ok" }, indexer: { state: "unknown" },
    pipeline: { state: "unknown", lagSlots: null, lastCheckpointAgeSeconds: null },
  });
  assert.equal(body.lastEventAt, null);
  assert.equal(body.lastAppendedAt, null);
  assert.equal(body.newestEventTime, null);
});

test("health with an indexer has exactly the documented shape, including lastBatch", async () => {
  const stub = {
    status: () => ({
      running: true,
      runs: 3,
      failures: 0,
      consecutiveFailures: 0,
      lastRunAt: 1_700_000_000_000,
      lastSuccessAt: 1_700_000_000_000,
      nextDelayMs: 1_000,
      freshnessWindowMs: 30_000,
      lastError: null,
      lastBatch: {
        seen: 5,
        indexed: 5,
        failed: 0,
        unclassified: 0,
        unclassifiedReasons: {},
        deduped: 0,
        stored: 5,
        duplicates: 0,
        unverifiedMint: 0,
        versions: { "0": 5 },
      },
    }),
  };

  const body = await getHealth(createServer({ store: store(), indexer: stub, now: () => 1_700_000_000 }));
  assert.deepEqual(Object.keys(body).sort(), ["components", "events", "history", "indexer", "lastAppendedAt", "lastEventAt", "newestEventTime", "status"]);
  assert.deepEqual(body.components, {
    store: { state: "ok" }, indexer: { state: "ok" },
    pipeline: { state: "unknown", lagSlots: null, lastCheckpointAgeSeconds: null },
  }, "legacy scheduler success is not a projection checkpoint observation");

  const indexer = body.indexer as Record<string, unknown>;
  assert.equal(indexer.lastError, null);
  assert.equal(indexer.freshnessWindowMs, 30_000);
  assert.equal(indexer.pendingTransactions, null, "custom indexer does not report pending counts");
  assert.deepEqual(Object.keys(indexer).sort(), [
    "consecutiveFailures",
    "freshnessWindowMs",
    "lagSeconds",
    "lastBatch",
    "lastError",
    "lastSuccessAt",
    "pendingTransactions",
    "running",
    "runs",
  ]);

  const batch = indexer.lastBatch as Record<string, unknown>;
  assert.deepEqual(Object.keys(batch).sort(), [
    "deduped",
    "duplicates",
    "failed",
    "indexed",
    "seen",
    "stored",
    "unclassified",
    "unclassifiedReasons",
    "unverifiedMint",
    "versions",
  ]);
  // the counter this contract exists to protect
  assert.equal(typeof batch.unverifiedMint, "number");
  assert.equal(batch.unverifiedMint, 0);
  assert.deepEqual(batch.versions, { "0": 5 });
});

test("a failing indexer keeps the same shape and flips only the verdict", async () => {
  const stub = {
    status: () => ({
      running: true,
      runs: 1,
      failures: 3,
      consecutiveFailures: 3,
      lastRunAt: 1_700_000_000_000,
      lastSuccessAt: null,
      nextDelayMs: 8_000,
      lastError: "provider down",
      lastBatch: null,
    }),
  };
  const body = await getHealth(createServer({ store: store(), indexer: stub, now: () => 1_700_000_000 }));
  assert.equal(body.status, "degraded");
  assert.deepEqual(body.components, {
    store: { state: "ok" }, indexer: { state: "failed" },
    pipeline: { state: "unknown", lagSlots: null, lastCheckpointAgeSeconds: null },
  });
  const indexer = body.indexer as Record<string, unknown>;
  assert.equal(indexer.lastBatch, null, "no successful batch yet is null, not an empty object");
  assert.equal(indexer.lastSuccessAt, null);
  assert.equal(indexer.lagSeconds, null, "no success means no lag, rather than a fabricated number");
});
