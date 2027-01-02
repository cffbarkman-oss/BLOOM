import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { isIPv6 } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileBucketStore, LIMIT_POLICY_V1, matchRoute, rateLimitHeaders, type Method } from "@bark/api";
import { FileEventStore } from "@bark/runner";
import { createRateLimiter, keySubject, principalSubject, type AbuseSignalRecord } from "../src/rate-limit.js";
import { createServer } from "../src/server.js";

const at = 1000;
const peerA = "192.0.2.1";
const peerB = "192.0.2.2";
const digestA = "a".repeat(64);
const digestB = "b".repeat(64);
function request(peer?: string): IncomingMessage {
  return { socket: { remoteAddress: peer }, headers: { "x-forwarded-for": peerB } } as unknown as IncomingMessage;
}
function route(method: Method, path: string) {
  const match = matchRoute(method, path);
  assert.ok(match);
  return match;
}

test("shared ceiling preserves its configured refill and retry delay", () => {
  const limiter = createRateLimiter(at);
  const max = LIMIT_POLICY_V1.global.max;
  for (let i = 0; i < max; i++) assert.equal(limiter.consumeGlobal(at).allowed, true);
  const denied = limiter.consumeGlobal(at + 5);
  assert.equal(denied.allowed, false);
  assert.equal(denied.remaining, 0);
  assert.equal(rateLimitHeaders(denied)["Retry-After"], "55");
  assert.equal(limiter.consumeGlobal(at - 1).allowed, false);
  const next = limiter.consumeGlobal(at + 60);
  assert.equal(next.allowed, true);
  assert.equal(next.remaining, max - 1);
  assert.equal(next.resetAt, at + 120);

  // CLAUDE-server-api-007: anonymous traffic has its own process-wide share, so a flood spread
  // over every route template exhausts only that share and verified callers stay answered.
  const flooded = createRateLimiter(at);
  let admitted = 0;
  let ceilingRefusal: ReturnType<typeof flooded.consumeRoute> | undefined;
  for (const key of Object.keys(LIMIT_POLICY_V1.routes)) {
    const [method, path] = key.split(" ") as [Method, string];
    const match = route(method, path.replace(/:[A-Za-z]+/g, "synthetic"));
    for (let i = 0; i < match.route.rateLimit.max && ceilingRefusal === undefined; i++) {
      const decision = flooded.consumeRoute(match, null, at);
      if (decision.allowed) admitted++;
      else if (decision.limit === max) ceilingRefusal = decision;
    }
  }
  assert.equal(admitted, max);
  assert.equal(ceilingRefusal?.allowed, false);
  assert.equal(rateLimitHeaders(ceilingRefusal!)["Retry-After"], "60");
  const verified = flooded.consumeRoute(route("GET", "/trades"), keySubject("synthetic-verified"), at + 1);
  assert.equal(verified.allowed, true);
  assert.equal(verified.remaining, route("GET", "/trades").route.rateLimit.max - 1);
  // The flood spent nothing from the verified share; the verified request spent one.
  assert.equal(flooded.consumeGlobal(at + 1).remaining, max - 2);
  const anonymousAfter = flooded.consumeRoute(route("GET", "/health"), null, at + 1);
  assert.equal(anonymousAfter.allowed, false);
  assert.equal(anonymousAfter.limit, max);
});

