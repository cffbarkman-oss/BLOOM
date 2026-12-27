/**
 * Edge cases for the rate limiter, security headers and graceful shutdown.
 * Sibling suites pin the main paths. Each test here closes a gap they leave.
 *
 * Synthetic: stores, clocks and requests are in-memory fakes.
 * Only the drain tests listen, on 127.0.0.1 and a free port. Nothing sleeps.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { test, type TestContext } from "node:test";
import { InMemoryBucketStore, LIMIT_POLICY_V1, matchRoute, type BucketStore, type Method } from "@bark/api";
import { createHttpSecurity, STATIC_DOCUMENT_CSP } from "../src/http-security.js";
import { createRateLimiter, keySubject, principalSubject, type AbuseSignalRecord, type RateLimiterOptions } from "../src/rate-limit.js";
import { closeGracefully, type ShutdownResult } from "../src/shutdown.js";

type Caller = ReturnType<typeof principalSubject> | null;

const T0 = 10_000; // synthetic whole seconds
const GLOBAL_MAX = LIMIT_POLICY_V1.global.max;
const DIGEST = "a".repeat(64);
const INVALID_CLOCK = /^RangeError: Invalid limit clock$/u;
/** Every reading that is not a whole, nonnegative, safe second. */
const BAD_CLOCKS = [Number.NaN, Infinity, -Infinity, -1, 0.5, T0 + 0.5, 2 ** 53];

function route(method: Method, path: string) {
  const match = matchRoute(method, path);
  assert.ok(match, method + " " + path);
  return match;
}
const search = route("GET", "/v1/search");
const dmSend = route("POST", "/social/dm/requests/send");
const reportSends = ["/v1/moderation/reports", "/social/rooms/reports/send", "/social/dm/reports/send"]
  .map(path => route("POST", path));

const peerRequest = (remoteAddress = "192.0.2.1"): IncomingMessage =>
  ({ socket: { remoteAddress }, headers: {} }) as unknown as IncomingMessage;

/** A limiter whose every peer hashes to DIGEST and whose records are kept. */
function signalHarness(abuse: NonNullable<RateLimiterOptions["abuse"]>, options: RateLimiterOptions = {}, builtAt = T0) {
  const records: AbuseSignalRecord[] = [];
  const limiter = createRateLimiter(builtAt, {
    abuse, ipHash: () => DIGEST, recordAbuse: record => { records.push(record); }, ...options,
  });
  const admit = (caller: Caller, at: number, match = search) => {
    const req = peerRequest();
    assert.equal(limiter.consumeRoute(match, caller, at, req).allowed, true);
    return req;
  };
  const respond = (caller: Caller, at: number, status = 401, match = search) =>
    limiter.completed(admit(caller, at, match), status, at);
  return { limiter, records, admit, respond };
}
const authFailure = (threshold: number, windowSeconds = 30) =>
  ({ "auth-failure": { threshold, windowSeconds, action: "flag-for-review" } }) as const;

// ---------------------------------------------------------------- admission buckets

test("principal and key windows with one raw id never mix", () => {
  const { max, windowSeconds } = dmSend.route.rateLimit;
  const id = "synthetic-shared";
  for (const [first, second] of [[principalSubject(id), keySubject(id)], [keySubject(id), principalSubject(id)]]) {
    const limiter = createRateLimiter(T0);
    const spend = (subject: Caller, at: number) => {
      const decision = limiter.consumeRoute(dmSend, subject, at);
      return [decision.allowed, decision.remaining, decision.resetAt];
    };
    const drain = (subject: Caller, at: number) => {
      for (let used = 1; used <= max; used++) assert.deepEqual(spend(subject, at), [true, max - used, at + windowSeconds]);
      for (let extra = 0; extra < 3; extra++) assert.deepEqual(spend(subject, at), [false, 0, at + windowSeconds]);
    };
    drain(first!, T0);
    drain(second!, T0 + 20); // a full quota, on its own later window
    const reset = T0 + windowSeconds;
    assert.equal(spend(first!, reset - 1)[0], false);
    assert.deepEqual(spend(first!, reset), [true, max - 1, reset + windowSeconds]);
    assert.equal(spend(second!, reset)[0], false, "one reset does not refill the other kind");
  }

  // Refused callers stop at their own bucket, so they never drain the shared one.
  const limiter = createRateLimiter(T0);
  for (const subject of [principalSubject(id), keySubject(id)]) {
    for (let attempt = 0; attempt < 4 * max; attempt++) limiter.consumeRoute(dmSend, subject, T0);
  }
  assert.equal(limiter.consumeGlobal(T0).remaining, GLOBAL_MAX - 2 * max - 1);
});

