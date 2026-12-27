import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import { bodyLimit, declaredBodyTooLarge, hasFramedBody, HTTP_LIMITS, setBodyLimit } from "../src/http-limits.js";

// Synthetic request shapes only: no sockets, no network, no environment reads.
const fakeRequest = (headers: Record<string, unknown>): IncomingMessage =>
  ({ headers }) as unknown as IncomingMessage;
const malformed = (value: unknown): IncomingMessage => value as IncomingMessage;

const malformedRequests: readonly [string, unknown][] = [
  ["null request", null],
  ["undefined request", undefined],
  ["empty object", {}],
  ["null headers", { headers: null }],
  ["string headers", { headers: "content-length: 99999999" }],
  ["numeric headers", { headers: 7 }],
];

test("setBodyLimit stores a tightened limit; unset requests keep the transport bound", () => {
  const untouched = fakeRequest({});
  assert.equal(bodyLimit(untouched), HTTP_LIMITS.bodyBytes);
  for (const bytes of [1, 8, 4096, HTTP_LIMITS.bodyBytes]) {
    const req = fakeRequest({});
    setBodyLimit(req, bytes);
    assert.equal(bodyLimit(req), bytes);
  }
});

test("setBodyLimit refuses limits that are not positive safe integers within the transport bound", () => {
  const invalid: readonly unknown[] = [
    Number.NaN, -1, 0, -0, 1.5, HTTP_LIMITS.bodyBytes + 1, Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "1024", 1024n, null, undefined, {},
  ];
  for (const bytes of invalid) {
    const req = fakeRequest({});
    assert.throws(() => setBodyLimit(req, bytes as number), RangeError, String(bytes));
    assert.equal(bodyLimit(req), HTTP_LIMITS.bodyBytes, "a refused limit is not stored");
  }
});

test("a refused limit leaves the earlier valid limit in force", () => {
  const req = fakeRequest({ "content-length": "9" });
  setBodyLimit(req, 8);
  assert.throws(() => setBodyLimit(req, HTTP_LIMITS.bodyBytes * 2), RangeError);
  assert.throws(() => setBodyLimit(req, Number.NaN), RangeError);
  assert.equal(bodyLimit(req), 8);
  assert.equal(declaredBodyTooLarge(req), true);
});

test("setBodyLimit refuses a missing or non-object request", () => {
  for (const req of [null, undefined, "request", 42, true]) {
    assert.throws(() => setBodyLimit(malformed(req), 1024), TypeError, String(req));
  }
});

test("declaredBodyTooLarge answers false for a malformed request instead of throwing", () => {
  for (const [label, req] of malformedRequests) {
    assert.equal(declaredBodyTooLarge(malformed(req)), false, label);
  }
});

test("hasFramedBody answers false for a malformed request instead of throwing", () => {
  for (const [label, req] of malformedRequests) {
    assert.equal(hasFramedBody(malformed(req)), false, label);
  }
});

test("declaredBodyTooLarge compares the exact declared length with the request limit", () => {
  const limited = (length: unknown, bytes: number): IncomingMessage => {
    const req = fakeRequest({ "content-length": length });
    setBodyLimit(req, bytes);
    return req;
  };
  assert.equal(declaredBodyTooLarge(limited("8", 8)), false, "equal to the limit");
  assert.equal(declaredBodyTooLarge(limited("9", 8)), true, "one byte over");
  assert.equal(declaredBodyTooLarge(limited("0", 1)), false, "empty body");
  assert.equal(declaredBodyTooLarge(limited("00000009", 8)), true, "leading zeros keep their value");
  assert.equal(declaredBodyTooLarge(limited("18446744073709551617", 8)), true, "beyond 64 bits stays exact");
  assert.equal(declaredBodyTooLarge(fakeRequest({ "content-length": String(HTTP_LIMITS.bodyBytes) })), false);
  assert.equal(declaredBodyTooLarge(fakeRequest({ "content-length": String(HTTP_LIMITS.bodyBytes + 1) })), true);
  for (const length of ["1e9", "-1", " 9", "9 ", "0x10", "", "\uff19", 99999999, ["99999999"], undefined]) {
    assert.equal(declaredBodyTooLarge(limited(length, 8)), false, JSON.stringify(length));
  }
});

test("hasFramedBody detects chunked or non-empty declared bodies only", () => {
  assert.equal(hasFramedBody(fakeRequest({ "transfer-encoding": "chunked" })), true);
  assert.equal(hasFramedBody(fakeRequest({ "transfer-encoding": "" })), true, "present but empty still frames");
  assert.equal(hasFramedBody(fakeRequest({ "content-length": "1" })), true);
  assert.equal(hasFramedBody(fakeRequest({ "content-length": "18446744073709551617" })), true);
  assert.equal(hasFramedBody(fakeRequest({ "content-length": "0" })), false);
  assert.equal(hasFramedBody(fakeRequest({ "content-length": "000" })), false);
  assert.equal(hasFramedBody(fakeRequest({})), false);
  for (const length of ["1e3", "-1", "abc", 5, ["5"]]) {
    assert.equal(hasFramedBody(fakeRequest({ "content-length": length })), false, JSON.stringify(length));
  }
});
