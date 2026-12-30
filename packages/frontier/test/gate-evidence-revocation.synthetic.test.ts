import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateDevnetLaunch, evaluateLaunchReadiness, LAUNCH_GATES, MAX_LAUNCH_REVOCATIONS, NEW_LAUNCH_HISTORY,
} from "../src/index.js";
import type {
  LaunchEvidence, LaunchGateId, LaunchHistory, LaunchReadiness, LaunchReadinessProblem, LaunchReadinessRequest, LaunchRevocation,
} from "../src/index.js";

// Every record is synthetic. The tests use no keys, signing, files, clock or network.
const ids: readonly LaunchGateId[] = ["G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8", "G9", "G10", "G11"];
const work = ids.slice(0, 10);
const critical: readonly LaunchGateId[] = ["G2", "G3", "G4", "G5", "G7", "G8", "G10", "G11"];
const BUILD = "0a".repeat(20);
const OTHER_BUILD = "0b".repeat(20);
/** An instant this many hours into the story, so 5.5 is half past five. */
const at = (hour: number) => new Date(Date.UTC(2000, 1, 1, 0, hour * 60)).toISOString();
const NOW = at(10);
/** A different artefact for each gate and version. */
const digest = (gate: LaunchGateId, version = 1) => (ids.indexOf(gate) * 4096 + version + 0xa000).toString(16).padStart(8, "0").repeat(8);

type Fields = Record<string, unknown>;
type Expected = Partial<Record<LaunchGateId, readonly LaunchReadinessProblem[]>>;
const record = (gate: LaunchGateId, fields: Partial<LaunchEvidence> = {}): LaunchEvidence => ({
  gate, result: "passed", build: BUILD, evidenceSha256: digest(gate),
  issuedAt: gate === "G11" ? at(6) : at(5), expiresAt: at(100),
  reviewers: critical.includes(gate) ? ["two reviewers from different Claude models", "qualified named human"] : [], ...fields,
});
/** A complete set. Each given record replaces the usual one of its gate. */
const complete = (...changed: readonly LaunchEvidence[]): LaunchEvidence[] =>
  ids.map(id => changed.find(entry => entry.gate === id) ?? record(id));
const revoke = ({ gate, evidenceSha256, issuedAt }: LaunchEvidence): LaunchRevocation => ({ gate, evidenceSha256, issuedAt });
const request = (fields: Partial<LaunchReadinessRequest> = {}): LaunchReadinessRequest =>
  ({ network: "devnet", build: BUILD, evaluatedAt: NOW, evidence: complete(), revocations: [], ...fields });
/** Save and load the history as JSON text, as a release script would. */
const saved = (result: LaunchReadiness): LaunchHistory => JSON.parse(JSON.stringify(result.history)) as LaunchHistory;
/** The result of a complete and ready launch at 10 o'clock. */
const ready = () => evaluateLaunchReadiness(request(), NEW_LAUNCH_HISTORY);

function assertDeepFrozen(value: unknown, path: string) {
  if (typeof value !== "object" || value === null) return;
  assert.ok(Object.isFrozen(value), path + " is not frozen");
  for (const [key, child] of Object.entries(value)) assertDeepFrozen(child, path + "." + key);
}

/** These gates have exactly these problems and no other gate blocks. */
function assertGates(result: LaunchReadiness, expected: Expected, fresh: readonly LaunchGateId[], label: string) {
  assert.deepEqual(result.refusals, [], label);
  assert.deepEqual(Object.fromEntries(result.gates.filter(row => row.problems.length > 0).map(row => [row.gate, row.problems])), expected, label);
  assert.deepEqual(result.gates.map(row => row.gate), ids, label);
  for (const row of result.gates) assert.equal(row.blocking, row.problems.length > 0, label + ": " + row.gate);
  assert.deepEqual(result.blocking, ids.filter(id => expected[id] !== undefined), label);
  assert.deepEqual(result.needsFreshEvidence, fresh, label);
  assert.equal(result.launchReady, Object.keys(expected).length === 0, label);
  assert.equal(result.fenceRelease, false, label);
  assertDeepFrozen(result, label);
}

/** Nothing was judged, so nothing is called missing or fresh, and all earlier readiness is gone. */
function assertRefused(result: LaunchReadiness, refusals: readonly string[], invalidated: readonly LaunchGateId[], label: string) {
  assert.deepEqual(result.refusals, refusals, label);
  assert.deepEqual(result.gates.map(row => [row.gate, row.blocking, row.problems, row.evidence]), ids.map(id => [id, true, ["not-evaluated"], []]), label);
  assert.deepEqual(result.blocking, ids, label);
  assert.equal(result.needsFreshEvidence, null, label);
  assert.deepEqual(result.invalidated, invalidated, label);
  assert.equal(result.launchReady, false, label);
  assert.equal(result.fenceRelease, false, label);
  assertDeepFrozen(result, label);
}

test("a complete launch is ready, stays ready while nothing changes and grants nothing", () => {
  const first = ready();
  assertGates(first, {}, [], "first");
  assert.deepEqual(first, {
    network: "devnet", build: BUILD, evaluatedAt: NOW, refusals: [], unrecognized: [],
    gates: LAUNCH_GATES.map(gate => ({
      gate: gate.id, definition: gate.definition, signers: gate.signers, blocking: false, problems: [], evidence: [record(gate.id)],
    })),
    blocking: [], needsFreshEvidence: [], invalidated: [], launchReady: true, fenceRelease: false,
    history: {
      evaluatedAt: NOW, latest: complete(), counted: ids, newestAuthorization: at(6), spentAuthorization: null, revocations: [],
    },
  });
  assert.deepEqual(LAUNCH_GATES[10], { id: "G11", definition: "Final release authorization", signers: "Charlie", reviewers: LAUNCH_GATES[1]!.reviewers });

  // The same facts give the same answer at the same time and later, from JSON text and in another order.
  assert.deepEqual(evaluateLaunchReadiness(JSON.parse(JSON.stringify(request())), saved(first)), first);
  const reordered = complete().reverse().map(entry => ({ ...entry, reviewers: [...entry.reviewers].reverse() }));
  const later = evaluateLaunchReadiness(request({ evidence: reordered, evaluatedAt: at(99) }), saved(first));
  assertGates(later, {}, [], "later");
  assert.deepEqual(later.invalidated, []);
});

