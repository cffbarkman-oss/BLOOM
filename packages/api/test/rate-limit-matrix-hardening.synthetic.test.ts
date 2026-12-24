import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { mapRequestError, type RequestFailureCode } from "../src/http.js";
import { LIMIT_POLICY_V1 } from "../src/limit-policy.js";
import {
  evaluateRouteLimitMatrix, routeLimitCatalog, type RouteLimitPolicy, type RouteLimitScenario,
} from "../src/rate-limit-matrix.js";
import type { RateLimit, RouteDef } from "../src/routes.js";

// Synthetic and offline: fixed clock values and seeds, with no network or keys.
const T0 = 1_800_000_000;
const RESET = T0 + 60;

function scenario(method: string, path: string, used = 0, extra: Partial<RouteLimitScenario> = {}): RouteLimitScenario {
  return { method, path, used, resetAt: RESET, now: T0, requestId: "req-synthetic", ...extra };
}

const budget = (max: number, windowSeconds = 60): RateLimit => ({ windowSeconds, max });

/** A small valid candidate policy. Each call builds new, unfrozen objects. */
function candidate(extra: Partial<RouteLimitPolicy> = {}): RouteLimitPolicy {
  return {
    global: budget(100), unmatched: budget(10), preflight: budget(10),
    routes: { "GET /synthetic/:id": budget(3), "POST /synthetic": budget(2) },
    ...extra,
  };
}

/** Values that are no budget at all, each with its required error class. */
const BAD_BUDGET_NUMBERS: ReadonlyArray<readonly [unknown, ErrorConstructor]> = [
  [Number.NaN, RangeError], [Number.POSITIVE_INFINITY, RangeError], [Number.NEGATIVE_INFINITY, RangeError],
  [0, RangeError], [-0, RangeError], [-1, RangeError], [59.5, RangeError], [Number.MIN_VALUE, RangeError],
  [2 ** 53, RangeError], ["60", TypeError], [60n, TypeError], [null, TypeError], [undefined, TypeError],
  [{ valueOf: () => 60 }, TypeError],
];

function refusal(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Error);
    return error;
  }
  return assert.fail("expected a refusal");
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((item, at) => permutations(items.filter((_, other) => other !== at)).map(rest => [item, ...rest]));
}

test("every budget slot of a policy refuses a number that is not a positive safe integer", () => {
  const slots: ReadonlyArray<readonly [string, (bad: RateLimit) => RouteLimitPolicy]> = [
    ["global", bad => candidate({ global: bad })],
    ["unmatched", bad => candidate({ unmatched: bad })],
    ["preflight", bad => candidate({ preflight: bad })],
    ["GET /synthetic/:id", bad => candidate({ routes: { "GET /synthetic/:id": bad } })],
  ];
  // The faulty budget must be refused whether a scenario uses it, uses another one, or none exists.
  const batches = [[], [scenario("GET", "/synthetic/:id")], [scenario("GET", "/nope")]];
  for (const [name, build] of slots) {
    for (const field of ["max", "windowSeconds"] as const) {
      for (const [value, kind] of BAD_BUDGET_NUMBERS) {
        const bad = { ...budget(5), [field]: value } as RateLimit;
        const wording = kind === TypeError ? "a number" : "a positive safe integer";
        for (const batch of batches) {
          const error = refusal(() => evaluateRouteLimitMatrix(batch, build(bad)));
          assert.equal(error.constructor, kind);
          assert.equal(error.message, `Budget ${field} must be ${wording}: ${name}`);
        }
      }
    }
    for (const missing of [undefined, null, 60] as unknown as RateLimit[]) {
      assert.throws(() => evaluateRouteLimitMatrix([], build(missing)),
        { name: "TypeError", message: "Budget must be an object: " + name });
    }
  }
});

test("the catalog refuses a faulty budget even when route and policy agree on it", () => {
  for (const field of ["max", "windowSeconds"] as const) {
    for (const [value, kind] of BAD_BUDGET_NUMBERS) {
      const rateLimit = { ...budget(5), [field]: value } as RateLimit;
      const route: RouteDef = { method: "GET", path: "/synthetic", auth: "none", rateLimit, description: "synthetic" };
      const error = refusal(() => routeLimitCatalog([route], { "GET /synthetic": rateLimit }));
      assert.equal(error.constructor, kind);
      assert.match(error.message, new RegExp(`^Budget ${field} must be .*: GET /synthetic$`));
    }
  }
});