test("route template, principal, credential and explicit IP budgets stay distinct", () => {
  const r1 = route("GET", "/social/profiles/synthetic-one");
  const r2 = route("GET", "/social/profiles/synthetic-two");
  const limiter = createRateLimiter(at, {
    ipRoutes: { "GET /social/profiles/:principalId": { max: 2, windowSeconds: 60 } },
    ipHash: address => address === peerA ? digestA : address === peerB ? digestB : null,
  });
  const principal = principalSubject("synthetic-caller");
  const key = keySubject("synthetic-caller");
  assert.equal(limiter.consumeRoute(r1, principal, at, request(peerA)).remaining, r1.route.rateLimit.max - 1);
  assert.equal(limiter.consumeRoute(r2, principal, at, request(peerA)).remaining, r1.route.rateLimit.max - 2);
  const denied = limiter.consumeRoute(r1, key, at + 1, request(peerA));
  assert.equal(denied.allowed, false);
  assert.equal(denied.limit, 2);
  assert.equal(denied.retryAfterSeconds, 59);
  // Different IP doesn't get a fresh principal or key bucket. The IP refusal above is checked
  // first, so it spent nothing from the key's route bucket or the process-wide share.
  assert.equal(limiter.consumeRoute(r2, key, at + 1, request(peerB)).remaining, r1.route.rateLimit.max - 1);
  assert.equal(limiter.consumeRoute(r2, principal, at + 1, request(peerB)).remaining, r1.route.rateLimit.max - 3);
  assert.equal(limiter.consumeGlobal(at + 1).remaining, LIMIT_POLICY_V1.global.max - 5);
  // A refused anonymous peer does not drain the shared anonymous route bucket either.
  const anonymousPeer = createRateLimiter(at, {
    ipRoutes: { "GET /social/profiles/:principalId": { max: 1, windowSeconds: 60 } },
    ipHash: address => address === peerA ? digestA : address === peerB ? digestB : null,
  });
  assert.equal(anonymousPeer.consumeRoute(r1, null, at, request(peerA)).allowed, true);
  for (let i = 0; i < 3 * r1.route.rateLimit.max; i++) {
    const refused = anonymousPeer.consumeRoute(r1, null, at, request(peerA));
    assert.equal(refused.allowed, false);
    assert.equal(refused.limit, 1);
  }
  assert.equal(anonymousPeer.consumeRoute(r2, null, at, request(peerB)).remaining, r1.route.rateLimit.max - 2);
  assert.throws(() => limiter.consumeRoute(r2, principal, at + 1, request()), /identity unavailable/);
  assert.throws(() => createRateLimiter(at, { ipRoutes: { "GET /health": { max: 1, windowSeconds: 60 } } }), /provider required/);
  assert.throws(() => createRateLimiter(at, { ipRoutes: { "GET /unknown": { max: 1, windowSeconds: 60 } }, ipHash: () => digestA }), /route policy/);
});

test("file-backed route quotas survive a limiter restart", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-quota-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "buckets.synthetic.json");
  const first = createRateLimiter(at, { store: new FileBucketStore(path) });
  const match = route("GET", "/v1/search");
  assert.equal(first.consumeGlobal(at).remaining, LIMIT_POLICY_V1.global.max - 1);
  assert.equal(first.consumeRoute(match, principalSubject("synthetic-caller"), at).remaining, 59);
  const reopened = createRateLimiter(at + 1, { store: new FileBucketStore(path) });
  // The admitted principal request also spent one from the verified callers' share.
  assert.equal(reopened.consumeGlobal(at + 1).remaining, LIMIT_POLICY_V1.global.max - 3);
  const current = reopened.consumeRoute(match, principalSubject("synthetic-caller"), at + 1);
  assert.equal(current.remaining, 58);
  assert.equal(current.resetAt, at + 60);
});

test("abuse records require configured thresholds and never modify admission", () => {
  const records: AbuseSignalRecord[] = [];
  const limiter = createRateLimiter(at, {
    abuse: {
      "auth-failure": { threshold: 2, windowSeconds: 30, action: "flag-for-review" },
      "message-request-spam": { threshold: 2, windowSeconds: 30, action: "throttle" },
      "report-flooding": { threshold: 3, windowSeconds: 30, action: "flag-for-review" },
    },
    ipHash: address => address === peerA ? digestA : digestB,
    recordAbuse: record => records.push(record),
  });
  const principal = principalSubject("synthetic-caller");
  const complete = (method: Method, path: string, status: number, subject: ReturnType<typeof principalSubject> | null, when = at, address = peerA) => {
    const req = request(address);
    assert.equal(limiter.consumeRoute(route(method, path), subject, when, req).allowed, true);
    limiter.completed(req, status, when);
    limiter.completed(req, status, when); // completion is observed once
  };
  complete("GET", "/social/relations", 401, null);
  complete("GET", "/v1/search", 403, null, at, peerB);
  assert.equal(records.length, 0);
  complete("GET", "/notifications/inbox", 403, null);
  assert.deepEqual(records[0], {
    policyVersion: 1, kind: "auth-failure", action: "flag-for-review", subject: { kind: "ip-hash", id: digestA },
    route: "GET /notifications/inbox", observedAt: at, threshold: 2, windowSeconds: 30,
  });
  complete("GET", "/social/relations", 401, null);
  assert.equal(records.length, 1);
  complete("POST", "/social/dm/requests/send", 200, principal);
  complete("POST", "/social/dm/requests/send", 400, principal);
  assert.equal(records.length, 1);
  complete("POST", "/social/dm/requests/send", 200, principal);
  assert.equal(records[1]?.kind, "message-request-spam");
  assert.equal(records[1]?.action, "throttle");
  complete("POST", "/social/dm/requests/send", 200, principal);
  assert.equal(records.length, 2);
  for (const path of ["/social/rooms/reports/send", "/social/dm/reports/send", "/v1/moderation/reports"]) {
    complete("POST", path, 200, principal);
  }
  assert.equal(records[2]?.kind, "report-flooding");
  assert.deepEqual(records[2]?.subject, principal);
  complete("GET", "/v1/search", 401, null, at + 30);
  complete("GET", "/v1/search", 401, null, at + 30);
  assert.equal(records[3]?.kind, "auth-failure");
  assert.ok(records.every(record => Object.isFrozen(record) && Object.isFrozen(record.subject)));
  assert.ok(!JSON.stringify(records).includes(peerA));
});

