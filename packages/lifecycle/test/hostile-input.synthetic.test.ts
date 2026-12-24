import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import {
  checkIntegerLiterals, decodeEvent, encodeJSON, evidence, LifecycleLogError, record, text, timestamp,
} from "../src/codec.js";
import { FileEventLog, InMemoryEventLog } from "../src/log.js";
import { LifecyclePolicyError, loadLifecyclePolicy, parseLifecyclePolicy, providerTimingPolicy } from "../src/policy.js";
import type { LifecyclePolicyConfig } from "../src/policy.js";
import { SYNTHETIC_EVIDENCE, SYNTHETIC_TIME, syntheticEvent } from "./fixtures/event.synthetic.js";
import { syntheticPolicy } from "./fixtures/policy.synthetic.js";

// Bounded, local, synthetic validation inputs only.
const synthetic = { synthetic: true, huge: "x".repeat(32_768), unsafe: Number.MAX_SAFE_INTEGER + 1, reserved: JSON.parse('{"__proto__":null}') as Record<string, unknown> };

test("synthetic lifecycle parser checks closed structures and numeric types", () => {
  const event = syntheticEvent();
  const wire = JSON.parse(encodeJSON(event));
  for (const input of [
    null, [], synthetic.huge, synthetic.unsafe, "-1",
    { ...wire, ...synthetic.reserved },
    { ...wire, type: synthetic.huge },
    { ...wire, step: { ...wire.step, unusedReserves: {
      ...wire.step.unusedReserves, value: [{ asset: { ...wire.step.unusedReserves.value[0].asset, decimals: synthetic.unsafe }, units: "1" }],
    } } },
  ]) assert.throws(() => decodeEvent(input));
  assert.deepEqual(decodeEvent(wire), event);
  const signed = { ...wire, step: { ...wire.step, unusedReserves: {
    ...wire.step.unusedReserves, value: [{ ...wire.step.unusedReserves.value[0], units: "-9007199254740993" }],
  } } };
  // Signed wire units are exact observations, not an authorization or calculated amount.
  const decoded = decodeEvent(signed).step.unusedReserves;
  assert.equal(decoded.status, "observed");
  if (decoded.status === "observed") assert.equal(decoded.value[0].units, -9007199254740993n);
});

test("synthetic lifecycle primitives preserve strings but reject malformed shape", () => {
  for (const value of [null, [], synthetic.unsafe]) {
    assert.throws(() => text(value));
    assert.throws(() => timestamp(value));
    assert.throws(() => record(value, ["status"]));
    assert.throws(() => evidence(value, text));
  }
  assert.equal(text(synthetic.huge), synthetic.huge); // Free text has no declared length bound.
  assert.equal(text("-1"), "-1");
  assert.throws(() => timestamp(synthetic.huge));
  assert.throws(() => timestamp("-1"));
  assert.throws(() => record({ status: "unknown", ...synthetic.reserved }, ["status"]));
  assert.throws(() => evidence({ status: "unknown", ...synthetic.reserved }, text));
  assert.throws(() => evidence({ status: synthetic.huge }, text));
  assert.equal(timestamp(SYNTHETIC_TIME), SYNTHETIC_TIME);
});

test("synthetic lifecycle policy rejects hostile policy shapes", () => {
  const base = { synthetic: true, providerPolicies: { status: "unknown" } };
  for (const input of [null, [], synthetic.huge, synthetic.unsafe, "-1",
    { ...base, ...synthetic.reserved },
    { ...base, providerPolicies: { status: synthetic.huge } },
    { ...base, providerPolicies: { status: synthetic.unsafe } },
  ]) assert.throws(() => parseLifecyclePolicy(input));
  assert.deepEqual(parseLifecyclePolicy(base), base);
});

test("synthetic lifecycle JSON encoder preserves signed decimal observations and inert own keys", () => {
  const value = { synthetic: true, ...synthetic.reserved, sample: [synthetic.huge, -1n, synthetic.unsafe] };
  assert.deepEqual(JSON.parse(encodeJSON(value)), { ...value, sample: [synthetic.huge, "-1", synthetic.unsafe] });
});

// ---------------------------------------------------------------------------------------------------------
// Refusals: the exact error, the same on every run, and never a quote of the refused input.

type Path = readonly (string | number)[];
type Fields = Record<string | number, unknown>;

