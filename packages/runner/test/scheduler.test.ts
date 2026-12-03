import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { RpcTransaction } from "@bark/indexer";
import { FileEventStore } from "../src/store.js";
import { startScheduler } from "../src/scheduler.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function store(): FileEventStore {
  return new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-sched-")), "events.jsonl"));
}

function tx(signature: string): RpcTransaction {
  return {
    signature,
    slot: 1,
    blockTime: 1_700_000_000,
    transaction: { message: { accountKeys: ["A", "B"] } },
    meta: { err: null },
  };
}

const decode = () => [{ mint: MINT, price: 1, baseSize: 10n, quoteSize: 10n }];

/** Yields to the event loop until the predicate holds, or fails after a bounded wait. */
async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 500; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("timed out waiting for " + label);
}

test("the scheduler indexes batches until stopped", async () => {
  const events = store();
  let fetches = 0;
  const handle = startScheduler({
    store: events,
    fetchBatch: async () => {
      fetches += 1;
      return [tx("sig-" + fetches)];
    },
    decode,
    source: "pumpfun",
    intervalMs: 1,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 1))),
  });

  await waitFor(() => fetches >= 3, "three fetches");
  await handle.stop();

  assert.ok(fetches >= 3);
  assert.equal(events.size(), fetches, "every fetched batch was stored");
  assert.equal(handle.status().running, false);
  assert.ok(handle.status().lastSuccessAt !== null);
  // the loop used to discard the pipeline's diagnostics; now the last batch is observable
  assert.ok(handle.status().lastBatch !== null);
  assert.ok((handle.status().lastBatch?.indexed ?? 0) >= 1);
});

test("a failing fetch backs off exponentially up to the ceiling", async () => {
  const delays: number[] = [];
  let attempts = 0;
  const handle = startScheduler({
    store: store(),
    fetchBatch: async () => {
      attempts += 1;
      throw new Error("provider down");
    },
    decode,
    source: "pumpfun",
    intervalMs: 10,
    maxBackoffMs: 40,
    sleep: (ms) => {
      delays.push(ms);
      // must yield a macrotask: a microtask-resolved sleep starves the timers waitFor needs
      return new Promise((resolve) => setTimeout(resolve, Math.min(ms, 1)));
    },
  });

  await waitFor(() => attempts >= 5, "five attempts");
  await handle.stop();

  assert.equal(delays[0], 20, "first failure doubles the interval");
  assert.equal(delays[1], 40, "second failure doubles again");
  assert.ok(delays.every((delay) => delay <= 40), "backoff is capped");
  const status = handle.status();
  assert.ok(status.failures >= 5);
  assert.equal(status.lastError, "provider down");
  assert.equal(status.lastSuccessAt, null);
});

test("a failed store write retries the fetched batch before fetching again", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-sched-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.jsonl");
  const events = new FileEventStore(file);
  mkdirSync(file);

  let fetches = 0;
  const errors: unknown[] = [];
  const delays: number[] = [];
  let wake: (() => void) | undefined;
  const handle = startScheduler({
    store: events,
    // A paginating fetcher may deliver each batch only once.
    fetchBatch: async () => (++fetches === 1 ? [tx("once")] : []),
    decode,
    source: "pumpfun",
    intervalMs: 10,
    onError: (error) => {
      errors.push(error);
      if (errors.length === 1) rmdirSync(file);
    },
    sleep: (ms) => new Promise((resolve) => {
      delays.push(ms);
      wake = resolve;
    }),
  });

  try {
    await waitFor(() => delays.length === 1, "write failure backoff");
    assert.deepEqual(delays, [20]);
    assert.equal(errors.length, 1);
    assert.equal((errors[0] as NodeJS.ErrnoException).code, "EISDIR");
    assert.equal(events.size(), 0);
    assert.equal(handle.status().failures, 1);
    assert.equal(handle.status().runs, 0);
    wake!();

    await waitFor(() => delays.length === 2, "write retry");
    assert.equal(fetches, 1, "the failed batch is retained for retry");
    assert.deepEqual(delays, [20, 10]);
    assert.equal(handle.status().consecutiveFailures, 0);
    assert.equal(handle.status().runs, 1);
    assert.equal(handle.status().lastBatch?.stored, 1);
    assert.equal(events.size(), 1);
    const reloaded = new FileEventStore(file);
    assert.deepEqual(reloaded.all().map((event) => event.id), ["once:pumpfun:trade:0"]);
    assert.deepEqual(reloaded.tradesFor(MINT), events.tradesFor(MINT));

    wake!();
    await waitFor(() => delays.length === 3, "next fetch");
    assert.equal(fetches, 2);
    assert.equal(events.size(), 1);
  } finally {
    const stopping = handle.stop();
    wake?.();
    await stopping;
  }
});

