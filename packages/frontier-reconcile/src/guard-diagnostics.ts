import type { GuardName, LifecycleState } from "@bark/lifecycle";
import { admissible, evaluate, evaluateRestore, type Decision, type GuardView, type Path, type Proof } from "./guards.synthetic.js";
import { check, digest, label, labelled, type Label } from "./model.synthetic.js";
import { parseUnits } from "./scalar.synthetic.js";

// Read-only diagnostics over synthetic reconciliation snapshots. Nothing here changes a
// journal, admits a transition or moves units. Each check simply repeats the sealed F4 guards.

/** Upper bounds keep one summary small enough to review and digest. */
export const MAX_RECONCILE_GUARD_CASES = 256;
export const MAX_RECONCILE_GUARD_LIST = 64;

/**
 * One synthetic reconciliation snapshot. Each check runs only when its request is present.
 * A snapshot that requests no guard, step or restore check reads as `unchecked`, never as admissible.
 */
export interface ReconcileGuardCase {
  id: string;
  view: GuardView;
  /** Lifecycle guard for `evaluate`, with its bound proof packet if present. */
  guard?: { name: GuardName; proof?: Proof };
  /** Journal steps for `admissible` at the view's own state and path. */
  steps?: readonly string[];
  /** Restore request for `evaluateRestore`. The journal derives the anchor from its own history. */
  restore?: { anchor?: LifecycleState; target: LifecycleState; packet?: Proof; currentAuthority: boolean };
  /** Wire amounts carried by the snapshot, as canonical base-unit decimal strings. */
  amounts?: readonly { name: string; value: unknown }[];
}

export type ReconcileGuardCaseStatus = "admissible" | "inadmissible" | "restore-blocked" | "unit-parse-failure" | "unchecked";
export type ReconcileUnitFailure = "noncanonical base units" | "invalid base units";
export type ReconcileUnitDiagnostic =
  | { name: string; status: "parsed"; units: bigint }
  | { name: string; status: "unparsed"; reason: ReconcileUnitFailure };

export interface ReconcileGuardCaseDiagnostic {
  id: string;
  status: ReconcileGuardCaseStatus;
  state: LifecycleState;
  path: Path;
  guard: { name: GuardName; decision: Decision } | null;
  steps: readonly { step: string; admissible: boolean }[];
  restore: { target: LifecycleState; decision: Decision } | null;
  units: readonly ReconcileUnitDiagnostic[];
  /** Covers the view, the guard request and proof, the steps and the restore request with its packet. */
  evidenceDigest: string;
}

export interface ReconcileGuardCounts {
  cases: number;
  admissible: number; inadmissible: number; restoreBlocked: number; unitParseFailure: number; unchecked: number;
  guardsAllowed: number; guardsRefused: number;
  stepsAdmissible: number; stepsInadmissible: number;
  restoresAllowed: number; restoresBlocked: number;
  unitsParsed: number; unitsUnparsed: number;
}

export interface ReconcileGuardDiagnostics extends Label {
  /** Sorted by case id, so the caller's input order never changes the summary or its digest. */
  cases: readonly ReconcileGuardCaseDiagnostic[];
  counts: ReconcileGuardCounts;
  /** Covers the label, every case diagnostic and the counts. */
  digest: string;
}

const EVIDENCE_TAG = "reconcile-guard-evidence/v1";
const SUMMARY_TAG = "reconcile-guard-diagnostics/v1";

function isCaseId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 512;
}

function distinct(values: readonly unknown[]) {
  return values.every((value, at) => values.indexOf(value) === at);
}

