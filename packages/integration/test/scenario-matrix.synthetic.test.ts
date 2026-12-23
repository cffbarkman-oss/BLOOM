/**
 * The scenario matrix runs all three integration scenarios. It fails closed on every broken seam.
 *
 * The real runs must pass with exact counts. Each injected runner changes one report field, and
 * exactly that invariant must fail. Examples of mutations this suite catches in the evaluator:
 * dropping the keeper check, setting `SUITE_RUNS` to 1, comparing `realizedPnl` with `>= 0n`,
 * or treating a thrown runner as passed. All fixtures are synthetic: no network, keys or funds.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { runFailureScenario, runMigrationScenario, runScenario } from "../src/scenario.js";
import type { FailureReport, ScenarioReport } from "../src/scenario.js";
import {
  evaluateScenarioSuite,
  SCENARIO_STAGES,
  SUITE_RUNS,
  type MigrationScenarioReport,
  type ScenarioOutcome,
  type ScenarioSuiteSummary,
} from "../src/scenario-matrix.js";

function outcome(summary: ScenarioSuiteSummary, scenario: string): ScenarioOutcome {
  const found = summary.scenarios.find((item) => item.scenario === scenario);
  assert.ok(found, `scenario ${scenario} is in the summary`);
  return found;
}

/** Ids of the invariants that failed, across the whole suite. */
function failedIds(summary: ScenarioSuiteSummary): string[] {
  return summary.scenarios.flatMap((item) => item.invariants.filter((inv) => !inv.passed).map((inv) => inv.id));
}

test("the real suite passes every invariant with exact counts", () => {
  const summary = evaluateScenarioSuite();
  assert.equal(summary.status, "passed");
  assert.equal(summary.synthetic, true);
  assert.deepEqual(
    summary.scenarios.map((item) => [item.scenario, item.status, item.runs, item.invariants.length]),
    [
      ["normal", "passed", 2, 10],
      ["failure", "passed", 2, 10],
      ["migration", "passed", 2, 9],
    ],
  );
  assert.deepEqual(summary.totals, {
    scenarios: 3,
    passed: 3,
    failed: 0,
    errored: 0,
    invariants: 29,
    invariantsPassed: 29,
    invariantsFailed: 0,
    steps: 36,
  });
  assert.deepEqual(failedIds(summary), []);
});

test("step counts are stages times runs per scenario", () => {
  assert.equal(SUITE_RUNS, 2);
  const summary = evaluateScenarioSuite();
  for (const item of summary.scenarios) {
    assert.deepEqual(item.stages, SCENARIO_STAGES[item.scenario]);
    assert.equal(item.steps, item.stages.length * SUITE_RUNS, `${item.scenario} steps`);
  }
  assert.deepEqual(
    summary.scenarios.map((item) => item.steps),
    [16, 10, 10],
  );
});

test("every invariant names a declared stage or the rerun", () => {
  const summary = evaluateScenarioSuite();
  for (const item of summary.scenarios) {
    for (const inv of item.invariants) {
      assert.ok(inv.id.startsWith(`${item.scenario}.`), `${inv.id} is prefixed by its scenario`);
      assert.ok(inv.stage === "rerun" || item.stages.includes(inv.stage), `${inv.id} stage ${inv.stage}`);
      assert.equal(inv.passed, true, `${inv.id} passes on the real run`);
    }
    assert.equal(new Set(item.invariants.map((inv) => inv.id)).size, item.invariants.length, "ids are unique");
  }
  const normal = outcome(summary, "normal");
  const pnl = normal.invariants.find((inv) => inv.id === "normal.realized-pnl");
  assert.deepEqual(pnl, { id: "normal.realized-pnl", stage: "fills", expected: "500n", observed: "500n", passed: true });
});

test("two evaluations of the real suite are deep-equal", () => {
  assert.deepEqual(evaluateScenarioSuite(), evaluateScenarioSuite());
});

test("realized PnL off by one unit fails only that invariant", () => {
  const summary = evaluateScenarioSuite({ normal: () => ({ ...runScenario(), realizedPnl: 499n }) });
  assert.equal(summary.status, "failed");
  assert.deepEqual(failedIds(summary), ["normal.realized-pnl"]);
  const normal = outcome(summary, "normal");
  assert.equal(normal.status, "failed");
  assert.equal(normal.invariantsFailed, 1);
  assert.equal(normal.invariants.find((inv) => !inv.passed)?.observed, "499n");
  assert.equal(outcome(summary, "failure").status, "passed");
  assert.equal(summary.totals.failed, 1);
  assert.equal(summary.totals.invariantsFailed, 1);
});

test("a number where a bigint belongs never passes as equal", () => {
  const report = { ...runScenario(), realizedPnl: 500 } as unknown as ScenarioReport;
  const summary = evaluateScenarioSuite({ normal: () => report });
  assert.deepEqual(failedIds(summary), ["normal.realized-pnl"]);
  assert.equal(outcome(summary, "normal").invariants.find((inv) => !inv.passed)?.observed, "500");
});

test("the keeper firing a cross-mint order fails the keeper invariant", () => {
  const summary = evaluateScenarioSuite({
    normal: () => ({ ...runScenario(), keeperFired: ["o-1", "o-other-mint"] }),
  });
  assert.deepEqual(failedIds(summary), ["normal.keeper-fired"]);
});