test("status separates running from healthy", async () => {
  let calls = 0;
  const handle = startScheduler({
    store: store(),
    fetchBatch: async () => {
      calls += 1;
      if (calls === 1) throw new Error("first failure");
      return [];
    },
    decode,
    source: "pumpfun",
    intervalMs: 1,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 1))),
  });

  await waitFor(() => calls >= 3, "a recovery");
  await handle.stop();

  const status = handle.status();
  assert.equal(status.consecutiveFailures, 0, "recovered after the failure");
  assert.ok(status.lastSuccessAt !== null);
  assert.equal(status.running, false);
});

test("stopping waits for an in-flight batch and stores it", async () => {
  const events = store();
  let release: (() => void) | null = null;
  let fetchStarted = false;

  const handle = startScheduler({
    store: events,
    fetchBatch: async () => {
      fetchStarted = true;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return [tx("late")];
    },
    decode,
    source: "pumpfun",
    intervalMs: 1,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 1))),
  });

  await waitFor(() => fetchStarted, "the fetch to start");
  const stopping = handle.stop();
  release!();
  await stopping;

  // the batch that was in flight when stop was called is still written, not dropped
  assert.equal(events.size(), 1);
  assert.equal(handle.status().running, false);
});

test("stopping interrupts a pending backoff", async () => {
  let wake: (() => void) | undefined;
  let fetches = 0;
  const handle = startScheduler({
    store: store(),
    fetchBatch: async () => {
      fetches += 1;
      throw new Error("provider down");
    },
    decode,
    source: "pumpfun",
    intervalMs: 1_000,
    sleep: () => new Promise<void>((resolve) => { wake = resolve; }),
  });

  await waitFor(() => wake !== undefined, "backoff to start");
  let stopped = false;
  const stopping = handle.stop().then(() => { stopped = true; });
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(stopped, true, "stop finishes without waiting for the backoff");
    assert.equal(fetches, 1);
    assert.equal(handle.status().failures, 1);
  } finally {
    wake?.();
    await stopping;
  }
});

test("stopping signals a pending cooperative fetch without reporting a failure", async () => {
  let signal: AbortSignal | undefined;
  let release: (() => void) | undefined;
  const handle = startScheduler({
    store: store(),
    fetchBatch: (fetchSignal?: AbortSignal) => new Promise<RpcTransaction[]>((resolve, reject) => {
      signal = fetchSignal;
      release = () => resolve([]);
      fetchSignal?.addEventListener("abort", () => reject(fetchSignal.reason), { once: true });
    }),
    decode,
    source: "pumpfun",
    intervalMs: 1_000,
  });

  await waitFor(() => release !== undefined, "fetch to start");
  let stopped = false;
  const stopping = handle.stop().then(() => { stopped = true; });
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(signal?.aborted, true);
    assert.equal(stopped, true);
    assert.equal(handle.status().failures, 0);
    assert.equal(handle.status().lastError, null);
  } finally {
    release?.();
    await stopping;
  }
});

test("a fetch arriving after the shutdown deadline does not write", async () => {
  const events = store();
  let release: (() => void) | undefined;
  const deadline = new AbortController();
  const handle = startScheduler({
    store: events,
    fetchBatch: () => new Promise<RpcTransaction[]>((resolve) => {
      release = () => resolve([tx("too-late")]);
    }),
    decode,
    source: "pumpfun",
    intervalMs: 1_000,
  });

  await waitFor(() => release !== undefined, "fetch to start");
  const stop: (deadline?: AbortSignal) => Promise<void> = handle.stop;
  const stopping = stop(deadline.signal);
  deadline.abort();
  release!();
  await stopping;
  assert.equal(events.size(), 0);
  assert.equal(handle.status().running, false);
});
