import assert from "node:assert/strict";
import test from "node:test";
import {
  ALPHA_EXIT_CRITERIA, ALPHA_EXIT_MEASURES, ALPHA_EXIT_OWNER_DECISION, ALPHA_RECOVERY_CASES,
  evaluateAlphaExitReadiness,
} from "../src/alpha-exit-readiness.js";
import type {
  AlphaExitCriterionId, AlphaExitInputs, AlphaExitReport, AlphaIncidentRecord, AlphaMeasureRecord,
  AlphaRecoveryDrill,
} from "../src/alpha-exit-readiness.js";

// Synthetic fixtures only. Nothing here is a real alpha record.

const AT = "2027-03-01T12:00:00.000Z";
const options = { evaluatedAt: AT };

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

function measures(): AlphaMeasureRecord[] {
  return ALPHA_EXIT_MEASURES.map(measure => ({
    measure, numbers: "real", target: { setBy: "owner", setAt: "2027-02-20T09:00:00Z" },
  }));
}

function drills(): AlphaRecoveryDrill[] {
  return ALPHA_RECOVERY_CASES.map(recoveryCase => ({
    recoveryCase, withParticipants: true, endState: "right", ranAt: "2027-02-10T10:00:00.000Z",
  }));
}

/** Every section observed and every criterion A40-A45 met. */
function ready(): Mutable<AlphaExitInputs> {
  return {
    waves: {
      state: "observed",
      waves: [{ wave: 1, state: "ran" }, { wave: 2, state: "ran" }, { wave: 3, state: "ran" }],
      earlyClose: null,
    },
    incidents: {
      state: "observed",
      incidents: [
        { id: "inc-1", level: "S1", highestLevel: "S1", status: "fixed", record: "published" },
        { id: "inc-2", level: "S3", highestLevel: "S3", status: "open", record: "not-published" },
      ],
    },
    recoveryDrills: { state: "observed", drills: drills() },
    metrics: { state: "observed", measures: measures() },
    realFunds: {
      state: "observed",
      securityAudit: "outside-audit-done",
      paymentsOwner: "person-a",
      independentApprover: "person-b",
      namedHumanCoverage: "in-place",
    },
    legal: {
      state: "observed",
      regions: ["SE", "DE"],
      services: ["launchpad"],
      answers: [
        { scope: "region", id: "SE", answer: "answered" },
        { scope: "region", id: "DE", answer: "answered" },
        { scope: "service", id: "launchpad", answer: "answered" },
      ],
    },
  };
}

function evaluate(inputs: unknown): AlphaExitReport {
  return evaluateAlphaExitReadiness(inputs as AlphaExitInputs, options);
}

function row(report: AlphaExitReport, id: AlphaExitCriterionId) {
  const found = report.criteria.find(item => item.criterion === id);
  assert.ok(found, `missing row ${id}`);
  return found;
}

function reasons(report: AlphaExitReport, id: AlphaExitCriterionId): string[] {
  return row(report, id).findings.map(item => `${item.status}: ${item.reason}`);
}

/** Only `id` blocks, with exactly these findings. */
function onlyBlocks(report: AlphaExitReport, id: AlphaExitCriterionId, expected: string[]): void {
  assert.equal(report.verdict, "not-ready");
  assert.deepEqual(reasons(report, id), expected);
  for (const other of ALPHA_EXIT_CRITERIA.filter(item => item !== id && item !== "A46")) {
    assert.equal(row(report, other).status, "met", `${other} should stay met`);
  }
  assert.deepEqual(report.blocking, row(report, id).findings);
}

function withSection<K extends keyof AlphaExitInputs>(key: K, value: unknown): Mutable<AlphaExitInputs> {
  const inputs = ready();
  (inputs as Record<string, unknown>)[key] = value;
  return inputs;
}

// Verdict and A46 -------------------------------------------------------------

