// synthetic: true
// The summary of a recorded devnet rehearsal. Offline, with a stub genesis provider and made-up inputs.
// Nothing here ran on devnet or on a validator.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { openRehearsal, readRehearsal, recordStep, REHEARSAL_STEPS, signOffRehearsal,
  type Rehearsal, type StepReport, type StepResult } from "../src/devnet-rehearsal-harness.js";
import type { RecordedRehearsalSummary, RecordedRunOutcome } from "../src/index.js";
import { summarizeRecordedRehearsal } from "../src/recorded-rehearsal-summary.js";

// The public devnet genesis hash and a made-up local one. Neither comes from the fence under test.
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const LOCAL = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const RUN = "devnet-e2e-20261229T0930Z";
const ABC_SHA256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const DONT_RETRY = "Outcome unknown. Don't retry.";
const UNSIGNED = { name: "OwnerDecisionPending", message: "Rehearsal sign-off belongs to Charlie; the harness only records steps" };
const DENIED = { name: "ClusterNotAllowed" };
const ids = REHEARSAL_STEPS.map(row => row.step);
// From the spec: launch, buy, sell, receipt and recovery drill.
const LISTED = [["D5", "launch"], ["D6", "buy"], ["D7", "sell"], ["D9", "receipt"], ["D11", "recovery-drill"]];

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
const listed = (rehearsal: Rehearsal) => summarizeRecordedRehearsal(rehearsal).steps.map(row => row.result);
const lists = (rehearsal: Rehearsal) => {
  const { outcome, notice, failedSteps, unknownSteps, notRunSteps } = summarizeRecordedRehearsal(rehearsal);
  return { outcome, notice, failedSteps, unknownSteps, notRunSteps };
};

test("a run in which every step passed is complete and lists launch, buy, sell, receipt and recovery", async () => {
  const rehearsal = await recorded(passing(ids));
  // The package root gives the types. The function is on its own entry point, checked in the last test.
  const summary: RecordedRehearsalSummary = summarizeRecordedRehearsal(rehearsal);
  const outcome: RecordedRunOutcome = summary.outcome;
  assert.equal(outcome, "complete");
  assert.deepEqual(summary, {
    schema: "bark.devnet-rehearsal-summary.v1", runId: RUN, signedOff: false, outcome: "complete", notice: null,
    steps: LISTED.map(([step, name]) => ({ step, name, cluster: "devnet",
      label: "devnet rehearsal: not production, not qualification evidence",
      inputsSha256: ABC_SHA256, result: "passed", observedAt: minute(step) })),
    failedSteps: [], unknownSteps: [], notRunSteps: [],
  });
  // A saved record gives the same summary, and the summary survives JSON itself.
  assert.deepEqual(summarizeRecordedRehearsal(saved(rehearsal)), summary);
  assert.deepEqual(JSON.parse(JSON.stringify(summary)), summary);
});

test("any one step short of a pass keeps the run from being complete, and each result keeps its own list", async () => {
  for (const [at, id] of ids.entries()) {
    const others = ids.filter(other => other !== id);
    // A failed or unknown step ends the run, so only the close-out follows it.
    const ended = [...ids.slice(0, at), ...(id === "D12" ? [] : ["D12"])];
    const after = ids.slice(at + 1).filter(other => other !== "D12");
    assert.deepEqual(lists(await recorded({ ...passing(ended), [id]: "failed" })),
      { outcome: "failed", notice: null, failedSteps: [id], unknownSteps: [], notRunSteps: after });
    assert.deepEqual(lists(await recorded({ ...passing(ended), [id]: "unknown" })),
      { outcome: "unknown", notice: DONT_RETRY, failedSteps: [], unknownSteps: [id], notRunSteps: after });
    // Reported as not-run, or never reported at all.
    for (const results of [{ ...passing(others), [id]: "not-run" as const }, passing(others)])
      assert.deepEqual(lists(await recorded(results)),
        { outcome: "unknown", notice: null, failedSteps: [], unknownSteps: [], notRunSteps: [id] });
  }
});

