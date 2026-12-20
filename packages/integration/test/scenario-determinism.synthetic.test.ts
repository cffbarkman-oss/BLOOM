/**
 * The three integration scenarios are deterministic and visibly synthetic.
 *
 * `runScenario`, `runFailureScenario` and `runMigrationScenario` use fixed fixtures, no network
 * and no clock. Repeated runs must therefore serialise to identical bytes. Each report and each
 * marker carries `synthetic: true`, so nobody mistakes fixture output for chain data.
 * Migration markers must come back sorted by time, the order a chart draws them.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { runFailureScenario, runMigrationScenario, runScenario } from "../src/scenario.js";

const RUNS = 3;

/**
 * JSON.stringify cannot encode a bigint and throws on one. Each bigint becomes a tagged object,
 * so `500n` never collides with the string "500" or the number 500 in the serialised form.
 */
function bigintReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? { $bigint: value.toString() } : value;
}

function serialise(value: unknown): string {
  return JSON.stringify(value, bigintReplacer);
}

/** Calls `run` RUNS times and returns what each call serialises to. */
function serialisedRuns(run: () => unknown): string[] {
  const out: string[] = [];
  for (let i = 0; i < RUNS; i += 1) out.push(serialise(run()));
  return out;
}

function assertAllEqual(runs: string[], name: string): void {
  assert.equal(runs.length, RUNS, `${name} ran ${RUNS} times`);
  for (const [i, run] of runs.entries()) {
    assert.equal(run, runs[0], `${name} run ${i + 1} differs from run 1`);
  }
}

/** True when each time is finite and never below the time before it. */
function isTimeSorted(markers: ReadonlyArray<{ time: number }>): boolean {
  for (let i = 0; i < markers.length; i += 1) {
    const time = markers[i]!.time;
    if (!Number.isFinite(time)) return false;
    if (i > 0 && time < markers[i - 1]!.time) return false;
  }
  return true;
}

test("the bigint replacer tags each bigint, keeping it apart from strings and numbers", () => {
  assert.throws(() => JSON.stringify({ n: 1n }), TypeError, "plain JSON.stringify refuses a bigint");
  assert.equal(serialise({ n: 500n }), '{"n":{"$bigint":"500"}}');
  assert.equal(serialise({ n: -7n }), '{"n":{"$bigint":"-7"}}');
  assert.notEqual(serialise({ n: 500n }), serialise({ n: "500" }));
  assert.notEqual(serialise({ n: 500n }), serialise({ n: 500 }));
  assert.notEqual(serialise({ n: 500n }), serialise({ n: 501n }));
});

test("runScenario serialises to identical bytes on every run", () => {
  const runs = serialisedRuns(runScenario);
  assertAllEqual(runs, "runScenario");
  // realizedPnl is a bigint, so this run really exercises the replacer
  assert.ok(runs[0]!.includes('"realizedPnl":{"$bigint":"500"}'), runs[0]);
});

test("runFailureScenario serialises to identical bytes on every run", () => {
  const runs = serialisedRuns(runFailureScenario);
  assertAllEqual(runs, "runFailureScenario");
  assert.ok(runs[0]!.includes('"tamperedClaimReason":"bad-signature"'), runs[0]);
});

test("runMigrationScenario serialises to identical bytes on every run", () => {
  const runs = serialisedRuns(runMigrationScenario);
  assertAllEqual(runs, "runMigrationScenario");
  assert.ok(runs[0]!.includes('"kind":"graduation"'), runs[0]);
});

test("a caller mutating one report cannot change the next run", () => {
  const first = runScenario();
  const expected = serialise(runScenario());
  first.keeperFired.push("injected");
  first.realizedPnl = -1n;
  assert.equal(serialise(runScenario()), expected, "runScenario shares no state between runs");

  const migration = runMigrationScenario();
  const expectedMigration = serialise(runMigrationScenario());
  migration.markers.push({ time: 0, kind: "injected", label: "injected", synthetic: true });
  migration.markers[0]!.time = 1;
  migration.sources.push("injected");
  assert.equal(serialise(runMigrationScenario()), expectedMigration, "markers are rebuilt per run");

  const failure = runFailureScenario();
  const expectedFailure = serialise(runFailureScenario());
  failure.firedOrders.push("injected");
  failure.expiredOrders.length = 0;
  assert.equal(serialise(runFailureScenario()), expectedFailure, "runFailureScenario shares no state");
});

test("every scenario report is labelled synthetic with the boolean true", () => {
  const reports: Array<[string, { synthetic: unknown }]> = [
    ["runScenario", runScenario()],
    ["runFailureScenario", runFailureScenario()],
    ["runMigrationScenario", runMigrationScenario()],
  ];
  for (const [name, report] of reports) {
    // strict: a truthy string such as "yes", or the number 1, does not count
    assert.equal(report.synthetic, true, `${name} report is labelled synthetic`);
    assert.ok(Object.prototype.hasOwnProperty.call(report, "synthetic"), `${name} owns the label`);
    assert.ok(serialise(report).includes('"synthetic":true'), `${name} keeps the label once serialised`);
  }
});

test("every migration marker is labelled synthetic", () => {
  const { markers } = runMigrationScenario();
  assert.ok(markers.length > 0, "at least one marker comes back to check");
  for (const [i, marker] of markers.entries()) {
    assert.equal(marker.synthetic, true, `marker ${i} (${marker.kind}) is labelled synthetic`);
    assert.ok(serialise(marker).includes('"synthetic":true'), `marker ${i} keeps the label once serialised`);
  }
});

test("migration markers come back sorted by time", () => {
  const { markers } = runMigrationScenario();
  assert.ok(markers.length > 0, "at least one marker comes back to check");
  assert.ok(isTimeSorted(markers), `markers sorted by time: ${serialise(markers)}`);
  // the graduation marker sits at the AMM trade's time
  assert.equal(markers[markers.length - 1]!.time, 1_700_000_060);
});

test("the sort check rejects marker times that are out of order or not finite", () => {
  // these counter-examples show the check can fail, so its pass above means something
  assert.equal(isTimeSorted([]), true);
  assert.equal(isTimeSorted([{ time: 5 }]), true);
  assert.equal(isTimeSorted([{ time: 5 }, { time: 5 }, { time: 6 }]), true, "equal times keep order");
  assert.equal(isTimeSorted([{ time: 6 }, { time: 5 }]), false, "a later marker before an earlier one");
  assert.equal(isTimeSorted([{ time: 1 }, { time: 3 }, { time: 2 }]), false, "one step back mid-list");
  assert.equal(isTimeSorted([{ time: Number.NaN }]), false, "NaN is no time");
  assert.equal(isTimeSorted([{ time: 1 }, { time: Number.POSITIVE_INFINITY }]), false, "Infinity is no time");
});
