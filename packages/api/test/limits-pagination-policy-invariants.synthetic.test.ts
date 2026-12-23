import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import fc from "fast-check";
import { rateLimitHeaders } from "../src/http.js";
import { LIMIT_POLICY_V1, routeLimit, routePolicyKey } from "../src/limit-policy.js";
import {
  InMemoryBucketStore, TokenBucketService, rollingBudget,
  type BucketKey, type BucketPolicy, type BucketState,
} from "../src/limits.js";
import {
  DEFAULT_LIMIT, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, MAX_CURSOR_LENGTH, MAX_LIMIT, R1_DISCOVERY_CURSOR_SCOPE,
  clampLimit, decodeCursor, encodeCursor, paginate,
} from "../src/pagination.js";
import { evaluateRouteLimitMatrix, routeLimitCatalog, type RouteLimitScenario } from "../src/rate-limit-matrix.js";
import { ROUTES, assertDistinctTemplates, matchRoute, type Method, type RateLimit, type RouteDef } from "../src/routes.js";

// Synthetic and offline: fixed seeds and caller-supplied clocks, with no network or keys.

const T0 = 1_800_000_000;

const configured = Object.entries(LIMIT_POLICY_V1.routes).map(([key, limit]) => {
  const space = key.indexOf(" ");
  return { key, method: key.slice(0, space) as Method, path: key.slice(space + 1), limit };
});

const segmentsOf = (path: string) => path.split("/").filter(part => part !== "");
const literalCount = (path: string) => segmentsOf(path).filter(part => !part.startsWith(":")).length;
/** A concrete target for a template: each `:name` becomes a value that no literal segment spells. */
const concreteTarget = (path: string, value: (name: string) => string) =>
  "/" + segmentsOf(path).map(part => part.startsWith(":") ? value(part.slice(1)) : part).join("/");

const principal = (id: string, route = "GET /synthetic/:id"): BucketKey => ({ route, subject: { kind: "principal", id } });

/**
 * Requests admitted back to back at one instant. Each decision must count down the rest exactly.
 * The bound stops a limiter that never refuses.
 */
function admittedAt(limiter: TokenBucketService, key: BucketKey, policy: BucketPolicy, now: number): number {
  const left: number[] = [];
  while (left.length <= 1_000) {
    const decision = limiter.consume(key, policy, now);
    if (!decision.allowed) break;
    left.push(decision.remaining);
  }
  assert.deepEqual(left, left.map((_, spent) => left.length - 1 - spent), "remaining miscounts what is still admitted");
  return left.length;
}

test("every served target spelling stays on its own template", () => {
  assert.ok(ROUTES.length > 150);
  for (const route of ROUTES) {
    const target = concreteTarget(route.path, name => "synthetic-" + name);
    // Extra slashes must not open a second bucket. An encoded slash must not add a segment.
    const spellings = [
      target, target + "/", "/" + target, target.replaceAll("/", "//"),
      concreteTarget(route.path, name => "synthetic%2F" + name),
    ];
    for (const spelling of spellings) {
      assert.equal(matchRoute(route.method, spelling)?.route, route, route.method + " " + spelling);
    }
    // A concrete target is never itself a budget, so admission has to key by the template.
    if (target !== route.path) assert.throws(() => routeLimit(route.method, target), /No configured limit/, target);
  }
});

test("overlapping templates cannot loosen a quota through routing precedence", () => {
  let ties = 0;
  let ranked = 0;
  for (const [index, first] of ROUTES.entries()) {
    for (const second of ROUTES.slice(index + 1)) {
      const a = segmentsOf(first.path);
      const b = segmentsOf(second.path);
      const overlap = first.method === second.method && a.length === b.length &&
        a.every((part, n) => part === b[n] || part.startsWith(":") || b[n]!.startsWith(":"));
      if (!overlap) continue;
      // The one target that spells every literal of both templates.
      const target = "/" + a.map((part, n) => !part.startsWith(":") ? part : b[n]!.startsWith(":") ? "synthetic" : b[n]!).join("/");
      const winner = matchRoute(first.method, target)?.route;
      assert.ok(winner === first || winner === second, target);
      const loser = winner === first ? second : first;
      if (literalCount(first.path) === literalCount(second.path)) {
        // Only table order picks the winner here, so both budgets must be identical.
        assert.deepEqual(first.rateLimit, second.rateLimit, target);
        ties += 1;
      } else {
        assert.ok(literalCount(winner.path) > literalCount(loser.path), target);
        assert.ok(winner.rateLimit.max <= loser.rateLimit.max, target + " is served by the looser template");
        ranked += 1;
      }
    }
  }
  assert.ok(ties > 0 && ranked > 0, "both precedence kinds exist in the table");
  // Literal endpoints keep their tighter budget although a parameter template also accepts them.
  for (const target of ["/tokens/search", "/v1/help-content/search", "/v1/help-content/editor"]) {
    assert.equal(matchRoute("GET", target)?.route.path, target);
    assert.equal(matchRoute("GET", target)?.route.rateLimit.max, 60, target);
  }
});

test("no altered spelling of a configured template borrows its budget", () => {
  let refused = 0;
  for (const { method, path } of configured) {
    const variants: Array<[Method, string]> = [
      [method, path + "/"], [method, "/" + path], [method, path + "?limit=200"], [method, path + "#top"],
      [method, path.replace(/:[A-Za-z]+/g, ":other")], [method === "GET" ? "POST" : "GET", path],
    ];
    for (const [verb, spelling] of variants) {
      // The key is the spelling as written, so two spellings can never share one.
      assert.equal(routePolicyKey(verb, spelling), verb + " " + spelling);
      // A variant declared in its own right has its own entry, so skip it. The raw join is used
      // on purpose. A normalising key function must never pick its own exemptions.
      if (Object.hasOwn(LIMIT_POLICY_V1.routes, verb + " " + spelling)) continue;
      assert.throws(() => routeLimit(verb, spelling),
        { message: "No configured limit for route template" }, verb + " " + spelling);
      refused += 1;
    }
  }
  assert.ok(refused > configured.length * 4);
});

