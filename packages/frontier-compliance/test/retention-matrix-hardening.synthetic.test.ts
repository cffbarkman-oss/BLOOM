import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "node:util";
import type { MatrixSource } from "../src/hooks.js";
import {
  summarizeComplianceRetentionMatrix, type AcceptanceCheck, type ComplianceBlocker, type ComplianceHookProfile,
  type ComplianceRetentionMatrixInput, type PublicationProbe, type RetentionCheck, type RetentionFault,
} from "../src/retention-matrix.js";
import type { Acceptance, Terms } from "../src/review.js";
import { matrixFixture } from "../test-kit/index.js";

// Synthetic fixtures only: no keys, no network, no real subjects. Every clock is a literal.
const subject = "synthetic-subject", at = "2026-01-01T00:00:00.000Z";
const invalid = { name: "Error", message: "compliance-matrix-input-invalid" };
const terms: Terms = Object.freeze({ scope: "synthetic-publication", version: "V1", hash: "c".repeat(64) });
const accepted: Acceptance = Object.freeze({ synthetic: true, lane: "synthetic", profile: "test", subject, ...terms, acceptedAt: 100n });
const filed = Object.freeze({ matrixVersion: "M1", recordClass: "class-A", purpose: "purpose-A" });
const schedule = Object.freeze({ ...filed, duration: 30n });
const permitAll = matrixFixture("listing-admit");

/** A value the types forbid, handed over as a careless or hostile host would. */
const forced = <T>(value: unknown): T => value as T;
const text = (value: unknown) => inspect(value, { depth: null, maxArrayLength: null, breakLength: Infinity });
const term = (id: string, change: Partial<AcceptanceCheck> = {}): AcceptanceCheck => ({ id, subject, current: terms, record: accepted, ...change });
/** Due at 130n unless changed. */
const kept = (id: string, change: Partial<RetentionCheck> = {}): RetentionCheck =>
  ({ id, rule: schedule, record: { ...filed, trigger: 100n }, held: false, unresolved: false, ...change });
const triggered = (trigger: unknown): RetentionCheck["record"] => forced({ ...filed, trigger });
const lasting = (duration: unknown): RetentionCheck["rule"] => forced({ ...schedule, duration });
const profile = (id: string, change: Partial<ComplianceHookProfile> = {}): ComplianceHookProfile =>
  ({ id, source: permitAll, acceptance: [term("terms")], retention: [kept("record")], ...change });
const admit = (id: string): PublicationProbe => ({ id, route: "admit", args: ["synthetic-listing", subject, at] });
/** One second before the default record is due, so an untouched profile is clean. */
const summarize = (profiles: readonly ComplianceHookProfile[], probes: readonly PublicationProbe[] = [admit("admit")], now = 129n) =>
  summarizeComplianceRetentionMatrix({ now, probes, profiles });

/** The value with one field that answers from a script and then repeats its last answer. */
function scripted<T extends object>(value: T, field: keyof T, answers: readonly unknown[]): T {
  let reads = 0;
  return Object.defineProperty({ ...value }, field, { enumerable: true, get: () => answers[Math.min(reads++, answers.length - 1)] });
}
/** The value with one field that throws ordinary host text when it is read. */
function failing<T extends object>(value: T, field: keyof T, message: string): T {
  return Object.defineProperty({ ...value }, field, { enumerable: true, get() { throw new Error(message); } });
}
/** Every rotation of the list, forwards and backwards. For three entries that is every order. */
function turns<T>(list: readonly T[]): T[][] {
  return list.map((_, shift) => [...list.slice(shift), ...list.slice(0, shift)]).flatMap(turned => [turned, [...turned].reverse()]);
}

// --- timestamps and windows ---

const malformedNumbers: readonly unknown[] = [-1n, -(2n ** 64n), undefined, null, 100, -1, 100.5, NaN, "100", "", true, [100n], { valueOf: () => 100n }];

