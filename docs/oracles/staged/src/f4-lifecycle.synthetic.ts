// Hand-entered V1 membership truth sheet from reconciliation.md §4.5,
// §5a.4. Independent of the reference evaluator's event-oriented edge sheet.
// Restoration events/rows (V2) and native/provider evidence are out of scope.
import type { GraphInput, LifecycleEvent, LifecycleState, Path } from "./f4-lifecycle.js";

const states: readonly LifecycleState[] = [
  "draft", "validated", "funding", "published", "curve-trading", "graduation-pending",
  "migrating", "incomplete", "awaiting-reconciliation", "graduated", "direct-pool-created", "abandoned", "failed",
];
const columns: readonly LifecycleEvent[] = [
  "validation-recorded", "funding-started", "publication-observed", "curve-trading-observed",
  "graduation-pending-observed", "migration-started", "graduation-observed", "direct-pool-observed",
  "incomplete-recorded", "reconciliation-required", "creator-departure-recorded", "failure-recorded",
];
// Positive cells listed explicitly as event → target for each preceding stage.
const truth: Readonly<Record<LifecycleState, Partial<Record<LifecycleEvent, LifecycleState>>>> = {
  draft: {
    "validation-recorded": "validated", "incomplete-recorded": "incomplete",
    "creator-departure-recorded": "abandoned", "failure-recorded": "failed",
  },
  validated: {
    "funding-started": "funding", "incomplete-recorded": "incomplete",
    "reconciliation-required": "awaiting-reconciliation", "creator-departure-recorded": "abandoned", "failure-recorded": "failed",
  },
  funding: {
    "publication-observed": "published", "direct-pool-observed": "direct-pool-created", "incomplete-recorded": "incomplete",
    "reconciliation-required": "awaiting-reconciliation", "creator-departure-recorded": "abandoned", "failure-recorded": "failed",
  },
  published: {
    "curve-trading-observed": "curve-trading", "incomplete-recorded": "incomplete",
    "reconciliation-required": "awaiting-reconciliation", "creator-departure-recorded": "abandoned", "failure-recorded": "failed",
  },
  "curve-trading": {
    "graduation-pending-observed": "graduation-pending", "incomplete-recorded": "incomplete",
    "reconciliation-required": "awaiting-reconciliation", "creator-departure-recorded": "abandoned", "failure-recorded": "failed",
  },
  "graduation-pending": {
    "migration-started": "migrating", "incomplete-recorded": "incomplete",
    "reconciliation-required": "awaiting-reconciliation", "creator-departure-recorded": "abandoned", "failure-recorded": "failed",
  },
  migrating: {
    "graduation-observed": "graduated", "incomplete-recorded": "incomplete",
    "reconciliation-required": "awaiting-reconciliation", "creator-departure-recorded": "abandoned", "failure-recorded": "failed",
  },
  incomplete: {
    "reconciliation-required": "awaiting-reconciliation", "creator-departure-recorded": "abandoned", "failure-recorded": "failed",
  },
  "awaiting-reconciliation": {
    "incomplete-recorded": "incomplete", "creator-departure-recorded": "abandoned", "failure-recorded": "failed",
  },
  graduated: {},
  "direct-pool-created": {},
  abandoned: {},
  failed: {},
};

export interface LifecycleGraphVector {
  readonly id: string;
  readonly synthetic: true;
  readonly input: GraphInput;
  readonly expected: boolean;
  readonly expectedDestination: LifecycleState | null;
}
const paths: readonly Path[] = ["curve", "direct"];
export const f4LifecycleVectors: readonly LifecycleGraphVector[] = states.flatMap(state =>
  columns.flatMap(event => paths.map(path => ({
    id: `f4.lifecycle.${path}.${state}.${event}`,
    synthetic: true as const, input: { state, event, path },
    expected: Object.hasOwn(truth[state], event),
    expectedDestination: truth[state][event] ?? null,
  }))));
