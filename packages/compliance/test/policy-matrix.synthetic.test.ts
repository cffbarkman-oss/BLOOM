import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { alphaEligibility } from "../src/alpha-eligibility.js";
import { evaluate } from "../src/evaluate.js";
import { exactRecord, isLoadedMatrix, loadEligibilityMatrix, syntheticRef } from "../src/policy.js";

// Every scope, approval, digest and clock here is fictitious. Nothing here approves a policy.
// Three older suites already pin the ordinary refusals.
// This suite targets policy.ts and the hostile inputs they miss.

type Fields = Record<string, unknown>;

const HASH = "ab".repeat(32);
const SCHEMA = "invalid synthetic matrix schema";
const UNAPPROVED = "matrix-unapproved";
const INTEGER = "invalid canonical matrix integer";
const INTERVAL = "invalid matrix interval or generation";
const ROW_ARRAY = "invalid matrix row array";
const ROW = "invalid synthetic matrix row";
const DUPLICATE = "duplicate matrix scope";
const LOADED = "loaded";

function row(overrides: Fields = {}): Fields {
  return {
    service: "synthetic-service-a", country: "synthetic-territory-a", ageTier: "synthetic-tier-a",
    verificationLevel: "synthetic-check-a", disposition: "permit", ...overrides,
  };
}

function approval(overrides: Fields = {}): Fields {
  return { approvedBy: "counsel", documentHash: HASH, ownerApprovalRef: "synthetic-owner-ref", ...overrides };
}

function wire(overrides: Fields = {}): Fields {
  return {
    schemaVersion: 1, id: "synthetic-policy-matrix", synthetic: true, generation: "3",
    effectiveAt: "100", expiresAt: "200", sourceDocumentHash: HASH, approval: approval(),
    rows: [row()], ...overrides,
  };
}

function person(overrides: Fields = {}): Fields {
  const { disposition: _disposition, ...scope } = row();
  return { synthetic: true, deployment: "synthetic", ...scope, ...overrides };
}

/** The refusal message, or LOADED when the loader returns and remembers a matrix. */
function outcome(input: unknown): string {
  try {
    return isLoadedMatrix(loadEligibilityMatrix(input)) ? LOADED : "returned but not remembered";
  } catch (error) {
    return error instanceof Error ? error.message : "threw a non-error";
  }
}

/** Places one part at each wire level. Each level has its own refusal message. */
const LEVELS: readonly [string, (part: unknown) => unknown, () => Fields | unknown[], string][] = [
  ["matrix", part => part, () => wire(), SCHEMA],
  ["approval", part => wire({ approval: part }), () => approval(), UNAPPROVED],
  ["rows", part => wire({ rows: part }), () => [row()], SCHEMA],
  // The bad row comes second, so a good first row cannot carry it through.
  ["row", part => wire({ rows: [row({ country: "synthetic-territory-b" }), part] }), () => row(), ROW],
];

/** Every object reachable from `value`, itself included. */
function parts(value: unknown): object[] {
  if (typeof value !== "object" || value === null) return [];
  return [value, ...Reflect.ownKeys(value).flatMap(key => parts(Reflect.get(value, key)))];
}

// ---- exactRecord and syntheticRef ----

