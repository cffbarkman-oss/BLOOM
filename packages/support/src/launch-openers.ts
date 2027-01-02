/**
 * Launch case openers for rules O-3 and O-4 (support spec S-1, docs/bark/engineering/support/SPEC.md section 1.1).
 *
 * - O-3: a launch funding step whose reconciliation is not observed `matched` (VISION module G, "uncertain
 *   funding"). A `mismatched` or `unresolved` verdict opens a case, and so does a reconciliation record the
 *   host could not read (`unknown` or `unavailable`).
 * - O-4: a migration step that failed, whose outcome is unknown (the coordinator holds the exposure), whose
 *   action is paused or of unknown availability while the step is still open, or whose reconciliation is
 *   observed `mismatched` or `unresolved`.
 *
 * One case per source record. The key is support-01's `caseSourceKey` (openers.ts) over the launch and step
 * IDs, so a retry, a second worker or a replay of the support journal returns the case that is already there
 * and appends nothing. Both rules open `launch` cases as `money-related`, so `case.ts` keeps them unresolvable:
 * they carry no settlement or payment authority yet.
 *
 * The inputs are structural subsets of the source records: the @bark/lifecycle `ReconciliationRecord`, read
 * as @bark/project `Evidence` (unknown, unavailable or observed), and the @bark/frontier-migration journal
 * checkpoint (`MigrationJournal.checkpoint()`) with the coordinator's action availability
 * (`Ports.availability`). So this module loads no lifecycle or frontier code at runtime and adds no package
 * dependency. It reads each source once and never writes to it. It never retries, cancels, signs or sends
 * anything, and a case grants no trading authority or consent.
 *
 * Missing evidence is never safe. A reconciliation record the host could not read is named in the summary as
 * unknown or unavailable, and a reference the host did not supply is named as not linked (unknown). The opener
 * appends only the `opened` entry and never a reconciliation observation, so it cannot invent an `observed`
 * state. Malformed or unknown input throws: it is never read as "no case needed".
 *
 * Proposal (spec question open): when a funding step is due is the host's call. O-3 opens as soon as the host
 * calls it for a step whose reconciliation is not observed matched, the way O-5 opens for claims (spec C4).
 */
import { caseSourceKey, signatureEvidence, supportCaseIdFor } from "./openers.js";
import type { CaseSourceKind, OpenerContext } from "./openers.js";
import type { Case, CaseCategory, CaseEntry, ReferenceLink } from "./types.js";

export type LaunchOpenerRule = "O-3" | "O-4";
export type LaunchSourceKind = "launch-funding" | "migration-step";
/** The phases of the frontier-migration journal (coordinator.synthetic.ts, `Phase`). */
export type MigrationPhase = "reserve" | "sign" | "simulation" | "send" | "observe-external" | "close" | "failure" |
  "graduate" | "no-dispatch" | "uncertain";

const KINDS: readonly string[] = ["launch-funding", "migration-step"];
const VERDICTS: readonly string[] = ["matched", "mismatched", "unresolved"];
const AVAILABILITIES: readonly string[] = ["enabled", "paused", "unknown"];
const PHASES: readonly string[] = ["reserve", "sign", "simulation", "send", "observe-external", "close", "failure",
  "graduate", "no-dispatch", "uncertain"];

/** Structural subset of @bark/lifecycle `ReconciliationRecord`: the step it reconciles, and the verdict it reached. */
export interface ReconciliationRecordSource {
  readonly launchId: string;
  readonly stepId: string;
  readonly verdict: "matched" | "mismatched" | "unresolved";
}

/** A step's reconciliation record as the host read it. Structural subset of @bark/project
 * `Evidence<ReconciliationRecord>`, so unknown, unavailable and observed stay three distinct states. */
export type ReconciliationRead =
  | { readonly status: "unknown" }
  | { readonly status: "unavailable" }
  | { readonly status: "observed"; readonly value: ReconciliationRecordSource };

