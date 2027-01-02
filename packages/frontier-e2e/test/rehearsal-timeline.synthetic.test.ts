// synthetic: true
// The timeline of a recorded devnet rehearsal. Offline, with a stub genesis provider and made-up inputs.
// Nothing here ran on devnet or on a validator.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { openRehearsal, readRehearsal, recordStep, REHEARSAL_STEPS, signOffRehearsal,
  type Rehearsal, type StepReport, type StepResult } from "../src/devnet-rehearsal-harness.js";
import type { RehearsalTimeline } from "../src/index.js";
import { summarizeRecordedRehearsal } from "../src/recorded-rehearsal-summary.js";
import * as timelineModule from "../src/rehearsal-timeline.js";

const { rehearsalTimeline } = timelineModule;
// The public devnet genesis hash and a made-up local one. Neither comes from the fence under test.
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const LOCAL = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const RUN = "devnet-e2e-20261229T0930Z";
const ABC_SHA256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const DEVNET_LABEL = "devnet rehearsal: not production, not qualification evidence";
const DONT_RETRY = "Outcome unknown. Don't retry.";
const UNSIGNED = { name: "OwnerDecisionPending", message: "Rehearsal sign-off belongs to Charlie; the harness only records steps" };
const DENIED = { name: "ClusterNotAllowed" };
const ids = REHEARSAL_STEPS.map(row => row.step);
// Written down from the spec, not read from the module.
const SHOWN = [["D5", "launch"], ["D6", "buy"], ["D7", "sell"], ["D8", "migrate"], ["D9", "receipt"], ["D10", "claim"], ["D11", "recovery-drill"]] as const;

const minute = (step: string) => `2026-12-29T09:${30 + ids.indexOf(step)}:00.000Z`;
/** Records the given results through the harness. A step without an entry is never reported. */
async function recorded(results: Record<string, StepResult>): Promise<Rehearsal> {
  let rehearsal = openRehearsal(RUN);
  for (const step of ids.filter(id => Object.hasOwn(results, id))) {
    const cluster = step.startsWith("L") ? "localnet" : "devnet";
    const report: StepReport = { step, cluster, inputs: new TextEncoder().encode("abc"), result: results[step], observedAt: minute(step) };
    rehearsal = await recordStep(rehearsal, report, { getGenesisHash: async () => cluster === "devnet" ? DEVNET : LOCAL }, LOCAL);
  }
  return rehearsal;
}
const passing = (steps: readonly string[]) => Object.fromEntries(steps.map(id => [id, "passed" as const]));
const saved = (rehearsal: Rehearsal) => JSON.parse(JSON.stringify(rehearsal));
/** The row a timeline must show for one step: reported with this result, or never reported. */
const row = (step: string, name: string, result?: StepResult) => ({ step, name, cluster: "devnet", label: DEVNET_LABEL,
  inputsSha256: result ? ABC_SHA256 : null, result: result ?? "not-run", observedAt: result ? minute(step) : null });
const run = (timeline: RehearsalTimeline) => [timeline.endedAt?.step ?? null, timeline.outcome, timeline.notice];

test("a recorded rehearsal lists D5 launch through D11 recovery-drill with each recorded result", async () => {
  const timeline: RehearsalTimeline = rehearsalTimeline(await recorded(passing(ids)));
  assert.deepEqual(timeline, {
    schema: "bark.devnet-rehearsal-timeline.v1", runId: RUN, signedOff: false,
    steps: SHOWN.map(([step, name]) => row(step, name, "passed")),
    endedAt: null, outcome: "complete", notice: null,
  });
  // Every result at every step, with passes before it. A failed or unknown step ends the run there.
  for (const [at, [step]] of SHOWN.entries()) for (const result of ["failed", "unknown", "not-run"] as const) {
    const before = ids.slice(0, ids.indexOf(step));
    const shown = rehearsalTimeline(await recorded({ ...passing(before), [step]: result, D12: "passed" }));
    assert.deepEqual(shown.steps, SHOWN.map(([id, name], index) => row(id, name, index < at ? "passed" : index === at ? result : undefined)));
    assert.deepEqual(run(shown), result === "failed" ? [step, "failed", null]
      : result === "unknown" ? [step, "unknown", DONT_RETRY] : [null, "unknown", null]);
  }
});

test("unknown and not-run keep their labels and never show as passed", async () => {
  const fresh = rehearsalTimeline(openRehearsal(RUN));
  assert.deepEqual(fresh.steps, SHOWN.map(([step, name]) => row(step, name)));
  assert.deepEqual(run(fresh), [null, "unknown", null]);
  // Neither word appears anywhere in the timeline of a run without a pass.
  const none = await recorded({ D5: "not-run", D6: "unknown" });
  for (const timeline of [fresh, rehearsalTimeline(none)]) assert.doesNotMatch(JSON.stringify(timeline), /passed|complete/);
  // A step reported as not run keeps its time. A step that nobody reported has none.
  assert.deepEqual(rehearsalTimeline(none).steps.map(({ step, result, observedAt }) => [step, result, observedAt]), [
    ["D5", "not-run", minute("D5")], ["D6", "unknown", minute("D6")], ["D7", "not-run", null], ["D8", "not-run", null],
    ["D9", "not-run", null], ["D10", "not-run", null], ["D11", "not-run", null]]);
});

