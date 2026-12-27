/**
 * The scenario matrix: every integration scenario, every stage, every invariant, in one summary.
 *
 * `runScenario`, `runFailureScenario` and `runMigrationScenario` each return a report. On their own
 * they only say what happened. This evaluator says whether it is what the fixtures guarantee. It runs
 * each scenario twice and checks named invariants per pipeline stage on the first report. Then it
 * checks that the second report renders identically. The result is one table of pass, fail and errored
 * outcomes with fixed step counts.
 *
 * Fail closed. A missing field, a wrong type, a non-object report or a throwing runner
 * never counts as a pass. A runner that throws marks only its own scenario `errored`. The other
 * scenarios still run, because a suite that stops at the first broken seam hides the rest.
 *
 * This module does no I/O itself: no file system, no network, no environment reads. The default
 * runners are the existing scenario exports, which write their fixture stores under `os.tmpdir()`.
 * Every value is synthetic. Nothing here reads a live chain.
 */

import { runFailureScenario, runMigrationScenario, runScenario } from "./scenario.js";
import type { FailureReport, ScenarioReport } from "./scenario.js";

/** The three scenarios, in the order the suite runs them. */
export type ScenarioKind = "normal" | "failure" | "migration";

/** What the migration scenario returns: the report plus the graduation markers. */
export type MigrationScenarioReport = ReturnType<typeof runMigrationScenario>;

/** The scenario functions the suite calls. Tests inject replacements to prove each check can fail. */
export interface ScenarioSuiteRunners {
  normal: () => ScenarioReport;
  failure: () => FailureReport;
  migration: () => MigrationScenarioReport;
}

export interface InvariantOutcome {
  /** Stable id, `<scenario>.<name>`. */
  id: string;
  /** The pipeline stage the invariant belongs to (one of the scenario's `stages`, or `rerun`). */
  stage: string;
  expected: string;
  observed: string;
  passed: boolean;
}

export type ScenarioStatus = "passed" | "failed" | "errored";

export interface ScenarioOutcome {
  scenario: ScenarioKind;
  status: ScenarioStatus;
  /** The pipeline stages the scenario covers, in execution order. */
  stages: readonly string[];
  /** Runs that returned a report; `SUITE_RUNS` when nothing threw. */
  runs: number;
  /** `stages.length` times `runs`: the stages that completed. */
  steps: number;
  /** Empty when the scenario errored: no invariant is then reported as having been checked. */
  invariants: InvariantOutcome[];
  invariantsPassed: number;
  invariantsFailed: number;
  /** Why the scenario errored; absent otherwise. */
  error?: string;
}

export interface ScenarioSuiteTotals {
  scenarios: number;
  passed: number;
  failed: number;
  errored: number;
  invariants: number;
  invariantsPassed: number;
  invariantsFailed: number;
  steps: number;
}

export interface ScenarioSuiteSummary {
  /** `passed` only when every scenario passed (each passed scenario checked its rerun invariant). */
  status: "passed" | "failed";
  scenarios: ScenarioOutcome[];
  totals: ScenarioSuiteTotals;
  /** Every value above comes from fixed fixtures and never from a live chain. */
  synthetic: true;
}

/** Each scenario runs this many times. The second run shows the first was no fluke. */
export const SUITE_RUNS = 2;

/** Stages per scenario, named after the numbered steps in `scenario.ts`. */
export const SCENARIO_STAGES: Readonly<Record<ScenarioKind, readonly string[]>> = {
  normal: ["index", "store", "chart", "fills", "label", "claim", "keeper", "page"],
  failure: ["reverted-transaction", "malformed-trade", "expired-order", "tampered-claim", "sourceless-label"],
  migration: ["index-curve", "index-amm", "store", "chart", "graduation-marker"],
};

const ORDER: readonly ScenarioKind[] = ["normal", "failure", "migration"];

/** Time of the AMM trade in `runMigrationScenario`, where the graduation marker must sit. */
const GRADUATION_TIME = 1_700_000_060;

/**
 * A stable, readable rendering of any report value. Object keys are sorted so key order never
 * counts as a difference. A bigint keeps its `n` so `500n` never equals the number 500, and a
 * missing field reads `missing`, never an empty string.
 */