test("a catalog entry cannot be changed through the caller's budget table", () => {
  const rateLimit = budget(5);
  const route: RouteDef = { method: "GET", path: "/synthetic", auth: "none", rateLimit, description: "synthetic" };
  const catalog = routeLimitCatalog([route], { "GET /synthetic": rateLimit });
  Object.assign(rateLimit, { max: Number.POSITIVE_INFINITY });
  assert.deepEqual(catalog[0]!.limit, budget(5));
  assert.ok(Object.isFrozen(catalog[0]!.limit));
});

test("the smallest and largest whole budgets are still judged exactly", () => {
  const smallest = candidate({ routes: { "GET /synthetic": budget(1, 1) } });
  const [open, spent] = evaluateRouteLimitMatrix([
    scenario("GET", "/synthetic", 0, { resetAt: T0 }), scenario("GET", "/synthetic", 1, { resetAt: T0 + 1 }),
  ], smallest).verdicts;
  assert.deepEqual([open!.status, open!.headers["RateLimit-Remaining"], open!.headers["RateLimit-Reset"]], [200, "0", String(T0 + 1)]);
  assert.deepEqual([spent!.status, spent!.headers["Retry-After"]], [429, "1"]);

  const huge = Number.MAX_SAFE_INTEGER;
  const largest = candidate({ routes: { "GET /synthetic": budget(huge) } });
  const { verdicts } = evaluateRouteLimitMatrix([huge - 1, huge].map(used => scenario("GET", "/synthetic", used)), largest);
  assert.deepEqual(verdicts.map(verdict => verdict.status), [200, 429]);
  assert.equal(verdicts[0]!.headers["RateLimit-Limit"], "9007199254740991");
  assert.equal(verdicts[0]!.headers["RateLimit-Remaining"], "0");
});

test("the fallback is the strictest default budget by rate, never by an inexact comparison", () => {
  const strict = (extra: Partial<RouteLimitPolicy>) => evaluateRouteLimitMatrix([], candidate(extra)).fallback;
  // 10 per 60 s is looser than 9 per 60 s, 100 per 601 s is stricter still, and a tie keeps `unmatched`.
  assert.deepEqual(strict({ preflight: budget(9) }), budget(9));
  assert.deepEqual(strict({ global: budget(100, 601) }), budget(100, 601));
  assert.deepEqual(strict({ preflight: budget(1, 6) }), budget(10));
  assert.throws(() => strict({ global: budget(Number.MAX_SAFE_INTEGER) }),
    { name: "RangeError", message: "Default budgets are too large to compare exactly" });
});

test("two policy keys for the same requests are refused, in either declaration order", () => {
  const rows = [["GET /synthetic/:id", budget(3)], ["GET /synthetic/:other", budget(300)]] as const;
  const message = "Route templates match the same requests: GET /synthetic/:id and GET /synthetic/:other";
  for (const order of permutations(rows)) {
    assert.throws(() => evaluateRouteLimitMatrix([], candidate({ routes: Object.fromEntries(order) })), { message });
  }
});

test("a faulty policy reports the same fault whatever its declaration order", () => {
  const rows = [["GET /b", budget(0)], ["GET /a", budget(Number.NaN)], ["GET /c", budget(-1)]] as const;
  for (const order of permutations(rows)) {
    assert.throws(() => evaluateRouteLimitMatrix([], candidate({ routes: Object.fromEntries(order) })),
      { message: "Budget max must be a positive safe integer: GET /a" });
  }
});

test("a policy with an unusable shape or key is refused", () => {
  for (const policy of [null, 7, "policy"] as unknown as RouteLimitPolicy[]) {
    assert.throws(() => evaluateRouteLimitMatrix([], policy), { name: "TypeError", message: "Route limit policy must be an object" });
  }
  for (const routes of [null, undefined, 7] as unknown as RouteLimitPolicy["routes"][]) {
    assert.throws(() => evaluateRouteLimitMatrix([], candidate({ routes })),
      { name: "TypeError", message: "Route limit policy routes must be an object" });
  }
  for (const key of ["", "/synthetic", "GET", "GET ", "get /synthetic", "GET synthetic", "GET  /synthetic", "GET /a b", "__proto__"]) {
    const routes = Object.fromEntries([[key, budget(3)]]);
    assert.throws(() => evaluateRouteLimitMatrix([], candidate({ routes })), RangeError, JSON.stringify(key));
  }
});