/** Stands in for a value that must not reach an error message. */
const PAYLOAD = "synthetic-payload-marker";
const FIELD = "invalid lifecycle log field: ";
const POLICY = "invalid lifecycle policy configuration";
const UNREADABLE = "cannot read lifecycle policy configuration";
const PROTOTYPE_KEYS = ["__proto__", "constructor", "prototype"] as const;

const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null;
const wireEvent = (): unknown => JSON.parse(encodeJSON(syntheticEvent()));
const observed = (value: unknown): object => ({ status: "observed", value, evidence: SYNTHETIC_EVIDENCE });

/** Messages of the error and its causes. Each error must be one of the two lifecycle types. */
function messagesOf(run: () => unknown, label: string): string[] {
  const messages: string[] = [];
  try {
    run();
  } catch (error) {
    for (let next: unknown = error; next !== undefined; next = (next as Error).cause) {
      assert.ok(next instanceof LifecycleLogError || next instanceof LifecyclePolicyError, label + ": " + String(next));
      messages.push(next.message);
    }
  }
  return messages;
}

function refuses(run: () => unknown, expected: readonly string[], label: string): void {
  const messages = messagesOf(run, label);
  assert.deepEqual(messages, expected, label);
  assert.deepEqual(messagesOf(run, label), messages, label + " again");
  assert.equal(messages.join("\n").includes(PAYLOAD), false, label);
}

function at(root: unknown, path: Path): Fields {
  const node = path.reduce<unknown>((parent, key) => isObject(parent) ? parent[key] : undefined, root);
  return isObject(node) ? node : assert.fail("no object at " + path.join("."));
}

/** A changed copy: `change` edits the object found at `path`. */
function edited<T>(root: T, path: Path, change: (node: Fields) => void): T {
  const copy = structuredClone(root);
  change(at(copy, path));
  return copy;
}

/** Paths of every plain object, the root included. */
function objectPaths(value: unknown, path: Path = []): Path[] {
  if (!isObject(value)) return [];
  const children = Array.isArray(value) ? [...value.entries()] : Object.entries(value);
  return [...(Array.isArray(value) ? [] : [path]), ...children.flatMap(([key, child]) => objectPaths(child, [...path, key]))];
}

test("prototype keys are refused in every event object, listed or hidden", () => {
  const source = wireEvent();
  const paths = objectPaths(source);
  assert.ok(paths.length >= 20, String(paths.length));
  for (const path of paths) {
    for (const key of PROTOTYPE_KEYS) {
      for (const enumerable of [true, false]) {
        const label = path.join(".") + " with " + key + (enumerable ? "" : " hidden");
        const input = edited(source, path, node => {
          Object.defineProperty(node, key, { value: { polluted: PAYLOAD }, enumerable, configurable: true, writable: true });
        });
        const messages = messagesOf(() => decodeEvent(input), label);
        assert.equal(messages.length, 1, label);
        assert.match(messages[0], /^invalid lifecycle log field: object keys \([A-Za-z, ]+\)$/, label);
      }
    }
  }
  assert.equal(Object.hasOwn(Object.prototype, "polluted"), false);
});

test("decoding never runs an accessor, so no field can change between reads", () => {
  const source = wireEvent();
  let reads = 0;
  let checked = 0;
  for (const path of objectPaths(source)) {
    for (const key of Object.keys(at(source, path))) {
      for (const accessor of [{ get: () => { reads++; throw new Error(PAYLOAD); } }, { set: () => { reads++; } }]) {
        const input = edited(source, path, node => { Object.defineProperty(node, key, { ...accessor, enumerable: true }); });
        const label = [...path, key].join(".");
        const messages = messagesOf(() => decodeEvent(input), label);
        assert.equal(messages.length, 1, label);
        assert.match(messages[0], /plain data properties|evidence status|enum \(projectToken, chainAsset\)/, label);
        checked++;
      }
    }
  }
  assert.ok(checked >= 120, String(checked));
  // Answers true once, for the check, and then nothing: the event would lose its synthetic label.
  const flipping = edited(source, [], node => {
    Object.defineProperty(node, "synthetic", { enumerable: true, get: () => reads++ === 0 ? true : undefined });
  });
  refuses(() => decodeEvent(flipping), [FIELD + "plain data properties"], "flipping marker");
  assert.equal(reads, 0);
});

