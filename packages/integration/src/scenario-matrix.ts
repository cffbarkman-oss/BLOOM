/**
 * The scenario matrix: every integration scenario, every stage, every invariant, in one summary.
 *
 * `runScenario`, `runFailureScenario` and `runMigrationScenario` each return a report. On their own
 * they only say what happened. This evaluator says whether it is what the fixtures guarantee. It runs
 * each scenario twice and checks named invariants per pipeline stage on the first report. Then it
 * checks that the second report renders identically, where key order and number form count. The
 * result is one table of passed, failed and errored outcomes, each with its fixed step count.
 *
 * Fail closed. A missing field, a wrong type, a non-object report or a throwing runner
 * never counts as a pass. A report must be plain data, with no proxies, and it is copied as soon as
 * its run returns.
 * A runner that throws, or returns something unreadable or oversized, marks only its own scenario
 * `errored`. The other scenarios still run, because a suite that stops at one broken seam hides the rest.
 *
 * This module does no I/O itself: no file system, no network, no environment reads. The default
 * runners are the existing scenario exports, which write their fixture stores under `os.tmpdir()`.
 * Every value is synthetic. Nothing here reads a live chain.
 */

import { isPromise, isProxy } from "node:util/types";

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
  /** Runs that returned a readable report; always `SUITE_RUNS` for a passed or failed scenario. */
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

/**
 * Stages per scenario, named after the numbered steps in `scenario.ts`. Frozen, because every
 * summary shares these lists and a caller must not be able to change the step counts.
 */
export const SCENARIO_STAGES: Readonly<Record<ScenarioKind, readonly string[]>> = Object.freeze({
  normal: Object.freeze(["index", "store", "chart", "fills", "label", "claim", "keeper", "page"]),
  failure: Object.freeze(["reverted-transaction", "malformed-trade", "expired-order", "tampered-claim", "sourceless-label"]),
  migration: Object.freeze(["index-curve", "index-amm", "store", "chart", "graduation-marker"]),
});

const ORDER: readonly ScenarioKind[] = ["normal", "failure", "migration"];

/** Time of the AMM trade in `runMigrationScenario`, where the graduation marker must sit. */
const GRADUATION_TIME = 1_700_000_060;

/** Real reports nest three levels. The bound keeps hostile nesting from overflowing the stack. */
const MAX_DEPTH = 32;

/**
 * Work allowed for one copy or one rendering: a unit per value and per character. Real reports need a
 * few hundred. A shared reference counts every time, so a small graph cannot expand without bound.
 */
const MAX_WORK = 10_000;

interface Budget {
  left: number;
}

function spend(budget: Budget, units: number): void {
  budget.left -= units;
  if (budget.left < 0) throw new RangeError(`report is larger than ${MAX_WORK} units`);
}

/** One unit for the value, plus its length when it prints as text of any size. */
function sizeOf(value: unknown): number {
  if (typeof value === "string") return 1 + value.length;
  if (typeof value === "bigint") return 1 + value.toString(16).length;
  return 1;
}

/**
 * Copies a report value into plain data, reading each field once. Only primitives, dense arrays and
 * plain objects holding enumerable data fields are accepted; anything else throws and names where it
 * sits. A date, map, getter or inherited field could otherwise render as equal when different. So
 * could a proxy: the copy would put its numeric keys back in ascending order.
 * The copy also stops a runner that reuses one object from rewriting earlier runs.
 */
function snapshot(
  value: unknown,
  at: string,
  budget: Budget = { left: MAX_WORK },
  ancestors: ReadonlyArray<readonly [object, object]> = [],
): unknown {
  spend(budget, sizeOf(value));
  if (typeof value === "function" || typeof value === "symbol") throw new TypeError(`${at} is a ${typeof value}`);
  if (typeof value !== "object" || value === null) return value;
  if (isProxy(value)) throw new TypeError(`${at} is a proxy`);
  const seen = ancestors.find(([source]) => source === value);
  if (seen !== undefined) return seen[1];
  const list = Array.isArray(value);
  const prototype: unknown = Object.getPrototypeOf(value);
  const plain = list ? prototype === Array.prototype : prototype === Object.prototype || prototype === null;
  if (!plain) throw new TypeError(`${at} is not a plain object or array`);
  if (ancestors.length >= MAX_DEPTH) throw new TypeError(`${at} is nested deeper than ${MAX_DEPTH} levels`);
  const keys = Reflect.ownKeys(value).filter((key) => !(list && key === "length"));
  if (list && (keys.length !== value.length || !keys.every((key, i) => key === String(i)))) {
    throw new TypeError(`${at} is a sparse array or has extra keys`);
  }
  // no prototype: a field the report lacks must never be read from `Object.prototype`
  const copy: object = list ? [] : (Object.create(null) as object);
  const inner = [...ancestors, [value, copy] as const];
  for (const key of keys) {
    if (typeof key !== "string") throw new TypeError(`${at} has a symbol key`);
    spend(budget, key.length);
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (field === undefined || !Object.hasOwn(field, "value") || !field.enumerable) {
      throw new TypeError(`${at}.${key} is an accessor or a hidden field`);
    }
    const item = snapshot(field.value, `${at}.${key}`, budget, inner);
    Object.defineProperty(copy, key, { value: item, enumerable: true, writable: true, configurable: true });
  }
  return copy;
}

