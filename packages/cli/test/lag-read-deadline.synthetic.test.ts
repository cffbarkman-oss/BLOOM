import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { fetchHealth } from "../src/lag.js";

// SYNTHETIC. Every transport here is invented. No test opens a socket or measures how long anything takes.

type Transport = Parameters<typeof fetchHealth>[0]["fetchImpl"];
type Answer = Awaited<ReturnType<Transport>>;

const SERVER = "https://health.invalid";
const SHORT_MS = 20;
const LATE = { message: "health: no answer within 20 ms" };
const HEALTHY = { status: "ok", events: 7, indexer: { running: true, lagSeconds: 0, runs: 3 } };
const answer = (body: () => Promise<unknown>, status = 200): Answer => ({ ok: status === 200, status, json: body });
const never = <T>(): Promise<T> => new Promise<T>(() => {});

/** Fails a read that never settles. Its timer also keeps Node alive, which the timer of AbortSignal.timeout does not. */
async function settled<T>(read: Promise<T>): Promise<T> {
  let hold: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([read, new Promise<never>((_resolve, reject) => {
      hold = setTimeout(() => reject(new Error("the health read never settled")), 5_000);
    })]);
  } finally {
    clearTimeout(hold);
  }
}

/** Runs one read, and returns the signal that the transport was given. */
async function signalOf(transport: Transport, outcome: (read: ReturnType<typeof fetchHealth>) => Promise<unknown>, timeoutMs?: number): Promise<AbortSignal> {
  const calls: Array<[string, { signal?: AbortSignal } | undefined]> = [];
  await outcome(settled(fetchHealth({ server: SERVER, fetchImpl: (url, init) => { calls.push([url, init]); return transport(url, init); }, timeoutMs })));
  assert.equal(calls.length, 1, "one read is one request");
  const [url, init] = calls[0]!;
  assert.equal(url, SERVER + "/health");
  assert.ok(init?.signal instanceof AbortSignal);
  return init.signal;
}

test("a read ends at the deadline when the server never answers or never finishes the body", async () => {
  const transports: Record<string, Transport> = {
    "ignores the signal, no answer": () => never<Answer>(),
    "ignores the signal, no body": async () => answer(() => never()),
    "honours the signal, no answer": (_url, init) => aborted(init?.signal),
    "honours the signal, no body": async (_url, init) => answer(() => aborted(init?.signal)),
  };
  for (const [name, transport] of Object.entries(transports)) {
    const signal = await signalOf(transport, (read) => assert.rejects(read, (error: Error) => {
      // The exact text, so neither the server address nor the transport's own wording can be in it.
      assert.equal(error.message, LATE.message, name);
      assert.equal(error.cause, undefined, name);
      return true;
    }), SHORT_MS);
    assert.equal(signal.aborted, true, name);
    assert.equal(getEventListeners(signal, "abort").length, 0, name);
  }
});