test("all criteria met gives awaiting owner, never go", () => {
  const report = evaluate(ready());
  assert.equal(report.verdict, "criteria-met-awaiting-owner");
  assert.deepEqual(report.criteria.map(item => item.criterion), [...ALPHA_EXIT_CRITERIA]);
  assert.deepEqual(report.criteria.map(item => item.status),
    ["met", "met", "met", "met", "met", "met", "owner-decision"]);
  assert.deepEqual(report.blocking, []);
  assert.equal(report.decision, ALPHA_EXIT_OWNER_DECISION);
  assert.equal(report.basis, "structural-inputs-not-verified");
  assert.equal(report.evaluatedAt, AT);
  assert.doesNotMatch(JSON.stringify(report), /"(go|ready|approved)"/);
});

test("A46 stays an owner decision even when A40-A45 fail", () => {
  const inputs = ready();
  inputs.realFunds = { state: "unknown" };
  const report = evaluate(inputs);
  assert.equal(row(report, "A46").status, "owner-decision");
  assert.deepEqual(row(report, "A46").findings, []);
  assert.equal(report.verdict, "not-ready");
});

test("A46: a caller cannot inject a go decision", () => {
  const report = evaluate({ ...ready(), goDecision: true, verdict: "go" });
  assert.equal(report.verdict, "not-ready");
  assert.deepEqual(report.blocking.map(item => [item.criterion, item.status, item.reason]), [
    ["input", "unknown", 'The inputs have an extra field "goDecision".'],
    ["input", "unknown", 'The inputs have an extra field "verdict".'],
  ]);
  assert.equal(row(report, "A46").status, "owner-decision");
});

test("every failing criterion is listed in one report", () => {
  const inputs = ready();
  inputs.waves = { state: "observed", waves: [{ wave: 1, state: "ran" }], earlyClose: null };
  inputs.metrics = { state: "unavailable" };
  inputs.legal = { state: "unknown" };
  const report = evaluate(inputs);
  assert.deepEqual(report.criteria.map(item => item.status),
    ["unmet", "met", "met", "unavailable", "met", "unknown", "owner-decision"]);
  assert.deepEqual(report.blocking.map(item => `${item.criterion} ${item.status}`), [
    "A40 unmet", "A40 unmet", "A43 unavailable", "A45 unknown",
  ]);
});

// A40 -------------------------------------------------------------------------

test("A40 fails while a wave is open or never opened", () => {
  const inputs = ready();
  inputs.waves = {
    state: "observed", earlyClose: null,
    waves: [{ wave: 1, state: "ran" }, { wave: 2, state: "open" }, { wave: 3, state: "not-opened" }],
  };
  onlyBlocks(evaluate(inputs), "A40", [
    "unmet: Wave 2 has not run (open).",
    "unmet: Wave 3 has not run (not-opened).",
  ]);
});

test("A40 passes when Charlie closed the alpha early", () => {
  const inputs = ready();
  inputs.waves = {
    state: "observed",
    waves: [{ wave: 1, state: "ran" }, { wave: 2, state: "open" }],
    earlyClose: { decidedBy: "owner", reason: "Enough evidence gathered.", decidedAt: "2027-02-01T08:00:00Z" },
  };
  const report = evaluate(inputs);
  assert.equal(row(report, "A40").status, "met");
  assert.equal(report.verdict, "criteria-met-awaiting-owner");
});

test("A40 early close by others or without reason fails", () => {
  for (const [close, expected] of [
    [{ decidedBy: "other", reason: "Agent thinks so.", decidedAt: "2027-02-01T08:00:00Z" },
      "unmet: The early close was not decided by Charlie."],
    [{ decidedBy: "owner", reason: "   ", decidedAt: "2027-02-01T08:00:00Z" },
      "unmet: The early close has no recorded reason."],
    [{ decidedBy: "owner", reason: "Closed.", decidedAt: "2027-04-01T08:00:00Z" },
      "unknown: The early close: dated after the evaluation time."],
    [{ decidedBy: "owner", reason: "Closed.", decidedAt: "2027-02-30T08:00:00Z" },
      "unknown: The early close: the date is unreadable."],
    [{ decidedBy: "owner", reason: "Closed." },
      'unknown: The early close is unreadable (missing field "decidedAt").'],
  ] as const) {
    const inputs = ready();
    inputs.waves = { state: "observed", waves: [{ wave: 1, state: "ran" }, { wave: 2, state: "ran" }, { wave: 3, state: "open" }],
      earlyClose: close as never };
    onlyBlocks(evaluate(inputs), "A40", ["unmet: Wave 3 has not run (open).", expected]);
  }
});