test("unknown identity and unconfigured signal policy do not create abuse records", () => {
  const records: AbuseSignalRecord[] = [];
  const sink = (record: AbuseSignalRecord) => records.push(record);
  const match = route("GET", "/v1/search");
  const disabled = createRateLimiter(at, { recordAbuse: sink });
  const unknown = createRateLimiter(at, {
    abuse: { "auth-failure": { threshold: 1, windowSeconds: 60, action: "flag-for-review" } },
    recordAbuse: sink,
  });
  for (const limiter of [disabled, unknown]) {
    const req = request(peerA);
    assert.ok(limiter.consumeRoute(match, null, at, req).allowed);
    limiter.completed(req, 401, at);
  }
  assert.equal(records.length, 0);
  assert.throws(() => createRateLimiter(at, {
    abuse: { "auth-failure": { threshold: 0, windowSeconds: 60, action: "flag-for-review" } }, recordAbuse: sink,
  }), /rate policy/);
  assert.throws(() => createRateLimiter(at, {
    abuse: { "auth-failure": { threshold: 1, windowSeconds: 60, action: "flag-for-review" } },
  }), /sink required/);
});

test("completed HTTP denials emit private signals with no listener or network", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-rate-record-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const records: AbuseSignalRecord[] = [];
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
    now: () => at,
    rateLimits: {
      abuse: { "auth-failure": { threshold: 2, windowSeconds: 60, action: "throttle" } },
      ipHash: () => digestA,
      recordAbuse: async record => { records.push(record); throw new Error("observer unavailable"); },
    },
  });
  async function get(path: string) {
    const req = Object.assign(request(peerA), { method: "GET", url: path, headersDistinct: {} });
    return new Promise<{ status: number; headers: Record<string, string>; body: unknown }>(resolve => {
      let status = 0;
      let headers: Record<string, string> = {};
      const res = Object.assign(new EventEmitter(), {
        writeHead(code: number, values: Record<string, string>) { status = code; headers = values; },
        end(payload: string) { res.emit("finish"); res.emit("close"); resolve({ status, headers, body: JSON.parse(payload) }); },
      });
      server.emit("request", req, res);
    });
  }
  assert.equal((await get("/v1/search?private=synthetic")).status, 401);
  const second = await get("/notifications/inbox");
  assert.equal(second.status, 401);
  assert.equal(records.length, 1);
  assert.equal(records[0]?.route, "GET /notifications/inbox");
  assert.equal(records[0]?.subject.id, digestA);
  assert.ok(!JSON.stringify(second).includes(digestA));
  assert.equal((await get("/v1/search")).status, 401);
  assert.equal(records.length, 1);
});

