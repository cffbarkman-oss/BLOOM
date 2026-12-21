import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveHttpMethod } from "../src/http-methods.js";

// Offline and deterministic: no network, clock, timers or environment reads.

const PATHNAME_TYPE = "resolveHttpMethod: pathname must be a string";
const METHOD_TYPE = "resolveHttpMethod: method must be a string or undefined";
const PATHNAME_RANGE = "resolveHttpMethod: pathname must not contain control characters or whitespace";
const EMPTY = { match: null, allow: [] };

function span(first: number, last: number): number[] {
  return Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
}

/** The rejected BMP code points, written by hand rather than derived from
 * the implementation. Unicode Cc (C0, DEL, C1) plus every ECMAScript
 * WhiteSpace and LineTerminator code point. */
const REJECTED: readonly number[] = [
  ...span(0x00, 0x1f), 0x20, ...span(0x7f, 0x9f), 0xa0, 0x1680, ...span(0x2000, 0x200a),
  0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
];

function hex(codePoint: number): string {
  return "U+" + codePoint.toString(16).toUpperCase().padStart(4, "0");
}

/** Exact class (not a subclass or a renamed Error) and the fixed message, so
 * the error can never echo the rejected input. */
function throwsExactly(run: () => unknown, kind: TypeErrorConstructor | RangeErrorConstructor, message: string, label: string): void {
  assert.throws(run, (error: unknown) => {
    assert.equal(Object.getPrototypeOf(error), kind.prototype, label);
    assert.equal((error as Error).message, message, label);
    return true;
  }, label);
}

test("non-string pathnames are a TypeError, including split-able look-alikes", () => {
  const values: unknown[] = [
    undefined, null, 0, 123, true, Symbol("/health"), {}, ["/health"], () => "/health",
    // Both of these used to resolve /health on main, because matchRoute only calls .split("/").
    new String("/health"), { split: () => ["", "health"] },
  ];
  values.forEach((value, index) => {
    throwsExactly(() => resolveHttpMethod("GET", value as string), TypeError, PATHNAME_TYPE, "pathname #" + index);
  });
  // With both inputs invalid, the pathname check reports first.
  throwsExactly(() => resolveHttpMethod(123 as unknown as string, null as unknown as string), TypeError, PATHNAME_TYPE, "both invalid");
});

test("methods other than a string or undefined are a TypeError", () => {
  const values: unknown[] = [null, 0, 123, false, Symbol("GET"), {}, ["GET"], new String("GET"), () => "GET"];
  values.forEach((value, index) => {
    throwsExactly(() => resolveHttpMethod(value as string, "/health"), TypeError, METHOD_TYPE, "method #" + index);
  });
  // A type error beats a content error, so the method is checked first.
  throwsExactly(() => resolveHttpMethod(7 as unknown as string, "/health\n"), TypeError, METHOD_TYPE, "method before content");
  // Undefined and any string stay accepted. Only exact registered methods can match.
  assert.deepEqual(resolveHttpMethod(undefined, "/health"), { match: null, allow: ["GET"] });
  for (const method of ["", "get", "HEAD", "GET ", "G\u0000ET"]) {
    assert.deepEqual(resolveHttpMethod(method, "/health"), { match: null, allow: ["GET"] }, JSON.stringify(method));
  }
  assert.equal(resolveHttpMethod("GET", "/health").match?.route.path, "/health");
});

test("raw control characters or whitespace in a pathname are a RangeError", () => {
  for (const codePoint of REJECTED) {
    const raw = String.fromCodePoint(codePoint);
    for (const pathname of [raw, raw + "/health", "/health" + raw, "/tokens/synthetic" + raw + "id"]) {
      throwsExactly(() => resolveHttpMethod("GET", pathname), RangeError, PATHNAME_RANGE, hex(codePoint) + " in " + JSON.stringify(pathname));
    }
  }
  // Previously a raw CRLF reached GET /tokens/:mint as part of a matched mint param.
  throwsExactly(() => resolveHttpMethod("GET", "/tokens/synthetic\r\nX-Injected: 1"), RangeError, PATHNAME_RANGE, "CRLF in a param");
  throwsExactly(() => resolveHttpMethod(undefined, "/tokens/synthetic\u0000"), RangeError, PATHNAME_RANGE, "NUL with no method");
});

// The guard looks at each character on its own, so one call
// over many joined characters checks all of them. That keeps the exhaustive
// checks below to a few route-matcher passes; each one sorts the route table.
const CHUNK = 4096;

