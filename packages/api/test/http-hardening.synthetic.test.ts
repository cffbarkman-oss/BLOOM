import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  consume, isExhausted, mapRequestError, rateLimitHeaders, type RateLimitState, type RequestFailureCode,
} from "../src/http.js";

// Synthetic and offline: no network, no environment, no clock. Every property run has a fixed seed.

/** Untyped entry points, the way a plain JavaScript caller or an `as any` cast reaches them. */
const failure = (code: unknown) => mapRequestError(code as RequestFailureCode, "req-synthetic");
const headers = (state: unknown) => rateLimitHeaders(state as RateLimitState);
const exhausted = (state: unknown) => isExhausted(state as RateLimitState);
const spend = (...args: unknown[]) => (consume as (...values: unknown[]) => RateLimitState)(...args);

function caught(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Error, "refusals are Error instances");
    return error;
  }
  return assert.fail("expected a refusal");
}

function refuses(run: () => unknown, kind: typeof TypeError | typeof RangeError, message: string): void {
  const error = caught(run);
  assert.equal(error.constructor, kind, `expected ${kind.name}, got ${error.constructor.name}: ${error.message}`);
  assert.equal(error.message, message);
}

const UNKNOWN_CODE = "Unknown request failure code";
const BAD_NUMBERS = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const;
const NON_NUMBERS = ["10", null, true, {}, [], 10n] as const;
const NON_OBJECTS = [null, undefined, 0, 1, "state", true, Symbol("synthetic")] as const;
const base = { limit: 10, remaining: 4, resetAt: 100 };

test("mapRequestError refuses prototype member names with a RangeError", () => {
  for (const code of ["toString", "constructor", "__proto__", "hasOwnProperty", "valueOf", "isPrototypeOf",
    "toLocaleString", "propertyIsEnumerable", "__defineGetter__"]) {
    refuses(() => failure(code), RangeError, UNKNOWN_CODE);
  }
});

test("mapRequestError refuses unknown, public-only and non-string codes", () => {
  // Public error codes that are not boundary failures stay unmappable here.
  for (const code of ["", "BAD_REQUEST", "bad_request ", "not_found", "rate_limited", "unauthorized"]) {
    refuses(() => failure(code), RangeError, UNKNOWN_CODE);
  }
  for (const code of [undefined, null, 0, 400, true, {}, ["internal"], Symbol("internal")]) {
    refuses(() => failure(code), RangeError, UNKNOWN_CODE);
  }
  // The refusal never echoes the caller's text back.
  assert.ok(!caught(() => failure("secret-looking-input")).message.includes("secret-looking-input"));
});

test("mapRequestError still maps every own failure code", () => {
  const statuses: Record<RequestFailureCode, number> = {
    bad_request: 400, invalid_cursor: 400, "secret-fields-forbidden": 400, internal: 500,
  };
  for (const [code, status] of Object.entries(statuses) as [RequestFailureCode, number][]) {
    const mapped = mapRequestError(code, "req-1");
    assert.equal(mapped.status, status);
    assert.equal(mapped.body.error.code, code);
    assert.equal(mapped.body.error.requestId, "req-1");
    assert.equal(typeof mapped.body.error.message, "string");
    assert.ok(mapped.body.error.message.length > 0);
  }
});

test("rateLimitHeaders refuses NaN remaining instead of printing it", () => {
  refuses(() => headers({ limit: 10, remaining: Number.NaN, resetAt: 100 }), RangeError,
    "Rate limit remaining must be finite");
});

test("rateLimitHeaders refuses non-finite limit, remaining and resetAt", () => {
  for (const field of ["limit", "remaining", "resetAt"] as const) {
    for (const value of BAD_NUMBERS) {
      refuses(() => headers({ ...base, [field]: value }), RangeError, `Rate limit ${field} must be finite`);
    }
  }
});

test("rateLimitHeaders refuses negative limit and negative retry delay", () => {
  refuses(() => headers({ ...base, limit: -1 }), RangeError, "Rate limit limit must be at least 0");
  refuses(() => headers({ ...base, limit: -0.5 }), RangeError, "Rate limit limit must be at least 0");
  for (const allowed of [false, true, undefined]) {
    refuses(() => headers({ ...base, allowed, retryAfterSeconds: -1 }), RangeError,
      "Rate limit retryAfterSeconds must be at least 0");
    for (const value of BAD_NUMBERS) {
      refuses(() => headers({ ...base, allowed, retryAfterSeconds: value }), RangeError,
        "Rate limit retryAfterSeconds must be finite");
    }
  }
});

test("rateLimitHeaders refuses non-number fields and non-object states with a TypeError", () => {
  for (const field of ["limit", "remaining", "resetAt", "retryAfterSeconds"] as const) {
    for (const value of NON_NUMBERS) {
      refuses(() => headers({ ...base, allowed: false, [field]: value }), TypeError,
        `Rate limit ${field} must be a number`);
    }
  }
  refuses(() => headers({ remaining: 1, resetAt: 1 }), TypeError, "Rate limit limit must be a number");
  for (const state of NON_OBJECTS) {
    refuses(() => headers(state), TypeError, "Rate limit state must be an object");
  }
  for (const allowed of ["false", 0, 1, null]) {
    refuses(() => headers({ ...base, allowed }), TypeError, "Rate limit allowed must be a boolean when present");
  }
});

