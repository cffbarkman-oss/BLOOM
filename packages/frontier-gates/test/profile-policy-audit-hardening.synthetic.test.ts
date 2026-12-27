import test from "node:test";
import assert from "node:assert/strict";
import { encodeBase58 } from "@bark/solana";
import { summarizeGateProfilePolicy, type GateProfilePolicyInput, type GateProfilePolicySummary }
  from "../src/profile-policy-audit.js";

// Hostile and malformed input for the dry run. profile-policy-audit.synthetic.test.ts covers parity with the
// real gates. Everything here is synthetic: no key, file, environment variable or network is used.
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const PIN = encodeBase58(new Uint8Array(32).fill(42));
const STORE = "ASSUME-Q08-SYNTHETIC-STORE";
// Every name a plain object answers without owning it: __proto__, constructor, toString and nine more.
const RESERVED = Object.getOwnPropertyNames(Object.prototype);

type Json = Record<string, unknown>;
type Name = "assumptions" | "decisions" | "ownerAnswers";
const NAMES: readonly Name[] = ["assumptions", "decisions", "ownerAnswers"];
function synthetic(): Record<Name, Json[]> {
  return {
    assumptions: [{ id: STORE, question: "Q08", profiles: ["test", "localnet"], source: "synthetic row",
      assumed: "synthetic store", restriction: "tests only", decision: "Q08" }],
    decisions: [{ question: "Q08", status: "answered", source: "synthetic", answeredOn: "2026-12-23", fenceRelease: false }],
    ownerAnswers: [{ id: "Q08", qid: "Q08", status: "answered", source: "Charlie via T3", date: "2026-12-23" }],
  };
}
// Every section is requested and passes, so one hostile value decides each case.
function admittedInput() {
  return { profile: "localnet" as unknown, cluster: { target: "localnet", genesisHash: PIN, localGenesis: PIN } as unknown,
    decisions: [] as unknown, assumptions: [STORE] as unknown, registers: synthetic() as unknown,
    flags: { F06: "off" } as unknown };
}
const summarize = (input: unknown): GateProfilePolicySummary => summarizeGateProfilePolicy(input as GateProfilePolicyInput);
const store = (registers: unknown, id: unknown = STORE) =>
  summarize({ profile: "test", assumptions: [id], registers }).assumptions[0];
const refused = (reason: string, question: string | null = null, id: string | null = STORE) =>
  ({ id, question, verdict: "refused", reason });
const resolved = { id: STORE, question: "Q08", verdict: "assumed", reason: null };

// Moves one own field of a record onto its prototype, where a plain read would find it.
function inherit(record: Json, field: string): Json {
  const { [field]: value, ...own } = record;
  return Object.setPrototypeOf(own, { [field]: value });
}
function polluted<T>(target: object, key: string, value: unknown, run: () => T): T {
  Object.defineProperty(target, key, { value, configurable: true, writable: true });
  try { return run(); } finally { delete (target as Json)[key]; }
}
const boom = () => { throw new Error("hostile read"); };
const hostileProxy = () => new Proxy({}, { get: boom, has: boom, ownKeys: boom, getOwnPropertyDescriptor: boom });
function revoked(target: object): object {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}
const throwing = (field: string, rest: Json = {}): Json =>
  Object.defineProperty({ ...rest }, field, { get: boom, enumerable: true });
// No entry is a valid section, list, map or value anywhere in the input.
const hostile = (): unknown[] => [null, 0, 1, NaN, 1n, true, false, "", "Q08", "__proto__", Symbol("off"), () => "off",
  new Map([["F06", "localnet"]]), new Set(["Q08"]), new Date(0), new String("off"), hostileProxy(), revoked({}), revoked([])];

test("names from Object.prototype match no target, question, assumption or flag", () => {
  assert.ok(["__proto__", "constructor", "toString"].every(name => RESERVED.includes(name)));
  for (const name of RESERVED) {
    const summary = summarize({ profile: "test", cluster: { target: name, genesisHash: DEVNET }, decisions: [name],
      assumptions: [name], registers: synthetic(), flags: { [name]: "test" } });
    assert.deepEqual(summary.blockers, [
      { check: "cluster", subject: null, reason: "unknown-target" },
      { check: "decision", subject: name, reason: "unknown-question" },
      { check: "assumption", subject: name, reason: "not-registered" },
      { check: "flag", subject: name, reason: "unknown-item" },
    ], name);
    assert.equal(summary.admitted, false);
    assert.deepEqual(summarize({ profile: name }).blockers.map(blocker => blocker.reason), ["unsupported", "profile-refused"]);
  }
});