test("A40 missing, repeated and unknown waves never count as run", () => {
  const inputs = ready();
  inputs.waves = {
    state: "observed", earlyClose: null,
    waves: [{ wave: 1, state: "ran" }, { wave: 1, state: "ran" }, { wave: 2, state: "unknown" },
      { wave: 4 as never, state: "ran" }],
  };
  onlyBlocks(evaluate(inputs), "A40", [
    "unknown: Wave entry 3 has an unknown field value.",
    "unknown: Wave 1 has more than one record.",
    "unknown: Wave 2: whether it ran is unknown.",
    "unmet: Wave 3 has no record of running.",
  ]);
  assert.equal(row(evaluate(inputs), "A40").status, "unmet");
});

// A41 -------------------------------------------------------------------------

function incidentsReport(...incidents: AlphaIncidentRecord[]): AlphaExitReport {
  return evaluate(withSection("incidents", { state: "observed", incidents }));
}

test("A41 passes with fixed published S1 and open S3", () => {
  const report = incidentsReport(
    { id: "a", level: "S2", highestLevel: "S1", status: "fixed", record: "published" },
    { id: "b", level: "S4", highestLevel: "S4", status: "open", record: "not-published" },
  );
  assert.equal(row(report, "A41").status, "met");
  assert.equal(row(incidentsReport(), "A41").status, "met");
});

test("A41 blocks open or contained S1 and S2", () => {
  onlyBlocks(incidentsReport(
    { id: "a", level: "S1", highestLevel: "S1", status: "open", record: "published" },
    { id: "b", level: "S2", highestLevel: "S1", status: "contained", record: "published" },
  ), "A41", [
    "unmet: Incident a (S1) is open, not fixed.",
    "unmet: Incident b (S2) is contained, not fixed.",
  ]);
});

test("A41 blocks S1 or S2 without a published record", () => {
  onlyBlocks(incidentsReport(
    { id: "a", level: "S2", highestLevel: "S2", status: "fixed", record: "not-published" },
    { id: "down", level: "S3", highestLevel: "S2", status: "open", record: "not-published" },
  ), "A41", [
    "unmet: Incident a reached S1 or S2 without a published record.",
    "unmet: Incident down reached S1 or S2 without a published record.",
  ]);
});

test("A41 unknown levels, states and records stay unknown", () => {
  onlyBlocks(incidentsReport(
    { id: "a", level: "S1", highestLevel: "S1", status: "unknown", record: "unknown" },
    { id: "b", level: "unknown", highestLevel: "unknown", status: "open", record: "not-published" },
    { id: "c", level: "S1", highestLevel: "S3", status: "fixed", record: "published" },
    { id: "a", level: "S4", highestLevel: "S4", status: "fixed", record: "published" },
    { id: "d", level: "S0" as never, highestLevel: "S1", status: "fixed", record: "published" },
  ), "A41", [
    "unknown: Incident a (S1): whether it is fixed is unknown.",
    "unknown: Incident a: whether its record is published is unknown.",
    "unknown: Incident b: level unknown and not known fixed.",
    "unknown: Incident b: highest level unknown, record not known published.",
    "unknown: Incident c: highest level is below its current level.",
    "unknown: Incident d has an unknown field value.",
    "unknown: Incident a has more than one entry.",
  ]);
});

test("A41 an unavailable incident log is not an empty one", () => {
  onlyBlocks(evaluate(withSection("incidents", { state: "unavailable" })), "A41",
    ["unavailable: The incident log is unavailable."]);
  onlyBlocks(evaluate(withSection("incidents", { state: "observed" })), "A41",
    ['unknown: The incident log is unreadable (missing field "incidents").']);
});

// A42 -------------------------------------------------------------------------

function drillReport(list: AlphaRecoveryDrill[]): AlphaExitReport {
  return evaluate(withSection("recoveryDrills", { state: "observed", drills: list }));
}

