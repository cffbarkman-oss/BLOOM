/**
 * Class 4 invariants: event codec, event ids, the in-memory log, timing disclosures and the mock provider.
 *
 * Offline and synthetic. log.test.ts and provider.test.ts cover the file-backed paths; this file pins the
 * same contracts in memory, by exhaustive sweeps and hand-computed vectors. A comment starting with
 * "Current behaviour" marks a permissive edge: pinned as it is today, not endorsed.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { frontierDeny } from "@bark/frontier";
import {
  LifecycleLogError, checkIntegerLiterals, decodeEvent, encodeJSON, evidence, record, text, timestamp,
} from "../src/codec.js";
import { EVIDENCE_PURPOSES, LIFECYCLE_EVENT_TYPES } from "../src/events.js";
import type { LifecycleEvent, LoggedLifecycleEvent } from "../src/events.js";
import { InMemoryEventLog, lifecycleEventId } from "../src/log.js";
import { LifecyclePolicyError, parseLifecyclePolicy, providerTimingPolicy } from "../src/policy.js";
import type { LifecyclePolicyConfig } from "../src/policy.js";
import { MockProviderAdapter } from "../src/provider.js";
import type { ProviderDraft, ProviderDraftRequest } from "../src/provider.js";
import { LAUNCH_STAGES, REVIEW_ACTIONS } from "../src/states.js";
import { SYNTHETIC_EVIDENCE, SYNTHETIC_TIME, syntheticEvent } from "./fixtures/event.synthetic.js";
import { syntheticPolicy } from "./fixtures/policy.synthetic.js";

type Path = readonly (string | number)[];
type Fields = Record<string | number, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null;
const wire = (): unknown => JSON.parse(encodeJSON(syntheticEvent()));
const observed = (value: unknown): object => ({ status: "observed", value, evidence: SYNTHETIC_EVIDENCE });

/** Every node below the root, containers included. */
function nodesOf(value: unknown, path: Path = []): { path: Path; value: unknown }[] {
  if (!isObject(value)) return [{ path, value }];
  const children = Array.isArray(value) ? [...value.entries()] : Object.entries(value);
  return [{ path, value }, ...children.flatMap(([key, child]) => nodesOf(child, [...path, key]))];
}

function at(root: unknown, path: Path): unknown {
  return path.reduce<unknown>((node, key) => {
    if (!isObject(node) || !Object.hasOwn(node, key)) return assert.fail("no such path: " + path.join("."));
    return node[key];
  }, root);
}

/** A detached copy of `root` with one existing node replaced. */
function withNode<T>(root: T, path: Path, value: unknown): T {
  if (path.length === 0) return value as T;
  const copy = structuredClone(root);
  at(copy, path);
  (at(copy, path.slice(0, -1)) as Fields)[path[path.length - 1]] = value;
  return copy;
}

function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).reverse().map(([key, child]) => [key, reverseKeys(child)]));
}

