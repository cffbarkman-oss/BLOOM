import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  DEFAULT_LIMIT, MAX_LIMIT, MAX_CURSOR_LENGTH, clampLimit, decodeCursor, encodeCursor, paginate,
  apiError, consume, isExhausted, mapRequestError, rateLimitHeaders, type ErrorCode, type RequestFailureCode,
} from "../src/index.js";

// fast-check reports the explicit seed, counterexample and shrinking path on failure.
const opaquePosition = fc.string({ unit: "binary", minLength: 1, maxLength: 80 });

test("opaque cursor positions and list scopes round-trip without normalization", () => {
  fc.assert(fc.property(opaquePosition, opaquePosition, (id, scope) => {
    const cursor = encodeCursor(id, scope);
    assert.match(cursor, /^[A-Za-z0-9_-]+$/);
    assert.ok(cursor.length <= MAX_CURSOR_LENGTH);
    assert.equal(decodeCursor(cursor, scope), id);
    assert.equal(decodeCursor(cursor, scope + "-other-list"), null);
    assert.equal(encodeCursor(decodeCursor(cursor, scope)!, scope), cursor);
  }), { seed: 4911, numRuns: 250 });
});

test("cursor parsing treats ordinary JSON values other than a position tuple as unreadable", () => {
  fc.assert(fc.property(fc.jsonValue(), value => {
    // JSON objects are not cursor positions even if they happen to contain an id.
    const object = { synthetic: true, value };
    const encoded = Buffer.from(JSON.stringify(object), "utf8").toString("base64url");
    assert.equal(decodeCursor(encoded), null);
  }), { seed: 4912, numRuns: 250 });
  for (const text of ["", "{", "[", "[1,", "null"]) {
    assert.equal(decodeCursor(Buffer.from(text).toString("base64url")), null);
  }
  // Pretty-printing a tuple is not the canonical representation emitted by the encoder.
  const formatted = Buffer.from(JSON.stringify([1, "list", "sample"], null, 2)).toString("base64url");
  assert.equal(decodeCursor(formatted), null);
  assert.throws(() => encodeCursor(""), RangeError);
  assert.throws(() => encodeCursor("sample", ""), RangeError);
  assert.throws(() => encodeCursor("sample", "x".repeat(MAX_CURSOR_LENGTH)), RangeError);
  assert.equal(decodeCursor("a".repeat(MAX_CURSOR_LENGTH + 1)), null);
});

test("limit normalization returns a bounded integer for every numeric input", () => {
  fc.assert(fc.property(fc.option(fc.double(), { nil: undefined }), input => {
    const actual = clampLimit(input);
    assert.ok(Number.isInteger(actual));
    assert.ok(actual >= 1 && actual <= MAX_LIMIT);
    if (input === undefined || !Number.isFinite(input)) assert.equal(actual, DEFAULT_LIMIT);
    else if (input < 1) assert.equal(actual, 1);
    else if (input > MAX_LIMIT) assert.equal(actual, MAX_LIMIT);
    else assert.equal(actual, Math.floor(input));
  }), { seed: 4913, numRuns: 250, examples: [[NaN], [Infinity], [-Infinity], [undefined], [0], [MAX_LIMIT]] });
});

test("unique cursor traversal is complete across page widths", () => {
  fc.assert(fc.property(
    fc.uniqueArray(opaquePosition, { maxLength: 80 }),
    fc.integer({ min: 1, max: 30 }),
    (ids, width) => {
      const items = ids.map((id, index) => ({ id, index, synthetic: true }));
      const seen: typeof items = [];
      let cursor: string | undefined;
      // The cursor always advances in an unchanged snapshot and the final page has no cursor.
      for (let offset = 0; offset <= items.length; offset += width) {
        const page = paginate(items, width, cursor, "/launchpad/discovery");
        assert.deepEqual(page.items, items.slice(offset, offset + width));
        seen.push(...page.items);
        if (offset + width >= items.length) {
          assert.equal(page.nextCursor, undefined);
          break;
        }
        assert.ok(page.nextCursor);
        assert.equal(decodeCursor(page.nextCursor, "/launchpad/discovery"), page.items.at(-1)?.id);
        cursor = page.nextCursor;
      }
      assert.deepEqual(seen, items);
    }), { seed: 4914, numRuns: 250 });
});

