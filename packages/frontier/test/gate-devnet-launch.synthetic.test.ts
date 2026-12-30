import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluateDevnetLaunch, LAUNCH_GATES, MAX_LAUNCH_EVIDENCE } from "../src/index.js";
import type { DevnetLaunchReport, LaunchEvidence, LaunchGateId, LaunchGateProblem, LaunchRequest } from "../src/index.js";

// Every record is synthetic: no keys, no signing and no network. The tests read only one file, the catalogue.
const ids: readonly LaunchGateId[] = ["G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8", "G9", "G10", "G11"];
const critical: readonly LaunchGateId[] = ["G2", "G3", "G4", "G5", "G7", "G8", "G10", "G11"];
const problems: readonly LaunchGateProblem[] = [
  "not-evaluated", "missing", "malformed", "duplicate", "conflicting",
  "failed", "not-yet-valid", "expired", "different-build", "unreviewed",
];
const MODELS = "two reviewers from different Claude models";
const HUMAN = "qualified named human";
const BUILD = "0a".repeat(20);
const OTHER_BUILD = "0b".repeat(20);
const DIGEST = "0c".repeat(32);
const NOW = "2000-02-29T12:00:00.000Z";

type Fields = Record<string, unknown>;
const record = (gate: LaunchGateId, fields: Partial<LaunchEvidence> = {}): LaunchEvidence => ({
  gate, result: "passed", build: BUILD, evidenceSha256: DIGEST,
  issuedAt: "2000-02-01T00:00:00.000Z", expiresAt: "2000-03-01T00:00:00.000Z",
  reviewers: critical.includes(gate) ? [MODELS, HUMAN] : [], ...fields,
});
const complete = (): LaunchEvidence[] => ids.map(id => record(id));
const request = (evidence: readonly LaunchEvidence[] = complete()): LaunchRequest =>
  ({ network: "devnet", build: BUILD, evaluatedAt: NOW, evidence });
/** Evaluate a complete request, with the given records in place of the valid one for `gate`. */
const evaluateWith = (gate: LaunchGateId, ...replacements: readonly unknown[]) =>
  evaluateDevnetLaunch({ ...request(), evidence: complete().flatMap((valid): unknown[] => valid.gate === gate ? [...replacements] : [valid]) });
const change = (gate: LaunchGateId, fields: Fields): Fields => ({ ...record(gate), ...fields });
const without = (value: object, key: string): Fields => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));

function assertDeepFrozen(value: unknown, path: string) {
  if (typeof value !== "object" || value === null) return;
  assert.ok(Object.isFrozen(value), path + " is not frozen");
  for (const [key, child] of Object.entries(value)) assertDeepFrozen(child, path + "." + key);
}

/** Check the whole report: these gates have exactly these problems and no other gate blocks. */
function assertBlocked(report: DevnetLaunchReport, expected: Partial<Record<LaunchGateId, readonly LaunchGateProblem[]>>, label: string) {
  assert.deepEqual(report.refusals, [], label);
  assert.deepEqual(report.unrecognized, [], label);
  assert.deepEqual(report.gates.map(gate => gate.gate), ids, label);
  for (const gate of report.gates) {
    assert.deepEqual(gate.problems, expected[gate.gate] ?? [], label + ": " + gate.gate);
    assert.equal(gate.blocking, expected[gate.gate] !== undefined, label + ": " + gate.gate);
  }
  assert.deepEqual(report.blocking, ids.filter(id => expected[id] !== undefined), label);
  assert.deepEqual(Object.keys(report.byProblem), problems, label);
  for (const problem of problems) {
    assert.deepEqual(report.byProblem[problem], ids.filter(id => expected[id]?.includes(problem)), label + ": " + problem);
  }
  assert.equal(report.launchReady, Object.keys(expected).length === 0, label);
  assert.equal(report.fenceRelease, false, label);
  assertDeepFrozen(report, label);
}

/** Check a request that was refused as a whole: no gate is judged, so no gate is called missing. */
function assertRefused(input: unknown, refusals: readonly string[], label: string): DevnetLaunchReport {
  const report = evaluateDevnetLaunch(input);
  assert.deepEqual(report.refusals, refusals, label);
  assert.deepEqual(report.gates.map(gate => [gate.gate, gate.blocking, gate.problems, gate.evidence]),
    ids.map(id => [id, true, ["not-evaluated"], []]), label);
  assert.deepEqual(report.byProblem["not-evaluated"], ids, label);
  assert.deepEqual(report.byProblem.missing, [], label);
  assert.deepEqual(report.blocking, ids, label);
  assert.equal(report.launchReady, false, label);
  assert.equal(report.fenceRelease, false, label);
  assertDeepFrozen(report, label);
  return report;
}