/** Rejects with the reason of the signal, as fetch does. */
function aborted<T>(signal: AbortSignal | undefined): Promise<T> {
  assert.ok(signal);
  return new Promise<T>((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

test("a transport that ends after the deadline changes nothing and leaves no unhandled rejection", async (t) => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown): void => { unhandled.push(reason); };
  process.on("unhandledRejection", record);
  t.after(() => process.off("unhandledRejection", record));
  const endings: Array<(resolve: (value: Answer) => void, reject: (reason: Error) => void) => void> = [
    (_resolve, reject) => reject(new Error("socket closed")),
    (resolve) => resolve(answer(async () => { throw new Error("body cut off"); })),
    (resolve) => resolve(answer(async () => HEALTHY)),
  ];
  for (const end of endings) {
    let finish = (): void => {};
    const read = fetchHealth({
      server: SERVER, timeoutMs: SHORT_MS,
      fetchImpl: () => new Promise<Answer>((resolve, reject) => { finish = () => end(resolve, reject); }),
    });
    await assert.rejects(settled(read), LATE);
    finish();
    await turn();
    await turn();
    await assert.rejects(read, LATE);
  }
  assert.deepEqual(unhandled, []);
});

test("a normal answer is returned as read, and no abort listener stays behind", async () => {
  const during: number[] = [];
  const signal = await signalOf(async (_url, init) => answer(async () => {
    during.push(getEventListeners(init!.signal!, "abort").length);
    return HEALTHY;
  }), async (read) => {
    assert.deepEqual(await read, { status: "ok", events: 7, indexerRunning: true, lagSeconds: 0, batches: 3 });
  });
  assert.deepEqual(during, [1], "the deadline still watches while the body is read");
  assert.equal(signal.aborted, false);
  assert.equal(getEventListeners(signal, "abort").length, 0);
});

test("a failure before the deadline keeps its own message and leaves no listener", async () => {
  const failures: Array<[Transport, string]> = [
    [async () => answer(async () => HEALTHY, 503), "health: HTTP 503"],
    [async () => answer(async () => ({ events: 1 })), "health: no status field"],
    [async () => answer(async () => { throw new Error("synthetic bad body"); }), "synthetic bad body"],
    [async () => { throw new Error("synthetic refusal"); }, "synthetic refusal"],
    [() => { throw new Error("synthetic throw"); }, "synthetic throw"],
  ];
  for (const [transport, message] of failures) {
    const signal = await signalOf(transport, (read) => assert.rejects(read, { message }));
    assert.equal(signal.aborted, false, message);
    assert.equal(getEventListeners(signal, "abort").length, 0, message);
  }
});

test("the deadline is ten seconds unless the caller sets one", async (t) => {
  const asked: number[] = [];
  const real = AbortSignal.timeout;
  t.mock.method(AbortSignal, "timeout", (ms: number) => { asked.push(ms); return real.call(AbortSignal, ms); });
  const fetchImpl: Transport = async () => answer(async () => HEALTHY);
  await fetchHealth({ server: SERVER, fetchImpl });
  await fetchHealth({ server: SERVER, fetchImpl, timeoutMs: undefined });
  // The largest value is the longest delay a Node timer holds.
  for (const timeoutMs of [1, 250, 2_147_483_647]) await fetchHealth({ server: SERVER, fetchImpl, timeoutMs });
  assert.deepEqual(asked, [10_000, 10_000, 1, 250, 2_147_483_647]);
});

test("an invalid deadline is refused before any request", async () => {
  let requests = 0;
  const fetchImpl: Transport = async () => { requests += 1; return answer(async () => HEALTHY); };
  // Node cuts a delay above 2147483647 ms to 1 ms. Every read would then time out at once.
  const invalid: unknown[] = [0, -0, -1, 0.5, 20.5, Number.NaN, Infinity, -Infinity, 2_147_483_648, 4_294_967_296,
    Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, "20", "", 20n, null, true, [20], {}];
  for (const timeoutMs of invalid) {
    await assert.rejects(fetchHealth({ server: SERVER, fetchImpl, timeoutMs: timeoutMs as number }), {
      name: "RangeError", message: "health: timeoutMs must be a whole number from 1 to 2147483647",
    });
  }
  assert.equal(requests, 0);
});

test("the lag command counts a silent server as failed reads, apart from unmeasured and zero lag", () => {
  // The real command in a child process. Its five-second sampling sleeps are skipped. The deadline of a silent
  // read fires on the next turn. Samples go to /dev/null, so no file is written.
  const script = `
    let elapsed = 0, reads = 0, expire;
    Date.now = () => ${Date.parse("2026-11-19T15:00:00.000Z")} + elapsed;
    Object.defineProperty(performance, "now", { value: () => elapsed });
    const schedule = globalThis.setTimeout;
    globalThis.setTimeout = (callback, delay, ...args) => {
      if (delay === 5000) { elapsed += delay; delay = 0; }
      return schedule(callback, delay, ...args);
    };
    AbortSignal.timeout = (ms) => {
      if (ms !== 10000) throw new Error("unexpected deadline");
      const deadline = new AbortController();
      expire = () => deadline.abort(new DOMException("synthetic", "TimeoutError"));
      return deadline.signal;
    };
    const indexer = (lagSeconds) => ({ running: true, lagSeconds, runs: 1 });
    const steps = [
      () => Response.json({ status: "ok", events: 5, indexer: indexer(4) }),
      (signal) => new Promise((_, reject) => { signal.onabort = () => reject(signal.reason); schedule(expire, 0); }),
      () => { schedule(expire, 0); return new Response(new ReadableStream({})); },
      () => Response.json({ status: "ok", events: 5, indexer: null }),
      () => Response.json({ status: "down" }, { status: 503 }),
      () => Response.json({ status: "ok", events: 6, indexer: indexer(0) }),
    ];
    globalThis.fetch = async (url, init) => {
      if (url !== "https://health.invalid/health") throw new Error("unexpected address");
      return steps[reads++](init.signal);
    };`;
  const result = spawnSync(process.execPath, ["--import", "data:text/javascript;base64," + Buffer.from(script).toString("base64"),
    fileURLToPath(new URL("../src/main.js", import.meta.url)), "lag", "--server", "https://health.invalid", "--watch", "25", "--out", "/dev/null"],
  { encoding: "utf8", timeout: 30_000, env: {} });
  assert.ifError(result.error);
  assert.deepEqual([result.status, result.stderr], [0, ""]);
  assert.deepEqual(result.stdout.trimEnd().split("\n"), [
    "2026-11-19T15:00:00.000Z  lag 4s  events 5",
    "2026-11-19T15:00:25.000Z  lag 0s  events 6",
    "lag report /dev/null",
    "",
    "  samples   2 over 25s (expected every 5s)",
    "  median    2.00s",
    "  mean      2.00s",
    "  range     0.00 .. 4.00s",
    "  malformed 0 line(s)",
    "  gaps      1 (nobody was watching):",
    "              2026-11-19T15:00:00.000Z -> 2026-11-19T15:00:25.000Z  25s",
    "  unmeasured 1 read(s): nothing to measure yet (not written as zeros)",
    "  fetch failures 3 (not written as samples)",
  ]);
});