test("a zigzag clock grants one quota per forward window", () => {
  const { max } = dmSend.route.rateLimit;
  const limiter = createRateLimiter(T0);
  const callers = [principalSubject("synthetic-shared"), keySubject("synthetic-shared")];
  // Only a reading past the highest one so far can open a window.
  const steps = [[0, max], [59, 0], [0, 0], [60, max], [0, 0], [59, 0], [119, 0], [60, 0], [120, max], [0, 0]] as const;
  for (const [index, [offset, expected]] of steps.entries()) {
    for (const caller of callers) {
      let admitted = 0;
      for (let attempt = 0; attempt < max + 2; attempt++) {
        if (limiter.consumeRoute(dmSend, caller, T0 + offset).allowed) admitted++;
      }
      assert.equal(admitted, expected, "step " + index + " " + JSON.stringify(caller));
    }
  }
});

test("unusable clocks are refused at every entry point without spending", () => {
  const limiter = createRateLimiter(T0);
  const caller = principalSubject("synthetic");
  for (const clock of BAD_CLOCKS) {
    assert.throws(() => createRateLimiter(clock), INVALID_CLOCK, String(clock));
    assert.throws(() => limiter.consumeGlobal(clock), INVALID_CLOCK, String(clock));
    assert.throws(() => limiter.consumeRoute(dmSend, caller, clock), INVALID_CLOCK, String(clock));
    assert.throws(() => limiter.consumePreflight(clock, peerRequest()), INVALID_CLOCK, String(clock));
  }
  assert.equal(limiter.consumeRoute(dmSend, caller, T0).remaining, dmSend.route.rateLimit.max - 1);
  assert.equal(limiter.consumePreflight(T0, peerRequest()).remaining, LIMIT_POLICY_V1.preflight.max - 1);
  assert.deepEqual(limiter.consumeGlobal(T0),
    { allowed: true, limit: GLOBAL_MAX, remaining: GLOBAL_MAX - 2, resetAt: T0 + 60, retryAfterSeconds: 0 });
});

test("refused or distant clocks keep idle pruning on schedule", () => {
  const inner = new InMemoryBucketStore();
  const pruned: number[] = [];
  const primed: string[] = [];
  const store: BucketStore = {
    update: (key, now, operation) => { primed.push(key); return inner.update(key, now, operation); },
    prune: now => { const removed = inner.prune(now); pruned.push(now); return removed; },
  };
  const limiter = createRateLimiter(T0, { store });
  // Both shared windows open at construction, not at first use.
  assert.deepEqual(primed, ['["<global>","global"]', '["<global>","anonymous"]']);
  assert.equal(limiter.consumeGlobal(T0 + 30).resetAt, T0 + 60);

  for (const clock of [Infinity, 2 ** 53, T0 + 60.5]) assert.throws(() => limiter.consumeGlobal(clock), INVALID_CLOCK);
  assert.deepEqual(pruned, []);
  // After ten idle windows one prune is enough. It does not repeat to catch up.
  for (const offset of [600, 601, 659, 0, 660]) limiter.consumeGlobal(T0 + offset);
  assert.deepEqual(pruned, [T0 + 600, T0 + 660]);
});

// ---------------------------------------------------------------- abuse signals

test("abuse counters separate principal, key and peer sharing one id", () => {
  const { limiter, records, respond } = signalHarness(authFailure(2));
  // The anonymous caller is counted by its peer digest, the same text again.
  const callers: Caller[] = [principalSubject(DIGEST), keySubject(DIGEST), null];
  for (const caller of callers) respond(caller, T0);
  assert.equal(records.length, 0, "three single failures are not one caller's threshold");
  for (const caller of [...callers].reverse()) respond(caller, T0 + 1);
  for (const caller of callers) respond(caller, T0 + 2);
  assert.deepEqual(records, (["ip-hash", "key", "principal"] as const).map(kind => ({
    policyVersion: 1, kind: "auth-failure", action: "flag-for-review", subject: { kind, id: DIGEST },
    route: "GET /v1/search", observedAt: T0 + 1, threshold: 2, windowSeconds: 30,
  })));
  // Counting failures costs no quota: six verified requests plus this probe.
  assert.equal(limiter.consumeGlobal(T0 + 2).remaining, GLOBAL_MAX - 7);
});

