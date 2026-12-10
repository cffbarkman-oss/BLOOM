/** Explicit empty evidence is not an unavailable observation. Consumers must
 * handle all three outcomes before converting a measurement into a label. */
export type UnavailableReason = "provider-failure" | "timeout" | "malformed-response" | "mismatch";

export type Observation<T> =
  | { status: "observed"; value: T }
  | { status: "empty"; value: T }
  | { status: "unavailable"; reason: UnavailableReason };
