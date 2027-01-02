import type { LaunchpadMode } from "../../launchpad.js";
import { mode as modeSchema } from "../../wire-launchpad.js";
import { choices, literal, nullable, obj, query, type WireSchema } from "../../wire-schema.js";
export { pending, pendingSchema, unavailable, unavailableSchema } from "../r1/common.js";
export type { Pending, Unavailable } from "../r1/common.js";

export type R2Mode = LaunchpadMode;
export const R2_STATES = ["loading", "empty", "partial", "stale", "blocked", "error", "frontier-pending", "observed"] as const;
export type R2State = typeof R2_STATES[number];
export type R2Screen = `R2-0${1|2|3|4|5|6|7|8|9}` | "R2-10" | "R2-11";

export interface R2Envelope<S extends R2Screen, D> {
  readonly screen: S;
  readonly mode: LaunchpadMode;
  readonly synthetic: true;
  readonly state: R2State;
  readonly freshness: "not-established" | "stale";
  readonly action: "blocked";
  readonly data: D | null;
}

/** Presentation state is not eligibility or action authority. Only explicit stale evidence labels age. */
export function r2Envelope<S extends R2Screen, D>(
  screen: S, mode: LaunchpadMode, state: R2State, data: D | null,
): R2Envelope<S, D> {
  return { screen, mode, synthetic: true, state,
    freshness: state === "stale" ? "stale" : "not-established", action: "blocked", data };
}

export function r2EnvelopeSchema(screen: R2Screen, data: WireSchema, mode: WireSchema = modeSchema): WireSchema {
  return obj({ screen: literal(screen), mode, synthetic: literal(true), state: choices(...R2_STATES),
    freshness: choices("not-established", "stale"), action: literal("blocked"), data: nullable(data) });
}
export const r2ModeQuery = { mode: query(modeSchema, true) };

/** The one rule for an observation time in the R2 views. Sources report Unix seconds, often with
 * milliseconds as a fraction. A usable time comes back unchanged. Null means it is not one: not a
 * number, not finite, before the epoch, or past the safe-integer range. */
export function observedSeconds(value: unknown): number | null {
  return typeof value === "number" && value >= 0 && Number.isSafeInteger(Math.floor(value)) ? value : null;
}
/** The same rule for a wire field of whole seconds. Flooring never shows a time later than the source reported. */
export function wholeSeconds(value: unknown): number | null {
  const seconds = observedSeconds(value);
  return seconds === null ? null : Math.floor(seconds);
}
