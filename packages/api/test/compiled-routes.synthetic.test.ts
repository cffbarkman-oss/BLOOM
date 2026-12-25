import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { ROUTES, matchRoute, type Method, type RouteDef, type RouteMatch } from "../src/routes.js";

// Synthetic and offline: the declared table, made-up identifiers and one fixed seed.

const METHODS: readonly Method[] = ["GET", "POST"];

function segments(path: string): string[] {
  return path.split("/").filter((s) => s.length > 0);
}

/** The declared templates, split once. The oracle still reads, filters and sorts every row for every request. */
const TEMPLATES = new Map(ROUTES.map(({ path }) => {
  const parts = segments(path);
  return [path, { parts, literals: parts.filter((part) => !part.startsWith(":")).length }];
}));

function staticSegments(path: string): number {
  return TEMPLATES.get(path)!.literals;
}

/** The matcher from before the table was compiled, with each template split once. It is the oracle here. */
function originalMatchRoute(method: Method, path: string): RouteMatch | null {
  const request = segments(path);
  const candidates = ROUTES.filter((route) => route.method === method).sort(
    (a, b) => staticSegments(b.path) - staticSegments(a.path),
  );
  for (const route of candidates) {
    const pattern = TEMPLATES.get(route.path)!.parts;
    if (pattern.length !== request.length) continue;
    const params: Record<string, string> = {};
    let matched = true;
    let invalidParams = false;
    for (let i = 0; i < pattern.length; i += 1) {
      const patternPart = pattern[i]!;
      const requestPart = request[i]!;
      if (patternPart.startsWith(":")) {
        try { params[patternPart.slice(1)] = decodeURIComponent(requestPart); }
        catch { invalidParams = true; }
      } else if (patternPart !== requestPart) {
        matched = false;
        break;
      }
    }
    if (matched) return { route, params, ...(invalidParams ? { invalidParams: true } : {}) };
  }
  return null;
}

/** Both matchers must agree on the very same route object, the params in order, and the flag. */
function agreed(method: Method, path: string): RouteMatch | null {
  const label = method + " " + JSON.stringify(path.slice(0, 200));
  const expected = originalMatchRoute(method, path);
  const actual = matchRoute(method, path);
  assert.equal(actual?.route, expected?.route, label);
  assert.deepEqual(actual, expected, label);
  assert.deepEqual(Object.entries(actual?.params ?? {}), Object.entries(expected?.params ?? {}), label);
  return actual;
}

/** A target for a template. `value` spells each parameter from its name and position. */
function target(path: string, value: (name: string, index: number) => string): string {
  let index = 0;
  return "/" + segments(path).map((part) => part.startsWith(":") ? value(part.slice(1), index++) : part).join("/");
}

const paramNames = (path: string) => segments(path).filter((part) => part.startsWith(":")).map((part) => part.slice(1));

/** Not decodable: a bare or cut escape, a non-hex escape, a stray byte, an overlong form, a surrogate. */
const MALFORMED = ["%", "%2", "%GG", "%FF", "%E0%A4%A", "%C0%80", "%ED%A0%80", "ok%"];

test("every declared route resolves to its own row and params", () => {
  for (const method of METHODS) assert.ok(ROUTES.some((route) => route.method === method), method);
  for (const route of ROUTES) {
    const names = paramNames(route.path);
    const plain = target(route.path, (name) => "synthetic-" + name);
    const match = agreed(route.method, plain);
    assert.equal(match?.route, route, plain);
    assert.deepEqual(match.params, Object.fromEntries(names.map((name) => [name, "synthetic-" + name])), plain);
    assert.equal(Object.hasOwn(match, "invalidParams"), false, plain);

    // An escaped slash stays inside its parameter and is decoded once.
    const escaped = target(route.path, (name, index) => name + "%2F%E2%82%AC%2525" + index);
    assert.deepEqual(agreed(route.method, escaped)?.params,
      Object.fromEntries(names.map((name, index) => [name, name + "/\u20ac%25" + index])), escaped);

    // The template text itself, the other method, a changed literal, and one segment more or less.
    const parts = segments(plain);
    for (const other of [route.path, plain.toUpperCase(), plain + "/extra", "/extra" + plain, "/" + parts.slice(1).join("/"),
      "/" + parts.slice(0, -1).join("/"), plain + "?limit=1", plain + " "]) {
      for (const method of METHODS) agreed(method, other);
    }
    for (const method of METHODS) agreed(method, plain);
  }
});