test("arrays are read by index and refuse holes, extra keys and accessors", () => {
  const purposes = { ...SYNTHETIC_EVIDENCE, purpose: "final-fill" };
  const withRefs = (evidenceRefs: unknown): object => ({ ...syntheticEvent(), evidenceRefs });
  const steps = JSON.parse(encodeJSON(syntheticEvent().step)) as unknown;
  const decode = (evidenceRefs: unknown) => decodeEvent({ ...withRefs(evidenceRefs), step: steps }).evidenceRefs;
  assert.deepEqual(decode([purposes, purposes]), [purposes, purposes]);
  const endless = Object.assign([purposes], {
    [Symbol.iterator]: () => ({ next: () => assert.fail("the array's own iterator ran") }),
  });
  assert.deepEqual(decode(endless), [purposes]);
  const refused: [string, unknown][] = [
    ["named key", Object.assign([purposes], { note: PAYLOAD })],
    ["hidden key", Object.defineProperty([purposes], "__proto__", { value: PAYLOAD })],
    ["accessor entry", Object.defineProperty([purposes], 0, { get: () => assert.fail("the entry accessor ran") })],
    ["only holes", new Array(4_294_967_295)],
    ["array-like", { length: 1, 0: purposes }],
  ];
  for (const [label, input] of refused) refuses(() => decode(input), [FIELD + "array"], label);
  // One hole and one named key have the same count as a dense array, so the missing entry itself is refused.
  const balanced = Object.assign(new Array(1), { note: PAYLOAD });
  refuses(() => decode(balanced), [FIELD + "object"], "hole and named key");
  const timeouts = Object.assign([], { note: PAYLOAD });
  const config = { providerPolicies: observed(timeouts) };
  refuses(() => parseLifecyclePolicy(config), [POLICY, "expected policy array"], "policy list");
});

test("unknown types, stages, actions and purposes are refused without echoing them", () => {
  const cases: [Path, string, string][] = [
    [[], "type", "enum (validation-recorded, "],
    [["evidenceRefs", 0], "purpose", "enum (draft-validation, "],
    [["step", "actualStage"], "value", "enum (draft, validated, "],
    [["step", "permittedNextActions", "value"], "0", "enum (inspect-record, inspect-evidence, review-recovery, "],
    [["step", "confirmation"], "value", "enum (confirmed)"],
    [["step", "finality"], "status", "evidence status"],
    [["step", "ownership", "value", 0, "asset"], "kind", "enum (projectToken, chainAsset)"],
    [["step", "amountsSpent", "value", 0], "units", "base units"],
    [["step", "amountsSpent", "value", 0, "asset"], "decimals", "asset decimals"],
    [["step", "actualStage", "evidence"], "observedAt", "timestamp"],
    [["evidenceRefs", 0], "observedAt", "timestamp"],
    [[], "synthetic", "synthetic marker"],
  ];
  let unprovenCases = 0;
  for (const [path, key, message] of cases) {
    const label = [...path, key].join(".");
    const input = edited(wireEvent(), path, node => { node[key] = PAYLOAD; });
    const [found, ...causes] = messagesOf(() => decodeEvent(input), label);
    assert.ok(found?.startsWith(FIELD + message), label + ": " + found);
    refuses(() => decodeEvent(input), [found], label);
    assert.deepEqual(causes, [], label);
    // An observation without its evidence reference proves nothing, whatever the value says.
    if (at(input, path).status !== "observed") continue;
    const unproven = edited(wireEvent(), path, node => { delete node.evidence; });
    refuses(() => decodeEvent(unproven), [FIELD + "object keys (status, value, evidence)"], label + " without evidence");
    unprovenCases++;
  }
  assert.equal(unprovenCases, 2);
});

test("every two-digit timestamp field accepts its calendar range and nothing else", () => {
  const two = (value: number): string => String(value).padStart(2, "0");
  const fields: [string, (value: string) => string, number, number][] = [
    ["month", value => "2026-" + value + "-01T00:00:00Z", 1, 12],
    ["day", value => "2026-01-" + value + "T00:00:00Z", 1, 31],
    ["April day", value => "2026-04-" + value + "T00:00:00Z", 1, 30],
    ["February day", value => "2026-02-" + value + "T00:00:00Z", 1, 28],
    ["leap February day", value => "2028-02-" + value + "T00:00:00Z", 1, 29],
    ["hour", value => "2026-01-01T" + value + ":00:00Z", 0, 23],
    ["minute", value => "2026-01-01T00:" + value + ":00Z", 0, 59],
    ["second", value => "2026-01-01T00:00:" + value + ".5Z", 0, 59],
    ["offset hour", value => "2026-01-01T00:00:00-" + value + ":00", 0, 23],
    ["offset minute", value => "2026-01-01T00:00:00+00:" + value, 0, 59],
  ];
  for (const [name, spell, first, last] of fields) {
    for (let value = 0; value < 100; value++) {
      const input = spell(two(value));
      if (value >= first && value <= last) assert.equal(timestamp(input), input, name);
      else assert.equal(messagesOf(() => timestamp(input), input).length, 1, input);
    }
  }
});