test("exactRecord: null, arrays, foreign prototypes and altered key sets are refused", () => {
  const keys = ["a", "b"];
  const fields = { a: 1, b: 2 };
  const over = (prototype: object | null): unknown => Object.assign(Object.create(prototype) as Fields, fields);
  const accepted: [string, unknown][] = [
    ["literal", { ...fields }], ["parsed", JSON.parse('{"b":2,"a":1}')], ["frozen", Object.freeze({ ...fields })],
    ["bare", over(null)], ["bare from another realm", runInNewContext("Object.assign(Object.create(null), { a: 1, b: 2 })")],
  ];
  for (const [label, value] of accepted) assert.equal(exactRecord(value, keys), true, label);

  class Shaped { a = 1; b = 2; }
  const refused: [string, unknown][] = [
    ["null", null], ["undefined", undefined], ["text", "ab"], ["bigint", 1n], ["function", Object.assign(() => 0, fields)],
    ["empty array", []], ["array with the fields", Object.assign([], fields)],
    ["array without a prototype", Object.setPrototypeOf(Object.assign([], fields), null)],
    ["array posing as an object", Object.setPrototypeOf(Object.assign([], fields), Object.prototype)],
    ["class instance", new Shaped()], ["custom prototype", over({})], ["bare intermediate prototype", over(Object.create(null) as object)],
    ["plain object from another realm", runInNewContext("({ a: 1, b: 2 })")],
    ["missing", { a: 1 }], ["extra", { ...fields, c: 3 }], ["renamed", { a: 1, c: 2 }],
    ["symbol extra", { ...fields, [Symbol("c")]: 3 }], ["hidden extra", Object.defineProperty({ ...fields }, "c", { value: 3 })],
    ["inherited", Object.assign(Object.create({ b: 2 }) as Fields, { a: 1 })],
  ];
  for (const [label, value] of refused) assert.equal(exactRecord(value, keys), false, label);

  // An array owns a "length" field. Naming it in the key list still does not make it a record.
  assert.equal(exactRecord([], ["length"]), false);
  assert.equal(exactRecord(Object.setPrototypeOf([], null), ["length"]), false);
});

test("exactRecord: a field passes only as an own enumerable data property", () => {
  const flags = [true, false];
  let reads = 0;
  let checked = 0;
  const get = () => { reads += 1; return 2; };
  const set = () => { reads += 1; };
  for (const enumerable of flags) {
    for (const configurable of flags) {
      for (const writable of flags) {
        const data = Object.defineProperty({ a: 1 }, "b", { value: 2, enumerable, configurable, writable });
        assert.equal(exactRecord(data, ["a", "b"]), enumerable, JSON.stringify({ enumerable, configurable, writable }));
        checked += 1;
      }
      for (const accessor of [{ get }, { set }, { get, set }, { get: undefined }]) {
        const computed = Object.defineProperty({ a: 1 }, "b", { ...accessor, enumerable, configurable });
        assert.equal(exactRecord(computed, ["a", "b"]), false, `${Object.keys(accessor).join()} ${enumerable} ${configurable}`);
        checked += 1;
      }
    }
  }
  assert.deepEqual({ checked, reads }, { checked: 24, reads: 0 });
});

test("syntheticRef: only lowercase hyphenated text with the synthetic prefix passes", () => {
  for (const ref of ["synthetic-a", "synthetic-0", "synthetic-territory-a", "synthetic-synthetic-a"]) {
    assert.equal(syntheticRef(ref), true, ref);
  }
  for (const ref of [
    "synthetic", "synthetic-", "synthetic-a-", "synthetic--a", "synthetic_a", "SYNTHETIC-a", "synthetic-A", "US", "",
    " synthetic-a", "synthetic-a ", "synthetic-a\n", "synthetic-a\nsynthetic-b", "\ufeffsynthetic-a", "synthetic-\u0430",
    null, undefined, 1, ["synthetic-a"], new String("synthetic-a"),
  ]) assert.equal(syntheticRef(ref), false, JSON.stringify(ref));
});

// ---- Proxies and planted properties ----