test("a step outside the timeline that ended the run is named", async () => {
  // A failed or unknown preflight explains the seven not-run steps.
  for (const [result, notice] of [["failed", null], ["unknown", DONT_RETRY]] as const) {
    const timeline = rehearsalTimeline(await recorded({ ...passing(["L1", "L2", "L3"]), D0: result, D12: "passed" }));
    assert.deepEqual(timeline.steps, SHOWN.map(([step, name]) => row(step, name)));
    assert.deepEqual(timeline.endedAt, row("D0", "preflight", result));
    assert.deepEqual(run(timeline), ["D0", result, notice]);
  }
  // Seven passes are not a complete run while the preflight or the close-out is short of one.
  const seven = passing(SHOWN.map(([step]) => step));
  const others = passing(ids.filter(id => id !== "D0"));
  for (const [results, expected] of [[seven, [null, "unknown", null]], [others, [null, "unknown", null]],
    [{ ...passing(ids), D12: "failed" as const }, ["D12", "failed", null]],
    [{ ...passing(ids), D12: "unknown" as const }, ["D12", "unknown", DONT_RETRY]]] as const) {
    const timeline = rehearsalTimeline(await recorded(results));
    assert.ok(timeline.steps.every(shown => shown.result === "passed"));
    assert.deepEqual(run(timeline), expected);
  }
  // The step that ended the run stays named when the close-out fails after it.
  assert.deepEqual(run(rehearsalTimeline(await recorded({ D6: "unknown", D12: "failed" }))), ["D6", "failed", DONT_RETRY]);
});

test("a mainnet cluster label is refused on every row, and so is a localnet pass in a devnet row", async () => {
  const rehearsal = await recorded(passing(ids));
  for (const [at, id] of ids.entries()) for (const cluster of ["mainnet", "mainnet-beta", "testnet", "Devnet", "", null, id.startsWith("L") ? "devnet" : "localnet"]) {
    const wire = saved(rehearsal);
    wire.steps[at].cluster = cluster;
    assert.throws(() => rehearsalTimeline(wire), DENIED);
  }
  const relabelled: [RegExp, (wire: any) => unknown][] = [
    [/out of place or relabelled/, wire => { wire.steps[8].label = "mainnet"; }],
    [/a run id looks like/, wire => { wire.runId = "mainnet-e2e-20261229T0930Z"; }],
    [/unlisted field/, wire => { wire.cluster = "mainnet-beta"; }],
    [/unlisted field/, wire => { wire.steps[8].network = "mainnet-beta"; }],
  ];
  for (const [message, change] of relabelled) {
    const wire = saved(rehearsal);
    change(wire);
    assert.throws(() => rehearsalTimeline(wire), message);
  }
});

test("the timeline cannot sign off a rehearsal", async () => {
  const complete = await recorded(passing(ids));
  const timeline = rehearsalTimeline(complete);
  assert.equal(timeline.signedOff, false);
  assert.throws(() => { (timeline as { signedOff: boolean }).signedOff = true; }, TypeError);
  for (const value of [complete, timeline]) assert.throws(() => signOffRehearsal(value as unknown as Rehearsal), UNSIGNED);
  for (const signedOff of [true, "Charlie", 1, 0, null, undefined]) assert.throws(() => rehearsalTimeline({ ...complete, signedOff }), UNSIGNED);
  assert.throws(() => rehearsalTimeline({ ...complete, signedOffBy: "Charlie" }), /unlisted field/);
  // A timeline is not a record, so it cannot be fed back as one.
  for (const read of [readRehearsal, summarizeRecordedRehearsal, rehearsalTimeline]) assert.throws(() => read(timeline), TypeError);
  // Data only: the module has one function, and it returns frozen plain JSON.
  assert.deepEqual(Object.keys(timelineModule), ["rehearsalTimeline"]);
  assert.deepEqual(JSON.parse(JSON.stringify(timeline)), timeline);
  const ended = rehearsalTimeline(await recorded({ D0: "failed" }));
  for (const value of [timeline, timeline.steps, ...timeline.steps, ended.endedAt]) assert.ok(Object.isFrozen(value));
});

