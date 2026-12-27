/**
 * Invariants for server transport limits, security headers, rate-limiter subjects and the
 * health/limits matrix. Sibling suites cover the main paths. It pins exact sets, exact
 * boundaries and isolation between requests, callers and servers.
 *
 * Synthetic and offline: it uses in-memory fakes and hand-emitted requests; nothing listens or connects.
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import { InMemoryBucketStore, LIMIT_POLICY_V1, matchRoute, type BucketStore, type Method } from "@bark/api";
import type { FileEventStore } from "@bark/runner";
import { evaluateServerHealthAndLimits } from "../src/health-limits-matrix.js";
import {
  bodyLimit, bodyLimitExceeded, declaredBodyTooLarge, hasFramedBody, HTTP_LIMITS, markBodyLimitExceeded,
  markRequestExpired, requestExpired, resolveHttpLimits, setBodyLimit, type HttpLimitsOptions,
} from "../src/http-limits.js";
import { createHttpSecurity, STATIC_DOCUMENT_CSP, type HttpSecurityOptions } from "../src/http-security.js";
import { createRateLimiter, keySubject, principalSubject, type AbuseSignalRecord, type RateLimiterOptions } from "../src/rate-limit.js";
import { createServer, type ServerOptions } from "../src/server.js";

type LimitKey = keyof typeof HTTP_LIMITS;
const LIMIT_KEYS = Object.keys(HTTP_LIMITS) as LimitKey[];
const INVALID_VALUE = /^Error: Invalid HTTP transport limit$/u;
const INVALID_SHAPE = /^Error: Invalid HTTP transport limit configuration$/u;
const INVALID_ORDER = /^Error: Invalid HTTP timeout ordering$/u;

const T0 = 10_000; // synthetic whole seconds
const GLOBAL_MAX = LIMIT_POLICY_V1.global.max;
const DIGEST = "a".repeat(64);
const ORIGIN = "https://synthetic.example";

const fakeRequest = (headers: Record<string, unknown> = {}): IncomingMessage =>
  ({ headers }) as unknown as IncomingMessage;
const peerRequest = (remoteAddress = "192.0.2.1"): IncomingMessage =>
  ({ socket: { remoteAddress }, headers: {} }) as unknown as IncomingMessage;

function route(method: Method, path: string) {
  const match = matchRoute(method, path);
  assert.ok(match, method + " " + path);
  return match;
}
const search = route("GET", "/v1/search");
const dmSend = route("POST", "/social/dm/requests/send");

/** A store that answers health reads and holds nothing else. */
const synthStore = {
  healthObservation: () => ({
    state: "ok", events: 3, lastAppendedAt: 900_000, newestEventTime: 900,
    history: {
      status: "unknown", finality: "unverified", unknownIntervals: [], unknownExtent: false,
      malformedRows: 0, conflicts: 0, quarantined: 0, orderingUncertain: false,
    },
  }),
} as unknown as FileEventStore;
const healthInput = { store: synthStore, indexer: null, pipeline: null, now: 1_000 };
const buildServer = (options: Partial<ServerOptions> = {}) =>
  createServer({ store: synthStore, now: () => 1_000, logger: { log() {} }, ...options });

/**
 * Drives one synchronous GET /health. An aborted send closes without ever finishing. A stalled
 * send never ends at all, so only the server's response deadline can settle it.
 */
function send(server: ReturnType<typeof buildServer>, headers: Record<string, string> = {},
  ending: "finish" | "abort" | "stall" = "finish") {
  const req = { method: "GET", url: "/health", headers } as unknown as IncomingMessage;
  let status = 0;
  let sent: Record<string, string> = {};
  const res = Object.assign(new EventEmitter(), {
    headersSent: false, writableEnded: false, destroyed: false,
    writeHead(code: number, values: Record<string, string>) { status = code; sent = values; res.headersSent = true; },
    end() {
      if (ending === "stall") return;
      res.writableEnded = true;
      if (ending === "finish") res.emit("finish");
      res.emit("close");
    },
    destroy() { res.destroyed = true; res.emit("close"); },
  });
  server.emit("request", req, res);
  assert.notEqual(status, 0, "the route answers synchronously");
  return { req, res, status, headers: sent };
}