test("the launch gates match the checked-in review gates", () => {
  const catalogue = JSON.parse(readFileSync(new URL("../../../../docs/frontier/gates.json", import.meta.url), "utf8")) as Fields[];
  assert.deepEqual(LAUNCH_GATES, catalogue.map(row => ({
    id: row.id, definition: row.definition, signers: row.signers, reviewers: row.missingReviewers ?? [],
  })));
  assert.deepEqual(LAUNCH_GATES.map(gate => gate.id), ids);
  assert.deepEqual(LAUNCH_GATES.filter(gate => gate.reviewers.length > 0).map(gate => gate.id), critical);
  assertDeepFrozen(LAUNCH_GATES, "catalogue");
});

test("one valid reviewed pass per gate for the build is ready and grants nothing", () => {
  const report = evaluateDevnetLaunch(request());
  assertBlocked(report, {}, "complete");
  assert.deepEqual(report, {
    network: "devnet", build: BUILD, evaluatedAt: NOW, refusals: [], unrecognized: [],
    gates: LAUNCH_GATES.map(gate => ({
      gate: gate.id, definition: gate.definition, signers: gate.signers, blocking: false, problems: [], evidence: [record(gate.id)],
    })),
    byProblem: Object.fromEntries(problems.map(problem => [problem, []])),
    blocking: [], launchReady: true, fenceRelease: false,
  });
  // JSON text, as a release script would load it, gives the same report in any record order.
  assert.deepEqual(evaluateDevnetLaunch(JSON.parse(JSON.stringify(request()))), report);
  assert.deepEqual(evaluateDevnetLaunch(request(complete().reverse())), report);
});

test("each gate reports exactly its own missing, failed, expired, other-build or unreviewed evidence", () => {
  for (const id of ids) {
    assertBlocked(evaluateWith(id), { [id]: ["missing"] }, id + " missing");
    const cases: readonly [LaunchGateProblem, Partial<LaunchEvidence>][] = [
      ["failed", { result: "failed" }],
      ["expired", { expiresAt: NOW }],
      ["not-yet-valid", { issuedAt: "2000-02-29T12:00:00.001Z" }],
      ["different-build", { build: OTHER_BUILD }],
    ];
    for (const [problem, fields] of cases) {
      const report = evaluateWith(id, record(id, fields));
      assertBlocked(report, { [id]: [problem] }, id + " " + problem);
      // The report shows the record it judged, so a reader sees which build or time was wrong.
      assert.deepEqual(report.gates[ids.indexOf(id)]!.evidence, [record(id, fields)]);
    }
    // The catalogue asks for both kinds of review on a critical gate and names neither elsewhere.
    for (const reviewers of [[], [MODELS], [HUMAN]] as const) {
      assertBlocked(evaluateWith(id, record(id, { reviewers })), critical.includes(id) ? { [id]: ["unreviewed"] } : {},
        id + " reviewed by " + reviewers.join());
    }
    assertBlocked(evaluateWith(id, record(id, { reviewers: [HUMAN, MODELS] })), {}, id + " reviewed in the other order");
  }
});

test("a launch is ready only for the full set of gates", () => {
  const all = complete();
  let ready = 0;
  for (let mask = 0; mask < 2 ** ids.length; mask += 1) {
    const report = evaluateDevnetLaunch(request(all.filter((_, at) => (mask >> at) % 2 === 1)));
    const absent = ids.filter((_, at) => (mask >> at) % 2 === 0);
    assert.deepEqual(report.byProblem.missing, absent);
    assert.deepEqual(report.blocking, absent);
    assert.equal(report.launchReady, absent.length === 0);
    if (report.launchReady) ready += 1;
  }
  assert.equal(ready, 1);
});

test("a mixed release lists every problem of every gate", () => {
  const report = evaluateDevnetLaunch(request([
    record("G11"),
    record("G8", { result: "failed", build: OTHER_BUILD, expiresAt: "2000-02-02T00:00:00.000Z", reviewers: [] }),
    record("G2", { expiresAt: "2000-02-29T11:59:59.999Z" }),
    record("G4", { build: OTHER_BUILD, reviewers: [MODELS] }),
    record("G5", { result: "failed" }),
    record("G1"), record("G6"), record("G7"), record("G10"),
  ]));
  assertBlocked(report, {
    G2: ["expired"], G3: ["missing"], G4: ["different-build", "unreviewed"], G5: ["failed"],
    G8: ["failed", "expired", "different-build"], G9: ["missing"],
  }, "mixed");
});