function render(value: unknown, path: readonly object[] = []): string {
  if (value === undefined) return "missing";
  if (value === null) return "null";
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "string") return `"${value}"`;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value !== "object") return `<${typeof value}>`;
  if (path.includes(value)) return "<cycle>";
  const inner = [...path, value];
  if (Array.isArray(value)) return `[${value.map((item) => render(item, inner)).join(", ")}]`;
  const fields = value as Record<string, unknown>;
  const keys = Object.keys(fields).sort();
  return `{${keys.map((key) => `${key}: ${render(fields[key], inner)}`).join(", ")}}`;
}

/** Strict equality for primitives, element-wise strict equality for arrays. */
function same(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, i) => actual[i] === item)
    );
  }
  return actual === expected;
}

function equals(id: string, stage: string, actual: unknown, expected: unknown): InvariantOutcome {
  return { id, stage, expected: render(expected), observed: render(actual), passed: same(actual, expected) };
}

function holds(id: string, stage: string, expected: string, actual: unknown, passed: boolean): InvariantOutcome {
  return { id, stage, expected, observed: render(actual), passed };
}

function namedString(value: unknown, refused: string): boolean {
  return typeof value === "string" && value.trim() !== "" && value !== refused;
}

/**
 * Normal path: two trades by one wallet at 10 then 15, 100 base each, for 1,000 and 1,500 quote.
 * Both blockTimes fall in one minute, so the chart has a single candle.
 */
function normalInvariants(report: ScenarioReport): InvariantOutcome[] {
  return [
    equals("normal.synthetic", "index", report.synthetic, true),
    equals("normal.events-stored", "store", report.events, 2),
    equals("normal.candles", "chart", report.candles, 1),
    holds("normal.fill-per-event", "fills", "fills equal stored events", report.fills, report.fills === report.events),
    // sold 100 for 1,500 after buying 100 for 1,000: 500 quote units, in bigint
    equals("normal.realized-pnl", "fills", report.realizedPnl, 500n),
    holds("normal.creator-label", "label", "a named label, not \"unlabelled\"", report.label, namedString(report.label, "unlabelled")),
    equals("normal.claim-valid", "claim", report.claimValid, true),
    // orders on another mint, pool or quote asset must stay unfired
    equals("normal.keeper-fired", "keeper", report.keeperFired, ["o-1"]),
    // 1 lamport raised of an 85 SOL target, so still on the curve
    equals("normal.page-phase", "page", report.pagePhase, "curve"),
  ];
}

/** Failure path: a reverted transaction, a malformed trade, an expired order, a tampered claim, a label without a source. */
function failureInvariants(report: FailureReport): InvariantOutcome[] {
  return [
    equals("failure.synthetic", "reverted-transaction", report.synthetic, true),
    equals("failure.reverted-skipped", "reverted-transaction", report.failedTransactionsSkipped, 1),
    equals("failure.good-stored", "reverted-transaction", report.eventsStored, 1),
    equals("failure.malformed-counted", "malformed-trade", report.malformedTrades, 1),
    equals("failure.expired-reported", "expired-order", report.expiredOrders, ["expired"]),
    equals("failure.live-fired", "expired-order", report.firedOrders, ["live"]),
    holds(
      "failure.tamper-named",
      "tampered-claim",
      "a named rejection reason, not \"none\"",
      report.tamperedClaimReason,
      namedString(report.tamperedClaimReason, "none"),
    ),
    equals("failure.label-rejected", "sourceless-label", report.rejectedLabels, 1),
    equals("failure.label-not-stored", "sourceless-label", report.labelsStored, 0),
  ];
}

/** Migration path: a curve trade at 2 and an AMM trade at 3, one minute apart, for one mint. */
function migrationInvariants(report: MigrationScenarioReport): InvariantOutcome[] {
  const markers: unknown = report.markers;
  const marker = Array.isArray(markers) && markers.length === 1 ? (markers[0] as Record<string, unknown> | null) : undefined;
  const graduation =
    typeof marker === "object" &&
    marker !== null &&
    marker.kind === "graduation" &&
    marker.synthetic === true &&
    marker.time === GRADUATION_TIME;
  return [
    equals("migration.synthetic", "index-curve", report.synthetic, true),
    equals("migration.sources", "index-amm", report.sources, ["pumpfun", "pumpswap"]),
    equals("migration.events-stored", "store", report.events, 2),
    equals("migration.candles", "chart", report.candles, 2),
    equals("migration.continuous", "chart", report.continuous, true),
    equals("migration.first-price", "chart", report.firstPrice, 2),
    equals("migration.last-price", "chart", report.lastPrice, 3),
    holds(
      "migration.graduation-marker",
      "graduation-marker",
      `one synthetic graduation marker at ${GRADUATION_TIME}`,
      markers,
      graduation,
    ),
  ];
}