test("every configured budget admits exactly its quota in its own bucket", () => {
  const windowed = new TokenBucketService();
  const continuous = new TokenBucketService();
  for (const [index, { key, method, limit }] of configured.entries()) {
    // One store clock serves every bucket, so each route starts later than the last.
    const start = T0 + index * 2;
    assert.equal(limit.windowSeconds, 60, key);
    if (method === "POST") assert.ok(limit.max <= 20, key + " leaves the write tiers");
    const bucket: BucketKey = { route: key, subject: { kind: "key", id: "synthetic-key" } };
    const policy = { ...limit, refill: "window" } as const;
    for (let spent = 1; spent <= limit.max; spent += 1) {
      const decision = windowed.consume(bucket, policy, start);
      assert.equal(decision.allowed, true, key);
      assert.equal(decision.remaining, limit.max - spent, key);
    }
    assert.deepEqual(windowed.consume(bucket, policy, start + 1),
      { allowed: false, limit: limit.max, remaining: 0, resetAt: start + 60, retryAfterSeconds: 59 }, key);
    // Continuous refill allows the same burst, then charges token by token.
    assert.equal(admittedAt(continuous, bucket, limit, start), limit.max, key);
    assert.equal(continuous.consume(bucket, limit, start).retryAfterSeconds, Math.ceil(60 / limit.max), key);
  }
});

test("a greedy caller gets the burst plus the refill rate, losing no fraction", () => {
  // Seven per minute never divides evenly. The k-th refilled token lands at ceil(60k / 7).
  const pinned = new TokenBucketService();
  const key = principal("synthetic-greedy");
  const seven = { max: 7, windowSeconds: 60 };
  assert.equal(admittedAt(pinned, key, seven, T0), 7);
  const refills: number[] = [];
  for (let second = 1; second <= 60; second += 1) {
    for (let n = admittedAt(pinned, key, seven, T0 + second); n > 0; n -= 1) refills.push(second);
  }
  assert.deepEqual(refills, [9, 18, 26, 35, 43, 52, 60]);

  fc.assert(fc.property(
    fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 90 }), fc.integer({ min: 0, max: 180 }),
    (max, windowSeconds, duration) => {
      const limiter = new TokenBucketService();
      let total = 0;
      for (let elapsed = 0; elapsed <= duration; elapsed += 1) {
        total += admittedAt(limiter, key, { max, windowSeconds }, T0 + elapsed);
        assert.equal(total, max + Math.floor((max * elapsed) / windowSeconds), `after ${elapsed} seconds`);
      }
    },
  ), { seed: 110901, numRuns: 80 });
});

test("idle time refills to capacity and never banks extra tokens", () => {
  const key = principal("synthetic-idle");
  for (const refill of ["continuous", "window"] as const) {
    const limiter = new TokenBucketService();
    const policy = { max: 10, windowSeconds: 60, refill };
    assert.equal(admittedAt(limiter, key, policy, T0), 10, refill);
    // Six seconds buy one continuous token but nothing from a fixed anchored window.
    assert.equal(admittedAt(limiter, key, policy, T0 + 6), refill === "continuous" ? 1 : 0, refill);
    assert.equal(admittedAt(limiter, key, policy, T0 + 1_000_000_000), 10, refill);
    // A partly spent bucket left idle is full again, not full plus its leftover.
    for (let spend = 0; spend < 3; spend += 1) limiter.consume(key, policy, T0 + 2_000_000_000);
    assert.equal(admittedAt(limiter, key, policy, T0 + 3_000_000_000), 10, refill);
  }
});

test("Retry-After is tight: refused one second early, admitted on time", () => {
  let refusals = 0;
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 8 }), fc.integer({ min: 1, max: 90 }),
    fc.constantFrom("continuous" as const, "window" as const),
    fc.array(fc.integer({ min: -30, max: 20 }), { minLength: 1, maxLength: 60 }),
    (max, windowSeconds, refill, jumps) => {
      const limiter = new TokenBucketService();
      const key = principal("synthetic-retry");
      const policy = { max, windowSeconds, refill };
      let now = T0;
      for (const jump of jumps) {
        now += jump;
        const decision = limiter.consume(key, policy, now);
        if (decision.allowed) continue;
        refusals += 1;
        assert.ok(decision.retryAfterSeconds >= 1);
        assert.equal(limiter.consume(key, policy, now + decision.retryAfterSeconds - 1).allowed, false);
        now += decision.retryAfterSeconds;
        assert.equal(limiter.consume(key, policy, now).allowed, true);
      }
    },
  ), { seed: 110902, numRuns: 300 });
  assert.ok(refusals > 300, "the property reached refused states");
});

test("pruning at the request clock never changes a decision", () => {
  let removed = 0;
  fc.assert(fc.property(
    fc.constantFrom("continuous" as const, "window" as const),
    fc.array(fc.record({ jump: fc.integer({ min: -40, max: 90 }), who: fc.integer({ min: 0, max: 2 }) }), { maxLength: 80 }),
    (refill, steps) => {
      const kept = new TokenBucketService();
      const pruned = new TokenBucketService();
      const policy = { max: 3, windowSeconds: 45, refill };
      let now = T0;
      for (const { jump, who } of steps) {
        now += jump;
        removed += pruned.prune(now);
        const key = principal("synthetic-" + who);
        assert.deepEqual(pruned.consume(key, policy, now), kept.consume(key, policy, now));
      }
    },
  ), { seed: 110903, numRuns: 200 });
  assert.ok(removed > 100, "buckets were really discarded");
});

