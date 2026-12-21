import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { LIMIT_POLICY_V1, routeLimit, routePolicyKey } from "../src/limit-policy.js";
import type { Method } from "../src/routes.js";

// Synthetic and offline: no network, no environment, no clock. Every property run has a fixed seed.

/** Untyped entry points, the way a plain JavaScript caller or an `as any` cast reaches them. */
const policyKey = (method: unknown, path: unknown): string => routePolicyKey(method as Method, path as string);
const limit = (method: unknown, path: unknown) => routeLimit(method as Method, path as string);

const LIMIT_PREFIX = "No configured limit for route template: ";
const MESSAGES = {
  methodType: "Route policy method must be a string",
  pathType: "Route policy path must be a string",
  methodBlank: "Route policy method must not be blank",
  pathBlank: "Route policy path must not be blank",
  methodShape: "Route policy method must be uppercase ASCII letters",
  pathSlash: "Route policy path must start with \"/\"",
  pathUnsafe: "Route policy path must not contain whitespace or control characters",
} as const;

/** Every code point JavaScript's `\s` and `String.prototype.trim` treat as whitespace. */
const UNICODE_WHITESPACE = [
  "\t", "\n", "\v", "\f", "\r", " ", "\u00a0", "\u1680",
  ...Array.from({ length: 11 }, (_, i) => String.fromCodePoint(0x2000 + i)),
  "\u2028", "\u2029", "\u202f", "\u205f", "\u3000", "\ufeff",
];
/** The ASCII control characters: C0 (0x00-0x1f) and DEL (0x7f). */
const ASCII_CONTROLS = [...Array.from({ length: 0x20 }, (_, i) => String.fromCodePoint(i)), "\x7f"];

function caught(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Error, "refusals are Error instances");
    return error;
  }
  return assert.fail("expected a refusal");
}

/** Exact class (not a subclass) and exact message; the message never carries caller input. */
function assertRefusal(run: () => unknown, kind: ErrorConstructor | TypeErrorConstructor | RangeErrorConstructor, message: string): Error {
  const error = caught(run);
  assert.equal(error.constructor, kind, `${error.constructor.name} for ${message}`);
  assert.equal(error.message, message);
  return error;
}

/** routeLimit refuses with the routePolicyKey class, a prefixed message and the original as cause. */
function assertLimitRefusal(method: unknown, path: unknown, kind: TypeErrorConstructor | RangeErrorConstructor, message: string): void {
  const direct = assertRefusal(() => policyKey(method, path), kind, message);
  const wrapped = assertRefusal(() => limit(method, path), kind, LIMIT_PREFIX + message);
  assert.ok(wrapped.cause instanceof kind);
  assert.equal(wrapped.cause.message, direct.message);
}

test("every configured template keys to itself and keeps its budget", () => {
  const configured = Object.keys(LIMIT_POLICY_V1.routes);
  assert.ok(configured.includes("GET /health") && configured.includes("POST /orders"));
  for (const key of configured) {
    const space = key.indexOf(" ");
    const method = key.slice(0, space);
    const path = key.slice(space + 1);
    assert.equal(policyKey(method, path), key);
    assert.equal(limit(method, path), LIMIT_POLICY_V1.routes[key]);
  }
  assert.deepEqual(limit("GET", "/health"), { windowSeconds: 60, max: 600 });
});

test("well-formed edge inputs are accepted without rewriting", () => {
  // Shape only, so unusual methods and paths pass unchanged.
  const accepted: Array<[string, string]> = [
    ["A", "/"], ["DELETE", "//"], ["OPTIONS", "/tokens/:mint/chart.svg"], ["GET", "/a%20b?c=d#e"],
    ["PATCH", "/caf\u00e9"], ["GET", "/HEALTH"], ["GET", "/health/"],
  ];
  for (const [method, path] of accepted) assert.equal(policyKey(method, path), method + " " + path);
});