const CAP = 120;
const health = route("GET", "/health");
const digestOf = (text: string) => createHash("sha256").update(text).digest("hex");
const within64 = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => prefix + "::" + (i + 1).toString(16));
type Limiter = ReturnType<typeof createRateLimiter>;
type Admit = (limiter: Limiter, address: string, when?: number) => boolean;
const onRoute: Admit = (limiter, address, when = at) => limiter.consumeRoute(health, null, when, request(address)).allowed;
const onPreflight: Admit = (limiter, address, when = at) => limiter.consumePreflight(when, request(address)).allowed;
/** Every path that keys a bucket by peer. `GET /health` admits 600 a minute to a caller, so below
 * that count only the peer cap can refuse. */
const peerPaths: readonly (readonly [string, () => Limiter, Admit])[] = [
  ["route cap, anonymous", () => createRateLimiter(at, {
    ipRoutes: { "GET /health": { max: CAP, windowSeconds: 60 } }, ipHash: digestOf }), onRoute],
  ["route cap, verified caller", () => createRateLimiter(at, {
    ipRoutes: { "GET /health": { max: CAP, windowSeconds: 60 } }, ipHash: digestOf }),
  (limiter, address, when = at) =>
    limiter.consumeRoute(health, keySubject("synthetic-key"), when, request(address)).allowed],
  ["preflight, host digest", () => createRateLimiter(at, { ipHash: digestOf }), onPreflight],
  ["preflight, host digest and cap", () => createRateLimiter(at, {
    ipRoutes: { "<preflight>": { max: CAP, windowSeconds: 60 } }, ipHash: digestOf }), onPreflight],
  ["preflight, built-in key", () => createRateLimiter(at), onPreflight],
];

test("500 addresses in one /64 are one peer with one cap of 120 on every path", () => {
  assert.ok(health.route.rateLimit.max >= 500, "the route quota must not be what refuses");
  for (const [name, create, admit] of peerPaths) {
    const limiter = create();
    const addresses = within64("2001:db8:1:2", 500);
    assert.equal(new Set(addresses).size, 500);
    const decisions = addresses.map(address => admit(limiter, address));
    assert.equal(decisions.filter(Boolean).length, CAP, name);
    assert.equal(decisions.lastIndexOf(true), CAP - 1, name + ": the first 120 are the admitted ones");
    // The other spellings of that /64 are refused too, and the peer gets one new window, not 500.
    for (const address of ["2001:DB8:1:2::1", "2001:0db8:0001:0002:0000:0000:0000:0001", "2001:db8:1:2:ffff:ffff:ffff:ffff",
      "2001:db8:1:2::1%eth0", "2001:db8:1:2::192.0.2.1"]) assert.equal(admit(limiter, address), false, name + " " + address);
    assert.equal(addresses.filter(address => admit(limiter, address, at + 60)).length, CAP, name + ": next window");
  }
});

test("two /64s are two peers with a cap of 120 each on every path", () => {
  for (const [name, create, admit] of peerPaths) {
    const limiter = create();
    // The prefixes differ only in the last bit of the 64. Interleaved, neither spends the other's cap.
    const admitted = [0, 0];
    const [first, second] = [within64("2001:db8:1:2", 200), within64("2001:db8:1:3", 200)];
    for (let i = 0; i < 200; i++) {
      if (admit(limiter, first[i]!)) admitted[0]!++;
      if (admit(limiter, second[i]!)) admitted[1]!++;
    }
    assert.deepEqual(admitted, [CAP, CAP], name);
  }
});

test("an IPv4 address and its mapped spellings share one cap of 120 on every path", () => {
  const spellings = [peerA, "::ffff:192.0.2.1", "::ffff:c000:201", "::FFFF:C000:0201", "0:0:0:0:0:ffff:192.0.2.1",
    "0000:0000:0000:0000:0000:ffff:c000:0201", "::ffff:192.0.2.1%eth0"];
  for (const [name, create, admit] of peerPaths) {
    for (const used of [spellings.slice(0, 2), spellings]) {
      const limiter = create();
      let admitted = 0;
      for (let i = 0; i < 400; i++) if (admit(limiter, used[i % used.length]!)) admitted++;
      assert.equal(admitted, CAP, name + ", " + used.length + " spellings");
      // Mapped addresses all sit in one /64 as IPv6 text, yet each IPv4 address stays its own peer.
      for (const other of ["::ffff:192.0.2.2", "::ffff:192.0.3.1"]) assert.equal(admit(limiter, other), true, name + " " + other);
    }
  }
});