test("every other code point passes the guard, so unmatched paths still resolve empty", () => {
  const rejected = new Set(REJECTED);
  const accepted: string[] = [];
  for (let unit = 0; unit <= 0xffff; unit += 1) {
    if (!rejected.has(unit)) accepted.push(String.fromCharCode(unit));
  }
  assert.equal(accepted.length, 0x10000 - REJECTED.length);
  let calls = 0;
  for (let start = 0; start < accepted.length; start += CHUNK) {
    // "~" between units keeps each surrogate lone, so none pairs into an astral character.
    const pathname = "/synthetic-absent-" + accepted.slice(start, start + CHUNK).join("~");
    assert.deepEqual(resolveHttpMethod("POST", pathname), EMPTY, "chunk from " + hex(accepted[start]!.charCodeAt(0)));
    calls += 1;
  }
  assert.equal(calls, Math.ceil(accepted.length / CHUNK));
  // Neighbours of the rejected ranges and look-alikes (ZWSP, joiners, bidi marks), one call each.
  const neighbours = [
    0x21, 0x7e, 0xa1, 0xad, 0x167f, 0x1681, 0x180e, 0x1fff, 0x200b, 0x200d, 0x2027, 0x202a, 0x202e,
    0x2030, 0x205e, 0x2060, 0x2fff, 0x3001, 0xd800, 0xdfff, 0xfefe, 0xfffd, 0xffff, 0x1f600, 0xe0020, 0x10ffff,
  ];
  for (const codePoint of neighbours) {
    assert.deepEqual(resolveHttpMethod("GET", "/synthetic-absent-" + String.fromCodePoint(codePoint)), EMPTY, hex(codePoint));
  }
  // Percent-encoded forms are not raw characters. Decoding stays the route matcher's job.
  assert.deepEqual(resolveHttpMethod("GET", "/tokens/synthetic%0Aid").match?.params, { mint: "synthetic\nid" });
  assert.deepEqual(resolveHttpMethod("GET", "/tokens/synthetic%20id").match?.params, { mint: "synthetic id" });
});

test("WHATWG URL pathnames, built as the server builds them, never trip the guard", () => {
  // server.ts passes new URL(req.url, base).pathname, which strips or percent-encodes these characters.
  const pathnames: string[] = [];
  for (let unit = 0; unit <= 0xffff; unit += 1) {
    const raw = String.fromCharCode(unit);
    pathnames.push(new URL(raw + "/tokens/synthetic" + raw + "id" + raw, "http://localhost").pathname);
  }
  assert.equal(pathnames.length, 0x10000);
  for (let start = 0; start < pathnames.length; start += CHUNK) {
    const joined = pathnames.slice(start, start + CHUNK).join("");
    assert.doesNotThrow(() => resolveHttpMethod("GET", joined), "pathnames from " + hex(start));
  }
  // Each rejected raw character, one call each, through the real server request shape.
  for (const codePoint of REJECTED) {
    const raw = String.fromCodePoint(codePoint);
    const { pathname } = new URL("/tokens/synthetic" + raw + "id", "http://localhost");
    assert.equal(resolveHttpMethod("GET", pathname).match?.route.path, "/tokens/:mint", hex(codePoint));
  }
  const crlf = new URL("/tokens/synthetic%0D%0Aid", "http://localhost").pathname;
  assert.deepEqual(resolveHttpMethod("GET", crlf).match?.params, { mint: "synthetic\r\nid" });
});

test("unknown paths answer explicitly, without Math.max over an empty list", () => {
  const original = Math.max;
  const arities: number[] = [];
  Math.max = (...values: number[]): number => {
    arities.push(values.length);
    if (values.length === 0) throw new Error("Math.max() called with no values");
    return original(...values);
  };
  try {
    for (const pathname of ["", "/synthetic-absent-path", "/synthetic/absent/deeper/path", "/tokens/a/b/c/d"]) {
      for (const method of ["GET", "POST", "PUT", undefined]) {
        assert.deepEqual(resolveHttpMethod(method, pathname), EMPTY, String(method) + " " + JSON.stringify(pathname));
      }
    }
    assert.deepEqual(arities, [], "no Math.max() call for an unknown path");
    // A known path still ranks its candidates, so the spy saw real arguments.
    assert.deepEqual(resolveHttpMethod("GET", "/social/rooms/create"), { match: null, allow: ["POST"] });
    assert.ok(arities.length > 0 && arities.every(arity => arity > 0), "Math.max() only with values");
  } finally {
    Math.max = original;
  }
  // Each call returns a fresh result, so mutating one never leaks.
  const first = resolveHttpMethod("GET", "/synthetic-absent-path");
  (first.allow as string[]).push("GET");
  assert.deepEqual(resolveHttpMethod("GET", "/synthetic-absent-path"), EMPTY);
});
