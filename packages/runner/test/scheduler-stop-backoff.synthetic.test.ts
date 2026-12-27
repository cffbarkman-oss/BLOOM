/**
 * The concurrency contract of startScheduler, pinned with an injected clock and an injected sleep.
 *
 * Every test drives the loop by hand: `now` reads a fake clock, `sleep` parks until the test
 * wakes it (and only then advances the clock by the requested delay), and fetches resolve
 * when the test says so. No timer is armed and no wall-clock time is read: each assertion
 * covers one exact step of the loop. `turn()` waits one macrotask, which only lets the
 * microtasks queued so far run. A stop or a write that needs more than that is not "prompt".
 *
 * The store is a real FileEventStore in a fresh temporary directory, reopened where a test
 * claims something was, or was not, persisted. Each test has a 5 s timeout, so a hung loop
 * fails its own test rather than hanging the run.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { inspect } from "node:util";
import type { RpcTransaction } from "@bark/indexer";
import { createLogger, createObservabilityMetrics } from "@bark/telemetry";
import { FileEventStore } from "../src/store.js";
import { startScheduler, type SchedulerHandle, type SchedulerOptions, type SchedulerStatus } from "../src/scheduler.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const START = 1_700_000_000_000;

function tx(signature: string, slot = 1): RpcTransaction {
  return {
    signature,
    slot,
    blockTime: 1_700_000_000,
    transaction: { message: { accountKeys: ["A", "B"] } },
    meta: { err: null },
  };
}

const decode = () => [{ mint: MINT, price: 1, baseSize: 10n, quoteSize: 10n }];

/** One macrotask: every microtask queued before it has run. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

/** Observe a promise's settlement without awaiting it (and without leaving a rejection unhandled). */
function watch(promise: Promise<unknown>) {
  const state = { settled: false, rejected: false, value: undefined as unknown };
  promise.then(
    (value) => { state.settled = true; state.value = value; },
    (error: unknown) => { state.settled = true; state.rejected = true; state.value = error; },
  );
  return state;
}

/** The consumer side of freshness, as packages/server/src/health.ts applies it to a running
 * scheduler that has no failures. It is fresh while the last success is at most one window old. */
function isStale(status: SchedulerStatus, at: number): boolean {
  return status.lastSuccessAt === null || at - status.lastSuccessAt > status.freshnessWindowMs!;
}

/** Failures the provider throws in these tests. Their distinct text is never forwarded anywhere. */
const RAW = "raw-provider-text-must-not-be-forwarded";
const providerDown = () => Object.assign(new Error(RAW), { code: "EIO" });

interface Rig {
  readonly file: string;
  readonly events: FileEventStore;
  readonly clock: { now: number };
  /** Every delay the loop asked to sleep, in order. */
  readonly delays: number[];
  /** The status and the clock at each sleep entry, which is right after an attempt settled. */
  readonly seen: Array<{ at: number; status: SchedulerStatus }>;
  /** Every line the injected logger emitted. */
  readonly logs: string[];
  /** Resolves once the loop has entered its count-th sleep. */
  sleeping(count: number): Promise<void>;
  /** End the current sleep and advance the clock by the delay it asked for. */
  wake(): void;
  start(options: Partial<SchedulerOptions> & Pick<SchedulerOptions, "fetchBatch">): SchedulerHandle;
}