// ---------------------------------------------------------------- transport limits

test("every transport limit accepts one through its ceiling and nothing outside", () => {
  assert.deepEqual({ ...HTTP_LIMITS }, {
    bodyBytes: 65_536, headerBytes: 16_384, headersTimeoutMs: 10_000,
    requestTimeoutMs: 30_000, idleTimeoutMs: 10_000, keepAliveTimeoutMs: 5_000,
  });
  assert.equal(Object.isFrozen(HTTP_LIMITS), true);
  for (const key of LIMIT_KEYS) {
    // A one-millisecond request timeout needs an equally short header timeout to stay ordered.
    const companion: HttpLimitsOptions = key === "requestTimeoutMs" ? { headersTimeoutMs: 1 } : {};
    for (const value of [1, HTTP_LIMITS[key]]) {
      assert.equal(resolveHttpLimits({ ...companion, [key]: value })[key], value, key + " " + value);
    }
    for (const value of [0, -1, HTTP_LIMITS[key] + 1, 1.5, Number.NaN, null]) {
      assert.throws(() => resolveHttpLimits({ ...companion, [key]: value } as never), INVALID_VALUE, key + " " + value);
    }
  }
});

test("header timeout may equal the request timeout but never exceed it", () => {
  for (const ms of [1, 2, 9_999, 10_000]) {
    const equal = resolveHttpLimits({ headersTimeoutMs: ms, requestTimeoutMs: ms });
    assert.deepEqual([equal.headersTimeoutMs, equal.requestTimeoutMs], [ms, ms]);
  }
  for (const request of [1, 2, 9_999]) {
    assert.throws(() => resolveHttpLimits({ headersTimeoutMs: request + 1, requestTimeoutMs: request }),
      INVALID_ORDER, String(request));
  }
  // Only that pair is ordered today: idle and keep-alive timers are bounded independently.
  const short = resolveHttpLimits({ headersTimeoutMs: 1, requestTimeoutMs: 1 });
  assert.deepEqual([short.idleTimeoutMs, short.keepAliveTimeoutMs], [10_000, 5_000]);
  // With several faults the shape is judged first, then each value, then the ordering.
  assert.throws(() => resolveHttpLimits({ junk: 1, bodyBytes: 0, requestTimeoutMs: 1 } as never), INVALID_SHAPE);
  assert.throws(() => resolveHttpLimits({ bodyBytes: 0, requestTimeoutMs: 1 }), INVALID_VALUE);
});

test("resolved limits are frozen snapshots that unsafe overrides cannot reach", () => {
  const options: { bodyBytes: number | undefined; headerBytes?: number } = { bodyBytes: 1_024 };
  const first = resolveHttpLimits(options as HttpLimitsOptions);
  options.bodyBytes = 1;
  options.headerBytes = 1;
  assert.deepEqual([first.bodyBytes, first.headerBytes], [1_024, HTTP_LIMITS.headerBytes]);
  assert.equal(Object.isFrozen(first), true);
  assert.throws(() => { (first as { bodyBytes: number }).bodyBytes = 1 << 30; }, TypeError);
  assert.notEqual(resolveHttpLimits(), resolveHttpLimits());
  assert.notEqual(resolveHttpLimits(), HTTP_LIMITS);
  assert.equal(resolveHttpLimits({ bodyBytes: undefined } as unknown as HttpLimitsOptions).bodyBytes, HTTP_LIMITS.bodyBytes);
  // Prototype names are unknown keys, never a route around the ceilings.
  for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty", "maxHeaderSize"]) {
    assert.throws(() => resolveHttpLimits(Object.fromEntries([[name, 1]]) as HttpLimitsOptions), INVALID_SHAPE, name);
  }
});