test("empty segments never change the match", () => {
  for (const route of ROUTES) {
    const plain = target(route.path, (name) => "synthetic-" + name);
    for (const spelling of [plain.slice(1), plain + "/", "/" + plain, plain.replaceAll("/", "//"), "///" + plain + "///"]) {
      assert.equal(agreed(route.method, spelling)?.route, route, spelling);
    }
  }
  for (const method of METHODS) {
    for (const path of ["", "/", "//", "/".repeat(10_000)]) assert.equal(agreed(method, path), null);
  }
});

test("a malformed escape is flagged and drops only its own parameter", () => {
  let checked = 0;
  for (const route of ROUTES) {
    const names = paramNames(route.path);
    for (const [bad, badName] of names.entries()) {
      for (const text of MALFORMED) {
        const path = target(route.path, (name, index) => index === bad ? text : "synthetic-" + name);
        const match = agreed(route.method, path);
        assert.equal(match?.route, route, path);
        assert.equal(match.invalidParams, true, path);
        assert.deepEqual(match.params, Object.fromEntries(
          names.filter((name) => name !== badName).map((name) => [name, "synthetic-" + name])), path);
        checked += 1;
      }
    }
    // In a literal position the same text is just another segment, so the row must not match.
    const [first, ...rest] = segments(target(route.path, (name) => "synthetic-" + name));
    for (const text of MALFORMED) assert.notEqual(agreed(route.method, "/" + [first + text, ...rest].join("/"))?.route, route);
  }
  assert.ok(checked > ROUTES.length, "the table has parameters to break");
});

test("static segments beat parameters and equal rows keep table order", () => {
  let ranked = 0;
  let tied = 0;
  for (const [index, first] of ROUTES.entries()) {
    const a = segments(first.path);
    for (const second of ROUTES.slice(index + 1)) {
      const b = segments(second.path);
      if (first.method !== second.method || a.length !== b.length) continue;
      if (!a.every((part, n) => part === b[n] || part.startsWith(":") || b[n]!.startsWith(":"))) continue;
      // The one target that spells every literal of both rows.
      const both = "/" + a.map((part, n) => !part.startsWith(":") ? part : b[n]!.startsWith(":") ? "synthetic" : b[n]!).join("/");
      const difference = staticSegments(first.path) - staticSegments(second.path);
      assert.equal(agreed(first.method, both)?.route, difference >= 0 ? first : second, both);
      if (difference === 0) tied += 1; else ranked += 1;
    }
  }
  assert.ok(ranked > 0 && tied > 0, "the table holds both kinds of conflict");

  assert.deepEqual(agreed("GET", "/tokens/search")?.route.path, "/tokens/search");
  // Literals are compared as sent, so an escaped spelling belongs to the parameter row.
  const escaped = agreed("GET", "/tokens/%73earch");
  assert.equal(escaped?.route.path, "/tokens/:mint");
  assert.deepEqual(escaped.params, { mint: "search" });
});