function rig(t: TestContext): Rig {
  const dir = mkdtempSync(join(tmpdir(), "bark-sched-stop-"));
  const file = join(dir, "events.synthetic.jsonl");
  const events = new FileEventStore(file);
  const clock = { now: START };
  const delays: number[] = [];
  const seen: Rig["seen"] = [];
  const logs: string[] = [];
  const waiters: Array<{ count: number; resolve: () => void }> = [];
  let wakeCurrent: (() => void) | null = null;
  let handle: SchedulerHandle | null = null;
  t.after(() => {
    // Never wait in cleanup: a regression that hangs the loop must fail its test, not the run.
    void handle?.stop(AbortSignal.abort()).catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  const sleep = (ms: number): Promise<void> => {
    delays.push(ms);
    if (handle !== null) seen.push({ at: clock.now, status: handle.status() });
    const asleep = new Promise<void>((resolve) => {
      wakeCurrent = () => { wakeCurrent = null; clock.now += ms; resolve(); };
    });
    for (const waiter of waiters.splice(0)) {
      if (delays.length >= waiter.count) waiter.resolve();
      else waiters.push(waiter);
    }
    return asleep;
  };
  return {
    file, events, clock, delays, seen, logs,
    sleeping: (count) => delays.length >= count
      ? Promise.resolve()
      : new Promise<void>((resolve) => { waiters.push({ count, resolve }); }),
    wake: () => {
      assert.ok(wakeCurrent, "the loop is not sleeping");
      wakeCurrent();
    },
    start: (options) => {
      handle = startScheduler({
        store: events,
        decode,
        source: "pumpfun",
        intervalMs: 1_000,
        now: () => clock.now,
        sleep,
        logger: createLogger("scheduler", { sink: (line) => { logs.push(line); }, salt: "synthetic" }),
        metrics: createObservabilityMetrics(),
        ...options,
      });
      return handle;
    },
  };
}

/** A fetcher that rejects with the signal's own reason when stop() aborts it. */
function cooperative(signal: AbortSignal): Promise<RpcTransaction[]> {
  return new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/** Drive the loop through `count` sleeps, waking every sleep except the final one. */
async function drive(r: Rig, count: number): Promise<void> {
  for (let n = 1; n <= count; n += 1) {
    await r.sleeping(n);
    if (n < count) r.wake();
  }
}

const row = (status: SchedulerStatus) =>
  [status.runs, status.failures, status.consecutiveFailures, status.nextDelayMs, status.lastError];

describe("startScheduler concurrency contract", () => {
  describe("stop()", () => {
    test("aborts the in-flight fetch signal once and resolves without a failure", { timeout: 5_000 }, async (t) => {
      const r = rig(t);
      let signal: AbortSignal | undefined;
      let fetches = 0;
      let aborts = 0;
      const handle = r.start({
        fetchBatch: (fetchSignal) => {
          fetches += 1;
          signal = fetchSignal;
          fetchSignal.addEventListener("abort", () => { aborts += 1; });
          return cooperative(fetchSignal);
        },
      });
      // The first fetch starts synchronously inside startScheduler.
      assert.equal(fetches, 1);
      assert.ok(signal);
      assert.equal(signal.aborted, false);

      const stopped = watch(handle.stop());
      assert.equal(signal.aborted, true, "stop() requests cancellation before it awaits anything");
      assert.equal((signal.reason as Error).name, "AbortError");
      assert.equal(aborts, 1);
      await turn();
      assert.deepEqual(stopped, { settled: true, rejected: false, value: undefined });

      const status = handle.status();
      assert.equal(status.running, false);
      assert.equal(status.loopFailed, false);
      assert.deepEqual(row(status), [0, 0, 0, 1_000, null], "a requested cancellation is not a provider failure");
      assert.equal(status.lastRunAt, null);
      assert.equal(status.pendingTransactions, 0);
      assert.deepEqual(r.delays, [], "the loop never slept after the cancelled fetch");
      const reopened = new FileEventStore(r.file);
      assert.equal(reopened.size(), 0);
      assert.equal(reopened.historyStatus().unknownExtent, false, "a cancelled fetch records no fetch gap");

      await handle.stop();
      assert.equal(aborts, 1, "a later stop() does not abort again");
      assert.equal(fetches, 1, "and starts no new fetch");
    });

    test("concurrent stop() calls all wait for the one in-flight batch and settle together", { timeout: 5_000 }, async (t) => {
      const r = rig(t);
      const batch = deferred<RpcTransaction[]>();
      let fetches = 0;
      let aborts = 0;
      const handle = r.start({
        // This fetcher ignores the signal: a delivered batch must still be written exactly once.
        fetchBatch: (signal) => {
          fetches += 1;
          signal.addEventListener("abort", () => { aborts += 1; });
          return batch.promise;
        },
      });
      // Each call returns its own promise, and all of them wait on the one loop promise.
      const calls = [handle.stop(), handle.stop(), handle.stop()];
      const states = calls.map(watch);
      assert.equal(aborts, 1, "one abort however many stop() calls ask for it");
      assert.equal(handle.status().running, false);
      await turn();
      assert.deepEqual(states.map((s) => s.settled), [false, false, false],
        "no stop() returns while the in-flight batch could still be written");

      r.clock.now += 250;
      batch.resolve([tx("in-flight", 7)]);
      await turn();
      assert.deepEqual(states.map((s) => [s.settled, s.rejected]), [[true, false], [true, false], [true, false]],
        "every concurrent stop() settles in the same turn and with the same outcome");
      await Promise.all(calls);

      assert.equal(fetches, 1);
      assert.deepEqual(r.delays, []);
      const status = handle.status();
      assert.deepEqual(row(status), [1, 0, 0, 1_000, null]);
      assert.equal(status.lastRunAt, START);
      assert.equal(status.lastSuccessAt, START + 250);
      assert.equal(status.pendingTransactions, 0);
      const reopened = new FileEventStore(r.file);
      assert.deepEqual(reopened.all().map((event) => event.signature), ["in-flight"]);
      assert.deepEqual(reopened.historyStatus().unknownIntervals, [], "the pending marker was cleared");
    });

    test("a deadline given to any concurrent stop() binds them all", { timeout: 5_000 }, async (t) => {
      const r = rig(t);
      const batch = deferred<RpcTransaction[]>();
      let fetchSignal: AbortSignal | undefined;
      const handle = r.start({
        fetchBatch: (signal) => { fetchSignal = signal; return batch.promise; },
      });
      // Live deadlines come before and after the expired one, so neither the first
      // nor the last deadline given decides.
      const calls = [
        handle.stop(new AbortController().signal),
        handle.stop(),
        handle.stop(AbortSignal.abort()),
        handle.stop(new AbortController().signal),
      ];
      const states = calls.map(watch);
      assert.equal(fetchSignal?.aborted, true);
      await turn();
      assert.deepEqual(states.map((s) => s.settled), [false, false, false, false]);

      batch.resolve([tx("too-late", 7)]);
      for (const call of calls) {
        await assert.rejects(call, { message: "indexer stopped with unpersisted history" },
          "every stop() is bound by the expired deadline, whichever call passed it in");
      }

      const status = handle.status();
      assert.equal(status.pendingTransactions, 1, "the late batch stays visible as unpersisted");
      assert.deepEqual(status.history?.unknownIntervals, [{ from: 7, to: 7, status: "unknown" }]);
      assert.equal(status.runs, 0);
      assert.equal(status.failures, 0);
      const reopened = new FileEventStore(r.file);
      assert.equal(reopened.size(), 0, "nothing is written past the deadline");
      assert.deepEqual(reopened.historyStatus().unknownIntervals, [], "not even the pending marker");
    });

    test("an already-aborted deadline returns promptly from a backoff sleep", { timeout: 5_000 }, async (t) => {
      const r = rig(t);
      let fetches = 0;
      const handle = r.start({
        fetchBatch: async () => { fetches += 1; throw providerDown(); },
      });
      await r.sleeping(1);
      assert.equal(handle.status().failures, 1);

      const stopped = watch(handle.stop(AbortSignal.abort()));
      await turn();
      assert.deepEqual(stopped, { settled: true, rejected: false, value: undefined },
        "stop() does not wait for the 2 s backoff, which is never woken");
      assert.equal(handle.status().running, false);

      // Ending the abandoned sleep afterwards must not start another attempt.
      r.wake();
      await turn();
      assert.equal(fetches, 1);
      assert.deepEqual(r.delays, [2_000]);
      assert.deepEqual(row(handle.status()), [0, 1, 1, 2_000, "EIO"]);
    });

    test("an already-aborted deadline returns promptly from a cooperative fetch and records no gap", { timeout: 5_000 }, async (t) => {
      const r = rig(t);
      let fetches = 0;
      const handle = r.start({
        // A library-style AbortError, not the signal's own reason.
        fetchBatch: (signal) => new Promise((_, reject) => {
          fetches += 1;
          signal.addEventListener("abort", () => {
            reject(Object.assign(new Error("request cancelled"), { name: "AbortError" }));
          }, { once: true });
        }),
      });
      const stopped = watch(handle.stop(AbortSignal.abort()));
      await turn();
      assert.deepEqual(stopped, { settled: true, rejected: false, value: undefined });
      assert.equal(fetches, 1);
      assert.deepEqual(row(handle.status()), [0, 0, 0, 1_000, null]);
      assert.deepEqual(r.delays, []);
      assert.equal(new FileEventStore(r.file).historyStatus().unknownExtent, false);
    });

    test("stop() called from inside onError ends recovery without a deadlock", { timeout: 5_000 }, async (t) => {
      const r = rig(t);
      let fetches = 0;
      let stopping: Promise<void> | undefined;
      const handle: SchedulerHandle = r.start({
        fetchBatch: async () => { fetches += 1; throw providerDown(); },
        onError: () => { stopping ??= handle.stop(); },
      });
      await turn();
      assert.ok(stopping, "onError ran");
      const stopped = watch(stopping);
      await turn();
      assert.deepEqual(stopped, { settled: true, rejected: false, value: undefined });
      assert.equal(fetches, 1);
      assert.deepEqual(r.delays, [], "the loop ends before its backoff sleep");
      const status = handle.status();
      assert.equal(status.running, false);
      assert.equal(status.loopFailed, false);
      assert.deepEqual(row(status), [0, 1, 1, 2_000, "EIO"]);
    });

    test("stop() called from inside the fetcher still persists the batch that it delivers", { timeout: 5_000 }, async (t) => {
      const r = rig(t);
      let fetches = 0;
      let abortedInside: boolean | undefined;
      let stopping: Promise<void> | undefined;
      const handle: SchedulerHandle = r.start({
        fetchBatch: async (signal) => {
          fetches += 1;
          await null; // startScheduler has returned, so the handle exists.
          stopping = handle.stop();
          abortedInside = signal.aborted;
          return [tx("delivered")];
        },
      });
      await turn();
      assert.ok(stopping);
      await stopping;
      assert.equal(abortedInside, true);
      assert.equal(fetches, 1);
      assert.deepEqual(r.delays, []);
      assert.deepEqual(row(handle.status()), [1, 0, 0, 1_000, null]);
      assert.deepEqual(new FileEventStore(r.file).all().map((event) => event.signature), ["delivered"]);
    });
  });

  describe("backoff", () => {
    test("doubles from the interval to the default 30 s ceiling and counts each failure", { timeout: 5_000 }, async (t) => {
      const r = rig(t);
      const handle = r.start({ fetchBatch: async () => { throw providerDown(); } });
      await drive(r, 7);
      assert.deepEqual(r.delays, [2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
      assert.deepEqual(r.seen.map(({ status }) => row(status)), [
        [0, 1, 1, 2_000, "EIO"],
        [0, 2, 2, 4_000, "EIO"],
        [0, 3, 3, 8_000, "EIO"],
        [0, 4, 4, 16_000, "EIO"],
        [0, 5, 5, 30_000, "EIO"],
        [0, 6, 6, 30_000, "EIO"],
        [0, 7, 7, 30_000, "EIO"],
      ]);
      // Each attempt starts when the previous backoff ends.
      assert.deepEqual(r.seen.map(({ status }) => status.lastRunAt! - START),
        [0, 2_000, 6_000, 14_000, 30_000, 60_000, 90_000]);
      assert.ok(r.seen.every(({ status }) => status.lastSuccessAt === null && status.running));
      await handle.stop();
    });

    test("a ceiling equal to the interval holds the delay constant", { timeout: 5_000 }, async (t) => {
      // Above 30 s the default ceiling is the interval itself, so a failure never polls sooner.
      const long = rig(t);
      const slow = long.start({ intervalMs: 45_000, fetchBatch: async () => { throw providerDown(); } });
      await drive(long, 4);
      assert.deepEqual(long.delays, [45_000, 45_000, 45_000, 45_000]);
      assert.deepEqual(long.seen.map(({ status }) => status.consecutiveFailures), [1, 2, 3, 4]);
      await slow.stop();

      const exact = rig(t);
      const flat = exact.start({
        intervalMs: 5_000, maxBackoffMs: 5_000, fetchBatch: async () => { throw providerDown(); },
      });
      await drive(exact, 3);
      assert.deepEqual(exact.delays, [5_000, 5_000, 5_000]);
      await flat.stop();
    });

    test("resets to the interval after a success and keeps runs and failures exact", { timeout: 5_000 }, async (t) => {
      const r = rig(t);
      const script = "FFSFFFFSS";
      let attempt = 0;
      const handle = r.start({
        intervalMs: 100,
        maxBackoffMs: 1_000,
        fetchBatch: async () => {
          const step = script[attempt];
          attempt += 1;
          if (step === "F") throw providerDown();
          return [tx("ok-" + attempt)];
        },
      });
      await drive(r, script.length);
      assert.deepEqual(r.delays, [200, 400, 100, 200, 400, 800, 1_000, 100, 100]);
      assert.deepEqual(r.seen.map(({ status }) => row(status)), [
        [0, 1, 1, 200, "EIO"],
        [0, 2, 2, 400, "EIO"],
        [1, 2, 0, 100, null],
        [1, 3, 1, 200, "EIO"],
        [1, 4, 2, 400, "EIO"],
        [1, 5, 3, 800, "EIO"],
        [1, 6, 4, 1_000, "EIO"],
        [2, 6, 0, 100, null],
        [3, 6, 0, 100, null],
      ]);
      // A failure keeps the last success; a success moves it to the clock after its write.
      assert.deepEqual(r.seen.map(({ status }) => status.lastSuccessAt === null ? null : status.lastSuccessAt - START),
        [null, null, 600, 600, 600, 600, 600, 3_100, 3_200]);
      assert.deepEqual(new FileEventStore(r.file).all().map((event) => event.signature), ["ok-3", "ok-8", "ok-9"]);
      await handle.stop();
    });

    test("a failure count past the float range stays at the ceiling, then one success resets it", { timeout: 5_000 }, async (t) => {
      // 2 ** 1100 is Infinity. The delay must stay at the finite ceiling and never become NaN or 0.
      const outage = 1_100;
      const r = rig(t);
      let fetches = 0;
      const delays: number[] = [];
      const parked = deferred<void>();
      const resumed = deferred<void>();
      const resume = deferred<void>();
      const handle = r.start({
        fetchBatch: async () => {
          fetches += 1;
          if (fetches > outage) return [tx("recovered")];
          throw providerDown();
        },
        // Zero-delay until the outage ends, so the whole outage runs in one test step.
        sleep: (ms) => {
          delays.push(ms);
          if (delays.length < outage) return Promise.resolve();
          if (delays.length === outage) { parked.resolve(); return resume.promise; }
          resumed.resolve();
          return new Promise<void>(() => {});
        },
      });
      await parked.promise;
      assert.equal(delays.length, outage);
      assert.deepEqual(delays.slice(0, 6), [2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
      assert.ok(delays.slice(4).every((ms) => ms === 30_000), "the ceiling holds for the whole outage");
      const down = handle.status();
      assert.deepEqual(row(down), [0, outage, outage, 30_000, "EIO"]);
      assert.equal(down.running, true);
      assert.equal(down.loopFailed, false);
      assert.equal(new FileEventStore(r.file).historyStatus().unknownExtent, true,
        "the evidence-less outage is recorded as one unknown fetch gap");

      resume.resolve();
      await resumed.promise;
      assert.equal(delays[outage], 1_000);
      assert.deepEqual(row(handle.status()), [1, outage, 0, 1_000, null]);
      assert.equal(fetches, outage + 1);
      await handle.stop();
    });
  });

  describe("freshness", () => {
    test("lastSuccessAt marks the finished write, and a hung fetch turns stale past the window", { timeout: 5_000 }, async (t) => {
      const r = rig(t);
      const hung = deferred<RpcTransaction[]>();
      let fetches = 0;
      const handle = r.start({
        intervalMs: 10_000,
        fetchBatch: async () => {
          fetches += 1;
          if (fetches > 1) return hung.promise;
          r.clock.now += 400; // provider latency inside the attempt
          return [tx("first")];
        },
      });
      await r.sleeping(1);
      const fresh = r.seen[0]!.status;
      assert.equal(fresh.lastRunAt, START, "the attempt is dated by its start");
      assert.equal(fresh.lastSuccessAt, START + 400, "freshness counts from the finished write");
      assert.equal(fresh.freshnessWindowMs, 30_000, "the default window is three 10 s intervals");

      r.wake();
      await turn();
      assert.equal(fetches, 2, "the second fetch is in flight and never returns");
      // Nothing about a hung provider looks like a failure. Only freshness can show it.
      r.clock.now = START + 400 + 30_000;
      const atWindow = handle.status();
      assert.equal(atWindow.running, true);
      assert.deepEqual(row(atWindow), [1, 0, 0, 10_000, null]);
      assert.equal(atWindow.lastRunAt, START, "an unsettled attempt does not move lastRunAt");
      assert.equal(atWindow.lastSuccessAt, START + 400);
      assert.equal(isStale(atWindow, r.clock.now), false, "exactly one window old is still fresh");

      r.clock.now += 1;
      const pastWindow = handle.status();
      assert.equal(pastWindow.lastSuccessAt, START + 400);
      assert.equal(pastWindow.freshnessWindowMs, 30_000);
      assert.equal(isStale(pastWindow, r.clock.now), true, "one millisecond past the window is stale");
    });

    test("failures never refresh lastSuccessAt and the window stays fixed as backoff outgrows it", { timeout: 5_000 }, async (t) => {
      const r = rig(t);
      let fetches = 0;
      const handle = r.start({
        freshnessWindowMs: 5_000,
        fetchBatch: async () => {
          fetches += 1;
          if (fetches === 1) return [tx("only-success")];
          throw providerDown();
        },
      });
      await drive(r, 6);
      assert.deepEqual(r.seen.map(({ at }) => at - START), [0, 1_000, 3_000, 7_000, 15_000, 31_000]);
      assert.deepEqual(r.seen.map(({ status }) => status.nextDelayMs), [1_000, 2_000, 4_000, 8_000, 16_000, 30_000]);
      assert.ok(r.seen.every(({ status }) => status.lastSuccessAt === START && status.freshnessWindowMs === 5_000));
      assert.deepEqual(r.seen.map(({ status }) => status.lastRunAt! - START), [0, 1_000, 3_000, 7_000, 15_000, 31_000]);
      assert.deepEqual(r.seen.map(({ at, status }) => isStale(status, at)), [false, false, false, true, true, true]);
      await handle.stop();
    });
  });

  describe("onError", () => {
    const observers: Array<[string, () => unknown]> = [
      ["throws", () => { throw new Error("observer unavailable"); }],
      ["rejects", async () => { throw new Error("observer unavailable"); }],
    ];
    for (const [label, observer] of observers) {
      test("an observer that " + label + " interrupts neither backoff nor recovery", { timeout: 5_000 }, async (t) => {
        const r = rig(t);
        let attempt = 0;
        let calls = 0;
        const handle = r.start({
          fetchBatch: async () => {
            attempt += 1;
            if (attempt <= 2) throw providerDown();
            return [tx("recovered")];
          },
          onError: () => { calls += 1; return observer(); },
        });
        await drive(r, 3);
        // Let an unhandled observer rejection surface inside this test rather than after it ends.
        await turn();
        assert.equal(calls, 2);
        assert.deepEqual(r.delays, [2_000, 4_000, 1_000]);
        assert.deepEqual(r.seen.map(({ status }) => row(status)), [
          [0, 1, 1, 2_000, "EIO"],
          [0, 2, 2, 4_000, "EIO"],
          [1, 2, 0, 1_000, null],
        ], "the provider's category survives the observer's own failure");
        assert.ok(r.seen.every(({ status }) => status.running && status.loopFailed === false));
        assert.equal(new FileEventStore(r.file).size(), 1);
        await handle.stop();
      });
    }

    test("receives a fixed diagnostic, never the provider's exception, text or getters", { timeout: 5_000 }, async (t) => {
      const r = rig(t);
      let getterReads = 0;
      const withGetter = new Error(RAW);
      Object.defineProperty(withGetter, "code", { get: () => { getterReads += 1; return "EIO"; } });
      const cases: Array<[unknown, string]> = [
        [Object.assign(new Error(RAW), { code: "EIO", cause: new Error(RAW), detail: RAW }), "EIO"],
        [Object.assign(new Error(RAW), { code: "ECONNRESET" }), "internal"],
        [Object.assign(new Error(RAW), { code: RAW }), "internal"],
        [withGetter, "internal"],
        [new Proxy(Object.assign(new Error(RAW), { code: "EIO" }), {}), "internal"],
        [{ code: "ENOSPC", message: RAW }, "ENOSPC"],
        [RAW, "internal"],
        [null, "internal"],
      ];
      let attempt = 0;
      const received: unknown[] = [];
      const handle = r.start({
        fetchBatch: async () => {
          const [thrown] = cases[attempt]!;
          attempt += 1;
          throw thrown;
        },
        onError: (error) => { received.push(error); },
      });
      await drive(r, cases.length);
      assert.equal(received.length, cases.length);
      for (const [index, [thrown, code]] of cases.entries()) {
        const diagnostic = received[index] as Error & { code: unknown };
        assert.notEqual(diagnostic, thrown, "case " + index + " forwarded the raw exception");
        assert.ok(diagnostic instanceof Error);
        assert.equal(diagnostic.message, "indexer operation failed");
        assert.equal(diagnostic.code, code, "case " + index);
        assert.deepEqual(Object.getOwnPropertyNames(diagnostic).sort(), ["code", "message"]);
        assert.equal(diagnostic.stack, undefined);
        assert.equal(diagnostic.cause, undefined);
        assert.ok(!inspect(diagnostic, { showHidden: true, depth: 10 }).includes(RAW), "case " + index);
        assert.equal(r.seen[index]!.status.lastError, code);
        for (const earlier of received.slice(0, index)) assert.notEqual(diagnostic, earlier, "one object per failure");
      }
      assert.equal(getterReads, 0, "an accessor code is never invoked");
      assert.ok(r.logs.length >= cases.length, "one failure record per attempt at least");
      assert.ok(r.logs.every((line) => !line.includes(RAW)), "the logger never sees the provider text");
      await handle.stop();
    });
  });

  describe("batches", () => {
    test("never overlap, even with a zero-delay sleep and two stop() calls racing a fetch", { timeout: 5_000 }, async (t) => {
      const r = rig(t);
      const total = 21;
      const gates: Array<ReturnType<typeof deferred<RpcTransaction[]>>> = [];
      const violations: string[] = [];
      let handle: SchedulerHandle | undefined;
      let started = 0;
      let maxInFlight = 0;
      let notify: (() => void) | null = null;
      // A batch is in flight from its fetch until it is persisted or counted as a failure.
      const inFlight = () => started - r.events.size() - (handle?.status().failures ?? 0);
      handle = r.start({
        fetchBatch: () => {
          if (inFlight() !== 0) violations.push("fetch " + (started + 1) + " began with " + inFlight() + " in flight");
          started += 1;
          maxInFlight = Math.max(maxInFlight, inFlight());
          const gate = deferred<RpcTransaction[]>();
          gates.push(gate);
          notify?.();
          return gate.promise; // ignores the signal
        },
        decode: (record) => {
          if (inFlight() !== 1) violations.push("decode of " + record.signature + " saw " + inFlight() + " in flight");
          return decode();
        },
        // Adversarial: the backoff and the interval both resolve at once.
        sleep: () => {
          if (inFlight() !== 0) violations.push("slept with " + inFlight() + " in flight");
          return Promise.resolve();
        },
      });
      const fetched = (count: number) => gates.length >= count
        ? Promise.resolve()
        : new Promise<void>((resolve) => { notify = () => { if (gates.length >= count) resolve(); }; });

      let persisted = 0;
      for (let index = 0; index < total - 1; index += 1) {
        await fetched(index + 1);
        await turn();
        assert.equal(gates.length, index + 1, "no second fetch while one is pending");
        assert.equal(inFlight(), 1);
        if (index % 3 === 2) gates[index]!.reject(providerDown());
        else { gates[index]!.resolve([tx("batch-" + index)]); persisted += 1; }
      }
      await fetched(total);
      const stops = [handle.stop(), handle.stop()];
      gates[total - 1]!.resolve([tx("batch-last")]);
      persisted += 1;
      await Promise.all(stops);
      await turn();

      assert.deepEqual(violations, []);
      assert.equal(maxInFlight, 1);
      assert.equal(started, total, "no fetch starts after stop()");
      assert.equal(inFlight(), 0);
      assert.equal(r.events.size(), persisted);
      assert.deepEqual(row(handle.status()), [persisted, total - persisted, 0, 1_000, null]);
    });
  });
});
