// Synthetic-only reference of reconciliation.md §4.5 and §5a.4.
// This is a graph/guard abstraction after verification, not a witness verifier,
// execution permission, reservation store, or native/provider model.
export const operationalStages = [
  "draft", "validated", "funding", "published", "curve-trading",
  "graduation-pending", "migrating",
] as const;
export type OperationalStage = typeof operationalStages[number];
export const lifecycleStates = [
  ...operationalStages, "incomplete", "awaiting-reconciliation",
  "graduated", "direct-pool-created", "abandoned", "failed",
] as const;
export type LifecycleState = typeof lifecycleStates[number];
export const lifecycleEvents = [
  "validation-recorded", "funding-started", "publication-observed",
  "curve-trading-observed", "graduation-pending-observed", "migration-started",
  "graduation-observed", "direct-pool-observed", "incomplete-recorded",
  "reconciliation-required", "creator-departure-recorded", "failure-recorded",
] as const;
export type LifecycleEvent = typeof lifecycleEvents[number];
export type Path = "curve" | "direct";
export interface GraphInput {
  readonly state: LifecycleState;
  readonly event: string;
  readonly path: Path;
}

// Inversion of the §4.5 typed edge table: columns declare prior stages and
// destination. The 41 V1 rows are frozen; there are no V2 restoration rows.
interface Edge {
  readonly from: readonly LifecycleState[];
  readonly to: LifecycleState;
  readonly path?: Path;
  readonly proofs: readonly string[];
}
const holdable = [...operationalStages, "incomplete", "awaiting-reconciliation"] as const;
const edges: Readonly<Record<LifecycleEvent, Edge>> = {
  "validation-recorded": {
    from: ["draft"], to: "validated",
    proofs: ["project-validation", "bound-policy", "supply-authority-disclosure"],
  },
  "funding-started": {
    from: ["validated"], to: "funding",
    proofs: ["reviewed-funding", "bound-policy", "no-conflicts", "atomic-reservation", "path-funding-contract"],
  },
  "publication-observed": {
    from: ["funding"], to: "published", path: "curve",
    proofs: ["finalized-funding", "finalized-publication", "mint-ownership", "fixed-supply-allocation",
      "restricted-creator-authority", "required-receipts", "no-conflicts", "curve-publication-binding"],
  },
  "curve-trading-observed": {
    from: ["published"], to: "curve-trading", path: "curve",
    proofs: ["curve-config-binding", "curve-state-and-admission", "prior-finalized-closure"],
  },
  "graduation-pending-observed": {
    from: ["curve-trading"], to: "graduation-pending", path: "curve",
    proofs: ["threshold", "executed-final-fill", "net-reserves", "prior-finalized-closure"],
  },
  "migration-started": {
    from: ["graduation-pending"], to: "migrating", path: "curve",
    proofs: ["fresh-pre-migration-proof", "net-reserves", "executed-final-fill", "successor-protection",
      "no-principal-release", "bound-policy", "migration-window", "atomic-reservation", "no-conflicts"],
  },
  "graduation-observed": {
    from: ["migrating"], to: "graduated", path: "curve",
    proofs: ["bound-policy", "finalized-curve-history", "threshold", "executed-final-fill",
      "net-reserves", "successor-deposit-linkage", "finalized-migration-milestones",
      "required-receipts", "prefix-protection", "fresh-control", "no-conflicts", "journal-integrity"],
  },
  "direct-pool-observed": {
    from: ["funding"], to: "direct-pool-created", path: "direct",
    proofs: ["bound-policy", "finalized-funding", "finalized-deposit-linkage", "exact-deposits",
      "required-receipts", "current-control-and-protection", "fixed-supply-allocation",
      "restricted-creator-authority", "all-milestones", "no-conflicts", "journal-integrity"],
  },
  "incomplete-recorded": {
    from: [...operationalStages, "awaiting-reconciliation"], to: "incomplete",
    proofs: ["qualifying-interruption", "actual-stage-and-receipt-snapshot"],
  },
  "reconciliation-required": {
    from: ["validated", "funding", "published", "curve-trading", "graduation-pending", "migrating", "incomplete"],
    to: "awaiting-reconciliation", proofs: ["genuine-unresolved-or-conflict-or-journal-uncertainty"],
  },
  "creator-departure-recorded": {
    from: holdable, to: "abandoned",
    proofs: ["verified-explicit-departure", "actual-stage-and-receipt-snapshot"],
  },
  "failure-recorded": {
    from: holdable, to: "failed",
    proofs: ["verified-terminal-failure", "all-possible-effects-resolved",
      "actual-spent-residual-accounting", "restrictions-preserved"],
  },
};