test("a candidate policy is copied, and only its own entries count", () => {
  const routes = Object.assign(Object.create({ "GET /inherited": budget(3) }) as Record<string, RateLimit>, { "GET /own": budget(3) });
  const policy = candidate({ routes });
  const matrix = evaluateRouteLimitMatrix([scenario("GET", "/own", 2), scenario("GET", "/inherited", 2)], policy);
  assert.deepEqual(matrix.verdicts.map(verdict => [verdict.source, verdict.status, verdict.limit.max]), [["route", 200, 3], ["fallback", 404, 10]]);
  Object.assign(routes["GET /own"]!, { max: 1_000_000 });
  Object.assign(policy.unmatched, { max: 1_000_000 });
  assert.deepEqual(matrix.verdicts.map(verdict => verdict.limit.max), [3, 10]);
  assert.deepEqual(matrix.fallback, budget(10));
  assert.ok(matrix.verdicts.every(verdict => Object.isFrozen(verdict.limit)) && Object.isFrozen(matrix.fallback));
});

test("a frozen budget that can still change is copied, not trusted", () => {
  const limitOf: ReadonlyArray<(limit: RateLimit) => Readonly<RateLimit>> = [
    limit => {
      // Three requests are allowed and three are used, so only the checked number refuses this one.
      const verdict = evaluateRouteLimitMatrix([scenario("GET", "/own", 3)], candidate({ routes: { "GET /own": limit } })).verdicts[0]!;
      assert.deepEqual([verdict.status, verdict.headers["RateLimit-Limit"]], [429, "3"]);
      return verdict.limit;
    },
    limit => evaluateRouteLimitMatrix([], candidate({ unmatched: limit })).fallback,
    limit => {
      const route: RouteDef = { method: "GET", path: "/own", auth: "none", rateLimit: budget(3), description: "synthetic" };
      return routeLimitCatalog([route], { "GET /own": limit })[0]!.limit;
    },
  ];
  for (const read of limitOf) {
    for (const field of ["max", "windowSeconds"] as const) {
      const checked = budget(3)[field];
      const hidden = (get: () => number) => Object.defineProperty(budget(3), field, { configurable: true, get });
      let reads = 0;
      const getter = Object.freeze(hidden(() => (reads += 1) === 1 ? checked : Number.POSITIVE_INFINITY));
      assert.deepEqual(read(getter), budget(3));
      assert.equal(reads, 1);

      const parent = budget(3);
      const child = Object.create(parent, Object.getOwnPropertyDescriptors(budget(3))) as Partial<RateLimit>;
      delete child[field];
      const inherited = read(Object.freeze(child) as RateLimit);
      Object.assign(parent, { [field]: Number.POSITIVE_INFINITY });
      assert.deepEqual(inherited, budget(3));

      // The first read turns the getter into a larger plain value and freezes the object around it.
      const settling = hidden(() => {
        Object.freeze(Object.defineProperty(settling, field, { value: 1_000_000 }));
        return checked;
      });
      assert.deepEqual(read(settling), budget(3));
    }
    const constant = Object.freeze(budget(3));
    assert.equal(read(constant), constant);
  }
});

test("the shipped policy is the default and passes the same checks when copied", () => {
  const batch = [scenario("GET", "/trades", 7), scenario("GET", "/nope"), scenario("get", "/trades")];
  const shipped = evaluateRouteLimitMatrix(batch);
  assert.equal(shipped.fallback, LIMIT_POLICY_V1.unmatched);
  assert.equal(shipped.verdicts[0]!.limit, LIMIT_POLICY_V1.routes["GET /trades"]);
  assert.deepEqual(evaluateRouteLimitMatrix(batch, structuredClone(LIMIT_POLICY_V1)), shipped);
});

