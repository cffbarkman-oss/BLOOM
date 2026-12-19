import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALPHA_METRICS, ALPHA_METRICS_EXCLUDED, ALPHA_METRIC_SOURCES, ALPHA_ROLES, ALPHA_WAVES, reportAlphaMetrics,
  type AlphaCellRef, type AlphaCount, type AlphaMetricCell, type AlphaMetricId, type AlphaMetricSource,
  type AlphaMetricsInput, type AlphaMetricsReport, type AlphaParticipantCount, type AlphaParticipantsInput,
  type AlphaRole, type AlphaRoleReport, type AlphaSourceInput, type AlphaWave,
} from "../src/alpha-metrics.js";
import * as telemetry from "../src/index.js";
import { NO_TARGET_SET, PRODUCT_ANALYTICS_METRICS } from "../src/product-metrics.js";

const ROLES: readonly AlphaRole[] = ALPHA_ROLES.map(plan => plan.role);
const WAVES: readonly AlphaWave[] = ALPHA_WAVES.map(plan => plan.wave);
const IDS: readonly AlphaMetricId[] = ALPHA_METRICS.map(definition => definition.id);

/** Synthetic access counts. Wave 1 has no creator yet (a real observed zero), and wave 3 is not open. */
const PARTICIPANTS: readonly AlphaParticipantCount[] = [
  { wave: 1, role: "experienced_trader", count: 8 }, { wave: 1, role: "beginner", count: 4 },
  { wave: 1, role: "creator", count: 0 }, { wave: 1, role: "community_organizer", count: 2 },
  { wave: 2, role: "experienced_trader", count: 15 }, { wave: 2, role: "beginner", count: 8 },
  { wave: 2, role: "creator", count: 4 }, { wave: 2, role: "community_organizer", count: 3 },
];

function cellsFor(waves: readonly AlphaWave[] = WAVES, roles: readonly AlphaRole[] = ROLES): AlphaCellRef[] {
  return waves.flatMap(wave => roles.map(role => ({ wave, role })));
}
function observed(source: AlphaMetricSource, cells: readonly AlphaCellRef[] = cellsFor()): AlphaSourceInput {
  return { source, state: "observed", cells };
}
function input(sources: readonly AlphaSourceInput[], participants: AlphaParticipantsInput | null = null): AlphaMetricsInput {
  return { synthetic: true, participants, sources };
}
function counted(cells: readonly AlphaParticipantCount[] = PARTICIPANTS): AlphaParticipantsInput {
  return { state: "observed", cells };
}

function assertCount(count: AlphaCount): void {
  assert.deepEqual(Object.keys(count), ["state", "count"]);
  if (count.state === "observed") assert.ok(Number.isSafeInteger(count.count) && count.count >= 0);
  else assert.equal(count.count, null);
}

/** The combination rule, restated: unavailable outranks unknown, which outranks observed. */
function assertCell(metric: AlphaMetricCell, index: number): void {
  const definition = ALPHA_METRICS[index]!;
  assert.deepEqual(Object.keys(metric), ["id", "target", "state", "sources", "undefinedTerm"]);
  assert.equal(metric.id, definition.id);
  assert.equal(metric.target, "no target set");
  assert.equal(metric.undefinedTerm, definition.undefinedTerm);
  assert.deepEqual(metric.sources.map(evidence => evidence.source), definition.sources);
  const states = metric.sources.map(evidence => evidence.state);
  const expected = definition.undefinedTerm !== null || states.includes("unavailable") ? "unavailable"
    : states.includes("unknown") ? "unknown" : "observed";
  assert.equal(metric.state, expected);
}

/** Run on every report a test builds: a count is present only when observed. */
function run(value: AlphaMetricsInput): AlphaMetricsReport {
  const report = reportAlphaMetrics(value);
  assert.ok(report);
  assert.deepEqual(Object.keys(report), ["synthetic", "collecting", "excluded", "waves"]);
  assert.equal(report.synthetic, true);
  assert.equal(report.collecting, false);
  assert.deepEqual(report.waves.map(wave => [wave.wave, wave.planned]), [[1, 15], [2, 30], [3, 60]]);
  for (const wave of report.waves) {
    assertCount(wave.participants);
    assert.deepEqual(wave.roles.map(row => row.role), ROLES);
    for (const row of wave.roles) {
      assertCount(row.participants);
      assert.deepEqual(row.metrics.map(metric => metric.id), IDS);
      row.metrics.forEach(assertCell);
    }
  }
  return report;
}