/** One launch funding step (a lifecycle step of a launch) with its reconciliation record as read. */
export interface LaunchFundingSource {
  readonly launchId: string;
  readonly stepId: string;
  readonly reconciliation: ReconciliationRead;
  /** Set when the step comes from a synthetic record: the case must then be labelled synthetic too. */
  readonly synthetic?: true;
}

/** Structural subset of one @bark/frontier-migration journal entry (`MigrationJournal.checkpoint()`). */
export interface MigrationEntrySource {
  readonly phase: MigrationPhase;
  readonly node: string;
  /** The receipt the coordinator recorded with the entry. `occurrence` is its transaction signature. */
  readonly receipt?: { readonly occurrence: string };
  readonly synthetic?: true;
}

/** One migration step: one plan node of a launch's migration, read from the coordinator by the host. */
export interface MigrationStepSource {
  /** The launch the migration belongs to (the binding's `rights.project`). */
  readonly launchId: string;
  /** The plan node this step runs (`Plan.nodes`); each journal entry names it as `node`. */
  readonly stepId: string;
  /** The whole journal checkpoint. Every entry is checked; this step's entries decide. */
  readonly journal: readonly MigrationEntrySource[];
  /** The coordinator's action availability for this step (`Ports.availability`). */
  readonly availability: "enabled" | "paused" | "unknown";
  readonly reconciliation: ReconciliationRead;
}

/** IDs the host binds to a launch step. The opener links them; it never resolves them. */
export interface LaunchLinks {
  /** The account that owns the launch. The case opens as that account's requester entry. */
  readonly accountId: string;
  /** Opaque host-bound ID of the step's reconciliation record (types.ts, TODO Q08). Required. */
  readonly reconciliationId: string;
}

/** An O-3 case also links the funding receipt when the host holds one. */
export interface FundingLinks extends LaunchLinks {
  readonly receiptId?: string;
}

export type LaunchCaseOpening =
  | { readonly outcome: "opened"; readonly rule: LaunchOpenerRule; readonly case: Case }
  | { readonly outcome: "existing"; readonly case: Case }
  | { readonly outcome: "none"; readonly reason: string };

function refuse(reason: string): never {
  throw new Error("Case opener refused: " + reason);
}

function idOf(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) refuse(field);
  return value;
}

function launchSource(kind: LaunchSourceKind, launchId: string, stepId: string): [CaseSourceKind, string] {
  if (!KINDS.includes(kind)) refuse("source kind");
  // `caseSourceKey` uses the kind only as its digest label and key prefix (openers.ts), so each launch kind
  // has its own key space. Its parameter type lists the support-01 kinds and this row may not edit
  // openers.ts, so the launch kinds are widened here.
  // A JSON array keeps every pair apart: no launch and step ID can be cut and rejoined into another pair.
  return [kind as string as CaseSourceKind, JSON.stringify([idOf(launchId, "launchId"), idOf(stepId, "stepId")])];
}

/** support-01's source key for a launch step. It is the case's `subjectId`. */
export function launchSourceKey(kind: LaunchSourceKind, launchId: string, stepId: string): string {
  return caseSourceKey(...launchSource(kind, launchId, stepId));
}

/** The case ID for a launch step, opened or not. */
export function launchCaseIdFor(kind: LaunchSourceKind, launchId: string, stepId: string): string {
  return supportCaseIdFor(...launchSource(kind, launchId, stepId));
}

/** The part of a launch that a support case is about. */
export type LaunchCaseStage = "creation" | "graduation" | "claim";

/** The stage of a case, read from the source key its opener wrote as `subjectId` (O-3, O-4 and O-5). A launch
 * or claims case with any other subject is `unknown`. Undefined: the case is not about a launch at all. */
export function launchCaseStage(category: CaseCategory, subjectId: string): LaunchCaseStage | "unknown" | undefined {
  if (category !== "launch" && category !== "claims") return undefined;
  const kind = /^([a-z-]+):[0-9a-f]{16}(?:-[0-9a-f]{16}){3}$/.exec(subjectId)?.[1];
  if (category === "claims") return kind === "claim-request" ? "claim" : "unknown";
  return kind === "launch-funding" ? "creation" : kind === "migration-step" ? "graduation" : "unknown";
}

