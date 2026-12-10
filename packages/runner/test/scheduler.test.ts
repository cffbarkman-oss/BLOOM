import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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

test("AUD-097 validates scheduler timing configuration before invoking the fetcher", () => {
  const events = store();
  let fetches = 0;
  const options = {
    store: events,
    fetchBatch: async () => { fetches += 1; return []; },
    decode,
    source: "pumpfun" as const,
    intervalMs: 1_000,
  };
  for (const intervalMs of [0, -1, 1.5, NaN, Infinity, 2_147_483_648]) {
    assert.throws(() => startScheduler({ ...options, intervalMs }), RangeError);
  }
  for (const maxBackoffMs of [0, 500, NaN, Infinity, 2_147_483_648]) {
    assert.throws(() => startScheduler({ ...options, maxBackoffMs }), RangeError);
  }
  assert.equal(fetches, 0);
});

test("AUD-097 a long valid poll interval does not back off to a shorter delay", async () => {
  const delays: number[] = [];
  const handle = startScheduler({
    store: store(),
    fetchBatch: async () => { throw new Error("temporarily unavailable"); },
    decode,
    source: "pumpfun",
    intervalMs: 60_000,
    sleep: (ms) => { delays.push(ms); return new Promise<void>(() => {}); },
  });
  try {
    await waitFor(() => delays.length === 1, "first delay");
    assert.deepEqual(delays, [60_000]);
  } finally { await handle.stop(); }
});

test("AUD-097 serve startup validates flag arity and timer/port ranges before side effects", async () => {
  // The pure parser is tested directly, so even the negative controls cannot
  // create a store, start a server or issue development credentials.
  const { parseServeArgs } = await import(new URL("../../../../scripts/serve-args.mjs", import.meta.url).href) as {
    parseServeArgs(argv: string[]): unknown;
  };
  assert.deepEqual(parseServeArgs([]), {
    selfTest: false, port: 8080, dataDir: ".bark-data", intervalMs: 3000, fetcherPath: null,
  });
  assert.deepEqual(parseServeArgs(["--port", "0", "--data", "test-data", "--interval", "2147483647", "--fetcher", "./synthetic.mjs"]), {
    selfTest: false, port: 0, dataDir: "test-data", intervalMs: 2147483647, fetcherPath: "./synthetic.mjs",
  });
  for (const argv of [
    ["--fetcher"], ["--data"], ["--port"], ["--interval"], ["--data", "--self-test"],
    ["--data", ""], ["--fetcher", " "], ["--interval", "0"], ["--interval", "-1"],
    ["--interval", "1.5"], ["--interval", "NaN"], ["--interval", "2147483648"],
    ["--port", "-1"], ["--port", "65536"], ["--port", "1.5"], ["--port", "Infinity"],
    ["--self-test", "true"], ["--interval", "100", "--interval", "200"], ["--bogus"],
    ["--venues", "synthetic.json"], ["--venues-max-age", "42"],
  ]) {
    assert.throws(() => parseServeArgs(argv), Error, argv.join(" "));
  }
});

test("AUD-097 launcher rejects invalid startup flags before creating a data directory", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-serve-args-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const data = join(dir, "uncreated");
  const launcher = fileURLToPath(new URL("../../../../scripts/serve.mjs", import.meta.url));
  for (const args of [["--fetcher"], ["--interval", "0"], ["--port", "65536"]]) {
    const result = spawnSync(process.execPath, [launcher, "--data", data, ...args], {
      encoding: "utf8", timeout: 10_000, env: {},
    });
    assert.ifError(result.error);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /^serve: /);
    assert.equal(result.stdout, "");
    assert.equal(existsSync(data), false);
  }
});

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

