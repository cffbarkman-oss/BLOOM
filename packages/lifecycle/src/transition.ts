import type { LifecycleEvent, LifecycleEventType } from "./events.js";
import { GUARDS, deny } from "./guards.js";
import type { GuardDenial } from "./guards.js";
import type { LifecycleState } from "./states.js";
import { TRANSITION_TABLE } from "./table.js";

/** Untyped callers can pass no event at all. It has no type, and no row matches that. */
function lookup(state: LifecycleState, event: LifecycleEventType | Pick<LifecycleEvent, "type"> | null | undefined) {
  const type = typeof event === "string" ? event : event?.type;
  return TRANSITION_TABLE.find(row => row.from === state && row.event === type);
}

/** Graph membership ONLY; true does not authorize a transition or effect. A missing event is never a member. */
export function canTransition(
  state: LifecycleState, event: LifecycleEventType | Pick<LifecycleEvent, "type">,
): boolean {
  return lookup(state, event) !== undefined;
}

/** Separate fail-closed gate. Does not apply a transition. A missing event is an illegal transition. */
export function evaluateTransitionGuard(state: LifecycleState, event: LifecycleEvent): GuardDenial {
  const row = lookup(state, event);
  if (row === undefined) return deny("illegal transition");
  return GUARDS[row.guard]({ state, event });
}