test("a negative, missing or non-bigint trigger or window blocks the row with its own named reason", () => {
  const cases: [Partial<RetentionCheck>, RetentionFault][] = [
    ...malformedNumbers.map((value): [Partial<RetentionCheck>, RetentionFault] => [{ record: triggered(value) }, "trigger-invalid"]),
    ...malformedNumbers.map((value): [Partial<RetentionCheck>, RetentionFault] => [{ rule: lasting(value) }, "duration-invalid"]),
    [{ record: triggered(130n) }, "trigger-in-future"], [{ record: triggered(2n ** 96n) }, "trigger-in-future"],
  ];
  for (const [change, reason] of cases) {
    // A hold must not hide the fault: it says nothing about when the period began.
    for (const held of [false, true]) {
      const summary = summarize([profile("only", { retention: [kept("record", { ...change, held })] })]);
      assert.deepEqual([summary.verdict, summary.rows[0]!.retention, summary.rows[0]!.expired, summary.blockers],
        ["blocked", [{ id: "record", outcome: "policy-unavailable" }], [],
          [{ profile: "only", kind: "retention", id: "record", reason }]], `${text(change)} held ${held}`);
      assert.deepEqual(summary.totals.retention, { "not-due": 0, held: 0, "disposal-review": 0, "policy-unavailable": 1 });
    }
  }
  // The neighbours on the valid side: a trigger at the current second and at zero, and an empty window.
  const outcome = (change: Partial<RetentionCheck>) => {
    const summary = summarize([profile("only", { retention: [kept("record", change)] })]);
    return [summary.rows[0]!.retention[0]!.outcome, summary.blockers.length];
  };
  assert.deepEqual(outcome({ record: triggered(129n) }), ["not-due", 0]);
  assert.deepEqual(outcome({ record: triggered(0n) }), ["disposal-review", 0]);
  assert.deepEqual(outcome({ record: triggered(129n), rule: lasting(0n) }), ["disposal-review", 0]);
});

test("a broken timestamp is named first, while a gap in the policy keeps the policy reason", () => {
  const cases: [string, Partial<RetentionCheck>, RetentionFault][] = [
    ["a-both-broken", { record: triggered(-1n), rule: lasting(-1n) }, "trigger-invalid"],
    ["b-future-and-window", { record: triggered(130n), rule: lasting(-1n) }, "trigger-in-future"],
    ["c-trigger-without-rule", { record: triggered(-1n), rule: undefined }, "trigger-invalid"],
    ["d-window-and-class", { record: { ...filed, recordClass: "class-B", trigger: 100n }, rule: lasting(-1n) }, "duration-invalid"],
    ["e-no-rule", { rule: undefined }, "policy-unavailable"],
    ["f-null-rule", { rule: forced(null) }, "policy-unavailable"],
    ["g-no-record", { record: forced(undefined) }, "policy-unavailable"],
    ["h-other-class", { record: { ...filed, recordClass: "class-B", trigger: 100n } }, "policy-unavailable"],
    ["i-other-purpose", { record: { ...filed, purpose: "purpose-B", trigger: 100n } }, "policy-unavailable"],
    ["j-hold-unknown", { held: undefined }, "policy-unavailable"],
    ["k-hold-not-boolean", { held: forced("false") }, "policy-unavailable"],
    ["l-obligation-unknown", { unresolved: undefined }, "policy-unavailable"],
    ["m-record-unreadable", { record: failing(triggered(100n), "trigger", "synthetic-host-detail") }, "policy-unavailable"],
    // The review itself throws on these rules, which must not swallow the reason.
    ["n-trigger-and-odd-rule", { record: triggered(-1n), rule: forced({ ...schedule, matrixVersion: 7 }) }, "trigger-invalid"],
    ["o-window-and-odd-rule", { rule: forced({ ...schedule, matrixVersion: 7, duration: -1n }) }, "duration-invalid"],
    ["p-odd-rule", { rule: forced({ ...schedule, matrixVersion: 7 }) }, "policy-unavailable"],
    // The current second is not the future, so the window is what needs repair.
    ["q-window-at-this-second", { record: triggered(129n), rule: lasting(-1n) }, "duration-invalid"],
  ];
  const summary = summarize([profile("only", { retention: cases.map(([id, change]) => kept(id, change)) })]);
  assert.deepEqual(summary.blockers, cases.map(([id, , reason]) => ({ profile: "only", kind: "retention", id, reason })));
  assert.equal(summary.totals.retention["policy-unavailable"], cases.length);
  assert.equal(text(summary).includes("synthetic-host-detail"), false);
});