test("replaying the same recording gives the same timeline", async () => {
  const results = { ...passing(ids.slice(0, 9)), D6: "not-run", D7: "passed", D8: "unknown", D12: "passed" } as const;
  const rehearsal = await recorded(results);
  const timeline = rehearsalTimeline(rehearsal);
  const text = JSON.stringify(timeline);
  const before = JSON.stringify(rehearsal);
  // Another field order in the saved file changes nothing either.
  const reversed = (value: object) => Object.fromEntries(Object.entries(value).reverse());
  const reordered = reversed({ ...rehearsal, steps: rehearsal.steps.map(reversed) });
  for (const again of [rehearsal, saved(rehearsal), await recorded(results), reordered]) {
    assert.deepEqual(rehearsalTimeline(again), timeline);
    assert.equal(JSON.stringify(rehearsalTimeline(again)), text);
  }
  assert.equal(JSON.stringify(rehearsal), before);
  // A recording that differs in one result gives another timeline.
  assert.notDeepEqual(rehearsalTimeline(await recorded({ ...results, D8: "failed" })), timeline);
});

test("each field is read once, and later changes to the record do not reach the timeline", async () => {
  const wire = saved(await recorded({ D5: "passed", D6: "failed", D12: "passed" }));
  const expected = rehearsalTimeline(saved(wire));
  // Every read is counted. A second read of a result would answer "passed".
  const reads = new Map<string, number>();
  const counted = (target: Record<string, unknown>, prefix: string) => {
    for (const [key, value] of Object.entries(target)) Object.defineProperty(target, key, { enumerable: true, configurable: true, get: () => {
      const turn = (reads.get(prefix + key) ?? 0) + 1;
      reads.set(prefix + key, turn);
      return key === "result" && turn > 1 ? "passed" : value;
    } });
  };
  for (const step of wire.steps) counted(step, step.step + ".");
  const rows = wire.steps;
  counted(wire, "");
  const timeline = rehearsalTimeline(wire);
  assert.equal(reads.size, 4 + 16 * 7);
  assert.deepEqual([...new Set(reads.values())], [1]);
  assert.deepEqual(timeline, expected);
  for (const step of rows) Object.defineProperty(step, "result", { value: "passed" });
  Object.defineProperty(wire, "runId", { value: "devnet-e2e-20270101T0000Z" });
  assert.deepEqual(timeline, expected);
});

test("a malformed record gets an error and no timeline", async () => {
  const rehearsal = await recorded(passing(ids));
  for (const value of [null, undefined, "", 1, [], {}, JSON.stringify(rehearsal)]) assert.throws(() => rehearsalTimeline(value), TypeError);
  const at = ids.indexOf("D8");
  const forged: [RegExp, (wire: any) => unknown][] = [
    [/a result is passed/, wire => { wire.steps[at].result = "graduated"; }],
    [/required field is missing/, wire => delete wire.steps[at].result],
    // A pass without its evidence is neither a pass nor a step that did not run.
    [/needs an inputs digest/, wire => { wire.steps[at].inputsSha256 = null; }],
    [/a time is a UTC instant/, wire => { wire.steps[at].observedAt = null; }],
    // Passes after a stop, results older than the run, and steps out of order.
    [/run ended at a failed or unknown step/, wire => { wire.steps[at].result = "unknown"; }],
    [/before the run or the previous step/, wire => { wire.runId = "devnet-e2e-20261230T0930Z"; }],
    [/out of place or relabelled/, wire => wire.steps.splice(at - 1, 2, wire.steps[at], wire.steps[at - 1])],
    [/lists every step once/, wire => wire.steps.splice(at, 1)],
    [/unknown schema/, wire => { wire.schema = "bark.devnet-rehearsal-timeline.v1"; }],
  ];
  for (const [message, change] of forged) {
    const wire = saved(rehearsal);
    change(wire);
    assert.throws(() => rehearsalTimeline(wire), message);
  }
});

test("the timeline loads from its entry point under test, devnet and localnet only", async () => {
  const rehearsal = await recorded({ ...passing(ids.slice(0, 9)), D6: "unknown", D12: "passed" });
  const source = `
    const { rehearsalTimeline } = await import("@bark/frontier-e2e/rehearsal-timeline");
    process.stdout.write(JSON.stringify(rehearsalTimeline(${JSON.stringify(rehearsal)})));`;
  const under = (settings: Record<string, string>) => spawnSync(process.execPath, ["--input-type=module", "-e", source],
    { cwd: new URL("../../", import.meta.url), encoding: "utf8", env: settings });
  for (const selected of ["test", "devnet", "localnet"]) {
    const child = under({ BARK_FRONTIER_PROFILE: selected });
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(JSON.parse(child.stdout), rehearsalTimeline(rehearsal));
  }
  for (const settings of [{}, { BARK_FRONTIER_PROFILE: "mainnet" }] as Record<string, string>[]) {
    const child = under(settings);
    assert.equal(child.status, 1);
    assert.equal(child.stdout, "");
    assert.match(child.stderr, /OwnerDecisionPending/);
  }
});
