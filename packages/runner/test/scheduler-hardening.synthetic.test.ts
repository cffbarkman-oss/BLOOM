/**
 * Synthetic, offline checks that startScheduler rejects bad options synchronously.
 *
 * Each rejection must happen before the loop fetches, decodes, sleeps or touches the store.
 * Before this check, a wrong fetcher was recorded as provider gap evidence, a wrong decoder
 * quarantined every transaction, and a wrong clock or sleep crashed the background loop.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { EventSource } from "@bark/stream";
import { FileEventStore } from "../src/store.js";
import { startScheduler, type SchedulerHandle, type SchedulerOptions } from "../src/scheduler.js";

const SOURCES: readonly EventSource[] = ["pumpfun", "pumpswap", "bags", "raydium", "meteora", "bark"];

interface Probe {
  options: SchedulerOptions;
  /** Every observable side effect a rejected call must not cause. */
  effects(): { storeReads: number; fetches: number; decodes: number; sleeps: number; errors: number };
}

/** Valid options whose store, fetcher, decoder, sleep and observer all count their use. */
function probe(): Probe {
  let storeReads = 0;
  let fetches = 0;
  let decodes = 0;
  let sleeps = 0;
  let errors = 0;
  // A rejected call must not read the store at all, so any property read counts.
  const store = new Proxy({}, {
    get() { storeReads += 1; return undefined; },
  }) as unknown as FileEventStore;
  return {
    options: {
      store,
      fetchBatch: async () => { fetches += 1; return []; },
      decode: () => { decodes += 1; return []; },
      source: "pumpfun",
      intervalMs: 1_000,
      sleep: () => { sleeps += 1; return new Promise<void>(() => {}); },
      onError: () => { errors += 1; },
    },
    effects: () => ({ storeReads, fetches, decodes, sleeps, errors }),
  };
}

const untouched = { storeReads: 0, fetches: 0, decodes: 0, sleeps: 0, errors: 0 };

/** Expect a synchronous TypeError with an exact message and no handle. */
async function assertRejected(options: unknown, message: string, label: string): Promise<void> {
  let leaked: SchedulerHandle | undefined;
  try {
    assert.throws(
      () => { leaked = startScheduler(options as SchedulerOptions); },
      { name: "TypeError", message },
      label,
    );
  } finally {
    // Only a regression gets here with a handle: stop the loop it started.
    if (leaked !== undefined) await leaked.stop().catch(() => undefined);
  }
}

function withOption(options: SchedulerOptions, name: string, value: unknown): SchedulerOptions {
  return { ...options, [name]: value } as unknown as SchedulerOptions;
}

function withoutOption(options: SchedulerOptions, name: keyof SchedulerOptions): SchedulerOptions {
  const copy: Partial<SchedulerOptions> = { ...options };
  delete copy[name];
  return copy as SchedulerOptions;
}

test("rejects options that are not an object, before any read", async () => {
  for (const value of [null, undefined, 0, 1, "", "options", true, 10n, Symbol("options")]) {
    await assertRejected(value, "scheduler options must be an object", "options=" + String(value));
  }
  // A callable options value is rejected too, and its property traps never run.
  let reads = 0;
  const callable = new Proxy(() => undefined, {
    get() { reads += 1; throw new Error("options property was read"); },
  });
  await assertRejected(callable, "scheduler options must be an object", "callable options");
  assert.equal(reads, 0);
});

test("rejects a missing or wrong kind of store, fetcher or decoder", async () => {
  const wrong: Record<"store" | "fetchBatch" | "decode", unknown[]> = {
    store: [null, "store", 1, true, () => undefined],
    fetchBatch: [null, "fetch", 1, {}, [], Promise.resolve([])],
    decode: [null, "decode", 1, {}, []],
  };
  const messages = {
    store: "store must be an object",
    fetchBatch: "fetchBatch must be a function",
    decode: "decode must be a function",
  };
  for (const name of ["store", "fetchBatch", "decode"] as const) {
    const { options, effects } = probe();
    await assertRejected(withoutOption(options, name), messages[name], name + " missing");
    await assertRejected(withOption(options, name, undefined), messages[name], name + "=undefined");
    for (const value of wrong[name]) {
      await assertRejected(withOption(options, name, value), messages[name], name + "=" + String(value));
    }
    assert.deepEqual(effects(), untouched, name);
  }
});

test("rejects now, sleep or onError given as a non-function", async () => {
  for (const name of ["now", "sleep", "onError"] as const) {
    const { options, effects } = probe();
    for (const value of [null, "bad", 0, 1, false, true, {}, [], Promise.resolve()]) {
      await assertRejected(
        withOption(options, name, value), name + " must be a function when provided", name + "=" + String(value),
      );
    }
    assert.deepEqual(effects(), untouched, name);
  }
});

test("rejects a blank, padded or non-string source", async () => {
  const { options, effects } = probe();
  const message = "source must be a non-empty string without surrounding whitespace";
  await assertRejected(withoutOption(options, "source"), message, "source missing");
  const values: unknown[] = [
    "", " ", "\t", "\n", " pumpfun", "pumpfun ", "pumpfun\n", "\u00a0pumpfun", "\ufeffpumpfun",
    undefined, null, 0, true, ["pumpfun"], { toString: () => "pumpfun" }, new String("pumpfun"),
  ];
  for (const value of values) {
    await assertRejected(withOption(options, "source", value), message, "source=" + JSON.stringify(String(value)));
  }
  assert.deepEqual(effects(), untouched);
});

test("rejection messages name the option, never its value", async () => {
  const marker = "operator-marker-value";
  const { options } = probe();
  const cases: Array<[keyof SchedulerOptions, unknown]> = [
    ["store", marker], ["fetchBatch", marker], ["decode", marker],
    ["now", marker], ["sleep", marker], ["onError", marker], ["source", " " + marker],
  ];
  for (const [name, value] of cases) {
    let leaked: SchedulerHandle | undefined;
    try {
      assert.throws(() => { leaked = startScheduler(withOption(options, name, value)); }, (error: unknown) => {
        assert.ok(error instanceof TypeError, name);
        assert.ok(error.message.startsWith(name), name + ": " + error.message);
        assert.ok(!error.message.includes(marker), name + " echoed its value");
        return true;
      });
    } finally {
      if (leaked !== undefined) await leaked.stop().catch(() => undefined);
    }
  }
});

test("a valid scheduler still starts for every known source", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-sched-hardening-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [index, source] of SOURCES.entries()) {
    let fetched!: () => void;
    const firstFetch = new Promise<void>((resolve) => { fetched = resolve; });
    // Explicit undefined hooks mean "use the default", exactly like omitted ones.
    const handle = startScheduler({
      store: new FileEventStore(join(dir, source + ".jsonl")),
      fetchBatch: async () => { fetched(); return []; },
      decode: () => [],
      source,
      intervalMs: 2_147_483_647,
      now: index % 2 === 0 ? undefined : () => 1_700_000_000_000 + index,
      sleep: undefined,
      onError: index % 2 === 0 ? undefined : async () => undefined,
    });
    await firstFetch;
    await handle.stop();
    const status = handle.status();
    assert.equal(status.runs, 1, source);
    assert.equal(status.failures, 0, source);
    assert.equal(status.loopFailed, false, source);
    assert.equal(status.lastError, null, source);
    assert.equal(status.running, false, source);
    if (index % 2 === 1) assert.equal(status.lastRunAt, 1_700_000_000_000 + index, source);
  }
});
