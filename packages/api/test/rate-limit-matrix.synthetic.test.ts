import assert from "node:assert/strict";
import { test } from "node:test";
import { mapRequestError, type RequestFailureCode } from "../src/http.js";
import { LIMIT_POLICY_V1, routeLimit } from "../src/limit-policy.js";
import { evaluateRouteLimitMatrix, type RouteLimitScenario } from "../src/rate-limit-matrix.js";

// Synthetic scenarios only: fixed clock values, no network, no keys.
const T0 = 1_800_000_000;
const RESET = T0 + 60;

function scenario(method: string, path: string, used: number, extra: Partial<RouteLimitScenario> = {}): RouteLimitScenario {
  return { method, path, used, resetAt: RESET, now: T0, requestId: "req-synthetic", ...extra };
}

function only(input: RouteLimitScenario) {
  const matrix = evaluateRouteLimitMatrix([input]);
  assert.equal(matrix.verdicts.length, 1);
  return matrix.verdicts[0]!;
}

// One template per configured tier (requests per 60 s window).
const TIERS: ReadonlyArray<readonly [string, string, number]> = [
  ["POST", "/social/dm/requests/send", 5],
  ["POST", "/orders", 20],
  ["GET", "/wallets/:address", 30],
  ["GET", "/market/search", 60],
  ["GET", "/tokens/:mint", 120],
  ["GET", "/health", 600],
];

test("each tier resolves its own key, budget and fresh quota headers", () => {
  for (const [method, path, max] of TIERS) {
    const verdict = only(scenario(method, path, 0));
    assert.equal(verdict.key, `${method} ${path}`);
    assert.equal(verdict.source, "route");
    assert.deepEqual(verdict.limit, { windowSeconds: 60, max });
    assert.equal(verdict.limit, routeLimit(method as "GET" | "POST", path));
    assert.equal(verdict.admitted, true);
    assert.equal(verdict.status, 200);
    assert.equal(verdict.code, null);
    assert.equal(verdict.body, null);
    assert.deepEqual(verdict.headers, {
      "RateLimit-Limit": String(max),
      "RateLimit-Remaining": String(max - 1),
      "RateLimit-Reset": String(RESET),
    });
  }
});

test("the last request inside a budget is admitted with zero remaining", () => {
  for (const [method, path, max] of TIERS) {
    const verdict = only(scenario(method, path, max - 1, { now: RESET - 1 }));
    assert.equal(verdict.admitted, true);
    assert.equal(verdict.status, 200);
    assert.equal(verdict.headers["RateLimit-Remaining"], "0");
    assert.equal(Object.hasOwn(verdict.headers, "Retry-After"), false);
  }
});

test("a spent window answers 429 with Retry-After and no negative remaining", () => {
  for (const [method, path, max] of TIERS) {
    for (const used of [max, max + 1, max * 10]) {
      const verdict = only(scenario(method, path, used, { now: T0 + 45, requestId: "req-limited" }));
      assert.equal(verdict.admitted, false);
      assert.equal(verdict.status, 429);
      assert.equal(verdict.code, "rate_limited");
      assert.deepEqual(verdict.body, {
        error: { code: "rate_limited", message: "rate limit exceeded for this window", requestId: "req-limited" },
      });
      assert.deepEqual(verdict.headers, {
        "RateLimit-Limit": String(max),
        "RateLimit-Remaining": "0",
        "RateLimit-Reset": String(RESET),
        "Retry-After": "15",
      });
    }
  }
});

test("a request at the reset instant opens a fresh window", () => {
  const verdict = only(scenario("POST", "/orders", 500, { now: RESET }));
  assert.equal(verdict.admitted, true);
  assert.equal(verdict.status, 200);
  assert.deepEqual(verdict.headers, {
    "RateLimit-Limit": "20",
    "RateLimit-Remaining": "19",
    "RateLimit-Reset": String(RESET + 60),
  });
});