type ReconciliationText = "matched" | "mismatched" | "unresolved" | "unknown" | "unavailable";

function readReconciliation(read: ReconciliationRead, launchId: string, stepId: string): ReconciliationText {
  if (!read || typeof read !== "object") refuse("reconciliation");
  const { status } = read;
  if (status === "unknown" || status === "unavailable") return status;
  if (status !== "observed") refuse("reconciliation status");
  const { value } = read as Extract<ReconciliationRead, { status: "observed" }>;
  if (!value || typeof value !== "object") refuse("reconciliation record");
  const { launchId: recordLaunch, stepId: recordStep, verdict } = value;
  // A record of another step is no evidence for this one, least of all a matched one.
  if (recordLaunch !== launchId || recordStep !== stepId) refuse("reconciliation record of another step");
  if (!VERDICTS.includes(verdict)) refuse("reconciliation verdict");
  return verdict;
}

function readLinks(links: FundingLinks, withReceipt: boolean): FundingLinks {
  if (!links || typeof links !== "object") refuse("links");
  const { accountId, reconciliationId } = links;
  const bound = { accountId: idOf(accountId, "accountId"), reconciliationId: idOf(reconciliationId, "reconciliationId") };
  if (!withReceipt) return bound;
  const { receiptId } = links;
  return receiptId === undefined ? bound : { ...bound, receiptId: idOf(receiptId, "receiptId") };
}

function readContext(context: OpenerContext, syntheticSource: boolean): OpenerContext {
  if (!context || typeof context !== "object") refuse("context");
  const { repository, at, synthetic } = context;
  if (synthetic !== undefined && synthetic !== true) refuse("synthetic");
  // Every mock is visibly labelled: a synthetic source never opens a case that reads as live.
  if (syntheticSource && synthetic !== true) refuse("a synthetic source needs a synthetic case");
  return synthetic ? { repository, at, synthetic } : { repository, at };
}

interface Opening {
  readonly rule: LaunchOpenerRule;
  readonly summary: string;
  readonly references: readonly ReferenceLink[];
  /** Reference kinds the rule links that the host could not supply. Named, never left out silently. */
  readonly unknown: readonly string[];
}

function openCase(context: OpenerContext, kind: LaunchSourceKind, launchId: string, stepId: string,
  accountId: string, decide: () => Opening | string): LaunchCaseOpening {
  const { repository, at, synthetic } = context;
  const subjectId = launchSourceKey(kind, launchId, stepId);
  const caseId = launchCaseIdFor(kind, launchId, stepId);
  const existing = (): Case | undefined => {
    const found = repository.get(caseId);
    if (found !== undefined && found.subjectId !== subjectId) refuse("case ID belongs to another source");
    return found;
  };
  const before = existing();
  if (before !== undefined) return { outcome: "existing", case: before };
  const decision = decide();
  if (typeof decision === "string") return { outcome: "none", reason: decision };
  const entry: CaseEntry = {
    ...(synthetic && { synthetic }),
    id: caseId + ":opened",
    caseId,
    actorId: accountId,
    role: "requester",
    at,
    type: "opened",
    category: "launch",
    subjectId,
    summary: decision.summary +
      (decision.unknown.length ? " Not linked (unknown): " + decision.unknown.join(", ") + "." : ""),
    financialImpact: "money-related",
    references: decision.references,
  };
  try {
    return { outcome: "opened", rule: decision.rule, case: repository.append(entry, 0) };
  } catch (error) {
    // Another writer may have opened the same step since the lookup: return its case.
    const raced = existing();
    if (raced !== undefined) return { outcome: "existing", case: raced };
    throw error;
  }
}