test("adversarial identities stay isolated and malformed ones are refused", () => {
  const limiter = new TokenBucketService();
  const policy = { max: 1, windowSeconds: 60 };
  const digest = "ab".repeat(32);
  // The first two pairs would collide under unescaped string joining. Every row needs its own bucket.
  const distinct: BucketKey[] = [
    principal("a\",\"principal\",\"b", "r"), principal("b", "r\",\"principal\",\"a"),
    principal("a", "r principal"), principal("principal a", "r"),
    principal(digest, "r"), { route: "r", subject: { kind: "key", id: digest } },
    { route: "r", subject: { kind: "ip-hash", id: digest } },
    principal("caf\u00e9", "r"), principal("cafe\u0301", "r"),
  ];
  for (const key of distinct) assert.equal(limiter.consume(key, policy, T0).allowed, true, JSON.stringify(key));
  for (const key of distinct) assert.equal(limiter.consume(key, policy, T0).allowed, false, JSON.stringify(key));

  const long = "x".repeat(1_024);
  const upper = digest.toUpperCase();
  const malformed: unknown[] = [
    principal("", "r"), principal("a\u0000", "r"), principal("a\u009f", "r"), principal(long + "x", "r"),
    principal("a", ""), principal("a", "r\n"),
    { route: "r", subject: { kind: "ip-hash", id: upper } },
    { route: "r", subject: { kind: "ip-hash", id: digest.slice(1) } },
    { route: "r", subject: { kind: "session", id: "a" } },
  ];
  for (const key of malformed) {
    assert.throws(() => limiter.consume(key as BucketKey, policy, T0), RangeError, JSON.stringify(key));
  }
  // The longest legal id still has its whole quota: nothing was truncated onto it.
  assert.equal(limiter.consume(principal(long, "r"), policy, T0).allowed, true);
});

test("a rejected store operation keeps the committed spend and clock", () => {
  const store = new InMemoryBucketStore();
  const limiter = new TokenBucketService(store);
  const key = principal("synthetic-store", "r");
  const wire = JSON.stringify(["r", "principal", "synthetic-store"]);
  const policy = { max: 3, windowSeconds: 60, refill: "window" } as const;
  assert.equal(limiter.consume(key, policy, 100).remaining, 2);

  // Attempted far in the future. An accepted write would move the clock and open a window.
  const later = 10_000;
  const forgeries: Array<(state: BucketState, at: number) => object> = [
    (state, at) => ({ ...state, lastAt: at, resetAt: at + 60, units: 240 }),
    (state, at) => ({ ...state, lastAt: at, resetAt: at + 60, units: -60 }),
    (state, at) => ({ ...state, lastAt: at, resetAt: at + 60, units: 61 }),
    (state, at) => ({ ...state, lastAt: at, resetAt: at + 61 }),
    (state, at) => ({ ...state, lastAt: at, resetAt: at }),
    (state, at) => ({ ...state, lastAt: at - 1, resetAt: at + 59 }),
    (state, at) => ({ ...state, lastAt: at, resetAt: at + 60, bonus: 1 }),
  ];
  for (const forge of forgeries) {
    assert.throws(() => store.update(wire, later, (state, at) => ({ state: forge(state!, at) as BucketState, result: 0 })),
      /Invalid bucket state/, String(forge));
  }
  assert.throws(() => store.update(wire, later, () => { throw new Error("synthetic fault"); }), /synthetic fault/);
  assert.throws(() => store.update(wire, later, () => {
    limiter.consume(principal("synthetic-nested", "r"), policy, later);
    return assert.fail("a nested write must not run");
  }), /already active/);
  assert.throws(() => store.update(wire, later, () => {
    store.prune(later);
    return assert.fail("a nested prune must not run");
  }), /already active/);
  // Keys that the service would never write are refused before the operation runs.
  const forgedKeys = [
    ["not-json", SyntaxError],
    ["{\"route\":\"r\"}", /Invalid stored bucket key/],
    ["[\"r\", \"global\"]", /Invalid stored bucket key/],
    ["[\"r\",\"principal\"]", /Invalid bucket identity/],
  ] as const;
  for (const [forged, refusal] of forgedKeys) {
    assert.throws(() => store.update(forged, later, () => assert.fail("ran for " + forged)), refusal, forged);
  }

  assert.deepEqual(limiter.consume(key, policy, 101),
    { allowed: true, limit: 3, remaining: 1, resetAt: 160, retryAfterSeconds: 0 });
  // The clock belongs to the store, so another bucket cannot start its window in the past.
  assert.equal(limiter.consume(principal("synthetic-late", "r"), policy, 50).resetAt, 161);
});

test("rollingBudget matches a second-by-second oracle and keeps history intact", () => {
  let refusals = 0;
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 6 }), fc.integer({ min: 1, max: 40 }),
    fc.array(fc.integer({ min: 0, max: 80 }), { maxLength: 24 }),
    (max, windowSeconds, ages) => {
      const now = T0;
      const accepted = Object.freeze(ages.map(age => now - age));
      const liveAt = (second: number) => accepted.filter(at => second - at < windowSeconds).length;
      let wait = 0;
      while (liveAt(now + wait) >= max) wait += 1;
      if (wait > 0) refusals += 1;
      const expected = { allowed: wait === 0, retryAfterSeconds: wait };
      // Frozen input: an in-place sort would throw here.
      assert.deepEqual(rollingBudget({ max, windowSeconds }, accepted, now), expected);
      assert.deepEqual(rollingBudget({ max, windowSeconds }, [...accepted].reverse(), now), expected);
    },
  ), { seed: 110904, numRuns: 400 });
  assert.ok(refusals > 50, "the oracle reached exhausted budgets");
});

