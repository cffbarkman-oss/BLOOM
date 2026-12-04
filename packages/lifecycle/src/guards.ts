import { frontierDeny } from "@bark/frontier";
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
  validateDraft: () => frontierDeny("F4"), // TODO(frontier: F4) Q01
  beginFunding: () => frontierDeny("F4"), // TODO(frontier: F4) Q01
  observePublication: () => frontierDeny("F4"), // TODO(frontier: F4) Q01
  observeCurveTrading: () => frontierDeny("F4"), // TODO(frontier: F4) Q01
  observeGraduationPending: () => frontierDeny("F4"), // TODO(frontier: F4) Q01
  beginMigration: () => frontierDeny("F4"), // TODO(frontier: F4) Q01
  observeGraduation: () => frontierDeny("F4"), // TODO(frontier: F4) Q01
  observeDirectPool: () => frontierDeny("F4"), // TODO(frontier: F4) Q01
  recordIncomplete: () => frontierDeny("F4"), // TODO(frontier: F4) Q01
  requireReconciliation: () => frontierDeny("F4"), // TODO(frontier: F4) Q01
  recordCreatorDeparture: () => frontierDeny("F4"), // TODO(frontier: F4) Q01
  recordFailure: () => frontierDeny("F4"), // TODO(frontier: F4) Q01
});