test("rateLimitHeaders keeps its clamps and the Retry-After rule for valid states", () => {
  assert.deepEqual(headers({ limit: 0, remaining: -1, resetAt: 0 }), {
    "RateLimit-Limit": "0", "RateLimit-Remaining": "0", "RateLimit-Reset": "0",
  });
  // A finite pre-epoch reset still clamps to zero, as pinned by transport properties.
  assert.equal(headers({ ...base, resetAt: -5 })["RateLimit-Reset"], "0");
  assert.deepEqual(headers({ ...base, allowed: false, retryAfterSeconds: 0 }), {
    "RateLimit-Limit": "10", "RateLimit-Remaining": "4", "RateLimit-Reset": "100", "Retry-After": "0",
  });
  assert.equal(headers({ ...base, allowed: false, retryAfterSeconds: 55 })["Retry-After"], "55");
  assert.equal(headers({ ...base, allowed: true, retryAfterSeconds: 55 })["Retry-After"], undefined);
  assert.equal(headers({ ...base, allowed: false })["Retry-After"], undefined);
  assert.equal(headers({ ...base, retryAfterSeconds: undefined })["Retry-After"], undefined);
});

test("consume refuses non-finite arguments in every position", () => {
  const names = ["limit", "remaining", "resetAt", "now", "windowSeconds"] as const;
  const valid = [10, 4, 100, 50, 60];
  names.forEach((name, position) => {
    for (const value of BAD_NUMBERS) {
      const args = valid.slice();
      args[position] = value;
      refuses(() => spend(...args), RangeError, `Rate limit ${name} must be finite`);
    }
    for (const value of NON_NUMBERS) {
      const args: unknown[] = valid.slice();
      args[position] = value;
      refuses(() => spend(...args), TypeError, `Rate limit ${name} must be a number`);
    }
  });
});

test("consume refuses a negative limit and a non-positive window", () => {
  refuses(() => consume(-1, 0, 100, 50), RangeError, "Rate limit limit must be at least 0");
  for (const windowSeconds of [0, -0, -1, -60]) {
    refuses(() => consume(10, 4, 100, 200, windowSeconds), RangeError,
      "Rate limit windowSeconds must be greater than 0");
    // Refused even while the current window is still open.
    refuses(() => consume(10, 4, 100, 50, windowSeconds), RangeError,
      "Rate limit windowSeconds must be greater than 0");
  }
  refuses(() => consume(10, 4, 0, Number.MAX_VALUE, Number.MAX_VALUE), RangeError,
    "Rate limit window end must be finite");
});

test("consume keeps its window arithmetic for valid inputs", () => {
  assert.deepEqual(consume(0, 0, 100, 100), { limit: 0, remaining: -1, resetAt: 160 });
  assert.equal(isExhausted(consume(0, 0, 100, 100)), true);
  assert.deepEqual(consume(10, -3, 100, 50), { limit: 10, remaining: -4, resetAt: 100 });
  assert.deepEqual(consume(10, 0, 100, 100, 0.5), { limit: 10, remaining: 9, resetAt: 100.5 });
  assert.deepEqual(consume(10, 4, 100, -20, 60), { limit: 10, remaining: 3, resetAt: 100 });
});

test("isExhausted fails closed on NaN remaining", () => {
  assert.equal(isExhausted({ limit: 10, remaining: Number.NaN, resetAt: 100 }), true);
});

test("isExhausted fails closed on malformed legacy snapshots and non-object states", () => {
  for (const remaining of [...BAD_NUMBERS, undefined, ...NON_NUMBERS]) {
    assert.equal(exhausted({ limit: 10, remaining, resetAt: 100 }), true, `remaining ${String(remaining)}`);
  }
  for (const state of NON_OBJECTS) assert.equal(exhausted(state), true);
  for (const allowed of ["true", 1, 0, null, {}]) {
    assert.equal(exhausted({ ...base, allowed }), true, `allowed ${String(allowed)}`);
  }
});

test("isExhausted follows explicit decisions and finite legacy counts", () => {
  assert.equal(isExhausted({ ...base, allowed: true, remaining: -1 }), false);
  assert.equal(exhausted({ ...base, allowed: true, remaining: Number.NaN }), false);
  assert.equal(isExhausted({ ...base, allowed: false, remaining: 9 }), true);
  assert.equal(isExhausted({ ...base, remaining: 0 }), false);
  assert.equal(isExhausted({ ...base, remaining: -1 }), true);
});

test("headers either refuse or print only finite non-negative numbers", () => {
  const field = fc.oneof(fc.double(), fc.integer({ min: -1000, max: 1000 }), fc.constant(undefined),
    fc.constant(null), fc.string({ maxLength: 4 }));
  fc.assert(fc.property(field, field, field, field, fc.constantFrom(true, false, undefined),
    (limit, remaining, resetAt, retryAfterSeconds, allowed) => {
      const state = { limit, remaining, resetAt, retryAfterSeconds, allowed };
      let printed: Record<string, string>;
      try {
        printed = headers(state);
      } catch (error) {
        assert.ok(error instanceof TypeError || error instanceof RangeError);
        return;
      }
      for (const value of Object.values(printed)) {
        const number = Number(value);
        assert.ok(Number.isFinite(number) && number >= 0, `header value ${value}`);
      }
      // For every accepted state, the 429 decision follows the explicit flag, else the count.
      const expected = allowed === undefined ? (remaining as number) < 0 : !allowed;
      assert.equal(exhausted(state), expected);
    }), { seed: 4920, numRuns: 500 });
});