test("rollingBudget fails closed on any malformed budget, clock or record", () => {
  const good = { max: 2, windowSeconds: 60 };
  for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "2" as unknown as number]) {
    assert.throws(() => rollingBudget({ ...good, max: bad }, [], T0), /Invalid rolling budget/, `max ${bad}`);
    assert.throws(() => rollingBudget({ ...good, windowSeconds: bad }, [], T0), /Invalid rolling budget/, `window ${bad}`);
  }
  for (const now of [-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => rollingBudget(good, [], now), /Invalid limit clock/, `now ${now}`);
  }
  for (const record of [-1, 1.5, Number.NaN, T0 + 1, "100", null, undefined]) {
    // Placed beside an already exhausted budget, so no early answer can skip the check.
    assert.throws(() => rollingBudget(good, [T0, T0, record as number], T0), /Invalid accepted timestamp/, String(record));
  }
});

const CURSOR_SCOPES = ["list", LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, R1_DISCOVERY_CURSOR_SCOPE] as const;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

test("no single-character edit of a cursor keeps its position or scope", () => {
  for (const id of ["synthetic-42", "caf\u00e9-\u{1F415}"]) {
    for (const scope of CURSOR_SCOPES) {
      const cursor = encodeCursor(id, scope);
      // Without this the sweep below would pass against a decoder that refuses everything.
      assert.equal(decodeCursor(cursor, scope), id);
      const edits = new Set<string>();
      for (let at = 0; at <= cursor.length; at += 1) {
        for (const symbol of ALPHABET + "=+/. ") {
          edits.add(cursor.slice(0, at) + symbol + cursor.slice(at));
          if (at < cursor.length) edits.add(cursor.slice(0, at) + symbol + cursor.slice(at + 1));
        }
        if (at < cursor.length) edits.add(cursor.slice(0, at) + cursor.slice(at + 1));
      }
      edits.delete(cursor);
      for (const edited of edits) {
        const position = decodeCursor(edited, scope);
        assert.notEqual(position, id, edited);
        // An edit may spell another position, but only in that position's one canonical form.
        if (position !== null) assert.equal(encodeCursor(position, scope), edited);
        for (const other of CURSOR_SCOPES) if (other !== scope) assert.equal(decodeCursor(edited, other), null, edited);
      }
    }
  }
});

test("the longest fitting cursor round-trips and one more character is refused", () => {
  assert.equal(MAX_CURSOR_LENGTH, 4_096);
  for (const scope of CURSOR_SCOPES) {
    // The payload is [1,"scope","id"], nine bytes around the two strings. 3072 bytes fill the limit.
    const longest = "x".repeat(3_072 - 9 - scope.length);
    const cursor = encodeCursor(longest, scope);
    assert.equal(cursor.length, MAX_CURSOR_LENGTH, scope);
    assert.equal(decodeCursor(cursor, scope), longest, scope);
    assert.throws(() => encodeCursor(longest + "x", scope), { name: "RangeError" }, scope);
    // A well-formed wire cursor one byte past the budget is refused on the way in as well.
    const oversized = Buffer.from(JSON.stringify([1, scope, longest + "x"]), "utf8").toString("base64url");
    assert.equal(oversized.length, MAX_CURSOR_LENGTH + 2, scope);
    assert.equal(decodeCursor(oversized, scope), null, scope);
  }
});

test("scope match is exact while the position carries no integrity tag", () => {
  const cursor = encodeCursor("row-3", "/trades");
  for (const scope of ["/trade", "/trades/", "/Trades", " /trades", "/trades ", "trades", "list"]) {
    assert.equal(decodeCursor(cursor, scope), null, scope);
  }
  // Current behavior: cursors are unsigned. A rebuilt canonical cursor is accepted, so a caller
  // can jump anywhere inside a list it may already read. List authorization must happen elsewhere.
  const rows = Array.from({ length: 10 }, (_, n) => ({ id: "row-" + n }));
  const rebuilt = Buffer.from(JSON.stringify([1, "/trades", "row-7"]), "utf8").toString("base64url");
  assert.equal(decodeCursor(rebuilt, "/trades"), "row-7");
  assert.deepEqual(paginate(rows, 5, rebuilt, "/trades"), { items: rows.slice(8) });
});

test("removals between pages never repeat or skip a surviving item", () => {
  let dropped = 0;
  fc.assert(fc.property(
    fc.integer({ min: 0, max: 80 }), fc.integer({ min: 1, max: 9 }),
    fc.array(fc.array(fc.nat(), { maxLength: 6 }), { maxLength: 80 }),
    (size, limit, removals) => {
      const original = Array.from({ length: size }, (_, n) => ({ id: "row-" + n }));
      const live = [...original];
      const served: string[] = [];
      let cursor: string | undefined;
      for (let request = 0; ; request += 1) {
        assert.ok(request <= size, "the cursor chain loops");
        const page = paginate(live, limit, cursor);
        served.push(...page.items.map(item => item.id));
        if (page.nextCursor === undefined) break;
        cursor = page.nextCursor;
        const anchor = page.items.at(-1);
        assert.notEqual(anchor, live.at(-1), "a cursor was offered past the last item");
        for (const pick of removals[request] ?? []) {
          const index = pick % live.length;
          // The anchor itself stays: losing it restarts the walk, which the contract tests pin.
          if (live[index] === anchor) continue;
          live.splice(index, 1);
          dropped += 1;
        }
      }
      assert.equal(new Set(served).size, served.length, "an item was served twice");
      const seen = new Set(served);
      for (const survivor of live) assert.ok(seen.has(survivor.id), survivor.id + " was skipped");
    },
  ), { seed: 110905, numRuns: 200 });
  assert.ok(dropped > 100, "items were really removed mid-walk");
});

