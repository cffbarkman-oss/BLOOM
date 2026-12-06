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
export const controls = ["scheduled-opening", "native-fee-decay", "restricted-admission", "exclusive-relay"] as const;
export type Control = typeof controls[number];
export type PlannerOptions = Readonly<Partial<Record<Control, boolean>>>;

// No default parameters or native implementation until Q04 and G7/G8.
export function checkPlannerOptions(options: PlannerOptions = {}): void {
  for (const [name, value] of Object.entries(options)) {
    if (!controls.some(control => control === name) || value !== false) requireDecision(requireAssumption("DECISION-Q04-CONDUCT").question);
  }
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