test("evidence counts from its issue instant until just before its expiry", () => {
  const at = (evaluatedAt: string) => evaluateDevnetLaunch({ ...request(ids.map(id =>
    record(id, { issuedAt: "2000-02-28T23:59:59.999Z", expiresAt: "2000-02-29T00:00:00.001Z" }))), evaluatedAt });
  const everyGate = (problem: LaunchGateProblem) => Object.fromEntries(ids.map(id => [id, [problem]]));
  assertBlocked(at("2000-02-28T23:59:59.998Z"), everyGate("not-yet-valid"), "before issue");
  assertBlocked(at("2000-02-28T23:59:59.999Z"), {}, "issue instant");
  assertBlocked(at("2000-02-29T00:00:00.000Z"), {}, "last valid instant");
  assertBlocked(at("2000-02-29T00:00:00.001Z"), everyGate("expired"), "expiry instant");
  assertBlocked(at("9999-12-31T23:59:59.999Z"), everyGate("expired"), "long after");
});

test("repeated or conflicting records block a gate that also has a valid pass", () => {
  for (const id of ids) {
    const pass = record(id);
    const cases: readonly [string, LaunchEvidence, readonly LaunchGateProblem[]][] = [
      ["identical", record(id), ["duplicate"]],
      ["another artefact", record(id, { evidenceSha256: "0d".repeat(32) }), ["duplicate"]],
      ["a failure", record(id, { result: "failed" }), ["duplicate", "conflicting", "failed"]],
      ["an old pass", record(id, { build: OTHER_BUILD }), ["duplicate", "different-build"]],
      ["an old failure", record(id, { result: "failed", build: OTHER_BUILD, expiresAt: NOW }),
        ["duplicate", "conflicting", "failed", "expired", "different-build"]],
    ];
    for (const [label, second, expected] of cases) {
      const report = evaluateWith(id, pass, second);
      assertBlocked(report, { [id]: expected }, id + " with " + label);
      assert.deepEqual(report.gates[ids.indexOf(id)]!.evidence, [pass, second]);
      assertBlocked(evaluateWith(id, second, pass), { [id]: expected }, id + " after " + label);
    }
    assertBlocked(evaluateWith(id, pass, change(id, { build: "main" })), { [id]: ["malformed", "duplicate"] }, id + " with a malformed record");
  }
});

test("a record that breaks the contract is malformed and never counts as a pass", () => {
  const changed = (key: string, ...values: readonly unknown[]) =>
    values.map((value): [string, unknown] => [key + " " + String(value), change("G7", { [key]: value })]);
  const cases: readonly [string, unknown][] = [
    ...["result", "build", "evidenceSha256", "issuedAt", "expiresAt", "reviewers"].map((key): [string, unknown] =>
      ["no " + key, without(record("G7"), key)]),
    ["an extra waiver", change("G7", { waived: true })],
    ["a symbol key", { ...record("G7"), [Symbol("waived")]: true }],
    ...changed("result", "PASSED", "passed ", "open", true, null, undefined),
    ...changed("build", BUILD.toUpperCase(), BUILD.slice(1), BUILD + "0", BUILD + "\n", "main", "0".repeat(40), "g" + BUILD.slice(1), BUILD.slice(1) + "g", 0, null),
    ...changed("evidenceSha256", BUILD, DIGEST.toUpperCase(), DIGEST + " ", "0".repeat(64), "", null),
    ...changed("issuedAt", "2000-02-01", "2000-02-01T00:00:00Z", "2000-02-01T00:00:00.000+00:00", "2000-02-01T24:00:00.000Z",
      "1999-02-29T00:00:00.000Z", "1999-02-30T00:00:00.000Z", "+002000-02-01T00:00:00.000Z", " 2000-02-01T00:00:00.000Z", 949363200000, null),
    ...changed("expiresAt", "never", "2000-13-01T00:00:00.000Z", Infinity, null),
    ["a window that ends as it starts", change("G7", { issuedAt: NOW, expiresAt: NOW })],
    ["a window that ends before it starts", change("G7", { issuedAt: "2000-02-28T00:00:00.000Z", expiresAt: "2000-02-27T00:00:00.000Z" })],
    ["a single reviewer text", change("G7", { reviewers: MODELS })],
    ["an unknown reviewer", change("G7", { reviewers: [MODELS, "one agent"] })],
    ["a repeated reviewer", change("G7", { reviewers: [HUMAN, HUMAN] })],
    ["a third reviewer", change("G7", { reviewers: [MODELS, HUMAN, HUMAN] })],
    ["a reviewer map", change("G7", { reviewers: { 0: MODELS, 1: HUMAN, length: 2 } })],
    ["a hole in the reviewers", change("G7", { reviewers: Object.assign(new Array(2), { 0: MODELS }) })],
  ];
  assert.equal(new Set(cases.map(([label]) => label)).size, cases.length);
  for (const [label, evidence] of cases) {
    const report = evaluateWith("G7", evidence);
    assertBlocked(report, { G7: ["malformed"] }, label);
    assert.deepEqual(report.gates[6]!.evidence, [], label);
  }
});