test("duplicate ids trap the walk, so ids must be unique", () => {
  // Current behavior. The pager resumes after the first match of an id.
  // The second "a" sends it back and "c" is never reached. Callers need unique ids.
  const rows = [{ id: "a" }, { id: "b" }, { id: "a" }, { id: "c" }];
  const served: string[] = [];
  let cursor: string | undefined;
  for (let request = 0; request < 8; request += 1) {
    const page = paginate(rows, 1, cursor);
    served.push(...page.items.map(item => item.id));
    cursor = page.nextCursor;
    assert.ok(cursor !== undefined);
  }
  assert.deepEqual(served, ["a", "b", "a", "b", "a", "b", "a", "b"]);
});

test("clampLimit is bounded, idempotent and monotonic for any number", () => {
  // Literal values. Widening the page ceiling changes the public contract.
  assert.deepEqual([DEFAULT_LIMIT, MAX_LIMIT], [50, 200]);
  fc.assert(fc.property(fc.double(), fc.double(), (first, second) => {
    const size = clampLimit(first);
    assert.ok(Number.isInteger(size) && size >= 1 && size <= MAX_LIMIT);
    assert.equal(clampLimit(size), size);
    if (Number.isFinite(first) && Number.isFinite(second) && first <= second) assert.ok(size <= clampLimit(second));
  }), { seed: 110906, numRuns: 500 });
  // Untyped callers: a non-number is never coerced into a page size.
  const rows = Array.from({ length: MAX_LIMIT + 1 }, (_, n) => ({ id: "row-" + n }));
  for (const limit of ["7", null, true, [7], { valueOf: () => 7 }] as unknown as number[]) {
    assert.equal(clampLimit(limit), DEFAULT_LIMIT, String(limit));
    assert.equal(paginate(rows, limit).items.length, DEFAULT_LIMIT, String(limit));
  }
});

/**
 * Replays one request schedule through the matrix and through the window bucket that the server spends,
 * and requires identical decisions and identical quota headers at every step.
 */
function assertMatrixMatchesBucket(
  method: Method, path: string, route: string, limit: Readonly<RateLimit>, admittedStatus: number, times: readonly number[],
): number {
  const limiter = new TokenBucketService();
  const bucket: BucketKey = { route, subject: { kind: "anonymous" } };
  let used = 0;
  let resetAt = 0;
  let refused = 0;
  for (const [step, now] of times.entries()) {
    const verdict = evaluateRouteLimitMatrix([{ method, path, used, resetAt, now, requestId: "req-synthetic" }]).verdicts[0]!;
    const decision = limiter.consume(bucket, { ...limit, refill: "window" }, now);
    const where = `${method} ${path} step ${step}`;
    assert.deepEqual(verdict.limit, limit, where);
    assert.equal(verdict.admitted, decision.allowed, where);
    assert.equal(verdict.status, decision.allowed ? admittedStatus : 429, where);
    assert.deepEqual(verdict.headers, rateLimitHeaders(decision), where);
    if (verdict.admitted) used = now >= resetAt ? 1 : used + 1;
    else refused += 1;
    resetAt = Number(verdict.headers["RateLimit-Reset"]);
  }
  return refused;
}

test("matrix and server bucket agree decision for decision across windows", () => {
  const burst = (count: number, at: number) => Array<number>(count).fill(at);
  const tiers = new Map(configured.map(row => [row.limit.max, row]));
  assert.ok(tiers.size >= 6);
  for (const { key, method, path, limit } of tiers.values()) {
    const times = [
      ...burst(limit.max + 2, T0), T0 + 59, T0 + 60, ...burst(limit.max + 1, T0 + 61),
      T0 + 120, ...burst(limit.max + 1, T0 + 10_000),
    ];
    assert.ok(assertMatrixMatchesBucket(method, path, key, limit, 200, times) >= 5, key);
  }
  // An unknown template is charged like the server's unmatched bucket.
  const unmatched = LIMIT_POLICY_V1.unmatched;
  const flood = [...burst(unmatched.max + 2, T0), ...burst(2, T0 + 60)];
  assert.equal(assertMatrixMatchesBucket("GET", "/synthetic/unknown", "<unmatched>", unmatched, 404, flood), 2);
  // Random gaps on the narrowest budget, where windows roll over the most often.
  const narrow = "/social/dm/requests/send";
  fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 25 }), { maxLength: 60 }), gaps => {
    let now = T0;
    assertMatrixMatchesBucket("POST", narrow, "POST " + narrow, routeLimit("POST", narrow), 200, gaps.map(gap => now += gap));
  }), { seed: 110907, numRuns: 150 });
});