test("signal windows roll over on the exact second", () => {
  // Each row: threshold, failure offsets, then the offsets that must record.
  const rows: [number, number[], number[]][] = [
    [2, [0, 29], [29]],
    [2, [0, 30], []], // straddles the rollover, so each window holds one
    [2, [0, 30, 59], [59]],
    [2, [0, 30, 60], []],
    [2, [0, 0, 1, 29], [0]],
    [2, [0, 0, 30, 30], [0, 30]],
    [2, [7, 36, 37, 37], [36, 37]], // anchored to the first failure, not to T0
    [1, [0, 29, 30, 59, 60], [0, 30, 60]],
    [3, [0, 29, 29, 30, 30, 59, 59], [29, 59]],
  ];
  for (const [threshold, failures, expected] of rows) {
    for (const caller of [principalSubject("synthetic"), keySubject("synthetic"), null]) {
      const { records, respond } = signalHarness(authFailure(threshold));
      for (const offset of failures) respond(caller, T0 + offset);
      assert.deepEqual(records.map(record => record.observedAt - T0), expected, threshold + ": " + failures.join(" "));
    }
  }
});

test("a rewound clock never reopens or repeats a signal window", () => {
  const { records, respond } = signalHarness(authFailure(2));
  const caller = keySubject("synthetic");
  respond(caller, T0 + 30);
  respond(caller, T0); // same window; the record keeps the host's own reading
  assert.deepEqual(records.map(record => record.observedAt), [T0]);
  for (const offset of [59, 0, 30, 59, 0]) respond(caller, T0 + offset);
  assert.equal(records.length, 1);
  for (const offset of [60, 0]) respond(caller, T0 + offset);
  assert.deepEqual(records.map(record => record.observedAt), [T0, T0], "a new window counts from one again");
});

test("an unusable completion clock neither counts nor records a failure", () => {
  const { limiter, records, admit, respond } = signalHarness(authFailure(2));
  const caller = principalSubject("synthetic");
  for (const clock of BAD_CLOCKS) {
    for (const reading of [clock, () => clock]) {
      const req = admit(caller, T0);
      assert.throws(() => limiter.completed(req, 401, reading), INVALID_CLOCK, String(clock));
      assert.equal(limiter.completed(req, 401, T0), undefined, "a completion is not replayed");
    }
  }
  respond(caller, T0);
  assert.equal(records.length, 0, "only the first usable failure has counted");
  respond(caller, T0);
  assert.equal(records.length, 1);
  // Responses that are no signal do not depend on the clock at all.
  const broken = () => { throw new Error("synthetic clock failure"); };
  assert.equal(limiter.completed(admit(caller, T0), 200, broken), undefined);
  assert.throws(() => limiter.completed(admit(caller, T0), 401, broken), /synthetic clock failure/u);
});

test("each response is judged once, whatever status came first", () => {
  const { limiter, records, admit } = signalHarness(authFailure(1));
  const caller = principalSubject("synthetic");
  const req = admit(caller, T0);
  limiter.completed(req, 200, T0);
  limiter.completed(req, 401, T0);
  limiter.completed(peerRequest(), 401, T0); // never admitted here
  assert.equal(records.length, 0);
  limiter.completed(admit(caller, T0), 401, T0);
  assert.equal(records.length, 1);
});

test("a peer digest can only ever carry an auth failure", () => {
  const signal = { threshold: 1, windowSeconds: 30, action: "throttle" } as const;
  const all = { "auth-failure": signal, "message-request-spam": signal, "report-flooding": signal };
  const { records, respond } = signalHarness(all);
  // A shared address must not brand its users as spammers.
  for (const match of [dmSend, ...reportSends]) {
    for (const status of [200, 429]) respond(null, T0, status, match);
  }
  assert.equal(records.length, 0);
  respond(null, T0, 403, dmSend);
  for (const match of [dmSend, ...reportSends]) respond(principalSubject(match.route.path), T0, 200, match);
  assert.deepEqual(records.map(record => [record.kind, record.subject.kind]), [
    ["auth-failure", "ip-hash"], ["message-request-spam", "principal"],
    ["report-flooding", "principal"], ["report-flooding", "principal"], ["report-flooding", "principal"],
  ]);
});