/**
 * A readable rendering that never shows two different reports alike. Object keys keep their own
 * order. Strings are quoted and escaped. A bigint keeps its `n` and `-0` keeps its sign. A missing
 * value reads `missing`, never an empty string. Throws once the text would outgrow `MAX_WORK`.
 */
function render(value: unknown, path: readonly object[] = [], budget: Budget = { left: MAX_WORK }): string {
  spend(budget, sizeOf(value));
  if (value === undefined) return "missing";
  if (value === null) return "null";
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "string") return JSON.stringify(value);
  if (Object.is(value, -0)) return "-0";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value !== "object") return `<${typeof value}>`;
  const seen = path.indexOf(value);
  if (seen !== -1) return `<cycle ^${path.length - seen}>`;
  const inner = [...path, value];
  if (Array.isArray(value)) {
    // `map` skips holes but `join` still prints their separators, so the whole length is paid first
    spend(budget, value.length);
    return `[${value.map((item) => render(item, inner, budget)).join(", ")}]`;
  }
  const fields = value as Record<string, unknown>;
  const name = (key: string) => (/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key));
  const text = (key: string) => {
    spend(budget, key.length);
    return `${name(key)}: ${render(fields[key], inner, budget)}`;
  };
  return `{${Object.keys(fields).map(text).join(", ")}}`;
}

/** `Object.is` for primitives and for each array element, so `-0` is not 0. */
function same(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, i) => Object.is(actual[i], item))
    );
  }
  return Object.is(actual, expected);
}

function equals(id: string, stage: string, actual: unknown, expected: unknown): InvariantOutcome {
  return { id, stage, expected: render(expected), observed: render(actual), passed: same(actual, expected) };
}

function holds(id: string, stage: string, expected: string, actual: unknown, passed: boolean): InvariantOutcome {
  return { id, stage, expected, observed: render(actual), passed };
}