test("prepending ordinary new observations does not move an existing exclusive cursor", () => {
  fc.assert(fc.property(
    fc.array(opaquePosition, { minLength: 2, maxLength: 45 }),
    fc.integer({ min: 1, max: 44 }),
    fc.array(opaquePosition, { maxLength: 8 }),
    (ids, draw, updates) => {
      // The synthetic sequence numbers supply the unique ID invariant of an ordered snapshot.
      const items = ids.map((value, index) => ({ id: `initial-${index}-${value}`, synthetic: true }));
      const incoming = updates.map((value, index) => ({ id: `new-${index}-${value}`, synthetic: true }));
      const width = Math.min(draw, items.length - 1);
      const first = paginate(items, width);
      assert.ok(first.nextCursor);
      const next = paginate(incoming.concat(items), width, first.nextCursor);
      assert.deepEqual(next.items, items.slice(width, 2 * width));
    }), { seed: 4915, numRuns: 250 });
});

test("rate windows handle reset boundaries and clock skew", () => {
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 200 }), fc.integer({ min: 1, max: 120 }),
    fc.integer({ min: 1000, max: 50000 }), fc.integer({ min: -300, max: 300 }),
    fc.integer({ min: -500, max: 200 }),
    (limit, window, resetAt, offset, remaining) => {
      const now = resetAt + offset;
      const state = consume(limit, remaining, resetAt, now, window);
      const expected = offset >= 0
        ? { limit, remaining: limit - 1, resetAt: now + window }
        : { limit, remaining: remaining - 1, resetAt };
      assert.deepEqual(state, expected);
      assert.equal(isExhausted(state), expected.remaining < 0);
      assert.deepEqual(rateLimitHeaders(state), {
        "RateLimit-Limit": String(limit), "RateLimit-Remaining": String(Math.max(0, expected.remaining)),
        "RateLimit-Reset": String(expected.resetAt),
      });
    }), { seed: 4916, numRuns: 250, examples: [[20, 60, 1000, 0, -1], [20, 60, 1000, -1, 0]] });
  assert.deepEqual(rateLimitHeaders({ limit: 20, remaining: -1, resetAt: -1 }), {
    "RateLimit-Limit": "20", "RateLimit-Remaining": "0", "RateLimit-Reset": "0",
  });
});

const errorCodes = [
  "bad_request", "unauthorized", "not_found", "rate_limited", "invalid_cursor", "upstream_unavailable",
  "not_implemented", "mode-mismatch", "identity-mismatch", "secret-fields-forbidden", "frontier-pending",
  "idempotency-conflict", "reconciliation-required", "internal",
] as const satisfies readonly ErrorCode[];
const failures = [
  ["bad_request", 400, "invalid request"],
  ["invalid_cursor", 400, "invalid cursor"],
  ["secret-fields-forbidden", 400, "private key, seed phrase and signed transaction fields are forbidden"],
  ["internal", 500, "request failed"],
] as const satisfies readonly (readonly [RequestFailureCode, number, string])[];

test("public error envelopes preserve request correlation and stable mapped diagnostics", () => {
  fc.assert(fc.property(fc.string({ maxLength: 30 }), opaquePosition, (message, requestId) => {
    for (const code of errorCodes) {
      const envelope = apiError(code, message, requestId);
      assert.deepEqual(envelope, { error: { code, message, requestId } });
      assert.deepEqual(JSON.parse(JSON.stringify(envelope)), envelope);
    }
    for (const [code, status, fixedMessage] of failures) {
      assert.deepEqual(mapRequestError(code, requestId), {
        status, body: { error: { code, message: fixedMessage, requestId } },
      });
    }
  }), { seed: 4917, numRuns: 250 });
});
