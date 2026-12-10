import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLogger } from "@bark/telemetry";
import { startScheduler } from "../src/scheduler.js";
import { FileEventStore } from "../src/store.js";

test("AUD-170 reports a fixed freshness policy independent of the scheduler's current delay", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-freshness-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const options = {
    synthetic: true,
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
    source: "pumpfun" as const,
    intervalMs: 60_000,
    fetchBatch: async () => [],
    decode: () => [],
    logger: createLogger("scheduler", { sink: () => {} }),
  };
  const defaultPolicy = startScheduler(options);
  try { assert.equal(defaultPolicy.status().freshnessWindowMs, 180_000); }
  finally { await defaultPolicy.stop(); }

  let enterSleep!: () => void;
  const sleeping = new Promise<void>(resolve => { enterSleep = resolve; });
  const configuredPolicy = startScheduler({
    ...options, freshnessWindowMs: 90_000, maxBackoffMs: 300_000,
    fetchBatch: async () => { throw new Error("synthetic failure"); },
    sleep: () => { enterSleep(); return new Promise<void>(() => {}); },
  });
  try {
    await sleeping;
    assert.equal(configuredPolicy.status().nextDelayMs, 120_000);
    assert.equal(configuredPolicy.status().freshnessWindowMs, 90_000);
  } finally {
    await configuredPolicy.stop();
    assert.equal(configuredPolicy.status().loopFailed, false);
  }
});

test("AUD-170 rejects invalid freshness windows before invoking the fetcher", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-freshness-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let fetches = 0;
  const options = {
    synthetic: true,
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
    source: "pumpfun" as const,
    intervalMs: 1_000,
    fetchBatch: async () => { fetches++; return []; },
    decode: () => [],
  };
  for (const freshnessWindowMs of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    let handle: ReturnType<typeof startScheduler> | undefined;
    try {
      assert.throws(() => { handle = startScheduler({ ...options, freshnessWindowMs }); }, RangeError);
    } finally { await handle?.stop(); }
  }
  assert.equal(fetches, 0);
});