test("revoked evidence ends readiness at once and names exactly the gate to refresh", () => {
  for (const id of ids) {
    const before = ready();
    assert.equal(before.launchReady, true);
    const input = request({ revocations: [revoke(record(id))] });
    // The snapshot alone cannot see the revocation. That is the gap this capability closes.
    const { revocations: _, ...snapshot } = input;
    assert.equal(evaluateDevnetLaunch(snapshot).launchReady, true);

    const fresh = id === "G11" ? [] : [id];
    const after = evaluateLaunchReadiness(input, saved(before));
    assertGates(after, id === "G11" ? { G11: ["revoked"] } : { [id]: ["revoked"], G11: ["outdated-authorization"] }, fresh, id);
    assert.deepEqual(after.invalidated, id === "G11" ? ["G11"] : [id, "G11"], id);
    // The report still shows the record that no longer counts.
    assert.deepEqual(after.gates[ids.indexOf(id)]!.evidence, [record(id)], id);
    // The first evaluation of a launch sees the revocation too.
    assertGates(evaluateLaunchReadiness(input, NEW_LAUNCH_HISTORY), { [id]: ["revoked"] }, fresh, id + " first");
  }
});

test("a revoked artefact counts for no gate at all, whichever gate the revocation names", () => {
  const shared = digest("G3");
  const evidence = complete(record("G5", { evidenceSha256: shared }), record("G9", { evidenceSha256: shared }));
  const before = evaluateLaunchReadiness(request({ evidence }), NEW_LAUNCH_HISTORY);
  assert.equal(before.launchReady, true);
  const after = evaluateLaunchReadiness(request({ evidence, revocations: [revoke(record("G5", { evidenceSha256: shared }))] }), saved(before));
  assertGates(after, { G3: ["revoked"], G5: ["revoked"], G9: ["revoked"], G11: ["outdated-authorization"] }, ["G3", "G5", "G9"], "shared");
});

test("no replay restores a revoked gate, only evidence issued later does", () => {
  const revoked = record("G4");
  const replays: readonly [string, LaunchEvidence, readonly LaunchReadinessProblem[]][] = [
    ["the same record", revoked, ["revoked"]],
    ["the same artefact with a newer date", { ...revoked, issuedAt: at(9) }, ["revoked"]],
    ["the same artefact with an older date", { ...revoked, issuedAt: at(1) }, ["revoked"]],
    ["the record that it replaced", record("G4", { evidenceSha256: digest("G4", 0), issuedAt: at(4) }), ["superseded"]],
    ["another artefact of the same instant", record("G4", { evidenceSha256: digest("G4", 2) }), ["superseded"]],
  ];
  const revocations = [revoke(revoked)];
  const known = evaluateLaunchReadiness(request({ revocations }), saved(ready()));
  for (const [label, replay, problems] of replays) {
    // Without any history the revocation list alone is enough to refuse the replay.
    const first = evaluateLaunchReadiness(request({ evidence: complete(replay), revocations }), NEW_LAUNCH_HISTORY);
    assert.deepEqual([first.gates[3]!.problems, first.needsFreshEvidence, first.launchReady], [problems, ["G4"], false], label);
    // Repeating the replay does not wear the refusal down.
    let history = saved(known);
    for (const hour of [11, 12, 13]) {
      const again = evaluateLaunchReadiness(request({ evidence: complete(replay), revocations, evaluatedAt: at(hour) }), history);
      assert.ok(again.gates[3]!.problems.includes(problems[0]!), label);
      assert.deepEqual([again.blocking, again.needsFreshEvidence, again.launchReady], [["G4", "G11"], ["G4"], false], label);
      history = saved(again);
    }
  }
  const fresh = record("G4", { evidenceSha256: digest("G4", 3), issuedAt: at(11) });
  const replaced = evaluateLaunchReadiness(request({ evidence: complete(fresh), revocations, evaluatedAt: at(12) }), saved(known));
  assertGates(replaced, { G11: ["outdated-authorization"] }, [], "fresh evidence");
  // The gate needs nothing more, but the old final authorization does not cover the new evidence.
  const signed = record("G11", { evidenceSha256: digest("G11", 2), issuedAt: at(12) });
  const restored = evaluateLaunchReadiness(request({ evidence: complete(fresh, signed), revocations, evaluatedAt: at(12) }), saved(replaced));
  assertGates(restored, {}, [], "authorized again");
  // From here the revoked record and the old authorization are both refused as before.
  const back = evaluateLaunchReadiness(request({ revocations, evaluatedAt: at(13) }), saved(restored));
  assertGates(back, { G4: ["revoked", "superseded"], G11: ["superseded", "outdated-authorization"] }, ["G4"], "back to the old set");
});

test("evidence that replaced a record before its revocation still counts", () => {
  const replacement = record("G2", { evidenceSha256: digest("G2", 2), issuedAt: at(5.5) });
  const revocations = [revoke(record("G2"))];
  assertGates(evaluateLaunchReadiness(request({ evidence: complete(replacement), revocations }), NEW_LAUNCH_HISTORY), {}, [], "rotation");
  // Revoking a much older record later on changes nothing for the evidence in use.
  const old = revoke(record("G2", { evidenceSha256: digest("G2", 0), issuedAt: at(1) }));
  const before = evaluateLaunchReadiness(request({ evidence: complete(replacement), revocations }), NEW_LAUNCH_HISTORY);
  const after = evaluateLaunchReadiness(request({ evidence: complete(replacement), revocations: [old, ...revocations] }), saved(before));
  assertGates(after, {}, [], "old revocation");
  assert.deepEqual(after.invalidated, []);
});