function byId(a: { id: string }, b: { id: string }) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// A rejected wire value is reported by reason only. Its text is never echoed or digested.
function unitDiagnostic(name: string, value: unknown): ReconcileUnitDiagnostic {
  try {
    return { name, status: "parsed", units: parseUnits(value) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : undefined;
    if (reason === "noncanonical base units" || reason === "invalid base units") return { name, status: "unparsed", reason };
    throw error;
  }
}

// Envelope faults throw through `check`, so a malformed batch is refused as a whole.
// Only unit parse failures are reported per case: they are expected wire data faults.
function diagnoseCase(item: ReconcileGuardCase): ReconcileGuardCaseDiagnostic {
  check(!!item && typeof item === "object" && isCaseId(item.id), "invalid case id");
  check(!!item.view && typeof item.view === "object", "invalid guard view");
  labelled(item.view);
  const { view, guard: request, restore: recovery } = item;
  const steps = item.steps ?? [];
  const amounts = item.amounts ?? [];
  check(request === undefined || !!request && typeof request === "object" && typeof request.name === "string", "invalid guard request");
  check(Array.isArray(steps) && steps.length <= MAX_RECONCILE_GUARD_LIST &&
    steps.every(step => typeof step === "string") && distinct(steps), "invalid step list");
  check(Array.isArray(amounts) && amounts.length <= MAX_RECONCILE_GUARD_LIST &&
    amounts.every(amount => !!amount && typeof amount === "object" && isCaseId(amount.name)) &&
    distinct(amounts.map(amount => amount.name)), "invalid amount list");
  check(recovery === undefined || !!recovery && typeof recovery === "object" &&
    typeof recovery.currentAuthority === "boolean", "invalid restore request");

  // Absent leaves are encoded as null. A present leaf holding undefined makes `digest` throw.
  const evidenceDigest = digest([EVIDENCE_TAG, {
    id: item.id, view,
    guard: request ? { name: request.name, proof: request.proof ?? null } : null,
    steps,
    restore: recovery ? { anchor: recovery.anchor ?? null, target: recovery.target, packet: recovery.packet ?? null,
      currentAuthority: recovery.currentAuthority } : null,
  }]);

  const guard = request ? { name: request.name, decision: evaluate(view, request.name, request.proof) } : null;
  const admitted = steps.map(step => ({ step, admissible: admissible(view.state, view.path, step) }));
  const restore = recovery ? { target: recovery.target, decision: evaluateRestore(view, recovery.anchor, recovery.target,
    recovery.packet, recovery.currentAuthority) } : null;
  const units = amounts.map(amount => unitDiagnostic(amount.name, amount.value));

  // Precedence: unparsed wire data, then a blocked restore, then any refusal.
  // A snapshot with no guard, step or restore request stays unchecked.
  const status: ReconcileGuardCaseStatus =
    units.some(unit => unit.status === "unparsed") ? "unit-parse-failure" :
    restore && !restore.decision.allowed ? "restore-blocked" :
    guard && !guard.decision.allowed || admitted.some(step => !step.admissible) ? "inadmissible" :
    guard || restore || admitted.length ? "admissible" : "unchecked";
  return { id: item.id, status, state: view.state, path: view.path, guard, steps: admitted, restore, units, evidenceDigest };
}

function tally(cases: readonly ReconcileGuardCaseDiagnostic[]): ReconcileGuardCounts {
  const where = (match: (c: ReconcileGuardCaseDiagnostic) => boolean) => cases.filter(match).length;
  const sum = (per: (c: ReconcileGuardCaseDiagnostic) => number) => cases.reduce((total, c) => total + per(c), 0);
  return {
    cases: cases.length,
    admissible: where(c => c.status === "admissible"),
    inadmissible: where(c => c.status === "inadmissible"),
    restoreBlocked: where(c => c.status === "restore-blocked"),
    unitParseFailure: where(c => c.status === "unit-parse-failure"),
    unchecked: where(c => c.status === "unchecked"),
    guardsAllowed: where(c => c.guard?.decision.allowed === true),
    guardsRefused: where(c => c.guard?.decision.allowed === false),
    stepsAdmissible: sum(c => c.steps.filter(step => step.admissible).length),
    stepsInadmissible: sum(c => c.steps.filter(step => !step.admissible).length),
    restoresAllowed: where(c => c.restore?.decision.allowed === true),
    restoresBlocked: where(c => c.restore?.decision.allowed === false),
    unitsParsed: sum(c => c.units.filter(unit => unit.status === "parsed").length),
    unitsUnparsed: sum(c => c.units.filter(unit => unit.status === "unparsed").length),
  };
}

/**
 * Summarizes guard admissibility, restore eligibility and wire-unit parsing over synthetic
 * reconciliation snapshots, with deterministic model digests. Pure: no clock, I/O or environment.
 * Missing evidence never reads as admissible: the sealed guards refuse it.
 */
export function summarizeReconcileGuardDiagnostics(snapshots: readonly ReconcileGuardCase[]): ReconcileGuardDiagnostics {
  check(Array.isArray(snapshots) && snapshots.length <= MAX_RECONCILE_GUARD_CASES, "unsupported case count");
  const cases = snapshots.map(diagnoseCase).sort(byId);
  check(cases.every((c, at) => at === 0 || cases[at - 1].id !== c.id), "duplicate case id");
  const body = { ...label, cases, counts: tally(cases) };
  return { ...body, digest: digest([SUMMARY_TAG, body]) };
}