function roleRow(report: AlphaMetricsReport, wave: AlphaWave, role: AlphaRole): AlphaRoleReport {
  const row = report.waves.find(candidate => candidate.wave === wave)?.roles.find(candidate => candidate.role === role);
  assert.ok(row);
  return row;
}
function cellAt(report: AlphaMetricsReport, wave: AlphaWave, role: AlphaRole, id: AlphaMetricId): AlphaMetricCell {
  const metric = roleRow(report, wave, role).metrics.find(candidate => candidate.id === id);
  assert.ok(metric);
  return metric;
}

function numbersIn(value: unknown, key = ""): [string, number][] {
  if (typeof value === "number") return [[key, value]];
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([child, inner]) => numbersIn(inner, child));
}

test("alpha metric definitions M01-M16 are frozen and labelled no target set", () => {
  assert.deepEqual(IDS, Array.from({ length: 16 }, (_, index) => "M" + String(index + 1).padStart(2, "0")));
  assert.ok(Object.isFrozen(ALPHA_METRICS) && Object.isFrozen(ALPHA_METRIC_SOURCES));
  for (const definition of ALPHA_METRICS) {
    assert.deepEqual(Object.keys(definition), ["id", "name", "unit", "denominator", "sources", "undefinedTerm", "target"]);
    assert.equal(definition.target, "no target set");
    assert.ok(Object.isFrozen(definition) && Object.isFrozen(definition.sources));
    for (const text of [definition.name, definition.unit, definition.denominator]) {
      assert.ok(text.length > 0 && text === text.trim());
    }
    assert.ok(definition.sources.length > 0);
    assert.ok(definition.sources.every((source, index, all) =>
      all.indexOf(source) === index && ALPHA_METRIC_SOURCES.includes(source)));
  }
  assert.equal(NO_TARGET_SET, "no target set");
  assert.ok(PRODUCT_ANALYTICS_METRICS.every(metric => metric.target === NO_TARGET_SET));
  assert.ok(!JSON.stringify([ALPHA_METRICS, PRODUCT_ANALYTICS_METRICS]).includes("TODO"));

  assert.deepEqual(ALPHA_METRIC_SOURCES, [
    "invite_records", "waitlist_records", "product_events", "facilitator_notes", "quiz_answers",
    "session_linkage", "defect_tracker", "support_records", "incident_log", "survey_answers",
    "pro_interest_records", "survey_exposures", "ai_meter", "provider_prices", "provider_invoices",
    "data_call_counters",
  ]);
  const byId = (id: AlphaMetricId) => ALPHA_METRICS.find(definition => definition.id === id)!;
  // M11: numerator and denominator come from two stores that never join.
  assert.deepEqual(byId("M11").sources, ["pro_interest_records", "survey_exposures"]);
  // M03 and M16 count accepted events, not people.
  for (const id of ["M03", "M16"] as const) {
    assert.deepEqual(byId(id).sources, ["product_events"]);
    assert.match(byId(id).denominator, /not people/);
  }
  assert.deepEqual(ALPHA_METRICS.filter(definition => definition.undefinedTerm !== null)
    .map(definition => [definition.id, definition.undefinedTerm]), [["M06", "useful session"], ["M15", "research session"]]);
  assert.deepEqual(ALPHA_METRICS.filter(definition => definition.unit.includes("USD")).map(definition => definition.id),
    ["M12", "M13", "M15"]);
});

test("alpha waves and roles follow the approved plan, A6 and A7", () => {
  assert.deepEqual(ALPHA_WAVES, [{ wave: 1, participants: 15 }, { wave: 2, participants: 30 }, { wave: 3, participants: 60 }]);
  assert.deepEqual(ALPHA_ROLES, [
    { role: "experienced_trader", cohort: 30 }, { role: "beginner", cohort: 15 },
    { role: "creator", cohort: 10 }, { role: "community_organizer", cohort: 5 },
  ]);
  assert.equal(ALPHA_ROLES.reduce((sum, plan) => sum + plan.cohort, 0), ALPHA_WAVES[2]!.participants);
  assert.ok(Object.isFrozen(ALPHA_WAVES) && ALPHA_WAVES.every(plan => Object.isFrozen(plan)));
  assert.ok(Object.isFrozen(ALPHA_ROLES) && ALPHA_ROLES.every(plan => Object.isFrozen(plan)));
});