test("changed evidence ends the earlier readiness even when the new record is valid", () => {
  for (const id of work) {
    for (const issuedAt of [at(5.5), at(6), at(9)]) {
      const changed = record(id, { evidenceSha256: digest(id, 2), issuedAt });
      const input = (hour: number) => request({ evidence: complete(changed), evaluatedAt: at(hour) });
      const after = evaluateLaunchReadiness(input(10), saved(ready()));
      assertGates(after, { G11: ["outdated-authorization"] }, [], id + " " + issuedAt);
      assert.deepEqual(after.invalidated, [id, "G11"], id);
      // The old authorization stays spent, however often the set is evaluated.
      const again = evaluateLaunchReadiness(input(11), saved(after));
      assertGates(again, { G11: ["outdated-authorization"] }, [], id + " again");
      assert.deepEqual(again.invalidated, [], id);
      const signed = record("G11", { evidenceSha256: digest("G11", 2), issuedAt: at(9.5) });
      assertGates(evaluateLaunchReadiness(request({ evidence: complete(changed, signed), evaluatedAt: at(12) }), saved(again)), {}, [], id + " signed");
    }
  }
});

test("a renewal that changes only the dates replaces the first record for good", () => {
  const renewed = record("G2", { issuedAt: at(9) });
  const after = evaluateLaunchReadiness(request({ evidence: complete(renewed) }), saved(ready()));
  assertGates(after, { G11: ["outdated-authorization"] }, [], "renewed");
  assert.deepEqual(after.invalidated, ["G2", "G11"]);
  const replay = evaluateLaunchReadiness(request({ evaluatedAt: at(11) }), saved(after));
  assertGates(replay, { G2: ["superseded"], G11: ["outdated-authorization"] }, ["G2"], "first record again");
});

test("an edited record with the same issue time never counts", () => {
  const expired = evaluateLaunchReadiness(request({ evidence: complete(record("G7", { expiresAt: at(10) })) }), NEW_LAUNCH_HISTORY);
  assertGates(expired, { G7: ["expired"] }, ["G7"], "expired");
  const failed = evaluateLaunchReadiness(request({ evidence: complete(record("G7", { result: "failed" })) }), NEW_LAUNCH_HISTORY);
  assertGates(failed, { G7: ["failed"] }, ["G7"], "failed");
  const unreviewed = evaluateLaunchReadiness(request({ evidence: complete(record("G7", { reviewers: ["qualified named human"] })) }), NEW_LAUNCH_HISTORY);
  const elsewhere = evaluateLaunchReadiness(request({ evidence: complete(record("G7", { build: OTHER_BUILD })) }), NEW_LAUNCH_HISTORY);
  const swapped = evaluateLaunchReadiness(request({ evidence: complete(record("G7", { evidenceSha256: digest("G7", 2) })) }), NEW_LAUNCH_HISTORY);
  // Each edit turns the record into the usual valid pass and keeps its date.
  for (const [label, before] of Object.entries({ expired, failed, unreviewed, elsewhere, swapped })) {
    let history = saved(before);
    for (const hour of [11, 12]) {
      const after = evaluateLaunchReadiness(request({ evaluatedAt: at(hour) }), history);
      assert.deepEqual([after.gates[6]!.problems, after.needsFreshEvidence, after.launchReady], [["superseded"], ["G7"], false], label);
      history = saved(after);
    }
    assert.equal(history.latest.filter(entry => entry.gate === "G7").length, 2, label);
  }
});

test("a pass from before a failure does not hide the failure", () => {
  const failure = record("G8", { result: "failed", evidenceSha256: digest("G8", 2), issuedAt: at(8) });
  const failed = evaluateLaunchReadiness(request({ evidence: complete(failure) }), saved(ready()));
  assertGates(failed, { G8: ["failed"], G11: ["outdated-authorization"] }, ["G8"], "failure");
  const replay = evaluateLaunchReadiness(request({ evaluatedAt: at(11) }), saved(failed));
  assertGates(replay, { G8: ["superseded"], G11: ["outdated-authorization"] }, ["G8"], "old pass");
});

test("a changed build ends readiness for every gate, and going back does not bring it back", () => {
  const first = ready();
  const moved = evaluateLaunchReadiness(request({ build: OTHER_BUILD, evaluatedAt: at(11) }), saved(first));
  assertGates(moved, Object.fromEntries(ids.map(id => [id, id === "G11" ? ["different-build", "outdated-authorization"] : ["different-build"]])), work, "moved");
  assert.deepEqual(moved.invalidated, ids);
  assert.equal(moved.build, OTHER_BUILD);

  // The evidence for the first build is still sound, so G1-G10 need nothing. The launch needs a new authorization.
  const returned = evaluateLaunchReadiness(request({ evaluatedAt: at(12) }), saved(moved));
  assertGates(returned, { G11: ["outdated-authorization"] }, [], "returned");

  // Partial evidence for the new build leaves exactly the other gates.
  const some: readonly LaunchGateId[] = ["G2", "G6", "G10"];
  const fresh = some.map(id => record(id, { build: OTHER_BUILD, evidenceSha256: digest(id, 2), issuedAt: at(11) }));
  const partial = evaluateLaunchReadiness(request({ build: OTHER_BUILD, evidence: complete(...fresh), evaluatedAt: at(12) }), saved(moved));
  assert.deepEqual(partial.needsFreshEvidence, work.filter(id => !some.includes(id)));
  // Once the new build has its own evidence, older evidence for the first build is a replay and nothing more.
  const downgrade = evaluateLaunchReadiness(request({ evaluatedAt: at(13) }), saved(partial));
  assertGates(downgrade, { G2: ["superseded"], G6: ["superseded"], G10: ["superseded"], G11: ["outdated-authorization"] }, some, "downgrade");
});