test("matrix verdicts depend on their own scenario, never on the batch", () => {
  // Each route appears twice on its last free slot. Shared usage would refuse the second one.
  const scenarios: RouteLimitScenario[] = configured.flatMap(({ method, path, limit }, n) => {
    const scenario = Object.freeze({
      method, path, used: limit.max - 1, resetAt: T0 + 60, now: T0 + (n % 60), requestId: "req-" + n,
    });
    return [scenario, scenario];
  });
  const batch = evaluateRouteLimitMatrix(Object.freeze(scenarios)).verdicts;
  assert.equal(batch.length, configured.length * 2);
  assert.ok(batch.every(verdict => verdict.admitted && verdict.headers["RateLimit-Remaining"] === "0"));
  assert.deepEqual(evaluateRouteLimitMatrix([...scenarios].reverse()).verdicts, [...batch].reverse());
  for (const [index, scenario] of scenarios.entries()) {
    assert.deepEqual(evaluateRouteLimitMatrix([scenario]).verdicts[0], batch[index]);
  }
});

test("every declared route has its own bucket and none falls back", () => {
  const catalog = routeLimitCatalog();
  const keys = catalog.map(bucket => bucket.key);
  assert.deepEqual(keys, ROUTES.map(route => route.method + " " + route.path).sort());
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(keys, Object.keys(LIMIT_POLICY_V1.routes).sort(), "no budget is left without a route");
  const { verdicts } = evaluateRouteLimitMatrix(catalog.map(({ method, path }, n) =>
    ({ method, path, used: 0, resetAt: 0, now: T0, requestId: "req-" + n })));
  for (const [at, verdict] of verdicts.entries()) {
    assert.equal(verdict.source, "route", keys[at]);
    assert.equal(verdict.key, keys[at]);
    assert.equal(verdict.limit, catalog[at]!.limit, keys[at]);
    assert.equal(verdict.limit, LIMIT_POLICY_V1.routes[keys[at]!], keys[at]);
  }
  assert.deepEqual(routeLimitCatalog([...ROUTES].reverse()), catalog, "declaration order does not matter");
  assert.ok(Object.isFrozen(catalog) && catalog.every(Object.isFrozen));
});

const BUDGET = { windowSeconds: 60, max: 5 };
const declared = (method: Method, path: string, rateLimit: RateLimit = BUDGET): RouteDef =>
  ({ method, path, auth: "none", rateLimit, description: "synthetic" });

test("two templates that match the same requests are refused", () => {
  for (const [first, second] of [
    ["/synthetic/:id", "/synthetic/:id"],
    ["/synthetic/:id", "/synthetic/:other"],
    ["/synthetic", "/synthetic/"],
    ["/synthetic/:id/x", "//synthetic//:slug//x"],
  ] as const) {
    const pair = [declared("GET", first), declared("GET", second)];
    const message = `Route templates match the same requests: GET ${first} and GET ${second}`;
    assert.throws(() => assertDistinctTemplates(pair), { message });
    assert.throws(() => routeLimitCatalog(pair, { ["GET " + first]: BUDGET, ["GET " + second]: BUDGET }), { message });
  }
  // A different method, literal or length is a different surface.
  assert.doesNotThrow(() => assertDistinctTemplates([
    declared("GET", "/synthetic/:id"), declared("POST", "/synthetic/:id"),
    declared("GET", "/synthetic/list"), declared("GET", "/synthetic/:id/x"),
  ]));
});

test("the catalog refuses a missing, different or orphaned budget", () => {
  const route = declared("GET", "/synthetic");
  assert.deepEqual(routeLimitCatalog([route], { "GET /synthetic": BUDGET }),
    [{ key: "GET /synthetic", method: "GET", path: "/synthetic", limit: BUDGET }]);
  const missing = { message: "Route has no configured budget: GET /synthetic" };
  assert.throws(() => routeLimitCatalog([route], {}), missing);
  // An inherited entry is not a configured budget.
  assert.throws(() => routeLimitCatalog([route], Object.create({ "GET /synthetic": BUDGET })), missing);
  for (const drift of [{ ...BUDGET, max: 6 }, { ...BUDGET, windowSeconds: 61 }]) {
    assert.throws(() => routeLimitCatalog([declared("GET", "/synthetic", drift)], { "GET /synthetic": BUDGET }),
      { message: "Route budget differs from the policy: GET /synthetic" });
  }
  assert.throws(() => routeLimitCatalog([route], { "POST /synthetic": BUDGET, "GET /synthetic": BUDGET, "GET /gone": BUDGET }),
    { message: "Budgets without a route: GET /gone, POST /synthetic" });
  // A template that cannot be keyed is refused, never normalised.
  assert.throws(() => routeLimitCatalog([declared("GET", "/synthetic x")], {}), RangeError);
});

/**
 * Decodes once with spies on the three steps that turn wire text into bytes, text and values.
 * `built` lists what JSON.parse returned, so a test can prove no object ever came out of it.
 */
function decodeWork(t: TestContext, wire: string, scope: string) {
  const from = t.mock.method(Buffer, "from");
  const decode = t.mock.method(TextDecoder.prototype, "decode");
  const parse = t.mock.method(JSON, "parse");
  const position = decodeCursor(wire, scope);
  const work = {
    bytes: from.mock.calls.filter(call => (call.arguments as unknown[])[0] === wire).length,
    text: decode.mock.callCount(),
    values: parse.mock.callCount(),
  };
  const built: unknown[] = parse.mock.calls.filter(call => call.error === undefined).map(call => call.result);
  for (const spy of [from, decode, parse]) spy.mock.restore();
  return { position, work, built };
}

const wireOf = (payload: string | Uint8Array) => Buffer.from(payload).toString("base64url");
const UNTOUCHED = { bytes: 0, text: 0, values: 0 };