test("a failing fetch backs off exponentially up to the ceiling", async (t) => {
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
  assert.equal(status.lastError, "internal", "status exposes a bounded diagnostic category");
  assert.equal(status.lastSuccessAt, null);

  // F8: a plain fetch failure (no provider evidence) falls back to a single one-shot
  // unknown fetch gap. These subtests gate each poll on a controlled sleep; no network.
  await t.test("F8: a plain fetch failure persists one unknown fetch gap, not one per retry", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bark-sched-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "events.jsonl");
    const events = new FileEventStore(file);
    const wakes: Array<() => void> = [];
    const handle = startScheduler({
      store: events,
      fetchBatch: async () => { throw new Error("synthetic provider down"); },
      decode,
      source: "pumpfun",
      intervalMs: 10,
      sleep: () => new Promise<void>((resolve) => { wakes.push(resolve); }),
    });
    const step = async (count: number) => {
      for (let i = 0; i < 500 && wakes.length < count; i += 1) await new Promise((r) => setImmediate(r));
      assert.equal(wakes.length, count, "expected " + count + " gated sleeps");
    };
    const journal = () => readFileSync(file + ".history-gaps.jsonl", "utf8").trim().split("\n").map((line) => JSON.parse(line));
    try {
      await step(1);
      assert.equal(handle.status().failures, 1);
      assert.deepEqual(journal(), [{ source: "pumpfun", slot: null, reason: "fetch-unavailable" }]);
      // A null slot cannot bound an interval; it marks the extent unknown instead.
      assert.equal(handle.status().history?.unknownExtent, true);
      assert.deepEqual(handle.status().history?.unknownIntervals, []);
      wakes[0]();
      await step(2);
      wakes[1]();
      await step(3);
      assert.equal(handle.status().failures, 3);
      assert.equal(journal().length, 1, "repeated evidence-less failures must not duplicate the unknown gap");
    } finally {
      await handle.stop();
    }
  });

  await t.test("F8: the one-shot unknown gap flag resets after a successful fetch", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bark-sched-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "events.jsonl");
    const events = new FileEventStore(file);
    const wakes: Array<() => void> = [];
    let fetches = 0;
    const handle = startScheduler({
      store: events,
      fetchBatch: async () => {
        fetches += 1;
        if (fetches === 2) return [];
        throw new Error("synthetic provider down");
      },
      decode,
      source: "pumpfun",
      intervalMs: 10,
      sleep: () => new Promise<void>((resolve) => { wakes.push(resolve); }),
    });
    const step = async (count: number) => {
      for (let i = 0; i < 500 && wakes.length < count; i += 1) await new Promise((r) => setImmediate(r));
      assert.equal(wakes.length, count, "expected " + count + " gated sleeps");
    };
    const journal = () => readFileSync(file + ".history-gaps.jsonl", "utf8").trim().split("\n").map((line) => JSON.parse(line));
    try {
      await step(1);
      assert.equal(journal().length, 1);
      wakes[0]();
      await step(2);
      assert.equal(handle.status().runs, 1, "the successful fetch resets the one-shot flag");
      assert.equal(journal().length, 1);
      wakes[1]();
      await step(3);
      assert.equal(handle.status().failures, 2);
      assert.deepEqual(journal(), [
        { source: "pumpfun", slot: null, reason: "fetch-unavailable" },
        { source: "pumpfun", slot: null, reason: "fetch-unavailable" },
      ], "a new outage after a successful fetch records a fresh unknown gap");
    } finally {
      await handle.stop();
    }
  });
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
    assert.equal(handle.status().lastError, "EISDIR");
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

