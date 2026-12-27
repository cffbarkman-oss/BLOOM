import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ApiClientError, BarkApiClient, ReadModelError, apiErrorKind, parseBaseUnits, readModelError, schemaProblems,
  type ApiErrorKind, type BaseUnitDomain, type ClientErrorCode, type ReadModelEnvelope, type ReadModelErrorKind, type Schema,
} from "../src/index.js";
import { contracts, schemas } from "../src/generated.js";

// Synthetic values only. Every transport below is an in-process function.

const origin = "http://synthetic.invalid";
const jsonHeaders = { "content-type": "application/json", "cache-control": "no-store" };
const answering = (status: number, body: unknown) =>
  new BarkApiClient(origin, async () => new Response(JSON.stringify(body), { status, headers: jsonHeaders }));
const rejected = (status: number, code: ClientErrorCode, requestId: string | null) => (error: unknown) => {
  assert.ok(error instanceof ApiClientError);
  assert.deepEqual([error.status, error.code, error.requestId], [status, code, requestId]);
  assert.equal(error.message, "Bark API request failed: " + code);
  return true;
};

// `satisfies` turns a new client code into a compile error until this table names its category.
const categories = {
  "bad_request": "bad_request",
  "unauthorized": "unauthorized",
  "not_found": "not_found",
  "rate_limited": "rate_limited",
  "invalid_cursor": "invalid_cursor",
  "upstream_unavailable": "unavailable",
  "not_implemented": "not_implemented",
  "mode-mismatch": "mode-mismatch",
  "identity-mismatch": "identity-mismatch",
  "secret-fields-forbidden": "secret-fields-forbidden",
  "frontier-pending": "frontier-pending",
  "compliance-pending": "compliance-pending",
  "idempotency-conflict": "idempotency-conflict",
  "reconciliation-required": "reconciliation-required",
  "internal": "internal",
  "invalid-response": "invalid-response",
  "transport-failure": "unavailable",
} as const satisfies Record<ClientErrorCode, ApiErrorKind>;
const codes = Object.keys(categories) as ClientErrorCode[];
const clientOnlyCodes: readonly string[] = ["invalid-response", "transport-failure"];

test("apiErrorKind maps each client code to one fixed category", () => {
  const declared = schemas.ApiError!.properties!.error!.properties!.code!.enum!;
  assert.deepEqual([...codes].sort(), [...declared, ...clientOnlyCodes].sort());
  for (const code of codes) {
    assert.equal(apiErrorKind(code), categories[code], code);
    assert.equal(apiErrorKind(code), categories[code], "repeat " + code);
    assert.equal(new ApiClientError(500, code, null).kind, categories[code], code);
  }
  // Only the two outage codes collapse into the availability category.
  assert.deepEqual(codes.filter(code => apiErrorKind(code) === "unavailable"), ["upstream_unavailable", "transport-failure"]);
});

test("apiErrorKind never promotes an unknown code to the outage category", () => {
  // Current behaviour: the helper passes an undeclared code through unchanged.
  // The union type and the wire schema are what keep such a code out at runtime.
  for (const code of ["", "synthetic-new-code", "UPSTREAM_UNAVAILABLE", "upstream-unavailable", "transport_failure",
    "upstream_unavailable ", "unavailable-ish"]) {
    assert.equal(apiErrorKind(code as ClientErrorCode), code, JSON.stringify(code));
  }
});

test("every declared wire code reaches the caller with its category", async () => {
  for (const code of codes.filter(value => !clientOnlyCodes.includes(value))) {
    const client = answering(500, { error: { code, message: "synthetic detail", requestId: "synthetic-id" } });
    await assert.rejects(client.request("GET /health", {}), (error: unknown) => {
      rejected(500, code, "synthetic-id")(error);
      assert.equal((error as ApiClientError).kind, categories[code], code);
      return true;
    });
  }
});

test("a server cannot send unknown or client-only error codes", async () => {
  for (const code of [...clientOnlyCodes, "synthetic-new-code", "Internal", "", null, 500]) {
    const client = answering(500, { error: { code, message: "synthetic detail", requestId: "synthetic-id" } });
    await assert.rejects(client.request("GET /health", {}), rejected(500, "invalid-response", null), JSON.stringify(code));
  }
});