test("a stored reverted transaction and an expired fill both fail", () => {
  const broken: FailureReport = {
    ...runFailureScenario(),
    failedTransactionsSkipped: 0,
    eventsStored: 2,
    expiredOrders: [],
    firedOrders: ["expired", "live"],
  };
  const summary = evaluateScenarioSuite({ failure: () => broken });
  assert.deepEqual(failedIds(summary), [
    "failure.reverted-skipped",
    "failure.good-stored",
    "failure.expired-reported",
    "failure.live-fired",
  ]);
  assert.equal(outcome(summary, "failure").invariantsFailed, 4);
});

test("a tampered claim reported as none or blank fails", () => {
  for (const reason of ["none", " ", ""]) {
    const summary = evaluateScenarioSuite({
      failure: () => ({ ...runFailureScenario(), tamperedClaimReason: reason }),
    });
    assert.deepEqual(failedIds(summary), ["failure.tamper-named"], `reason "${reason}"`);
  }
});

test("a migration that loses the seam fails continuity and sources", () => {
  const real = runMigrationScenario();
  const broken: MigrationScenarioReport = { ...real, sources: ["pumpfun"], continuous: false, candles: 1, lastPrice: 2 };
  const summary = evaluateScenarioSuite({ migration: () => broken });
  assert.deepEqual(failedIds(summary), [
    "migration.sources",
    "migration.candles",
    "migration.continuous",
    "migration.last-price",
  ]);
});

test("a graduation marker off the seam or unlabelled fails", () => {
  const real = runMigrationScenario();
  const variants: MigrationScenarioReport["markers"][] = [
    [],
    [{ ...real.markers[0]!, time: 1_700_000_000 }],
    [{ ...real.markers[0]!, kind: "price-jump" }],
    [{ ...real.markers[0]!, synthetic: false as unknown as true }],
    [real.markers[0]!, real.markers[0]!],
  ];
  for (const markers of variants) {
    const summary = evaluateScenarioSuite({ migration: () => ({ ...real, markers }) });
    assert.deepEqual(failedIds(summary), ["migration.graduation-marker"], `markers ${markers.length}`);
  }
});

test("missing fields and a missing synthetic flag fail closed", () => {
  const { synthetic: _s, label: _l, ...rest } = runScenario();
  const summary = evaluateScenarioSuite({ normal: () => rest as unknown as ScenarioReport });
  assert.deepEqual(failedIds(summary), ["normal.synthetic", "normal.creator-label"]);
  const normal = outcome(summary, "normal");
  assert.deepEqual(
    normal.invariants.filter((inv) => !inv.passed).map((inv) => inv.observed),
    ["missing", "missing"],
  );
});

test("a throwing runner errors only its scenario and checks nothing there", () => {
  let calls = 0;
  const summary = evaluateScenarioSuite({
    failure: () => {
      calls += 1;
      throw new RangeError("synthetic seam break");
    },
  });
  assert.equal(calls, 1, "no second run after a throw");
  const failure = outcome(summary, "failure");
  assert.equal(failure.status, "errored");
  assert.equal(failure.error, "run 1 threw RangeError: synthetic seam break");
  assert.deepEqual([failure.runs, failure.steps, failure.invariants.length], [0, 0, 0]);
  assert.equal(outcome(summary, "normal").status, "passed");
  assert.equal(outcome(summary, "migration").status, "passed");
  assert.equal(summary.status, "failed");
  assert.deepEqual([summary.totals.errored, summary.totals.steps, summary.totals.invariants], [1, 26, 19]);
});

test("a second-run throw counts the first run's steps only", () => {
  let calls = 0;
  const summary = evaluateScenarioSuite({
    migration: () => {
      calls += 1;
      if (calls === 2) throw "plain string";
      return runMigrationScenario();
    },
  });
  const migration = outcome(summary, "migration");
  assert.equal(migration.status, "errored");
  assert.equal(migration.error, 'run 2 threw non-error thrown: "plain string"');
  assert.deepEqual([migration.runs, migration.steps], [1, 5]);
});

test("a runner returning null or an array is errored, not passed", () => {
  for (const bad of [null, undefined, 7, [], "report"]) {
    const summary = evaluateScenarioSuite({ normal: () => bad as unknown as ScenarioReport });
    const normal = outcome(summary, "normal");
    assert.equal(normal.status, "errored", `value ${String(bad)}`);
    assert.match(normal.error ?? "", /^run 1 returned .*, not a report object$/);
    assert.equal(summary.status, "failed");
  }
});

test("a report that changes between runs fails the rerun invariant", () => {
  let calls = 0;
  const summary = evaluateScenarioSuite({
    normal: () => {
      calls += 1;
      return { ...runScenario(), keeperFired: calls === 1 ? ["o-1"] : [] };
    },
  });
  assert.equal(calls, SUITE_RUNS);
  assert.deepEqual(failedIds(summary), ["normal.deterministic"]);
  const rerun = outcome(summary, "normal").invariants.find((inv) => inv.id === "normal.deterministic");
  assert.equal(rerun?.stage, "rerun");
  assert.equal(rerun?.observed, 'differs at keeperFired: ["o-1"] then []');
});

test("a cyclic report renders without overflowing the stack", () => {
  const report = { ...runScenario() } as ScenarioReport & { self?: unknown };
  report.self = report;
  const summary = evaluateScenarioSuite({ normal: () => report });
  assert.equal(outcome(summary, "normal").status, "passed");
});

test("each real runner is called exactly twice", () => {
  const calls = { normal: 0, failure: 0, migration: 0 };
  evaluateScenarioSuite({
    normal: () => (calls.normal += 1, runScenario()),
    failure: () => (calls.failure += 1, runFailureScenario()),
    migration: () => (calls.migration += 1, runMigrationScenario()),
  });
  assert.deepEqual(calls, { normal: 2, failure: 2, migration: 2 });
});