test("A42 the latest participant run of each case decides", () => {
  const list = drills();
  list.push({ recoveryCase: "claim-too-small", withParticipants: true, endState: "wrong", ranAt: "2027-02-01T10:00:00Z" });
  list.push({ recoveryCase: "unknown-outcome", withParticipants: false, endState: "wrong", ranAt: "2027-02-20T10:00:00Z" });
  assert.equal(row(drillReport(list), "A42").status, "met");

  list.push({ recoveryCase: "claim-too-small", withParticipants: true, endState: "wrong", ranAt: "2027-02-11T10:00:00Z" });
  onlyBlocks(drillReport(list), "A42", ["unmet: Recovery case claim-too-small: latest run ended wrong."]);
});

test("A42 runs without participants do not count", () => {
  const list = drills().map(drill => drill.recoveryCase === "failed-migration" ? { ...drill, withParticipants: false } : drill);
  onlyBlocks(drillReport(list), "A42", ["unmet: Recovery case failed-migration has not run with participants."]);
  onlyBlocks(drillReport([]), "A42", ALPHA_RECOVERY_CASES.map(name =>
    `unmet: Recovery case ${name} has not run with participants.`));
});

test("A42 unknown or disagreeing latest runs stay unknown", () => {
  const list = drills();
  list[0] = { ...list[0]!, endState: "unknown" };
  list.push({ ...list[1]!, endState: "wrong" });
  list.push({ recoveryCase: "claim-too-small", withParticipants: true, endState: "right", ranAt: "2027-09-01T00:00:00Z" });
  onlyBlocks(drillReport(list), "A42", [
    "unknown: Drill entry 4: dated after the evaluation time.",
    "unknown: Recovery case unknown-outcome: latest end state unknown.",
    "unknown: Recovery case failed-migration: latest runs disagree.",
  ]);
});

// A43 -------------------------------------------------------------------------

function metricsReport(list: unknown[]): AlphaExitReport {
  return evaluate(withSection("metrics", { state: "observed", measures: list }));
}

test("A43 a measure with no target set blocks", () => {
  const all = measures().map(item => ({ ...item, target: "no-target-set" as const }));
  onlyBlocks(metricsReport(all), "A43", ALPHA_EXIT_MEASURES.map(name => `unmet: Measure ${name}: no target set.`));
});

test("A43 synthetic, unknown or missing numbers never pass", () => {
  const list: AlphaMeasureRecord[] = measures();
  list[0] = { ...list[0]!, numbers: "synthetic" };
  list[1] = { ...list[1]!, numbers: "unknown" };
  list[2] = { ...list[2]!, numbers: "unavailable" };
  list[3] = { ...list[3]!, target: { setBy: "other", setAt: "2027-02-20T09:00:00Z" } };
  list.pop();
  onlyBlocks(metricsReport(list), "A43", [
    "unmet: Measure invitations has synthetic numbers only.",
    "unknown: Measure waitlist: its numbers are unknown.",
    "unavailable: Measure unaided-journey-completion: its numbers are unavailable.",
    "unmet: Measure scenario-answers: target not set by Charlie.",
    "unmet: Measure incidents has no record.",
  ]);
});

test("A43 unknown measure names and repeats are not counted", () => {
  const list: unknown[] = measures();
  list.push({ measure: "trading-profit", numbers: "real", target: "no-target-set" });
  list.push({ ...measures()[5]!, numbers: "synthetic" });
  onlyBlocks(metricsReport(list), "A43", [
    "unknown: Measure entry 8 has an unknown field value.",
    "unknown: Measure defects-by-severity has more than one entry.",
  ]);
});

// A44 -------------------------------------------------------------------------

const funds = (patch: Record<string, unknown>) => evaluate(withSection("realFunds", { ...ready().realFunds, ...patch }));

test("A44 same-model review is not an outside audit", () => {
  onlyBlocks(funds({ securityAudit: "same-model-review-only" }), "A44",
    ["unmet: Same-model review is not an outside audit."]);
  onlyBlocks(funds({ securityAudit: "outside-audit-not-done" }), "A44",
    ["unmet: The outside security audit is not done."]);
  onlyBlocks(funds({ securityAudit: "audited-by-ai" }), "A44",
    ["unknown: Whether the outside audit is done is unknown."]);
});