test("readiness ends at the expiry instant for exactly the expired gates", () => {
  const evidence = complete(record("G1", { expiresAt: at(20) }), record("G6", { expiresAt: at(20) }), record("G9", { expiresAt: at(21) }));
  const until = (hour: number, history: LaunchHistory) => evaluateLaunchReadiness(request({ evidence, evaluatedAt: at(hour) }), history);
  const before = evaluateLaunchReadiness(request({ evidence, evaluatedAt: "2000-02-01T19:59:59.999Z" }), NEW_LAUNCH_HISTORY);
  assertGates(before, {}, [], "last valid instant");
  const after = until(20, saved(before));
  assertGates(after, { G1: ["expired"], G6: ["expired"], G11: ["outdated-authorization"] }, ["G1", "G6"], "expiry");
  assert.deepEqual(after.invalidated, ["G1", "G6", "G11"]);
  const next = until(21, saved(after));
  assertGates(next, { G1: ["expired"], G6: ["expired"], G9: ["expired"], G11: ["outdated-authorization"] }, ["G1", "G6", "G9"], "next expiry");
  assert.deepEqual(next.invalidated, ["G9"]);
  // An older clock would bring the expired evidence back.
  assertRefused(until(19, saved(after)), ["clock-rollback"], work.filter(id => id !== "G1" && id !== "G6"), "older clock");
});

test("missing evidence is never readiness, before or after the gate counted", () => {
  for (const id of ids) {
    const evidence = complete().filter(entry => entry.gate !== id);
    const fresh = id === "G11" ? [] : [id];
    const first = evaluateLaunchReadiness(request({ evidence }), NEW_LAUNCH_HISTORY);
    assertGates(first, { [id]: ["missing"] }, fresh, id);
    assert.deepEqual(first.invalidated, [], id);
    const later = evaluateLaunchReadiness(request({ evidence }), saved(ready()));
    assertGates(later, id === "G11" ? { G11: ["missing"] } : { [id]: ["missing"], G11: ["outdated-authorization"] }, fresh, id + " later");
    assert.deepEqual(later.invalidated, id === "G11" ? ["G11"] : [id, "G11"], id);
  }
  const none = evaluateLaunchReadiness(request({ evidence: [] }), NEW_LAUNCH_HISTORY);
  assertGates(none, Object.fromEntries(ids.map(id => [id, ["missing"]])), work, "none");
});

test("the final authorization must be newer than all the evidence that it covers", () => {
  for (const id of work) {
    for (const [issuedAt, expected] of [[at(7), true], [at(6), true], ["2000-02-01T05:59:59.999Z", false]] as const) {
      const result = evaluateLaunchReadiness(request({ evidence: complete(record(id, { issuedAt })) }), NEW_LAUNCH_HISTORY);
      assertGates(result, expected ? { G11: ["outdated-authorization"] } : {}, [], id + " " + issuedAt);
    }
  }
});

test("an authorization from before a loss never covers the evidence that comes back", () => {
  const renewed = record("G11", { evidenceSha256: digest("G11", 2), issuedAt: at(11) });
  const backup = record("G3", { evidenceSha256: digest("G3", 2), issuedAt: at(5.5) });
  const withoutG3 = complete().filter(entry => entry.gate !== "G3");
  const stories: readonly [string, readonly LaunchEvidence[], readonly LaunchRevocation[], LaunchReadinessProblem, LaunchEvidence][] = [
    ["revoked", complete(), [revoke(record("G3"))], "revoked", backup],
    ["missing", withoutG3, [], "missing", record("G3")],
  ];
  for (const [story, lost, revocations, problem, returned] of stories) {
    // The renewed authorization exists since 11 o'clock, whichever one the caller lists when the loss is seen.
    for (const [listed, finals] of [["renewed", [renewed]], ["first", [record("G11")]], ["none", []]] as const) {
      const label = story + ", " + listed;
      const evidence = [...lost.filter(entry => entry.gate !== "G11"), ...finals];
      const blocked = evaluateLaunchReadiness(request({ evidence, revocations, evaluatedAt: at(13) }), saved(ready()));
      assertGates(blocked, { G3: [problem], G11: [listed === "none" ? "missing" : "outdated-authorization"] }, ["G3"], label);
      // Another change must not make the renewed authorization usable.
      const other = record("G5", { evidenceSha256: digest("G5", 2), issuedAt: at(5.5) });
      const changed = evaluateLaunchReadiness(request({ evidence: complete(returned, other, ...finals), revocations, evaluatedAt: at(14) }), saved(blocked));
      assert.deepEqual([changed.blocking, changed.launchReady], [["G11"], false], label);
      for (const [from, restored] of [[blocked, complete(returned, renewed)], [changed, complete(returned, other, renewed)]] as const) {
        let history = saved(from);
        for (const hour of [15, 16]) {
          const back = evaluateLaunchReadiness(request({ evidence: restored, revocations, evaluatedAt: at(hour) }), history);
          assertGates(back, { G11: ["outdated-authorization"] }, [], label + " back");
          history = saved(back);
        }
        const signed = record("G11", { evidenceSha256: digest("G11", 3), issuedAt: at(16.5) });
        const again = restored.map(entry => entry.gate === "G11" ? signed : entry);
        assertGates(evaluateLaunchReadiness(request({ evidence: again, revocations, evaluatedAt: at(17) }), history), {}, [], label + " signed");
      }
    }
  }
});

test("a final authorization first shown after a loss does not cover it either", () => {
  const withoutG11 = complete().filter(entry => entry.gate !== "G11");
  const first = evaluateLaunchReadiness(request({ evidence: withoutG11 }), NEW_LAUNCH_HISTORY);
  assertGates(first, { G11: ["missing"] }, [], "never authorized");
  const lost = evaluateLaunchReadiness(request({ evidence: withoutG11.filter(entry => entry.gate !== "G3"), evaluatedAt: at(13) }), saved(first));
  assertGates(lost, { G3: ["missing"], G11: ["missing"] }, ["G3"], "lost");
  for (const [issuedAt, expected] of [[at(11), true], [at(13), true], ["2000-02-01T13:00:00.001Z", false]] as const) {
    const back = evaluateLaunchReadiness(request({ evidence: complete(record("G11", { issuedAt })), evaluatedAt: at(15) }), saved(lost));
    assertGates(back, expected ? { G11: ["outdated-authorization"] } : {}, [], issuedAt);
  }
});