test("the listed rows keep passed, failed, unknown and not-run apart", async () => {
  assert.deepEqual(listed(openRehearsal(RUN)), Array(5).fill("not-run"));
  assert.deepEqual(listed(await recorded({ D5: "passed", D6: "failed", D12: "passed" })), ["passed", "failed", "not-run", "not-run", "not-run"]);
  assert.deepEqual(listed(await recorded({ D5: "passed", D6: "unknown", D12: "passed" })), ["passed", "unknown", "not-run", "not-run", "not-run"]);
  const reported = summarizeRecordedRehearsal(await recorded({ D5: "passed", D6: "not-run" }));
  assert.deepEqual(reported.steps.map(row => [row.result, row.observedAt]),
    [["passed", minute("D5")], ["not-run", minute("D6")], ["not-run", null], ["not-run", null], ["not-run", null]]);
  // All five passed, yet nothing shows the preflight, the localnet phase or the close-out.
  const five = summarizeRecordedRehearsal(await recorded(passing(LISTED.map(([step]) => step))));
  assert.ok(five.steps.every(row => row.result === "passed"));
  assert.equal(five.outcome, "unknown");
  assert.deepEqual(five.notRunSteps, ["L1", "L2", "L3", "D0", "D1", "D2", "D3", "D4", "D8", "D10", "D12"]);
});

test("a failed close-out does not hide an unknown outcome", async () => {
  const summary = summarizeRecordedRehearsal(await recorded({ ...passing(ids.slice(0, 9)), D6: "unknown", D12: "failed" }));
  assert.deepEqual([summary.outcome, summary.notice, summary.failedSteps, summary.unknownSteps], ["failed", DONT_RETRY, ["D12"], ["D6"]]);
  const reversed = summarizeRecordedRehearsal(await recorded({ ...passing(ids.slice(0, 9)), D6: "failed", D12: "unknown" }));
  assert.deepEqual([reversed.outcome, reversed.notice, reversed.failedSteps, reversed.unknownSteps], ["failed", DONT_RETRY, ["D6"], ["D12"]]);
});

test("a localnet pass never fills a devnet step", async () => {
  const rehearsal = await recorded(passing(["L1", "L2", "L3"]));
  const summary = summarizeRecordedRehearsal(rehearsal);
  assert.ok(summary.steps.every(row => row.cluster === "devnet" && row.result === "not-run" && row.inputsSha256 === null));
  assert.deepEqual([summary.outcome, summary.notRunSteps], ["unknown", ids.slice(3)]);
  // A saved record with the localnet pass moved onto one of the listed devnet rows is refused.
  for (const [step] of LISTED) {
    const at = ids.indexOf(step);
    const { cluster, label, inputsSha256, result } = rehearsal.steps[2];
    const wire = saved(rehearsal);
    Object.assign(wire.steps[at], { cluster, label, inputsSha256, result, observedAt: minute(step) });
    assert.throws(() => summarizeRecordedRehearsal(wire), DENIED);
    wire.steps[at].cluster = "devnet";
    assert.throws(() => summarizeRecordedRehearsal(wire), /out of place or relabelled/);
    wire.steps[at].cluster = "mainnet-beta";
    assert.throws(() => summarizeRecordedRehearsal(wire), DENIED);
  }
});

test("a summary signs nothing off", async () => {
  const complete = await recorded(passing(ids));
  const summary = summarizeRecordedRehearsal(complete);
  assert.equal(summary.signedOff, false);
  assert.equal(complete.signedOff, false);
  assert.throws(() => signOffRehearsal(complete), UNSIGNED);
  assert.throws(() => signOffRehearsal(summary as unknown as Rehearsal), UNSIGNED);
  for (const signedOff of [true, "Charlie", 1, 0, null, undefined]) assert.throws(() => summarizeRecordedRehearsal({ ...complete, signedOff }), UNSIGNED);
  assert.throws(() => summarizeRecordedRehearsal({ ...complete, signedOffBy: "Charlie" }), /unlisted field/);
  // Neither one can stand in for the other, and nothing in a summary can be changed later.
  assert.throws(() => readRehearsal(summary), TypeError);
  assert.throws(() => summarizeRecordedRehearsal(summary), TypeError);
  for (const value of [summary, summary.steps, ...summary.steps, summary.failedSteps, summary.unknownSteps, summary.notRunSteps])
    assert.ok(Object.isFrozen(value));
});