function namedString(value: unknown, refused: string): boolean {
  return typeof value === "string" && value.trim() !== "" && value.trim() !== refused;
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
    // the type check matters: two missing counts would otherwise be equal
    holds(
      "normal.fill-per-event",
      "fills",
      "fills equal stored events",
      report.fills,
      Number.isSafeInteger(report.fills) && report.fills === report.events,
    ),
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
    // an array would read the marker's fields from its prototype
    !Array.isArray(marker) &&
    marker.kind === "graduation" &&
    marker.synthetic === true &&
    marker.time === GRADUATION_TIME &&
    namedString(marker.label, "");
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

/**
 * Compares two runs' reports and names the first field that differs. When every field matches but
 * the fields arrived in another order, both orders are named instead.
 */
function rerunInvariant(scenario: ScenarioKind, first: object, second: object): InvariantOutcome {
  const a = first as Record<string, unknown>;
  const b = second as Record<string, unknown>;
  // a field that is absent and a field that holds `undefined` are different reports
  const field = (report: Record<string, unknown>, key: string) => {
    if (!Object.hasOwn(report, key)) return "missing";
    return report[key] === undefined ? "undefined" : render(report[key], [report]);
  };
  const keys = [...Object.keys(a), ...Object.keys(b)].sort();
  const differing = keys.find((key) => field(a, key) !== field(b, key));
  const firstOrder = render(Object.keys(a));
  const secondOrder = render(Object.keys(b));
  let drift: string | undefined;
  if (differing !== undefined) drift = `differs at ${differing}: ${field(a, differing)} then ${field(b, differing)}`;
  else if (firstOrder !== secondOrder) drift = `differs in key order: ${firstOrder} then ${secondOrder}`;
  return {
    id: `${scenario}.deterministic`,
    stage: "rerun",
    expected: `identical across ${SUITE_RUNS} runs`,
    observed: drift ?? `identical across ${SUITE_RUNS} runs`,
    passed: drift === undefined,
  };
}

/** Describes a thrown value. Reading it can throw again, which must not escape the scenario. */
function messageOf(error: unknown): string {
  try {
    if (error instanceof Error) return `${error.name}: ${error.message}`;
    return `non-error thrown: ${render(error)}`;
  } catch {
    return "a value that cannot be read";
  }
}

/**
 * Marks as handled every rejected promise that a runner returned or threw, however deeply it sits, so
 * that none can end the process later. Reads own data fields only, so no getter or proxy trap runs.
 */
function contain(value: unknown): void {
  // breadth first, so a large or deep branch cannot use up the limit before a promise near the top
  const reached: unknown[] = [value];
  for (let i = 0; i < reached.length; i += 1) {
    const item = reached[i];
    if (typeof item !== "object" || item === null || isProxy(item) || ArrayBuffer.isView(item)) continue;
    try {
      if (isPromise(item)) void Promise.prototype.then.call(item, undefined, () => undefined);
      for (const key of Reflect.ownKeys(item)) {
        const child: unknown = Object.getOwnPropertyDescriptor(item, key)?.value;
        if (typeof child === "object" && reached.length < MAX_WORK && !reached.includes(child)) reached.push(child);
      }
    } catch {
      // a value that cannot be inspected is still refused or reported by the caller
    }
  }
}

/** Tagged, so that a field inherited from `Object.prototype` can never pass for a report. */
type RunResult = { ok: true; report: object } | { ok: false; problem: string };

/** One run: either the report's plain copy, or why there is none. Never throws. */
function runOnce(run: () => unknown): RunResult {
  let value: unknown;
  try {
    value = run();
  } catch (thrown) {
    contain(thrown);
    return { ok: false, problem: `threw ${messageOf(thrown)}` };
  }
  contain(value);
  try {
    if (typeof value !== "object" || value === null) {
      return { ok: false, problem: `returned ${render(value)}, not a report object` };
    }
    if (Array.isArray(value)) return { ok: false, problem: "returned an array, not a report object" };
    return { ok: true, report: snapshot(value, "report") as object };
  } catch (unreadable) {
    return { ok: false, problem: `returned an unreadable report: ${messageOf(unreadable)}` };
  }
}

function evaluateOne(scenario: ScenarioKind, run: () => unknown, check: (report: never) => InvariantOutcome[]): ScenarioOutcome {
  const stages = SCENARIO_STAGES[scenario];
  const reports: object[] = [];
  let error: string | undefined;
  for (let i = 0; i < SUITE_RUNS && error === undefined; i += 1) {
    const result = runOnce(run);
    if (result.ok) reports.push(result.report);
    else error = `run ${i + 1} ${result.problem}`;
  }
  const runs = reports.length;
  const base = { scenario, stages, runs, steps: stages.length * runs };
  let invariants: InvariantOutcome[] = [];
  if (error === undefined) {
    try {
      invariants = [...check(reports[0] as never), rerunInvariant(scenario, reports[0]!, reports[1]!)];
    } catch (unchecked) {
      // back references can make one field render far larger than the report that holds it
      error = `report could not be checked: ${messageOf(unchecked)}`;
    }
  }
  if (error !== undefined) {
    return { ...base, status: "errored", invariants: [], invariantsPassed: 0, invariantsFailed: 0, error };
  }
  const invariantsPassed = invariants.filter((outcome) => outcome.passed).length;
  const invariantsFailed = invariants.length - invariantsPassed;
  return { ...base, status: invariantsFailed === 0 ? "passed" : "failed", invariants, invariantsPassed, invariantsFailed };
}

/**
 * Runs the normal, failure and migration scenarios `SUITE_RUNS` times each and summarises the
 * outcome per scenario, per stage and per invariant.
 *
 * `runners` replaces any of the three scenario functions; by default the existing exports run. Only
 * an absent or `undefined` entry takes the default, so any other non-function errors its scenario.
 * The summary is identical for identical runner behaviour.
 */
export function evaluateScenarioSuite(runners: Partial<ScenarioSuiteRunners> = {}): ScenarioSuiteSummary {
  const chosen: ScenarioSuiteRunners = {
    normal: runners.normal === undefined ? runScenario : runners.normal,
    failure: runners.failure === undefined ? runFailureScenario : runners.failure,
    migration: runners.migration === undefined ? runMigrationScenario : runners.migration,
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
