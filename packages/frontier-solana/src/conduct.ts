import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";

export interface ConductRule {
  readonly id: string;
  readonly version: bigint;
  readonly surface: string;
  readonly trigger: { readonly predicateRef: string; readonly evidenceRequirementsRef: string };
  readonly action: "warn" | "review" | "block";
  readonly appealProcedureRef: string;
}
export interface ConductPolicy {
  readonly version: bigint;
  readonly digest: string;
  readonly rules: readonly ConductRule[];
}
export interface AppealRecord {
  readonly caseRef: string;
  readonly ruleId: string;
  readonly policyDigest: string;
  readonly version: bigint;
  readonly previousRecord: string | null;
  readonly independentReviewerRef: string;
  readonly reasonRef: string;
  readonly disposition: "pending" | "upheld" | "overturned";
}
export const controls = Object.freeze(["scheduled-opening", "native-fee-decay", "restricted-admission", "exclusive-relay"] as const);
export type Control = typeof controls[number];
export type PlannerOptions = Readonly<Partial<Record<Control, boolean>>>;

// No default parameters or native implementation until Q04 and G7/G8.
export function checkPlannerOptions(options: PlannerOptions = {}): void {
  for (const [name, value] of Object.entries(options)) {
    if (!controls.some(control => control === name) || value !== false) requireDecision(requireAssumption("DECISION-Q04-CONDUCT").question);
  }
}

const categories = Object.freeze({
  phishing: "phishing/wallet-draining links",
  impersonation: "impersonation/fake official announcements",
  promotion: "undisclosed paid promotion or fabricated performance claims",
  harassment: "threats, doxxing, targeted harassment",
  spam: "spam, coordinated raids, appeals abuse",
} as const);

export function publishedConductCategories() {
  requireAssumption("DECISION-Q04-CONDUCT");
  return categories;
}

interface ProposedAction {
  readonly decisionRef: string;
  readonly category: keyof typeof categories;
  readonly action: ConductRule["action"];
}

// Fixture refs represent previously admitted observations and their original
// sources. Copies of one original must retain its item and source references.
export interface ConductEvidence extends ProposedAction {
  readonly synthetic: true;
  readonly kind: "direct-conduct-observation";
  readonly itemRef: string;
  readonly sourceRef: string;
}

export interface ConductVerification extends ProposedAction {
  readonly synthetic: true;
  readonly itemRef: string;
  readonly reviewerRef: string;
}

function validRef(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim();
}

// Pure preview only. Verification records come from the simulated review
// ledger separately from evidence. A report cannot mark itself verified.
export function previewConductAction(proposed: ProposedAction, evidence: readonly ConductEvidence[],
  verifications: readonly ConductVerification[] = []) {
  const { profile } = requireAssumption("DECISION-Q04-CONDUCT");
  const { decisionRef, category, action } = proposed;
  if (!validRef(decisionRef) || !Object.hasOwn(categories, category)
    || !["warn", "review", "block"].includes(action)) return null;

  const matches = (row: ProposedAction) => row.decisionRef === decisionRef
    && row.category === category && row.action === action;
  const origins = new Map<string, string>();
  for (const row of evidence) {
    if (row?.synthetic !== true || row.kind !== "direct-conduct-observation" || !matches(row)
      || !validRef(row.itemRef) || !validRef(row.sourceRef)) continue;
    const previous = origins.get(row.itemRef);
    if (previous !== undefined && previous !== row.sourceRef) return null;
    origins.set(row.itemRef, row.sourceRef);
  }
  const verified = verifications.some(row => row?.synthetic === true && matches(row)
    && origins.has(row.itemRef) && validRef(row.reviewerRef) && row.reviewerRef !== origins.get(row.itemRef));
  if (!verified && new Set(origins.values()).size < 2) return null;
  return { synthetic: true as const, profile, decisionRef, category, action,
    appeal: { procedure: "ListingAppealModel" as const, decisionRef } };
}

export interface OpeningHypothesis {
  readonly version: bigint;
  readonly candidate: Control;
  readonly baseline: "public-flat-rpc";
  readonly scopeRef: string;
  readonly commonAssignmentRef: string;
  readonly thresholdRef: string | null;
}

// Test-fixture observations only. These describe whether the recorded plan
// satisfied a hypothetical prerequisite, without issuing a planner decision.
export interface FixturePlanEvidence {
  readonly synthetic: true;
  readonly slot: bigint | null;
  readonly publicFromSlot: bigint | null;
  readonly nativeAdmission: boolean | null;
  readonly scheduledFee: { readonly mint: string; readonly decimals: bigint; readonly units: bigint } | null;
  readonly feeCeiling: FixturePlanEvidence["scheduledFee"];
  readonly observedLane: "exclusive-relay" | "rpc" | "fanout" | null;
}
export class InvalidFeeEvidence extends TypeError {
  constructor(readonly field: string) {
    super("Invalid hypothetical fee evidence: " + field);
    this.name = "InvalidFeeEvidence";
  }
}
function validateFees(evidence: FixturePlanEvidence) {
  const fee = evidence.scheduledFee;
  const cap = evidence.feeCeiling;
  const maxUnits = 0xffffffffffffffffn;
  if (fee != null) {
    if (typeof fee.units !== "bigint" || fee.units < 0n || fee.units > maxUnits) throw new InvalidFeeEvidence("scheduledFee.units");
    if (typeof fee.decimals !== "bigint" || fee.decimals < 0n || fee.decimals > 255n) throw new InvalidFeeEvidence("scheduledFee.decimals");
  }
  if (cap != null) {
    if (typeof cap.units !== "bigint" || cap.units < 0n || cap.units > maxUnits) throw new InvalidFeeEvidence("feeCeiling.units");
    if (typeof cap.decimals !== "bigint" || cap.decimals < 0n || cap.decimals > 255n) throw new InvalidFeeEvidence("feeCeiling.decimals");
  }
}
export function replayPrerequisite(control: Control, evidence?: FixturePlanEvidence) {
  requireAssumption("DECISION-Q04-CONDUCT");
  if (evidence?.synthetic !== true) return "unknown";
  validateFees(evidence);
  let matched: boolean;
  switch (control) {
    case "scheduled-opening":
      if (typeof evidence.slot !== "bigint" || typeof evidence.publicFromSlot !== "bigint" || evidence.slot < 0n || evidence.publicFromSlot < 0n) return "unknown";
      matched = evidence.slot >= evidence.publicFromSlot;
      break;
    case "restricted-admission":
      if (typeof evidence.nativeAdmission !== "boolean") return "unknown";
      matched = evidence.nativeAdmission;
      break;
    case "native-fee-decay": {
      const fee = evidence.scheduledFee;
      const cap = evidence.feeCeiling;
      if (!fee || !cap || !fee.mint || fee.mint !== cap.mint || fee.decimals !== cap.decimals) return "unknown";
      matched = fee.units <= cap.units;
      break;
    }
    case "exclusive-relay":
      if (!["exclusive-relay", "rpc", "fanout"].includes(evidence.observedLane ?? "")) return "unknown";
      matched = evidence.observedLane === "exclusive-relay";
      break;
  }
  return matched ? "matches" : "would-hold";
}