test("unknown templates fall back to the strictest default budget", () => {
  const matrix = evaluateRouteLimitMatrix([scenario("GET", "/not/a/route", 0)]);
  const fallback = matrix.fallback;
  assert.equal(fallback, LIMIT_POLICY_V1.unmatched);
  for (const other of [LIMIT_POLICY_V1.global, LIMIT_POLICY_V1.preflight, LIMIT_POLICY_V1.unmatched]) {
    assert.ok(fallback.max * other.windowSeconds <= other.max * fallback.windowSeconds);
  }
  assert.ok(fallback.max < LIMIT_POLICY_V1.global.max);
  const verdict = matrix.verdicts[0]!;
  assert.equal(verdict.key, "GET /not/a/route");
  assert.equal(verdict.source, "fallback");
  assert.equal(verdict.limit, fallback);
  assert.equal(verdict.status, 404);
  assert.deepEqual(verdict.body, {
    error: { code: "not_found", message: "no route matches this request", requestId: "req-synthetic" },
  });
  assert.equal(verdict.headers["RateLimit-Limit"], String(fallback.max));
});

test("a concrete target and prototype names are unknown templates, not routes", () => {
  for (const [method, path] of [
    ["GET", "/tokens/synthetic-mint-1"],
    ["GET", "/__proto__"],
    ["GET", "/constructor"],
    ["PUT", "/orders"],
  ] as const) {
    const verdict = only(scenario(method, path, 0));
    assert.equal(verdict.source, "fallback");
    assert.equal(verdict.status, 404);
    assert.equal(verdict.limit, LIMIT_POLICY_V1.unmatched);
  }
});

test("an unknown template is still refused once the fallback is spent", () => {
  const max = LIMIT_POLICY_V1.unmatched.max;
  const admitted = only(scenario("GET", "/nope", max - 1));
  assert.equal(admitted.status, 404);
  assert.equal(admitted.headers["RateLimit-Remaining"], "0");
  const refused = only(scenario("GET", "/nope", max, { now: RESET - 1 }));
  assert.equal(refused.status, 429);
  assert.equal(refused.code, "rate_limited");
  assert.equal(refused.headers["Retry-After"], "1");
});

test("malformed method or path maps to bad_request on the fallback budget", () => {
  const expected = mapRequestError("bad_request", "req-bad").body;
  for (const [method, path] of [
    ["get", "/orders"],
    ["", "/orders"],
    ["GET", ""],
    ["GET", "orders"],
    ["GET", "/orders /x"],
    ["GET", "/orders\u0000"],
    ["G ET", "/orders"],
  ]) {
    const verdict = only(scenario(method!, path!, 0, { requestId: "req-bad" }));
    assert.equal(verdict.key, null);
    assert.equal(verdict.source, "fallback");
    assert.equal(verdict.limit, LIMIT_POLICY_V1.unmatched);
    assert.equal(verdict.status, 400);
    assert.equal(verdict.code, "bad_request");
    assert.deepEqual(verdict.body, expected);
  }
  const spent = only(scenario("get", "/orders", LIMIT_POLICY_V1.unmatched.max));
  assert.equal(spent.status, 429);
});

test("boundary failures on an admitted route keep the mapped status", () => {
  const cases: ReadonlyArray<readonly [RequestFailureCode, number]> = [
    ["bad_request", 400],
    ["invalid_cursor", 400],
    ["secret-fields-forbidden", 400],
    ["internal", 500],
  ];
  for (const [failure, status] of cases) {
    const verdict = only(scenario("GET", "/trades", 3, { failure, requestId: "req-fail" }));
    assert.equal(verdict.admitted, true);
    assert.equal(verdict.status, status);
    assert.equal(verdict.code, failure);
    assert.deepEqual(verdict.body, mapRequestError(failure, "req-fail").body);
    assert.equal(verdict.headers["RateLimit-Remaining"], "116");
  }
  const limited = only(scenario("GET", "/trades", 120, { failure: "internal" }));
  assert.equal(limited.status, 429);
});

test("an unknown failure code is refused, even on a spent window", () => {
  for (const used of [0, 999]) {
    assert.throws(
      () => evaluateRouteLimitMatrix([scenario("GET", "/trades", used, { failure: "toString" as RequestFailureCode })]),
      RangeError,
    );
  }
});

