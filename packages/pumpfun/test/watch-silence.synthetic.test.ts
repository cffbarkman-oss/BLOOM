import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { inspect } from "node:util";
import { LogsSubscriber, type WebSocketLike } from "@bark/solana";
import { PUMP_PROGRAM_ID } from "../src/programs.js";
import { PumpLaunchWatcher } from "../src/watch.js";
import { LAUNCH_CAPTURE } from "./fixtures.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

/**
 * Synthetic endpoints on a mocked clock, no network. Every log is the captured
 * launch under a synthetic signature. The reference is a plain LogsSubscriber,
 * which is what the watcher used before it had a second connection.
 */

const STEP_MS = 50;
const LOGS = syntheticPumpTrace.frame("Program log: Instruction: CreateV2",
  "Program data: " + Buffer.from(LAUNCH_CAPTURE.createEventHex, "hex").toString("base64"));

interface Endpoint {
  latencyMs: number;
  handshakeMs: number;
  /** What happens to a connection beyond the first: allowed, refused, or it replaces the older one. */
  second: "allowed" | "refused" | "replaces";
}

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
  const hooks: { onError?: () => void; factory?: () => void } = {};
  let paused = false;
  const live = () => sockets.filter((socket) => !socket.closed);
  const options = {
    url: "wss://user:synthetic-secret@example.invalid/?api-key=synthetic-secret",
    socketFactory: () => {
      hooks.factory?.();
      const others = live();
      const socket = new SyntheticSocket(endpoint);
      socket.paused = paused;
      sockets.push(socket);
      if (others.length > 0 && endpoint.second === "refused") socket.after(endpoint.handshakeMs, () => socket.drop());
      else socket.after(endpoint.handshakeMs, () => {
        if (endpoint.second === "replaces") for (const other of others) other.drop();
        socket.onopen?.({});
      });
      return socket;
    },
    onError: ({ message }: Error) => { errors.push(message); hooks.onError?.(); },
    onReconnect: (attempt: number) => { attempts.push([now(), attempt]); },
  };
  const watcher = new PumpLaunchWatcher({ ...options, onLaunch: ({ signature }) => {
    assert.ok(!launches.has(signature), "delivered once");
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
  const endpoint: Endpoint = { latencyMs: 100, handshakeMs: 100, second: "allowed", ...change };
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
  /** Everything the reference got, the watcher got too, no later, and its first connection was treated the same. */
  const neverWorse = (): void => {
    for (const [signature, at] of reference.launches) {
      const mine = watcher.launches.get(signature);
      assert.ok(mine !== undefined && mine <= at, signature + " at " + at + ", watcher " + mine);
    }
    assert.deepEqual(watcher.attempts, reference.attempts, "reconnects of the first connection");
    assert.deepEqual(watcher.errors.filter((error) => !/^(second connection|no logs for)/.test(error)), reference.errors);
    assert.deepEqual(watcher.sockets[0]!.sent, reference.sockets[0]!.sent, "nothing extra is sent to the first connection");
  };
  return { endpoint, watcher, reference, run, both, neverWorse, now: () => now, sent: () => count };
}

const silence = (seconds: number, end = ", trying a second connection"): string =>
  "no logs for " + seconds + " s: a quiet program or a silent websocket" + end + "; logs may be missing";

test("a silent connection is kept and a second one takes over, however often it happens", (t) => {
  const s = start(t);
  s.run(5_000, 300);
  for (let stall = 1; stall <= 6; stall += 1) {
    for (const { live } of s.both) for (const socket of live()) socket.muted = true;
    const before = s.watcher.launches.size;
    s.run(14_500, 300);
    assert.equal(s.watcher.launches.size, before);
    s.run(1_500, 300);
    assert.ok(s.watcher.launches.size > before, "recovered from stall " + stall);
    s.run(5_000, 300);
    assert.equal(s.watcher.live().length, 2, "the first connection and one spare");
  }
  assert.equal(s.watcher.sockets[0]!.closed, false, "the first connection is never closed");
  assert.deepEqual(s.watcher.errors, Array(6).fill(silence(15)));
  assert.ok(s.reference.launches.size < 20 && s.watcher.launches.size > 100);
  s.neverWorse();
  s.watcher.watcher.close();
  assert.equal(s.watcher.live().length, 0);
});

test("a pause that ends by itself loses nothing", async (t) => {
  for (const pauseMs of [12_000, 20_000, 40_000, 300_000]) {
    for (const everyMs of [300, 5_000]) {
      await t.test(pauseMs + " ms, a log every " + everyMs, (c) => {
        const s = start(c);
        s.run(5_000, everyMs);
        for (const { pause } of s.both) pause();
        s.run(pauseMs, everyMs);
        for (const { resume } of s.both) resume();
        s.run(5_000, everyMs);
        s.run(1_000);
        assert.ok(s.watcher.launches.size >= s.sent() - 1, "all but what was sent before the subscription");
        assert.equal(s.watcher.launches.size, s.reference.launches.size);
        assert.equal(s.watcher.live().length, 1);
        s.neverWorse();
      });
    }
  }
});

test("a slow endpoint delivers its first log as early as before", async (t) => {
  for (const handshakeMs of [14_000, 20_000, 70_000]) {
    await t.test(handshakeMs + " ms", (c) => {
      const s = start(c, { handshakeMs });
      s.run(100_000, 300);
      assert.ok(s.reference.launches.size > 0);
      assert.deepEqual([...s.watcher.launches], [...s.reference.launches]);
      s.neverWorse();
    });
  }
});

test("a quiet program: one report, and second connections get rare", (t) => {
  const s = start(t);
  s.run(1_800_000);
  // At 15, 45, 105 and 225 s, then every 240 s.
  assert.equal(s.watcher.sockets.length - 1, 4 + Math.floor((1_800 - 225) / 240));
  assert.deepEqual([s.watcher.errors, s.watcher.live().length], [[silence(15)], 2]);
  s.neverWorse();
});

test("a program with a log every 20 s needs one second connection, not one per log", (t) => {
  const s = start(t);
  s.run(1_800_000, 20_000);
  assert.deepEqual([s.watcher.sockets.length, s.watcher.live().length, s.watcher.errors], [2, 1, [silence(15)]]);
  s.neverWorse();
});

test("an endpoint that refuses a second connection keeps the first", (t) => {
  const s = start(t, { second: "refused" });
  s.run(600_000, 50_000);
  assert.equal(s.watcher.sockets[0]!.closed, false);
  assert.equal(s.watcher.launches.size, s.reference.launches.size);
  // Each spare is one socket: a refusal is not retried until the next silence.
  assert.ok(s.watcher.sockets.length <= 5, String(s.watcher.sockets.length));
  s.neverWorse();
});

test("an endpoint that lets a new connection replace the old one costs one reconnect, then no more spares", (t) => {
  const s = start(t, { second: "replaces" });
  s.run(1_800_000, 100_000);
  assert.deepEqual([s.watcher.attempts.length, s.watcher.live().length], [1, 1]);
  assert.equal(s.watcher.sockets.length, 3, "the first, the spare, and the first again");
  assert.equal(s.watcher.errors.at(-1), silence(60, ""));
  s.watcher.watcher.close();
});

test("a reconnect that hangs is repaired too, and a spare never competes with a reconnect", (t) => {
  const s = start(t);
  s.run(5_000, 300);
  for (const { live } of s.both) for (const socket of live()) socket.drop();
  for (const { pause } of s.both) pause();     // the new connection never opens
  s.run(20_000);
  for (const { sockets } of s.both) sockets[1]!.muted = true;
  for (const { resume } of s.both) resume();
  s.run(24_500, 300);
  assert.equal(s.watcher.sockets.length, 2, "no spare while the first connection may still be trying");
  const before = s.watcher.launches.size;
  s.run(3_000, 300);
  assert.ok(s.watcher.launches.size > before);
  for (const socket of s.watcher.live()) if (socket === s.watcher.sockets[1]) socket.muted = false;
  s.watcher.sockets[1]!.drop();
  s.reference.sockets[1]!.drop();
  assert.equal(s.watcher.live().length, 0, "the spare makes room for the reconnect");
  s.run(5_000, 300);
  assert.equal(s.watcher.live().length, 1);
  s.neverWorse();
});

test("the first log on both connections is one launch", (t) => {
  const s = start(t);
  s.run(20_000);             // both subscribed, no log yet
  for (const { sockets } of s.both) sockets[0]!.paused = true;
  s.run(300, 300);           // the spare is the faster one
  s.run(1_000);
  assert.deepEqual([s.watcher.launches.size, s.reference.launches.size], [1, 0]);
  for (const { sockets } of s.both) sockets[0]!.resume();
  assert.deepEqual([s.watcher.sockets.length, s.watcher.launches.size, s.watcher.live().length], [2, 1, 1]);
  s.neverWorse();
});

test("a second connection that cannot be constructed is reported and the first goes on", (t) => {
  const s = start(t);
  s.run(1_000, 500);
  s.watcher.hooks.factory = () => { throw new Error("synthetic-secret"); };
  s.run(20_000);
  assert.deepEqual(s.watcher.errors, ["second connection could not be opened", silence(15)]);
  s.run(1_000, 500);
  s.neverWorse();
  assert.ok(!inspect(s.watcher.watcher, { depth: 9 }).includes("synthetic-secret"));
  assert.ok(!JSON.stringify(s.watcher.watcher).includes("synthetic-secret"));
});

test("close() and connect() from the silence report, or at any other moment, leave nothing behind", async (t) => {
  await t.test("connect() from the report", (c) => {
    const s = start(c);
    s.watcher.hooks.onError = () => { s.watcher.hooks.onError = undefined; s.watcher.watcher.connect(); };
    s.run(16_000);
    assert.deepEqual(s.watcher.sockets.map(({ closed }) => closed), [true, true, false]);
  });
  await t.test("close() from the report", (c) => {
    const s = start(c);
    s.watcher.hooks.onError = () => s.watcher.watcher.close();
    s.run(600_000);
    assert.deepEqual([s.watcher.sockets.length, s.watcher.live().length, s.watcher.errors.length], [2, 0, 1]);
  });
  for (const at of [0, 50, 150, 5_000, 14_950, 15_000, 15_050, 15_200, 16_000, 50_000]) {
    await t.test("close() at " + at + " ms", (c) => {
      const s = start(c);
      s.run(at, at === 5_000 ? 300 : Infinity);
      s.watcher.watcher.close();
      const before = [s.watcher.sockets.length, s.watcher.errors.length, s.watcher.launches.size];
      s.run(600_000, 300);
      assert.deepEqual([s.watcher.sockets.length, s.watcher.errors.length, s.watcher.launches.size], before);
      assert.equal(s.watcher.live().length, 0);
    });
  }
});

test("seeded pauses, stalls, drops and slow endpoints: never worse than one plain connection", async (t) => {
  let seed = 0x5eed;
  const below = (limit: number): number => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor(seed / 2 ** 32 * limit);
  };
  let more = 0;
  for (let round = 0; round < 60; round += 1) {
    await t.test("schedule " + round, (c) => {
      const s = start(c, { latencyMs: 50 * (1 + below(20)), handshakeMs: 50 * (1 + below(below(3) === 0 ? 500 : 20)), second: below(3) === 0 ? "refused" : "allowed" });
      const everyMs = [100, 300, 2_000, 7_000, 20_000, 60_000][below(6)]!;
      for (let event = 0; event < 8; event += 1) {
        s.run(50 * below(1_200), everyMs);
        const what = below(4);
        for (const { live, pause, resume, sockets } of s.both) {
          if (what === 0) pause();
          else if (what === 1) resume();
          else if (what === 2) for (const socket of live()) socket.drop();
          // Until the first drop, sockets[0] is the first connection of both.
          else if (s.reference.sockets.length === 1) sockets[0]!.muted = true;
        }
      }
      for (const { resume } of s.both) resume();
      s.run(120_000, everyMs);
      s.neverWorse();
      assert.ok(s.watcher.live().length <= 2);
      more += s.watcher.launches.size - s.reference.launches.size;
      for (const { feed } of s.both) feed.close();
    });
  }
  assert.ok(more > 0, "and sometimes better");
});