test("request markers and body caps never leak between request objects", () => {
  const [marked, other] = [fakeRequest({ "content-length": "9" }), fakeRequest({ "content-length": "9" })];
  const clone = { ...marked } as IncomingMessage; // same shape, different identity
  const state = (req: IncomingMessage) => [requestExpired(req), bodyLimitExceeded(req), bodyLimit(req)];
  const untouched = [false, false, HTTP_LIMITS.bodyBytes];
  assert.deepEqual([marked, other, clone].map(state), [untouched, untouched, untouched]);

  markRequestExpired(marked);
  assert.deepEqual(state(marked), [true, false, HTTP_LIMITS.bodyBytes], "expiry is not an overflow or a cap");
  markBodyLimitExceeded(other);
  assert.deepEqual(state(other), [false, true, HTTP_LIMITS.bodyBytes], "overflow is not expiry or a cap");
  setBodyLimit(marked, 8);
  markRequestExpired(marked);
  assert.deepEqual(state(marked), [true, false, 8]);
  assert.deepEqual(state(clone), untouched);
  assert.deepEqual([declaredBodyTooLarge(marked), declaredBodyTooLarge(clone)], [true, false]);

  // Current behaviour: the latest valid cap wins, even when it is looser than the previous one. The
  // server sets the cap once per request; only the transport ceiling is a hard bound.
  setBodyLimit(marked, 9);
  assert.equal(bodyLimit(marked), 9);
});

test("interleaved declared lengths are each judged against their own cap at every edge", () => {
  const cases = [1, 2, 8, 4_095, 4_096, 65_535, HTTP_LIMITS.bodyBytes].flatMap(cap =>
    [-1, 0, 1].map(delta => ({ cap, delta, req: fakeRequest({ "content-length": String(cap + delta) }) })));
  for (const { cap, req } of cases) setBodyLimit(req, cap);
  for (const { cap, delta, req } of [...cases].reverse()) {
    assert.equal(declaredBodyTooLarge(req), delta === 1, "cap " + cap + " delta " + delta);
    assert.equal(hasFramedBody(req), cap + delta > 0, "cap " + cap + " delta " + delta);
    assert.equal(bodyLimit(req), cap, "judging a length does not move the cap");
  }
  // Chunked framing declares no length, so only the streaming reader can bound it.
  const chunked = fakeRequest({ "transfer-encoding": "chunked" });
  setBodyLimit(chunked, 1);
  assert.deepEqual([hasFramedBody(chunked), declaredBodyTooLarge(chunked)], [true, false]);
  const both = fakeRequest({ "transfer-encoding": "chunked", "content-length": "0" });
  assert.equal(hasFramedBody(both), true, "a zero length does not cancel chunked framing");
});

test("a server's tightened body cap applies per request and stays on that server", () => {
  const tight = buildServer({ httpLimits: { bodyBytes: 8 } });
  const wide = buildServer();
  const outcome = (server: typeof tight, length?: string) => {
    const result = send(server, length === undefined ? {} : { "content-length": length });
    assert.equal(result.headers["content-security-policy"], STATIC_DOCUMENT_CSP);
    return [result.status, result.headers.connection, bodyLimit(result.req)];
  };
  // 400 is the read route refusing any framed body; 413 is the declared cap itself.
  assert.deepEqual(outcome(tight, "8"), [400, "close", 8]);
  assert.deepEqual(outcome(tight, "9"), [413, "close", 8]);
  assert.deepEqual(outcome(wide, "9"), [400, "close", HTTP_LIMITS.bodyBytes]);
  assert.deepEqual(outcome(wide, "65536"), [400, "close", HTTP_LIMITS.bodyBytes]);
  assert.deepEqual(outcome(wide, "65537"), [413, "close", HTTP_LIMITS.bodyBytes]);
  assert.deepEqual(outcome(tight), [200, undefined, 8], "a refusal leaves no sticky state");
});

test("only a response that closed unfinished expires its request", () => {
  const server = buildServer();
  const finished = send(server);
  const aborted = send(server, {}, "abort");
  const later = send(server);
  assert.deepEqual([finished, aborted, later].map(result => requestExpired(result.req)), [false, true, false]);
});

test("the response deadline expires a stalled request on its exact millisecond", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = buildServer({ httpLimits: { headersTimeoutMs: 20, requestTimeoutMs: 50 } });
  const finished = send(server);
  const stalled = send(server, {}, "stall");
  const state = () => [stalled, finished].map(({ req, res }) => [requestExpired(req), res.destroyed]);
  t.mock.timers.tick(49);
  assert.deepEqual(state(), [[false, false], [false, false]]);
  t.mock.timers.tick(1);
  assert.deepEqual(state(), [[true, true], [false, false]]);
});