test("a malformed summary clock refuses the call, while a malformed acceptance time refuses only its row", () => {
  let asked = 0;
  const source: MatrixSource = (hook, scope) => { asked++; return permitAll(hook, scope); };
  for (const now of malformedNumbers)
    assert.throws(() => summarizeComplianceRetentionMatrix({ now: forced(now), probes: [admit("admit")], profiles: [profile("only", { source })] }),
      invalid, text(now));
  assert.equal(asked, 0);
  const status = (change: Partial<AcceptanceCheck>) => {
    const summary = summarize([profile("only", { acceptance: [term("terms", change)] })]);
    return [summary.verdict, summary.rows[0]!.acceptance[0]!.status];
  };
  for (const value of malformedNumbers) {
    assert.deepEqual(status({ record: forced({ ...accepted, acceptedAt: value }) }), ["blocked", "refused"], text(value));
    // An absent grant time is allowed: nothing has been granted yet. Every other odd value is refused.
    if (value !== undefined) assert.deepEqual(status({ grantedAt: forced(value) }), ["blocked", "refused"], text(value));
  }
  assert.deepEqual(status({ grantedAt: undefined }), ["clean", "accepted"]);
  // A grant at the current second counts. One second later it cannot have happened yet.
  assert.deepEqual([129n, 130n, 2n ** 64n].map(grantedAt => status({ grantedAt })[1]), ["accepted", "refused", "refused"]);
  // Negative evidence time refuses the hook as well.
  const early: MatrixSource = (hook, scope) => ({ ...permitAll(hook, scope)!, now: -1n });
  assert.deepEqual(summarize([profile("only", { source: early })]).blockers,
    [{ profile: "only", kind: "publication", id: "admit", reason: "clock-unavailable" }]);
});

// --- acceptance evidence ---

test("matching blank subjects are refused, because nobody accepted those terms", () => {
  for (const blank of ["", "  ", "\t\n", "\u00a0", undefined, null, 7, {}]) {
    const record = forced<Acceptance>({ ...accepted, subject: blank });
    const summary = summarize([profile("only", { acceptance: [term("terms", { subject: forced(blank), record }),
      term("unsigned", { subject: forced(blank), record: undefined })] })]);
    assert.deepEqual(summary.blockers, [
      { profile: "only", kind: "acceptance", id: "terms", reason: "refused" },
      { profile: "only", kind: "acceptance", id: "unsigned", reason: "missing" },
    ], text(blank));
    assert.deepEqual(summary.totals.acceptance, { accepted: 0, missing: 1, refused: 1 });
  }
});

test("an unreadable acceptance blocks its own row and keeps the host's text out", () => {
  const detail = "synthetic-host-detail";
  const summary = summarize([profile("a"), profile("b", { acceptance: [failing(term("terms"), "record", detail),
    term("version", { current: failing(terms, "version", detail) })] }), profile("c")]);
  assert.deepEqual(summary.rows.map(row => [row.verdict, row.acceptance.map(entry => entry.status)]),
    [["clean", ["accepted"]], ["blocked", ["refused", "refused"]], ["clean", ["accepted"]]]);
  assert.equal(text(summary).includes(detail), false);
});