test("an authorization that starts later counts from then on if nothing else changed", () => {
  const evidence = complete(record("G11", { evidenceSha256: digest("G11", 2), issuedAt: at(14) }));
  const listed = evaluateLaunchReadiness(request({ evidence }), saved(ready()));
  assertGates(listed, { G11: ["not-yet-valid"] }, [], "listed");
  assert.deepEqual([saved(listed).newestAuthorization, saved(listed).spentAuthorization], [at(14), null]);
  const started = evaluateLaunchReadiness(request({ evidence, evaluatedAt: at(14) }), saved(listed));
  assertGates(started, {}, [], "started");
  assertGates(evaluateLaunchReadiness(request({ evidence, evaluatedAt: at(15) }), saved(started)), {}, [], "later");
  // When a gate is lost, the report says that waiting is not enough.
  const withoutG3 = evidence.filter(entry => entry.gate !== "G3");
  const lost = evaluateLaunchReadiness(request({ evidence: withoutG3, evaluatedAt: at(13) }), saved(ready()));
  assertGates(lost, { G3: ["missing"], G11: ["not-yet-valid", "outdated-authorization"] }, ["G3"], "lost");
});

test("a listed authorization never covers evidence that changes after the listing", () => {
  type Step = readonly [hour: number, evidence: readonly LaunchEvidence[], revocations?: readonly LaunchRevocation[]];
  const later = record("G11", { evidenceSha256: digest("G11", 2), issuedAt: at(14) });
  const backup = record("G3", { evidenceSha256: digest("G3", 2), issuedAt: at(5.5) });
  const fresh = record("G3", { evidenceSha256: digest("G3", 3), issuedAt: at(13) });
  const revoked = [revoke(record("G3"))];
  const without = (...changed: readonly LaunchEvidence[]) => complete(...changed).filter(entry => entry.gate !== "G3");
  // The last step has sound evidence for G1-G10 and an authorization newer than all of it.
  const stories: Readonly<Record<string, readonly Step[]>> = {
    "first listed with the loss": [[10, complete()], [13, complete(later), revoked], [15, complete(backup, later), revoked]],
    "missing and back": [[10, complete(later)], [12, without(later)], [15, complete(later)]],
    "revoked, then new evidence": [[10, complete(later)], [12, complete(later), revoked], [15, complete(fresh, later), revoked]],
    "revoked and replaced in one step": [[10, complete(later)], [15, complete(fresh, later), revoked]],
    "replaced without a revocation": [[10, complete(later)], [15, complete(backup, later)]],
    "not listed with the loss": [[10, complete(later)], [12, complete(), revoked], [15, complete(fresh, later), revoked]],
    "first listed after the loss": [[10, complete()], [11, complete(), revoked], [12, complete(later), revoked], [15, complete(fresh, later), revoked]],
    "started before the new evidence came": [[10, complete()], [12, without(later)], [14.5, without(later)], [15, complete(fresh, later)]],
    "listed before the gate ever counted": [[10, without(later)], [15, complete(fresh, later)]],
    "in effect before the gate ever counted": [[10, without()], [15, complete()]],
  };
  for (const [label, steps] of Object.entries(stories)) {
    let history: LaunchHistory = NEW_LAUNCH_HISTORY;
    let result: LaunchReadiness | undefined;
    for (const [hour, evidence, revocations = []] of steps) {
      result = evaluateLaunchReadiness(request({ evidence, revocations, evaluatedAt: at(hour) }), history);
      assert.deepEqual(result.refusals, [], label);
      history = saved(result);
    }
    const [, evidence, revocations = []] = steps.at(-1)!;
    assertGates(result!, { G11: ["outdated-authorization"] }, [], label);
    const again = evaluateLaunchReadiness(request({ evidence, revocations, evaluatedAt: at(16) }), history);
    assertGates(again, { G11: ["outdated-authorization"] }, [], label + " again");
    // Only a new decision by Charlie makes the launch ready again.
    const signed = record("G11", { evidenceSha256: digest("G11", 3), issuedAt: at(16.5) });
    const decided = evidence.map(entry => entry.gate === "G11" ? signed : entry);
    assertGates(evaluateLaunchReadiness(request({ evidence: decided, revocations, evaluatedAt: at(17) }), saved(again)), {}, [], label + " signed");
  }
});

test("a gate that waits or has a surplus record blocks without needing fresh evidence", () => {
  const waiting = evaluateLaunchReadiness(request({ evidence: complete(record("G3", { issuedAt: at(12) }), record("G11", { issuedAt: at(13) })) }), NEW_LAUNCH_HISTORY);
  assertGates(waiting, { G3: ["not-yet-valid"], G11: ["not-yet-valid"] }, [], "waiting");
  // A record that is not valid yet does not displace the current one, and it counts once its time comes.
  assert.deepEqual(waiting.history === "unreadable" || waiting.history.latest.map(entry => entry.gate), ids.filter(id => id !== "G3" && id !== "G11"));

  const newer = record("G3", { evidenceSha256: digest("G3", 2), issuedAt: at(5.5) });
  const surplus: readonly [string, unknown, readonly LaunchReadinessProblem[], readonly LaunchGateId[]][] = [
    ["a copy", record("G3"), ["duplicate"], []],
    ["a newer pass", newer, ["duplicate", "superseded"], []],
    ["a malformed record", { ...record("G3"), waived: true }, ["malformed", "duplicate"], []],
    ["an older failure", { ...record("G3", { result: "failed" }), issuedAt: at(4) }, ["duplicate", "conflicting", "failed", "superseded"], []],
    // Here the good record is not the newest one, so removing the other does not help.
    ["a newer failure", { ...newer, result: "failed" }, ["duplicate", "conflicting", "failed", "superseded"], ["G3"]],
    ["a failure of the same instant", record("G3", { result: "failed" }), ["duplicate", "conflicting", "failed", "superseded"], ["G3"]],
  ];
  for (const [label, extra, problems, fresh] of surplus) {
    for (const evidence of [[...complete(), extra], [extra, ...complete()]]) {
      assertGates(evaluateLaunchReadiness({ ...request(), evidence }, NEW_LAUNCH_HISTORY), { G3: problems }, fresh, label);
    }
  }
});