// ---------------------------------------------------------------- security headers

const BASE = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": ["accelerometer", "camera", "display-capture", "geolocation", "gyroscope",
    "magnetometer", "microphone", "payment", "usb"].map(feature => feature + "=()").join(", "),
  "content-security-policy": STATIC_DOCUMENT_CSP,
  "x-frame-options": "DENY",
};
const EXPOSED = "X-Request-Id, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, Retry-After, WWW-Authenticate, " +
  "X-Bark-History-Partial, X-Bark-History-Cursor, X-Bark-History-Stale, X-Bark-Chart-Unavailable, X-Bark-History-Unpriced-Trades";

test("the static CSP is exactly seven closed directives, with only one hashed style", () => {
  const directives = STATIC_DOCUMENT_CSP.split("; ").map(directive => directive.split(" "));
  assert.deepEqual(directives.map(([name]) => name), ["default-src", "script-src", "style-src", "object-src",
    "base-uri", "form-action", "frame-ancestors"], "no extra, missing or repeated directive");
  for (const [name, ...sources] of directives) {
    assert.equal(sources.length, 1, name);
    if (name === "style-src") assert.match(sources[0]!, /^'sha256-[A-Za-z0-9+/]{43}='$/u);
    else assert.equal(sources[0], "'none'", name);
  }
});

test("TLS and CORS options add their own headers and never weaken the base set", () => {
  for (const tls of [false, true]) {
    for (const credentials of [false, true]) {
      const security = createHttpSecurity({ tlsTerminated: tls, cors: { allowedOrigins: [ORIGIN], credentials } });
      for (const origin of [ORIGIN, "https://other.example", undefined]) {
        const admitted = origin === ORIGIN;
        assert.deepEqual(security.headers(origin), {
          ...BASE,
          vary: "Origin",
          ...(tls ? { "strict-transport-security": "max-age=31536000" } : {}),
          ...(admitted ? { "access-control-allow-origin": ORIGIN, "access-control-expose-headers": EXPOSED } : {}),
          ...(admitted && credentials ? { "access-control-allow-credentials": "true" } : {}),
        }, [tls, credentials, origin].join(" "));
      }
    }
  }
});

test("no returned object or late option edit can loosen later responses", () => {
  const cors = { allowedOrigins: [ORIGIN], credentials: false };
  const security = createHttpSecurity({ cors });
  const pristine = security.headers();
  const loosened = security.headers();
  delete loosened["content-security-policy"];
  loosened["x-frame-options"] = "ALLOWALL";
  loosened["access-control-allow-origin"] = "*";
  cors.credentials = true;
  cors.allowedOrigins.push("https://other.example");
  assert.deepEqual(security.headers(), pristine);
  assert.deepEqual(createHttpSecurity().headers(), pristine, "instances share no mutable state");
  assert.deepEqual(security.headers("https://other.example"), pristine, "a late origin is not admitted");
  assert.equal(security.preflight("https://other.example", "GET", undefined, ["GET"]), null);
  assert.equal(security.headers(ORIGIN)["access-control-allow-credentials"], undefined);
  assert.equal(security.preflight(ORIGIN, "GET", undefined, ["GET"])?.["access-control-allow-credentials"], undefined);
  assert.throws(() => { (security as { headers: unknown }).headers = () => ({}); }, TypeError);
  // Keys outside the declared options are not a side door.
  const sneaky = { headers: {}, contentSecurityPolicy: "default-src *", hsts: true } as unknown as HttpSecurityOptions;
  assert.deepEqual(createHttpSecurity(sneaky).headers(), pristine);
});