test("proxies are refused at every level before any trap can run", () => {
  const traps: string[] = [];
  const watch = <T extends object>(target: T): T => new Proxy(target, new Proxy({}, {
    get: (_handler, trap) => { traps.push(String(trap)); return undefined; },
  }));
  const revoked = (target: object): object => {
    const pair = Proxy.revocable(target, {});
    pair.revoke();
    return pair.proxy;
  };
  for (const [level, place, part, message] of LEVELS) {
    assert.equal(outcome(place(part())), LOADED, level);
    const keys = Object.keys(part());
    const disguised: [string, unknown][] = [
      ["watched", watch(part())], ["nested", watch(watch(part()))], ["over a frozen part", watch(Object.freeze(part()))],
      ["revoked", revoked(part())],
    ];
    for (const [label, value] of disguised) {
      assert.equal(exactRecord(value, keys), false, `${level}: ${label}`);
      assert.equal(outcome(place(value)), message, `${level}: ${label}`);
      assert.equal(isLoadedMatrix(value), false, `${level}: ${label}`);
    }
    // The part itself is no proxy here, only its prototype is.
    const inherits = Object.setPrototypeOf(part(), watch({})) as unknown;
    assert.equal(exactRecord(inherits, keys), false, level);
    assert.equal(outcome(place(inherits)), level === "rows" ? ROW_ARRAY : message, level);
  }
  assert.deepEqual(traps, []);
  // The recorder does work: one ordinary read is seen.
  assert.equal(watch({ a: 1 }).a, 1);
  assert.deepEqual(traps, ["get"]);
});

test("a planted prototype value never lets an accessor pass as data", () => {
  let reads = 0;
  // Valid on the first read, then a real country. A check and a later copy would disagree.
  const shifting = () => { reads += 1; return reads === 1 ? "synthetic-territory-a" : "US"; };
  const computed = <T extends object>(target: T, key: string, get: () => unknown): T =>
    Object.defineProperty(target, key, { enumerable: true, configurable: true, get });
  const matrix = loadEligibilityMatrix(wire());
  const inputs = {
    record: computed({ a: 1 }, "b", shifting),
    matrix: computed(wire(), "id", () => { reads += 1; return "synthetic-policy-matrix"; }),
    approval: wire({ approval: computed(approval(), "approvedBy", () => { reads += 1; return "counsel"; }) }),
    rows: wire({ rows: computed([row()], "0", () => { reads += 1; return row(); }) }),
    row: wire({ rows: [computed(row(), "country", shifting)] }),
    person: computed(person(), "country", shifting),
    applicant: computed({ synthetic: true, deployment: "synthetic", ageTier: "synthetic-age-tier-adult", adultConfirmed: true },
      "country", shifting),
    plain: wire(),
  };
  const answers = () => ({
    record: exactRecord(inputs.record, ["a", "b"]),
    matrix: outcome(inputs.matrix),
    approval: outcome(inputs.approval),
    rows: outcome(inputs.rows),
    row: outcome(inputs.row),
    person: evaluate(matrix, inputs.person, 150n),
    applicant: alphaEligibility(matrix, inputs.applicant, 150n),
    plain: outcome(inputs.plain),
  });
  const expected = {
    record: false, matrix: SCHEMA, approval: UNAPPROVED, rows: ROW_ARRAY, row: ROW,
    person: { state: "deny", reason: "context-invalid" },
    applicant: { state: "not-eligible-yet", reason: "input-invalid" },
    // Ordinary input still loads, so this is no blanket refusal.
    plain: LOADED,
  };
  assert.deepEqual(answers(), expected);
  // The planted row is itself a valid permit, which an inherited read would load.
  for (const planted of [1, undefined, row()]) {
    let answered: unknown;
    assert.equal("value" in {}, false);
    Object.defineProperty(Object.prototype, "value", { configurable: true, enumerable: true, writable: true, value: planted });
    // Assertions wait until the plant is gone, because it would disturb them too.
    try { answered = answers(); } finally { delete (Object.prototype as unknown as Fields)["value"]; }
    assert.deepEqual(answered, expected);
  }
  assert.equal(reads, 0);
});

// ---- Loader refusals ----