test("a persistent decoder failure leaves a recoverable gap and does not block later polls", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-sched-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.jsonl");
  const events = new FileEventStore(file);
  let fetches = 0;
  let badAttempts = 0;
  let transientAttempts = 0;
  const delays: number[] = [];
  let wake: (() => void) | undefined;
  const handle = startScheduler({
    store: events,
    fetchBatch: async () => ++fetches === 1 ? [tx("a"), tx("bad"), tx("transient")] : [tx("c")],
    decode: (record) => {
      if (record.signature === "bad") {
        badAttempts += 1;
        throw new Error("unsupported record");
      }
      if (record.signature === "transient" && ++transientAttempts === 1) throw new Error("temporary failure");
      return decode();
    },
    source: "pumpfun",
    intervalMs: 10,
    sleep: (ms) => new Promise((resolve) => {
      delays.push(ms);
      wake = resolve;
    }),
  });

  try {
    await waitFor(() => delays.length === 1, "first batch");
    assert.deepEqual(new FileEventStore(file).all().map((event) => event.signature), ["a", "transient"]);
    assert.equal(fetches, 1);
    assert.equal(badAttempts, 2, "retry the decoder at most once");
    assert.equal(transientAttempts, 2, "a transient decoder failure can recover");
    assert.equal(handle.status().lastBatch?.indexed, 2);
    assert.equal(handle.status().lastBatch?.unclassified, 1);
    assert.deepEqual(handle.status().lastBatch?.unclassifiedReasons, { "decode-error": 1 });
    assert.deepEqual(delays, [10]);

    wake!();
    await waitFor(() => delays.length === 2, "next poll");
    assert.equal(fetches, 2);
    assert.equal(badAttempts, 2);
    assert.deepEqual(new FileEventStore(file).all().map((event) => event.signature), ["a", "transient", "c"]);
    const gaps = readFileSync(file + ".decode-failures.jsonl", "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(gaps, [{ source: "pumpfun", signature: "bad", slot: 1, reason: "decode-error", attempts: 2 }]);
  } finally {
    const stopping = handle.stop();
    wake?.();
    await stopping;
  }
});

test("failed gap and event writes retain the decoded batch without running the decoder again", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-sched-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.jsonl");
  const gapsFile = file + ".decode-failures.jsonl";
  const events = new FileEventStore(file);
  mkdirSync(gapsFile);
  mkdirSync(file);

  let fetches = 0;
  const attempts: string[] = [];
  const errors: unknown[] = [];
  const delays: number[] = [];
  let wake: (() => void) | undefined;
  const handle = startScheduler({
    store: events,
    fetchBatch: async () => ++fetches === 1 ? [tx("ok"), tx("bad")] : [],
    decode: (record) => {
      attempts.push(record.signature);
      if (record.signature === "bad") throw new Error("unsupported record");
      return decode();
    },
    source: "pumpfun",
    intervalMs: 10,
    onError: (error) => errors.push(error),
    sleep: (ms) => new Promise((resolve) => {
      delays.push(ms);
      wake = resolve;
    }),
  });

  try {
    await waitFor(() => delays.length === 1, "gap write failure");
    assert.equal((errors[0] as NodeJS.ErrnoException).code, "EISDIR");
    assert.equal(handle.status().runs, 0);
    rmdirSync(gapsFile);
    // An interrupted earlier diagnostic write must not consume a later recoverable gap.
    writeFileSync(gapsFile, '{"source":');
    wake!();
    await waitFor(() => delays.length === 2, "event write failure");
    assert.equal((errors[1] as NodeJS.ErrnoException).code, "EISDIR");
    assert.equal(handle.status().runs, 0);
    rmdirSync(file);
    wake!();
    await waitFor(() => delays.length === 3, "successful write retry");
    assert.deepEqual(delays, [20, 40, 10]);
    assert.equal(fetches, 1);
    assert.deepEqual(attempts, ["ok", "bad", "bad"]);
    assert.equal(handle.status().lastBatch?.stored, 1);
    assert.equal(handle.status().lastBatch?.unclassified, 1);
    assert.equal(handle.status().consecutiveFailures, 0);
    assert.deepEqual(new FileEventStore(file).all().map((event) => event.signature), ["ok"]);
    const [torn, ...gaps] = readFileSync(gapsFile, "utf8").trim().split("\n");
    assert.equal(torn, '{"source":');
    assert.deepEqual(gaps.map((line) => JSON.parse(line)), [{ source: "pumpfun", signature: "bad", slot: 1, reason: "decode-error", attempts: 2 }]);
  } finally {
    const stopping = handle.stop();
    wake?.();
    await stopping;
  }
});

