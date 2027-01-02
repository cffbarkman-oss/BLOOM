import { elements } from "./codec.js";
import type { EvidencePurpose, LifecycleEvent, LifecycleEventType } from "./events.js";
import { LIFECYCLE_EVENT_TYPES } from "./events.js";
import { GUARDS, deny } from "./guards.js";
import type { GuardDenial } from "./guards.js";
import type { LifecycleState } from "./states.js";
import { LIFECYCLE_STATES, TERMINAL_STATES } from "./states.js";
import { TRANSITION_TABLE } from "./table.js";
import type { LifecycleTransition } from "./table.js";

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

/**
 * Separate fail-closed gate. Does not apply a transition. A missing event is an illegal transition.
 * The denial is deliberately coarse. explainTransition tells the causes apart.
 */
export function evaluateTransitionGuard(state: LifecycleState, event: LifecycleEvent): GuardDenial {
  const row = lookup(state, event);
  if (row === undefined) return deny("illegal transition");
  return GUARDS[row.guard]({ state, event });
}

/**
 * Why a transition is refused. No value means "allowed", because no guard can allow anything yet.
 * - missing-input: no state, no event, or a required evidence label is absent.
 * - unrecognized-input: a state or an event type was supplied, but no catalogue lists it.
 * - denied-transition: both are known and the graph has no such edge. More evidence cannot change that.
 * - guard-denied: the edge exists and every label is there, and its guard still refuses.
 */
export type TransitionRefusal = "missing-input" | "unrecognized-input" | "denied-transition" | "guard-denied";

export type TransitionInput = "state" | "event" | "event-type";

export interface TransitionExplanation extends GuardDenial {
  readonly refusal: TransitionRefusal;
  /** What was not supplied. A label that is present is still no proof. */
  readonly missing: readonly (TransitionInput | EvidencePurpose)[];
}

function absent(value: unknown): boolean {
  return value === undefined || value === null;
}

/** The required labels that no evidence reference carries. */
function missingLabels(row: LifecycleTransition, references: unknown): EvidencePurpose[] {
  const supplied = (elements(references) ?? []).map(entry => (entry as { purpose?: unknown } | null | undefined)?.purpose);
  return row.evidenceRequirement.filter(purpose => !supplied.includes(purpose));
}

/** Both names are known and no row joins them. Only catalogue names appear in the text. */
function denial(state: LifecycleState, type: LifecycleEventType): string {
  const rows: readonly LifecycleTransition[] = TRANSITION_TABLE.filter(row => row.event === type);
  if (rows.some(row => row.to === state)) return type + " repeats, the launch is already " + state;
  if ((TERMINAL_STATES as readonly LifecycleState[]).includes(state)) return state + " is terminal, so " + type + " cannot follow";
  return type + " starts from " + rows.map(row => row.from).join(" or ") + ", not from " + state;
}

/**
 * The same refusal as evaluateTransitionGuard, with its cause. It interprets no evidence and grants nothing.
 * Caller text is never quoted.
 */
export function explainTransition(
  state: LifecycleState | null | undefined, event: LifecycleEvent | null | undefined,
): TransitionExplanation {
  const explain = (refusal: TransitionRefusal, reason: string, missing: TransitionExplanation["missing"] = []) =>
    ({ ...deny(reason), refusal, missing });
  const without = (missing: TransitionExplanation["missing"]) =>
    explain("missing-input", "missing input: " + missing.join(", "), missing);

  const type: unknown = event?.type; // Read once: an accessor could answer differently next time.
  const inputs: TransitionInput[] = [];
  if (absent(state)) inputs.push("state");
  if (absent(event)) inputs.push("event");
  else if (absent(type)) inputs.push("event-type");
  if (inputs.length > 0) return without(inputs);

  const from = LIFECYCLE_STATES.find(known => known === state);
  const known = LIFECYCLE_EVENT_TYPES.find(candidate => candidate === type);
  if (from === undefined) return explain("unrecognized-input", "the state is not a known lifecycle state");
  if (known === undefined) return explain("unrecognized-input", "the event type is not a known lifecycle event type");

  const row = lookup(from, known);
  if (row === undefined) return explain("denied-transition", "denied transition: " + denial(from, known));
  const labels = missingLabels(row, event?.evidenceRefs);
  if (labels.length > 0) return without(labels);
  const verdict = GUARDS[row.guard]({ state: from, event: event as LifecycleEvent });
  return explain("guard-denied", row.guard + " denied: " + verdict.reason);
}
