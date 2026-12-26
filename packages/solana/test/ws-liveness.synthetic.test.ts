import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { LogsSubscriber, type WebSocketLike } from "../src/ws.js";

/**
 * Synthetic endpoints on a mocked clock. No network and no real log data.
 */

const STEP_MS = 10;
const LIMIT_MS = 15_000;
type Request = { id: number; method: string };
/**
 * What a node does with heartbeats. "refuse-null" is a refusal without the
 * request id, "answer-close" answers and then closes, and a number answers that
 * many heartbeats and ignores the rest.
 */
type Health = "answer" | "refuse" | "refuse-null" | "ignore" | "close" | "answer-close" | number;

interface Endpoint {
  /** A list is a load balancer: each new connection gets the next node. */
  health: Health | readonly Health[];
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

  constructor(private readonly endpoint: Endpoint, private readonly index: number) {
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
    } else if (request.method === "getHealth") {
      const { health: all } = this.endpoint;
      const health = typeof all === "object" ? all[this.index % all.length]! : all;
      if (health === "ignore" || (typeof health === "number" && this.heartbeats > health)) return;
      this.later(() => {
        if (health === "refuse") this.emit({ id: request.id, error: { code: -32601, message: "Method not found" } });
        else if (health === "refuse-null") this.emit({ id: null, error: { code: -32600, message: "Invalid request" } });
        else if (health !== "close") this.emit({ id: request.id, result: "ok" });
        if (health === "close" || health === "answer-close") this.drop();
      });
    }
  }

  /** The endpoint closes the connection. */
  drop(): void { this.closed = true; this.onclose?.({}); }

  close(): void { this.closed = true; }

  get heartbeats(): number { return this.sent.filter(({ method }) => method === "getHealth").length; }
}

function start(t: TestContext, change: Partial<Endpoint> = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const endpoint: Endpoint = { health: "answer", latencyMs: 20, opens: true, acknowledges: true, muteAfterAck: false, ...change };
  const sockets: SyntheticSocket[] = [];
  const errors: string[] = [], attempts: number[] = [], delivered: string[] = [];
  const hooks: { onLogs?: () => void; onError?: () => void } = {};
  let now = 0;
  const subscriber = new LogsSubscriber(["program-a"], {
    url: "wss://user:synthetic-secret@example.invalid/?api-key=synthetic-secret",
    socketFactory: () => { const socket = new SyntheticSocket(endpoint, sockets.length); sockets.push(socket); return socket; },
    onLogs: ({ signature }) => { delivered.push(signature); hooks.onLogs?.(); },
    onError: ({ message }) => { errors.push(message); hooks.onError?.(); },
    onReconnect: (attempt) => attempts.push(attempt),
  });
  const run = (ms: number, each?: () => void, step = STEP_MS): void => {
    for (const end = now + ms; now < end;) { now += step; t.mock.timers.tick(step); each?.(); }
  };
  subscriber.connect();
  return { endpoint, hooks, sockets, errors, attempts, delivered, subscriber, run, now: () => now, last: () => sockets.at(-1)! };
}

const SILENT = "websocket went silent, reconnecting; logs may be missing (host=example.invalid)";
const UNANSWERED = "endpoint does not answer heartbeats; a silent websocket cannot be detected (host=example.invalid)";
const STOPPED = "3 connections in a row ended soon after a heartbeat, no more are sent; a silent websocket cannot be detected (host=example.invalid)";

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
  for (const [health, latencyMs] of [["answer", 20], ["answer", 600], ["refuse", 20], ["refuse", 600], ["refuse-null", 20]] as const) {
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
      s.run(4 * LIMIT_MS + 4_000);   // 15 s, 15 s, then 30 s
      assert.deepEqual(s.attempts, [1, 2, 3]);
      assert.deepEqual(s.errors, [SILENT, SILENT, SILENT]);
      assert.equal(s.last().heartbeats, 0);
      Object.assign(s.endpoint, { opens: true, acknowledges: true });
      s.run(4 * LIMIT_MS);
      assert.equal(s.subscriber.isSubscribed, true, "recovers once the endpoint does");
      s.subscriber.close();
    });
  }
});