test("the private preflight peer never reaches an abuse record", () => {
  const records: AbuseSignalRecord[] = [];
  const limiter = createRateLimiter(T0, { abuse: authFailure(1), recordAbuse: record => { records.push(record); } });
  // Each address still gets its own preflight window.
  const requests = ["192.0.2.1", "192.0.2.2", "192.0.2.1"].map(address => peerRequest(address));
  const max = LIMIT_POLICY_V1.preflight.max;
  assert.deepEqual(requests.map(req => limiter.consumePreflight(T0, req).remaining), [max - 1, max - 1, max - 2]);
  for (const req of requests) limiter.completed(req, 403, T0);
  assert.equal(records.length, 0, "that local identity stays inside the limiter");
});

test("a failing sink spends its window and is not retried", () => {
  let calls = 0;
  const { respond } = signalHarness(authFailure(1),
    { recordAbuse: () => { calls++; throw new Error("synthetic sink failure"); } });
  const caller = keySubject("synthetic");
  assert.throws(() => respond(caller, T0), /synthetic sink failure/u);
  for (const offset of [0, 29]) respond(caller, T0 + offset);
  assert.equal(calls, 1);
  assert.throws(() => respond(caller, T0 + 30), /synthetic sink failure/u);
  assert.equal(calls, 2);
});

test("signal windows survive a restart but refuse a changed threshold", () => {
  const store = new InMemoryBucketStore();
  const caller = principalSubject("synthetic");
  const first = signalHarness(authFailure(2), { store });
  first.respond(caller, T0);
  const restarted = signalHarness(authFailure(2), { store }, T0 + 5);
  restarted.respond(keySubject("synthetic"), T0 + 5);
  assert.equal(restarted.records.length, 0);
  restarted.respond(caller, T0 + 29);
  assert.deepEqual([first.records.length, restarted.records.map(record => record.observedAt)], [0, [T0 + 29]]);

  // A live window is never repriced. The new threshold starts with a new one.
  const changed = signalHarness(authFailure(1), { store }, T0 + 29);
  assert.throws(() => changed.respond(caller, T0 + 29), /Bucket policy changed/u);
  assert.equal(changed.records.length, 0);
  changed.respond(caller, T0 + 30);
  assert.deepEqual(changed.records.map(record => record.observedAt), [T0 + 30]);
});

// ---------------------------------------------------------------- security headers

const ORIGIN = "https://synthetic.example";
const OTHER = "https://other.example";
const strict = createHttpSecurity({
  tlsTerminated: true, cors: { allowedOrigins: [ORIGIN, "http://127.0.0.1:3000"], credentials: true },
});
const grant = (names?: string) => strict.preflight(ORIGIN, "GET", names, ["GET", "POST"]);

test("spoofed, padded or recased origins receive only the default headers", () => {
  const denied = strict.headers();
  const admitted = strict.headers(ORIGIN);
  assert.equal(admitted["access-control-allow-origin"], ORIGIN);
  assert.equal(admitted["access-control-allow-credentials"], "true");
  const spoofed: unknown[] = [
    // Padding: ordinary, control and invisible characters on either side.
    ...[" ", "\t", "\r\n", "\u0000", "\u00a0", "\u200b", "\ufeff"].flatMap(pad => [pad + ORIGIN, ORIGIN + pad]),
    // The same site in a spelling that no browser serializes.
    "HTTPS://synthetic.example", "https://Synthetic.Example", ORIGIN.toUpperCase(), ORIGIN + ".", ORIGIN + ":443",
    ORIGIN + "/", "https://\uff53ynthetic.example", "https:synthetic.example", "https:\\\\synthetic.example",
    // Another site that only contains the allowed text.
    "http://synthetic.example", ORIGIN + ".other.example", ORIGIN + "@other.example", OTHER + "/" + ORIGIN,
    OTHER + "#" + ORIGIN, "https://sub.synthetic.example", "127.0.0.1:3000", "http://127.0.0.1:30000",
    // Joined repeats, opaque values and lookups that inherit.
    ORIGIN + "," + OTHER, OTHER + ", " + ORIGIN, ORIGIN + " " + ORIGIN, "null", "undefined", "*", "",
    ...Object.getOwnPropertyNames(Object.prototype),
    // Values that only turn into the origin when coerced.
    [ORIGIN], new String(ORIGIN), { toString: () => ORIGIN }, null, true,
  ];
  for (const origin of spoofed as string[]) {
    const label = JSON.stringify(origin);
    assert.deepEqual(strict.headers(origin), denied, label);
    assert.equal(strict.preflight(origin, "GET", undefined, ["GET"]), null, label);
  }
  // Every kind of answer carries the static policy unchanged.
  for (const headers of [denied, admitted, grant(), grant("authorization")]) {
    assert.equal(headers?.["content-security-policy"], STATIC_DOCUMENT_CSP);
    assert.equal(headers?.["strict-transport-security"], "max-age=31536000");
  }
});