test("a register row cannot make a reserved name into a question or an assumption", () => {
  for (const name of [...RESERVED, "Q00", "Q18", "N4", "q08", ""]) {
    // All rows agree on the name, as decisions.ts demands.
    const id = "ASSUME-" + name + "-STORE";
    const registers = synthetic();
    Object.assign(registers.assumptions[0], { id, question: name, decision: name });
    registers.decisions[0].question = name;
    Object.assign(registers.ownerAnswers[0], { id: name, qid: name });
    assert.deepEqual(store(registers, id), refused("unknown-question", name, id));
    // A row registered under the bare name fails the id rule.
    const bare = synthetic();
    bare.assumptions[0].id = name;
    assert.deepEqual(store(bare, name), refused("id-prefix-mismatch", "Q08", name));
    // An owner decision by that name is looked up among own rows only.
    const orphan = synthetic();
    orphan.assumptions[0].decision = name;
    assert.deepEqual(store(orphan), refused(name === "" ? "incomplete-row" : "owner-answer-missing", "Q08"));
  }
});

test("a field that a row only inherits makes the registers malformed", () => {
  assert.deepEqual(store(synthetic()), resolved);
  let checked = 0;
  for (const name of NAMES) {
    for (const field of Object.keys(synthetic()[name][0])) {
      const registers = synthetic();
      registers[name][0] = inherit(registers[name][0], field);
      assert.equal(registers[name][0][field] !== undefined, true);
      assert.deepEqual(store(registers), refused("registers-malformed"), name + "." + field);
      checked++;
    }
    assert.deepEqual(store(inherit(synthetic(), name)), refused("registers-malformed"), name);
  }
  assert.equal(checked, 17);
  // An inherited second record must not vanish: the honest row alone would resolve.
  const hidden = synthetic();
  hidden.decisions.push(inherit({ ...hidden.decisions[0], fenceRelease: true }, "question"));
  assert.deepEqual(store(hidden), refused("registers-malformed"));
  // Rows without any prototype are ordinary rows.
  const bare = synthetic();
  for (const name of NAMES) bare[name] = bare[name].map(row => Object.assign(Object.create(null), row));
  assert.deepEqual(store(bare), resolved);
});

test("a polluted prototype supplies no evidence", () => {
  const missing = (name: Name, field: string) => {
    const registers = synthetic();
    delete registers[name][0][field];
    return registers;
  };
  for (const [name, field, value] of [["decisions", "fenceRelease", false], ["assumptions", "decision", "Q08"],
    ["ownerAnswers", "source", "Charlie via T3"]] as const) {
    const registers = missing(name, field);
    assert.deepEqual(polluted(Object.prototype, field, value, () => store(registers)), refused("registers-malformed"), field);
    assert.equal(store(registers).verdict, "refused", field);
  }
  const unset = polluted(Object.prototype, "nodeTestWorker", true, () => summarize({ profile: undefined }));
  assert.deepEqual(unset.profile, { verdict: "refused", value: null, source: null, reason: "unset" });
  const named = polluted(Object.prototype, "profile", "test", () => summarize({ nodeTestWorker: true }));
  assert.deepEqual(named.profile, { verdict: "refused", value: null, source: null, reason: "unsupported" });
  const cluster = { target: "localnet", genesisHash: PIN };
  const pinned = polluted(Object.prototype, "localGenesis", PIN, () => summarize({ profile: "localnet", cluster }));
  assert.deepEqual(pinned.cluster, { target: "localnet", verdict: "refused", reason: "genesis-mismatch" });
  // An inherited name is no flag. It enables and disables nothing, and an own value decides alone.
  for (const value of ["test", "off", "mainnet"]) {
    const run = (flags: Json) => polluted(Object.prototype, "F06", value, () => summarize({ profile: "test", flags }));
    assert.deepEqual([run({}).flags, run({}).root.verdict], [[], "loads"]);
    assert.deepEqual(run({ F06: "off" }).flags, [{ item: "F06", verdict: "disabled", reason: null }]);
    assert.deepEqual(run({ F06: "devnet" }).flags, [{ item: "F06", verdict: "refused", reason: "invalid-value" }]);
    assert.deepEqual(run({ F06: "test" }).flags, [{ item: "F06", verdict: "enabled", reason: null }]);
  }
  // A hole in a register reads its row from Array.prototype.
  const sparse = { ...synthetic(), decisions: new Array(1) };
  assert.deepEqual(polluted(Array.prototype, "0", synthetic().decisions[0], () => store(sparse)), refused("registers-malformed"));
  assert.ok([...Object.keys(synthetic().decisions[0]), "decision", "nodeTestWorker", "profile", "localGenesis", "F06"]
    .every(key => !(key in {})) && !("0" in []));
});