test("a cursor the wire text condemns is refused before any of it is decoded", (t) => {
  const scope = "/trades";
  const good = encodeCursor("synthetic-1", scope);
  // Positive control: the spies do see all three steps of an accepted cursor.
  assert.deepEqual(decodeWork(t, good, scope),
    { position: "synthetic-1", work: { bytes: 1, text: 1, values: 1 }, built: ["synthetic-1"] });

  // Two characters left over in the last group, so four of its bits carry nothing and must be zero.
  const short = encodeCursor("abc", scope);
  assert.equal(short.length % 4, 2);
  const last = ALPHABET.indexOf(short.at(-1)!);
  assert.equal(last % 16, 0);
  const strayBit = short.slice(0, -1) + ALPHABET[last + 1];
  assert.deepEqual(Buffer.from(strayBit, "base64url"), Buffer.from(short, "base64url"), "the same bytes");
  const oversized = wireOf(JSON.stringify([1, scope, "x".repeat(MAX_CURSOR_LENGTH)]));

  const refused = [
    "", "A".repeat(MAX_CURSOR_LENGTH + 1), oversized, good + "=", "+" + good, good + " ", "A", good + "A".repeat(5 - good.length % 4),
    strayBit, encodeCursor("synthetic-1", "/launches"), wireOf(JSON.stringify([2, scope, "synthetic-1"])),
    wireOf("{\"__proto__\":{\"polluted\":true}}"),
    wireOf("{\"constructor\":{\"prototype\":{\"polluted\":true}}}"),
    wireOf("{\"prototype\":{\"polluted\":true}}"),
    wireOf("[1,{\"__proto__\":1},\"synthetic-1\"]"),
  ];
  for (const wire of refused) {
    assert.deepEqual(decodeWork(t, wire, scope), { position: null, work: UNTOUCHED, built: [] }, wire.slice(0, 80));
  }
  // The position slot can only hold a string. The check covers each alignment of the scope to base64 groups.
  for (const own of ["/a", "/ab", "/abc"]) {
    for (const value of ["{\"__proto__\":{}}", "[\"constructor\"]", "7", "null", "true"]) {
      const wire = wireOf(`[1,${JSON.stringify(own)},${value}]`);
      assert.deepEqual(decodeWork(t, wire, own), { position: null, work: UNTOUCHED, built: [] }, own + " " + value);
    }
  }
});

test("another list's cursor is never decoded, however close the two scopes are", (t) => {
  const near: Array<readonly [string, string]> = [
    ["list", "lists"], ["/trades", "/trade"], ["/trades", "/trades/"], ["a", "ab"], ["abc", "abd"],
    ["x", "x\""], ["x", "x\\"], ["e", "\u00e9"], ["\u{1F415}", "\u{1F415}\u{1F415}"],
    [LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, R1_DISCOVERY_CURSOR_SCOPE],
  ];
  const text = fc.string({ unit: "binary", minLength: 1, maxLength: 12 });
  const sampled = fc.sample(fc.tuple(text, text), { seed: 110908, numRuns: 200 }).filter(([a, b]) => a !== b);
  for (const [a, b] of [...near, ...sampled, ...sampled.map(([a, b]) => [a, a + b] as const)]) {
    for (const [own, other] of [[a, b], [b, a]] as const) {
      const wire = encodeCursor("synthetic-position", own);
      assert.deepEqual(decodeWork(t, wire, other).work, UNTOUCHED, JSON.stringify([own, other]));
    }
  }
});

test("bytes that are not UTF-8 are refused before anything is parsed", (t) => {
  const head = Buffer.from("[1,\"/trades\",\"", "utf8");
  // A stray byte, an overlong slash, an encoded surrogate and a truncated three-byte sequence.
  for (const bytes of [[0xff], [0xc0, 0xaf], [0xed, 0xa0, 0x80], [0xe2, 0x82]]) {
    const wire = wireOf(Buffer.concat([head, Buffer.from(bytes), Buffer.from("\"]")]));
    assert.deepEqual(decodeWork(t, wire, "/trades"),
      { position: null, work: { bytes: 1, text: 1, values: 0 }, built: [] }, String(bytes));
  }
});

test("trailing structure after the position is refused without building it", (t) => {
  for (const tail of [
    ",{\"__proto__\":{\"polluted\":true}}]", ",{\"constructor\":\"x\"}]", ",[\"prototype\"]]", ",\"b\"]",
    "],{\"__proto__\":\"x\"}", "],[\"x\"]", "]]", " ]",
  ]) {
    const { position, built } = decodeWork(t, wireOf("[1,\"/trades\",\"a\"" + tail), "/trades");
    assert.equal(position, null, tail);
    assert.ok(built.every(value => typeof value === "string"), tail);
  }
  // A space shares the leading bits of a quote, so this one is decoded. It is still never parsed.
  for (const spaced of [" {\"__proto__\":1},\"", " {\"constructor\":\"x\"}"]) {
    assert.deepEqual(decodeWork(t, wireOf(`[1,"/trades",${spaced}]`), "/trades"),
      { position: null, work: { bytes: 1, text: 1, values: 0 }, built: [] }, spaced);
  }
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

/** The plain decoder: parse the whole payload, then require the one spelling the encoder mints. */
function plainDecode(wire: string, scope: string): string | null {
  if (wire.length > MAX_CURSOR_LENGTH) return null;
  try {
    const payload: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(wire, "base64url")));
    const position: unknown = Array.isArray(payload) ? payload[2] : null;
    return typeof position === "string" && encodeCursor(position, scope) === wire ? position : null;
  } catch {
    return null;
  }
}