// ---------------------------------------------------------------------------------------------------------
// JSON text

test("literal checking refuses text that is not JSON and does not quote it", () => {
  for (const input of [
    "", " ", "NaN", "Infinity", "-Infinity", "undefined", "+1", "-", ".5", "1.", "01", "-01", "1e", "0x10",
    "1_000", "1n", "\u0661", "1 2", "[1,]", "{\"a\":1,}", "{a:1}", "'1'", "\"open", "\"\\x31\"", "[1", "1]", "\ufeff1",
    PAYLOAD, "[" + PAYLOAD + "]",
  ]) refuses(() => checkIntegerLiterals(input), [FIELD + "JSON text"], JSON.stringify(input));
  // Deep nesting is valid JSON. The check must not overflow the stack on it; the closed event shape refuses it.
  const nest = (inner: string): string => '{"a":['.repeat(20_000) + inner + "]}".repeat(20_000);
  assert.doesNotThrow(() => checkIntegerLiterals(nest("1")));
  refuses(() => checkIntegerLiterals(nest('{"a":1,"a":1}')), [FIELD + "repeated object name"], "deep repetition");
  refuses(() => decodeEvent(JSON.parse(nest("1"))), [
    FIELD + "object keys (type, launchId, idempotencyKey, evidenceRefs, step)",
  ], "deep event");
});

test("a repeated object name is refused at any depth and in any spelling", () => {
  for (const input of [
    '{"a":1,"a":1}', '{"a":1,"b":2,"a":3}', '{"a":1,"\\u0061":2}', '{"":1,"":2}', '{"1":1,"1":2}',
    '{"__proto__":1,"__proto__":2}', '[[{"x":{"a":[],"a":[]}}]]', '{"a":{"b":1,"c":2},"a":{}}', '{"a":1 ,\n"a"\t: 2}',
    '{"\\"":1,"\\"":2}', '{"' + PAYLOAD + '":1,"' + PAYLOAD + '":2}',
  ]) {
    JSON.parse(input); // Valid JSON: JSON.parse keeps the last value and says nothing.
    refuses(() => checkIntegerLiterals(input), [FIELD + "repeated object name"], input);
  }
  for (const input of [
    "{}", "[]", "1", '"a:b"', '{"a":{"a":{"a":1}}}', '[{"a":1},{"a":1}]', '{"a":"a","b":"\\"a\\":1"}', '{"a":1,"A":2}',
    '{"\u00e9":1,"e\u0301":2}', '{"a:b":":","c":[":"]}', '{"\\\\":1,"\\\\\\"":2}', '{"__proto__":{"a":1},"a":2}',
  ]) assert.doesNotThrow(() => checkIntegerLiterals(input), input);
});

test("a line that repeats a name cannot enter the log with its last value", t => {
  const path = scratchFile(t);
  const event = syntheticEvent("migration-started");
  const line = encodeJSON(new InMemoryEventLog(() => SYNTHETIC_TIME).append(event)) + "\n";
  writeFileSync(path, line);
  assert.deepEqual(new FileEventLog(path, () => SYNTHETIC_TIME).replay().map(entry => entry.event), [event]);
  const type = '"type":"migration-started"';
  for (const [found, repeated] of [
    [type, type + ',"type":"graduation-observed"'],
    ['"finality":{"status":"unknown"}', '"finality":{"status":"unknown"},"finality":' + JSON.stringify(observed("finalized"))],
    ['"value":["inspect-record"]', '"value":["inspect-record"],"value":[]'],
  ]) {
    assert.equal(line.split(found).length, 2, found);
    writeFileSync(path, line.replace(found, repeated));
    refuses(() => new FileEventLog(path, () => SYNTHETIC_TIME), [
      "invalid lifecycle log line 1", FIELD + "repeated object name",
    ], repeated);
  }
});