test("near-miss origins are refused at configuration and at request time", () => {
  const refused: unknown[] = [
    "HTTPS://synthetic.example", "https://SYNTHETIC.example", "https://synthetic.example:443",
    "http://synthetic.example:80", "https://user@synthetic.example", "https://b\u00fccher.example",
    "https://synthetic.example?x", "https://synthetic.example#x", " https://synthetic.example",
    "https://synthetic.example ", "ws://synthetic.example", "http://127.1", "", 7, null, undefined,
  ];
  for (const bad of refused) {
    assert.throws(() => createHttpSecurity({ cors: { allowedOrigins: [ORIGIN, bad as string] } }),
      /invalid HTTP CORS configuration/u, String(bad));
  }
  const sparse = [ORIGIN, , "https://other.example"] as string[];
  for (const options of [{ cors: { allowedOrigins: sparse } }, { cors: null }, null]) {
    assert.throws(() => createHttpSecurity(options as unknown as HttpSecurityOptions), /invalid HTTP/u);
  }

  const accepted = ["https://synthetic.example:8443", "https://xn--bcher-kva.example", "https://[::1]:8443", "http://127.0.0.1:3000"];
  const security = createHttpSecurity({ cors: { allowedOrigins: accepted } });
  for (const origin of accepted) assert.equal(security.headers(origin)["access-control-allow-origin"], origin);
  for (const origin of [ORIGIN, "http://synthetic.example:8443", "https://synthetic.example:84430",
    "https://SYNTHETIC.example:8443", "https://synthetic.example:8443/", "__proto__"]) {
    assert.equal(security.headers(origin)["access-control-allow-origin"], undefined, origin);
    assert.equal(security.preflight(origin, "GET", undefined, ["GET"]), null, origin);
  }
});

test("preflight grants only GET or POST with listed request header names", () => {
  const security = createHttpSecurity({ cors: { allowedOrigins: [ORIGIN] } });
  // A route table listing other methods still cannot widen the grant.
  const everything = ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS", "get", "post", ""];
  for (const method of everything.slice(2)) {
    assert.equal(security.preflight(ORIGIN, method, undefined, everything), null, method);
  }
  for (const names of ["", ",", "authorization,", ",authorization", "cookie", "origin", "x-forwarded-for",
    "authorization, x-bark-extra", "authorization;q=1", "content type"]) {
    assert.equal(security.preflight(ORIGIN, "GET", names, ["GET"]), null, JSON.stringify(names));
  }
  assert.deepEqual(security.preflight(ORIGIN, "POST", "  AUTHORIZATION ,authorization, Idempotency-Key ", ["POST"]), {
    ...security.headers(ORIGIN),
    vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
    "cache-control": "no-store",
    "access-control-allow-methods": "POST",
    "access-control-allow-headers": "authorization, idempotency-key",
  });
});

// ---------------------------------------------------------------- rate-limiter subjects and windows

test("hostile look-alike identities each own a separate full window", () => {
  assert.deepEqual(principalSubject("x"), { kind: "principal", id: "x" });
  assert.deepEqual(keySubject("x"), { kind: "key", id: "x" });
  assert.notEqual(principalSubject("x"), principalSubject("x"));

  const ids = ["synthetic", "Synthetic", "synthetic ", " synthetic", "synthetic\"", "synthetic\",\"key",
    "\u00e9", "e\u0301", "anonymous", "global", "<global>", "<unmatched>"];
  const subjects = ids.flatMap(id => [principalSubject(id), keySubject(id)]);
  const limiter = createRateLimiter(T0);
  const max = search.route.rateLimit.max;
  for (const round of [1, 2]) {
    for (const subject of [...subjects, null]) {
      assert.equal(limiter.consumeRoute(search, subject, T0).remaining, max - round, JSON.stringify(subject));
    }
  }
  // Named ids like "anonymous" or "global" spend the verified share; only null does not.
  assert.equal(limiter.consumeGlobal(T0).remaining, GLOBAL_MAX - 2 * subjects.length - 1);
});

test("unusable identities or clocks fail closed without spending any budget", () => {
  const limiter = createRateLimiter(T0);
  // The subject helpers only tag an id; the bucket store refuses it later, at spend time.
  for (const id of ["", "a\u0000b", "line\nbreak", "\u007f", "\u0085", "x".repeat(1_025)]) {
    for (const subject of [principalSubject(id), keySubject(id)]) {
      assert.throws(() => limiter.consumeRoute(search, subject, T0), /Invalid bucket identity/u, JSON.stringify(id.slice(0, 8)));
    }
  }
  for (const clock of [Number.NaN, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => limiter.consumeRoute(search, principalSubject("synthetic"), clock), /Invalid limit clock/u, String(clock));
    assert.throws(() => limiter.consumeGlobal(clock), /Invalid limit clock/u, String(clock));
    assert.throws(() => createRateLimiter(clock), /Invalid limit clock/u, String(clock));
  }
  assert.equal(limiter.consumeRoute(search, principalSubject("x".repeat(1_024)), T0).allowed, true);
  assert.equal(limiter.consumeGlobal(T0).remaining, GLOBAL_MAX - 2, "one admitted caller plus this probe");
});