test("a record for an unknown gate invalidates everything as long as it is listed", () => {
  const evidence = [...complete(), { ...record("G1"), gate: "G12" }];
  const result = evaluateLaunchReadiness({ ...request(), evidence }, saved(ready()));
  assert.deepEqual([result.refusals, result.unrecognized, result.blocking, result.needsFreshEvidence], [["unrecognized-evidence"], [11], [], []]);
  assert.deepEqual([result.invalidated, result.launchReady], [ids, false]);
  assertDeepFrozen(result, "unrecognized");
  assert.equal(evaluateLaunchReadiness(request(), saved(result)).launchReady, true);
  // The stray record does not hide a change from the evaluation after it.
  const changed = complete(record("G3", { evidenceSha256: digest("G3", 2), issuedAt: at(5.5) }));
  assertGates(evaluateLaunchReadiness(request({ evidence: changed }), saved(result)), { G11: ["outdated-authorization"] }, [], "after");
});

test("an incomplete or older revocation list is refused, and no revocation is forgotten", () => {
  const g3 = revoke(record("G3"));
  const g5 = revoke(record("G5"));
  const one = evaluateLaunchReadiness(request({ revocations: [g3] }), saved(ready()));
  const counted = ids.filter(id => id !== "G3" && id !== "G11");
  // The list lost G3 and may have lost others, so no gate is judged.
  assertRefused(evaluateLaunchReadiness(request(), saved(one)), ["revocation-rollback"], counted, "empty list");
  const swapped = evaluateLaunchReadiness(request({ revocations: [g5] }), saved(one));
  assertRefused(swapped, ["revocation-rollback"], counted, "other list");
  // The refused request still named G5, and the next one must know that.
  assert.deepEqual(saved(swapped), { ...saved(one), revocations: [g3, g5] });
  assertRefused(evaluateLaunchReadiness(request({ revocations: [g3] }), saved(swapped)), ["revocation-rollback"], counted, "one of two");
  const both = evaluateLaunchReadiness(request({ revocations: [g5, g3, g5] }), saved(swapped));
  assertGates(both, { G3: ["revoked"], G5: ["revoked"], G11: ["outdated-authorization"] }, ["G3", "G5"], "both");
  assert.deepEqual(saved(both).revocations, [g3, g5]);

  // Also a request that is refused for another reason, on the first evaluation of a launch.
  const early = evaluateLaunchReadiness({ ...request({ revocations: [g3] }), network: "mainnet-beta" }, NEW_LAUNCH_HISTORY);
  assertRefused(early, ["network"], [], "early");
  assert.deepEqual(saved(early), { ...NEW_LAUNCH_HISTORY, revocations: [g3] });
  assertRefused(evaluateLaunchReadiness(request(), saved(early)), ["revocation-rollback"], [], "after early");
  assertGates(evaluateLaunchReadiness(request({ revocations: [g3] }), saved(early)), { G3: ["revoked"] }, ["G3"], "listed again");
});

test("an unreadable revocation list is never treated as empty", () => {
  const good = revoke(record("G3"));
  const lists: readonly unknown[] = [
    null, "G3", {}, good, new Set([good]), new Array(1), [undefined], [null], ["G3"], [good, {}], [good, [good]], Object.assign([good], { more: 1 }),
    { 0: good, length: 1 },
    ...[{ gate: "G12" }, { gate: "g3" }, { gate: null }, { evidenceSha256: "0".repeat(64) }, { evidenceSha256: BUILD },
      { evidenceSha256: good.evidenceSha256.toUpperCase() }, { issuedAt: "2000-02-01" }, { issuedAt: "2000-02-30T00:00:00.000Z" }, { issuedAt: 0 },
      { reason: "extra" }, { [Symbol("hidden")]: 1 }].map(fields => [{ ...good, ...fields }]),
    ...["gate", "evidenceSha256", "issuedAt"].map(key => [Object.fromEntries(Object.entries(good).filter(([name]) => name !== key))]),
  ];
  const history = saved(ready());
  for (const [index, revocations] of lists.entries()) {
    const result = evaluateLaunchReadiness({ ...request(), revocations }, history);
    assertRefused(result, ["revocations"], ids, `list ${index}`);
    assert.deepEqual(result.history, history, `list ${index}`);
    // A failed read changes nothing, so the launch is ready again once the list can be read.
    assert.equal(evaluateLaunchReadiness(request(), saved(result)).launchReady, true, `list ${index}`);
  }
  const { revocations: _, ...snapshot } = request();
  assertRefused(evaluateLaunchReadiness(snapshot, history), ["request"], ids, "no list");
  assertRefused(evaluateLaunchReadiness({ ...request(), revocations: undefined }, history), ["request"], ids, "undefined list");
});