test("the early refusals accept exactly what a plain decoder accepts", () => {
  let accepted = 0;
  let rejected = 0;
  const scope = fc.constantFrom("list", "/trades", "a", "ab", "q\"\\", "\u00e9\u{1F415}");
  const id = fc.string({ unit: "binary", minLength: 1, maxLength: 24 });
  const payload = (own: string) => fc.oneof(
    id.map(value => JSON.stringify([1, own, value])),
    fc.tuple(fc.constantFrom(1, 2, "1"), fc.oneof(fc.constant(own), id), fc.oneof(id, fc.jsonValue()))
      .map(tuple => JSON.stringify(tuple)),
    fc.tuple(id, fc.constantFrom("", " ", "x", ",1", "]", "\"", "\"]"))
      .map(([value, extra]) => JSON.stringify([1, own, value]).slice(0, -1) + extra + "]"),
    fc.string({ unit: "binary", maxLength: 24 }).map(rest => `[1,${JSON.stringify(own)},"${rest}"]`),
    // Other JSON spellings of one position: every code unit escaped, or a space before it.
    id.map(value => `[1,${JSON.stringify(own)},"${Array.from({ length: value.length },
      (_, at) => "\\u" + value.charCodeAt(at).toString(16).padStart(4, "0")).join("")}"]`),
    id.map(value => `[1,${JSON.stringify(own)}, ${JSON.stringify(value)}]`),
  );
  fc.assert(fc.property(scope.chain(own => fc.tuple(fc.constant(own), payload(own))), ([own, text]) => {
    const wire = wireOf(text);
    const position = decodeCursor(wire, own);
    assert.equal(position, plainDecode(wire, own), text);
    if (position === null) rejected += 1;
    else accepted += 1;
  }), { seed: 110909, numRuns: 1_000 });
  assert.ok(accepted > 200 && rejected > 200, `both outcomes were exercised: ${accepted} and ${rejected}`);
});

test("a reserved object name is an ordinary position that is only ever compared", () => {
  const prototypeNames = Object.getOwnPropertyNames(Object.prototype);
  const names = ["__proto__", "constructor", "prototype", "tail"];
  const rows = names.map(id => ({ id }));
  const served: string[] = [];
  let cursor: string | undefined;
  for (let request = 0; request < names.length; request += 1) {
    const page = paginate(rows, 1, cursor, "/trades");
    served.push(...page.items.map(item => item.id));
    cursor = page.nextCursor;
  }
  assert.equal(cursor, undefined);
  assert.deepEqual(served, names);
  for (const name of names) assert.equal(decodeCursor(encodeCursor(name, "/trades"), "/trades"), name);
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype), prototypeNames);
});

test("any page size follows the one contract: clamp a finite number, default the rest", () => {
  const rows = Array.from({ length: MAX_LIMIT + 1 }, (_, n) => ({ id: "row-" + n }));
  const table: ReadonlyArray<readonly [unknown, number]> = [
    // Finite numbers are rounded down, then clamped.
    [-Number.MAX_VALUE, 1], [-Number.MAX_SAFE_INTEGER, 1], [-1, 1], [-0.5, 1], [-0, 1], [0, 1], [Number.MIN_VALUE, 1],
    [1 - Number.EPSILON, 1], [1, 1], [1 + Number.EPSILON, 1], [1.999, 1], [2, 2], [199.5, 199], [200, 200], [200.5, 200],
    [201, 200], [2 ** 32, 200], [Number.MAX_SAFE_INTEGER + 1, 200], [Number.MAX_VALUE, 200],
    // Anything else counts as no limit, so an infinity never asks for the largest page.
    [undefined, 50], [Number.NaN, 50], [Number.POSITIVE_INFINITY, 50], [Number.NEGATIVE_INFINITY, 50], [null, 50],
    ["200", 50], ["1e3", 50], [200n, 50], [new Number(7), 50], [false, 50], [{}, 50],
  ];
  for (const [input, size] of table) {
    assert.equal(clampLimit(input as number), size, String(input));
    const page = paginate(rows, input as number);
    assert.deepEqual(page.items, rows.slice(0, size), String(input));
    assert.equal(decodeCursor(page.nextCursor!), "row-" + (size - 1), String(input));
  }
});

test("items added at either end between fetches never move where a walk resumes", () => {
  let appendedServed = 0;
  let prepended = 0;
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 30 }), fc.integer({ min: 1, max: 7 }),
    fc.array(fc.record({ head: fc.integer({ min: 0, max: 3 }), tail: fc.integer({ min: 0, max: 3 }) }), { maxLength: 40 }),
    (size, limit, arrivals) => {
      let made = 0;
      const fresh = (count: number, label: string) => Array.from({ length: count }, () => ({ id: label + "-" + made++ }));
      // What one walk owes the caller: the starting list plus everything appended while it ran.
      const owed = fresh(size, "initial");
      let live = [...owed];
      const served: string[] = [];
      let cursor: string | undefined;
      for (let request = 0; ; request += 1) {
        assert.ok(request <= 200, "the cursor chain loops");
        const page = paginate(live, limit, cursor, "/trades");
        served.push(...page.items.map(item => item.id));
        if (page.nextCursor === undefined) break;
        const arrival = arrivals[request] ?? { head: 0, tail: 0 };
        const appended = fresh(arrival.tail, "appended");
        owed.push(...appended);
        live = [...fresh(arrival.head, "prepended"), ...live, ...appended];
        prepended += arrival.head;
        // Asking again after the list grew gives the very same page and next cursor.
        if (cursor !== undefined) assert.deepEqual(paginate(live, limit, cursor, "/trades"), page);
        cursor = page.nextCursor;
      }
      assert.deepEqual(served, owed.map(item => item.id));
      appendedServed += served.filter(id => id.startsWith("appended-")).length;
    },
  ), { seed: 110910, numRuns: 200 });
  assert.ok(appendedServed > 100 && prepended > 100, "lists really grew mid-walk");
});