test("a route window admits its exact quota and resets on the exact second", () => {
  const limiter = createRateLimiter(T0);
  const { max, windowSeconds } = dmSend.route.rateLimit;
  const caller = principalSubject("synthetic-caller");
  const first = T0 + 7; // the window opens at the first spend, not at construction
  const spend = (at: number, subject = caller) => limiter.consumeRoute(dmSend, subject, at);
  for (let used = 1; used <= max; used++) {
    assert.deepEqual(spend(first),
      { allowed: true, limit: max, remaining: max - used, resetAt: first + windowSeconds, retryAfterSeconds: 0 });
  }
  const last = first + windowSeconds - 1;
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.deepEqual(spend(last),
      { allowed: false, limit: max, remaining: 0, resetAt: first + windowSeconds, retryAfterSeconds: 1 },
      "refusals neither extend the window nor go negative");
  }
  assert.equal(spend(last, principalSubject("synthetic-neighbour")).remaining, max - 1);
  assert.equal(limiter.consumeRoute(search, caller, last).remaining, search.route.rateLimit.max - 1);
  assert.deepEqual(spend(first + windowSeconds),
    { allowed: true, limit: max, remaining: max - 1, resetAt: first + 2 * windowSeconds, retryAfterSeconds: 0 });
});

test("a rewound clock neither refills a window nor shortens the wait", () => {
  const limiter = createRateLimiter(T0);
  const { max, windowSeconds } = dmSend.route.rateLimit;
  const spend = (at: number) => limiter.consumeRoute(dmSend, keySubject("synthetic-key"), at);
  for (let used = 0; used < max; used++) assert.equal(spend(T0 + 30).allowed, true);
  const rewound = spend(T0);
  assert.deepEqual([rewound.allowed, rewound.resetAt, rewound.retryAfterSeconds],
    [false, T0 + 30 + windowSeconds, 30 + windowSeconds]);
  assert.equal(spend(T0 + 29 + windowSeconds).allowed, false);
  assert.equal(spend(T0 + 30 + windowSeconds).allowed, true);
});

test("idle buckets are pruned only once per global window, on the exact second", () => {
  const inner = new InMemoryBucketStore();
  const pruned: number[] = [];
  const store: BucketStore = {
    update: (key, now, operation) => inner.update(key, now, operation),
    prune: now => { pruned.push(now); return inner.prune(now); },
  };
  const limiter = createRateLimiter(T0, { store });
  const window = LIMIT_POLICY_V1.global.windowSeconds;
  for (const offset of [0, 1, window - 1]) limiter.consumeGlobal(T0 + offset);
  assert.deepEqual(pruned, []);
  for (const offset of [window, window, window + 1, 2 * window - 1]) limiter.consumeGlobal(T0 + offset);
  assert.deepEqual(pruned, [T0 + window]);
  limiter.consumeRoute(search, null, T0 + 2 * window);
  assert.deepEqual(pruned, [T0 + window, T0 + 2 * window], "route admissions reach the same ceiling");
});