test("a record that names no catalogue gate keeps a complete launch from being ready", () => {
  const strangers: readonly unknown[] = [
    change("G1", { gate: "G0" }), change("G1", { gate: "G12" }), change("G1", { gate: "g1" }), change("G1", { gate: "G1 " }),
    change("G1", { gate: 1 }), change("G1", { gate: ["G1"] }), change("G1", { gate: new String("G1") }), change("G1", { gate: "toString" }),
    without(record("G1"), "gate"), {}, [], [record("G1")], null, "G1", 1, true, Object.create(record("G1")),
  ];
  for (const [at, stranger] of strangers.entries()) {
    const report = evaluateDevnetLaunch({ ...request(), evidence: [stranger, ...complete(), stranger] });
    assert.deepEqual(report.refusals, ["unrecognized-evidence"], `stranger ${at}`);
    assert.deepEqual(report.unrecognized, [0, 12], `stranger ${at}`);
    // The gates are still judged, so the report names the one thing to fix.
    assert.deepEqual(report.blocking, [], `stranger ${at}`);
    assert.equal(report.launchReady, false, `stranger ${at}`);
    assertDeepFrozen(report, `stranger ${at}`);
  }
  const partial = evaluateDevnetLaunch({ ...request(), evidence: [change("G3", { gate: "G03" }), record("G4", { result: "failed" })] });
  assert.deepEqual(partial.byProblem.missing, ids.filter(id => id !== "G4"));
  assert.deepEqual(partial.byProblem.failed, ["G4"]);
  assert.deepEqual(partial.unrecognized, [0]);
});

test("a request with an unclear scope is refused before any gate is judged", () => {
  const { evidence, ...rest } = request();
  for (const input of [undefined, null, true, "devnet", 11, evidence, {}, new Map(), () => request(), Object.create(request()), rest,
    { ...request(), requiredGates: ["G1"] }, { ...request(), waivers: [] }, { ...request(), [Symbol("force")]: true }]) {
    const report = assertRefused(input, ["request"], String(typeof input));
    assert.deepEqual([report.build, report.evaluatedAt], [null, null]);
  }
  for (const network of ["mainnet", "mainnet-beta", "localnet", "Devnet", "devnet ", "", null, 0, ["devnet"]]) {
    const report = assertRefused({ ...request(), network }, ["network"], "network " + String(network));
    assert.equal(report.network, "devnet");
  }
  for (const build of [BUILD.toUpperCase(), BUILD.slice(0, 7), "HEAD", "0".repeat(40), DIGEST, null, 0]) {
    assert.equal(assertRefused({ ...request(), build }, ["build"], "build " + String(build)).build, null);
  }
  for (const evaluatedAt of ["now", "2000-02-29", "2001-02-29T12:00:00.000Z", 951825600000, new Date(NOW), null]) {
    assert.equal(assertRefused({ ...request(), evaluatedAt }, ["evaluated-at"], "time " + String(evaluatedAt)).evaluatedAt, null);
  }
  const lists: readonly unknown[] = [
    null, "G1", {}, { ...complete(), length: 11 }, new Set(complete()), new Array(3), [...complete(), undefined],
    Object.assign(complete(), { note: "extra" }),
  ];
  for (const [at, list] of lists.entries()) assertRefused({ ...request(), evidence: list }, ["evidence"], `list ${at}`);
  // Every reason is listed at once, and the fields that could be read are still shown.
  const report = assertRefused({ network: "mainnet-beta", build: BUILD, evaluatedAt: "", evidence: null },
    ["network", "evaluated-at", "evidence"], "several");
  assert.deepEqual([report.build, report.evaluatedAt], [BUILD, null]);
});