test("every scenario number refuses every malformed value at its own position", () => {
  const bad: ReadonlyArray<readonly [unknown, ErrorConstructor]> = [
    [Number.NaN, RangeError], [Number.POSITIVE_INFINITY, RangeError], [Number.NEGATIVE_INFINITY, RangeError],
    [-1, RangeError], [0.5, RangeError], [2 ** 53, RangeError],
    ["0", TypeError], [0n, TypeError], [null, TypeError], [undefined, TypeError],
  ];
  // An unknown and a malformed template take the fallback path, which must be just as strict.
  for (const [method, path] of [["GET", "/trades"], ["GET", "/nope"], ["get", "/trades"]] as const) {
    for (const field of ["used", "resetAt", "now"] as const) {
      for (const [value, kind] of bad) {
        const input = { ...scenario(method, path), [field]: value } as RouteLimitScenario;
        const error = refusal(() => evaluateRouteLimitMatrix([scenario("GET", "/trades"), input]));
        assert.equal(error.constructor, kind);
        assert.equal(error.message, `Scenario 1 ${field} must be a ${kind === TypeError ? "number" : "non-negative safe integer"}`);
      }
    }
  }
});

test("canonical order is by key, then time and usage, with malformed templates last", () => {
  // Neighbours differ in one ordering field each, and every verdict but the last two is distinct.
  const expected = [
    scenario("GET", "/nope", 0, { requestId: "B" }),
    scenario("GET", "/nope", 0, { requestId: "a" }),
    // 9 sorts before 10: usage is compared as a number, not as text.
    scenario("GET", "/trades", 9),
    scenario("GET", "/trades", 10),
    scenario("GET", "/trades", 10, { failure: "bad_request" }),
    scenario("GET", "/trades", 10, { failure: "internal" }),
    scenario("GET", "/trades", 0, { resetAt: RESET + 1 }),
    scenario("GET", "/trades", 120, { now: T0 + 1 }),
    scenario("POST", "/orders", 20),
    scenario("", "/trades"),
    scenario("GET", "/a b"),
  ];
  const canonical = expected.map(input => evaluateRouteLimitMatrix([input]).verdicts[0]!);
  assert.deepEqual(canonical.map(verdict => verdict.status), [404, 404, 200, 200, 400, 500, 200, 429, 429, 400, 400]);
  assert.equal(new Set(canonical.map(verdict => JSON.stringify(verdict))).size, expected.length - 1);
  // Every pair in both input orders proves the comparison; every rotation proves whole batches.
  expected.forEach((later, high) => expected.slice(0, high).forEach((earlier, low) => {
    const wanted = [canonical[low], canonical[high]];
    assert.deepEqual(evaluateRouteLimitMatrix([earlier, later]).ordered, wanted, `${low} ${high}`);
    assert.deepEqual(evaluateRouteLimitMatrix([later, earlier]).ordered, wanted, `${high} ${low}`);
  }));
  expected.forEach((_, at) => {
    const rotated = [...expected.slice(at), ...expected.slice(0, at)];
    for (const input of [rotated, [...rotated].reverse()]) {
      const matrix = evaluateRouteLimitMatrix(input);
      assert.deepEqual(matrix.ordered, canonical);
      assert.deepEqual(matrix.duplicates, [{ key: "GET /nope", count: 2 }, { key: "GET /trades", count: 6 }]);
    }
  });
});

const anyScenario: fc.Arbitrary<RouteLimitScenario> = fc.record({
  method: fc.constantFrom("GET", "POST", "get", "G T"),
  path: fc.constantFrom("/trades", "/orders", "/nope", "/__proto__", "orders", "/a b"),
  used: fc.constantFrom(0, 19, 20, 119, 120, Number.MAX_SAFE_INTEGER),
  resetAt: fc.constantFrom(0, T0, RESET),
  now: fc.constantFrom(T0, T0 + 9, RESET),
  requestId: fc.constantFrom("req-1", "req-2"),
  failure: fc.constantFrom<RequestFailureCode[]>("bad_request", "internal"),
}, { requiredKeys: ["method", "path", "used", "resetAt", "now", "requestId"] });

test("input order changes only the input-aligned list, even with repeats", () => {
  const batches = fc.array(anyScenario, { maxLength: 24 })
    .chain(batch => fc.tuple(fc.constant(batch), fc.shuffledSubarray(batch, { minLength: batch.length })));
  fc.assert(fc.property(batches, ([batch, shuffled]) => {
    const first = evaluateRouteLimitMatrix(batch);
    const second = evaluateRouteLimitMatrix(shuffled);
    assert.equal(JSON.stringify(second.ordered), JSON.stringify(first.ordered));
    assert.deepEqual(second.duplicates, first.duplicates);
    // `ordered` holds exactly the verdict objects of `verdicts`: nothing lost, merged or invented.
    assert.equal(first.ordered.length, batch.length);
    assert.deepEqual(new Set(first.ordered), new Set(first.verdicts));
    batch.forEach((input, at) => assert.deepEqual(first.verdicts[at], evaluateRouteLimitMatrix([input]).verdicts[0]));
    // An independent count of the keys must give the same report.
    const counts = new Map<string, number>();
    for (const { key } of first.verdicts) if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1);
    const repeated = [...counts].filter(([, count]) => count > 1).map(([key, count]) => ({ key, count }));
    assert.deepEqual(first.duplicates, repeated.sort((a, b) => a.key < b.key ? -1 : 1));
  }), { seed: 171212, numRuns: 400 });
});