/** O-3: a launch funding step whose reconciliation is not observed `matched`. */
export function openLaunchFundingCase(context: OpenerContext,
  input: { readonly funding: LaunchFundingSource; readonly links: FundingLinks }): LaunchCaseOpening {
  if (!input || typeof input !== "object" || !input.funding || typeof input.funding !== "object") refuse("funding step");
  const { funding, links } = input;
  const { launchId, stepId, reconciliation, synthetic } = funding;
  idOf(launchId, "launchId");
  idOf(stepId, "stepId");
  if (synthetic !== undefined && synthetic !== true) refuse("synthetic");
  const reconciled = readReconciliation(reconciliation, launchId, stepId);
  const bound = readLinks(links, true);
  return openCase(readContext(context, synthetic === true), "launch-funding", launchId, stepId, bound.accountId, () => {
    if (reconciled === "matched") return "funding reconciliation observed matched";
    const references: ReferenceLink[] = [
      { kind: "project", id: launchId }, { kind: "reconciliation", id: bound.reconciliationId },
    ];
    if (bound.receiptId !== undefined) references.push({ kind: "receipt", id: bound.receiptId });
    return {
      rule: "O-3",
      summary: "O-3: uncertain launch funding; reconciliation " + reconciled + ".",
      references,
      unknown: bound.receiptId === undefined ? ["receipt"] : [],
    };
  });
}

/** O-4: a migration step that failed, whose outcome is unknown, whose action is paused or of unknown
 * availability while the step is open, or whose reconciliation is observed mismatched or unresolved. */
export function openMigrationStepCase(context: OpenerContext,
  input: { readonly step: MigrationStepSource; readonly links: LaunchLinks }): LaunchCaseOpening {
  if (!input || typeof input !== "object" || !input.step || typeof input.step !== "object") refuse("migration step");
  const { step, links } = input;
  const { launchId, stepId, journal, availability, reconciliation } = step;
  idOf(launchId, "launchId");
  idOf(stepId, "stepId");
  if (!Array.isArray(journal)) refuse("migration journal");
  let synthetic = false;
  const phases: MigrationPhase[] = [];
  const occurrences: string[] = [];
  for (const entry of journal) {
    if (!entry || typeof entry !== "object") refuse("migration journal entry");
    const { phase, node, receipt, synthetic: label } = entry;
    if (!PHASES.includes(phase)) refuse("migration phase");
    idOf(node, "migration node");
    if (label !== undefined && label !== true) refuse("synthetic");
    if (label === true) synthetic = true;
    let occurrence: string | undefined;
    if (receipt !== undefined) {
      if (!receipt || typeof receipt !== "object") refuse("migration receipt");
      occurrence = idOf(receipt.occurrence, "migration receipt occurrence");
    }
    if (node !== stepId) continue;
    phases.push(phase);
    if (occurrence !== undefined && !occurrences.includes(occurrence)) occurrences.push(occurrence);
  }
  if (!AVAILABILITIES.includes(availability)) refuse("availability");
  const reconciled = readReconciliation(reconciliation, launchId, stepId);
  const bound = readLinks(links, false);
  return openCase(readContext(context, synthetic), "migration-step", launchId, stepId, bound.accountId, () => {
    const last = phases[phases.length - 1];
    // The coordinator appends nothing to a node after its failure, and a recorded failure is never undone.
    const progress = phases.includes("failure") ? "failed"
      : last === "uncertain" ? "outcome unknown"
      : last === "close" || last === "graduate" ? "closed"
      : last === undefined ? "not started" : "in progress";
    // Availability gates only the next action, so it matters while the step is open.
    const blocked = (progress === "not started" || progress === "in progress") && availability !== "enabled";
    const described = "migration step " + progress +
      (blocked ? ", action " + (availability === "paused" ? "paused" : "availability unknown") : "") +
      "; reconciliation " + reconciled;
    if (progress !== "failed" && progress !== "outcome unknown" && !blocked &&
      reconciled !== "mismatched" && reconciled !== "unresolved") return described;
    const references: ReferenceLink[] = [
      { kind: "project", id: launchId }, { kind: "reconciliation", id: bound.reconciliationId },
    ];
    for (const occurrence of occurrences) references.push(signatureEvidence(occurrence));
    return { rule: "O-4", summary: "O-4: " + described + ".", references, unknown: occurrences.length ? [] : ["evidence"] };
  });
}
