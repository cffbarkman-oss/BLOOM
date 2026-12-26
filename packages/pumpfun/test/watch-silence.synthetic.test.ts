import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { LogsSubscriber, type WebSocketLike } from "@bark/solana";
import { PUMP_PROGRAM_ID } from "../src/programs.js";
import { PumpLaunchWatcher } from "../src/watch.js";
import { LAUNCH_CAPTURE } from "./fixtures.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

/**
 * Synthetic endpoints on a mocked clock, no network. Every log is the captured
 * launch under a synthetic signature. The reference is a plain LogsSubscriber,
 * which is what the watcher used before it gave notice of a silence.
 */

const STEP_MS = 50;
const LOGS = syntheticPumpTrace.frame("Program log: Instruction: CreateV2",
  "Program data: " + Buffer.from(LAUNCH_CAPTURE.createEventHex, "hex").toString("base64"));

interface Endpoint { latencyMs: number; handshakeMs: number }

/** `muted`: dead for good, no close event. `paused`: bytes wait and arrive later, as TCP does. */
class SyntheticSocket implements WebSocketLike {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  readonly sent: string[] = [];
  muted = false;
  paused = false;
  closed = false;
  subscribed = false;
  private readonly queue: (() => void)[] = [];

  constructor(private readonly endpoint: Endpoint) {}

  after(ms: number, run: () => void): void {
    setTimeout(() => {
      if (this.paused) this.queue.push(() => { if (!this.closed) run(); });
      else if (!this.muted && !this.closed) run();
    }, ms);
  }

  resume(): void {
    this.paused = false;
    for (const run of this.queue.splice(0)) if (!this.muted) run();
  }

  send(data: string): void {
    const request = JSON.parse(data) as { id: number; method: string };
    this.sent.push(request.method);
    this.after(this.endpoint.latencyMs, () => {
      this.subscribed = true;
      this.onmessage?.({ data: JSON.stringify({ id: request.id, result: 7 }) });
    });
  }

  log(signature: string, slot: number): void {
    if (!this.subscribed || this.closed) return;
    this.after(this.endpoint.latencyMs, () => this.onmessage?.({ data: JSON.stringify({
      method: "logsNotification", params: { result: { context: { slot }, value: { signature, logs: LOGS, err: null } } },
    }) }));
  }

  drop(): void { if (!this.closed) { this.closed = true; this.onclose?.({}); } }
  close(): void { this.closed = true; }
}

/** One endpoint and one client: the watcher, or the reference. */
function client(kind: "watcher" | "reference", endpoint: Endpoint, now: () => number) {
  const sockets: SyntheticSocket[] = [];
  const errors: string[] = [], attempts: [number, number][] = [];
  const launches = new Map<string, number>();
  const hooks: { onError?: () => void } = {};
  let paused = false;
  const live = () => sockets.filter((socket) => !socket.closed);
  const options = {
    url: "wss://user:synthetic-secret@example.invalid/?api-key=synthetic-secret",
    socketFactory: () => {
      const socket = new SyntheticSocket(endpoint);
      socket.paused = paused;
      sockets.push(socket);
      socket.after(endpoint.handshakeMs, () => socket.onopen?.({}));
      return socket;
    },
    onError: ({ message }: Error) => { errors.push(message); hooks.onError?.(); },
    onReconnect: (attempt: number) => { attempts.push([now(), attempt]); },
  };
  const watcher = new PumpLaunchWatcher({ ...options, onLaunch: ({ signature }) => {
    launches.set(signature, now());
  } });
  const feed = kind === "watcher" ? watcher : new LogsSubscriber([PUMP_PROGRAM_ID.toBase58()], {
    ...options, onLogs: ({ signature, logs, err, slot }) => watcher.handle(signature, logs, err, slot),
  });
  return {
    watcher, feed, sockets, errors, attempts, launches, hooks, live,
    pause: () => { paused = true; for (const socket of live()) socket.paused = true; },
    resume: () => { paused = false; for (const socket of live()) socket.resume(); },
  };
}