test("a missing, damaged or impossible history is refused and stays refused", () => {
  const good = saved(evaluateLaunchReadiness(request({ evidence: complete(record("G3", { result: "failed" })), revocations: [revoke(record("G5"))] }), saved(ready())));
  assert.equal(evaluateLaunchReadiness(request({ revocations: [revoke(record("G5"))] }), good).refusals.length, 0);
  const tied = [record("G3"), record("G3", { result: "failed" }), record("G3", { expiresAt: at(50) })];
  const rest = complete().filter(entry => entry.gate !== "G3");
  const histories: readonly unknown[] = [
    undefined, null, "unreadable", "", 0, [], {}, [good], JSON.stringify(good), Object.create(good), { ...good, extra: null },
    ...Object.keys(good).map(key => Object.fromEntries(Object.entries(good).filter(([name]) => name !== key))),
    ...[
      { evaluatedAt: "now" }, { evaluatedAt: null }, { evaluatedAt: undefined }, { evaluatedAt: at(5) },
      { latest: null }, { latest: [{}] }, { latest: [...good.latest, record("G1")] }, { latest: [...good.latest, record("G1", { issuedAt: at(4) })] },
      { latest: [...rest, ...tied] }, { latest: rest }, { latest: [...rest, ...tied.slice(0, 2)], counted: ["G3"] },
      { counted: null }, { counted: ["G12"] }, { counted: ["G1", "G1"] }, { counted: [...ids, "G1"] },
      { newestAuthorization: null }, { newestAuthorization: "" }, { newestAuthorization: at(14) + " " }, { newestAuthorization: at(5) },
      { spentAuthorization: "" }, { spentAuthorization: at(11) }, { newestAuthorization: at(14), spentAuthorization: at(15) },
      { revocations: null }, { revocations: [{}] },
    ].map(fields => ({ ...good, ...fields })),
    { ...NEW_LAUNCH_HISTORY, counted: ["G1"] }, { ...NEW_LAUNCH_HISTORY, latest: [record("G1")] }, { ...NEW_LAUNCH_HISTORY, spentAuthorization: at(1) },
    { ...NEW_LAUNCH_HISTORY, newestAuthorization: at(1) },
  ];
  // `rest` alone is a valid history unless G3 counted, so give that case a counted G3.
  const cases = histories.map(entry => entry !== null && typeof entry === "object" && (entry as LaunchHistory).latest === rest ? { ...entry, counted: ["G3"] } : entry);
  for (const [index, history] of cases.entries()) {
    const result = evaluateLaunchReadiness(request({ revocations: [revoke(record("G5"))] }), history);
    // Nobody knows what counted before, so no gate keeps its readiness.
    assertRefused(result, ["history"], ids, `history ${index}`);
    assert.equal(result.history, "unreadable", `history ${index}`);
    assertRefused(evaluateLaunchReadiness(request(), saved(result)), ["history"], ids, `history ${index} again`);
  }
});

test("every refusal is listed at once and leaves the history as it was", () => {
  const history = saved(ready());
  const cases: readonly [string, unknown, readonly string[]][] = [
    ["no request", undefined, ["request"]],
    ["an extra waiver", { ...request(), waivers: ["G3"] }, ["request"]],
    ["mainnet", { ...request(), network: "mainnet-beta" }, ["network"]],
    ["a short build", { ...request(), build: "0a0a0a0" }, ["build"]],
    ["no clock", { ...request(), evaluatedAt: "now" }, ["evaluated-at"]],
    ["an older clock", request({ evaluatedAt: "2000-02-01T09:59:59.999Z" }), ["clock-rollback"]],
    ["no evidence list", { ...request(), evidence: null }, ["evidence"]],
    ["everything", { network: "localnet", build: null, evaluatedAt: at(1), evidence: null, revocations: null },
      ["network", "build", "evidence", "revocations", "clock-rollback"]],
  ];
  for (const [label, input, refusals] of cases) {
    const result = evaluateLaunchReadiness(input, history);
    assertRefused(result, refusals, ids, label);
    assert.deepEqual(result.history, history, label);
  }
  assertRefused(evaluateLaunchReadiness(undefined, null), ["request", "history"], ids, "both");
});

test("the revocation limit covers the list and the history together", () => {
  const many = (count: number, from = 0): LaunchRevocation[] => Array.from({ length: count }, (_, index) =>
    ({ gate: "G3", evidenceSha256: (0xb0000000 + from + index).toString(16).repeat(8), issuedAt: at(1) }));
  assert.equal(MAX_LAUNCH_REVOCATIONS, 1024);
  const full = evaluateLaunchReadiness(request({ revocations: many(1024) }), NEW_LAUNCH_HISTORY);
  assertGates(full, {}, [], "full");
  assert.equal(evaluateLaunchReadiness(request({ revocations: many(1024) }), saved(full)).launchReady, true);
  assertRefused(evaluateLaunchReadiness(request({ revocations: many(1025) }), NEW_LAUNCH_HISTORY), ["revocations"], [], "one too many");
  assertRefused(evaluateLaunchReadiness({ ...request(), revocations: new Array(2 ** 32 - 1) }, NEW_LAUNCH_HISTORY), ["revocations"], [], "enormous");
  // A list that would overflow the history is refused, and the history stays readable.
  const over = evaluateLaunchReadiness(request({ revocations: many(1024, 1) }), saved(full));
  assertRefused(over, ["revocations", "revocation-rollback"], ids, "overflow");
  assert.deepEqual(saved(over), saved(full));
});