test("prototype keys are never header names or methods", () => {
  assert.equal(grant("authorization")?.["access-control-allow-headers"], "authorization");
  const inherited = Object.getOwnPropertyNames(Object.prototype);
  for (const name of ["__proto__", "constructor", "valueOf"]) assert.ok(inherited.includes(name), name);
  for (const name of [...inherited, "prototype", "size", "has"]) {
    for (const names of [name, name.toUpperCase(), "authorization, " + name, name + ",content-type"]) {
      assert.equal(grant(names), null, names);
    }
    assert.equal(strict.preflight(ORIGIN, name, undefined, ["GET", name]), null, name);
  }
});

test("a preflight grant lists canonical names, never request bytes", () => {
  const cases: [string, string | null][] = [
    ["\tAuthorization\r\n", "authorization"],
    ["\u00a0CONTENT-TYPE", "content-type"],
    ["Idempotency-Key,\tidempotency-key , AUTHORIZATION", "idempotency-key, authorization"],
    ["authorization\r\nx-synthetic: 1", null],
    ["authorization content-type", null],
    ["authorization;content-type", null],
    ["author\u200bization", null],
    ["authorization\u0000", null],
    ["authorization,,content-type", null],
    ["*", null],
    [" ", null],
  ];
  for (const [names, expected] of cases) {
    assert.equal(grant(names)?.["access-control-allow-headers"] ?? null, expected, JSON.stringify(names));
    if (expected === null) assert.equal(grant(names), null, JSON.stringify(names));
  }
});

// ---------------------------------------------------------------- graceful shutdown

const BUDGET = 1_000;
const turn = () => new Promise<void>(resolve => setImmediate(resolve));

/**
 * Shutdown time under test control. Drain polls wake on the next event-loop turn.
 * The clock and the deadline timer can disagree, as on a busy host.
 */
function steppedTime() {
  let time = 0;
  let fire = () => {};
  const timer = new Promise<void>(resolve => { fire = resolve; });
  return {
    options: { timeoutMs: BUDGET, now: () => time, sleep: (ms: number) => ms === BUDGET ? timer : turn() },
    setClock: (at: number) => { time = at; },
    fireTimer: () => { fire(); },
    /** Ends any running shutdown, so a failed test stops polling. */
    expire: () => { time = BUDGET; fire(); },
  };
}

/** A stand-in that closes at once, or never does. */
function stubServer(calls: string[], closes: boolean, inFlight?: () => unknown) {
  return {
    close: (callback: () => void) => { calls.push("close"); if (closes) callback(); },
    closeIdleConnections: () => { calls.push("idle"); },
    closeAllConnections: () => { calls.push("force"); },
    ...(inFlight === undefined ? {} : { inFlight }),
  } as unknown as Server;
}

test("the clock decides the deadline even when its timer is late", async () => {
  const cases = [
    [BUDGET - 1, "resolve", "stopped"], [BUDGET - 1, "reject", "failed"],
    [BUDGET, "resolve", "timed-out"], [BUDGET, "reject", "timed-out"],
    [BUDGET + 1, "resolve", "timed-out"], [BUDGET + 1, "reject", "timed-out"],
  ] as const;
  for (const [at, ending, indexerStatus] of cases) {
    const time = steppedTime(); // its deadline timer never fires here
    let signal: AbortSignal | undefined;
    let settle = () => {};
    const indexer = {
      stop: (deadline?: AbortSignal) => new Promise<void>((resolve, reject) => {
        signal = deadline;
        settle = () => { if (ending === "resolve") resolve(); else reject(new Error("synthetic stop failure")); };
      }),
    };
    const shutdown = closeGracefully(stubServer([], true), { ...time.options, indexer });
    await turn();
    time.setClock(at);
    assert.equal(signal?.aborted, false, "nothing has looked at the clock yet");
    settle();
    const label = at + " " + ending;
    assert.deepEqual(await shutdown,
      { drained: true, waitedMs: at, stoppedIndexer: indexerStatus === "stopped", indexerStatus }, label);
    // A stop within the budget never sees its signal abort, not even afterwards.
    assert.equal(signal?.aborted, at >= BUDGET, label);
  }
});