const findEdge = (event: string): Edge | undefined =>
  Object.hasOwn(edges, event) ? edges[event as LifecycleEvent] : undefined;

export function lifecycleMembership(input: GraphInput): boolean {
  return findEdge(input.event)?.from.includes(input.state) === true;
}

// These are synthetic abstractions of proof groups, never accepted as
// production/client proof labels. Missing, unavailable, unqualified, stale,
// nonfinalized and contradicted are all ineligible for a positive guard.
export type ProofState =
  | "verified" | "unknown" | "unavailable" | "unqualified" | "stale"
  | "nonfinalized" | "contradicted";
export type Proofs = Readonly<Record<string, ProofState | undefined>>;
export interface LifecycleInput extends GraphInput {
  readonly synthetic: true;
  readonly anchor: OperationalStage | "unknown" | null;
  readonly proofs: Proofs;
}
const commonProofs = ["exact-scope", "predecessor-version"];
export function lifecycleProofGroups(event: string): readonly string[] {
  return [...commonProofs, ...(findEdge(event)?.proofs ?? [])];
}
export interface LifecycleDecision {
  readonly classification: "accepted-synthetic-observation" | "denied";
  readonly state: LifecycleState;
  readonly anchor: LifecycleInput["anchor"];
  readonly reasons: readonly string[];
  // Observations and hold/lifecycle labels never grant an effect or release
  // protected principal. Entry guards verify an already atomic reservation.
  readonly newEffect: "none";
  readonly principalRelease: "none";
}
function isOperational(stage: LifecycleState): stage is OperationalStage {
  return (operationalStages as readonly LifecycleState[]).includes(stage);
}
function inPath(state: LifecycleState, path: Path): boolean {
  return path === "curve" ? state !== "direct-pool-created" :
    !["published", "curve-trading", "graduation-pending", "migrating", "graduated"].includes(state);
}
function missing(proofs: Proofs, required: readonly string[]): string[] {
  return required.filter(name => proofs[name] !== "verified").map(name => `unproven:${name}`);
}
export function evaluateLifecycle(input: LifecycleInput): LifecycleDecision {
  const deny = (reasons: readonly string[]): LifecycleDecision => ({
    classification: "denied", state: input.state, anchor: input.anchor, reasons,
    newEffect: "none", principalRelease: "none",
  });
  if (input.synthetic !== true) return deny(["not-synthetic"]);
  if (input.path !== "curve" && input.path !== "direct") return deny(["wrong-path"]);
  const edge = findEdge(input.event);
  if (!edge || !edge.from.includes(input.state)) return deny(["not-member"]);
  if (!inPath(input.state, input.path) || (edge.path !== undefined && edge.path !== input.path)) {
    return deny(["wrong-path"]);
  }
  const outstanding = missing(input.proofs, lifecycleProofGroups(input.event));
  if (outstanding.length > 0) return deny(outstanding);
  const enteringHold = edge.to === "incomplete" || edge.to === "awaiting-reconciliation";
  // Only initial hold entry from an actual prior operational stage sets an
  // anchor. V1 nested holds preserve it and cannot restore any stage.
  const anchor = enteringHold && isOperational(input.state) ? input.state : input.anchor;
  return { classification: "accepted-synthetic-observation", state: edge.to,
    anchor, reasons: [], newEffect: "none", principalRelease: "none" };
}