test("limiter configuration is validated and then detached from the caller", () => {
  const policy = { max: 2, windowSeconds: 60 };
  const signal = { threshold: 1, windowSeconds: 60, action: "throttle" as "throttle" | "flag-for-review" };
  const records: AbuseSignalRecord[] = [];
  const options = {
    ipRoutes: { "GET /v1/search": policy }, ipHash: () => DIGEST,
    abuse: { "auth-failure": signal }, recordAbuse: (record: AbuseSignalRecord) => records.push(record),
  };
  const limiter = createRateLimiter(T0, options);
  policy.max = 1_000;
  signal.threshold = 1_000;
  options.ipHash = () => "b".repeat(64);
  options.recordAbuse = () => assert.fail("the sink captured at construction is the only one");
  const requests = [peerRequest(), peerRequest(), peerRequest()];
  const decisions = requests.map(req => limiter.consumeRoute(search, null, T0, req));
  // Admitted calls report the route quota; only the refusal reports the peer cap.
  const routeMax = search.route.rateLimit.max;
  assert.deepEqual(decisions.map(d => [d.allowed, d.limit]), [[true, routeMax], [true, routeMax], [false, 2]]);
  limiter.completed(requests[0]!, 401, T0);
  assert.deepEqual(records.map(record => [record.threshold, record.subject.id]), [[1, DIGEST]]);

  const refuses = (bad: unknown, message: RegExp) => assert.throws(
    () => createRateLimiter(T0, { ipHash: () => DIGEST, recordAbuse: () => {}, ...(bad as RateLimiterOptions) }), message);
  for (const max of [0, -1, 1.5, Number.NaN, 2 ** 27]) {
    refuses({ ipRoutes: { "GET /v1/search": { max, windowSeconds: 2 ** 27 } } }, /Invalid rate policy/u);
  }
  for (const windowSeconds of [0, -1, 1.5, Number.POSITIVE_INFINITY]) {
    refuses({ ipRoutes: { "GET /v1/search": { max: 1, windowSeconds } } }, /Invalid rate policy/u);
  }
  for (const name of ["__proto__", "constructor", "toString", "GET /v1/search ", "get /v1/search"]) {
    refuses({ ipRoutes: Object.fromEntries([[name, policy]]) }, /Invalid IP route policy/u);
  }
  refuses({ ipRoutes: { "GET /v1/search": null } }, /Invalid IP route policy/u);
  // No signal kind or automatic penalty beyond the two declared actions can be configured.
  refuses({ abuse: { "wash-trading": signal } }, /Invalid abuse policy/u);
  refuses({ abuse: { "auth-failure": { ...signal, action: "ban" } } }, /Invalid abuse policy/u);
  refuses({ abuse: { "auth-failure": null } }, /Invalid abuse policy/u);
});

test("an IP cap refuses to guess a peer when the host digest is unusable", () => {
  let digest: () => unknown = () => DIGEST;
  const limiter = createRateLimiter(T0, {
    ipRoutes: { "GET /v1/search": { max: 1, windowSeconds: 60 } }, ipHash: () => digest() as string,
  });
  const bad: (() => unknown)[] = [
    () => "A".repeat(64), () => "a".repeat(63), () => "a".repeat(65), () => "g".repeat(64), () => "",
    () => null, () => 5, () => { throw new Error("synthetic hash failure"); },
  ];
  for (const [at, attempt] of bad.entries()) {
    digest = attempt;
    assert.throws(() => limiter.consumeRoute(search, principalSubject("synthetic"), T0, peerRequest()),
      /IP quota identity unavailable/u, "case " + at);
  }
  assert.throws(() => limiter.consumeRoute(search, null, T0), /IP quota identity unavailable/u, "no request");
  assert.equal(limiter.consumeGlobal(T0).remaining, GLOBAL_MAX - 1, "no refusal spent the shared ceiling");
  // Routes without an IP cap do not depend on the digest at all.
  assert.equal(limiter.consumeRoute(dmSend, null, T0, peerRequest()).allowed, true);
});

test("abuse signals count only success, throttling or a denied credential", () => {
  const records: AbuseSignalRecord[] = [];
  const limiter = createRateLimiter(T0, {
    abuse: {
      "auth-failure": { threshold: 1, windowSeconds: 60, action: "flag-for-review" },
      "message-request-spam": { threshold: 1, windowSeconds: 60, action: "throttle" },
    },
    recordAbuse: record => { records.push(record); },
  });
  const observed = [199, 200, 204, 299, 300, 304, 399, 400, 401, 403, 404, 429, 500, 503].map(status => {
    const req = peerRequest();
    limiter.consumeRoute(dmSend, principalSubject("synthetic-" + status), T0, req);
    const before = records.length;
    limiter.completed(req, status, T0);
    return [status, records.length === before ? null : records.at(-1)!.kind];
  });
  const spam = "message-request-spam";
  const denied = "auth-failure";
  assert.deepEqual(observed, [[199, null], [200, spam], [204, spam], [299, spam], [300, null], [304, null],
    [399, null], [400, null], [401, denied], [403, denied], [404, null], [429, spam], [500, null], [503, null]]);
});