test("every legal spelling of an IPv6 address gives the host digest the same /64", () => {
  let seen = "";
  const limiter = createRateLimiter(at, { ipHash: address => { seen = address; return digestA; } });
  let spelled = 0;
  // Every pattern of zero groups, with "::" in every place that may hold it.
  for (let zeros = 0; zeros < 256; zeros++) {
    const words = Array.from({ length: 8 }, (_, i) => zeros >> i & 1 ? 0 : 0xa01 + i);
    const hex = words.map(word => word.toString(16));
    const spellings = [hex.join(":"), hex.map(word => word.padStart(4, "0")).join(":")];
    for (let from = 0; from < 8; from++) {
      for (let to = from + 1; to <= 8 && words[to - 1] === 0; to++)
        spellings.push(hex.slice(0, from).join(":") + "::" + hex.slice(to).join(":"));
    }
    const peer = hex.slice(0, 4).join(":") + "::";
    for (const spelling of spellings) {
      const low = words.slice(6).flatMap(word => [word >> 8, word & 255]).join(".");
      const dotted = spelling.replace(/[0-9a-f]+:[0-9a-f]+$/u, low);
      for (const address of new Set([spelling, spelling.toUpperCase(), spelling + "%eth0", dotted])) {
        assert.ok(isIPv6(address), address);
        limiter.consumePreflight(at, request(address));
        assert.equal(seen, peer, address);
        spelled++;
      }
    }
  }
  assert.ok(spelled > 2_000, "the patterns were spelled out");
});

test("a throwing ipHash fails closed for every spelling of that peer", () => {
  const seen: string[] = [];
  const limiter = createRateLimiter(at, {
    ipRoutes: { "GET /health": { max: CAP, windowSeconds: 60 } },
    // The host sees one text per peer, so its refusal cannot be dodged by respelling the address.
    ipHash: address => {
      seen.push(address);
      if (address === peerA || address === "2001:db8:1:2::") throw new Error("synthetic hash failure for " + address);
      return digestOf(address);
    },
  });
  for (const address of [peerA, "::ffff:192.0.2.1", "::ffff:c000:201", "2001:db8:1:2::", "2001:db8:1:2::1", "2001:DB8:1:2:3:4:5:6"]) {
    for (const caller of [null, keySubject("synthetic-key")]) {
      assert.throws(() => limiter.consumeRoute(health, caller, at, request(address)),
        { message: "IP quota identity unavailable" }, address);
    }
  }
  assert.deepEqual([...new Set(seen)], [peerA, "2001:db8:1:2::"]);
  // No refusal spent a route bucket or a process-wide share, and other peers are still served.
  const served = limiter.consumeRoute(health, null, at, request("::ffff:192.0.2.2"));
  assert.deepEqual([served.allowed, served.remaining], [true, health.route.rateLimit.max - 1]);
  assert.equal(limiter.consumeGlobal(at).remaining, LIMIT_POLICY_V1.global.max - 1);
});

test("a transport address that is not an IP address has no peer", () => {
  const notAddresses = ["", "synthetic-host", "192.0.2.1:443", "192.0.2.01", " 192.0.2.1", "[2001:db8::1]", "2001:db8::1::2",
    "%eth0", "/run/synthetic.sock", 5, null, undefined, { toString: () => peerA }] as unknown as string[];
  let hashed = 0;
  const limiter = createRateLimiter(at, {
    ipRoutes: { "GET /health": { max: CAP, windowSeconds: 60 } },
    ipHash: () => { hashed++; return digestA; },
  });
  for (const address of notAddresses) {
    assert.throws(() => onRoute(limiter, address), /IP quota identity unavailable/, String(address));
  }
  // Preflights without a peer share one window, with a host digest and with the built-in key.
  for (const preflights of [limiter, createRateLimiter(at)]) {
    const remaining = notAddresses.map(address => preflights.consumePreflight(at, request(address)).remaining);
    assert.deepEqual(remaining, notAddresses.map((_, i) => LIMIT_POLICY_V1.preflight.max - 1 - i));
  }
  assert.equal(hashed, 0, "the host digest never sees text that is not an address");
});