test("an inherited section is refused, never read and never skipped", () => {
  const control = admittedInput();
  assert.equal(summarize(control).admitted, true);
  const reasons: Record<keyof typeof control, string[]> = {
    profile: ["unsupported", "profile-refused", "profile-refused", "profile-refused", "profile-refused"],
    cluster: ["unknown-target"], decisions: ["requests-malformed"], assumptions: ["requests-malformed"],
    registers: ["registers-malformed"], flags: ["flags-malformed", "invalid-flag"],
  };
  for (const [section, expected] of Object.entries(reasons)) {
    const summary = summarize(inherit(admittedInput(), section));
    assert.deepEqual(summary.blockers.map(blocker => blocker.reason), expected, section);
    assert.equal(summary.admitted, false, section);
  }
  // The worker stand-in covers an unset profile only, not one hidden on the prototype.
  for (const profile of ["mainnet", "devnet"]) {
    assert.equal(summarize(inherit({ profile, nodeTestWorker: true }, "profile")).profile.reason, "unsupported");
  }
  const worker = summarize(inherit({ nodeTestWorker: true }, "nodeTestWorker")).profile;
  assert.deepEqual([worker.verdict, worker.reason], ["refused", "unset"]);
});

test("a register that is no dense list of keyed rows refuses every assumption", () => {
  const holed = (rows: Json[]) => { const copy: Json[] = []; copy[1] = rows[0]; return copy; };
  let checked = 0;
  for (const name of NAMES) {
    const row = synthetic()[name][0];
    const lists: unknown[] = [...hostile(), undefined, {}, { 0: row, length: 1 }, new Set([row]), holed([row]), new Array(3),
      ...hostile().map(value => [row, value]), [row, undefined], [row, [row]], [[row]],
      [throwing("source", row)], [throwing(Object.keys(row)[0], row)]];
    for (const value of lists) {
      const summary = summarize({ profile: "test", assumptions: [STORE, "ASSUME-Q08-NONE"], registers: { ...synthetic(), [name]: value } });
      assert.deepEqual(summary.assumptions, [refused("registers-malformed"), refused("registers-malformed", null, "ASSUME-Q08-NONE")]);
      assert.equal(summary.admitted, false);
      checked++;
    }
  }
  assert.ok(checked > 140);
  for (const registers of [...hostile(), {}, [], [synthetic()]]) assert.deepEqual(store(registers), refused("registers-malformed"));
  assert.deepEqual(store(undefined), refused("registers-unavailable"));
});