test("schema: version, marker, id and digest refuse loosely equal values", () => {
  const refused: Record<string, readonly unknown[]> = {
    schemaVersion: ["1", 1n, true, [1], new Number(1), 0, 2, 1.5, NaN, null, undefined],
    synthetic: [1, "true", "synthetic", new Boolean(true), false, null, undefined],
    id: ["policy-matrix", "synthetic-", ["synthetic-policy-matrix"], new String("synthetic-policy-matrix"), null],
    rows: [null, undefined, "", { length: 0 }, new Set(), new Map(), () => []],
  };
  for (const [field, values] of Object.entries(refused)) {
    values.forEach((value, i) => assert.equal(outcome(wire({ [field]: value })), SCHEMA, `${field} ${i}`));
  }
  // Both hashes always match, so only the digest shape can refuse.
  for (const hash of [HASH.toUpperCase(), HASH.slice(2), HASH + "ab", HASH + "\n", "0".repeat(64), "", [HASH], null]) {
    assert.equal(outcome(wire({ sourceDocumentHash: hash, approval: approval({ documentHash: hash }) })), SCHEMA);
  }
});

test("matrix-unapproved: only the exact counsel approval of this document loads", () => {
  const refused: [string, unknown][] = [
    ["absent", undefined], ["null", null], ["flag", true], ["text", "counsel"], ["empty", {}], ["list", [approval()]],
    ...["owner", "Counsel", "COUNSEL", " counsel", "counsel ", "counsel\n", "", new String("counsel"), ["counsel"], true, null]
      .map((by): [string, unknown] => ["approvedBy " + JSON.stringify(by), approval({ approvedBy: by })]),
    ...[HASH.toUpperCase(), HASH + "\n", " " + HASH, HASH.slice(2), "cd".repeat(32), "", new String(HASH), [HASH], null]
      .map((hash): [string, unknown] => ["documentHash " + JSON.stringify(hash), approval({ documentHash: hash })]),
    ...["owner-ref", "synthetic-", "Synthetic-owner-ref", "synthetic-owner-ref ", "", ["synthetic-owner-ref"], null]
      .map((ref): [string, unknown] => ["ownerApprovalRef " + JSON.stringify(ref), approval({ ownerApprovalRef: ref })]),
    ["extra", approval({ approvedAt: "100" })],
  ];
  for (const [label, part] of refused) {
    const input = wire({ approval: part });
    assert.equal(outcome(input), UNAPPROVED, label);
    assert.equal(isLoadedMatrix(input), false, label);
    assert.deepEqual(evaluate(input, person(), 150n), { state: "deny", reason: "matrix-unapproved" }, label);
  }
  // Approval is settled before the contents are read, and the schema before the approval.
  const contents = { generation: "0", effectiveAt: "x", rows: [null] };
  assert.equal(outcome(wire({ ...contents, approval: null })), UNAPPROVED);
  assert.equal(outcome(wire({ ...contents, approval: null, schemaVersion: 2 })), SCHEMA);
  assert.equal(outcome(wire(contents)), INTEGER);
});

test("integers: text that BigInt would accept is still refused unless canonical", () => {
  const convertible = ["", " ", "\n", "+1", "-1", "-0", "00", "0150", " 150", "150 ", "150\n", "\ufeff150", "0x96", "0b11", "0o17"];
  for (const text of convertible) assert.equal(typeof BigInt(text), "bigint", JSON.stringify(text));
  const others = ["150n", "1_50", "1e2", "150.0", "150.", "\u0661", "NaN", "Infinity", 150, 150n, true, null, undefined, ["150"], new String("150")];
  for (const field of ["generation", "effectiveAt", "expiresAt"]) {
    for (const value of [...convertible, ...others]) {
      assert.equal(outcome(wire({ [field]: value })), INTEGER, `${field} ${typeof value} ${String(value)}`);
    }
  }
});

