/**
 * Freshness of one recorded bridge observation. It tells a recovery view what it may call current.
 *
 * A host reads a bridge transfer from time to time and records its observations. The timeline in @bark/lifecycle turns
 * them into a status. It does not check how old they are. `bridgeTransferFreshness` does, for one observation at a time:
 *
 *   missing   nothing is recorded.
 *   unknown   something is recorded, but its age cannot be relied on. `reason` tells why.
 *   stale     it was taken longer ago than the limit.
 *   fresh     it was taken within the limit. An age equal to the limit is still fresh.
 *
 *   const limits = { nowMs: Date.now(), maxAgeMs: 60_000 };
 *   const { state } = bridgeTransferFreshness(identity, observations.refund, limits);
 *
 * For the host:
 * - Only a fresh observation is current. Show any other one with its label, or not at all.
 * - A label is true at `nowMs`. An observation gets old without any news, so label it again on a timer.
 * - Label every observation that a status rests on. The status is current only while all of them are fresh, unless the
 *   timeline calls the transfer final. Age does not change a final transfer.
 * - The label tells when somebody looked, and not what they saw. Fresh does not mean delivered, refunded or safe. No
 *   label is a reason to send, cancel or claim again.
 * - An observation of another transfer is never fresh here. The provider, the order id and both chains have to match.
 *   The timeline compares the assets and the accounts.
 *
 * Pure: no network, clock, timer or stored data. The record can be decoded data, so every field is checked and read
 * once. A record that cannot be read never throws: it gives "unknown". Nothing here repeats its text.
 */

/** What tells one transfer from another. A `BridgeTransferIdentity` of @bark/lifecycle fits unchanged. */
export interface BridgeTransferNames {
  readonly provider: string;
  /** The order id of the provider. */
  readonly transferId: string;
  readonly sourceAsset: { readonly chain: string };
  readonly destinationAsset: { readonly chain: string };
}

/** What is read of one of the `BridgeObservations` of @bark/lifecycle. Pass it unchanged. */
export type RecordedBridgeObservation =
  | { readonly status: "unknown" | "unavailable" }
  | {
    readonly status: "observed";
    readonly value: { readonly transfer: BridgeTransferNames };
    /** ISO time with a zone. */
    readonly evidence: { readonly observedAt: string };
  };

export interface BridgeTransferFreshnessLimits {
  /** The wall clock in whole Unix milliseconds. */
  readonly nowMs: number;
  /** The highest age that is still fresh. There is no default. */
  readonly maxAgeMs: number;
}

/**
 * - not-known: the reader recorded that it does not know.
 * - unavailable: the read failed.
 * - malformed: this is no observation of a transfer.
 * - other-transfer: it belongs to another transfer.
 * - time-unknown: it does not say when it was taken.
 * - time-in-future: it says that it was taken after `nowMs`. One of the two clocks is wrong.
 * - clock-unknown: `nowMs` is no time.
 */
export type BridgeFreshnessUnknownReason =
  | "not-known" | "unavailable" | "malformed" | "other-transfer" | "time-unknown" | "time-in-future" | "clock-unknown";

/** Plain JSON data, frozen. Only a fresh or stale observation has an age. */
export type BridgeTransferFreshness =
  | {
    readonly state: "fresh" | "stale"; readonly reason: null;
    readonly observedAtMs: number; readonly ageMs: number; readonly maxAgeMs: number;
  }
  | {
    readonly state: "missing"; readonly reason: null;
    readonly observedAtMs: null; readonly ageMs: null; readonly maxAgeMs: number;
  }
  | {
    readonly state: "unknown"; readonly reason: BridgeFreshnessUnknownReason;
    readonly observedAtMs: null; readonly ageMs: null; readonly maxAgeMs: number;
  };

/** A date, a time and a zone. Without a zone, the zone of this machine would decide. */
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** A nested own data field. No getter runs, nothing is inherited, and a proxy that throws reads as missing. */
function own(value: unknown, ...path: readonly string[]): unknown {
  try {
    return path.reduce<unknown>((part, key) => {
      const field = typeof part === "object" && part !== null ? Object.getOwnPropertyDescriptor(part, key) : undefined;
      return field !== undefined && Object.hasOwn(field, "value") ? field.value : undefined;
    }, value);
  } catch {
    return undefined;
  }
}

/** An unset clock gives zero, so zero is no time. */
function isUnixMs(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

/** Null for anything that is not one exact moment. */
function momentOf(value: unknown): number | null {
  const [text, day] = (typeof value === "string" ? TIMESTAMP.exec(value) : null) ?? [];
  if (text === undefined || day === undefined) return null;
  const ms = Date.parse(text);
  // Date.parse takes 30 February for 2 March. That would make an old observation look younger.
  return isUnixMs(ms) && new Date(day).toISOString().startsWith(day) ? ms : null;
}

/** The names of a transfer, always in the same order. Null when one is absent. */
function namesOf(transfer: unknown): readonly string[] | null {
  const names = [
    own(transfer, "provider"), own(transfer, "transferId"),
    own(transfer, "sourceAsset", "chain"), own(transfer, "destinationAsset", "chain"),
  ];
  return names.every((name): name is string => typeof name === "string" && name !== "") ? names : null;
}

/**
 * Labels one observation of `transfer`, which is the transfer that the view shows. Pass null when nothing is recorded.
 *
 * Bad records and a bad clock are labelled. A transfer without its names is a TypeError, and a limit that is no whole
 * number of milliseconds is a RangeError, because no other transfer or limit can take their place.
 */
export function bridgeTransferFreshness(
  transfer: BridgeTransferNames,
  observation: RecordedBridgeObservation | null | undefined,
  limits: BridgeTransferFreshnessLimits,
): BridgeTransferFreshness {
  const { nowMs, maxAgeMs } = limits;
  const shown = namesOf(transfer);
  if (shown === null) throw new TypeError("transfer must name its provider, its order id and both chains");
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0) {
    throw new RangeError("maxAgeMs must be a nonnegative safe integer");
  }

  const noAge = { observedAtMs: null, ageMs: null, maxAgeMs } as const;
  const unknown = (reason: BridgeFreshnessUnknownReason): BridgeTransferFreshness =>
    Object.freeze({ state: "unknown", reason, ...noAge });

  if (observation === null || observation === undefined) {
    return Object.freeze({ state: "missing", reason: null, ...noAge });
  }
  const status = own(observation, "status");
  if (status === "unknown") return unknown("not-known");
  if (status === "unavailable") return unknown("unavailable");
  const seen = status === "observed" ? namesOf(own(observation, "value", "transfer")) : null;
  if (seen === null) return unknown("malformed");
  if (seen.some((name, at) => name !== shown[at])) return unknown("other-transfer");

  const observedAtMs = momentOf(own(observation, "evidence", "observedAt"));
  if (observedAtMs === null) return unknown("time-unknown");
  if (!isUnixMs(nowMs)) return unknown("clock-unknown");
  if (observedAtMs > nowMs) return unknown("time-in-future");
  const ageMs = nowMs - observedAtMs;
  return Object.freeze({ state: ageMs > maxAgeMs ? "stale" : "fresh", reason: null, observedAtMs, ageMs, maxAgeMs });
}