// ---------------------------------------------------------------- health and limits matrix

/** An independent statement of the override rules, so that agreement is not tautological. */
function expectedLimits(overrides: Partial<Record<LimitKey, unknown>>): Record<LimitKey, number> | null {
  const result: Record<LimitKey, number> = { ...HTTP_LIMITS };
  for (const key of LIMIT_KEYS) {
    const value = overrides[key];
    if (value === undefined) continue;
    if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > HTTP_LIMITS[key]) return null;
    result[key] = value as number;
  }
  return result.headersTimeoutMs > result.requestTimeoutMs ? null : result;
}

function agrees(overrides: Partial<Record<LimitKey, unknown>>): void {
  const label = Object.entries(overrides).map(([key, value]) => key + "=" + String(value)).join(" ");
  Object.freeze(overrides); // the diagnosis must not write to what it was given
  const expected = expectedLimits(overrides);
  const report = evaluateServerHealthAndLimits({ health: healthInput, httpLimits: overrides });
  if (expected === null) {
    assert.throws(() => resolveHttpLimits(overrides as HttpLimitsOptions), /Invalid HTTP/u, label);
    assert.equal(report.limits.outcome, "refused", label);
    assert.deepEqual([report.status, report.reasons], ["refused", ["limits-refused"]], label);
  } else {
    assert.deepEqual(resolveHttpLimits(overrides as HttpLimitsOptions), expected, label);
    assert.deepEqual(report.limits, {
      outcome: "accepted", limits: expected, tightened: LIMIT_KEYS.filter(key => expected[key] < HTTP_LIMITS[key]),
    }, label);
    assert.deepEqual([report.status, report.reasons], ["ok", []], label);
  }
}

test("the matrix and the resolver agree on every boundary override", () => {
  for (const key of LIMIT_KEYS) {
    const max = HTTP_LIMITS[key];
    for (const value of [undefined, -1, 0, 1, max - 1, max, max + 1, 1.5, Number.NaN, Infinity, "1", null]) {
      agrees({ [key]: value });
    }
  }
  const timeouts = [0, 1, 2, 9_999, 10_000, 10_001, 29_999, 30_000, 30_001];
  for (const headersTimeoutMs of timeouts) {
    for (const requestTimeoutMs of timeouts) agrees({ headersTimeoutMs, requestTimeoutMs });
  }
});

test("matrix verdicts predict what the server constructor enforces", () => {
  const configurations: unknown[] = [
    undefined, {}, { bodyBytes: 1, headerBytes: 2_048 }, { headersTimeoutMs: 100, requestTimeoutMs: 200 },
    { idleTimeoutMs: 7, keepAliveTimeoutMs: 11 }, { bodyBytes: 65_537 }, { requestTimeoutMs: 9_999 },
    { keepAliveTimeoutMs: 0 }, { extra: 1 }, null, [], "bodyBytes",
  ];
  for (const httpLimits of configurations) {
    const label = String(JSON.stringify(httpLimits));
    const { limits } = evaluateServerHealthAndLimits({ health: healthInput, httpLimits });
    if (limits.outcome === "refused") {
      assert.throws(() => buildServer({ httpLimits: httpLimits as HttpLimitsOptions }), /Invalid HTTP/u, label);
      continue;
    }
    const server = buildServer({ httpLimits: httpLimits as HttpLimitsOptions });
    const applied = server as unknown as { maxHeaderSize: number; timeout: number };
    assert.deepEqual(
      [applied.maxHeaderSize, server.headersTimeout, server.requestTimeout, applied.timeout, server.keepAliveTimeout],
      [limits.limits.headerBytes, limits.limits.headersTimeoutMs, limits.limits.requestTimeoutMs,
        limits.limits.idleTimeoutMs, limits.limits.keepAliveTimeoutMs], label);
    assert.equal(bodyLimit(send(server).req), limits.limits.bodyBytes, label);
  }
});
