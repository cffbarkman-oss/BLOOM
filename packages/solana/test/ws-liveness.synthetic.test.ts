import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { LogsSubscriber, type WebSocketLike } from "../src/ws.js";

/**
 * Synthetic endpoints on a mocked clock. No network and no real log data.
 */

const STEP_MS = 10;
const LIMIT_MS = 15_000;
type Request = { id: number; method: string };
type Health = "answer" | "refuse" | "ignore" | "close";

interface Endpoint {
  health: Health;
  latencyMs: number;
  /** Whether a new connection opens, and whether it acknowledges the subscription. */
  opens: boolean;
  acknowledges: boolean;
  /** Goes silent right after the next acknowledgement. */
  muteAfterAck: boolean;
}

/** One connection. `muted` models a dead path: nothing arrives and no close event fires. */
class SyntheticSocket implements WebSocketLike {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  readonly sent: Request[] = [];
  muted = false;
  closed = false;

  constructor(private readonly endpoint: Endpoint) {
    if (endpoint.opens) this.later(() => this.onopen?.({}));
  }

  private later(run: () => void): void {
    setTimeout(() => { if (!this.muted && !this.closed) run(); }, this.endpoint.latencyMs);
  }

  emit(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  log(signature: string): void {
    if (this.muted || this.closed) return;
    this.emit({ method: "logsNotification", params: { result: { context: { slot: 1 }, value: { signature, logs: [], err: null } } } });
  }

  send(data: string): void {
    const request = JSON.parse(data) as Request;
    this.sent.push(request);
    if (request.method === "logsSubscribe" && this.endpoint.acknowledges) {
      this.later(() => {
        this.emit({ id: request.id, result: 7 });
        if (this.endpoint.muteAfterAck) this.muted = true;
      });
    } else if (request.method === "getHealth" && this.endpoint.health !== "ignore") {
      this.later(() => {
        if (this.endpoint.health === "answer") this.emit({ id: request.id, result: "ok" });
        else if (this.endpoint.health === "refuse") this.emit({ id: request.id, error: { code: -32601, message: "Method not found" } });
        else { this.closed = true; this.onclose?.({}); }
      });
    }
  }

  close(): void { this.closed = true; }

  get heartbeats(): number { return this.sent.filter(({ method }) => method === "getHealth").length; }
}

function start(t: TestContext, change: Partial<Endpoint> = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const endpoint: Endpoint = { health: "answer", latencyMs: 20, opens: true, acknowledges: true, muteAfterAck: false, ...change };
  const sockets: SyntheticSocket[] = [];
  const errors: string[] = [], attempts: number[] = [], delivered: string[] = [];
  const hooks: { onLogs?: () => void; onError?: () => void } = {};
  let now = 0;
  const subscriber = new LogsSubscriber(["program-a"], {
    url: "wss://user:synthetic-secret@example.invalid/?api-key=synthetic-secret",
    socketFactory: () => { const socket = new SyntheticSocket(endpoint); sockets.push(socket); return socket; },
    onLogs: ({ signature }) => { delivered.push(signature); hooks.onLogs?.(); },
    onError: ({ message }) => { errors.push(message); hooks.onError?.(); },
    onReconnect: (attempt) => attempts.push(attempt),
  });
  const run = (ms: number, each?: () => void): void => {
    for (const end = now + ms; now < end;) { now += STEP_MS; t.mock.timers.tick(STEP_MS); each?.(); }
  };
  subscriber.connect();
  return { endpoint, hooks, sockets, errors, attempts, delivered, subscriber, run, now: () => now, last: () => sockets.at(-1)! };
}

const SILENT = "websocket went silent, reconnecting; logs may be missing (host=example.invalid)";
const UNANSWERED = "endpoint does not answer heartbeats; a silent websocket cannot be detected (host=example.invalid)";
const REFUSED = "connection closed on a heartbeat, no more are sent; a silent websocket cannot be detected (host=example.invalid)";

test("a stalled socket is reported, retired and replaced through the reconnect path", (t) => {
  const s = start(t);
  s.run(3_000);
  const stalled = s.last();
  stalled.log("before");
  stalled.muted = true;
  s.run(LIMIT_MS - STEP_MS);
  assert.deepEqual([s.attempts, s.subscriber.isSubscribed], [[], true], "not before the limit");
  s.run(STEP_MS);
  assert.deepEqual([s.attempts, s.errors], [[1], [SILENT]]);
  assert.equal(s.subscriber.isSubscribed, false, "a dead socket is not reported as subscribed");
  assert.deepEqual([stalled.closed, stalled.onmessage, stalled.onclose], [true, null, null]);
  s.run(600);
  assert.equal(s.sockets.length, 2);
  assert.equal(s.subscriber.isSubscribed, true);
  s.last().log("after");
  assert.deepEqual(s.delivered, ["before", "after"]);
  s.subscriber.close();
});

test("a quiet program on a healthy socket is never reconnected", async (t) => {
  for (const [health, latencyMs] of [["answer", 20], ["answer", 600], ["refuse", 20], ["refuse", 600]] as const) {
    await t.test(health + " at " + latencyMs + " ms", (c) => {
      const s = start(c, { health, latencyMs });
      s.run(10 * LIMIT_MS);
      assert.deepEqual([s.sockets.length, s.attempts, s.errors], [1, [], []]);
      assert.equal(s.subscriber.isSubscribed, true);
      // One at once, then one per ten quiet seconds: at most 6 a minute.
      assert.ok(s.last().heartbeats >= 14 && s.last().heartbeats <= 16, String(s.last().heartbeats));
      s.subscriber.close();
    });
  }
});

test("a busy program costs one heartbeat per connection", (t) => {
  const s = start(t);
  s.run(120_000, () => { if (s.now() % 300 === 0) s.last().log(String(s.now())); });
  assert.deepEqual([s.sockets.length, s.last().heartbeats, s.errors], [1, 1, []]);
  s.subscriber.close();
});

test("a burst of frames does not postpone the first heartbeat", (t) => {
  const s = start(t);
  s.run(60, () => { for (let n = 0; n < 5; n += 1) s.last().log("burst"); });
  assert.equal(s.last().heartbeats, 1);
  s.subscriber.close();
});

test("silence before the acknowledgement reconnects, and the backoff grows", async (t) => {
  for (const change of [{ acknowledges: false }, { opens: false }]) {
    await t.test(JSON.stringify(change), (c) => {
      const s = start(c, change);
      s.run(3 * LIMIT_MS + 4_000);
      assert.deepEqual(s.attempts, [1, 2, 3]);
      assert.deepEqual(s.errors, [SILENT, SILENT, SILENT]);
      assert.equal(s.last().heartbeats, 0);
      Object.assign(s.endpoint, { opens: true, acknowledges: true });
      s.run(LIMIT_MS + 5_000);
      assert.equal(s.subscriber.isSubscribed, true, "recovers once the endpoint does");
      s.subscriber.close();
    });
  }
});

test("an endpoint that ignores heartbeats is reported and keeps its connection", (t) => {
  const s = start(t, { health: "ignore" });
  s.run(10 * LIMIT_MS);
  assert.deepEqual([s.sockets.length, s.attempts, s.errors, s.last().heartbeats], [1, [], [UNANSWERED], 1]);
  s.last().log("still delivered");
  s.run(10 * LIMIT_MS);
  assert.deepEqual([s.delivered, s.sockets.length, s.errors.length], [["still delivered"], 1, 1]);
  s.subscriber.close();
});

test("an endpoint that closes on a heartbeat gets only one", (t) => {
  const s = start(t, { health: "close" });
  s.run(10 * LIMIT_MS);
  assert.deepEqual([s.sockets.length, s.attempts, s.errors], [2, [1], [REFUSED]]);
  assert.deepEqual(s.sockets.map(({ heartbeats }) => heartbeats), [1, 0]);
  assert.equal(s.subscriber.isSubscribed, true);
  s.subscriber.connect();
  s.run(1_000);
  assert.equal(s.sockets[2]!.heartbeats, 1, "connect() starts over");
  s.subscriber.close();
});

test("a stall right after the acknowledgement: reported on the first connection, repaired on later ones", (t) => {
  const s = start(t, { muteAfterAck: true });
  s.run(10 * LIMIT_MS);
  // Nothing tells this apart from an endpoint that ignores heartbeats, so it stays, as before, but is reported.
  assert.deepEqual([s.sockets.length, s.attempts, s.errors], [1, [], [UNANSWERED]]);
  s.endpoint.muteAfterAck = false;
  s.subscriber.connect();
  s.run(1_000);
  s.endpoint.muteAfterAck = true;
  s.last().muted = true;
  s.run(60_000);
  assert.ok(s.attempts.length >= 3, "repeated stalls each reconnect");
  assert.ok(s.attempts.every((attempt) => attempt === 1), "an acknowledged connection restarts the backoff");
  s.subscriber.close();
});

test("close() and unsubscribe() leave no timer, whatever the liveness check was doing", async (t) => {
  // `at` is when the stall starts and `stop` how long after it the host stops.
  for (const end of ["close", "unsubscribe"] as const) {
    for (const [at, stop] of [[0, 0], [0, 10], [30, 0], [50, 0], [3_000, 0], [3_000, 9_000], [3_000, 12_000], [3_000, 15_200]] as const) {
      await t.test(end + " " + at + "+" + stop, (c) => {
        const pending = new Set<unknown>();
        const s = start(c);
        // Counts the timers the subscriber itself holds, on top of the mocked clock.
        const { setTimeout: set, clearTimeout: clear } = globalThis;
        globalThis.setTimeout = ((run: () => void, ms: number) => {
          const timer = set(() => { pending.delete(timer); run(); }, ms);
          pending.add(timer);
          return timer;
        }) as typeof setTimeout;
        globalThis.clearTimeout = ((timer: ReturnType<typeof setTimeout>) => { pending.delete(timer); clear(timer); }) as typeof clearTimeout;
        try {
          s.subscriber.connect();
          s.run(at);
          s.last().muted = true;
          s.run(stop);
          s.subscriber[end]();
          s.run(100);   // lets the endpoint's own replies in flight finish
          assert.equal(pending.size, 0);
          const before = [s.sockets.length, s.errors.length, s.attempts.length];
          s.run(4 * LIMIT_MS);
          assert.deepEqual([s.sockets.length, s.errors.length, s.attempts.length], before);
        } finally {
          globalThis.setTimeout = set;
          globalThis.clearTimeout = clear;
        }
      });
    }
  }
});

test("a callback that restarts or closes the subscriber wins over the check", (t) => {
  const s = start(t);
  s.run(1_000);
  // Restart from onLogs: the old connection must not touch the timer of the new one.
  s.hooks.onLogs = () => { s.hooks.onLogs = undefined; s.subscriber.connect(); };
  s.last().log("restart");
  assert.equal(s.sockets.length, 2);
  s.last().muted = true;           // never opens
  s.run(LIMIT_MS + 1_000);
  assert.equal(s.sockets.length, 3, "the new connection kept its own check");
  // Restart from the report of a stall: one new connection, not two.
  s.last().muted = true;
  s.hooks.onError = () => { s.hooks.onError = undefined; s.subscriber.connect(); };
  s.run(2 * LIMIT_MS);
  assert.equal(s.sockets.length, 4);
  // Close from the report of a stall: no new connection.
  s.last().muted = true;
  s.hooks.onError = () => s.subscriber.close();
  s.run(4 * LIMIT_MS);
  assert.equal(s.sockets.length, 4);
});

test("seeded schedules: one reconnect exactly 15 s after the last frame, and none without a stall", async (t) => {
  let seed = 0x5eed;
  const below = (limit: number): number => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor(seed / 2 ** 32 * limit);
  };
  for (let round = 0; round < 40; round += 1) {
    await t.test("schedule " + round, (c) => {
      const s = start(c, { latencyMs: 10 + 10 * below(120), health: below(2) === 0 ? "answer" : "refuse" });
      const every = 50 + 10 * below(3_000);
      const stallAt = below(4) === 0 ? Infinity : 10_000 + 10 * below(4_000);
      // The reference: the time of the last frame this connection delivered.
      const socket = s.last();
      let lastFrame = 0, signatures = 0;
      const expected: string[] = [];
      s.run(20, () => {
        const deliver = socket.onmessage;
        if (deliver !== null) socket.onmessage = (event) => { lastFrame = s.now(); deliver(event); };
      });
      let firedAt = -1;
      s.run(70_000, () => {
        if (s.now() >= stallAt) socket.muted = true;
        if (!socket.muted && s.now() % every === 0) {
          signatures += 1;
          expected.push(String(signatures));
          socket.log(String(signatures));
        }
        if (firedAt < 0 && s.attempts.length > 0) firedAt = s.now();
      });
      if (stallAt === Infinity) {
        assert.deepEqual([s.attempts, s.errors, s.sockets.length], [[], [], 1]);
      } else {
        // A timer set while the clock is inside a step runs at most one step later.
        assert.ok(Math.abs(firedAt - lastFrame - LIMIT_MS) <= 2 * STEP_MS, firedAt + " after " + lastFrame);
        assert.deepEqual([s.attempts, s.errors, s.sockets.length], [[1], [SILENT], 2]);
      }
      assert.deepEqual(s.delivered, expected);
      s.subscriber.close();
    });
  }
});