test("A44 needs a distinct named owner and approver", () => {
  onlyBlocks(funds({ paymentsOwner: null, independentApprover: null }), "A44",
    ["unmet: No payments owner is named.", "unmet: No independent approver is named."]);
  onlyBlocks(funds({ paymentsOwner: "Person-A", independentApprover: "person-a" }), "A44",
    ["unmet: The approver is the payments owner, so not independent."]);
  onlyBlocks(funds({ independentApprover: "<script>" }), "A44",
    ["unknown: The independent approver id is unreadable."]);
});

test("A44 named human coverage must be in place", () => {
  onlyBlocks(funds({ namedHumanCoverage: "not-in-place" }), "A44", ["unmet: Named human coverage is not in place."]);
  onlyBlocks(funds({ namedHumanCoverage: "unknown" }), "A44",
    ["unknown: Whether named human coverage is in place is unknown."]);
});

// A45 -------------------------------------------------------------------------

const legal = (patch: Record<string, unknown>) => evaluate(withSection("legal", { ...ready().legal, ...patch }));

test("A45 every region and service needs an answer", () => {
  onlyBlocks(legal({ answers: [
    { scope: "region", id: "SE", answer: "answered" },
    { scope: "region", id: "DE", answer: "pending" },
    { scope: "service", id: "SE", answer: "answered" },
  ] }), "A45", [
    "unmet: Legal answer for region DE is pending.",
    "unmet: Legal has not answered for service launchpad.",
  ]);
});

test("A45 empty scope, unknown and repeated answers stay unknown", () => {
  onlyBlocks(legal({ regions: [] }), "A45", ["unknown: The next milestone lists no regions."]);
  onlyBlocks(legal({ answers: [
    { scope: "region", id: "SE", answer: "answered" },
    { scope: "region", id: "DE", answer: "unknown" },
    { scope: "service", id: "launchpad", answer: "answered" },
    { scope: "service", id: "launchpad", answer: "pending" },
  ] }), "A45", [
    "unknown: Legal answer for region DE is unknown.",
    "unknown: Legal answer for service launchpad has more than one entry.",
  ]);
});

// Unknown inputs and adversarial input -----------------------------------------

test("unknown sections never count as met", () => {
  const inputs: Record<string, unknown> = {};
  for (const key of Object.keys(ready())) inputs[key] = { state: "unknown" };
  const report = evaluate(inputs);
  assert.equal(report.verdict, "not-ready");
  assert.deepEqual(report.criteria.map(item => item.status),
    ["unknown", "unknown", "unknown", "unknown", "unknown", "unknown", "owner-decision"]);
  assert.equal(report.blocking.length, 6);
});

test("missing or unreadable inputs list every criterion", () => {
  for (const inputs of [null, undefined, [], "ready", {}]) {
    const report = evaluate(inputs);
    assert.equal(report.verdict, "not-ready");
    for (const id of ALPHA_EXIT_CRITERIA.filter(item => item !== "A46")) assert.equal(row(report, id).status, "unknown");
  }
  assert.deepEqual(reasons(evaluate({}), "A42"), ["unknown: The recovery drill record is missing."]);
  assert.deepEqual(reasons(evaluate(withSection("waves", { state: "observed!" })), "A40"),
    ["unknown: The wave record has no known evidence state."]);
});

test("getters never run and proxies are unreadable", () => {
  let calls = 0;
  const sneaky = ready();
  Object.defineProperty(sneaky.realFunds, "securityAudit", {
    enumerable: true, get() { calls++; return "outside-audit-done"; },
  });
  onlyBlocks(evaluate(sneaky), "A44",
    ["unknown: The real-funds record is unreadable (hidden or getter field)."]);
  assert.equal(calls, 0);

  const proxied = withSection("legal", new Proxy(ready().legal, {}));
  onlyBlocks(evaluate(proxied), "A45", ["unknown: The legal answer record is unreadable (not an object)."]);

  const listProxy = withSection("incidents", { state: "observed", incidents: new Proxy([], {}) });
  onlyBlocks(evaluate(listProxy), "A41", ["unknown: The incident list is unreadable (not a list)."]);
});