test("interval: a matrix loads exactly when it starts before it expires", () => {
  // Text order misplaces 9 and 10. Floating point merges 2^53 and 2^53 + 1.
  const times = [0n, 1n, 2n, 9n, 10n, 11n, 99n, 100n, 2n ** 53n, 2n ** 53n + 1n, 2n ** 64n - 1n, 2n ** 64n];
  let loads = 0;
  for (const effectiveAt of times) {
    for (const expiresAt of times) {
      const input = wire({ effectiveAt: String(effectiveAt), expiresAt: String(expiresAt) });
      const label = `${effectiveAt} to ${expiresAt}`;
      if (effectiveAt >= expiresAt) {
        assert.equal(outcome(input), INTERVAL, label);
        continue;
      }
      const matrix = loadEligibilityMatrix(input);
      assert.deepEqual([matrix.effectiveAt, matrix.expiresAt], [effectiveAt, expiresAt], label);
      loads += 1;
    }
  }
  assert.equal(loads, times.length * (times.length - 1) / 2);

  assert.equal(outcome(wire({ generation: "0" })), INTERVAL);
  for (const generation of [1n, 2n ** 53n + 1n, 2n ** 64n]) {
    assert.equal(loadEligibilityMatrix(wire({ generation: String(generation) })).generation, generation);
  }
});

test("rows: only a dense plain array of exact rows loads", () => {
  let reads = 0;
  const at = (descriptor: PropertyDescriptor) => Object.defineProperty([row()], 0, descriptor);
  const holed: unknown[] = [row()];
  holed[2] = row({ country: "synthetic-territory-b" });
  const refused: [string, unknown][] = [
    ["hole", holed], ["hole behind an extra key", Object.assign([row()], { length: 2, note: 1 })],
    ["leading zero index", Object.assign([row()], { "01": row() })], ["negative index", Object.assign([row()], { "-1": row() })],
    ["index past the limit", Object.assign([row()], { [String(2 ** 32 - 1)]: row() })],
    ["symbol", Object.assign([row()], { [Symbol("note")]: 1 })],
    ["hidden extra", Object.defineProperty([row()], "note", { value: 1 })],
    ["hidden row", at({ enumerable: false })], ["computed row", at({ enumerable: true, get: () => { reads += 1; return row(); } })],
    ["another realm", runInNewContext("[]")], ["subclass", new (class extends Array<unknown> {})()],
    ["no prototype", Object.setPrototypeOf([row()], null)],
  ];
  for (const [label, rows] of refused) assert.equal(outcome(wire({ rows })), ROW_ARRAY, label);
  assert.equal(reads, 0);

  for (const rows of [[], [row()], Object.freeze([Object.freeze(row())])]) assert.equal(outcome(wire({ rows })), LOADED);
  // One bad row refuses the whole matrix wherever it stands.
  const good = ["a", "b", "c"].map(letter => row({ country: "synthetic-territory-" + letter }));
  for (const bad of [
    null, [], "synthetic-row", row({ country: "US" }), row({ ageTier: 18 }), row({ disposition: "Permit" }),
    row({ disposition: "allow" }), row({ disposition: ["permit"] }), row({ disposition: undefined }), row({ note: "extra" }),
  ]) {
    for (let i = 0; i <= good.length; i += 1) {
      assert.equal(outcome(wire({ rows: [...good.slice(0, i), bad, ...good.slice(i)] })), ROW, `${JSON.stringify(bad)} at ${i}`);
    }
  }
});

test("scopes: rows whose joined references look alike stay separate", () => {
  // Joined with hyphens, both rows read the same. Only the field boundary differs.
  const first = row({ service: "synthetic-x-synthetic-y", country: "synthetic-z" });
  const second = row({ service: "synthetic-x", country: "synthetic-y-synthetic-z", disposition: "deny" });
  assert.equal([first.service, first.country].join("-"), [second.service, second.country].join("-"));
  for (const rows of [[first, second], [second, first]]) {
    const matrix = loadEligibilityMatrix(wire({ rows }));
    assert.deepEqual(matrix.rows, rows);
    const decide = ({ service, country }: Fields) => evaluate(matrix, person({ service, country }), 150n).reason;
    assert.deepEqual([decide(first), decide(second)], ["synthetic-match", "row-refused"]);
  }
  // A repeated scope is refused, whether the dispositions agree or contradict.
  for (const disposition of ["permit", "deny", "review-required"]) {
    assert.equal(outcome(wire({ rows: [first, second, { ...first, disposition }] })), DUPLICATE, disposition);
  }
});