test("invalid scenario numbers are refused without echoing the value", () => {
  const bad: ReadonlyArray<readonly [keyof RouteLimitScenario, unknown, ErrorConstructor]> = [
    ["used", Number.NaN, RangeError],
    ["used", -1, RangeError],
    ["used", 1.5, RangeError],
    ["resetAt", Number.POSITIVE_INFINITY, RangeError],
    ["resetAt", 2 ** 53, RangeError],
    ["now", -60, RangeError],
    ["now", "1800000000", TypeError],
    ["used", 7_777_777.25, RangeError],
  ];
  for (const [field, value, kind] of bad) {
    const input = { ...scenario("GET", "/trades", 0), [field]: value } as RouteLimitScenario;
    assert.throws(() => evaluateRouteLimitMatrix([input]), (error: unknown) => {
      assert.ok(error instanceof kind);
      assert.match((error as Error).message, new RegExp(`^Scenario 0 ${field} `));
      assert.equal((error as Error).message.includes("7777777"), false);
      return true;
    });
  }
});

test("a window end past the safe-integer range is refused", () => {
  const edge = Number.MAX_SAFE_INTEGER - 10;
  assert.throws(
    () => evaluateRouteLimitMatrix([scenario("GET", "/trades", 0, { resetAt: edge, now: edge })]),
    /window end must be a safe integer/,
  );
});

test("malformed scenario shapes fail closed", () => {
  assert.throws(() => evaluateRouteLimitMatrix(null as unknown as RouteLimitScenario[]), TypeError);
  assert.throws(() => evaluateRouteLimitMatrix([null as unknown as RouteLimitScenario]), /Scenario 0 must be an object/);
  assert.throws(
    () => evaluateRouteLimitMatrix([scenario("GET", "/trades", 0), { ...scenario("GET", "/trades", 0), requestId: "" }]),
    /Scenario 1 requestId/,
  );
  assert.throws(
    () => evaluateRouteLimitMatrix([{ ...scenario("GET", "/trades", 0), method: 7 as unknown as string }]),
    /Scenario 0 method must be a string/,
  );
  assert.throws(
    () => evaluateRouteLimitMatrix([{ ...scenario("GET", "/trades", 0), path: undefined as unknown as string }]),
    /Scenario 0 path must be a string/,
  );
});

test("the matrix is frozen, ordered and repeatable", () => {
  const inputs = [scenario("GET", "/health", 0), scenario("GET", "/nope", 0), scenario("post", "/orders", 0)];
  const first = evaluateRouteLimitMatrix(inputs);
  const second = evaluateRouteLimitMatrix(inputs);
  assert.deepEqual(first, second);
  assert.deepEqual(first.verdicts.map(verdict => verdict.status), [200, 404, 400]);
  assert.ok(Object.isFrozen(first));
  assert.ok(Object.isFrozen(first.verdicts));
  assert.ok(Object.isFrozen(first.verdicts[0]));
  assert.ok(Object.isFrozen(first.verdicts[0]!.headers));
  assert.deepEqual(evaluateRouteLimitMatrix([]).verdicts, []);
});

test("every configured route keeps headers non-negative across its edge", () => {
  let checked = 0;
  for (const key of Object.keys(LIMIT_POLICY_V1.routes)) {
    const space = key.indexOf(" ");
    const method = key.slice(0, space);
    const path = key.slice(space + 1);
    const max = LIMIT_POLICY_V1.routes[key]!.max;
    for (const used of [0, max - 1, max, max + 1]) {
      const verdict = only(scenario(method, path, used, { now: T0 + 30 }));
      assert.equal(verdict.key, key);
      assert.equal(verdict.admitted, used < max);
      assert.equal(verdict.status, used < max ? 200 : 429);
      assert.equal(verdict.headers["RateLimit-Remaining"], String(Math.max(0, max - used - 1)));
      assert.equal(verdict.headers["RateLimit-Reset"], String(RESET));
      assert.equal(verdict.headers["Retry-After"], used < max ? undefined : "30");
      for (const value of Object.values(verdict.headers)) assert.match(value, /^\d+$/);
      checked += 1;
    }
  }
  assert.equal(checked, Object.keys(LIMIT_POLICY_V1.routes).length * 4);
  assert.ok(checked > 700);
});