test("an unusable in-flight count never counts as drained", async () => {
  for (const count of [Number.NaN, -1, 0.5, null, undefined, "0", false]) {
    for (const closes of [true, false]) {
      const time = steppedTime();
      const calls: string[] = [];
      const shutdown = closeGracefully(stubServer(calls, closes, () => count), time.options);
      for (let poll = 0; poll < 5; poll++) await turn();
      const label = String(count) + " " + closes;
      // No later idle sweep either: an answer might still be flushing.
      assert.deepEqual(calls, ["close", "idle"], label);
      time.expire();
      assert.deepEqual(await shutdown,
        { drained: false, waitedMs: BUDGET, stoppedIndexer: false, indexerStatus: "absent" }, label);
      assert.deepEqual(calls, ["close", "idle", "force"], label);
    }
  }
});

/**
 * A loopback server that answers at once, except on `/held`, which the test ends.
 * Idle connections never expire here, so only a shutdown closes them.
 */
function syntheticServer(hooked = true) {
  let inFlight = 0;
  const held: ServerResponse[] = [];
  const server = createHttpServer({ keepAliveTimeout: 0 }, (req, res) => {
    inFlight += 1;
    res.on("close", () => { inFlight -= 1; });
    if (req.url === "/held") held.push(res);
    else res.end("synthetic-ok");
  });
  if (hooked) Object.defineProperty(server, "inFlight", { value: () => inFlight });
  return { server, held, inFlight: () => inFlight };
}

/** A raw client that never closes first. Every close seen is the server's. */
async function openClient(port: number) {
  const socket = connect({ host: "127.0.0.1", port });
  let text = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => { text += chunk; });
  const closed = new Promise<void>(resolve => { socket.once("close", () => { resolve(); }); });
  await once(socket, "connect");
  socket.on("error", () => {}); // a forced close may arrive as a reset
  return {
    closed,
    text: () => text,
    send: (raw: string) => { socket.write(raw); },
    async received(needle: string) { while (!text.includes(needle)) await once(socket, "data"); },
  };
}
const get = (path: string, extra = "") => "GET " + path + " HTTP/1.1\r\nHost: 127.0.0.1\r\n" + extra + "\r\n";

async function listen(server: Server): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  assert.equal(address.address, "127.0.0.1");
  return address.port;
}

/** Runs a scenario and always frees the port, after a test timeout too. */
async function guarded(t: TestContext, server: Server, time: { expire(): void }, scenario: () => Promise<void>) {
  try {
    await Promise.race([scenario(), once(t.signal, "abort").then(() => assert.fail("the scenario timed out"))]);
  } finally {
    time.expire();
    server.closeAllConnections();
    server.close();
  }
}

const DRAINED: ShutdownResult = { drained: true, waitedMs: 0, stoppedIndexer: false, indexerStatus: "absent" };
const CUT: ShutdownResult = { drained: false, waitedMs: BUDGET, stoppedIndexer: false, indexerStatus: "absent" };

test("idle connections close while an active answer is still finished", { timeout: 10_000 }, async t => {
  const { server, held, inFlight } = syntheticServer();
  const time = steppedTime();
  await guarded(t, server, time, async () => {
    const port = await listen(server);
    const idle = await Promise.all([openClient(port), openClient(port), openClient(port)]);
    for (const client of idle) {
      client.send(get("/quick"));
      await client.received("synthetic-ok");
    }
    const active = await openClient(port);
    active.send(get("/held"));
    await once(server, "request");
    assert.equal(inFlight(), 1);

    let result: ShutdownResult | undefined;
    const shutdown = closeGracefully(server, time.options).then(value => { result = value; });
    await Promise.all(idle.map(client => client.closed));
    await assert.rejects(openClient(port), { code: "ECONNREFUSED" });
    assert.deepEqual([server.listening, inFlight(), result], [false, 1, undefined]);

    const [response] = held;
    response!.setHeader("content-length", "10");
    response!.write("first");
    await active.received("first");
    assert.equal(result, undefined, "half an answer does not end the drain");
    response!.end("-last");
    await Promise.all([shutdown, active.closed]);
    assert.match(active.text(), /^HTTP\/1\.1 200 OK\r\n[\s\S]*\r\n\r\nfirst-last$/u);
    assert.deepEqual(result, DRAINED);
    assert.equal(inFlight(), 0);
  });
});

