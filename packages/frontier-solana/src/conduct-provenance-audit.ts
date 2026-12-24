import { OwnerDecisionPending, requireAssumption } from "@bark/frontier-gates/decisions";
import {
  checkPlannerOptions, previewConductAction, publishedConductCategories,
  type ConductEvidence, type ConductVerification, type PlannerOptions,
} from "./conduct.js";
import { validateReportProvenance, validateWindowProvenance, type researchReport } from "./measurement.js";

// Pure Q04/F11 audit over the existing fences, for the synthetic research profiles only.
// It previews nothing the conduct module refuses, and it echoes only checked values.
// Missing corroboration withholds a preview. Broken input refuses the whole audit.
// Proposal values are copied by one read before any check. Caller arrays are never sorted.

type Proposed = Parameters<typeof previewConductAction>[0];
type Category = Proposed["category"];
type Report = ReturnType<typeof researchReport>;

export interface ConductProposalCase {
  readonly proposed: Proposed;
  readonly evidence: readonly ConductEvidence[];
  readonly verifications?: readonly ConductVerification[];
  // Only this audit assigns a status. A case that claims one, even a known one, is invalid.
  readonly status?: never;
}

export const proposalOrders = Object.freeze(["input", "canonical"] as const);
export type ProposalOrder = typeof proposalOrders[number];

export interface ConductProvenanceAuditInput {
  readonly plannerOptions?: PlannerOptions;
  readonly proposals: readonly ConductProposalCase[];
  readonly report: Report;
  // "input" (the default) keeps row i for case i. "canonical" orders rows by content alone.
  // Any permutation of the same cases then gives a deeply equal summary, indexes included.
  readonly order?: ProposalOrder;
}

export const proposalStatuses = Object.freeze([
  "previewed", "withheld", "invalid-proposal", "unpublished-category", "conflicting-decision",
] as const);
export type ProposalStatus = typeof proposalStatuses[number];

const actions = ["warn", "review", "block"] as const;
const proposedFields = ["decisionRef", "category", "action"] as const;
const evidenceFields = ["synthetic", "kind", ...proposedFields, "itemRef", "sourceRef"] as const;
const verificationFields = ["synthetic", ...proposedFields, "itemRef", "reviewerRef"] as const;

function isRef(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim();
}

// Copies the named own fields, reading each once. An inherited value never counts as given.
// A getter cannot answer the check and the echo differently.
function ownFields<K extends string>(value: unknown, names: readonly K[]) {
  if (typeof value !== "object" || value === null) return null;
  return Object.fromEntries(names.map(name =>
    [name, Object.hasOwn(value, name) ? (value as Record<K, unknown>)[name] : undefined])) as Record<K, unknown>;
}

// Walks own entries by length. A hole stays a row, and no prototype can fill it.
// A replaced map or iterator cannot drop a row.
function listOf(value: unknown) {
  return Array.isArray(value) ? Array.from({ length: value.length }, (_, at) =>
    Object.hasOwn(value, at) ? value[at] as unknown : undefined) : null;
}

// Evidence can contradict a case as well as support it, so a lost row could admit one.
// Copies what previewConductAction would read, reading each value once. The result is empty
// when the list or a row shows a value it does not own. An empty result withholds the case.
function readEvidence(list: readonly unknown[]) {
  let owned = list[Symbol.iterator] === Array.prototype[Symbol.iterator];
  const read = (holder: unknown, key: PropertyKey) => {
    const value = (holder as Record<PropertyKey, unknown> | null | undefined)?.[key];
    if (value !== undefined && !Object.hasOwn(holder as object, key)) owned = false;
    return value;
  };
  const rows = Array.from({ length: list.length }, (_, at) => {
    const row = read(list, at);
    return Object.fromEntries(evidenceFields.map(name => [name, read(row, name)]));
  });
  return owned ? rows : [];
}

// checkPlannerOptions refuses through OwnerDecisionPending. Any other error is not a verdict.
function refuses(options: PlannerOptions) {
  try {
    checkPlannerOptions(options);
    return false;
  } catch (error) {
    if (error instanceof OwnerDecisionPending) return true;
    throw error;
  }
}

// checkPlannerOptions sees own enumerable string entries only, at the moment it reads them.
// An enabled control that is inherited, hidden, behind a getter, under a symbol or inside a
// Map would pass it unseen, so only a plain record of fixed values is audited.
function isPlainRecord(value: object) {
  const prototype: unknown = Object.getPrototypeOf(value);
  return (prototype === null || prototype === Object.prototype) && Reflect.ownKeys(value).every(key => {
    const own = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === "string" && own?.enumerable === true && "value" in own;
  });
}

function plannerSummary(options: unknown) {
  const given = options === undefined ? {} : options;
  if (typeof given !== "object" || given === null || !isPlainRecord(given)) {
    return { status: "malformed" as const, refused: Object.freeze([] as string[]) };
  }
  // Probe each option alone, so the summary names every refused control.
  const refused = Object.entries(given).filter(([name, value]) => refuses({ [name]: value } as PlannerOptions))
    .map(([name]) => name).sort();
  const status = refused.length === 0 && !refuses(given as PlannerOptions) ? "disabled" as const : "refused" as const;
  return { status, refused: Object.freeze(refused) };
}

