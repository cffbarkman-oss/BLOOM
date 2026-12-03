import type { LifecycleEvent } from "./events.js";
import type { LifecycleState } from "./states.js";
import type { GuardName } from "./table.js";

export interface GuardContext {
  readonly state: LifecycleState;
  readonly event: LifecycleEvent;
}

/** There is deliberately no allow verdict in the scaffold. */
export interface GuardDenial {
  readonly allowed: false;
  readonly reason: string;
}

export function deny(reason: string): GuardDenial {
  return { allowed: false, reason };
}

export type LifecycleGuard = (context: GuardContext) => GuardDenial;

/** No evidence interpretation, effect permission, or policy implementation yet. */
export const GUARDS: Readonly<Record<GuardName, LifecycleGuard>> = Object.freeze({
  validateDraft: () => deny("TODO(frontier)"),
  beginFunding: () => deny("TODO(frontier)"),
  observePublication: () => deny("TODO(frontier)"),
  observeCurveTrading: () => deny("TODO(frontier)"),
  observeGraduationPending: () => deny("TODO(frontier)"),
  beginMigration: () => deny("TODO(frontier)"),
  observeGraduation: () => deny("TODO(frontier)"),
  observeDirectPool: () => deny("TODO(frontier)"),
  recordIncomplete: () => deny("TODO(frontier)"),
  requireReconciliation: () => deny("TODO(frontier)"),
  recordCreatorDeparture: () => deny("TODO(frontier)"),
  recordFailure: () => deny("TODO(frontier)"),
});