test("a malformed record gets an error and no summary", async () => {
  const rehearsal = await recorded(passing(ids));
  for (const value of [null, undefined, "", 1, [], {}, JSON.stringify(rehearsal)]) assert.throws(() => summarizeRecordedRehearsal(value), TypeError);
  const at = ids.indexOf("D7");
  const forged: [RegExp, (wire: any) => unknown][] = [
    [/a result is passed/, wire => { wire.steps[at].result = "PASSED"; }],
    [/a result is passed/, wire => { wire.steps[at].result = true; }],
    [/required field is missing/, wire => delete wire.steps[at].result],
    // A pass without its evidence is not read as a pass, nor as a step that did not run.
    [/needs an inputs digest/, wire => { wire.steps[at].inputsSha256 = null; }],
    [/a time is a UTC instant/, wire => { wire.steps[at].observedAt = null; }],
    [/run ended at a failed or unknown step/, wire => { wire.steps[at].result = "failed"; }],
    [/before the run or the previous step/, wire => { wire.steps[at].observedAt = minute("D5"); }],
    [/out of place or relabelled/, wire => wire.steps.splice(at - 1, 2, wire.steps[at], wire.steps[at - 1])],
    [/lists every step once/, wire => wire.steps.pop()],
    [/unknown schema/, wire => { wire.schema = "bark.devnet-rehearsal-summary.v1"; }],
  ];
  for (const [message, change] of forged) {
    const wire = saved(rehearsal);
    change(wire);
    assert.throws(() => summarizeRecordedRehearsal(wire), message);
  }
  // An oversized list is refused by its length. No row of it is read.
  let reads = 0;
  const steps = new Proxy(Array(1_000_000), { get(target, field, self) {
    if (field !== "length") reads += 1;
    return Reflect.get(target, field, self);
  } });
  assert.throws(() => summarizeRecordedRehearsal({ ...rehearsal, steps }), /lists every step once/);
  assert.equal(reads, 0);
});

test("each field is read once, and later changes to the record do not reach the summary", async () => {
  const wire = saved(await recorded({ ...passing(ids.slice(0, 9)), D6: "failed", D12: "passed" }));
  const expected = summarizeRecordedRehearsal(saved(wire));
  assert.equal(expected.outcome, "failed");
  let turn = 0;
  Object.defineProperty(wire.steps[ids.indexOf("D6")], "result", { enumerable: true, configurable: true, get: () => ["failed", "passed"][turn++] });
  const summary = summarizeRecordedRehearsal(wire);
  assert.equal(turn, 1);
  assert.deepEqual(summary, expected);
  for (const row of wire.steps) Object.defineProperty(row, "result", { value: "passed" });
  wire.runId = "devnet-e2e-20270101T0000Z";
  assert.deepEqual(summary, expected);
  // A read that fails is an error too.
  Object.defineProperty(wire, "steps", { enumerable: true, get: () => { throw new Error("unreadable record"); } });
  assert.throws(() => summarizeRecordedRehearsal(wire), /unreadable record/);
});

test("the summary loads under the test, devnet and localnet profiles and no other", async () => {
  const rehearsal = await recorded({ ...passing(ids.slice(0, 9)), D6: "unknown", D12: "passed" });
  const source = `
    const { summarizeRecordedRehearsal } = await import("@bark/frontier-e2e/recorded-rehearsal-summary");
    process.stdout.write(JSON.stringify(summarizeRecordedRehearsal(${JSON.stringify(rehearsal)})));`;
  const under = (settings: Record<string, string>) => spawnSync(process.execPath, ["--input-type=module", "-e", source],
    { cwd: new URL("../../", import.meta.url), encoding: "utf8", env: settings });
  for (const selected of ["test", "devnet", "localnet"]) {
    const child = under({ BARK_FRONTIER_PROFILE: selected });
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(JSON.parse(child.stdout), summarizeRecordedRehearsal(rehearsal));
  }
  for (const settings of [{}, { BARK_FRONTIER_PROFILE: "mainnet" }] as Record<string, string>[]) {
    const child = under(settings);
    assert.equal(child.status, 1);
    assert.equal(child.stdout, "");
    assert.match(child.stderr, /OwnerDecisionPending/);
  }
});