test("each malformed field of a register row has its own refusal", () => {
  const blank: unknown[] = [undefined, null, "", " \t", 0, 1, true, ["Q08"], { id: "Q08" }, new String("Q08"), Symbol("Q08")];
  const cases: [Name, string, unknown[], string, string | null][] = [
    ["assumptions", "id", blank, "not-registered", null],
    ["assumptions", "question", blank.filter(value => typeof value !== "string"), "incomplete-row", null],
    ["assumptions", "source", blank, "incomplete-row", "Q08"],
    ["assumptions", "assumed", blank, "incomplete-row", "Q08"],
    ["assumptions", "restriction", blank, "incomplete-row", "Q08"],
    ["assumptions", "decision", blank, "incomplete-row", "Q08"],
    ["assumptions", "profiles", [...blank, new Set(["test"]), { 0: "test", length: 1, includes: () => true }, ["test", "mainnet"],
      ["test", "constructor"], ["test", undefined], [["test"]], Object.assign(new Array(2), { 1: "test" })], "incomplete-row", "Q08"],
    ["assumptions", "profiles", [[], ["devnet"], Object.assign(["devnet"], { includes: () => true })], "profile-not-in-scope", "Q08"],
    ["decisions", "question", blank, "decision-record-missing", "Q08"],
    ["decisions", "fenceRelease", [undefined, null, 0, "", "false", true, new Boolean(false)], "fence-released", "Q08"],
    ["decisions", "status", [...blank, "Answered", "unanswered"], "decision-record-incomplete", "Q08"],
    ["decisions", "source", blank, "decision-record-incomplete", "Q08"],
    ["decisions", "answeredOn", blank, "decision-record-incomplete", "Q08"],
    ["ownerAnswers", "id", blank, "owner-answer-missing", "Q08"],
    ["ownerAnswers", "qid", blank, "owner-answer-missing", "Q08"],
    ["ownerAnswers", "status", [...blank, "Answered", "unanswered"], "owner-answer-unrecorded", "Q08"],
    ["ownerAnswers", "source", [...blank, "charlie via t3"], "owner-answer-unrecorded", "Q08"],
    // A truthy date passes here as in decisions.ts, which an older test pins for both gates.
    ["ownerAnswers", "date", [undefined, null, "", 0, false], "owner-answer-unrecorded", "Q08"],
  ];
  for (const [name, field, values, reason, question] of cases) {
    for (const value of values) {
      const registers = synthetic();
      registers[name][0][field] = value;
      assert.deepEqual(store(registers), refused(reason, question), name + "." + field + " " + typeof value);
    }
  }
  // Two rows that both lack the owner decision id do not match each other.
  const nameless = synthetic();
  delete nameless.assumptions[0].decision;
  delete nameless.ownerAnswers[0].id;
  assert.deepEqual(store(nameless), refused("incomplete-row", "Q08"));
});

test("malformed request lists are refused whole, and only undefined means none", () => {
  const holed: unknown[] = [];
  holed[1] = STORE;
  const lists: unknown[] = [...hostile(), {}, { length: 0 }, holed, new Array(2), throwing("0", { length: 1 }),
    Object.defineProperty([STORE], 0, { get: boom })];
  for (const value of lists) {
    const summary = summarize({ profile: "test", decisions: value, assumptions: value, registers: synthetic() });
    assert.deepEqual(summary.decisions, [{ question: null, verdict: "refused", reason: "requests-malformed" }]);
    assert.deepEqual(summary.assumptions, [refused("requests-malformed", null, null)]);
    assert.deepEqual(summary.blockers, ["decision", "assumption"].map(check => ({ check, subject: null, reason: "requests-malformed" })));
    assert.equal(summary.admitted, false);
    const unset = summarize({ decisions: value, assumptions: value });
    assert.deepEqual([...unset.decisions, ...unset.assumptions].map(verdict => verdict.reason), ["profile-refused", "profile-refused"]);
  }
  for (const none of [undefined, []]) {
    const summary = summarize({ profile: "test", decisions: none, assumptions: none });
    assert.deepEqual([summary.admitted, summary.decisions, summary.assumptions], [true, [], []]);
  }
  // A list method the caller replaced decides nothing.
  const muted = Object.assign(["Q03"], { map: () => [], [Symbol.iterator]: () => [][Symbol.iterator]() });
  assert.deepEqual(summarize({ profile: "test", decisions: muted }).blockers,
    [{ check: "decision", subject: "Q03", reason: "owner-decision-pending" }]);
});