function start(t: TestContext, change: Partial<Endpoint> = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const endpoint: Endpoint = { latencyMs: 100, handshakeMs: 100, ...change };
  let now = 0, count = 0;
  const watcher = client("watcher", endpoint, () => now), reference = client("reference", endpoint, () => now);
  const both = [watcher, reference];
  const run = (ms: number, logEveryMs = Infinity): void => {
    for (const end = now + ms; now < end;) {
      now += STEP_MS;
      t.mock.timers.tick(STEP_MS);
      if (now % logEveryMs === 0) {
        count += 1;
        for (const { sockets } of both) for (const socket of sockets) socket.log("synthetic-" + count, count);
      }
    }
  };
  for (const { feed } of both) feed.connect();
  /** Same launches at the same times in the same order, same reconnects, same traffic. Only notices are new. */
  const same = (): void => {
    assert.deepEqual([...watcher.launches], [...reference.launches]);
    assert.deepEqual(watcher.attempts, reference.attempts);
    assert.deepEqual(watcher.errors.filter((error) => !error.startsWith("no logs of program ")), reference.errors);
    assert.deepEqual(watcher.sockets.map(({ sent, closed }) => [sent, closed]), reference.sockets.map(({ sent, closed }) => [sent, closed]));
  };
  return { endpoint, watcher, reference, run, both, same, now: () => now, sent: () => count };
}

const silence = (seconds: number): string => "no logs of program " + PUMP_PROGRAM_ID.toBase58() + " for " + seconds +
  " s: the program may be quiet or the feed may be down; logs may be missing";

test("a websocket that went silent is noticed after 15 s, once, and left alone", (t) => {
  const s = start(t);
  s.run(5_000, 300);
  for (const { sockets } of s.both) sockets[0]!.muted = true;
  s.run(14_500, 300);
  assert.deepEqual(s.watcher.errors, []);
  s.run(1_000, 300);
  assert.deepEqual([s.watcher.errors, s.reference.errors], [[silence(15)], []]);
  s.run(3_600_000);
  assert.deepEqual([s.watcher.errors.length, s.watcher.sockets.length], [1, 1]);
  s.same();
});

test("a busy program gives no notice, and a program with a log every 20 s gives one", (t) => {
  const s = start(t);
  s.run(600_000, 5_000);
  assert.deepEqual(s.watcher.errors, []);
  s.run(3_600_000, 20_000);
  assert.deepEqual(s.watcher.errors, [silence(15)]);
  s.run(3_600_000, 300_000);
  assert.deepEqual(s.watcher.errors.slice(1, 5), [30, 60, 120, 240].map(silence));
  assert.deepEqual(s.watcher.errors.slice(5), Array(8).fill(silence(240)), "the limit stops growing");
  s.same();
  s.watcher.watcher.connect();
  s.run(16_000);
  assert.equal(s.watcher.errors.at(-1), silence(15), "connect() starts over");
});

test("an endpoint that never opens is noticed too", (t) => {
  const s = start(t, { handshakeMs: 10_000_000 });
  s.run(60_000);
  assert.deepEqual(s.watcher.errors, [silence(15)]);
  s.same();
});

test("a refused connection and a rejected subscription: their own error first, then a notice that is still true", (t) => {
  const refused = start(t, { handshakeMs: 10_000_000 });
  refused.run(1_000);
  for (const { sockets } of refused.both) sockets[0]!.onerror?.({});
  refused.run(20_000);
  assert.deepEqual(refused.watcher.errors, ["websocket error (host=example.invalid)", silence(15)]);
  refused.same();
  for (const { feed } of refused.both) feed.close();
  t.mock.timers.reset();
  const rejected = start(t);
  rejected.run(1_000);
  for (const { sockets } of rejected.both) sockets[0]!.onmessage?.({ data: JSON.stringify({ id: 1, error: { code: -32602, message: "Only 1 address supported" } }) });
  rejected.run(20_000);
  assert.deepEqual(rejected.watcher.errors, ["Only 1 address supported", silence(15)]);
  rejected.same();
});