test("a long text field that was logged can be read back", t => {
  const path = scratchFile(t);
  // Text has no declared length bound. A regular expression over a whole string overflows just below this size.
  const event = { ...syntheticEvent(), launchId: "x".repeat(9_000_000) };
  const entry = new FileEventLog(path, () => SYNTHETIC_TIME).append(event);
  const [replayed] = new FileEventLog(path, () => SYNTHETIC_TIME).replay();
  assert.equal(replayed.id, entry.id);
  assert.ok(replayed.event.launchId === event.launchId); // Not assert.equal: a failure would print the text.
});

test("the encoder refuses values that JSON would replace with null or drop entirely", () => {
  const nothing = (): undefined => undefined;
  for (const number of [NaN, Infinity, -Infinity]) {
    for (const value of [
      number, [number], { a: number }, { a: [{ b: number }] }, Object(number), { a: Object(number) }, { toJSON: () => number },
    ]) refuses(() => encodeJSON(value), [FIELD + "finite number"], String(number));
  }
  for (const value of [undefined, nothing, Symbol(PAYLOAD), { toJSON: nothing }]) {
    refuses(() => encodeJSON(value), [FIELD + "JSON value"], "root " + typeof value);
    refuses(() => encodeJSON({ a: [1, value] }), [FIELD + "JSON array entry"], "entry " + typeof value);
  }
  refuses(() => encodeJSON([1, , 2]), [FIELD + "JSON array entry"], "hole");
  for (const [value, expected] of [
    [null, "null"], [[null], "[null]"], [Object(7), "7"], [[-1n, 0n], '["-1","0"]'], [-0, "0"],
    [Number.MAX_VALUE, "1.7976931348623157e+308"],
    [{ b: 1, a: undefined }, '{"b":1}'], ["\ud800\n\u2028", '"\\ud800\\n\u2028"'],
  ] as const) assert.equal(encodeJSON(value), expected);
});

test("the encoder refuses cycles, runaway nesting and failing conversions without quoting them", () => {
  const cycle: Fields = { [PAYLOAD]: 1 };
  cycle[PAYLOAD] = cycle;
  const ring: unknown[] = [];
  ring.push({ ring });
  const spawn = (): object => ({ toJSON: () => ({ next: spawn() }) });
  let deep: unknown[] = [];
  for (let depth = 0; depth < 20_000; depth++) deep = [deep];
  for (const [label, value] of [
    ["object cycle", cycle], ["array cycle", ring], ["endless conversion", spawn()], ["deep nesting", deep],
    ["failing conversion", { toJSON: () => { throw new Error(PAYLOAD); } }],
    ["event cycle", { ...syntheticEvent(), step: cycle }], ["boxed bigint", { a: Object(1n) }],
  ] as const) refuses(() => encodeJSON(value), [FIELD + "acyclic JSON value"], label);
  // The log reports the same error, and stores nothing.
  const log = new InMemoryEventLog(() => assert.fail("a refused event must not read the clock"));
  refuses(() => log.append({ ...syntheticEvent(), step: cycle } as never), [FIELD + "acyclic JSON value"], "append");
  assert.deepEqual(log.replay(), []);
  // The same object twice is not a cycle, and equal input gives equal bytes on one line.
  const shared = { units: 1n, note: "a\nb" };
  assert.equal(encodeJSON([shared, shared]), '[{"units":"1","note":"a\\nb"},{"units":"1","note":"a\\nb"}]');
  assert.equal(encodeJSON(syntheticEvent()), encodeJSON(syntheticEvent()));
  assert.equal(encodeJSON(syntheticEvent()).includes("\n"), false);
});

// ---------------------------------------------------------------------------------------------------------
// Timing policy

const PROVIDER: Path = ["providerPolicies", "value", 0];
const TIMEOUTS: Path = [...PROVIDER, "timeouts"];

function scratchFile(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-hostile-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "input.synthetic.json");
}