test("every field of a check is read once, so a changing value is judged as it was first given", () => {
  const far = 2n ** 80n, second = 131n;
  // Each script passes the shape checks first and only then turns into a value that would clear the row.
  const outcome = (change: Partial<RetentionCheck>) =>
    summarize([profile("only", { retention: [kept("record", change)] })], undefined, second).rows[0]!.retention[0]!.outcome;
  for (const early of [1, 2, 3, 4, 5]) {
    const then = (first: unknown, last: unknown) => [...Array<unknown>(early).fill(first), last];
    assert.equal(outcome({ record: scripted(triggered(0n), "trigger", then(100n, far)) }), "disposal-review", `trigger ${early}`);
    assert.equal(outcome({ rule: scripted(schedule, "duration", then(30n, far)) }), "disposal-review", `duration ${early}`);
    const late = term("terms", { grantedAt: 50n, record: scripted(accepted, "acceptedAt", then(100n, 0n)) });
    assert.equal(summarize([profile("only", { acceptance: [late] })]).rows[0]!.acceptance[0]!.status, "refused", `accepted ${early}`);
  }
  // Counted for every nested field, so no later edit can bring a second read back unnoticed.
  const reads: Record<string, number> = {};
  const counted = <T extends object>(label: string, value: T): T => new Proxy(value, { get(target, field, receiver) {
    const key = `${label}.${String(field)}`;
    reads[key] = (reads[key] ?? 0) + 1;
    return Reflect.get(target, field, receiver) as unknown;
  } });
  const acceptance = counted("check", { ...term("terms"), grantedAt: 110n, current: counted("current", { ...terms }), record: counted("signed", { ...accepted }) });
  const retention = counted("kept", { ...kept("record"), rule: counted("rule", { ...schedule }), record: counted("record", { ...triggered(100n) }) });
  assert.equal(summarize([profile("only", { acceptance: [acceptance], retention: [retention] })]).verdict, "clean");
  const fields = [["check", acceptance], ["current", terms], ["signed", accepted], ["kept", retention], ["rule", schedule], ["record", triggered(100n)]] as const;
  assert.deepEqual(reads, Object.fromEntries(fields.flatMap(([label, value]) => Object.keys(value).map(field => [`${label}.${field}`, 1]))));
});

// --- ids and lists ---

test("a duplicate id anywhere refuses the call in every order, with no source asked", () => {
  let asked = 0;
  const source: MatrixSource = (hook, scope) => { asked++; return permitAll(hook, scope); };
  // The twins disagree, so quietly keeping either one would depend on the order.
  const twins: [string, (order: readonly number[]) => Partial<ComplianceRetentionMatrixInput>][] = [
    ["profile", order => ({ profiles: order.map(index => [profile("same", { source }), profile("other", { source }), profile("same")][index]!) })],
    ["probe", order => ({ probes: order.map(index => [admit("same"), admit("other"), { ...admit("same"), args: ["x", subject, at] } as PublicationProbe][index]!) })],
    ["acceptance", order => ({ profiles: [profile("a", { source }), profile("b", { source,
      acceptance: order.map(index => [term("same"), term("other"), term("same", { record: undefined })][index]!) })] })],
    ["retention", order => ({ profiles: [profile("a", { source }), profile("b", { source,
      retention: order.map(index => [kept("same"), kept("other"), kept("same", { record: triggered(-1n) })][index]!) })] })],
  ];
  for (const [label, change] of twins) for (const order of turns([0, 1, 2])) {
    const input = { now: 129n, probes: [admit("admit")], profiles: [profile("only", { source })], ...change(order) };
    const before = text(input);
    assert.throws(() => summarizeComplianceRetentionMatrix(input), invalid, `${label} ${order}`);
    // A refused call leaves the caller's lists as they were, in their own order.
    assert.equal(text(input), before);
  }
  assert.equal(asked, 0);
});

test("a changing id is reported exactly as it was checked", () => {
  // Unique at first sight and a twin of its neighbour afterwards.
  const turning = (change: "first" | "last") => scripted(kept("record"), "id", change === "first" ? ["early", "record"] : ["zulu", "record"]);
  for (const [entry, ids] of [[turning("first"), ["early", "record"]], [turning("last"), ["record", "zulu"]]] as const) {
    const summary = summarize([profile("only", { retention: [kept("record", { held: true }), entry] })]);
    assert.deepEqual(summary.rows[0]!.retention.map(result => result.id), ids);
  }
  const owner = scripted(profile("alpha"), "id", ["alpha", "beta"]);
  const summary = summarize([owner, profile("beta", { acceptance: [] })]);
  assert.deepEqual(summary.rows.map(row => [row.profile, row.verdict]), [["alpha", "clean"], ["beta", "blocked"]]);
});