test("the evidence list has a fixed size limit", () => {
  const list = (length: number) => Array.from({ length }, (_, at) => record(ids[at % ids.length]!));
  assert.equal(MAX_LAUNCH_EVIDENCE, 64);
  assertBlocked(evaluateDevnetLaunch(request(list(64))), Object.fromEntries(ids.map(id => [id, ["duplicate"]])), "at the limit");
  assertRefused(request(list(65)), ["evidence"], "over the limit");
  // The length is checked before the entries, so an enormous sparse list costs nothing.
  assertRefused({ ...request(), evidence: new Array(2 ** 32 - 1) }, ["evidence"], "enormous");
});

test("getters, proxies and planted prototype values are refused and never run", () => {
  let calls = 0;
  const called = (): never => { calls += 1; throw new Error("synthetic trap"); };
  const traps = Object.fromEntries(Reflect.ownKeys(Reflect).filter(key => typeof key === "string").map(key => [key, called]));
  const trapped = (target: object) => new Proxy(target, traps);
  const getter = (target: object, key: string) => Object.defineProperty({ ...target }, key, { enumerable: true, get: called });
  const revoked = Proxy.revocable([], {});
  revoked.revoke();

  assertRefused(trapped(request()), ["request"], "proxy request");
  for (const key of ["network", "build", "evaluatedAt", "evidence"]) assertRefused(getter(request(), key), ["request"], key + " getter");
  assertRefused({ ...request(), evidence: trapped(complete()) }, ["evidence"], "proxy list");
  assertRefused({ ...request(), evidence: revoked.proxy }, ["evidence"], "revoked list");
  assertRefused({ ...request(), evidence: Object.defineProperty(complete(), "0", { enumerable: true, get: called }) }, ["evidence"], "getter entry");
  for (const key of ["result", "build", "evidenceSha256", "issuedAt", "expiresAt", "reviewers"]) {
    assertBlocked(evaluateWith("G5", getter(record("G5"), key)), { G5: ["malformed"] }, key + " getter");
  }
  for (const reviewers of [trapped([MODELS, HUMAN]), revoked.proxy]) {
    assertBlocked(evaluateWith("G5", change("G5", { reviewers })), { G5: ["malformed"] }, "proxy reviewers");
  }
  const hidden = Object.defineProperty({ ...record("G5") }, "result", { enumerable: false, value: "passed" });
  assertBlocked(evaluateWith("G5", hidden), { G5: ["malformed"] }, "hidden result");
  for (const stranger of [trapped(record("G5")), revoked.proxy, getter(record("G5"), "gate")]) {
    const report = evaluateWith("G5", stranger);
    assert.deepEqual([report.unrecognized, report.byProblem.missing, report.launchReady], [[4], ["G5"], false]);
  }
  assert.equal(calls, 0);

  // A value planted on Object.prototype must not stand in for a getter's value or an absent field.
  const subjects = [getter(record("G5"), "result"), without(record("G5"), "result")];
  const names = ["result", "value"];
  let reports: readonly DevnetLaunchReport[];
  try {
    // `value` goes last: once it is planted, `defineProperty` refuses every getter.
    for (const name of names) Object.defineProperty(Object.prototype, name, { configurable: true, value: "passed" });
    reports = subjects.map(value => evaluateWith("G5", value));
  } finally {
    for (const name of names) Reflect.deleteProperty(Object.prototype, name);
  }
  for (const report of reports) assertBlocked(report, { G5: ["malformed"] }, "planted value");
  assert.equal(calls, 0);
});

test("a report keeps its verdict when the request changes afterwards", () => {
  const evidence = complete().map(entry => ({ ...entry, reviewers: [...entry.reviewers] }));
  const input = { ...request(), evidence };
  const before = structuredClone(input);
  const report = evaluateDevnetLaunch(input);
  assert.deepEqual(input, before);
  for (const entry of evidence) {
    entry.result = "failed";
    entry.reviewers.length = 0;
  }
  evidence.length = 0;
  assertBlocked(report, {}, "after the change");
  assert.deepEqual(report.gates.map(gate => gate.evidence), complete().map(entry => [entry]));
  assert.throws(() => { (report as { launchReady: boolean }).launchReady = false; }, TypeError);
});