// Copies one case, or returns null when it is malformed or claims a status of its own.
// Only the container shape and the two refs checked by previewConductAction are judged here.
function readCase(row: unknown) {
  const given = ownFields(row, ["proposed", "evidence", "verifications", "status"]);
  const proposed = ownFields(given?.proposed, [...proposedFields, "status"]);
  if (given === null || proposed === null || given.status !== undefined || proposed.status !== undefined) return null;
  const { decisionRef, category, action } = proposed as unknown as Proposed;
  const evidence = Array.isArray(given.evidence) ? readEvidence(given.evidence) : null;
  const verifications = given.verifications === undefined ? [] : listOf(given.verifications);
  if (!isRef(decisionRef) || !actions.includes(action) || evidence === null || verifications === null) return null;
  return {
    proposed: { decisionRef, category, action },
    evidence: evidence as unknown as ConductEvidence[],
    verifications: verifications.map(entry => ownFields(entry, verificationFields)) as unknown as ConductVerification[],
  };
}

// The checked value, or null for a failed check. Any TypeError from a provenance check is a
// failed check. Other errors propagate.
function checked<T>(check: () => T) {
  try {
    return check();
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}

function proposalRow(status: ProposalStatus, proposed: Proposed | null,
  label: string | null, preview: ReturnType<typeof previewConductAction>) {
  return {
    status,
    decisionRef: proposed?.decisionRef ?? null,
    category: label === null ? null : proposed!.category,
    action: proposed?.action ?? null,
    label,
    preview: preview === null ? null : Object.freeze({ ...preview, appeal: Object.freeze({ ...preview.appeal }) }),
  };
}
type ProposalRow = ReturnType<typeof proposalRow>;

// Compares code units, never a locale, with nulls last. Label and preview follow from these
// four fields, so rows that tie here are equal and no tie can expose the input order.
function byContent(a: ProposalRow, b: ProposalRow) {
  for (const field of [...proposedFields, "status"] as const) {
    const [left, right] = [a[field], b[field]];
    if (left === right) continue;
    if (left === null || right === null) return left === null ? 1 : -1;
    return left < right ? -1 : 1;
  }
  return 0;
}

export function summarizeConductProvenanceAudit(input: ConductProvenanceAuditInput) {
  const { id, profile } = requireAssumption("DECISION-Q04-CONDUCT");
  const { plannerOptions, proposals: given, report, order = "input" } = input ?? {};
  const cases = listOf(given)?.map(readCase);
  if (cases === undefined || !proposalOrders.includes(order)) throw new TypeError("Invalid conduct provenance audit input");
  const published = publishedConductCategories();
  const planner = Object.freeze(plannerSummary(plannerOptions));

  const isPublished = (category: unknown): category is Category =>
    typeof category === "string" && Object.hasOwn(published, category);
  // One decision reference names one category and one action. A second reading refuses both.
  const contested = (proposed: Proposed) => cases.some(other => other !== null
    && other.proposed.decisionRef === proposed.decisionRef
    && (other.proposed.category !== proposed.category || other.proposed.action !== proposed.action));

  const judged = cases.map(row => {
    if (row === null) return proposalRow("invalid-proposal", null, null, null);
    const { proposed, evidence, verifications } = row;
    if (!isPublished(proposed.category)) return proposalRow("unpublished-category", proposed, null, null);
    const label = published[proposed.category];
    if (contested(proposed)) return proposalRow("conflicting-decision", proposed, label, null);
    const preview = previewConductAction(proposed, evidence, verifications);
    return proposalRow(preview === null ? "withheld" : "previewed", proposed, label, preview);
  });
  if (order === "canonical") judged.sort(byContent);
  const proposals = Object.freeze(judged.map((row, index) => Object.freeze({ index, ...row })));

  const counts = Object.freeze(Object.fromEntries(proposalStatuses.map(status =>
    [status, proposals.filter(row => row.status === status).length])) as Record<ProposalStatus, number>);

  // The echoed profile is read once and checked as read, so it is never an unchecked value.
  const reportProfile = checked(() => {
    validateReportProvenance(report as Report);
    const { profile: claimed, window } = report as Report;
    validateWindowProvenance(window, claimed);
    return claimed;
  });
  // The window must carry this audit's own profile, not just its report's profile.
  const windowValid = checked(() => {
    validateWindowProvenance(report?.window as Report["window"], profile);
    return true;
  }) !== null;
  const provenance = Object.freeze({
    report: reportProfile === null ? "invalid" as const : "valid" as const,
    window: windowValid ? "valid" as const : "invalid" as const,
    reportProfile,
  });

  const consistent = planner.status === "disabled" && reportProfile !== null && windowValid
    && proposals.every(row => row.status === "previewed" || row.status === "withheld");
  return Object.freeze({
    synthetic: true as const, assumption: id, profile,
    verdict: consistent ? "consistent" as const : "refused" as const,
    planner,
    categories: Object.freeze(Object.keys(published) as Category[]),
    proposals, counts, provenance,
  });
}