test("a malformed flag map is refused and blocks the root import", () => {
  const maps: unknown[] = [...hostile(), [], ["off"], { F06: "off", [Symbol("F07")]: "test" }];
  for (const flags of maps) {
    const summary = summarize({ profile: "test", flags });
    assert.deepEqual(summary.flags, [{ item: null, verdict: "refused", reason: "flags-malformed" }]);
    assert.deepEqual(summary.root, { verdict: "refused", reason: "invalid-flag" });
    assert.deepEqual(summary.blockers, [{ check: "flag", subject: null, reason: "flags-malformed" },
      { check: "root", subject: null, reason: "invalid-flag" }]);
    assert.equal(summary.admitted, false);
    assert.deepEqual(summarize({ flags }).flags, [{ item: null, verdict: "refused", reason: "profile-refused" }]);
  }
  for (const flags of [undefined, {}, Object.create(null)]) {
    assert.deepEqual([summarize({ profile: "test", flags }).admitted, summarize({ profile: "test", flags }).flags], [true, []]);
  }
  // An own undefined is listed as off. A hidden entry counts. A value that cannot be read is not "off".
  assert.deepEqual(summarize({ profile: "test", flags: { F06: undefined } }).flags,
    [{ item: "F06", verdict: "disabled", reason: null }]);
  const hidden = Object.defineProperty({}, "F06", { value: "test", enumerable: false });
  assert.deepEqual(summarize({ profile: "test", flags: hidden }).flags, [{ item: "F06", verdict: "enabled", reason: null }]);
  assert.deepEqual(summarize({ profile: "test", flags: throwing("F06") }).flags,
    [{ item: "F06", verdict: "refused", reason: "invalid-value" }]);
});

test("a malformed cluster request is refused with a stated reason", () => {
  const at = (cluster: unknown) => summarize({ profile: "test", cluster }).cluster;
  const verdict = (reason: string, target: string | null = "localnet") => ({ target, verdict: "refused", reason });
  const request = { target: "localnet", genesisHash: PIN, localGenesis: PIN };
  assert.deepEqual(at(request), { target: "localnet", verdict: "admitted", reason: null });
  for (const value of [...hostile(), {}, [], ["localnet", PIN, PIN]]) assert.deepEqual(at(value), verdict("unknown-target", null));
  for (const value of hostile()) {
    assert.deepEqual(at({ ...request, target: value }), verdict("unknown-target", null));
    assert.deepEqual(at({ ...request, genesisHash: value }), verdict(value === null ? "genesis-unavailable" : "genesis-malformed"));
    assert.deepEqual(at({ ...request, localGenesis: value }), verdict("genesis-mismatch"));
  }
  for (const make of [(field: string) => inherit(request, field), (field: string) => throwing(field, request)]) {
    assert.deepEqual(at(make("target")), verdict("unknown-target", null));
    assert.deepEqual(at(make("genesisHash")), verdict("genesis-malformed"));
    assert.deepEqual(at(make("localGenesis")), verdict("genesis-mismatch"));
  }
  assert.equal(summarize({ profile: "test", cluster: undefined }).cluster, null);
});

test("no hostile value in any slot throws or is admitted", () => {
  assert.equal(summarize(admittedInput()).admitted, true);
  type Slot = keyof ReturnType<typeof admittedInput>;
  const sections = Object.keys(admittedInput()) as Slot[];
  let checked = 0;
  for (const value of hostile()) {
    const inputs = sections.map(slot => ({ ...admittedInput(), [slot]: value }) as unknown);
    for (const input of [...inputs, { ...admittedInput(), flags: { F06: value } }, { ...admittedInput(), decisions: [value] },
      { ...admittedInput(), assumptions: [value] }, value]) {
      const summary = summarize(input);
      assert.equal(summary.admitted, false);
      assert.ok(summary.blockers.length > 0 && summary.blockers.every(blocker => typeof blocker.reason === "string"));
      checked++;
    }
    // Only the exact boolean lets an unset profile stand in.
    assert.equal(summarize({ nodeTestWorker: value }).profile.verdict, value === true ? "admitted" : "refused");
  }
  assert.equal(checked, hostile().length * 10);
});

function permutations<T>(items: readonly T[]): T[][] {
  return items.length < 2 ? [[...items]]
    : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [item, ...rest]));
}