// Independent admission candidate sheet, not the lifecycle graph. Any state
// not listed, including holds and terminal states, denies new launch work.
export const stepKinds = [
  "initial-funding", "funding-continuation", "publish-curve",
  "create-direct-pool-and-deposit", "ordinary-buy", "ordinary-sell",
  "final-fill", "migration-entry", "migration-continuation",
] as const;
export type StepKind = typeof stepKinds[number];
interface Candidate {
  readonly stage: OperationalStage;
  readonly path?: Path;
}
const candidates: Readonly<Record<StepKind, Candidate>> = {
  "initial-funding": { stage: "validated" },
  "funding-continuation": { stage: "funding" },
  "publish-curve": { stage: "funding", path: "curve" },
  "create-direct-pool-and-deposit": { stage: "funding", path: "direct" },
  "ordinary-buy": { stage: "curve-trading", path: "curve" },
  "ordinary-sell": { stage: "curve-trading", path: "curve" },
  "final-fill": { stage: "curve-trading", path: "curve" },
  "migration-entry": { stage: "graduation-pending", path: "curve" },
  "migration-continuation": { stage: "migrating", path: "curve" },
};
export const admissionProofGroups = [
  "exact-scope", "active-authority", "bound-policy", "journal-integrity",
  "no-conflicts", "fresh-consent", "exact-intent", "original-budget", "backing",
  "milestone-unused", "qualified-evidence", "release-gates", "step-specific-guard",
] as const;
export interface AdmissionInput {
  readonly synthetic: true;
  readonly state: LifecycleState;
  readonly path: Path;
  readonly step: string;
  readonly variant: "ordinary" | "retry" | "residual";
  readonly proofs: Proofs;
  readonly proposedAmount?: bigint | null;
  readonly residualAmount?: bigint | null;
}
export function evaluateAdmission(input: AdmissionInput): {
  readonly classification: "synthetic-candidate" | "denied";
  readonly reasons: readonly string[];
} {
  const deny = (reasons: readonly string[]) => ({ classification: "denied" as const, reasons });
  if (input.synthetic !== true) return deny(["not-synthetic"]);
  if (input.path !== "curve" && input.path !== "direct") return deny(["wrong-path"]);
  if (!Object.hasOwn(candidates, input.step)) return deny(["not-candidate"]);
  const candidate = candidates[input.step as StepKind];
  const pathFits = candidate.path === undefined || candidate.path === input.path;
  const ordinary = pathFits && input.state === candidate.stage;
  const retry = (input.step === "initial-funding" && input.state === "funding") ||
    (input.step === "migration-entry" && input.state === "migrating" && input.path === "curve");
  let required: readonly string[] = admissionProofGroups;
  switch (input.variant) {
    case "ordinary":
      if (!ordinary) return deny(["not-candidate"]);
      break;
    case "retry":
      if (!retry) return deny(["not-candidate"]);
      required = [...required, "conclusive-no-success", "recovery-review", "original-attempt-limit"];
      break;
    case "residual":
      if (!ordinary) return deny(["not-candidate"]);
      required = [...required, "distinct-residual-intent", "original-delivery-closed", "bound-predecessor"];
      if (typeof input.proposedAmount !== "bigint" || typeof input.residualAmount !== "bigint" ||
          input.residualAmount <= 0n || input.proposedAmount !== input.residualAmount) {
        return deny(["unproven:exact-residual"]);
      }
      break;
    default:
      return deny(["not-candidate"]);
  }
  const outstanding = missing(input.proofs, required);
  if (outstanding.length > 0) return deny(outstanding);
  return { classification: "synthetic-candidate", reasons: [] };
}