test("non-string method or path is a TypeError, never coerced", () => {
  // On origin/main each of these coerced into the "GET /health" key and so borrowed its budget.
  const coercibleMethods: unknown[] = [["GET"], new String("GET"), { toString: () => "GET" }];
  const coerciblePaths: unknown[] = [["/health"], new String("/health"), { toString: () => "/health" }];
  const otherNonStrings: unknown[] = [undefined, null, 0, 1n, true, Symbol("GET"), {}, [], () => "GET"];
  for (const method of [...coercibleMethods, ...otherNonStrings]) {
    assertLimitRefusal(method, "/health", TypeError, MESSAGES.methodType);
  }
  for (const path of [...coerciblePaths, ...otherNonStrings]) {
    assertLimitRefusal("GET", path, TypeError, MESSAGES.pathType);
  }
  // Both halves wrong: the method is reported first.
  assertLimitRefusal(1, 2, TypeError, MESSAGES.methodType);
});

test("blank method or path is a RangeError", () => {
  for (const blank of ["", "   ", "\r\n", ...UNICODE_WHITESPACE]) {
    assertLimitRefusal(blank, "/health", RangeError, MESSAGES.methodBlank);
    assertLimitRefusal("GET", blank, RangeError, MESSAGES.pathBlank);
  }
});

test("a method outside uppercase ASCII letters is a RangeError", () => {
  const refused = [
    "get", "Get", "gET", " GET", "GET ", "GE T", "GET\t", "GET\n", "GET1", "G3T", "PO-ST", "GET_",
    "GET\u0000", "\u0000", "GET\x7f", "\uff27\uff25\uff34", "G\u00c9T", "\u0130", "\u212a",
  ];
  for (const method of refused) assertLimitRefusal(method, "/health", RangeError, MESSAGES.methodShape);
});

test("a path not starting with a slash is a RangeError", () => {
  const refused = [
    "health", "constructor", "toString", "__proto__", "*", "./health", "\\health", "%2Fhealth",
    "?x=1", " /health", "\t/health", "\u0000/health", "\ufeff/health", "\uff0fhealth",
  ];
  for (const path of refused) assertLimitRefusal("GET", path, RangeError, MESSAGES.pathSlash);
});

test("whitespace or an ASCII control after the slash is a RangeError", () => {
  for (const unsafe of [...UNICODE_WHITESPACE, ...ASCII_CONTROLS]) {
    for (const path of ["/" + unsafe, "/hea" + unsafe + "lth", "/health" + unsafe]) {
      assertLimitRefusal("GET", path, RangeError, MESSAGES.pathUnsafe);
    }
  }
  // A header-shaped injection is refused, and its text never reaches the error message.
  const injected = caught(() => limit("GET", "/health\r\nX-Forged: 1"));
  assert.ok(!injected.message.includes("X-Forged") && !String(injected.cause).includes("X-Forged"));
});

test("method injection can no longer forge or collide policy keys", () => {
  // origin/main returned "GET /health " here, which is a key no declared route owns.
  assertLimitRefusal("GET /health", "", RangeError, MESSAGES.pathBlank);
  assertLimitRefusal("GET /health", "/", RangeError, MESSAGES.methodShape);
  // origin/main mapped both pairs to the same "GET /a b" key.
  assertLimitRefusal("GET /a", "b", RangeError, MESSAGES.methodShape);
  assertLimitRefusal("GET", "/a b", RangeError, MESSAGES.pathUnsafe);
  assert.equal(policyKey("GET", "/health"), "GET /health");
});

test("prototype names and undeclared templates stay a plain unmatched Error", () => {
  const unmatched: Array<[string, string]> = [
    ...["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"].map(name => ["GET", "/" + name] as [string, string]),
    ["DELETE", "/health"], ["POST", "/health"], ["GET", "/health/"], ["GET", "/tokens/synthetic-mint"],
  ];
  for (const [method, path] of unmatched) {
    assert.equal(policyKey(method, path), method + " " + path);
    const error = assertRefusal(() => limit(method, path), Error, "No configured limit for route template");
    assert.equal(error.cause, undefined);
  }
  // Prototype-named input without the slash is malformed, refused before any lookup.
  assertLimitRefusal("GET", "constructor", RangeError, MESSAGES.pathSlash);
});