test("a report with no sources is unavailable everywhere and never 0", () => {
  const report = run(input([]));
  for (const wave of report.waves) {
    assert.deepEqual(wave.participants, { state: "unavailable", count: null });
    for (const row of wave.roles) {
      assert.deepEqual(row.participants, { state: "unavailable", count: null });
      for (const metric of row.metrics) {
        assert.equal(metric.state, "unavailable");
        assert.ok(metric.sources.every(evidence => evidence.state === "unavailable"));
      }
    }
  }
  // The only numbers left are wave ids and planned sizes: no count at all.
  assert.deepEqual([...new Set(numbersIn(report).map(([key]) => key))], ["wave", "planned"]);
  const unknown = run(input([], { state: "unknown" }));
  assert.ok(unknown.waves.every(wave => wave.participants.state === "unknown" &&
    wave.roles.every(row => row.participants.state === "unknown")));
});

test("observed sources attest cells; an unlisted cell stays unknown, not 0", () => {
  const report = run(input([
    observed("incident_log", cellsFor([1])),
    observed("invite_records", [{ wave: 1, role: "creator" }]),
  ], counted()));
  assert.deepEqual(roleRow(report, 1, "creator").participants, { state: "observed", count: 0 });
  assert.deepEqual(roleRow(report, 2, "creator").participants, { state: "observed", count: 4 });
  assert.deepEqual(roleRow(report, 3, "creator").participants, { state: "unknown", count: null });
  assert.deepEqual(report.waves.map(wave => wave.participants), [
    { state: "observed", count: 14 }, { state: "observed", count: 30 }, { state: "unknown", count: null },
  ]);
  for (const role of ROLES) {
    assert.equal(cellAt(report, 1, role, "M09").state, "observed");
    assert.equal(cellAt(report, 2, role, "M09").state, "unknown");
    assert.equal(cellAt(report, 1, role, "M07").state, "unavailable");
  }
  assert.deepEqual(cellAt(report, 1, "creator", "M01"), {
    id: "M01", target: "no target set", state: "observed",
    sources: [{ source: "invite_records", state: "observed" }], undefinedTerm: null,
  });
  assert.deepEqual(cellAt(report, 1, "beginner", "M01").sources, [{ source: "invite_records", state: "unknown" }]);
  const partial = run(input([], counted(PARTICIPANTS.filter(cell => cell.role !== "beginner"))));
  assert.deepEqual(partial.waves[0]!.participants, { state: "unknown", count: null });
  assert.deepEqual(roleRow(partial, 1, "experienced_trader").participants, { state: "observed", count: 8 });
});

test("unknown and unavailable sources propagate; unavailable outranks unknown", () => {
  const report = run(input([
    { source: "quiz_answers", state: "unknown" },
    { source: "defect_tracker", state: "unavailable" },
    observed("pro_interest_records"),
    { source: "survey_exposures", state: "unknown" },
    { source: "ai_meter", state: "unknown" },
  ]));
  for (const wave of WAVES) {
    for (const role of ROLES) {
      assert.equal(cellAt(report, wave, role, "M05").state, "unknown");
      assert.equal(cellAt(report, wave, role, "M07").state, "unavailable");
      assert.equal(cellAt(report, wave, role, "M11").state, "unknown");
      assert.equal(cellAt(report, wave, role, "M14").state, "unknown");
      // M12 also needs provider prices, which were not supplied.
      assert.deepEqual(cellAt(report, wave, role, "M12").sources,
        [{ source: "ai_meter", state: "unknown" }, { source: "provider_prices", state: "unavailable" }]);
      assert.equal(cellAt(report, wave, role, "M12").state, "unavailable");
    }
  }
  const oneStore = run(input([observed("pro_interest_records")]));
  assert.deepEqual(cellAt(oneStore, 1, "creator", "M11").sources,
    [{ source: "pro_interest_records", state: "observed" }, { source: "survey_exposures", state: "unavailable" }]);
  assert.equal(cellAt(oneStore, 1, "creator", "M11").state, "unavailable");
  const bothStores = run(input([observed("pro_interest_records"), observed("survey_exposures", cellsFor([2]))]));
  assert.equal(cellAt(bothStores, 2, "creator", "M11").state, "observed");
  assert.equal(cellAt(bothStores, 1, "creator", "M11").state, "unknown");
});

