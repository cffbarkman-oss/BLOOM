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
  type ScenarioSuiteRunners,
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

const REAL = { normal: runScenario(), failure: runFailureScenario(), migration: runMigrationScenario() };
const KINDS = ["normal", "failure", "migration"] as const;
type Kind = (typeof KINDS)[number];

/** The suite with one runner returning the given values in turn; the last value repeats. */
function withReports(kind: Kind, ...values: unknown[]): ScenarioSuiteSummary {
  let calls = 0;
  const runner = () => values[Math.min(calls++, values.length - 1)];
  return evaluateScenarioSuite({ [kind]: runner } as Partial<ScenarioSuiteRunners>);
}

/** The observed text of a failed rerun invariant in one scenario. */
function drift(summary: ScenarioSuiteSummary, kind: Kind): string {
  const rerun = outcome(summary, kind).invariants.find((inv) => inv.id === `${kind}.deterministic`);
  assert.equal(rerun?.passed, false, `${kind} rerun fails`);
  assert.equal(summary.status, "failed");
  return rerun?.observed ?? "";
}

/** A copy of an object with its keys in reverse order. */
function reversed<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).reverse()) as T;
}

test("a runner that mutates one shared report cannot rewrite run one", () => {
  const shared = structuredClone(REAL.normal);
  let calls = 0;
  const summary = evaluateScenarioSuite({
    normal: () => {
      calls += 1;
      if (calls === 2) shared.keeperFired.push("o-other-mint");
      return shared;
    },
  });
  assert.equal(drift(summary, "normal"), 'differs at keeperFired: ["o-1"] then ["o-1", "o-other-mint"]');
  assert.deepEqual(failedIds(summary), ["normal.deterministic"], "the invariants read the first run");
});

test("top-level key order drift fails with both orders named", () => {
  for (const kind of KINDS) {
    const summary = withReports(kind, REAL[kind], reversed(REAL[kind]));
    const keys = Object.keys(REAL[kind]).map((key) => `"${key}"`);
    assert.equal(
      drift(summary, kind),
      `differs in key order: [${keys.join(", ")}] then [${[...keys].reverse().join(", ")}]`,
    );
    assert.deepEqual(failedIds(summary), [`${kind}.deterministic`]);
  }
});