test("class instances, holes, symbols and huge lists are unreadable", () => {
  class Waves { state = "observed"; waves = []; earlyClose = null; }
  onlyBlocks(evaluate(withSection("waves", new Waves())), "A40",
    ["unknown: The wave record is unreadable (not an object)."]);

  const holes = ready();
  (holes.metrics as unknown as { measures: unknown[] }).measures = [, ...measures()];
  onlyBlocks(evaluate(holes), "A43", ["unknown: The measure list is unreadable (holes or extra fields)."]);

  const symbol = ready();
  (symbol.incidents as Record<symbol, unknown>)[Symbol("x")] = 1;
  onlyBlocks(evaluate(symbol), "A41",
    ["unknown: The incident log is unreadable (hidden or getter field)."]);

  const huge = Array.from({ length: 10_001 }, (_, i) => ({ id: `i${i}`, level: "S4", highestLevel: "S4", status: "fixed", record: "published" }));
  onlyBlocks(evaluate(withSection("incidents", { state: "observed", incidents: huge })), "A41",
    ["unknown: The incident list is unreadable (too many entries)."]);
});

test("caller text is never echoed into findings", () => {
  const injected = "<img src=x onerror=alert(1)>";
  const inputs = ready();
  (inputs.waves as Record<string, unknown>)[injected] = 1;
  (inputs.incidents as unknown as { incidents: unknown[] }).incidents.push(
    { id: injected, level: "S1", highestLevel: "S1", status: "open", record: "not-published" });
  inputs.waves = { ...inputs.waves, earlyClose: { decidedBy: "other", reason: injected, decidedAt: AT } } as never;
  const text = JSON.stringify(evaluate(inputs));
  assert.doesNotMatch(text, /img|onerror/);
  assert.match(text, /unreadable \(extra field\)/);
  assert.match(text, /Incident entry 2 has an unknown field value/);
});

test("report is frozen, deterministic and leaves inputs unchanged", () => {
  const inputs = ready();
  inputs.metrics = { state: "unavailable" };
  const before = JSON.stringify(inputs);
  const first = evaluate(inputs);
  assert.deepEqual(evaluate(inputs), first);
  assert.equal(JSON.stringify(inputs), before);
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.criteria) && Object.isFrozen(first.blocking));
  assert.ok(first.criteria.every(item => Object.isFrozen(item) && Object.isFrozen(item.findings)));
  assert.throws(() => { (first.blocking as AlphaExitReport["blocking"][number][]).push(first.blocking[0]!); }, TypeError);
});

test("evaluatedAt must be a strict UTC timestamp", () => {
  for (const evaluatedAt of ["", "2027-03-01", "2027-02-30T00:00:00Z", "2027-03-01T12:00:00+01:00", 0]) {
    assert.throws(() => evaluateAlphaExitReadiness(ready(), { evaluatedAt: evaluatedAt as string }), RangeError);
  }
  assert.equal(evaluateAlphaExitReadiness(ready(), { evaluatedAt: "2027-03-01T12:00:00Z" }).verdict,
    "criteria-met-awaiting-owner");
});

test("long lists stay linear and keep every repeat", () => {
  const many = Array.from({ length: 10_000 }, (_, i) =>
    ({ id: `i${i % 5_000}`, level: "S4", highestLevel: "S4", status: "fixed", record: "published" }));
  const report = evaluate(withSection("incidents", { state: "observed", incidents: many }));
  assert.equal(row(report, "A41").findings.length, 5_000);
  assert.equal(row(report, "A41").findings[4_999]!.reason, "Incident i4999 has more than one entry.");

  const regions = Array.from({ length: 9_999 }, (_, i) => `r${i}`);
  const answers = regions.map(id => ({ scope: "region", id, answer: "answered" }));
  answers.push({ scope: "service", id: "launchpad", answer: "answered" });
  assert.equal(row(legal({ regions: [...regions, "r0"], answers }), "A45").status, "met");
});