test("a repeated route keeps every verdict, and only real keys are reported as repeated", () => {
  const { verdicts, ordered, duplicates } = evaluateRouteLimitMatrix([
    scenario("POST", "/orders", 20), scenario("get", "/trades"), scenario("GET", "/nope"),
    scenario("POST", "/orders", 0), scenario("get", "/trades"), scenario("GET", "/nope"), scenario("GET", "/trades"),
  ]);
  // A later admitted row must not replace the refused one, or the reverse.
  assert.deepEqual(verdicts.map(verdict => verdict.status), [429, 400, 404, 200, 400, 404, 200]);
  assert.deepEqual(ordered.map(verdict => verdict.status), [404, 404, 200, 200, 429, 400, 400]);
  assert.deepEqual(duplicates, [{ key: "GET /nope", count: 2 }, { key: "POST /orders", count: 2 }]);
  assert.deepEqual(evaluateRouteLimitMatrix([scenario("GET", "/trades")]).duplicates, []);
  assert.deepEqual(evaluateRouteLimitMatrix([]), { fallback: LIMIT_POLICY_V1.unmatched, verdicts: [], ordered: [], duplicates: [] });
});

test("caller arrays and scenarios are never changed", () => {
  const input = [scenario("POST", "/orders", 20), scenario("get", "/orders"), scenario("GET", "/trades")];
  const members = [...input];
  const copy = structuredClone(input);
  const loose = evaluateRouteLimitMatrix(input);
  assert.deepEqual(input, copy);
  assert.ok(input.every((row, at) => row === members[at] && !Object.isFrozen(row)) && !Object.isFrozen(input));
  // The canonical order differs from this input, so an in-place sort would throw on the frozen one.
  assert.notDeepEqual(loose.ordered, loose.verdicts);
  assert.deepEqual(evaluateRouteLimitMatrix(Object.freeze(input.map(row => Object.freeze(row)))), loose);
});

test("the result is frozen down to its error bodies", () => {
  const matrix = evaluateRouteLimitMatrix([scenario("GET", "/nope"), scenario("GET", "/nope", 0, { failure: "internal" })]);
  for (const part of [matrix, matrix.verdicts, matrix.ordered, matrix.duplicates, matrix.duplicates[0]]) assert.ok(Object.isFrozen(part));
  for (const { body } of matrix.verdicts) assert.ok(Object.isFrozen(body) && Object.isFrozen(body!.error));
  // Freezing a verdict's body must not reach the shared request-failure table.
  assert.equal(Object.isFrozen(mapRequestError("internal", "req").body), false);
});

test("a hole in the scenario array is refused, not skipped", () => {
  const holed = [scenario("GET", "/trades"), scenario("GET", "/trades")];
  delete holed[1];
  assert.throws(() => evaluateRouteLimitMatrix(holed), { name: "TypeError", message: "Scenario 1 must be an object" });
  assert.throws(() => evaluateRouteLimitMatrix(new Array<RouteLimitScenario>(2)), { message: "Scenario 0 must be an object" });
});

test("a field that changes between reads is judged on the value that was checked", () => {
  const reads: string[] = [];
  const honest = scenario("GET", "/trades", 120, { failure: "internal" });
  const shifty = {} as RouteLimitScenario;
  for (const [field, value] of Object.entries(honest)) {
    Object.defineProperty(shifty, field, {
      enumerable: true,
      get: () => {
        reads.push(field);
        return reads.filter(read => read === field).length === 1 ? value : Number.NaN;
      },
    });
  }
  const { verdicts } = evaluateRouteLimitMatrix([shifty]);
  assert.deepEqual(reads.sort(), Object.keys(honest).sort());
  assert.deepEqual(verdicts, evaluateRouteLimitMatrix([honest]).verdicts);
  assert.equal(verdicts[0]!.status, 429);
});