// ---- Loaded matrices ----

test("a loaded matrix is deeply frozen and detached from its source", () => {
  const source = wire({ rows: [row(), row({ country: "synthetic-territory-b", disposition: "deny" })] });
  const matrix = loadEligibilityMatrix(source);
  const expected = { ...structuredClone(source), generation: 3n, effectiveAt: 100n, expiresAt: 200n };
  assert.deepEqual(matrix, expected);

  const owned = parts(matrix);
  assert.equal(owned.length, 5);
  const given = new Set(parts(source));
  for (const part of owned) {
    assert.equal(Object.isFrozen(part), true);
    assert.equal(given.has(part), false);
    for (const key of Reflect.ownKeys(part)) {
      assert.equal(Reflect.set(part, key, "changed"), false, String(key));
      assert.equal(Reflect.deleteProperty(part, key), false, String(key));
    }
    assert.equal(Reflect.defineProperty(part, "note", { value: 1 }), false);
    assert.equal(Reflect.setPrototypeOf(part, {}), false);
  }
  // Rewriting every part of the source afterwards changes nothing either.
  for (const part of given) for (const key of Object.keys(part)) Reflect.set(part, key, "changed");
  assert.deepEqual(matrix, expected);
  assert.equal(isLoadedMatrix(matrix), true);
});

test("isLoadedMatrix: a forged copy of every field is not loaded", () => {
  const source = wire();
  const matrix = loadEligibilityMatrix(source);
  const allowed = {
    state: "allow", reason: "synthetic-match", synthetic: true, matrixId: matrix.id, generation: 3n, validUntil: 200n,
  };
  assert.equal(isLoadedMatrix(matrix), true);
  assert.deepEqual(evaluate(matrix, person(), 150n), allowed);

  const { approval: approved, rows } = matrix;
  const copies: [string, object][] = [
    ["spread", { ...matrix }], ["clone", structuredClone(matrix)], ["frozen spread", Object.freeze({ ...matrix })],
    ["same descriptors", Object.freeze(Object.defineProperties({}, Object.getOwnPropertyDescriptors(matrix)))],
    ["written out", Object.freeze({
      schemaVersion: 1, id: matrix.id, synthetic: true, generation: 3n, effectiveAt: 100n, expiresAt: 200n,
      sourceDocumentHash: HASH, approval: approved, rows,
    })],
  ];
  // Each copy equals the original field by field. Only identity can refuse it.
  for (const [label, copy] of copies) assert.deepEqual(copy, matrix, label);
  const others: [string, unknown][] = [
    ...copies, ["source", source], ["bare copy", Object.assign(Object.create(null) as Fields, matrix)],
    ["heir", Object.create(matrix)], ["proxy", new Proxy(matrix, {})], ["approval", approved], ["rows", rows],
    ["null", null], ["undefined", undefined], ["id", matrix.id], ["function", () => matrix],
  ];
  for (const [label, value] of others) {
    assert.equal(isLoadedMatrix(value), false, label);
    assert.deepEqual(evaluate(value, person(), 150n), { state: "deny", reason: "matrix-unapproved" }, label);
  }

  // Loader output is not wire input. Refusing it does not revoke the original.
  assert.equal(outcome(matrix), INTEGER);
  assert.equal(isLoadedMatrix(matrix), true);
  const twin = loadEligibilityMatrix(source);
  assert.notEqual(twin, matrix);
  assert.deepEqual([isLoadedMatrix(twin), isLoadedMatrix(matrix)], [true, true]);
});
