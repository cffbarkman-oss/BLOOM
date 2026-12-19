import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { NotImplementedError, reconcile } from "@bark/lifecycle";
import type { ReconciliationRecord } from "@bark/lifecycle";
import type { Evidence } from "@bark/project";
import { fileCaseRepository, inMemoryCaseRepository, replayCase } from "../src/index.js";
import type { Case, CaseEntry, CaseRepository, ReferenceLink } from "../src/index.js";
import { caseSourceKey, signatureEvidence, supportCaseIdFor } from "../src/openers.js";
import type { CaseSourceKind, OpenerContext } from "../src/openers.js";
import {
  launchCaseIdFor, launchSourceKey, openLaunchFundingCase, openMigrationStepCase,
} from "../src/launch-openers.js";
import type {
  FundingLinks, LaunchCaseOpening, LaunchFundingSource, LaunchLinks, LaunchSourceKind, MigrationEntrySource,
  MigrationStepSource, ReconciliationRead,
} from "../src/launch-openers.js";

// The real synthetic migration coordinator proves the structural journal input matches the package that
// writes it. Loaded from the built package by URL: support declares no dependency on frontier-migration.
interface MigrationScenario {
  readonly ports: { availability: (binding: unknown, node: string) => "enabled" | "paused" | "unknown" };
  readonly journal: { checkpoint(): MigrationEntrySource[] };
  step(): string;
  observe(node: string, changes?: Record<string, unknown>): void;
  clear(): void;
  restart(): void;
}
const migration = await import(
  new URL("../../../frontier-migration/dist/test/fixture.synthetic.js", import.meta.url).href) as {
  fixture(): MigrationScenario;
};

const AT = "2026-12-19T10:00:00.000Z";
const LATER = "2026-12-19T11:00:00.000Z";
// A synthetic 88-character base58 transaction signature, built so no literal of that shape is in the file.
const SIGNATURE = "5".repeat(44) + "K".repeat(44);
const LAUNCH = "launch-1";
const FUND_STEP = "fund-1";
// The migration fixture binds its launch as project "project" with the plan nodes "install" and "migrate".
const PROJECT = "project";
const UNKNOWN: ReconciliationRead = { status: "unknown" };
const fundingLinks: FundingLinks = { accountId: "account-1", reconciliationId: "recon-fund-1", receiptId: "receipt-1" };
const migrationLinks: LaunchLinks = { accountId: "account-1", reconciliationId: "recon-migrate-1" };
const clock = () => AT;

function context(repository: CaseRepository = inMemoryCaseRepository(clock)): OpenerContext {
  return { repository, at: AT, synthetic: true };
}

function observed(verdict: "matched" | "mismatched" | "unresolved", launchId = LAUNCH, stepId = FUND_STEP): ReconciliationRead {
  return { status: "observed", value: { launchId, stepId, verdict } };
}

function funding(reconciliation: ReconciliationRead): LaunchFundingSource {
  return { launchId: LAUNCH, stepId: FUND_STEP, reconciliation, synthetic: true };
}

function stepOf(scenario: MigrationScenario, node: string, availability: MigrationStepSource["availability"] = "enabled",
  reconciliation: ReconciliationRead = UNKNOWN): MigrationStepSource {
  return { launchId: PROJECT, stepId: node, journal: scenario.journal.checkpoint(), availability, reconciliation };
}

function dispatch(scenario: MigrationScenario): void {
  for (const phase of ["reserve", "sign", "simulation", "send"]) assert.equal(scenario.step(), phase);
}

function close(scenario: MigrationScenario, node: string): void {
  dispatch(scenario);
  scenario.observe(node);
  assert.equal(scenario.step(), "close");
  scenario.clear();
}

const projectLink = (id = PROJECT): ReferenceLink => ({ kind: "project", id });
const migrationReconciliation: ReferenceLink = { kind: "reconciliation", id: "recon-migrate-1" };

function opened(result: LaunchCaseOpening): Extract<LaunchCaseOpening, { outcome: "opened" }> {
  assert.equal(result.outcome, "opened", JSON.stringify(result, (_k, v) => typeof v === "bigint" ? String(v) : v));
  return result as Extract<LaunchCaseOpening, { outcome: "opened" }>;
}