function deepFreeze<T>(value: T): T {
  if (isObject(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/** Overwrite everything reachable, so any shared reference shows up in a later comparison. */
function vandalise(value: unknown): void {
  if (!isObject(value)) return;
  Object.values(value).forEach(vandalise);
  if (Array.isArray(value)) value.push("synthetic-vandal");
  else for (const key of Object.keys(value)) value[key] = "synthetic-vandal";
}

function rejectsWire(value: unknown, label: string): void {
  assert.throws(() => decodeEvent(value), LifecycleLogError, label);
}

// ---------------------------------------------------------------------------------------------------------
// Codec

test("encoding a decoded event is a fixpoint with canonical key order", () => {
  for (const type of LIFECYCLE_EVENT_TYPES) {
    const event = syntheticEvent(type);
    const line = encodeJSON(event);
    const decoded = decodeEvent(JSON.parse(line));
    assert.deepEqual(decoded, event, type);
    const canonical = encodeJSON(decoded);
    const reversed = reverseKeys(JSON.parse(line));
    assert.notEqual(encodeJSON(reversed), canonical, type);
    assert.equal(encodeJSON(decodeEvent(reversed)), canonical, type);
    assert.equal(encodeJSON(decodeEvent(JSON.parse(canonical))), canonical, type);
    assert.ok(canonical.startsWith('{"type":"' + type + '","launchId":"synthetic-launch","idempotencyKey":'), type);
  }
});

test("decoded events never alias the wire value they came from", () => {
  const input = wire();
  const decoded = decodeEvent(input);
  vandalise(input);
  assert.deepEqual(decoded, syntheticEvent());
  assert.deepEqual(decodeEvent(deepFreeze(wire())), syntheticEvent());
});

test("every object in the event contract is closed: no key may be missing, added or inherited", () => {
  const source = wire();
  let removed = 0;
  let extended = 0;
  for (const { path, value } of nodesOf(source)) {
    if (!isObject(value) || Array.isArray(value)) continue;
    const label = "$." + path.join(".");
    rejectsWire(withNode(source, path, { ...value, syntheticExtra: 1 }), label + " with an extra key");
    rejectsWire(withNode(source, path, Object.assign(Object.create(null), value)), label + " without a prototype");
    extended++;
    for (const key of Object.keys(value)) {
      const { [key]: _dropped, ...rest } = value;
      if (path.length === 0 && key === "synthetic") continue; // The marker is the only optional key.
      rejectsWire(withNode(source, path, rest), label + " without " + key);
      const inherited: object = Object.assign(Object.create({ [key]: value[key] }), rest);
      rejectsWire(withNode(source, path, inherited), label + " with an inherited " + key);
      removed++;
    }
  }
  assert.ok(extended >= 20 && removed >= 60, "sweep reached " + extended + " objects and " + removed + " keys");
  const { synthetic: _marker, ...unmarked } = syntheticEvent();
  const decoded = decodeEvent(JSON.parse(encodeJSON(unmarked)));
  assert.deepEqual(decoded, unmarked);
  assert.equal(Object.hasOwn(decoded, "synthetic"), false);
});

test("every node of the event contract refuses a value of another JSON type", () => {
  const source = wire();
  let replaced = 0;
  for (const { path, value } of nodesOf(source)) {
    const wrong: unknown[] = [null, undefined, false, "", {}, { length: 1, 0: "synthetic" }];
    if (Array.isArray(value)) wrong.push("synthetic", new Array(1));
    else wrong.push([], [value]);
    if (typeof value === "string") wrong.push(1, 1n);
    if (typeof value === "number") wrong.push(String(value), BigInt(value), -1, 0.5, NaN, Infinity, 2 ** 53);
    for (const entry of wrong) {
      rejectsWire(withNode(source, path, entry), "$." + path.join(".") + " as " + typeof entry + " " + String(replaced));
      replaced++;
    }
  }
  assert.ok(replaced >= 500, "sweep made " + replaced + " replacements");
});

test("closed vocabularies accept each listed word and refuse near misses", () => {
  const purpose: Path = ["evidenceRefs", 0, "purpose"];
  const stage: Path = ["step", "actualStage", "value"];
  const action: Path = ["step", "permittedNextActions", "value", 0];
  const vocabularies: [Path, readonly string[], readonly string[]][] = [
    [["type"], LIFECYCLE_EVENT_TYPES, ["funding", "graduated", "abandoned"]],
    [purpose, EVIDENCE_PURPOSES, ["finality", "confirmed", "safe"]],
    // Lifecycle statuses that are not observable stages.
    [stage, LAUNCH_STAGES, ["incomplete", "abandoned", "failed", "awaiting-reconciliation"]],
    [action, REVIEW_ACTIONS, ["retry", "execute", "migrate", "release"]],
    [["step", "confirmation", "value"], ["confirmed"], ["finalized", "processed", "true"]],
  ];
  for (const [path, words, foreign] of vocabularies) {
    for (const word of words) {
      assert.equal(at(decodeEvent(withNode(wire(), path, word)), path), word);
      for (const miss of [word.toUpperCase(), word + " ", " " + word, word + "\u0000"]) {
        rejectsWire(withNode(wire(), path, miss), path.join(".") + " = " + JSON.stringify(miss));
      }
    }
    for (const word of [...foreign, "constructor", "__proto__"]) {
      rejectsWire(withNode(wire(), path, word), path.join(".") + " = " + word);
    }
  }
  // Confirmation never doubles as finality.
  assert.deepEqual(
    decodeEvent(withNode(wire(), ["step", "finality"], observed("finalized"))).step.finality, observed("finalized"),
  );
  rejectsWire(withNode(wire(), ["step", "finality"], observed("confirmed")), "confirmed as finality");
});

test("base units decode exactly, and only from canonical decimal strings", () => {
  const path: Path = ["step", "unusedReserves", "value", 0, "units"];
  const huge = 10n ** 100n + 7n;
  for (const units of [0n, 1n, -1n, 2n ** 53n + 1n, 2n ** 64n - 1n, -(2n ** 127n), huge, -huge]) {
    const event = withNode(syntheticEvent(), path, units);
    const line = encodeJSON(event);
    assert.ok(line.includes('"units":"' + units.toString() + '"'), units.toString());
    assert.equal(at(decodeEvent(JSON.parse(line)), path), units);
  }
  for (const units of [
    1, 1n, "-", "--1", "-01", "0x10", "0b1", "1_000", "1,000", "1n", "1.", ".5", "1e3", "NaN", "Infinity",
    "\u0661", "\uff11", "1\u2028", "\n1", "1\r",
  ]) {
    rejectsWire(withNode(wire(), path, units), "units " + typeof units + " " + String(units));
  }
});

test("record, text and evidence return exact values and distinguish the three evidence states", () => {
  const value = { a: undefined, b: 2 };
  assert.equal(record(value, ["a"], ["b", "c"]), value);
  assert.throws(() => record(value, ["a"]), { name: "LifecycleLogError", message: /object keys \(a\)$/ });
  assert.throws(() => record({ b: 2 }, ["a"], ["b"]), LifecycleLogError);
  // A key every object inherits is still missing.
  assert.throws(() => record({}, ["constructor"]), LifecycleLogError);
  class Derived { readonly a = 1; }
  for (const input of [new Derived(), new Map([["a", 1]]), () => 1, "a", Object.create({ a: 1 }), undefined]) {
    assert.throws(() => record(input, ["a"]), LifecycleLogError);
  }
  // Current behaviour: symbol keys pass here. The log refuses them by structural comparison.
  assert.deepEqual(record({ a: 1, [Symbol("synthetic")]: 1 }, ["a"]).a, 1);

  // Current behaviour: blank and control characters count as nonempty text, unchanged and untrimmed.
  for (const input of [" ", "\u0000", " padded ", "e\u0301", "\u00e9", "\ud800"]) assert.equal(text(input), input);
  for (const input of ["", new String("a"), 0, ["a"], undefined]) assert.throws(() => text(input), LifecycleLogError);

  const seen: unknown[] = [];
  const spy = (entry: unknown): string => { seen.push(entry); return "parsed"; };
  assert.deepEqual(evidence({ status: "unknown" }, spy), { status: "unknown" });
  assert.deepEqual(evidence({ status: "unavailable", reason: "synthetic" }, spy), { status: "unavailable", reason: "synthetic" });
  assert.deepEqual(seen, []);
  assert.deepEqual(evidence(observed(0), spy), observed("parsed"));
  assert.deepEqual(seen, [0]);
  for (const input of [
    { status: "unknown", reason: "synthetic" }, { status: "unavailable", reason: "" }, { status: "unavailable" },
    { ...observed(1), reason: "synthetic" }, { status: "observed", value: 1 }, { status: "observed", evidence: SYNTHETIC_EVIDENCE },
    { status: "Observed" }, { status: "safe" }, { status: null }, {}, [], "unknown", Object.create({ status: "unknown" }),
  ]) {
    seen.length = 0;
    assert.throws(() => evidence(input, spy), LifecycleLogError, JSON.stringify(input));
    assert.deepEqual(seen, [], JSON.stringify(input));
  }
  const failure = new RangeError("synthetic parser failure");
  assert.throws(() => evidence(observed(1), () => { throw failure; }), error => error === failure);
});

test("timestamps follow the Gregorian month table and keep their exact spelling", () => {
  const lastDays = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const years: [string, number][] = [["2026", 28], ["2028", 29], ["2000", 29], ["2100", 28], ["0000", 29]];
  const pad = (value: number): string => String(value).padStart(2, "0");
  for (const [year, february] of years) {
    for (const [index, days] of lastDays.entries()) {
      const last = index === 1 ? february : days;
      const day = (value: number): string => year + "-" + pad(index + 1) + "-" + pad(value) + "T12:00:00Z";
      for (const valid of [day(1), day(last)]) assert.equal(timestamp(valid), valid);
      for (const invalid of [day(0), day(last + 1)]) {
        assert.throws(() => timestamp(invalid), LifecycleLogError, invalid);
      }
    }
  }
  for (const valid of [
    "2026-01-01T23:59:59.123456789012Z", "2026-01-01T00:00:00-00:00", "2026-01-01T00:00:00+23:59",
  ]) assert.equal(timestamp(valid), valid);
  for (const invalid of [
    "2026-00-01T00:00:00Z", "2026-13-01T00:00:00Z", "2026-01-01T24:00:00Z", "2026-01-01T00:00:60Z",
    "2026-01-01T00:00:00+05:60", "2026-01-01T00:00:00+0530", "2026-01-01T00:00:00.Z", "2026-01-01T00:00:00,5Z",
    "2026-01-01T00:00Z", "2026-01-01 00:00:00Z", "2026-01-01t00:00:00Z", "2026-01-01T00:00:00z",
    " 2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z ", "2026-1-1T00:00:00Z", "+002026-01-01T00:00:00Z",
  ]) assert.throws(() => timestamp(invalid), LifecycleLogError, invalid);
  for (const invalid of [new Date(0), 0, 0n]) assert.throws(() => timestamp(invalid), LifecycleLogError);
});

test("integer literal checking agrees with exact decimal arithmetic across a full grid of spellings", () => {
  let integral = 0;
  let fractional = 0;
  for (const sign of ["", "-"]) {
    for (const whole of ["0", "1", "10", "120", "9007199254740993"]) {
      for (const fraction of ["", "0", "5", "50", "05", "250"]) {
        for (const exponent of [null, 0, 1, 2, 3, -1, -2, -3]) {
          const literal = sign + whole + (fraction && "." + fraction) + (exponent === null ? "" : "e" + exponent);
          // Independent check: value = digits * 10^shift, computed without any floating point.
          const digits = BigInt(whole + fraction);
          const shift = (exponent ?? 0) - fraction.length;
          const exact = shift >= 0 || digits % 10n ** BigInt(-shift) === 0n;
          const input = '{"synthetic":[' + literal + ',"0.5"]}';
          JSON.parse(input); // The checker is only specified for valid JSON.
          if (exact) {
            assert.doesNotThrow(() => checkIntegerLiterals(input), literal);
            integral++;
          } else {
            assert.throws(() => checkIntegerLiterals(input), {
              name: "LifecycleLogError", message: "expected an exact integer literal",
            }, literal);
            fractional++;
          }
        }
      }
    }
  }
  assert.equal(integral + fractional, 480);
  assert.ok(integral > 100 && fractional > 100, integral + " integral, " + fractional + " fractional");
  for (const literal of ["1E+2", "1.5E1", "0e-400", "0.000e-7"]) assert.doesNotThrow(() => checkIntegerLiterals(literal), literal);
  for (const literal of ["0.9", "-1.09", "9e-1", "15E-1", "1e-400", "1e-99999999999999999999"]) {
    assert.throws(() => checkIntegerLiterals(literal), LifecycleLogError, literal);
  }
});

test("integer literal checking skips strings but not the numbers after them", () => {
  const strings = ["1.5", 'quote " 1.5', "slash \\", '\\" 1e-3', "\n1.5", "\u2028 0.1", ""];
  for (const entry of strings) {
    const quoted = JSON.stringify(entry);
    assert.doesNotThrow(() => checkIntegerLiterals(JSON.stringify({ [entry]: entry })), quoted);
    for (const input of ["[" + quoted + ",0.5]", "{" + quoted + ":0.5}", "[0.5," + quoted + "]"]) {
      JSON.parse(input);
      assert.throws(() => checkIntegerLiterals(input), LifecycleLogError, input);
    }
  }
  // It checks exactness, not range: the safe-integer check in the decoder must catch the rounded value.
  const path: Path = ["step", "unusedReserves", "value", 0, "asset", "decimals"];
  for (const literal of ["9007199254740993", "1e400"]) {
    const line = encodeJSON(syntheticEvent()).replaceAll('"decimals":9', '"decimals":' + literal);
    assert.doesNotThrow(() => checkIntegerLiterals(line));
    rejectsWire(JSON.parse(line), literal);
  }
  const widest = withNode(wire(), path, Number.MAX_SAFE_INTEGER);
  assert.equal(at(decodeEvent(widest), path), Number.MAX_SAFE_INTEGER);
});

// ---------------------------------------------------------------------------------------------------------
// Event ids and the in-memory log

test("event ids match digests computed outside this code base", () => {
  // sha256sum of the UTF-8 bytes of the JSON array [launchId, idempotencyKey].
  const vectors: [string, string, string][] = [
    ["synthetic-launch", "synthetic-key", "04e39285896682e4263e821b233c3c996757d4f5338a02b818bc0f5f4c4c51c4"],
    ["synthetic-\u00e9", 'key "quoted" \\ slash', "2e040cf50e680fa0da680e08f2f8957a5e014301d15231fd40be59dbf4dcdf2c"],
    ["a", "\ud800", "bbc95147a9eba32a1d98633d01cd3a9a2c291afee4a3bc4c6385bc93689c36c4"],
  ];
  for (const [launchId, idempotencyKey, digest] of vectors) {
    assert.equal(lifecycleEventId({ launchId, idempotencyKey }), digest);
    assert.equal(lifecycleEventId({ idempotencyKey, launchId }), digest);
  }
});

test("event ids separate identities that differ only by boundary, order, case or normalisation", () => {
  const identities: [string, string][] = [
    ["a", "b"], ["b", "a"], ["A", "b"], ["a", "B"], ["a ", "b"], ["a", " b"], ["ab", "c"], ["a", "bc"], ["", "abc"], ["abc", ""],
    ['a","b', "c"], ["a", 'b","c'], ["a,b", "c"], ["a", "b,c"], ["a\u0000", "b"], ["a", "\u0000b"],
    ["\u00e9", "b"], ["e\u0301", "b"], ["\ud800", "b"], ["\udc00", "b"], ["\ufffd", "b"], ["\\ud800", "b"],
  ];
  const ids = identities.map(([launchId, idempotencyKey]) => lifecycleEventId({ launchId, idempotencyKey }));
  assert.equal(new Set(ids).size, identities.length);
  // The log keeps them apart too, wherever the codec accepts both halves as text.
  const log = new InMemoryEventLog(() => SYNTHETIC_TIME);
  const usable = identities.filter(([launchId, key]) => launchId !== "" && key !== "");
  for (const [launchId, idempotencyKey] of usable) log.append({ ...syntheticEvent(), launchId, idempotencyKey });
  assert.deepEqual(log.replay().map(entry => [entry.event.launchId, entry.event.idempotencyKey]), usable);
});

test("a changed fact outside the identity keeps the id and conflicts", () => {
  const original = syntheticEvent();
  const changes: [Path, unknown][] = [
    [["type"], "failure-recorded"],
    [["evidenceRefs"], []],
    [["evidenceRefs"], [...original.evidenceRefs, ...original.evidenceRefs]],
    [["evidenceRefs", 0, "id"], "synthetic-other"],
    [["evidenceRefs", 0, "purpose"], "final-fill"],
    // The same instant in another spelling is still another record of the observation.
    [["evidenceRefs", 0, "observedAt"], "2026-01-01T00:00:00Z"],
    [["step", "stepId"], "synthetic-other"],
    [["step", "actualStage", "value"], "published"],
    [["step", "actualStage", "evidence", "source"], "synthetic-other"],
    [["step", "confirmation"], { status: "unknown" }],
    [["step", "finality"], observed("finalized")],
    [["step", "ownership", "value", 0, "ownerId"], "synthetic-other"],
    [["step", "ownership", "value", 0, "control"], observed("synthetic-lock")],
    [["step", "amountsSpent", "value", 0, "units"], 1n],
    [["step", "unusedReserves", "value", 0, "asset", "decimals"], 8],
    [["step", "receipts", "sourceDebit", "value", "accountId"], "synthetic-other"],
    [["step", "receipts", "inTransit", "reason"], "synthetic other reason"],
    [["step", "receipts", "destinationSpendability"], { status: "unavailable", reason: "synthetic" }],
    [["step", "permittedNextActions", "value"], []],
  ];
  let ticks = 0;
  const log = new InMemoryEventLog(() => { ticks++; return SYNTHETIC_TIME; });
  const first = log.append(original);
  const refuse = (changed: LifecycleEvent, label: string): void => {
    assert.equal(lifecycleEventId(changed), first.id, label);
    assert.throws(() => log.append(changed), {
      name: "LifecycleLogError", message: "conflicting reuse of lifecycle idempotency key",
    }, label);
    // The change is well formed on its own, so only the reuse was refused.
    assert.deepEqual(new InMemoryEventLog(() => SYNTHETIC_TIME).append(changed).event, changed, label);
  };
  for (const [path, value] of changes) refuse(withNode(original, path, value), path.join("."));
  const { synthetic: _marker, ...unmarked } = original;
  refuse(unmarked, "without the synthetic marker");
  assert.equal(ticks, 1);
  assert.deepEqual(log.replay(), [first]);
});

test("replay order is append order, whatever the clock, the ids or repeated appends do", () => {
  const count = 24;
  // The injected clock runs backwards, one day per record.
  const times = Array.from({ length: count }, (_, index) => "2026-03-" + String(count - index).padStart(2, "0") + "T00:00:00Z");
  let ticks = 0;
  const log = new InMemoryEventLog(() => times[ticks++]);
  const expected: LoggedLifecycleEvent[] = [];
  const snapshots: (readonly LoggedLifecycleEvent[])[] = [log.replay()];
  for (let index = 0; index < count; index++) {
    const event = syntheticEvent(LIFECYCLE_EVENT_TYPES[index % LIFECYCLE_EVENT_TYPES.length], "synthetic-" + index);
    expected.push(log.append(event));
    assert.deepEqual(expected[index], { id: lifecycleEventId(event), recordedAt: times[index], event });
    // An exact repeat of an older event returns the first record and does not move it.
    const older = expected[(index * 7) % expected.length];
    assert.deepEqual(log.append(older.event), older);
    snapshots.push(log.replay());
  }
  assert.equal(ticks, count);
  // Every earlier replay is a fixed prefix of the final history.
  for (const [length, snapshot] of snapshots.entries()) assert.deepEqual(snapshot, expected.slice(0, length));
  const ids = expected.map(entry => entry.id);
  assert.notDeepEqual(ids, [...ids].sort());
  assert.notDeepEqual(ids, [...ids].sort().reverse());
});

test("no value handed in or out of the log can change its history", () => {
  const log = new InMemoryEventLog(() => SYNTHETIC_TIME);
  const inputs = [syntheticEvent("funding-started", "synthetic-1"), syntheticEvent("publication-observed", "synthetic-2")];
  const expected = inputs.map(event => ({
    id: lifecycleEventId(event), recordedAt: SYNTHETIC_TIME, event: structuredClone(event),
  }));
  const appended = inputs.map(event => log.append(event));
  const repeated = inputs.map(event => log.append(event));
  const replayed = log.replay();
  assert.deepEqual([appended, repeated, replayed], [expected, expected, expected]);
  for (const handed of [inputs, appended, repeated, replayed]) {
    vandalise(handed);
    assert.deepEqual(log.replay(), expected);
  }
  (log.replay() as LoggedLifecycleEvent[]).length = 0;
  (log.replay() as LoggedLifecycleEvent[]).reverse();
  assert.deepEqual(log.replay(), expected);
  assert.deepEqual(log.append(expected[0].event), expected[0]);
  assert.throws(() => log.append(syntheticEvent("failure-recorded", "synthetic-1")), LifecycleLogError);
});

test("a failing, nested or observing clock leaves the log consistent", () => {
  const failure = new Error("synthetic clock failure");
  let clock = (): string => { throw failure; };
  const log = new InMemoryEventLog(() => clock());
  const event = syntheticEvent();
  assert.throws(() => log.append(event), error => error === failure);
  assert.deepEqual(log.replay(), []);
  clock = () => "2026-01-01";
  assert.throws(() => log.append(event), LifecycleLogError);
  assert.deepEqual(log.replay(), []);

  // A clock that swallows the refusal of a nested append still publishes only the outer event.
  let refusal: unknown;
  let during: unknown;
  clock = () => {
    try { log.append(syntheticEvent("failure-recorded", "synthetic-nested")); } catch (error) { refusal = error; }
    during = log.replay();
    return SYNTHETIC_TIME;
  };
  const entry = log.append(event);
  assert.ok(refusal instanceof LifecycleLogError);
  assert.equal(refusal.message, "recursive lifecycle log append");
  assert.deepEqual(during, []);
  assert.deepEqual(log.replay(), [entry]);

  clock = () => assert.fail("a refused or repeated append must not read the clock");
  assert.deepEqual(log.append(event), entry);
  assert.throws(() => log.append({ ...event, launchId: "" }), LifecycleLogError);
  assert.throws(() => log.append({ ...event, type: "failure-recorded" }), LifecycleLogError);
  assert.deepEqual(log.replay(), [entry]);
});

test("a storage hook sees each new entry once, and an entry it refuses never becomes visible", () => {
  class HookedLog extends InMemoryEventLog {
    refuse = true;
    readonly offered: string[] = [];
    protected override persist(entry: LoggedLifecycleEvent): void {
      this.offered.push(entry.id);
      assert.equal(this.replay().some(seen => seen.id === entry.id), false, "visible before it was stored");
      if (this.refuse) throw new Error("synthetic storage failure");
    }
    restore(entry: LoggedLifecycleEvent): void { this.remember(entry); }
  }
  const log = new HookedLog(() => SYNTHETIC_TIME);
  const event = syntheticEvent();
  assert.throws(() => log.append(event), /synthetic storage failure/);
  assert.deepEqual(log.replay(), []);
  log.refuse = false;
  const entry = log.append(event);
  log.append(event);
  assert.deepEqual(log.offered, [entry.id, entry.id]); // One refused attempt, one stored, none for the repeat.
  assert.throws(() => log.restore(entry), { name: "LifecycleLogError", message: "duplicate lifecycle event id on replay" });
  assert.deepEqual(log.replay(), [entry]);
});

test("the log refuses events that JSON would silently rewrite", () => {
  const log = new InMemoryEventLog(() => assert.fail("a refused event must not read the clock"));
  const event = syntheticEvent();
  const decimals: Path = ["step", "unusedReserves", "value", 0, "asset", "decimals"];
  const rewritten: [string, unknown][] = [
    ["undefined extra key", { ...event, note: undefined }],
    ["undefined marker", { ...event, synthetic: undefined }],
    ["symbol key", { ...event, [Symbol("synthetic")]: true }],
    ["missing prototype", Object.assign(Object.create(null), event)],
    ["date object", withNode(event, ["evidenceRefs", 0, "observedAt"], new Date(SYNTHETIC_TIME))],
    ["string units", withNode(event, ["step", "amountsSpent", "value", 0, "units"], "0")],
    ["negative zero", withNode(event, decimals, -0)],
    ["own toJSON", { ...event, launchId: { toJSON: () => "synthetic-launch" } }],
  ];
  for (const [label, input] of rewritten) {
    // The encoded form decodes, so only the structural comparison can object.
    assert.doesNotThrow(() => decodeEvent(JSON.parse(encodeJSON(input))), label);
    assert.throws(() => log.append(input as LifecycleEvent), {
      name: "LifecycleLogError", message: "event does not match lifecycle data contract",
    }, label);
  }
  assert.deepEqual(log.replay(), []);
  // Current behaviour: the bare decoder accepts negative zero, which JSON.parse can produce from "-0".
  assert.ok(Object.is(at(decodeEvent(withNode(wire(), decimals, -0)), decimals), -0));
});

// ---------------------------------------------------------------------------------------------------------
// Timing policy

const PROVIDER: Path = ["providerPolicies", "value", 0];
const WINDOW: Path = [...PROVIDER, "migrationWindowMs"];
const TIMEOUTS: Path = [...PROVIDER, "timeouts"];
const FIRST_DURATION: Path = [...TIMEOUTS, "value", 0, "durationMs"];

function refusesPolicy(input: unknown, cause: "LifecycleLogError" | "LifecyclePolicyError", message: RegExp, label: string): void {
  assert.throws(() => parseLifecyclePolicy(input), error => {
    assert.ok(error instanceof LifecyclePolicyError, label);
    assert.equal(error.message, "invalid lifecycle policy configuration", label);
    assert.ok(error.cause instanceof Error, label);
    assert.equal(error.cause.name, cause, label);
    assert.match(error.cause.message, message, label);
    return true;
  }, label);
}

test("durations are safe nonnegative integers in both fields and every refusal names its cause", () => {
  const fixture = syntheticPolicy();
  for (const field of [WINDOW, FIRST_DURATION]) {
    for (const value of [0, 1, 86_400_000, Number.MAX_SAFE_INTEGER]) {
      const input = withNode(fixture, field, observed(value));
      assert.deepEqual(at(parseLifecyclePolicy(input), field), observed(value));
    }
    for (const value of [
      -1, Number.MIN_SAFE_INTEGER, -Number.MIN_VALUE, 0.1, 1.5, 2 ** 53, 1e21, NaN, Infinity, -Infinity,
      "1", "", 1n, true, null, undefined, [1], {}, new Date(1), Object(1),
    ]) {
      refusesPolicy(withNode(fixture, field, observed(value)), "LifecyclePolicyError", /^expected integer milliseconds$/, String(value));
    }
    // Current behaviour: negative zero passes and keeps its sign. It compares equal to zero everywhere else.
    const signed = parseLifecyclePolicy(withNode(fixture, field, observed(-0)));
    assert.ok(Object.is(at(signed, [...field, "value"]), -0));
  }
});

test("timing disclosures keep provider order and are never sorted or clamped", () => {
  // Current behaviour: step timeouts are not bounded by each other or by the migration window. Zero is
  // allowed. The module discloses what a provider states; it evaluates no deadline.
  const steps = [["publication", 900], ["funding", 5], ["migration", 0], ["Funding", 5]] as const;
  const timeouts = observed(steps.map(([step, value]) => ({ step, durationMs: observed(value) })));
  const input = withNode(withNode(syntheticPolicy(), TIMEOUTS, timeouts), WINDOW, observed(1));
  const policy = providerTimingPolicy(parseLifecyclePolicy(input), "synthetic-provider");
  assert.equal(policy.status, "observed");
  assert.deepEqual(at(policy, ["value", "timeouts"]), timeouts);
  assert.deepEqual(at(policy, ["value", "migrationWindowMs"]), observed(1));
});

test("malformed policy shapes fail closed with a typed error and the codec reason as its cause", () => {
  const fixture = syntheticPolicy();
  const provider = at(fixture, PROVIDER) as Fields;
  const { synthetic: _marker, ...unmarked } = fixture;
  assert.deepEqual(parseLifecyclePolicy(unmarked), unmarked);
  for (const { path, value } of nodesOf(fixture)) {
    if (!isObject(value) || Array.isArray(value)) continue;
    const label = "$." + path.join(".");
    refusesPolicy(withNode(fixture, path, { ...value, fallback: 1 }), "LifecycleLogError", /object keys/, label);
    for (const key of Object.keys(value)) {
      if (path.length === 0 && key === "synthetic") continue;
      const { [key]: _dropped, ...rest } = value;
      refusesPolicy(withNode(fixture, path, rest), "LifecycleLogError", /object keys|evidence/, label + " without " + key);
    }
  }
  for (const synthetic of [false, undefined, 1, "true"]) {
    refusesPolicy({ ...fixture, synthetic }, "LifecyclePolicyError", /^invalid synthetic marker$/, String(synthetic));
  }
  for (const list of [{}, null, "synthetic", { length: 0 }, new Set()]) {
    refusesPolicy(withNode(fixture, ["providerPolicies", "value"], list), "LifecyclePolicyError", /^expected policy array$/, "providers");
    refusesPolicy(withNode(fixture, [...TIMEOUTS, "value"], list), "LifecyclePolicyError", /^expected policy array$/, "timeouts");
  }
  for (const key of ["providerId", "policyVersion"]) {
    refusesPolicy(withNode(fixture, [...PROVIDER, key], ""), "LifecycleLogError", /nonempty string/, key);
  }
  // A repeated label is refused even when the entries differ or are not adjacent.
  const entry = (providerId: string, policyVersion: string): object => ({ ...provider, providerId, policyVersion });
  const listed = (value: unknown): unknown => withNode(fixture, ["providerPolicies", "value"], value);
  const repeated = listed([entry("a", "1"), entry("b", "1"), entry("a", "2")]);
  refusesPolicy(repeated, "LifecyclePolicyError", /^duplicate policy label$/, "providers");
  const distinct = listed([entry("a", "1"), entry("A", "1"), entry("a ", "1")]);
  assert.deepEqual(parseLifecyclePolicy(distinct), distinct);
});

test("a parsed policy is detached from its input and parsing it again changes nothing", () => {
  const input = structuredClone(syntheticPolicy());
  const before = structuredClone(input);
  const parsed = parseLifecyclePolicy(deepFreeze(structuredClone(input)));
  const again = parseLifecyclePolicy(parsed);
  const third = parseLifecyclePolicy(input);
  assert.deepEqual([parsed, again, third], [before, before, before]);
  vandalise(input);
  vandalise(parsed);
  assert.deepEqual([again, third], [before, before]);
});

test("a provider lookup is exact, detached and never invents a policy", () => {
  const config = parseLifecyclePolicy(syntheticPolicy());
  const provider = at(config, PROVIDER);
  const missing = { status: "unavailable", reason: "no configured timing policy for this provider" };
  const first = providerTimingPolicy(config, "synthetic-provider");
  assert.deepEqual(first, observed(provider));
  vandalise(first);
  assert.deepEqual(config, syntheticPolicy());
  assert.deepEqual(providerTimingPolicy(config, "synthetic-provider"), observed(provider));
  for (const id of [
    "", " synthetic-provider", "synthetic-provider ", "Synthetic-provider", "synthetic", "0", "length", "__proto__", "constructor",
  ]) {
    assert.deepEqual(providerTimingPolicy(config, id), missing, JSON.stringify(id));
  }
  assert.deepEqual(providerTimingPolicy(parseLifecyclePolicy({ providerPolicies: observed([]) }), "synthetic-provider"), missing);
  for (const providerPolicies of [{ status: "unknown" }, { status: "unavailable", reason: "synthetic" }] as const) {
    const stated = providerTimingPolicy({ providerPolicies }, "synthetic-provider");
    assert.deepEqual(stated, providerPolicies);
    assert.notEqual(stated, providerPolicies);
  }
  // A configuration that skipped parseLifecyclePolicy meets the same duration rule in the lookup.
  for (const field of [WINDOW, FIRST_DURATION]) {
    const invalid: LifecyclePolicyConfig = withNode(syntheticPolicy(), field, observed(-5));
    for (const read of [() => parseLifecyclePolicy(invalid), () => providerTimingPolicy(invalid, "synthetic-provider")]) {
      assert.throws(read, { name: "LifecyclePolicyError", message: "invalid lifecycle policy configuration" }, field.join("."));
    }
  }
});

// ---------------------------------------------------------------------------------------------------------
// Mock provider

const REQUEST: ProviderDraftRequest = { launchId: "synthetic-launch", path: "curve" };
/** The exact pending marker, from its shared source; provider.test.ts pins the spelled-out text. */
const F6_PENDING = frontierDeny("F6").reason;
const NO_OBSERVATION = { status: "unavailable", reason: "mock has no provider observations" } as const;

/** Policy state, provider id and the disclosure it must produce, written out by hand. */
function policyStates(): [string, string, LifecyclePolicyConfig, object][] {
  const unknown: LifecyclePolicyConfig = { providerPolicies: { status: "unknown" } };
  const down: LifecyclePolicyConfig = { providerPolicies: { status: "unavailable", reason: "synthetic outage" } };
  return [
    ["unknown", "synthetic-provider", unknown, { status: "unknown" }],
    ["unavailable", "synthetic-provider", down, { status: "unavailable", reason: "synthetic outage" }],
    ["configured", "synthetic-provider", syntheticPolicy(), observed(at(syntheticPolicy(), PROVIDER))],
    ["unlisted", "synthetic-other", syntheticPolicy(), {
      status: "unavailable", reason: "no configured timing policy for this provider",
    }],
  ];
}

test("mock outcomes depend only on policy and request, never on call order or tampering", async () => {
  for (const [label, providerId, config, timingPolicy] of policyStates()) {
    const draft = { ...REQUEST, providerId, timingPolicy, synthetic: true };
    const expected = {
      draft,
      plan: { ...draft, kind: "metadata-only", unsigned: true, broadcastable: false, execution: F6_PENDING },
      observe: { launchId: REQUEST.launchId, providerId, timingPolicy, synthetic: true, step: NO_OBSERVATION },
    };
    const input = structuredClone(draft) as ProviderDraft;
    const shared = new MockProviderAdapter(providerId, config);
    const operations = ["draft", "plan", "observe"] as const;
    const run = (adapter: MockProviderAdapter, operation: typeof operations[number]): Promise<object> =>
      operation === "draft" ? adapter.draft(REQUEST)
        : operation === "plan" ? adapter.plan(input) : adapter.observe(REQUEST.launchId);
    for (const first of operations) for (const second of operations) for (const third of operations) {
      const fresh = new MockProviderAdapter(providerId, config);
      for (const adapter of [shared, fresh]) {
        const order = [first, second, third];
        const results = await Promise.all(order.map(operation => run(adapter, operation)));
        assert.deepEqual(results, order.map(operation => expected[operation]), label + ": " + order.join(", "));
        vandalise(results);
      }
    }
    assert.deepEqual(input, draft, label);
  }
});

test("a mock plan discards every claim in the draft except its launch and path", async () => {
  for (const [label, providerId, config, timingPolicy] of policyStates()) {
    const adapter = new MockProviderAdapter(providerId, config);
    const forged = {
      launchId: "synthetic-forged", path: "direct-pool", providerId, synthetic: undefined,
      timingPolicy: { status: "unavailable", reason: "synthetic forged" },
      kind: "signed", unsigned: false, broadcastable: true, execution: "ready", signature: "synthetic", step: observed("done"),
    } as unknown as ProviderDraft;
    assert.deepEqual(await adapter.plan(forged), {
      launchId: "synthetic-forged", path: "direct-pool", providerId, synthetic: true, timingPolicy,
      kind: "metadata-only", unsigned: true, broadcastable: false, execution: F6_PENDING,
    }, label);
    for (const other of ["", providerId + " ", providerId.toUpperCase(), undefined]) {
      const mismatch = adapter.plan({ ...forged, providerId: other } as ProviderDraft);
      await assert.rejects(mismatch, { name: "Error", message: "provider draft mismatch" }, label);
    }
  }
});

test("the mock refuses an invalid policy when built, but echoes launch and path without checking them", async () => {
  for (const config of [
    {}, null, { providerPolicies: { status: "observed", value: [] } }, { ...syntheticPolicy(), synthetic: false },
    withNode(syntheticPolicy(), WINDOW, observed(-1)), withNode(syntheticPolicy(), FIRST_DURATION, observed(0.5)),
  ]) {
    assert.throws(() => new MockProviderAdapter("synthetic-provider", config as LifecyclePolicyConfig), LifecyclePolicyError);
  }
  // Current behaviour: a request is typed but not validated at runtime. The result stays inert metadata.
  const adapter = new MockProviderAdapter("synthetic-provider", { providerPolicies: { status: "unknown" } });
  const odd = { launchId: "", path: "synthetic-unlisted" } as unknown as ProviderDraftRequest;
  const draft = await adapter.draft(odd);
  assert.deepEqual(draft, { ...odd, providerId: "synthetic-provider", timingPolicy: { status: "unknown" }, synthetic: true });
  const plan = await adapter.plan(draft);
  assert.equal(plan.broadcastable, false);
  assert.equal(plan.unsigned, true);
  assert.deepEqual((await adapter.observe("")).step, NO_OBSERVATION);
});
