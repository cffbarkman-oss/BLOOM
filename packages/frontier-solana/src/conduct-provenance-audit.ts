import { OwnerDecisionPending, requireAssumption } from "@bark/frontier-gates/decisions";
import {
  checkPlannerOptions, previewConductAction, publishedConductCategories,
  type ConductEvidence, type ConductVerification, type PlannerOptions,
} from "./conduct.js";
import { validateReportProvenance, validateWindowProvenance, type researchReport } from "./measurement.js";

// Pure Q04/F11 audit over the existing fences, for the synthetic research profiles only.
// It previews nothing the conduct module refuses, and it echoes only checked values.
// Missing corroboration withholds a preview. Broken input refuses the whole audit.

type Proposed = Parameters<typeof previewConductAction>[0];
type Category = Proposed["category"];
type Report = ReturnType<typeof researchReport>;

export interface ConductProposalCase {
  readonly proposed: Proposed;
  readonly evidence: readonly ConductEvidence[];
  readonly verifications?: readonly ConductVerification[];
}

export interface ConductProvenanceAuditInput {
  readonly plannerOptions?: PlannerOptions;
  readonly proposals: readonly ConductProposalCase[];
  readonly report: Report;
}

export const proposalStatuses = Object.freeze([
  "previewed", "withheld", "invalid-proposal", "unpublished-category", "conflicting-decision",
] as const);
export type ProposalStatus = typeof proposalStatuses[number];

const actions = ["warn", "review", "block"] as const;

function isRef(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim();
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

function plannerSummary(options: unknown) {
  const given = options === undefined ? {} : options;
  if (typeof given !== "object" || given === null || Array.isArray(given)) {
    return { status: "malformed" as const, refused: Object.freeze([] as string[]) };
  }
  // Probe each option alone, so the summary names every refused control.
  const refused = Object.entries(given).filter(([name, value]) => refuses({ [name]: value } as PlannerOptions))
    .map(([name]) => name).sort();
  const status = refused.length === 0 && !refuses(given as PlannerOptions) ? "disabled" as const : "refused" as const;
  return { status, refused: Object.freeze(refused) };
}

// Only the container shape and the two refs checked by previewConductAction are read here.
function shapeOk(row: unknown): row is ConductProposalCase {
  if (typeof row !== "object" || row === null) return false;
  const { proposed, evidence, verifications } = row as ConductProposalCase;
  return typeof proposed === "object" && proposed !== null && isRef(proposed.decisionRef)
    && actions.includes(proposed.action) && Array.isArray(evidence)
    && (verifications === undefined || Array.isArray(verifications));
}

// Any TypeError from a provenance check is a failed check. Other errors propagate.
function holds(check: () => void) {
  try {
    check();
    return true;
  } catch (error) {
    if (error instanceof TypeError) return false;
    throw error;
  }
}

function proposalSummary(index: number, status: ProposalStatus, proposed: Proposed | null,
  label: string | null, preview: ReturnType<typeof previewConductAction>) {
  return Object.freeze({
    index, status,
    decisionRef: proposed?.decisionRef ?? null,
    category: label === null ? null : proposed!.category,
    action: proposed?.action ?? null,
    label,
    preview: preview === null ? null : Object.freeze({ ...preview, appeal: Object.freeze({ ...preview.appeal }) }),
  });
}

export function summarizeConductProvenanceAudit(input: ConductProvenanceAuditInput) {
  const { id, profile } = requireAssumption("DECISION-Q04-CONDUCT");
  if (typeof input !== "object" || input === null || !Array.isArray(input.proposals)) {
    throw new TypeError("Invalid conduct provenance audit input");
  }
  const published = publishedConductCategories();
  const planner = Object.freeze(plannerSummary(input.plannerOptions));

  const shaped = input.proposals.map(row => shapeOk(row) ? row.proposed : null);
  const isPublished = (category: unknown): category is Category =>
    typeof category === "string" && Object.hasOwn(published, category);
  // One decision reference names one category and one action. A second reading refuses both.
  const contested = (index: number, proposed: Proposed) => shaped.some((other, at) => at !== index && other !== null
    && other.decisionRef === proposed.decisionRef && (other.category !== proposed.category || other.action !== proposed.action));

  const proposals = Object.freeze(input.proposals.map((row, index) => {
    const proposed = shaped[index];
    if (proposed === null) return proposalSummary(index, "invalid-proposal", null, null, null);
    if (!isPublished(proposed.category)) return proposalSummary(index, "unpublished-category", proposed, null, null);
    const label = published[proposed.category];
    if (contested(index, proposed)) return proposalSummary(index, "conflicting-decision", proposed, label, null);
    const preview = previewConductAction(proposed, row.evidence, row.verifications ?? []);
    return proposalSummary(index, preview === null ? "withheld" : "previewed", proposed, label, preview);
  }));

  const counts = Object.freeze(Object.fromEntries(proposalStatuses.map(status =>
    [status, proposals.filter(row => row.status === status).length])) as Record<ProposalStatus, number>);

  const report = input.report as Report | null | undefined;
  const reportValid = holds(() => validateReportProvenance(report as Report));
  // The window must carry this audit's own profile, not just its report's profile.
  const windowValid = holds(() => validateWindowProvenance(report?.window as Report["window"], profile));
  const provenance = Object.freeze({
    report: reportValid ? "valid" as const : "invalid" as const,
    window: windowValid ? "valid" as const : "invalid" as const,
    reportProfile: reportValid ? report!.profile : null,
  });

  const consistent = planner.status === "disabled" && reportValid && windowValid
    && proposals.every(row => row.status === "previewed" || row.status === "withheld");
  return Object.freeze({
    synthetic: true as const, assumption: id, profile,
    verdict: consistent ? "consistent" as const : "refused" as const,
    planner,
    categories: Object.freeze(Object.keys(published) as Category[]),
    proposals, counts, provenance,
  });
}