test("nested key order drift fails and names the field", () => {
  const moved = { ...REAL.migration, markers: REAL.migration.markers.map(reversed) };
  const observed = drift(withReports("migration", REAL.migration, moved), "migration");
  assert.match(observed, /^differs at markers: \[\{time: 1700000060, .*\] then \[\{synthetic: true, .*\]$/);
});

test("negative zero is neither zero nor the same run", () => {
  const signed = { ...REAL.failure, labelsStored: -0 };
  const first = withReports("failure", signed);
  assert.deepEqual(failedIds(first), ["failure.label-not-stored"]);
  assert.equal(outcome(first, "failure").invariants.find((inv) => !inv.passed)?.observed, "-0");
  const second = withReports("failure", REAL.failure, signed);
  assert.equal(drift(second, "failure"), "differs at labelsStored: 0 then -0");
});

test("number, string and bigint forms of one value differ between runs", () => {
  for (const [value, shown] of [[500, "500"], ["500n", '"500n"'], ["500", '"500"']] as const) {
    const summary = withReports("normal", REAL.normal, { ...REAL.normal, realizedPnl: value });
    assert.equal(drift(summary, "normal"), `differs at realizedPnl: 500n then ${shown}`);
  }
});

test("delimiters inside strings and keys cannot forge an identical rendering", () => {
  const lists = withReports(
    "normal",
    { ...REAL.normal, extra: ['a", "b'] },
    { ...REAL.normal, extra: ["a", "b"] },
  );
  assert.equal(drift(lists, "normal"), 'differs at extra: ["a\\", \\"b"] then ["a", "b"]');
  const keyed = withReports(
    "normal",
    { ...REAL.normal, extra: { "a: 1, b": 2 } },
    { ...REAL.normal, extra: { a: 1, b: 2 } },
  );
  assert.equal(drift(keyed, "normal"), 'differs at extra: {"a: 1, b": 2} then {a: 1, b: 2}');
});

test("an absent field and an undefined field are different runs", () => {
  const summary = withReports("normal", REAL.normal, { ...REAL.normal, extra: undefined });
  assert.equal(drift(summary, "normal"), "differs at extra: missing then undefined");
});

test("cycles that close at different depths differ between runs", () => {
  const looped = (toRoot: boolean) => {
    const report: Record<string, unknown> = { ...REAL.normal };
    const child: Record<string, unknown> = {};
    child["back"] = toRoot ? report : child;
    report["extra"] = child;
    return report;
  };
  const summary = withReports("normal", looped(true), looped(false));
  assert.equal(drift(summary, "normal"), "differs at extra: {back: <cycle ^2>} then {back: <cycle ^1>}");
});

test("anything but plain data errors that scenario alone", () => {
  class Carrier {
    events = 2;
  }
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  let deep: unknown = 0;
  for (let i = 0; i < 40; i += 1) deep = [deep];
  const hidden = Object.defineProperty({ ...REAL.normal }, "extra", { value: 1, enumerable: false });
  const getter = Object.defineProperty({ ...REAL.normal }, "label", {
    get: () => {
      throw new Error("synthetic getter");
    },
    enumerable: true,
  });
  const withExtra = (extra: unknown) => ({ ...REAL.normal, extra });
  const cases: Array<[string, unknown, RegExp]> = [
    ["date", withExtra(new Date(0)), /report\.extra is not a plain object or array$/],
    ["map", withExtra(new Map([["a", 1]])), /report\.extra is not a plain object or array$/],
    ["set", { ...REAL.normal, keeperFired: new Set(["o-1"]) }, /report\.keeperFired is not a plain/],
    ["boxed number", { ...REAL.normal, events: Object(2) as unknown }, /report\.events is not a plain/],
    ["class instance", new Carrier(), /report is not a plain object or array$/],
    ["inherited fields", Object.create(REAL.normal) as unknown, /report is not a plain object or array$/],
    ["function", withExtra(() => 1), /report\.extra is a function$/],
    ["symbol", withExtra(Symbol("x")), /report\.extra is a symbol$/],
    ["symbol key", { ...REAL.normal, [Symbol("x")]: 1 }, /report has a symbol key$/],
    ["throwing getter", getter, /report\.label is an accessor or a hidden field$/],
    ["hidden field", hidden, /report\.extra is an accessor or a hidden field$/],
    ["sparse array", withExtra(new Array(2)), /report\.extra is a sparse array or has extra keys$/],
    ["array with keys", withExtra(Object.assign([1], { note: 1 })), /report\.extra is a sparse array/],
    ["deep nesting", withExtra(deep), /is nested deeper than 32 levels$/],
    ["revoked proxy", withExtra(revoked.proxy), /returned an unreadable report: TypeError: /],
  ];
  for (const [name, value, expected] of cases) {
    for (const [values, run] of [[[value], 1], [[REAL.normal, value], 2]] as const) {
      const summary = withReports("normal", ...values);
      const normal = outcome(summary, "normal");
      assert.equal(normal.status, "errored", `${name} at run ${run}`);
      assert.ok(normal.error?.startsWith(`run ${run} returned `), `${name}: ${normal.error}`);
      assert.match(normal.error ?? "", expected, name);
      assert.deepEqual([normal.runs, normal.steps, normal.invariants.length], [run - 1, 8 * (run - 1), 0], name);
      assert.deepEqual([summary.totals.passed, summary.totals.errored], [2, 1], name);
    }
  }
});

test("every report field is required and typed", () => {
  const wrong: unknown[] = [null, undefined, "500", 1, true, [], {}, 500n];
  const realType = (value: unknown) => (Array.isArray(value) ? "array" : typeof value);
  for (const kind of KINDS) {
    for (const [key, real] of Object.entries(REAL[kind])) {
      const without: Record<string, unknown> = { ...REAL[kind] };
      delete without[key];
      assert.equal(outcome(withReports(kind, without), kind).status, "failed", `${kind}.${key} deleted`);
      for (const value of wrong) {
        // an empty list has the right type but wrong content, so it stays
        if (realType(value) === realType(real) && !Array.isArray(value)) continue;
        const summary = withReports(kind, { ...REAL[kind], [key]: value });
        assert.equal(outcome(summary, kind).status, "failed", `${kind}.${key} = ${String(value)}`);
      }
    }
  }
});

test("every graduation marker field is required and typed", () => {
  const marker = REAL.migration.markers[0]!;
  for (const key of Object.keys(marker)) {
    const without: Record<string, unknown> = { ...marker };
    delete without[key];
    for (const broken of [without, { ...marker, [key]: null }, { ...marker, [key]: " " }]) {
      const summary = withReports("migration", { ...REAL.migration, markers: [broken] });
      assert.deepEqual(failedIds(summary), ["migration.graduation-marker"], key);
    }
  }
});

test("two missing counts do not satisfy fill-per-event", () => {
  const { events: _e, fills: _f, ...rest } = REAL.normal;
  assert.deepEqual(failedIds(withReports("normal", rest)), ["normal.events-stored", "normal.fill-per-event"]);
});

test("padding cannot turn a refused word into a name", () => {
  const label = withReports("normal", { ...REAL.normal, label: " unlabelled " });
  assert.deepEqual(failedIds(label), ["normal.creator-label"]);
  const reason = withReports("failure", { ...REAL.failure, tamperedClaimReason: "none\n" });
  assert.deepEqual(failedIds(reason), ["failure.tamper-named"]);
});

test("a throw in any position leaves other scenarios running in order", () => {
  const unreadableError = Object.defineProperty(new Error("x"), "message", {
    get: () => {
      throw new Error("synthetic message getter");
    },
  });
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const thrownValues: Array<[unknown, string]> = [
    [new TypeError("synthetic"), "TypeError: synthetic"],
    ["plain", 'non-error thrown: "plain"'],
    [undefined, "non-error thrown: missing"],
    [{ code: 7 }, "non-error thrown: {code: 7}"],
    [unreadableError, "a value that cannot be read"],
    [revoked.proxy, "a value that cannot be read"],
  ];
  for (const bad of KINDS) {
    for (const [thrown, shown] of thrownValues) {
      const order: Kind[] = [];
      const runner = <K extends Kind>(kind: K) => () => {
        order.push(kind);
        if (kind === bad) throw thrown;
        return structuredClone(REAL[kind]);
      };
      const summary = evaluateScenarioSuite({
        normal: runner("normal"),
        failure: runner("failure"),
        migration: runner("migration"),
      });
      assert.deepEqual(order, KINDS.flatMap((kind) => (kind === bad ? [kind] : [kind, kind])), shown);
      assert.equal(outcome(summary, bad).error, `run 1 threw ${shown}`);
      assert.deepEqual(
        summary.scenarios.map((item) => item.status),
        KINDS.map((kind) => (kind === bad ? "errored" : "passed")),
      );
    }
  }
});

test("an async runner is errored and its rejection is contained", async () => {
  const summary = evaluateScenarioSuite({
    normal: (() => Promise.reject(new Error("synthetic"))) as unknown as () => ScenarioReport,
    failure: (() => Promise.resolve(REAL.failure)) as unknown as () => FailureReport,
  });
  // an unhandled rejection would surface by the next turn of the event loop and fail this test
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    summary.scenarios.map((item) => item.status),
    ["errored", "errored", "passed"],
  );
  assert.equal(outcome(summary, "normal").error, "run 1 returned an unreadable report: TypeError: report is not a plain object or array");
});

test("a runner set to a non-function never falls back to the real one", () => {
  for (const bad of [null, 0, "runScenario"]) {
    const summary = evaluateScenarioSuite({ normal: bad as unknown as () => ScenarioReport });
    assert.equal(outcome(summary, "normal").status, "errored", String(bad));
    assert.match(outcome(summary, "normal").error ?? "", /^run 1 threw TypeError: /);
    assert.equal(summary.status, "failed");
  }
});

test("totals reconcile for every mix of pass, fail and errored", () => {
  const modes = ["passed", "failed", "errored"] as const;
  const stages = { normal: 8, failure: 5, migration: 5 };
  const checks = { normal: 10, failure: 10, migration: 9 };
  for (let mix = 0; mix < 27; mix += 1) {
    const chosen = KINDS.map((_, i) => modes[Math.floor(mix / 3 ** i) % 3]!);
    const runners = Object.fromEntries(
      KINDS.map((kind, i) => [
        kind,
        () => {
          if (chosen[i] === "errored") throw new Error("synthetic");
          return chosen[i] === "failed" ? { ...REAL[kind], synthetic: false } : REAL[kind];
        },
      ]),
    ) as unknown as ScenarioSuiteRunners;
    const summary = evaluateScenarioSuite(runners);
    const ran = KINDS.filter((_, i) => chosen[i] !== "errored");
    const failed = chosen.filter((mode) => mode === "failed").length;
    const invariants = ran.reduce((total, kind) => total + checks[kind], 0);
    assert.deepEqual(summary.scenarios.map((item) => item.status), chosen, `mix ${mix}`);
    assert.deepEqual(
      summary.totals,
      {
        scenarios: 3,
        passed: chosen.filter((mode) => mode === "passed").length,
        failed,
        errored: 3 - ran.length,
        invariants,
        invariantsPassed: invariants - failed,
        invariantsFailed: failed,
        steps: ran.reduce((total, kind) => total + stages[kind] * SUITE_RUNS, 0),
      },
      `mix ${mix}`,
    );
    assert.equal(summary.status, chosen.every((mode) => mode === "passed") ? "passed" : "failed");
  }
});

test("a caller cannot change the stage lists behind the step counts", () => {
  const stages = evaluateScenarioSuite().scenarios[0]!.stages as string[];
  assert.throws(() => stages.push("extra"), TypeError);
  assert.throws(() => Object.assign(SCENARIO_STAGES, { normal: [] }), TypeError);
  assert.equal(SCENARIO_STAGES.normal.length, 8);
});

/** The suite over the given reports, with every runner stubbed. */
function withStubs(reports: Partial<Record<Kind, unknown>>): ScenarioSuiteSummary {
  const all: Record<Kind, unknown> = { ...REAL, ...reports };
  return evaluateScenarioSuite(
    Object.fromEntries(KINDS.map((kind) => [kind, () => all[kind]])) as unknown as ScenarioSuiteRunners,
  );
}

/** Runs `body` while `Object.prototype` carries one extra hidden field, then removes it. */
function polluted(key: string, value: unknown, body: () => void): void {
  Object.defineProperty(Object.prototype, key, { value, configurable: true });
  try {
    body();
  } finally {
    delete (Object.prototype as unknown as Record<string, unknown>)[key];
  }
}

test("an inherited field never stands in for a missing one", () => {
  const { synthetic: _s, ...rest } = REAL.normal;
  const bare = Object.assign(Object.create(null) as object, rest);
  const { synthetic: _m, ...marker } = REAL.migration.markers[0]!;
  const getter = Object.defineProperty({ ...REAL.normal }, "label", { get: () => "x", enumerable: true });
  polluted("synthetic", true, () => {
    for (const report of [rest, bare]) {
      assert.deepEqual(failedIds(withStubs({ normal: report })), ["normal.synthetic"]);
    }
    const migration = { ...REAL.migration, markers: [marker] };
    assert.deepEqual(failedIds(withStubs({ migration })), ["migration.graduation-marker"]);
  });
  polluted("value", "forged label", () => {
    const normal = outcome(withStubs({ normal: getter }), "normal");
    assert.equal(normal.status, "errored");
    assert.match(normal.error ?? "", /report\.label is an accessor or a hidden field$/);
  });
  assert.equal(Object.hasOwn(Object.prototype, "synthetic") || Object.hasOwn(Object.prototype, "value"), false);
});

test("shared references cannot expand a report without bound", () => {
  let doubled: unknown = 0;
  for (let i = 0; i < 30; i += 1) doubled = { a: doubled, b: doubled };
  const cases: Array<[string, unknown]> = [
    ["shared objects", doubled],
    ["shared text", new Array(100).fill("x".repeat(1_000))],
    ["shared key", new Array(100).fill({ ["k".repeat(1_000)]: 1 })],
    ["huge bigint", 1n << 100_000n],
  ];
  for (const [name, extra] of cases) {
    const summary = withStubs({ normal: { ...REAL.normal, extra } });
    const normal = outcome(summary, "normal");
    assert.equal(normal.error, "run 1 returned an unreadable report: RangeError: report is larger than 10000 units", name);
    assert.deepEqual(summary.scenarios.map((item) => item.status), ["errored", "passed", "passed"], name);
  }
  const thrown = evaluateScenarioSuite({
    normal: () => {
      throw doubled;
    },
  });
  assert.equal(outcome(thrown, "normal").error, "run 1 threw a value that cannot be read");
});

test("a field that renders far larger than its report errors that scenario alone", () => {
  const report: Record<string, unknown> = { ...REAL.normal, extra: "x".repeat(6_000) };
  // rendered from the label, each back reference prints the whole report again
  report["label"] = { first: report, second: report };
  const summary = withStubs({ normal: report });
  const normal = outcome(summary, "normal");
  assert.equal(normal.error, "report could not be checked: RangeError: report is larger than 10000 units");
  assert.deepEqual([normal.status, normal.runs, normal.steps, normal.invariants.length], ["errored", 2, 16, 0]);
  assert.deepEqual([summary.totals.passed, summary.totals.errored, summary.totals.steps], [2, 1, 36]);
});

test("an inherited report never stands in for a failed run", () => {
  const runners: Array<[() => unknown, string]> = [
    [() => null, "run 1 returned null, not a report object"],
    [() => 42, "run 1 returned 42, not a report object"],
    [
      () => {
        throw new Error("synthetic");
      },
      "run 1 threw Error: synthetic",
    ],
  ];
  polluted("report", structuredClone(REAL.normal), () => {
    for (const [normal, error] of runners) {
      const summary = evaluateScenarioSuite({ normal: normal as () => ScenarioReport });
      assert.equal(outcome(summary, "normal").status, "errored", error);
      assert.equal(outcome(summary, "normal").error, error);
      assert.deepEqual([summary.status, summary.totals.errored, summary.totals.steps], ["failed", 1, 20]);
    }
  });
  assert.equal(Object.hasOwn(Object.prototype, "report"), false);
});

test("an array never passes as a graduation marker through inherited fields", () => {
  const forged = { kind: "graduation", synthetic: true, time: 1_700_000_060, label: "forged" };
  const evaluate = Object.entries(forged).reduce<() => ScenarioSuiteSummary>(
    (body, [key, value]) => () => {
      let summary: ScenarioSuiteSummary | undefined;
      polluted(key, value, () => (summary = body()));
      return summary!;
    },
    () => withStubs({ migration: { ...REAL.migration, markers: [[]] } }),
  );
  assert.deepEqual(failedIds(evaluate()), ["migration.graduation-marker"]);
});

test("a proxy cannot hide reordered numeric keys between runs", () => {
  const reordered = new Proxy({ 0: "a", 1: "b" }, { ownKeys: () => ["1", "0"] });
  assert.deepEqual(Object.keys(reordered), ["1", "0"]);
  const first = { ...REAL.normal, extra: { 0: "a", 1: "b" } };
  const normal = outcome(withReports("normal", first, { ...REAL.normal, extra: reordered }), "normal");
  assert.equal(normal.status, "errored");
  assert.equal(normal.error, "run 2 returned an unreadable report: TypeError: report.extra is a proxy");
  const whole = outcome(withReports("normal", new Proxy({ ...REAL.normal }, {})), "normal");
  assert.equal(whole.error, "run 1 returned an unreadable report: TypeError: report is a proxy");
});

test("rejected promises are contained wherever a runner hands them back", async () => {
  const rejected = () => Promise.reject(new Error("synthetic"));
  const thrownValues: Array<() => unknown> = [
    rejected,
    () => ({ reason: rejected() }),
    () => [[rejected()]],
    () => new Error("synthetic", { cause: rejected() }),
    () => {
      const looped: Record<string, unknown> = {};
      Object.assign(looped, { self: looped, many: new Array(20_000).fill(0), late: rejected() });
      return looped;
    },
  ];
  const returnedValues: Array<() => unknown> = [
    () => [rejected()],
    () => ({ ...REAL.normal, events: rejected(), fills: rejected() }),
    () => ({ ...REAL.normal, events: new Date(0), extra: { deep: rejected() } }),
    () => Object.assign(rejected(), { catch: undefined }),
  ];
  const runners = [
    ...thrownValues.map((make) => () => {
      throw make();
    }),
    ...returnedValues,
  ];
  for (const normal of runners) {
    const summary = evaluateScenarioSuite({ normal: normal as () => ScenarioReport });
    assert.deepEqual(
      summary.scenarios.map((item) => item.status),
      ["errored", "passed", "passed"],
    );
  }
  // an unhandled rejection would surface by the next turn of the event loop and fail this test
  await new Promise((resolve) => setImmediate(resolve));
});

test("holes in a thrown array count against the diagnostic limit", () => {
  const nested = [new Array(6_000), new Array(6_000)];
  for (const thrown of [new Array(100_001), nested]) {
    const summary = evaluateScenarioSuite({
      normal: () => {
        throw thrown;
      },
    });
    assert.equal(outcome(summary, "normal").error, "run 1 threw a value that cannot be read");
  }
});