test("a half-sent request blocks the drain until the deadline", { timeout: 10_000 }, async t => {
  const { server, inFlight } = syntheticServer();
  const time = steppedTime();
  await guarded(t, server, time, async () => {
    const client = await openClient(await listen(server));
    // One write holds a whole request and half of another.
    client.send(get("/quick") + "GET /quick HTTP/1.1\r\nHost:");
    await client.received("synthetic-ok");

    let result: ShutdownResult | undefined;
    const shutdown = closeGracefully(server, time.options).then(value => { result = value; });
    for (let poll = 0; poll < 20; poll++) await turn();
    time.setClock(BUDGET - 1);
    for (let poll = 0; poll < 20; poll++) await turn();
    // Nothing is in flight, yet an open connection means the close is unfinished.
    assert.deepEqual([inFlight(), result], [0, undefined]);
    time.expire();
    await Promise.all([shutdown, client.closed]);
    assert.deepEqual(result, CUT);
  });
});

test("without the in-flight hook only closed connections count as drained", { timeout: 10_000 }, async t => {
  for (const [header, expected] of [["Connection: close\r\n", DRAINED], ["", CUT]] as const) {
    const { server, held } = syntheticServer(false);
    const time = steppedTime();
    await guarded(t, server, time, async () => {
      const client = await openClient(await listen(server));
      client.send(get("/held", header));
      await once(server, "request");
      const shutdown = closeGracefully(server, time.options);
      held[0]!.end("synthetic-late");
      await client.received("synthetic-late");
      // A keep-alive connection stays open, and the result says so.
      if (expected === CUT) time.expire();
      assert.deepEqual(await shutdown, expected);
      await client.closed;
    });
  }
});

test("one server drains again after every new listen", { timeout: 10_000 }, async t => {
  const { server, held } = syntheticServer();
  const time = steppedTime();
  await guarded(t, server, time, async () => {
    // Never opened. Node reports an error, yet nothing is left to drain.
    assert.deepEqual(await closeGracefully(server, time.options), DRAINED);
    for (let round = 1; round <= 3; round++) {
      const client = await openClient(await listen(server));
      client.send(get("/held"));
      await once(server, "request");
      const stops: string[] = [];
      const indexer = (name: string) => ({ stop: async () => { stops.push(name); } });
      const calls = ["first", "second", "third"].map(name =>
        closeGracefully(server, { ...time.options, indexer: indexer(name) }));
      held.pop()!.end("synthetic-round-" + round);
      const results = await Promise.all(calls);
      await client.closed;
      assert.match(client.text(), new RegExp("synthetic-round-" + round + "$", "u"));
      assert.deepEqual(stops, ["first"], "joined calls start nothing");
      for (const result of results) {
        assert.deepEqual(result, { ...DRAINED, stoppedIndexer: true, indexerStatus: "stopped" });
      }
      assert.deepEqual(await closeGracefully(server, time.options), DRAINED, "closed already");
      assert.deepEqual([server.listening, server.address()], [false, null]);
    }
  });
});

test("a zero timeout closes at once without any timer", { timeout: 10_000 }, async t => {
  const { server, held } = syntheticServer();
  const time = steppedTime();
  await guarded(t, server, time, async () => {
    const port = await listen(server);
    const clients = await Promise.all([openClient(port), openClient(port)]);
    clients[0]!.send(get("/quick"));
    await clients[0]!.received("synthetic-ok");
    clients[1]!.send(get("/held"));
    await once(server, "request");
    let sleeps = 0;
    const sleep = () => { sleeps++; return new Promise<void>(() => {}); };
    const result = await closeGracefully(server, { timeoutMs: 0, now: () => 0, sleep });
    assert.deepEqual(result, { ...DRAINED, drained: false });
    await Promise.all(clients.map(client => client.closed));
    assert.deepEqual([sleeps, held.length, clients[1]!.text()], [0, 1, ""]);
    await assert.rejects(openClient(port), { code: "ECONNREFUSED" });
  });
});