test("contradictory or unproven policies are refused by the parser and by a direct lookup", () => {
  const cases: [string, Path, (node: Fields) => void, string][] = [
    ["allow as a status", [], node => { node.providerPolicies = { status: "allow" }; }, FIELD + "evidence status"],
    ["missing status", [], node => { node.providerPolicies = {}; }, FIELD + "evidence status"],
    ["unknown with a value", ["providerPolicies"], node => { node.status = "unknown"; }, FIELD + "object keys (status)"],
    ["unavailable with a value", TIMEOUTS, node => { node.status = "unavailable"; }, FIELD + "object keys (status, reason)"],
    ["observed policies without evidence", ["providerPolicies"], node => { delete node.evidence; },
      FIELD + "object keys (status, value, evidence)"],
    ["observed timeouts without evidence", TIMEOUTS, node => { delete node.evidence; },
      FIELD + "object keys (status, value, evidence)"],
    ["evidence without a source", [...TIMEOUTS, "evidence"], node => { node.source = ""; }, FIELD + "nonempty string"],
    ["evidence on an impossible day", ["providerPolicies", "evidence"], node => { node.observedAt = "2026-02-30T00:00:00Z"; },
      FIELD + "timestamp calendar date"],
    ["two versions of one provider", ["providerPolicies"], node => {
      const [first] = node.value as Fields[];
      node.value = [first, { ...first, policyVersion: "synthetic-2" }];
    }, "duplicate policy label"],
    ["two durations for one step", TIMEOUTS, node => {
      node.value = [1, 2].map(value => ({ step: "funding", durationMs: observed(value) }));
    }, "duplicate policy label"],
    ["duration as text", PROVIDER, node => { node.migrationWindowMs = observed("5"); }, "expected integer milliseconds"],
    ["stage on a provider", PROVIDER, node => { node.actualStage = PAYLOAD; },
      FIELD + "object keys (providerId, policyVersion, timeouts, migrationWindowMs)"],
    ["review action on a step", [...TIMEOUTS, "value", 0], node => { node.permittedNextActions = [PAYLOAD]; },
      FIELD + "object keys (step, durationMs)"],
    ["verdict on the configuration", [], node => { node.allowed = true; }, FIELD + "object keys (providerPolicies)"],
    ["false synthetic marker", [], node => { node.synthetic = false; }, "invalid synthetic marker"],
    ["accessor", [], node => { Object.defineProperty(node, "synthetic", { get: () => assert.fail("the accessor ran") }); },
      FIELD + "plain data properties"],
    ...PROTOTYPE_KEYS.map((key): [string, Path, (node: Fields) => void, string] => [key, PROVIDER, node => {
      Object.defineProperty(node, key, { value: PAYLOAD, enumerable: true });
    }, FIELD + "object keys (providerId, policyVersion, timeouts, migrationWindowMs)"]),
  ];
  for (const [label, path, change, cause] of cases) {
    const config = edited(syntheticPolicy(), path, change);
    refuses(() => parseLifecyclePolicy(config), [POLICY, cause], label);
    // Another provider's lookup is refused too: the configuration as a whole is not to be trusted.
    for (const id of ["synthetic-provider", "synthetic-other"]) {
      refuses(() => providerTimingPolicy(config, id), [POLICY, cause], label + " for " + id);
    }
  }
  const uncloneable = { providerPolicies: { status: "unknown", note: () => PAYLOAD } } as unknown as LifecyclePolicyConfig;
  refuses(() => providerTimingPolicy(uncloneable, "synthetic-provider"), [POLICY, FIELD + "object keys (status)"], "function");
  assert.deepEqual(providerTimingPolicy(syntheticPolicy(), "synthetic-provider"), observed(at(syntheticPolicy(), PROVIDER)));
});

test("a policy file cannot state two answers or leak its text through an error", t => {
  const path = scratchFile(t);
  const load = (content: string) => (): LifecyclePolicyConfig => {
    writeFileSync(path, content);
    return loadLifecyclePolicy(path);
  };
  const valid = JSON.stringify(syntheticPolicy());
  assert.deepEqual(load(valid)(), syntheticPolicy());
  const unknown = '"providerPolicies":{"status":"unknown"}';
  for (const [label, content] of [
    ["whole policy", valid.replace('"providerPolicies":', unknown + ',"providerPolicies":')],
    ["status", valid.replace('"status":"observed"', '"status":"unknown","status":"observed"')],
    ["duration", valid.replace('"value":1234', '"value":1,"value":1234')],
  ]) {
    assert.notEqual(content, valid, label);
    assert.deepEqual(JSON.parse(content), syntheticPolicy(), label); // JSON.parse alone hides the contradiction.
    refuses(load(content), [UNREADABLE, FIELD + "repeated object name"], label);
  }
  for (const content of [
    "", "{" + unknown, "{" + unknown + "," + PAYLOAD + "}", '{"providerPolicies":' + PAYLOAD + "}", "\ufeff" + valid,
  ]) {
    refuses(load(content), [UNREADABLE, FIELD + "JSON text"], JSON.stringify(content.slice(0, 60)));
  }
  refuses(load(valid.replace("1234", "1234.5")), [UNREADABLE, "expected an exact integer literal"], "fraction");
});