test("a list with its own iterator cannot hide a failing entry or a duplicate", () => {
  /** A real array whose iterator shows only its last entry. */
  const hiding = <T>(...list: T[]): T[] => Object.defineProperty(list, Symbol.iterator, { value: function* () { yield list.at(-1); } });
  const bad = { record: triggered(-1n) };
  const summary = summarize(hiding(
    profile("a", { acceptance: hiding(term("t1", { record: undefined }), term("t2")) }),
    profile("b", { retention: hiding(kept("r1", bad), kept("r2")) }),
    profile("c"),
  ), hiding(admit("p1"), admit("p2")));
  assert.equal(summary.totals.profiles, 3);
  assert.deepEqual(summary.blockers, [
    { profile: "a", kind: "acceptance", id: "t1", reason: "missing" },
    { profile: "b", kind: "retention", id: "r1", reason: "trigger-invalid" },
  ]);
  assert.deepEqual(summary.rows.map(row => row.publication.map(result => result.id)), Array(3).fill(["p1", "p2"]));
  assert.throws(() => summarize([profile("only", { retention: hiding(kept("same", bad), kept("same")) })]), invalid);
  assert.throws(() => summarize(hiding(forced<ComplianceHookProfile>(null), profile("only"))), invalid);
});

// --- order and caller data ---

test("shuffled lists give one summary, with blockers in a fixed order", () => {
  const checks = [term("t1"), term("t2", { record: undefined }), term("t3", { subject: "synthetic-other" })];
  const records = [kept("r1", { record: triggered(-1n) }), kept("r2", { record: triggered(500n) }), kept("r3", { rule: lasting(-1n) }),
    kept("r4", { rule: undefined }), kept("r5", { record: triggered(1n) }), kept("r6", { held: true })];
  const probes = [admit("p1"), { id: "p2", route: "delist", args: ["synthetic-project", "listing-policy", subject, at] } as PublicationProbe,
    { id: "p3", route: "reuse", args: [{ revision: "synthetic-copy", audience: "synthetic-viewer", channel: "synthetic-feed" }] } as PublicationProbe];
  const block = (owner: string): ComplianceBlocker[] => [
    { profile: owner, kind: "acceptance", id: "t2", reason: "missing" },
    { profile: owner, kind: "acceptance", id: "t3", reason: "refused" },
    { profile: owner, kind: "retention", id: "r1", reason: "trigger-invalid" },
    { profile: owner, kind: "retention", id: "r2", reason: "trigger-in-future" },
    { profile: owner, kind: "retention", id: "r3", reason: "duration-invalid" },
    { profile: owner, kind: "retention", id: "r4", reason: "policy-unavailable" },
    { profile: owner, kind: "publication", id: "p2", reason: "unknown-service" },
    { profile: owner, kind: "publication", id: "p3", reason: "unknown-service" },
  ];
  const seen: string[] = [];
  const orders = turns([0, 1, 2]);
  for (const outer of orders) for (const inner of orders) for (const turned of turns(records)) {
    const input = {
      now: 129n, probes: inner.map(index => probes[index]!),
      profiles: outer.map(index => profile(["a", "b", "c"][index]!, { acceptance: inner.map(place => checks[place]!), retention: [...turned] })),
    };
    // The lists stay writable here, so an in-place sort would succeed and show in this comparison.
    const before = text(input), lists = [input.probes, input.profiles, ...input.profiles.flatMap(entry => [entry.acceptance, entry.retention])];
    const members = lists.map(list => [...list]);
    const summary = summarizeComplianceRetentionMatrix(input);
    assert.equal(text(input), before);
    lists.forEach((list, position) => assert.ok(list.every((entry, index) => Object.is(entry, members[position]![index]))));
    assert.deepEqual(summary.blockers, ["a", "b", "c"].flatMap(block));
    assert.deepEqual(summary.rows.map(row => row.expired), Array(3).fill(["r5"]));
    seen.push(text(summary));
  }
  assert.equal(seen.length, 6 * 6 * 12);
  assert.equal(new Set(seen).size, 1);
});