/** Compares two runs' reports field by field and names the first field that differs. */
function rerunInvariant(scenario: ScenarioKind, first: object, second: object): InvariantOutcome {
  const a = first as Record<string, unknown>;
  const b = second as Record<string, unknown>;
  const keys = [...Object.keys(a), ...Object.keys(b)].sort();
  const differing = keys.find((key) => render(a[key]) !== render(b[key]));
  return {
    id: `${scenario}.deterministic`,
    stage: "rerun",
    expected: `identical across ${SUITE_RUNS} runs`,
    observed:
      differing === undefined
        ? `identical across ${SUITE_RUNS} runs`
        : `differs at ${differing}: ${render(a[differing])} then ${render(b[differing])}`,
    passed: differing === undefined,
  };
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return `non-error thrown: ${render(error)}`;
}

function evaluateOne(scenario: ScenarioKind, run: () => unknown, check: (report: never) => InvariantOutcome[]): ScenarioOutcome {
  const stages = SCENARIO_STAGES[scenario];
  const reports: object[] = [];
  let error: string | undefined;
  for (let i = 0; i < SUITE_RUNS && error === undefined; i += 1) {
    try {
      const report: unknown = run();
      if (typeof report !== "object" || report === null || Array.isArray(report)) {
        error = `run ${i + 1} returned ${render(report)}, not a report object`;
      } else {
        reports.push(report);
      }
    } catch (thrown) {
      error = `run ${i + 1} threw ${messageOf(thrown)}`;
    }
  }
  const runs = reports.length;
  const base = { scenario, stages, runs, steps: stages.length * runs };
  if (error !== undefined) {
    return { ...base, status: "errored", invariants: [], invariantsPassed: 0, invariantsFailed: 0, error };
  }
  const invariants = [...check(reports[0] as never), rerunInvariant(scenario, reports[0]!, reports[1]!)];
  const invariantsPassed = invariants.filter((outcome) => outcome.passed).length;
  const invariantsFailed = invariants.length - invariantsPassed;
  return { ...base, status: invariantsFailed === 0 ? "passed" : "failed", invariants, invariantsPassed, invariantsFailed };
}

/**
 * Runs the normal, failure and migration scenarios `SUITE_RUNS` times each and summarises the
 * outcome per scenario, per stage and per invariant.
 *
 * `runners` replaces any of the three scenario functions; by default the existing exports run.
 * The summary is identical for identical runner behaviour.
 */
export function evaluateScenarioSuite(runners: Partial<ScenarioSuiteRunners> = {}): ScenarioSuiteSummary {
  const chosen: ScenarioSuiteRunners = {
    normal: runners.normal ?? runScenario,
    failure: runners.failure ?? runFailureScenario,
    migration: runners.migration ?? runMigrationScenario,
  };
  const checkers: Record<ScenarioKind, (report: never) => InvariantOutcome[]> = {
    normal: normalInvariants,
    failure: failureInvariants,
    migration: migrationInvariants,
  };
  const scenarios = ORDER.map((kind) => evaluateOne(kind, chosen[kind], checkers[kind]));
  const count = (status: ScenarioStatus) => scenarios.filter((outcome) => outcome.status === status).length;
  const sum = (pick: (outcome: ScenarioOutcome) => number) => scenarios.reduce((total, outcome) => total + pick(outcome), 0);
  const totals: ScenarioSuiteTotals = {
    scenarios: scenarios.length,
    passed: count("passed"),
    failed: count("failed"),
    errored: count("errored"),
    invariants: sum((outcome) => outcome.invariants.length),
    invariantsPassed: sum((outcome) => outcome.invariantsPassed),
    invariantsFailed: sum((outcome) => outcome.invariantsFailed),
    steps: sum((outcome) => outcome.steps),
  };
  const status = totals.passed === totals.scenarios ? "passed" : "failed";
  return { status, scenarios, totals, synthetic: true };
}