function opening(repository: CaseRepository, record: Case): Extract<CaseEntry, { type: "opened" }> {
  const [first, ...rest] = repository.history(record.id);
  assert.equal(rest.length, 0, "an opener appends exactly one entry");
  assert.equal(first.type, "opened");
  return first as Extract<CaseEntry, { type: "opened" }>;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

/** Records a matched reconciliation, then tries to resolve: a money case must still refuse. */
function assertUnresolvable(repository: CaseRepository, record: Case): void {
  const reconciliation = record.references.find(link => link.kind === "reconciliation");
  assert.ok(reconciliation, "every opened case links a reconciliation");
  const base = { synthetic: true, caseId: record.id, actorId: "agent-1", role: "support-agent", at: LATER } as const;
  repository.append({ ...base, id: record.id + ":recon", type: "reconciliation-recorded",
    observation: { reconciliationId: reconciliation.id, state: "observed", verdict: "matched" } }, 1);
  assert.throws(() => repository.append({ ...base, id: record.id + ":resolve", type: "status-changed", status: "resolved",
    resolution: { summary: "Closed.", evidence: [{ reference: reconciliation, state: "observed" }] } }, 2),
  /unresolved: frontier-pending/);
  assert.equal(repository.get(record.id)?.status, "open");
}

test("O-3 opens one money-related launch case for funding reconciled as mismatched or unresolved", () => {
  for (const verdict of ["mismatched", "unresolved"] as const) {
    // The full lifecycle record, read as project evidence, is the opener's input unchanged.
    const record: Evidence<ReconciliationRecord> = { status: "observed", value: { launchId: LAUNCH, stepId: FUND_STEP,
      expected: { status: "unknown" }, observed: { status: "unknown" }, difference: { status: "unknown" }, verdict },
    evidence: { id: "evidence-1", source: "synthetic", observedAt: AT } };
    const repository = inMemoryCaseRepository(clock);
    const result = opened(openLaunchFundingCase(context(repository), { funding: funding(record), links: fundingLinks }));
    assert.equal(result.rule, "O-3");
    const entry = opening(repository, result.case);
    assert.equal(entry.caseId, launchCaseIdFor("launch-funding", LAUNCH, FUND_STEP));
    assert.equal(entry.id, entry.caseId + ":opened");
    assert.equal(entry.subjectId, launchSourceKey("launch-funding", LAUNCH, FUND_STEP));
    assert.equal(entry.actorId, "account-1");
    assert.equal(entry.role, "requester");
    assert.equal(entry.at, AT);
    assert.equal(entry.synthetic, true);
    assert.equal(entry.category, "launch");
    assert.equal(entry.financialImpact, "money-related");
    assert.equal(entry.summary, "O-3: uncertain launch funding; reconciliation " + verdict + ".");
    assert.deepEqual(entry.references, [
      projectLink(LAUNCH), { kind: "reconciliation", id: "recon-fund-1" }, { kind: "receipt", id: "receipt-1" },
    ]);
    assert.deepEqual(result.case, replayCase(repository.history(result.case.id)));
    // The opener links the reconciliation but records no observation of it.
    assert.deepEqual(result.case.reconciliations, []);
    assertUnresolvable(repository, result.case);
  }
});

test("O-3 names an unreadable reconciliation unknown or unavailable and never records it as observed", () => {
  // Today the lifecycle reconciler is frontier-pending (F4), so a host can only report the record unavailable.
  assert.throws(() => reconcile({ launchId: LAUNCH, stepId: FUND_STEP, expected: { status: "unknown" },
    observed: { status: "unknown" } }), NotImplementedError);
  // The reason is never copied: this one is even key-shaped, and the journal would refuse it.
  const unavailable: Evidence<ReconciliationRecord> = { status: "unavailable", reason: SIGNATURE };
  for (const [read, state] of [[UNKNOWN, "unknown"], [unavailable, "unavailable"]] as const) {
    const repository = inMemoryCaseRepository(clock);
    const result = opened(openLaunchFundingCase(context(repository),
      { funding: funding(read), links: { accountId: "account-1", reconciliationId: "recon-fund-1" } }));
    assert.equal(result.rule, "O-3");
    assert.equal(result.case.summary,
      "O-3: uncertain launch funding; reconciliation " + state + ". Not linked (unknown): receipt.");
    assert.deepEqual(result.case.references, [projectLink(LAUNCH), { kind: "reconciliation", id: "recon-fund-1" }]);
    assert.deepEqual(result.case.reconciliations, []);
    const history = JSON.stringify(repository.history(result.case.id));
    assert.equal(history.includes("observed"), false, "no observed state is invented");
    assert.equal(history.includes(SIGNATURE), false);
    assertUnresolvable(repository, result.case);
  }
});

test("O-3: observed matched opens nothing; a matched record of another step is refused", () => {
  const repository = inMemoryCaseRepository(clock);
  assert.deepEqual(openLaunchFundingCase(context(repository), { funding: funding(observed("matched")), links: fundingLinks }),
    { outcome: "none", reason: "funding reconciliation observed matched" });
  for (const other of [observed("matched", LAUNCH, "fund-2"), observed("matched", "launch-2", FUND_STEP)]) {
    assert.throws(() => openLaunchFundingCase(context(repository), { funding: funding(other), links: fundingLinks }),
      /reconciliation record of another step/);
  }
  assert.deepEqual(repository.all(), []);
});

test("O-4 opens for a real migration journal whose step failed, linking its receipt as a digest", () => {
  const scenario = migration.fixture();
  dispatch(scenario);
  scenario.observe("install", { outcome: "finalized-no-success", cost: 5n });
  assert.equal(scenario.step(), "exposure-held");
  scenario.observe("install", { outcome: "finalized-no-success", cost: 2n });
  assert.equal(scenario.step(), "failure");
  const journal = scenario.journal.checkpoint();
  const step = stepOf(scenario, "install");
  const repository = inMemoryCaseRepository(clock);
  // The coordinator's journal is synthetic, so its case must be labelled synthetic too.
  assert.throws(() => openMigrationStepCase({ repository, at: AT }, { step, links: migrationLinks }),
    /a synthetic source needs a synthetic case/);
  const result = opened(openMigrationStepCase(context(repository), { step, links: migrationLinks }));
  assert.equal(result.rule, "O-4");
  const entry = opening(repository, result.case);
  assert.equal(entry.caseId, launchCaseIdFor("migration-step", PROJECT, "install"));
  assert.equal(entry.subjectId, launchSourceKey("migration-step", PROJECT, "install"));
  assert.equal(entry.actorId, "account-1");
  assert.equal(entry.role, "requester");
  assert.equal(entry.synthetic, true);
  assert.equal(entry.category, "launch");
  assert.equal(entry.financialImpact, "money-related");
  assert.equal(entry.summary, "O-4: migration step failed; reconciliation unknown.");
  assert.deepEqual(entry.references, [projectLink(), migrationReconciliation, signatureEvidence("install-tx")]);
  assert.equal(JSON.stringify(repository.history(result.case.id)).includes("install-tx"), false);
  // Nothing was written to the journal, and the coordinator still reports the step failed.
  assert.deepEqual(scenario.journal.checkpoint(), journal);
  assert.equal(scenario.step(), "failed");
  assertUnresolvable(repository, result.case);
});

test("O-4 opens when the outcome is unknown; once closed, a fresh check opens nothing", () => {
  const scenario = migration.fixture();
  dispatch(scenario);
  scenario.observe("install", { payer: "another" });
  assert.equal(scenario.step(), "exposure-held");
  const repository = inMemoryCaseRepository(clock);
  const held = opened(openMigrationStepCase(context(repository), { step: stepOf(scenario, "install"), links: migrationLinks }));
  assert.equal(held.case.summary,
    "O-4: migration step outcome unknown; reconciliation unknown. Not linked (unknown): evidence.");
  assert.deepEqual(held.case.references, [projectLink(), migrationReconciliation]);
  scenario.observe("install");
  assert.equal(scenario.step(), "close");
  // The case stays: the closed step returns it and appends nothing.
  assert.deepEqual(openMigrationStepCase(context(repository), { step: stepOf(scenario, "install"), links: migrationLinks }),
    { outcome: "existing", case: held.case });
  assert.equal(repository.history(held.case.id).length, 1);
  assert.deepEqual(openMigrationStepCase(context(), { step: stepOf(scenario, "install"), links: migrationLinks }),
    { outcome: "none", reason: "migration step closed; reconciliation unknown" });
  assertUnresolvable(repository, held.case);
});

test("O-4 opens for a paused or unknown action while the step is open, never after it closed", () => {
  for (const availability of ["paused", "unknown"] as const) {
    const action = availability === "paused" ? "action paused" : "action availability unknown";
    const idle = migration.fixture();
    idle.ports.availability = () => availability;
    assert.equal(idle.step(), "action-unavailable");
    assert.deepEqual(idle.journal.checkpoint(), []);
    const repository = inMemoryCaseRepository(clock);
    const notStarted = opened(openMigrationStepCase(context(repository),
      { step: stepOf(idle, "install", availability), links: migrationLinks }));
    assert.equal(notStarted.case.summary, "O-4: migration step not started, " + action +
      "; reconciliation unknown. Not linked (unknown): evidence.");
    assert.deepEqual(notStarted.case.references, [projectLink(), migrationReconciliation]);
    assertUnresolvable(repository, notStarted.case);

    const moving = migration.fixture();
    assert.equal(moving.step(), "reserve");
    moving.ports.availability = () => availability;
    assert.equal(moving.step(), "action-unavailable");
    assert.equal(opened(openMigrationStepCase(context(), { step: stepOf(moving, "install", availability), links: migrationLinks }))
      .case.summary, "O-4: migration step in progress, " + action + "; reconciliation unknown. Not linked (unknown): evidence.");

    const done = migration.fixture();
    close(done, "install");
    done.ports.availability = () => availability;
    assert.equal(done.step(), "action-unavailable");
    assert.deepEqual(openMigrationStepCase(context(), { step: stepOf(done, "install", availability), links: migrationLinks }),
      { outcome: "none", reason: "migration step closed; reconciliation unknown" });
    // The next step, which the pause holds before it starts, opens.
    assert.equal(opened(openMigrationStepCase(context(), { step: stepOf(done, "migrate", availability), links: migrationLinks }))
      .case.id, launchCaseIdFor("migration-step", PROJECT, "migrate"));
  }
  const running = migration.fixture();
  assert.equal(running.step(), "reserve");
  assert.deepEqual(openMigrationStepCase(context(), { step: stepOf(running, "install"), links: migrationLinks }),
    { outcome: "none", reason: "migration step in progress; reconciliation unknown" });
});

test("O-4 opens for a mismatched or unresolved reconciliation, even on a closed step", () => {
  const scenario = migration.fixture();
  close(scenario, "install");
  for (const verdict of ["mismatched", "unresolved"] as const) {
    const repository = inMemoryCaseRepository(clock);
    const result = opened(openMigrationStepCase(context(repository),
      { step: stepOf(scenario, "install", "enabled", observed(verdict, PROJECT, "install")), links: migrationLinks }));
    assert.equal(result.rule, "O-4");
    assert.equal(result.case.summary, "O-4: migration step closed; reconciliation " + verdict + ".");
    assert.deepEqual(result.case.references, [projectLink(), migrationReconciliation, signatureEvidence("install-tx")]);
    assert.deepEqual(result.case.reconciliations, []);
    assertUnresolvable(repository, result.case);
  }
  assert.deepEqual(openMigrationStepCase(context(),
    { step: stepOf(scenario, "install", "enabled", observed("matched", PROJECT, "install")), links: migrationLinks }),
  { outcome: "none", reason: "migration step closed; reconciliation matched" });
  // The last step closes and then graduates the launch: still a closed step.
  close(scenario, "migrate");
  assert.equal(scenario.step(), "graduate");
  const graduated = opened(openMigrationStepCase(context(),
    { step: stepOf(scenario, "migrate", "enabled", observed("unresolved", PROJECT, "migrate")), links: migrationLinks }));
  assert.equal(graduated.case.summary, "O-4: migration step closed; reconciliation unresolved.");
  assert.deepEqual(graduated.case.references, [projectLink(), migrationReconciliation, signatureEvidence("migration")]);
  // An external receipt observed and then closed is one transaction: it is linked once.
  const external = migration.fixture();
  external.observe("install", { actor: "external" });
  assert.equal(external.step(), "observe-external");
  external.restart();
  external.clear();
  assert.equal(external.step(), "exposure-held");
  external.observe("install", { actor: "external" });
  assert.equal(external.step(), "close");
  assert.deepEqual(opened(openMigrationStepCase(context(),
    { step: stepOf(external, "install", "enabled", observed("mismatched", PROJECT, "install")), links: migrationLinks }))
    .case.references, [projectLink(), migrationReconciliation, signatureEvidence("install-tx")]);
});

test("re-running either opener or reopening the persisted journal appends nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "support-launch-openers-"));
  try {
    const path = join(dir, "cases.jsonl");
    const repository = fileCaseRepository(path, clock);
    const fund = opened(openLaunchFundingCase(context(repository), { funding: funding(UNKNOWN), links: fundingLinks }));
    const sent: MigrationEntrySource[] = ["reserve", "sign", "simulation", "send"]
      .map(phase => ({ synthetic: true, phase: phase as MigrationEntrySource["phase"], node: "install" }));
    const failed = [...sent, { synthetic: true, phase: "failure", node: "install", receipt: { occurrence: "install-tx" } } as const];
    const closed = [...sent, { synthetic: true, phase: "close", node: "install", receipt: { occurrence: "install-tx" } } as const];
    const step = (journal: readonly MigrationEntrySource[], reconciliation: ReconciliationRead): MigrationStepSource =>
      ({ launchId: PROJECT, stepId: "install", journal, availability: "enabled", reconciliation });
    const migrate = opened(openMigrationStepCase(context(repository), { step: step(failed, UNKNOWN), links: migrationLinks }));
    const bytes = readFileSync(path);
    // The same sources, and the same steps after they look settled, keep their cases: one per step.
    for (const replayed of [repository, fileCaseRepository(path, clock)]) {
      const later: OpenerContext = { repository: replayed, at: LATER, synthetic: true };
      assert.deepEqual(openLaunchFundingCase(later, { funding: funding(UNKNOWN), links: fundingLinks }),
        { outcome: "existing", case: fund.case });
      assert.deepEqual(openLaunchFundingCase(later,
        { funding: funding(observed("matched")), links: { ...fundingLinks, receiptId: "receipt-2" } }),
      { outcome: "existing", case: fund.case });
      assert.deepEqual(openMigrationStepCase(later, { step: step(failed, UNKNOWN), links: migrationLinks }),
        { outcome: "existing", case: migrate.case });
      assert.deepEqual(openMigrationStepCase(later,
        { step: step(closed, observed("matched", PROJECT, "install")), links: migrationLinks }),
      { outcome: "existing", case: migrate.case });
      assert.equal(replayed.all().length, 2);
    }
    assert.deepEqual(readFileSync(path), bytes);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("each launch step gets its own case, keyed by support-01's caseSourceKey over both IDs", () => {
  const pair = JSON.stringify([LAUNCH, FUND_STEP]);
  assert.equal(launchSourceKey("launch-funding", LAUNCH, FUND_STEP), caseSourceKey("launch-funding" as CaseSourceKind, pair));
  assert.equal(launchCaseIdFor("launch-funding", LAUNCH, FUND_STEP), "case:" + launchSourceKey("launch-funding", LAUNCH, FUND_STEP));
  assert.equal(launchCaseIdFor("migration-step", "a", "b"), launchCaseIdFor("migration-step", "a", "b"));
  const ids = [
    launchCaseIdFor("launch-funding", "a", "b"), launchCaseIdFor("migration-step", "a", "b"),
    launchCaseIdFor("launch-funding", "a", "c"), launchCaseIdFor("launch-funding", "b", "a"),
    launchCaseIdFor("launch-funding", "a", "b "),
    // IDs that would collide under plain concatenation stay apart.
    launchCaseIdFor("launch-funding", "a\",\"b", "c"), launchCaseIdFor("launch-funding", "a", "b\",\"c"),
    launchCaseIdFor("launch-funding", "ab", "c"), launchCaseIdFor("launch-funding", "a", "bc"),
    // support-01's kinds never share a case with a launch step, even for the same source string.
    supportCaseIdFor("order", JSON.stringify(["a", "b"])), supportCaseIdFor("claim-request", JSON.stringify(["a", "b"])),
  ];
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^case:[a-z-]+:[0-9a-f]{16}(?:-[0-9a-f]{16}){3}$/);
  assert.throws(() => launchCaseIdFor("launch-funding", " ", "b"), /launchId/);
  assert.throws(() => launchCaseIdFor("migration-step", "a", ""), /stepId/);
  assert.throws(() => launchSourceKey("order" as LaunchSourceKind, "a", "b"), /source kind/);
});

test("a concurrent opener that wins the race is returned as the existing case", () => {
  const inner = inMemoryCaseRepository(clock);
  const winner = opened(openLaunchFundingCase(context(inner), { funding: funding(UNKNOWN), links: fundingLinks }));
  let lookups = 0;
  // The first lookup misses the case the other writer just appended, as a lagging read would.
  const lagging: CaseRepository = {
    append: (entry, version) => inner.append(entry, version),
    get: caseId => (lookups++ === 0 ? undefined : inner.get(caseId)),
    history: caseId => inner.history(caseId),
    all: () => inner.all(),
  };
  assert.deepEqual(openLaunchFundingCase(context(lagging), { funding: funding(UNKNOWN), links: fundingLinks }),
    { outcome: "existing", case: winner.case });
  assert.equal(lookups, 2);
  assert.equal(inner.history(winner.case.id).length, 1);
});

test("a case under the derived ID that belongs to another source is refused", () => {
  const repository = inMemoryCaseRepository(clock);
  const caseId = launchCaseIdFor("launch-funding", LAUNCH, FUND_STEP);
  repository.append({ synthetic: true, id: "foreign-open", caseId, actorId: "account-9", role: "requester", at: AT,
    type: "opened", category: "account", subjectId: "account-9", summary: "Other.", financialImpact: "unknown",
    references: [{ kind: "account", id: "account-9" }] }, 0);
  assert.throws(() => openLaunchFundingCase(context(repository), { funding: funding(UNKNOWN), links: fundingLinks }),
    /case ID belongs to another source/);
  assert.equal(repository.history(caseId).length, 1);
});

test("openers never write to their source records", () => {
  const fundingSource = deepFreeze({ ...funding(observed("unresolved")), expected: { status: "unknown" }, amount: 10n });
  const journal = deepFreeze([
    { synthetic: true, profile: "test", phase: "reserve", node: "install" },
    { synthetic: true, profile: "test", phase: "failure", node: "install",
      receipt: { occurrence: "install-tx", cost: 2n, payer: "operator" } },
    { synthetic: true, profile: "test", phase: "reserve", node: "migrate" },
  ] as const);
  const stepSource = deepFreeze({ launchId: PROJECT, stepId: "install", journal, availability: "paused", reconciliation: UNKNOWN } as const);
  const frozenFunding = deepFreeze({ ...fundingLinks });
  const frozenMigration = deepFreeze({ ...migrationLinks });
  const before = structuredClone({ fundingSource, stepSource, frozenFunding, frozenMigration });
  const repository = inMemoryCaseRepository(clock);
  const results = [
    openLaunchFundingCase(context(repository), { funding: fundingSource, links: frozenFunding }),
    openMigrationStepCase(context(repository), { step: stepSource, links: frozenMigration }),
    openMigrationStepCase(context(repository), { step: stepSource, links: frozenMigration }),
  ];
  assert.deepEqual(results.map(result => result.outcome), ["opened", "opened", "existing"]);
  assert.deepEqual({ fundingSource, stepSource, frozenFunding, frozenMigration }, before);
  // The returned case is a copy, so editing it changes neither the journal nor the source record.
  const copy = results[0] as unknown as { case: { references: ReferenceLink[] } };
  copy.case.references.push({ kind: "account", id: "account-2" });
  assert.equal(repository.get(launchCaseIdFor("launch-funding", LAUNCH, FUND_STEP))?.references.length, 3);
});

test("malformed sources, links and contexts are refused and nothing is appended", () => {
  const repository = inMemoryCaseRepository(clock);
  const fund = funding(UNKNOWN);
  const sent: readonly MigrationEntrySource[] = [{ synthetic: true, phase: "send", node: "install" }];
  const step: MigrationStepSource = { launchId: PROJECT, stepId: "install", journal: sent, availability: "paused", reconciliation: UNKNOWN };
  const openFunding = (source: unknown, links: unknown = fundingLinks, ctx: OpenerContext = context(repository)) =>
    () => openLaunchFundingCase(ctx, { funding: source as LaunchFundingSource, links: links as FundingLinks });
  const openStep = (source: unknown, links: unknown = migrationLinks, ctx: OpenerContext = context(repository)) =>
    () => openMigrationStepCase(ctx, { step: source as MigrationStepSource, links: links as LaunchLinks });
  const entries = (...journal: unknown[]) => ({ ...step, journal: [...sent, ...journal] });
  const bad: [string, () => unknown][] = [
    ["no funding step", openFunding(undefined)],
    ["blank launch ID", openFunding({ ...fund, launchId: " " })],
    ["blank step ID", openFunding({ ...fund, stepId: "" })],
    ["unlabelled synthetic source flag", openFunding({ ...fund, synthetic: false })],
    ["missing reconciliation", openFunding({ ...fund, reconciliation: undefined })],
    ["unknown reconciliation status", openFunding({ ...fund, reconciliation: { status: "pending" } })],
    ["observed without a record", openFunding({ ...fund, reconciliation: { status: "observed" } })],
    ["unknown verdict", openFunding({ ...fund, reconciliation: { status: "observed",
      value: { launchId: LAUNCH, stepId: FUND_STEP, verdict: "maybe" } } })],
    ["no account", openFunding(fund, { ...fundingLinks, accountId: "" })],
    ["no reconciliation link", openFunding(fund, { accountId: "account-1" })],
    ["blank receipt", openFunding(fund, { ...fundingLinks, receiptId: " " })],
    ["no links", openFunding(fund, null)],
    ["synthetic funding, unlabelled case", openFunding(fund, fundingLinks, { repository, at: AT })],
    ["unlabelled synthetic context", openFunding(fund, fundingLinks, { repository, at: AT, synthetic: false as unknown as true })],
    ["no context", openFunding(fund, fundingLinks, null as unknown as OpenerContext)],
    ["no migration step", openStep(null)],
    ["blank migration launch ID", openStep({ ...step, launchId: "" })],
    ["journal not a list", openStep({ ...step, journal: { 0: sent[0] } })],
    ["null entry", openStep(entries(null))],
    ["unknown phase", openStep(entries({ phase: "teleport", node: "install" }))],
    ["unknown phase on another step", openStep(entries({ phase: "teleport", node: "migrate" }))],
    ["blank node", openStep(entries({ phase: "reserve", node: " " }))],
    ["receipt without occurrence", openStep(entries({ phase: "close", node: "migrate", receipt: {} }))],
    ["non-object receipt", openStep(entries({ phase: "close", node: "install", receipt: "install-tx" }))],
    ["entry labelled synthetic false", openStep(entries({ synthetic: false, phase: "reserve", node: "install" }))],
    ["unknown availability", openStep({ ...step, availability: "maybe" })],
    ["missing availability", openStep({ ...step, availability: undefined })],
    ["reconciliation of another step", openStep({ ...step, reconciliation: observed("matched", PROJECT, "migrate") })],
    ["no migration reconciliation link", openStep(step, { accountId: "account-1" })],
    ["synthetic journal, unlabelled case", openStep(step, migrationLinks, { repository, at: AT })],
  ];
  for (const [label, call] of bad) assert.throws(call, /Case opener refused/, label);
  // The journal's own checks still apply: the append refuses a bad time or a key-shaped ID.
  assert.throws(() => openLaunchFundingCase({ repository, at: "yesterday" },
    { funding: { ...fund, synthetic: undefined }, links: fundingLinks }), /Invalid support record/);
  assert.throws(() => openLaunchFundingCase(context(repository), { funding: { ...fund, launchId: SIGNATURE }, links: fundingLinks }),
    /never provide credentials/);
  assert.deepEqual(repository.all(), []);
});

test("the module loads nothing outside the support package at runtime", () => {
  const external: string[] = [];
  const seen: string[] = [];
  const visit = (url: URL): void => {
    if (seen.includes(url.href)) return;
    seen.push(url.href);
    const source = readFileSync(url, "utf8");
    for (const match of source.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      if (match[1].startsWith("./")) visit(new URL(match[1], url));
      else external.push(match[1]);
    }
  };
  visit(new URL("../src/launch-openers.js", import.meta.url));
  assert.ok(seen.some(href => href.endsWith("/src/openers.js")), "support-01's openers are reused");
  // Lifecycle and frontier types are erased at build time; only Node built-ins load.
  assert.ok(external.length > 0);
  for (const specifier of external) assert.match(specifier, /^node:/);
});