test("the watch command survives a closed stderr and still prints the launch", async () => {
  const frame = JSON.stringify({ method: "logsNotification", params: { result: { context: { slot: 1 }, value: { signature: "synthetic", logs: LOGS, err: null } } } });
  // A websocket without a network: an error (one stderr message), then a launch.
  const fake = "data:text/javascript;base64," + Buffer.from(
    "globalThis.WebSocket = class { constructor() { setTimeout(() => this.onerror?.({}), 100); " +
    "setTimeout(() => this.onmessage?.({ data: " + JSON.stringify(frame) + " }), 300); } send() {} close() {} };").toString("base64");
  const cli = fileURLToPath(new URL("../../../cli/dist/src/main.js", import.meta.url));
  const child = spawn(process.execPath, ["--import", fake, cli, "watch", "--seconds", "1", "--json", "--rpc", "http://127.0.0.1:8899"],
    { stdio: ["ignore", "pipe", "pipe"], env: {} });
  child.stderr.destroy();   // the reader is gone before the first message
  let out = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => { out += chunk; });
  const code = await new Promise((resolve) => child.on("close", resolve));
  assert.deepEqual([code, out.trim().split("\n").length, out.includes('"signature":"synthetic"')], [0, 1, true]);
});

test("close() and connect() from the notice, or at any other moment", async (t) => {
  await t.test("connect() from the notice starts over", (c) => {
    const s = start(c);
    s.watcher.hooks.onError = () => { s.watcher.hooks.onError = undefined; s.watcher.watcher.connect(); };
    s.run(31_000);
    assert.deepEqual([s.watcher.sockets.map(({ closed }) => closed), s.watcher.errors], [[true, false], [silence(15), silence(15)]]);
  });
  await t.test("a notice callback that throws is contained", (c) => {
    const s = start(c);
    s.watcher.hooks.onError = () => { throw new Error("synthetic"); };
    s.run(20_000);
    s.run(1_000, 500);
    s.same();
  });
  for (const at of [0, 150, 5_000, 14_950, 15_000, 16_000]) {
    await t.test("close() at " + at + " ms", (c) => {
      const s = start(c);
      s.run(at, at === 5_000 ? 300 : Infinity);
      s.watcher.watcher.close();
      const before = s.watcher.errors.length;
      s.run(600_000, 300);
      assert.deepEqual([s.watcher.errors.length, s.watcher.live().length], [before, 0]);
    });
  }
  await t.test("nothing is noticed before connect(), and the watcher still serializes", (c) => {
    c.mock.timers.enable({ apis: ["setTimeout"] });
    const errors: string[] = [];
    const watcher = new PumpLaunchWatcher({ url: "ws://127.0.0.1:8900", onLaunch: () => {}, onError: ({ message }) => errors.push(message),
      socketFactory: () => new SyntheticSocket({ latencyMs: 0, handshakeMs: 0 }), includeRouter: true });
    watcher.handle("synthetic", LOGS);
    c.mock.timers.tick(600_000);
    assert.deepEqual(errors, []);
    watcher.connect();
    c.mock.timers.tick(15_000);
    assert.equal(new Set(errors).size, 2, "one notice per program");
    assert.doesNotThrow(() => JSON.stringify(watcher));
    watcher.close();
  });
});

test("seeded pauses, stalls, drops and slow endpoints: the same as a plain connection, plus notices", async (t) => {
  let seed = 0x5eed;
  const below = (limit: number): number => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor(seed / 2 ** 32 * limit);
  };
  let notices = 0;
  for (let round = 0; round < 60; round += 1) {
    await t.test("schedule " + round, (c) => {
      const s = start(c, { latencyMs: 50 * (1 + below(20)), handshakeMs: 50 * (1 + below(below(3) === 0 ? 500 : 20)) });
      const everyMs = [100, 300, 2_000, 7_000, 20_000, 60_000][below(6)]!;
      for (let event = 0; event < 8; event += 1) {
        s.run(50 * below(1_200), everyMs);
        const what = below(4);
        for (const { live, pause, resume } of s.both) {
          if (what === 0) pause();
          else if (what === 1) resume();
          else if (what === 2) for (const socket of live()) socket.drop();
          else for (const socket of live()) socket.muted = true;
        }
      }
      for (const { resume } of s.both) resume();
      s.run(60_000, everyMs);
      s.same();
      notices += s.watcher.errors.length - s.reference.errors.length;
      for (const { feed } of s.both) feed.close();
    });
  }
  assert.ok(notices > 0);
});