const states = ["loading", "empty", "partial", "stale", "blocked", "error", "frontier-pending", "observed"] as const;
const freshnessValues = ["not-established", "stale"] as const;
const viewOf = (state: string, freshness: string, data: unknown) => ({
  screen: "R1-01", mode: "demo", synthetic: true, state, freshness, action: "blocked", data,
}) as unknown as ReadModelEnvelope;
/** The expected issue for a view that has data and no stale marker. */
const presentKinds: Record<typeof states[number], ReadModelErrorKind | null> = {
  "loading": "unavailable",
  "empty": null,
  "partial": "partial",
  "stale": "stale",
  "blocked": "unavailable",
  "error": "unavailable",
  "frontier-pending": "unavailable",
  "observed": null,
};

test("the state matrix covers each state and freshness that every view contract declares", () => {
  const outputs = Object.entries(contracts).filter(([operation]) => /^GET \/v1\/views\/r[12]\//.test(operation))
    .map(([operation, contract]) => [operation, schemas[contract.output!.$ref!.replace("#/components/schemas/", "")]!] as const);
  assert.ok(outputs.length >= 21);
  for (const [operation, schema] of outputs) {
    assert.deepEqual(schema.properties!.state!.enum, states, operation);
    assert.deepEqual(schema.properties!.freshness!.enum, freshnessValues, operation);
    for (const field of ["state", "freshness", "data"]) assert.ok(schema.required!.includes(field), operation);
  }
});

test("readModelError ranks stale first, then missing data, then the state", () => {
  for (const state of states) {
    for (const freshness of freshnessValues) {
      for (const data of [{}, null]) {
        const view = viewOf(state, freshness, data);
        const before = structuredClone(view);
        const expected = freshness === "stale" || state === "stale" ? "stale" : data === null ? "unavailable" : presentKinds[state];
        const issue = readModelError(view);
        const label = [state, freshness, data === null ? "null" : "data"].join(" ");
        assert.deepEqual(view, before, label);
        if (expected === null) {
          assert.equal(issue, null, label);
          continue;
        }
        assert.ok(issue instanceof ReadModelError && issue instanceof Error, label);
        assert.deepEqual([issue.name, issue.kind, issue.message], ["ReadModelError", expected, "Bark read model: " + expected], label);
        assert.equal(issue.view, view, label);
        // Classification keeps the supplied evidence: same object, unchanged content, still synthetic and blocked.
        assert.deepEqual(issue.view, before, label);
        assert.equal(issue.view.synthetic, true, label);
        assert.equal(issue.view.action, "blocked", label);
        assert.notEqual(readModelError(view), issue, label);
      }
    }
  }
});

test("readModelError treats an undeclared state as unavailable", () => {
  for (const state of ["", "ready", "OBSERVED", "Empty", "partial ", "synthetic-new-state", "toString", "__proto__"]) {
    assert.equal(readModelError(viewOf(state, "not-established", {}))?.kind, "unavailable", JSON.stringify(state));
  }
  // Only null and undefined mean missing data. A falsy recorded value is still data.
  for (const data of [0, false, ""]) assert.equal(readModelError(viewOf("observed", "not-established", data)), null);
  // The helper fails closed on these two shapes without relying on the wire schema.
  for (const view of [viewOf("observed", "not-established", undefined), viewOf("observed", "synthetic-fresh", {})]) {
    const issue = readModelError(view);
    assert.ok(issue instanceof ReadModelError);
    assert.equal(issue.kind, "unavailable");
    assert.equal(issue.view, view);
  }
});

test("the client refuses undeclared view shapes before readModelError can see them", async () => {
  const operation = "GET /v1/views/r1/discovery";
  const input = { query: { mode: "demo", commitment: "confirmed" } } as const;
  const valid = viewOf("observed", "not-established", null);
  assert.deepEqual(schemaProblems(contracts[operation].output!, valid, schemas), []);
  const received = await answering(200, valid).request(operation, input);
  assert.equal(readModelError(received)?.kind, "unavailable");
  // JSON serialization drops an undefined data field, which models a view omitting the key.
  for (const broken of [viewOf("observed", "not-established", undefined), viewOf("ready", "not-established", null),
    viewOf("observed", "fresh", null), { ...valid, action: "allowed" }, { ...valid, extra: true }]) {
    await assert.rejects(answering(200, broken).request(operation, input), rejected(200, "invalid-response", null));
  }
});

test("schemaProblems accepts exactly the values of each primitive type", () => {
  const samples: readonly (readonly [string, unknown])[] = [
    ["null", null], ["undefined", undefined], ["true", true], ["zero", 0], ["negative-zero", -0], ["fraction", 1.5],
    ["max-safe", Number.MAX_SAFE_INTEGER], ["min-safe", Number.MIN_SAFE_INTEGER], ["unsafe", 2 ** 53], ["nan", Number.NaN],
    ["infinity", Number.POSITIVE_INFINITY], ["negative-infinity", Number.NEGATIVE_INFINITY], ["empty-string", ""],
    ["digit-string", "1"], ["bigint", 1n], ["array", []], ["object", {}], ["boxed-number", new Number(1)],
    ["boxed-string", new String("a")], ["date", new Date(0)], ["function", () => 0],
  ];
  const rows: readonly (readonly [string, string, readonly string[]])[] = [
    ["string", "expected string", ["empty-string", "digit-string"]],
    ["integer", "expected finite integer", ["zero", "negative-zero", "max-safe", "min-safe"]],
    ["number", "expected finite number", ["zero", "negative-zero", "fraction", "max-safe", "min-safe", "unsafe"]],
    ["boolean", "expected boolean", ["true"]],
    ["null", "expected null", ["null"]],
    ["object", "expected plain object", ["object"]],
    ["array", "expected array", ["array"]],
  ];
  for (const [type, message, accepted] of rows) {
    for (const [label, value] of samples) {
      assert.deepEqual(schemaProblems({ type }, value, {}), accepted.includes(label) ? [] : ["$: " + message], type + " " + label);
    }
  }
});

test("schemaProblems reports the first missing required field by its declared name", () => {
  const schema: Schema = { type: "object", required: ["units", "decimals"], additionalProperties: false,
    properties: { units: { type: "string" }, decimals: { type: "integer" } } };
  assert.deepEqual(schemaProblems(schema, {}, {}), ["$: missing required units"]);
  assert.deepEqual(schemaProblems(schema, { units: "1" }, {}), ["$: missing required decimals"]);
  // Validation stops at the missing field before judging the other values.
  assert.deepEqual(schemaProblems(schema, { units: 1 }, {}), ["$: missing required decimals"]);
  // A present key holding undefined is a type failure, not a missing field.
  assert.deepEqual(schemaProblems(schema, { units: undefined, decimals: 0 }, {}), ["$.units: expected string"]);
  // Inherited names never satisfy a requirement.
  assert.deepEqual(schemaProblems({ type: "object", required: ["toString"] }, {}, {}), ["$: missing required toString"]);
  assert.deepEqual(schemaProblems(schema, { units: "1", decimals: 0 }, {}), []);
});

test("schemaProblems collects nested violations with their paths", () => {
  const registry: Record<string, Schema> = {
    Amount: { type: "object", required: ["units"], additionalProperties: false,
      properties: { units: { type: "string", pattern: "^(0|[1-9][0-9]*)$" } } },
  };
  const amount: Schema = { $ref: "#/components/schemas/Amount" };
  const schema: Schema = { type: "object", properties: {
    items: { type: "array", items: amount },
    totals: { type: "object", additionalProperties: amount },
  } };
  const value = {
    items: [{ units: "1" }, { units: "01" }, {}, { units: 5 }],
    totals: { "synthetic-asset": { units: "-1" }, other: null },
  };
  assert.deepEqual(schemaProblems(schema, value, registry), [
    "$.items[1].units: string pattern mismatch",
    "$.items[2]: missing required units",
    "$.items[3].units: expected string",
    "$.totals.*.units: string pattern mismatch",
    "$.totals.*: expected plain object",
  ]);
});

test("schemaProblems never echoes unknown keys or rejected values", () => {
  const closed: Schema = { type: "object", additionalProperties: false, properties: { a: { type: "string" } } };
  const marker = "synthetic-private-marker";
  const value: unknown = JSON.parse('{"' + marker + '":"' + marker + '","__proto__":1,"constructor":2,"a":"ok"}');
  const problems = schemaProblems(closed, value, {});
  assert.deepEqual(problems, ["$: unexpected property", "$: unexpected property", "$: unexpected property"]);
  for (const schema of [{ type: "integer" }, { const: "a" }, { enum: ["a"] }, { type: "string", pattern: "^a$" }]) {
    const found = schemaProblems(schema, marker, {});
    assert.equal(found.length, 1);
    assert.ok(!found[0]!.includes(marker));
  }
  // An open object keeps undeclared keys without judging them.
  assert.deepEqual(schemaProblems({ type: "object", properties: {} }, { [marker]: 1n }, {}), []);
});

test("schemaProblems rejects disguised objects and arrays without running their getters", () => {
  let reads = 0;
  const getter = Object.defineProperty({}, "a", { enumerable: true, get: () => ++reads });
  const hidden = Object.defineProperty({}, "a", { enumerable: false, value: 1 });
  for (const value of [getter, hidden, { [Symbol.for("synthetic")]: 1 }, Object.create({ a: 1 }) as unknown, new Map()]) {
    assert.deepEqual(schemaProblems({ type: "object" }, value, {}), ["$: expected plain object"]);
  }
  const sparse = [1, 2];
  delete sparse[0];
  const trap = Object.defineProperty([0], "0", { enumerable: true, get: () => ++reads });
  for (const value of [sparse, Object.assign([1], { extra: 2 }), trap, new Array(1)]) {
    assert.deepEqual(schemaProblems({ type: "array", items: { type: "integer" } }, value, {}), ["$: expected dense array"]);
  }
  class Subclass extends Array<number> {}
  assert.deepEqual(schemaProblems({ type: "array" }, Subclass.of(1), {}), ["$: expected array"]);
  assert.equal(reads, 0);
});

test("schemaProblems enforces inclusive bounds and code point lengths", () => {
  const text: Schema = { type: "string", minLength: 2, maxLength: 3 };
  for (const value of ["ab", "abc", "\u{1F436}\u{1F436}", "\u{1F436}\u{1F436}\u{1F436}"]) assert.deepEqual(schemaProblems(text, value, {}), []);
  assert.deepEqual(schemaProblems(text, "\u{1F436}", {}), ["$: string too short"]);
  assert.deepEqual(schemaProblems(text, "abcd", {}), ["$: string too long"]);
  const range: Schema = { type: "integer", minimum: -2, maximum: 500 };
  for (const value of [-2, 500]) assert.deepEqual(schemaProblems(range, value, {}), []);
  assert.deepEqual(schemaProblems(range, -3, {}), ["$: below minimum"]);
  assert.deepEqual(schemaProblems(range, 501, {}), ["$: above maximum"]);
  const list: Schema = { type: "array", minItems: 1, maxItems: 2, uniqueItems: true };
  for (const value of [["a"], ["a", "b"], [1, "1"], [null, false]]) assert.deepEqual(schemaProblems(list, value, {}), []);
  assert.deepEqual(schemaProblems(list, [], {}), ["$: array too short"]);
  assert.deepEqual(schemaProblems(list, [1, 2, 3], {}), ["$: array too long"]);
  assert.deepEqual(schemaProblems(list, ["a", "a"], {}), ["$: array entries must be unique"]);
  for (const value of [[{}], [[]], [Number.NaN], [1n], [undefined]]) {
    assert.deepEqual(schemaProblems(list, value, {}), ["$: unsupported unique array item"]);
  }
});

test("schemaProblems matches literals strictly and fails closed on unsupported vocabulary", () => {
  for (const [literal, others] of [[1, ["1", true, 1n]], [null, [undefined, 0, false, "null"]], [false, [0, "", null]]] as const) {
    for (const schema of [{ const: literal }, { enum: [literal] }] as Schema[]) {
      assert.deepEqual(schemaProblems(schema, literal, {}), []);
      for (const other of others) assert.equal(schemaProblems(schema, other, {}).length, 1);
    }
  }
  const overlap: Schema = { oneOf: [{ type: "integer" }, { type: "number" }] };
  assert.deepEqual(schemaProblems(overlap, 1.5, {}), []);
  assert.deepEqual(schemaProblems(overlap, 1, {}), ["$: expected exactly one matching alternative"]);
  assert.deepEqual(schemaProblems(overlap, "1", {}), ["$: expected exactly one matching alternative"]);
  assert.deepEqual(schemaProblems({ anyOf: overlap.oneOf! }, 1, {}), []);
  assert.deepEqual(schemaProblems({ anyOf: overlap.oneOf! }, "1", {}), ["$: expected a matching alternative"]);
  for (const keyword of ["format", "allOf", "not", "nullable", "exclusiveMinimum"]) {
    const schema = { type: "object", properties: { a: { type: "string", [keyword]: true } } } as Schema;
    assert.deepEqual(schemaProblems(schema, { a: "x" }, {}), ["$.a: unsupported schema keyword"], keyword);
  }
  assert.deepEqual(schemaProblems({ type: "bigint" }, 1n, {}), ["$: unsupported schema type"]);
  // A schema without a type places no shape constraint on the value at all.
  assert.deepEqual(schemaProblems({}, 1n, {}), []);
});

/** Returns the exact bigint, or "rejected" for the one documented refusal. Other errors propagate. */
function outcome(units: unknown, domain?: unknown): bigint | "rejected" {
  try {
    return parseBaseUnits(units as string, domain as BaseUnitDomain);
  } catch (error) {
    assert.ok(error instanceof TypeError, String(error));
    assert.equal(error.message, "invalid decimal base units");
    return "rejected";
  }
}
const domains = ["signed", "unsigned", "positive"] as const;
const rejectedEverywhere = [
  "", " ", "-", "+", " 1", "1 ", "\t1", "1\t", "\n1", "1\n", "1\r", "1\r\n", "\n1\n", "1\nabc", "abc\n1", "1 000",
  "\u00a01", "1\u00a0", "\ufeff1", "1\u2028", "1\u2029", "1\u200b", "1\u0000",
  "1.0", "1.5", "0.1", ".5", "5.", "1,5", "1,000", "1_000",
  "1e3", "1E3", "1e+3", "1e-3", "1e400", "1n", "0x1", "0b1", "0o1", "NaN", "Infinity", "-Infinity",
  "00", "01", "001", "-00", "-01", "+0", "+1", "--1", "- 1", "1-", "\u2212" + "1", "\uff11", "\u0661",
];

test("parseBaseUnits gives each domain exactly its canonical strings", () => {
  const rows: readonly (readonly [string, bigint | "rejected", bigint | "rejected", bigint | "rejected"])[] = [
    ["0", 0n, 0n, "rejected"],
    ["-0", "rejected", "rejected", "rejected"],
    ["1", 1n, 1n, 1n],
    ["-1", -1n, "rejected", "rejected"],
    ["10", 10n, 10n, 10n],
    ["-10", -10n, "rejected", "rejected"],
  ];
  for (const [units, ...expected] of rows) {
    domains.forEach((domain, index) => assert.equal(outcome(units, domain), expected[index], units + " " + domain));
    assert.equal(outcome(units), expected[0], units + " default");
  }
});

test("parseBaseUnits rejects whitespace, fractions, exponents and foreign digits in every domain", () => {
  for (const units of rejectedEverywhere) {
    for (const domain of domains) assert.equal(outcome(units, domain), "rejected", JSON.stringify(units) + " " + domain);
  }
});

test("parseBaseUnits stays exact beyond Number, u64 and u128 widths", () => {
  // Current behaviour: the parser has no width bound, so nothing overflows or saturates.
  // A caller that needs u64 or u128 limits must check the returned bigint.
  for (const power of [53n, 63n, 64n, 127n, 128n, 256n, 4096n]) {
    for (const value of [2n ** power - 1n, 2n ** power, 2n ** power + 1n]) {
      for (const domain of domains) assert.equal(outcome(value.toString(), domain), value);
      assert.equal(outcome((-value).toString(), "signed"), -value);
    }
  }
  assert.equal(outcome("1" + "0".repeat(1000)), 10n ** 1000n);
});

test("parseBaseUnits refuses non-strings and unknown domains without coercion", () => {
  let coercions = 0;
  const sneaky = { toString: () => { coercions++; return "1"; }, valueOf: () => { coercions++; return "1"; } };
  for (const units of [1, 0, 1n, true, null, undefined, ["1"], new String("1"), sneaky, Symbol.for("synthetic")]) {
    for (const domain of domains) assert.equal(outcome(units, domain), "rejected");
  }
  assert.equal(coercions, 0);
  for (const domain of ["", "Signed", "integer", "toString", "constructor", "__proto__", "hasOwnProperty", null, 0]) {
    assert.equal(outcome("1", domain), "rejected", String(domain));
  }
});

test("parseBaseUnits agrees with the integer patterns of the wire schema", () => {
  const wirePatterns: Record<BaseUnitDomain, string> = {
    signed: "^-?(0|[1-9][0-9]*)$",
    unsigned: "^(0|[1-9][0-9]*)$",
    positive: "^[1-9][0-9]*$",
  };
  const generated = JSON.stringify([schemas, contracts]);
  const corpus = [...rejectedEverywhere, "0", "-0", "1", "-1", "10", "-10", "18446744073709551616"];
  for (const domain of domains) {
    assert.ok(generated.includes(JSON.stringify(wirePatterns[domain])), domain + " pattern is still declared");
    for (const units of corpus) {
      const onWire = schemaProblems({ type: "string", pattern: wirePatterns[domain] }, units, {}).length === 0;
      // One difference: the signed wire pattern admits "-0" and the parser refuses it.
      const wireOnly = domain === "signed" && units === "-0";
      if (wireOnly) assert.equal(onWire, true, "the signed wire pattern admits negative zero");
      assert.equal(outcome(units, domain) !== "rejected", onWire && !wireOnly, JSON.stringify(units) + " " + domain);
    }
  }
});