test("accepted keys split back to their exact method and path", () => {
  // Independent oracle built from code points, not from the implementation's patterns.
  const whitespace = new Set(UNICODE_WHITESPACE);
  const control = new Set(ASCII_CONTROLS);
  const isUpper = (c: string) => c >= "A" && c <= "Z";
  const blank = (value: string) => [...value].every(c => whitespace.has(c));
  const oracle = (method: string, path: string): keyof typeof MESSAGES | null => {
    if (blank(method)) return "methodBlank";
    if (blank(path)) return "pathBlank";
    if (![...method].every(isUpper)) return "methodShape";
    if (!path.startsWith("/")) return "pathSlash";
    return [...path].some(c => whitespace.has(c) || control.has(c)) ? "pathUnsafe" : null;
  };
  const methodUnit = fc.constantFrom("G", "E", "T", "P", "O", "S", "g", "1", " ", "\t", "/", "\x00", "\u0130", "\uff27");
  const pathUnit = fc.constantFrom(
    "a", "Z", "0", "/", ":", ".", "-", "_", "%", "?", "\u00e9", " ", "\t", "\r", "\n",
    "\x00", "\x1b", "\x1f", "\x7f", "\u00a0", "\u2028", "\u3000", "\ufeff",
  );
  const configuredPairs = Object.keys(LIMIT_POLICY_V1.routes).map(key => {
    const space = key.indexOf(" ");
    return [key.slice(0, space), key.slice(space + 1)] as [string, string];
  });
  const method = fc.oneof(
    { weight: 3, arbitrary: fc.stringMatching(/^[A-Z]{1,8}$/) },
    { weight: 2, arbitrary: fc.string({ unit: methodUnit, maxLength: 8 }) },
  );
  const path = fc.oneof(
    { weight: 3, arbitrary: fc.stringMatching(/^\/[a-z0-9:._%?\/-]{0,12}$/) },
    { weight: 3, arbitrary: fc.string({ unit: pathUnit, maxLength: 12 }).map(rest => "/" + rest) },
    { weight: 1, arbitrary: fc.string({ unit: pathUnit, maxLength: 12 }) },
    { weight: 1, arbitrary: fc.string({ unit: "binary", maxLength: 12 }) },
  );
  const pair = fc.oneof(
    { weight: 1, arbitrary: fc.constantFrom(...configuredPairs) },
    { weight: 4, arbitrary: fc.tuple(method, path) },
  );
  const seen = { refused: 0, accepted: 0, matched: 0 };
  fc.assert(fc.property(pair, ([m, p]) => {
    const expected = oracle(m, p);
    if (expected !== null) {
      seen.refused += 1;
      assertLimitRefusal(m, p, RangeError, MESSAGES[expected]);
      return;
    }
    seen.accepted += 1;
    const key = policyKey(m, p);
    // The only whitespace in the key is its separator, so distinct pairs never share a key.
    assert.equal(key.search(/\s/), m.length);
    assert.equal(key.slice(0, m.length), m);
    assert.equal(key.slice(m.length + 1), p);
    if (Object.hasOwn(LIMIT_POLICY_V1.routes, key)) {
      seen.matched += 1;
      assert.equal(limit(m, p), LIMIT_POLICY_V1.routes[key]);
    } else {
      assertRefusal(() => limit(m, p), Error, "No configured limit for route template");
    }
  }), { seed: 5207, numRuns: 400, examples: [[["GET", "/health"]], [["GET /health", ""]], [["GET", "/a b"]]] });
  // Fixed seed, so these floors are deterministic and keep every branch exercised.
  assert.ok(seen.refused >= 100 && seen.accepted >= 100 && seen.matched >= 40, JSON.stringify(seen));
});