test("an endpoint that needs longer than the limit to answer connects on a later try", async (t) => {
  // Time to the handshake, then the same again to the acknowledgement; and the reconnects that costs.
  for (const [latencyMs, reconnects] of [[14_000, 0], [20_000, 2], [40_000, 3], [55_000, 4]] as const) {
    await t.test(latencyMs + " ms", (c) => {
      const s = start(c, { latencyMs });
      s.run(20 * LIMIT_MS, () => { if (s.subscriber.isSubscribed) s.endpoint.latencyMs = 20; });
      assert.deepEqual([s.attempts.length, s.subscriber.isSubscribed], [reconnects, true]);
      // The first heartbeat was still answered at the old speed, so it may be reported as well.
      assert.equal(s.errors.filter((error) => error === SILENT).length, reconnects);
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

test("an endpoint that dislikes or ignores heartbeats costs at most three extra reconnects", async (t) => {
  const HOUR = 3_600_000;
  const nodes: [Health | Health[], number][] = [
    // One kind of node, and the extra reconnects it costs on a quiet program.
    ["close", 3], ["answer-close", 3], ["ignore", 0], [1, 3], [5, 3], [30, 3],
    // A load balancer in front of several kinds.
    [["answer-close", "answer"], 1], [["answer-close", "ignore"], 1], [[2, "ignore"], 1],
    [["close", "answer-close", 1, "answer-close", 3], 3], [[1, "close", 4, "refuse"], 3],
  ];
  for (const everyMs of [0, 300, 7_000, 12_000]) {
    for (const [health, quiet] of nodes) {
      await t.test(JSON.stringify(health) + (everyMs === 0 ? ", quiet" : ", a log every " + everyMs + " ms"), (c) => {
        const s = start(c, { health });
        const log = everyMs === 0 ? undefined : () => { if (s.now() % everyMs === 0) s.last().log(String(s.now())); };
        s.run(HOUR / 3, log, 50);
        const settled = s.sockets.length;
        assert.ok(settled - 1 <= 3, "extra reconnects: " + (settled - 1));
        if (everyMs === 0) assert.equal(settled - 1, quiet);
        assert.equal(s.errors.filter((error) => error === STOPPED).length, settled === 4 ? 1 : 0);
        s.run(2 * HOUR, log, 50);
        // As before the check existed: one connection that stays, and delivers.
        assert.deepEqual([s.sockets.length, s.subscriber.isSubscribed], [settled, true]);
        if (settled === 4) assert.equal(s.last().heartbeats, 0);
        s.last().log("still delivered");
        assert.equal(s.delivered.at(-1), "still delivered");
        s.subscriber.close();
      });
    }
  }
});

test("seeded load balancers with ordinary drops: at most three extra reconnects per drop", async (t) => {
  let seed = 0xba1a;
  const below = (limit: number): number => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor(seed / 2 ** 32 * limit);
  };
  const kinds: Health[] = ["answer", "refuse", "refuse-null", "ignore", "close", "answer-close", 1, 2, 7, 40];
  for (let round = 0; round < 30; round += 1) {
    const health = Array.from({ length: 1 + below(6) }, () => kinds[below(kinds.length)]!);
    await t.test("set " + round + " " + JSON.stringify(health), (c) => {
      const s = start(c, { health });
      const everyMs = below(2) === 0 ? Infinity : 100 * (1 + below(200));
      for (let drops = 0; drops <= 4; drops += 1) {
        const before = s.sockets.length;
        s.run(60_000 * (1 + below(30)), () => { if (s.now() % everyMs === 0) s.last().log("log"); }, 50);
        assert.ok(s.sockets.length - before <= 3 + (drops === 0 ? 0 : 1), "after drop " + drops);
        s.last().drop();
      }
      s.subscriber.close();
    });
  }
});

test("three connections that end soon after a heartbeat stop the check until connect()", (t) => {
  const s = start(t, { health: "answer-close" });
  s.run(60_000);
  assert.deepEqual([s.attempts, s.errors], [[1, 1, 1], [STOPPED]]);
  assert.deepEqual(s.sockets.map(({ heartbeats }) => heartbeats), [1, 1, 1, 0]);
  s.endpoint.health = "answer";
  s.subscriber.connect();
  s.run(60_000);
  assert.ok(s.last().heartbeats > 1, "connect() starts over");
  s.subscriber.close();
});

test("ten good minutes after a heartbeat clear the doubt, one minute does not", async (t) => {
  for (const [minutes, repaired] of [[1, 3], [11, 6]] as const) {
    await t.test(minutes + " minutes between stalls", (c) => {
      const s = start(c);
      for (let stall = 0; stall < 6; stall += 1) {
        s.run(60_000 * minutes);
        s.last().muted = true;
        s.run(LIMIT_MS + 2_000);
      }
      assert.equal(s.attempts.length, repaired);
      assert.equal(s.errors.filter((error) => error === STOPPED).length, repaired === 3 ? 1 : 0);
      s.subscriber.close();
    });
  }
});

test("known limit: a node that turns after more than ten minutes costs one reconnect each time", (t) => {
  const s = start(t, { health: 100 });   // 100 answers take about 17 quiet minutes
  s.run(2 * 3_600_000, undefined, 50);
  assert.deepEqual([s.attempts.length, new Set(s.errors)], [7, new Set([SILENT])]);
  s.subscriber.close();
});

test("an ordinary drop during the first heartbeat keeps the check", (t) => {
  const s = start(t, { latencyMs: 100 });
  s.run(320);
  assert.deepEqual([s.last().heartbeats, s.subscriber.isSubscribed], [1, true]);
  s.last().drop();
  s.run(5_000);
  s.last().muted = true;
  s.run(LIMIT_MS + 2_000);
  assert.deepEqual([s.sockets.length, s.errors], [3, [SILENT]]);
  s.subscriber.close();
});

test("an error without an id is only an answer while a heartbeat is out", (t) => {
  const s = start(t);
  s.run(5_000);
  s.last().emit({ id: null, error: { code: -32700, message: "Parse error" } });
  assert.deepEqual(s.errors, ["Parse error"]);
  s.subscriber.close();
});

test("a stall right after the acknowledgement is reported, and as before not repaired", (t) => {
  const s = start(t, { muteAfterAck: true });
  s.run(10 * LIMIT_MS);
  // Nothing tells this apart from a node that ignores heartbeats.
  assert.deepEqual([s.sockets.length, s.attempts, s.errors], [1, [], [UNANSWERED]]);
  s.endpoint.muteAfterAck = false;
  s.subscriber.connect();
  s.run(1_000);
  s.endpoint.muteAfterAck = true;
  s.last().muted = true;
  s.run(10 * LIMIT_MS);
  assert.deepEqual([s.attempts, s.errors], [[1], [UNANSWERED, SILENT, UNANSWERED]]);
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
  // Restart from the report that heartbeats stop: the new socket stays, and nothing else opens.
  s.endpoint.health = "close";
  s.subscriber.connect();
  s.hooks.onError = () => { s.hooks.onError = undefined; s.endpoint.health = "answer"; s.subscriber.connect(); };
  s.run(60_000);
  assert.deepEqual([s.sockets.length, s.last().closed, s.subscriber.isSubscribed], [8, false, true]);
  // Close from the report of a stall: no new connection.
  s.last().muted = true;
  s.hooks.onError = () => s.subscriber.close();
  s.run(4 * LIMIT_MS);
  assert.equal(s.sockets.length, 8);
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