test("unknown paths and methods match nothing", () => {
  const deep = "/tokens" + "/synthetic".repeat(5_000);
  const paths = ["/nope", "/nope/synthetic", "/TOKENS/synthetic", "/tokens\\search", "/%74okens/synthetic", "/.", "/..",
    "/__proto__", "/constructor", "/length", "/0", "/-1", deep];
  for (const path of paths) {
    for (const method of METHODS) assert.equal(agreed(method, path), null, path.slice(0, 80));
  }
  // The type forbids these, but an untyped caller can send them. Inherited names must not resolve.
  for (const method of ["", "get", "HEAD", "PUT", "DELETE", "OPTIONS", "__proto__", "constructor", "toString"]) {
    for (const path of ["", "/", "/health", "/tokens/search", "/tokens/synthetic", deep]) {
      assert.equal(agreed(method as Method, path), null, method + " " + path.slice(0, 80));
    }
  }
  for (const path of [undefined, null, 7]) {
    for (const matcher of [originalMatchRoute, matchRoute]) {
      assert.throws(() => matcher("GET", path as unknown as string), TypeError);
    }
  }
});

test("generated targets match exactly as before", () => {
  const literals = [...new Set(ROUTES.flatMap((route) => segments(route.path)))];
  const segment = fc.oneof(
    fc.constantFrom(...literals),
    fc.constantFrom(...MALFORMED, "", "synthetic", "%2F", "%73earch", ":mint", "__proto__"),
    fc.string({ maxLength: 8 }),
  );
  // One literal in twenty is replaced. Most targets sit on a real row and the rest right beside one.
  const nearby = fc.constantFrom(...ROUTES).chain((route) => fc.tuple(
    fc.oneof({ weight: 9, arbitrary: fc.constant(route.method) }, { weight: 1, arbitrary: fc.constantFrom(...METHODS) }),
    fc.tuple(...segments(route.path).map((part) => part.startsWith(":") ? segment
      : fc.oneof({ weight: 19, arbitrary: fc.constant(part) }, { weight: 1, arbitrary: segment })))));
  const anywhere = fc.tuple(fc.constantFrom(...METHODS), fc.array(segment, { maxLength: 9 }));
  let matched = 0;
  let missed = 0;
  let flagged = 0;
  fc.assert(fc.property(fc.oneof(nearby, anywhere), fc.constantFrom("/", "//"), fc.constantFrom("", "/"),
    ([method, parts], slash, end) => {
      const match = agreed(method, slash + parts.join(slash) + end);
      if (match === null) missed += 1; else matched += 1;
      if (match?.invalidParams) flagged += 1;
    }), { seed: 1802, numRuns: 2_000 });
  assert.ok(matched > 200 && missed > 200 && flagged > 100, JSON.stringify({ matched, missed, flagged }));
});

test("matching reads nothing from the declared table", () => {
  const targets = ROUTES.map((route) => [route.method, target(route.path, (name) => "synthetic-" + name)] as const);
  const declared = ROUTES.map(({ method, path }) => ({ method, path }));
  let reads = 0;
  const readsOf = (matcher: typeof matchRoute) => {
    reads = 0;
    for (const [method, path] of targets) assert.notEqual(matcher(method, path), null, path);
    matcher("GET", "/nope");
    return reads;
  };
  try {
    ROUTES.forEach((route, at) => {
      for (const key of ["method", "path"] as const satisfies ReadonlyArray<keyof RouteDef>) {
        Object.defineProperty(route, key, { configurable: true, enumerable: true, get: () => { reads += 1; return declared[at]![key]; } });
      }
    });
    // The control: the original reads every row again for every request, so the probe does count.
    assert.ok(readsOf(originalMatchRoute) >= ROUTES.length * targets.length);
    assert.equal(readsOf(matchRoute), 0);
  } finally {
    ROUTES.forEach((route, at) => {
      for (const key of ["method", "path"] as const) {
        Object.defineProperty(route, key, { configurable: true, enumerable: true, writable: true, value: declared[at]![key] });
      }
    });
  }
});

test("a caller that edits its params cannot change a later match", () => {
  const first = matchRoute("GET", "/tokens/synthetic-one");
  assert.ok(first);
  first.params.mint = "changed";
  first.params.extra = "added";
  const second = agreed("GET", "/tokens/synthetic-one");
  assert.deepEqual(second?.params, { mint: "synthetic-one" });
  assert.notEqual(second.params, first.params);
});