test("status separates running from healthy", async (t) => {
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

  // F9: an unexpected fault outside the retry try/catch terminates the loop and must be
  // visible as loopFailed, distinct from an orderly stop or a provider outage.
  await t.test("F9: an unexpected loop fault sets loopFailed and halts the loop", async () => {
    const handle = startScheduler({
      store: store(),
      fetchBatch: async () => [],
      decode,
      source: "pumpfun",
      intervalMs: 10,
      // The injected sleep sits outside the loop's try/catch; a rejection here is an
      // unexpected loop fault, not a provider failure handled by backoff.
      sleep: () => Promise.reject(Object.assign(new Error("synthetic sleep fault"), { code: "EIO" })),
    });
    await waitFor(() => handle.status().loopFailed === true, "the loop fault");
    const faulted = handle.status();
    assert.equal(faulted.loopFailed, true);
    assert.equal(faulted.running, false, "the faulted loop is no longer running");
    assert.equal(faulted.lastError, "EIO", "the fault is reported as a bounded diagnostic category");
    await handle.stop();
    assert.equal(handle.status().loopFailed, true, "an orderly stop does not clear the fault flag");
  });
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

test("a fetch arriving after the shutdown deadline does not write", async (t) => {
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
  await assert.rejects(stopping, /unpersisted/i);
  assert.equal(events.size(), 0);
  assert.equal(handle.status().running, false);
  assert.equal(handle.status().pendingTransactions, 1, "the late batch remains visible as unpersisted");

  // F9: when the retained fetch-gap evidence itself cannot be written, stop must reject
  // with the distinct "unpersisted history evidence" fault, not claim a clean shutdown.
  await t.test("F9: stop rejects when the retained fetch-gap evidence cannot be persisted", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bark-sched-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "events.jsonl");
    const events = new FileEventStore(file);
    // Obstruct the history-gaps sidecar so the evidence write fails with EISDIR.
    mkdirSync(file + ".history-gaps.jsonl");
    const handle = startScheduler({
      store: events,
      fetchBatch: async () => {
        throw Object.assign(new Error("synthetic provider down"), {
          historyGaps: [{ signature: "gap-sig", slot: 7, reason: "fetch-unavailable", attempts: 1 }],
        });
      },
      decode,
      source: "pumpfun",
      intervalMs: 10,
      sleep: () => new Promise<void>(() => {}),
    });
    await waitFor(() => handle.status().failures >= 1, "the fetch failure to be recorded");
    // The evidence write failed and the gap is retained in memory; stop must not claim success.
    await assert.rejects(handle.stop(), /unpersisted history evidence/i);
    assert.equal(handle.status().running, false);
    assert.equal(events.size(), 0);
  });
});

test("AUD-107 a diagnostic observer is isolated from scheduler recovery", async () => {
  for (const onError of [
    () => { throw new Error("diagnostic unavailable"); },
    async () => { throw new Error("diagnostic unavailable"); },
  ]) {
    const events = store();
    const delays: number[] = [];
    let wake: () => void = () => {};
    let attempts = 0;
    const handle = startScheduler({
      store: events,
      fetchBatch: async () => {
        if (++attempts === 1) throw Object.assign(new Error("provider unavailable"), { code: "EIO" });
        return [tx("recovered")];
      },
      decode,
      source: "pumpfun",
      intervalMs: 10,
      onError,
      sleep: (ms) => new Promise((resolve) => { delays.push(ms); wake = resolve; }),
    });
    try {
      await waitFor(() => delays.length === 1 || !handle.status().running, "first recovery delay");
      assert.equal(handle.status().running, true);
      assert.equal(handle.status().lastError, "EIO", "the original failure category survives observer failure");
      assert.deepEqual(delays, [20]);
      wake();
      await waitFor(() => handle.status().runs === 1, "successful retry");
      assert.equal(events.size(), 1);
      assert.equal(handle.status().failures, 1);
      assert.equal(handle.status().consecutiveFailures, 0);
      assert.equal(handle.status().lastError, null);
      assert.deepEqual(delays, [20, 10]);
    } finally {
      await handle.stop();
    }
  }
});