test("undefined terms keep M06 and M15 unavailable whatever the sources say", () => {
  const report = run(input(ALPHA_METRIC_SOURCES.map(source => observed(source)), counted()));
  for (const wave of WAVES) {
    for (const role of ROLES) {
      for (const metric of roleRow(report, wave, role).metrics) {
        assert.ok(metric.sources.every(evidence => evidence.state === "observed"));
        assert.equal(metric.state, metric.id === "M06" || metric.id === "M15" ? "unavailable" : "observed");
      }
    }
  }
  assert.equal(cellAt(report, 1, "creator", "M06").undefinedTerm, "useful session");
  assert.equal(cellAt(report, 1, "creator", "M15").undefinedTerm, "research session");
});

test("excluded measures are listed and can never enter a report", () => {
  assert.deepEqual(ALPHA_METRICS_EXCLUDED, [
    "trading frequency", "trade volume as a success measure", "participant profit", "leaderboards", "rankings by money made",
  ]);
  assert.ok(Object.isFrozen(ALPHA_METRICS_EXCLUDED));
  assert.equal(run(input([])).excluded, ALPHA_METRICS_EXCLUDED);
  const forbidden = /frequen|profit|pnl|volume|leaderboard|rank|money/i;
  for (const definition of ALPHA_METRICS) assert.doesNotMatch(JSON.stringify(definition), forbidden);
  assert.ok(!ALPHA_METRIC_SOURCES.some(source => forbidden.test(source)));
  for (const source of ["trading_frequency", "trade_volume", "participant_profit", "leaderboard", "pnl"]) {
    for (const supplied of [{ source, state: "observed", cells: [] }, { source, state: "unknown" }]) {
      assert.equal(reportAlphaMetrics(input([supplied as unknown as AlphaSourceInput])), null);
    }
  }
  for (const extra of [{ profit: 0 }, { tradingFrequency: 0 }]) {
    assert.equal(reportAlphaMetrics({ ...input([]), ...extra } as AlphaMetricsInput), null);
  }
  // A cell names a wave and a role only; it cannot carry a figure.
  assert.equal(reportAlphaMetrics(input([], counted([
    { wave: 1, role: "creator", count: 1, profit: 5 } as AlphaParticipantCount,
  ]))), null);
  assert.equal(reportAlphaMetrics(input([
    observed("survey_answers", [{ wave: 1, role: "creator", volume: 9 } as AlphaCellRef]),
  ])), null);
});

test("participant counts are cumulative and fit the planned wave sizes", () => {
  const plans: [AlphaRole, number, number, number][] = [
    ["experienced_trader", 8, 15, 30], ["beginner", 4, 8, 15], ["creator", 2, 5, 10], ["community_organizer", 1, 2, 5],
  ];
  const full = plans.flatMap(([role, ...counts]) => counts.map((count, index) => ({ wave: WAVES[index]!, role, count })));
  assert.deepEqual(run(input([], counted(full))).waves.map(wave => wave.participants),
    [15, 30, 60].map(count => ({ state: "observed", count })));
  const same = [{ wave: 1, role: "creator", count: 3 }, { wave: 3, role: "creator", count: 3 }] as const;
  assert.deepEqual(roleRow(run(input([], counted(same))), 3, "creator").participants, { state: "observed", count: 3 });
  const refused: (readonly AlphaParticipantCount[])[] = [
    [{ wave: 1, role: "experienced_trader", count: 16 }],
    [{ wave: 1, role: "experienced_trader", count: 10 }, { wave: 1, role: "beginner", count: 6 }],
    full.map(cell => cell.wave === 3 && cell.role === "creator" ? { ...cell, count: 11 } : cell),
    [{ wave: 1, role: "creator", count: 3 }, { wave: 2, role: "creator", count: 2 }],
    [{ wave: 3, role: "creator", count: 2 }, { wave: 1, role: "creator", count: 3 }],
  ];
  for (const cells of refused) assert.equal(reportAlphaMetrics(input([], counted(cells))), null);
});