test("getters and proxies are refused and never run, and later changes to the input have no effect", () => {
  let calls = 0;
  const called = (): never => { calls += 1; throw new Error("synthetic trap"); };
  const traps = Object.fromEntries(Reflect.ownKeys(Reflect).filter(key => typeof key === "string").map(key => [key, called]));
  const getter = (target: object, key: string) => Object.defineProperty({ ...target }, key, { enumerable: true, get: called });
  const history = saved(ready());
  const entry = revoke(record("G3"));
  assertRefused(evaluateLaunchReadiness(new Proxy(request(), traps), history), ["request"], ids, "proxy request");
  assertRefused(evaluateLaunchReadiness(getter(request(), "revocations"), history), ["request"], ids, "getter list");
  assertRefused(evaluateLaunchReadiness({ ...request(), revocations: new Proxy([entry], traps) }, history), ["revocations"], ids, "proxy list");
  assertRefused(evaluateLaunchReadiness({ ...request(), revocations: [new Proxy(entry, traps)] }, history), ["revocations"], ids, "proxy entry");
  for (const key of Object.keys(entry)) {
    assertRefused(evaluateLaunchReadiness({ ...request(), revocations: [getter(entry, key)] }, history), ["revocations"], ids, key);
  }
  assertRefused(evaluateLaunchReadiness(request(), new Proxy(history, traps)), ["history"], ids, "proxy history");
  for (const key of Object.keys(history)) assertRefused(evaluateLaunchReadiness(request(), getter(history, key)), ["history"], ids, key);
  assert.equal(calls, 0);

  const revocations = [{ ...entry }];
  const kept = structuredClone(history) as unknown as { latest: unknown[]; counted: unknown[] };
  const result = evaluateLaunchReadiness({ ...request(), revocations }, kept);
  const copy = structuredClone(result);
  revocations[0]!.evidenceSha256 = digest("G9");
  revocations.length = 0;
  kept.latest.length = 0;
  kept.counted.length = 0;
  assert.deepEqual(result, copy);
  assert.deepEqual(result.needsFreshEvidence, ["G3"]);
});

test("random launch stories agree with an independent model", () => {
  // A small fixed generator (mulberry32) keeps the stories the same on every run and Node version.
  let seed = 20001;
  const next = (below: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
  const totals = { ready: 0, blocked: 0, lost: 0 };
  for (let story = 0; story < 150; story += 1) {
    let hour = 10;
    let build = BUILD;
    let version = 1;
    let history = saved(ready());
    let wasReady = true;
    /** The authorization that the most recent ready evaluation had. */
    let used: LaunchEvidence | undefined;
    /** The sound evidence for G1-G10 at the time each authorization was first listed. */
    const coveredBy = new Map<string, string>([[digest("G11"), JSON.stringify(complete().slice(0, 10))]]);
    const current = complete();
    const shown: LaunchEvidence[] = [...current];
    const revoked: LaunchRevocation[] = [];
    for (let step = 0; step < 25; step += 1) {
      hour += 1;
      const slot = next(ids.length);
      const id = ids[slot]!;
      const issue = (gate: LaunchGateId, fields: Partial<LaunchEvidence> = {}) => {
        version += 1;
        return record(gate, { build, evidenceSha256: digest(gate, version), issuedAt: at(hour), expiresAt: at(hour + 40), ...fields });
      };
      const action = next(10);
      if (action === 0) revoked.push(revoke(current[slot]!));
      else if (action === 1) build = build === BUILD ? OTHER_BUILD : BUILD;
      else if (action === 2) current[slot] = shown[next(shown.length)]!;
      else if (action === 3) current[slot] = issue(id, { result: "failed" });
      else if (action === 4) hour += 15;
      else if (action === 5) current[slot] = { ...current[slot]!, expiresAt: at(hour + 90) };
      else if (action === 6) current[10] = issue("G11", { issuedAt: at(hour + 0.5) });
      else {
        // A full repair: fresh evidence for exactly the gates that need it, then a new final authorization.
        const { needsFreshEvidence } = evaluateLaunchReadiness(request({
          build, evidence: current.filter((entry, index) => entry.gate === ids[index]), revocations: revoked, evaluatedAt: at(hour),
        }), history);
        assert.ok(needsFreshEvidence !== null);
        for (const gate of needsFreshEvidence) current[ids.indexOf(gate)] = issue(gate, { issuedAt: at(hour - 0.5) });
        current[10] = issue("G11");
      }
      const evidence = current.filter((entry, index) => entry.gate === ids[index]);
      const now = at(hour);
      // An authorization that still waits does not displace the current one, so it is not shown yet.
      shown.push(...evidence.filter(entry => entry.issuedAt <= now));
      const result = evaluateLaunchReadiness(request({ build, evidence, revocations: revoked, evaluatedAt: now }), history);
      assert.deepEqual(result.refusals, []);

      // The model remembers every record ever shown. The module keeps only one or two per gate.
      const sound = (gate: LaunchGateId) => evidence.some(entry => entry.gate === gate && entry.result === "passed" && entry.build === build &&
        now < entry.expiresAt && !revoked.some(other => other.evidenceSha256 === entry.evidenceSha256) &&
        ![...shown, ...revoked].some(other => other.gate === gate && other.issuedAt >= entry.issuedAt &&
          (other.evidenceSha256 !== entry.evidenceSha256 || "expiresAt" in other && other.expiresAt !== entry.expiresAt)));
      assert.deepEqual(result.needsFreshEvidence, work.filter(gate => !sound(gate)), `story ${story} step ${step}`);
      const authorization = evidence.find(entry => entry.gate === "G11");
      const covered = JSON.stringify(evidence.filter(entry => entry.gate !== "G11" && sound(entry.gate)));
      if (authorization !== undefined && !coveredBy.has(authorization.evidenceSha256)) coveredBy.set(authorization.evidenceSha256, covered);
      if (result.launchReady) {
        assert.ok(ids.every(sound), `story ${story} step ${step}`);
        assert.ok(authorization !== undefined && evidence.every(entry => entry === authorization || entry.issuedAt < authorization.issuedAt));
        assert.equal(coveredBy.get(authorization.evidenceSha256), covered, `story ${story} step ${step}`);
        // Readiness that was lost never comes back on the authorization that it had.
        if (!wasReady && used !== undefined) assert.ok(authorization.issuedAt > used.issuedAt, `story ${story} step ${step}`);
        used = authorization;
        totals.ready += 1;
      } else {
        totals.blocked += 1;
        if (wasReady) {
          assert.notDeepEqual(result.invalidated, []);
          totals.lost += 1;
        }
      }
      // A repair always works, so the rules cannot lock out a launch forever.
      if (action > 6) assert.equal(result.launchReady, true, `story ${story} step ${step}`);
      wasReady = result.launchReady;
      history = saved(result);
    }
  }
  assert.ok(totals.ready > 500 && totals.blocked > 500 && totals.lost > 200, JSON.stringify(totals));
});