test("flag order depends on the names alone, for every insertion order", () => {
  // Code-unit order puts capitals first and a surrogate pair before U+FFFD, unlike any real locale sort.
  const sorted = ["F02", "F17", "Z", "__proto__", "a", "\u{1f600}", "\ufffd"];
  const orders = permutations(sorted);
  const run = (names: string[]) => {
    const flags: Json = {};
    for (const name of names) Object.defineProperty(flags, name, { value: "off", enumerable: true });
    return summarize({ profile: "devnet", flags });
  };
  const first = run(sorted);
  assert.deepEqual(first.flags.map(flag => flag.item), sorted);
  assert.deepEqual(first.blockers.map(blocker => blocker.subject), sorted.slice(2));
  assert.equal(orders.length, 5040);
  for (const names of orders) assert.deepEqual(run(names), first);
});

test("register row order changes no verdict, and requests keep their order", () => {
  const registers = synthetic();
  const twin = "ASSUME-Q08-TWIN";
  registers.assumptions.push({ ...registers.assumptions[0], id: twin }, { ...registers.assumptions[0], id: twin },
    { ...registers.assumptions[0], id: "ASSUME-Q03-SYNTHETIC", question: "Q03", decision: "Q03" });
  registers.decisions.push({ question: "Q03", status: "unanswered", source: null, answeredOn: null, fenceRelease: true });
  registers.ownerAnswers.push({ id: "Q03", qid: "Q03", status: "unanswered", note: "synthetic open note" });
  const ids = [twin, STORE, "ASSUME-Q03-SYNTHETIC"];
  const expected = [refused("duplicate-id", null, twin), resolved, refused("fence-released", "Q03", "ASSUME-Q03-SYNTHETIC")];
  let checked = 0;
  for (const assumptions of permutations(registers.assumptions)) {
    for (const decisions of permutations(registers.decisions)) for (const ownerAnswers of permutations(registers.ownerAnswers)) {
      assert.deepEqual(summarize({ profile: "test", assumptions: ids, registers: { assumptions, decisions, ownerAnswers } }).assumptions,
        expected);
      checked++;
    }
  }
  assert.equal(checked, 96);
  for (const order of permutations([0, 1, 2])) {
    const summary = summarize({ profile: "test", assumptions: order.map(i => ids[i]), registers });
    assert.deepEqual(summary.assumptions, order.map(i => expected[i]));
  }
});

test("the audit writes nothing, shares nothing and reads no value twice", () => {
  const writes: string[] = [];
  const reads: string[] = [];
  const watched = <T extends object>(target: T, at: string): T => new Proxy(target, {
    get(object, key, receiver) {
      const value = Reflect.get(object, key, receiver);
      const path = at + "." + String(key);
      if (Object.hasOwn(object, key) && key !== "length") reads.push(path);
      return typeof value === "object" && value !== null ? watched(value, path) : value;
    },
    set(_, key) { writes.push("set " + at + "." + String(key)); return false; },
    defineProperty(_, key) { writes.push("define " + at + "." + String(key)); return false; },
    deleteProperty(_, key) { writes.push("delete " + at + "." + String(key)); return false; },
    setPrototypeOf() { writes.push("prototype " + at); return false; },
    preventExtensions() { writes.push("freeze " + at); return false; },
  });
  const source = { ...admittedInput(), decisions: ["Q03", "Q01"], flags: { z: "off", F09: "localnet", F02: "off", a: "off" } };
  const before = structuredClone(source);
  const summary = summarize(watched(source, "input"));
  assert.deepEqual(writes, []);
  assert.deepEqual(source, before);
  // The caller's key order is untouched too.
  assert.deepEqual(Object.keys(source.flags), ["z", "F09", "F02", "a"]);
  assert.ok(reads.includes("input.registers.decisions.0.fenceRelease") && reads.includes("input.flags.F09"));
  assert.deepEqual(reads.filter((path, i) => reads.indexOf(path) !== i), []);
  assert.deepEqual(summarize(source), summary);
  // Later changes to the input leave an earlier summary alone.
  const kept = structuredClone(summary);
  source.decisions.length = 0;
  source.flags.F09 = "off";
  (source.registers as Record<Name, Json[]>).assumptions[0].question = "Q01";
  assert.deepEqual(summary, kept);
  assert.notDeepEqual(summarize(source), kept);
});