test("malformed or non-synthetic input returns null without calling user code", () => {
  let called = false;
  const getter = () => { called = true; throw new Error("synthetic accessor"); };
  const cell: AlphaCellRef = { wave: 1, role: "creator" };
  const valid = { synthetic: true, participants: counted([{ ...cell, count: 1 }]), sources: [observed("survey_answers", [cell])] };
  assert.ok(reportAlphaMetrics(valid as AlphaMetricsInput));
  assert.ok(reportAlphaMetrics(Object.assign(Object.create(null), valid)));
  const withSources = (sources: unknown) => ({ ...valid, sources });
  const withCells = (cells: unknown) => withSources([{ source: "survey_answers", state: "observed", cells }]);
  const withCounts = (cells: unknown) => ({ ...valid, participants: { state: "observed", cells } });
  const revoked = Proxy.revocable([], {});
  revoked.revoke();
  const invalid: unknown[] = [
    null, undefined, 1, "report", [], {},
    { ...valid, synthetic: false },
    { participants: null, sources: [] },
    { ...valid, extra: true },
    Object.assign(Object.create({ inherited: true }), valid),
    Object.defineProperty({ ...valid }, "sources", { get: getter, enumerable: true }),
    new Proxy(valid, { ownKeys: getter }),
    withSources(revoked.proxy),
    withSources(new Proxy([], { ownKeys: getter })),
    withSources(Object.assign([], { extra: true })),
    withSources(Object.setPrototypeOf([{ source: "survey_answers", state: "unknown" }], null)),
    withCells(Object.setPrototypeOf([cell], Object.create(Array.prototype))),
    withSources([{ source: "survey_answers", state: "observed" }]),
    withSources([{ source: "survey_answers", state: "unknown", cells: [] }]),
    withSources([{ source: "survey_answers", state: "pending" }]),
    withSources([{ source: "survey_answers", state: "unknown" }, { source: "survey_answers", state: "unavailable" }]),
    withSources([Object.defineProperty({ source: "survey_answers", state: "unknown" }, "state", { get: getter, enumerable: true })]),
    withCells(Array(1)),
    withCells(Object.defineProperty([cell], "0", { get: getter })),
    withCells(Object.defineProperty([cell], "0", { enumerable: false })),
    withCells([{ wave: 4, role: "creator" }]),
    withCells([{ wave: "1", role: "creator" }]),
    withCells([{ wave: 1, role: "whale" }]),
    withCells([cell, { ...cell }]),
    { ...valid, participants: { state: "observed" } },
    { ...valid, participants: { state: "unavailable", cells: [] } },
    { ...valid, participants: { state: "observed", cells: [{ ...cell, count: 1 }], extra: true } },
    withCounts([{ ...cell, count: 1 }, { ...cell, count: 1 }]),
    withCounts([{ ...cell }]),
    ...[-1, 1.5, Number.NaN, -0, Number.POSITIVE_INFINITY, 2 ** 53, "1", 1n, null].map(count => withCounts([{ ...cell, count }])),
  ];
  for (const value of invalid) assert.equal(reportAlphaMetrics(value as AlphaMetricsInput), null);
  assert.equal(called, false);
});

test("the report is deeply frozen and detached from its input", () => {
  const cell = { wave: 1 as AlphaWave, role: "creator" as AlphaRole };
  const counts = [{ ...cell, count: 1 }];
  const covered = [cell];
  const sources = [observed("survey_answers", covered)];
  const report = run(input(sources, counted(counts)));
  cell.wave = 2;
  covered.push({ wave: 1, role: "beginner" });
  counts[0]!.count = 9;
  sources.length = 0;
  assert.equal(cellAt(report, 1, "creator", "M10").state, "observed");
  assert.equal(cellAt(report, 2, "creator", "M10").state, "unknown");
  assert.equal(cellAt(report, 1, "beginner", "M10").state, "unknown");
  assert.deepEqual(roleRow(report, 1, "creator").participants, { state: "observed", count: 1 });
  const frozen = (value: unknown): boolean => value === null || typeof value !== "object" ||
    (Object.isFrozen(value) && Object.values(value).every(frozen));
  assert.ok(frozen(report));
  assert.equal(telemetry.reportAlphaMetrics, reportAlphaMetrics);
  assert.equal(telemetry.ALPHA_METRICS, ALPHA_METRICS);
  assert.equal(telemetry.NO_TARGET_SET, NO_TARGET_SET);
});