test("a source that edits the caller's input while it is asked changes no row", () => {
  // Whichever profile is asked first tries to repair or spoil the other one and empty the probes.
  for (const flipped of [false, true]) {
    const broken = { ...kept("record", { rule: undefined }) }, unsigned = { ...term("terms", { record: undefined }) };
    const probe = { ...admit("p1"), args: ["synthetic-listing", subject, at] } as PublicationProbe;
    const probes = [probe, admit("p2")], scopes: string[] = [];
    const source: MatrixSource = (hook, scope) => {
      scopes.push(text(scope));
      Object.assign(broken, { id: "renamed", rule: schedule, held: true });
      Object.assign(unsigned, { record: accepted });
      Object.assign(input.profiles[1]!, { id: "renamed", source: undefined, retention: [] });
      (probe.args as unknown[]).length = 0;
      Object.assign(probe, { id: "renamed", route: "delist" });
      probes.length = 0;
      return permitAll(hook, scope);
    };
    const pair = [profile("a", { source }), profile("b", { source, retention: [broken], acceptance: [unsigned] })];
    const input = { now: 129n, probes, profiles: flipped ? [pair[1]!, pair[0]!] : pair };
    const summary = summarizeComplianceRetentionMatrix(input);
    const permitted = ["p1", "p2"].map(id => ({ id, route: "admit", hook: "listing-admit", status: "permitted", reason: "synthetic-match" }));
    assert.deepEqual(summary.rows.map(row => [row.profile, row.verdict, row.publication]),
      [["a", "clean", permitted], ["b", "blocked", permitted]], `flipped ${flipped}`);
    assert.deepEqual(summary.blockers, [
      { profile: "b", kind: "acceptance", id: "terms", reason: "missing" },
      { profile: "b", kind: "retention", id: "record", reason: "policy-unavailable" },
    ]);
    // Both profiles were asked about the very same arguments.
    assert.deepEqual(scopes, Array(4).fill(text(["synthetic-listing", subject, at])));
  }
});

// --- hook outcomes ---

test("an unknown hook outcome is refused in fixed words, whatever the error's message does", () => {
  const detail = "synthetic-host-detail", evidence = permitAll("listing-admit", {})!;
  const carrying = (message: PropertyDescriptor) => Object.defineProperty(new Error("synthetic"), "message", { configurable: true, ...message });
  let reads = 0;
  const cases: [string, unknown, string][] = [
    ["a-object-message", carrying({ value: { toString: () => "row-refused", detail } }), "refusal-unrecognized"],
    ["b-list-message", carrying({ value: ["row-refused"] }), "refusal-unrecognized"],
    ["c-changing-message", carrying({ get: () => reads++ === 0 ? "row-refused" : detail }), "row-refused"],
    ["d-throwing-message", carrying({ get() { throw new Error(detail); } }), "refusal-unrecognized"],
    ["e-permit-message", new Error("synthetic-match"), "refusal-unrecognized"],
    ["f-status-message", new Error("permitted"), "refusal-unrecognized"],
    ["g-plain-object", { message: "row-refused" }, "refusal-unrecognized"],
    ["h-known-reason", new Error("row-refused"), "row-refused"],
  ];
  const summary = summarize(cases.map(([id, thrown]) => profile(id, {
    source: () => Object.defineProperty({ ...evidence }, "context", { get() { throw thrown; } }) })));
  assert.deepEqual(summary.rows.map(row => row.publication), cases.map(([, , reason]) =>
    [{ id: "admit", route: "admit", hook: "listing-admit", status: "refused", reason }]));
  assert.deepEqual(summary.totals.publication, { permitted: 0, refused: cases.length, unavailable: 0 });
  assert.equal(text(summary).includes(detail), false);
});

test("a route that only looks like a known route refuses the whole call", () => {
  let asked = 0;
  const source: MatrixSource = (hook, scope) => { asked++; return permitAll(hook, scope); };
  for (const route of [{ toString: () => "admit" }, ["admit"], Object("admit"), "admit ", "visible"])
    assert.throws(() => summarize([profile("only", { source })], [forced({ ...admit("odd"), route })]), invalid, text(route));
  assert.equal(asked, 0);
  // A route that changes after it was checked is asked and reported as checked.
  const summary = summarize([profile("only", { source })], [scripted(admit("admit"), "route", ["admit", "delist"])]);
  assert.deepEqual(summary.rows[0]!.publication, [{ id: "admit", route: "admit", hook: "listing-admit", status: "permitted", reason: "synthetic-match" }]);
});