test("the transport address is read once for each admission", () => {
  for (const [name, create, admit] of peerPaths) {
    let reads = 0;
    // A second read would answer with another peer's address.
    const socket = { get remoteAddress() { return reads++ === 0 ? peerA : peerB; } };
    const limiter = create();
    if (admit === onPreflight) limiter.consumePreflight(at, { socket } as unknown as IncomingMessage);
    else limiter.consumeRoute(health, null, at, { socket } as unknown as IncomingMessage);
    assert.equal(reads, 1, name);
  }
});

test("abuse signals count one /64 as one peer and never carry the built-in key", () => {
  const abuse = { "auth-failure": { threshold: 3, windowSeconds: 60, action: "flag-for-review" } } as const;
  const match = route("GET", "/v1/search");
  const failures = [...within64("2001:db8:1:2", 2), "2001:db8:1:3::1", "::ffff:192.0.2.1", peerA, "2001:db8:1:2:a::1"];
  const observe = (ipHash?: (peerAddress: string) => string) => {
    const records: AbuseSignalRecord[] = [];
    const limiter = createRateLimiter(at, { ...(ipHash && { ipHash }), abuse, recordAbuse: record => records.push(record) });
    const fail = (admit: (req: IncomingMessage) => { allowed: boolean }) => {
      for (const address of failures) {
        const req = request(address);
        assert.equal(admit(req).allowed, true);
        limiter.completed(req, 403, at);
      }
      return records.splice(0).map(record => [record.kind, record.route, record.subject]);
    };
    return { limiter, fail };
  };
  // Three failures from three addresses of one /64 cross the threshold; the other peers stay below it.
  const peer = { kind: "ip-hash", id: digestOf("2001:db8:1:2::") };
  const byRoute = observe(digestOf);
  assert.deepEqual(byRoute.fail(req => byRoute.limiter.consumeRoute(match, null, at, req)),
    [["auth-failure", "GET /v1/search", peer]]);
  const byPreflight = observe(digestOf);
  assert.deepEqual(byPreflight.fail(req => byPreflight.limiter.consumePreflight(at, req)),
    [["auth-failure", "<preflight>", peer]]);
  // Without a host digest there is no peer to report: the built-in preflight key stays private.
  const builtIn = observe();
  assert.deepEqual(builtIn.fail(req => builtIn.limiter.consumePreflight(at, req)), []);
  assert.deepEqual(builtIn.fail(req => builtIn.limiter.consumeRoute(match, null, at, req)), []);
  assert.throws(() => createRateLimiter(at, { ipRoutes: { "GET /health": { max: CAP, windowSeconds: 60 } } }), /provider required/);
  assert.throws(() => createRateLimiter(at, { ipRoutes: { "<preflight>": { max: CAP, windowSeconds: 60 } } }), /provider required/);
});

test("HTTP peers in one /64 share the cap, and a throwing digest answers a plain 500", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-peer-cap-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
    now: () => at,
    rateLimits: {
      ipRoutes: { "GET /health": { max: 3, windowSeconds: 60 } },
      ipHash: address => {
        if (address === peerB) throw new Error("synthetic hash failure for " + address);
        return digestOf(address);
      },
    },
  });
  const get = (address: string) => new Promise<{ status: number; payload: string }>(resolve => {
    const req = Object.assign(request(address), { method: "GET", url: "/health", headersDistinct: {} });
    let status = 0;
    const res = Object.assign(new EventEmitter(), {
      writeHead(code: number) { status = code; },
      end(payload: string) { res.emit("finish"); res.emit("close"); resolve({ status, payload }); },
    });
    server.emit("request", req, res);
  });
  const statuses = async (addresses: readonly string[]) => {
    const result: number[] = [];
    for (const address of addresses) result.push((await get(address)).status);
    return result;
  };
  assert.deepEqual(await statuses(within64("2001:db8:1:2", 5)), [200, 200, 200, 429, 429]);
  assert.deepEqual(await statuses([peerA, "::ffff:192.0.2.1", "::ffff:c000:201", peerA]), [200, 200, 200, 429]);
  assert.deepEqual(await statuses(["2001:db8:1:3::1"]), [200]);
  for (const address of [peerB, "::ffff:192.0.2.2"]) {
    const refused = await get(address);
    assert.equal(refused.status, 500, address);
    assert.ok(!/192\.0\.2|hash|quota/u.test(refused.payload), "the envelope names no address and no cause");
  }
});
