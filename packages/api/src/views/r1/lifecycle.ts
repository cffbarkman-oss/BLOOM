import type { LaunchpadAmount, LaunchpadEvidence, LaunchpadMode } from "../../launchpad.js";
import { launchpadEvidence } from "../../wire-launchpad.js";
import { array, choices, obj, str, union } from "../../wire-schema.js";
import { knownLabel, mapEvidence, mapSource, pending, pendingSchema, r1Envelope, r1EnvelopeSchema, r1SourceSchema,
  unavailable, unavailableEvidence, unavailableSchema, type R1Source } from "./common.js";
import { launchStages } from "./discovery.js";

const lifecycleStates = [...launchStages, "incomplete", "abandoned", "failed", "awaiting-reconciliation"] as const;
const reviewActions = ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"] as const;
export interface LifecycleSourceValue {
  readonly state: string;
  readonly step: {
    readonly stepId: string;
    readonly actualStage: LaunchpadEvidence<string>;
    readonly confirmation: LaunchpadEvidence<string>;
    readonly finality: LaunchpadEvidence<string>;
    readonly amountsSpent: LaunchpadEvidence<readonly LaunchpadAmount[]>;
    readonly unusedReserves: LaunchpadEvidence<readonly LaunchpadAmount[]>;
    readonly permittedNextActions: LaunchpadEvidence<readonly string[]>;
  };
}
export type LifecycleSource = R1Source<LifecycleSourceValue>;

function reviewObservation(source: LaunchpadEvidence<readonly string[]>) {
  if (source.state === "observed" && source.value.some(value => !(reviewActions as readonly string[]).includes(value))) {
    // Unknown action labels cannot be interpreted as permissions.
    return unavailableEvidence<readonly typeof reviewActions[number][]>(source);
  }
  return mapEvidence(source, actions => actions.map(action => action as typeof reviewActions[number]));
}

/** Recorded lifecycle and independently evidenced stage/confirmation/finality remain distinct. */
export function lifecycleSelection(value: LifecycleSourceValue) {
  return {
    state: lifecycleStates.find(state => state === value.state) ?? unavailable("unsupported lifecycle record label"),
    step: {
      stepId: value.step.stepId,
      actualStage: knownLabel(value.step.actualStage, launchStages),
      confirmation: knownLabel(value.step.confirmation, ["confirmed"]),
      finality: knownLabel(value.step.finality, ["finalized"]),
      // TODO(frontier: F4): spent and unused reserves require reconciled source/asset evidence.
      amountsSpent: pending("F4"), unusedReserves: pending("F4"),
      permittedNextActions: reviewObservation(value.step.permittedNextActions),
    },
  };
}
const e = launchpadEvidence;
export const lifecycleSelectionSchema = obj({
  state: union(choices(...lifecycleStates), unavailableSchema),
  step: obj({ stepId: str, actualStage: e(choices(...launchStages)), confirmation: e(choices("confirmed")),
    finality: e(choices("finalized")), amountsSpent: pendingSchema("F4"), unusedReserves: pendingSchema("F4"),
    permittedNextActions: e(array(choices(...reviewActions))) }),
});

export function buildLifecycle(mode: LaunchpadMode, source: LifecycleSource | null | undefined) {
  const lifecycle = mapSource(source, lifecycleSelection);
  return r1Envelope("R1-06", mode, "partial", {
    lifecycle,
    pathAndAttachments: unavailable("lifecycle reader lacks project attachments and path-specific rail"),
    timeline: unavailable("single stored step is not a complete timeline"),
    // TODO(frontier: F2): qualified provider final-fill and exact reserve/price witnesses.
    finalFill: pending("F2"), actualNetReserves: pending("F2"), graduationThreshold: pending("F2"),
    // TODO(frontier: F8): authoritative successor migration and liquidity evidence.
    migration: pending("F8"), successorPool: pending("F8"), netLiquidity: pending("F8"), dualParity: pending("F8"),
    // TODO(frontier: F7): verification of protection, control, tranche and pause.
    protection: pending("F7"), pause: pending("F7"),
    ownership: pending("F4"), transferReceipts: { sourceDebit: pending("F4"), inTransit: pending("F4"), destinationSpendability: pending("F4") },
    reconciliation: pending("F4"),
  }, lifecycle.synthetic);
}
export const lifecycleSchema = r1EnvelopeSchema("R1-06", obj({
  lifecycle: r1SourceSchema(lifecycleSelectionSchema), pathAndAttachments: unavailableSchema, timeline: unavailableSchema,
  finalFill: pendingSchema("F2"), actualNetReserves: pendingSchema("F2"), graduationThreshold: pendingSchema("F2"),
  migration: pendingSchema("F8"), successorPool: pendingSchema("F8"), netLiquidity: pendingSchema("F8"), dualParity: pendingSchema("F8"),
  protection: pendingSchema("F7"), pause: pendingSchema("F7"), ownership: pendingSchema("F4"),
  transferReceipts: obj({ sourceDebit: pendingSchema("F4"), inTransit: pendingSchema("F4"), destinationSpendability: pendingSchema("F4") }),
  reconciliation: pendingSchema("F4"),
}));
export type R1Lifecycle = ReturnType<typeof buildLifecycle>;
