/**
 * Event markers.
 *
 * A chart that shows only price hides the events that explain it. Bark knows four of them from its
 * own launch configuration, so they are derived rather than curated:
 *
 *   launch           - the moment trading opened
 *   fee-change       - every step of the decaying fee schedule
 *   reserve-release  - every staged unlock of reserved supply
 *   graduation       - when the curve completed
 *
 * Deriving them from the same config the launch was created with is the point: a marker cannot
 * disagree with the contract, because it is computed from it.
 *
 * Every input is checked before a marker is made. A time that is not a whole, nonnegative number of
 * Unix seconds, a share outside 0..10000 bps, a period count beyond the launch package's own bound,
 * an array with holes or a window that ends before it starts throws a named error. A corrupt marker
 * on a chart reads as a fact, and silently dropping one hides the corruption, so neither happens.
 *
 * Two more markers come from observed chain events instead: a buy or sell of the viewer, and a
 * graduation that a decoder verified. `buildTradeGraduationMarkers` makes both. An observed event can
 * be undone or be out of date, so each of these markers says how far its evidence reaches.
 */

import { MAX_SCHEDULE_PERIODS, type FeeSchedule, type FeeScheduleMode, type ReservedSupply } from "@bark/launch";
import type { LiveChartNetwork } from "./live-market-chart-session.js";

export type MarkerKind = "launch" | "graduation" | "fee-change" | "reserve-release";

export interface Marker {
  /** Unix seconds. */
  time: number;
  kind: MarkerKind;
  label: string;
  /** Optional value attached to the marker, in basis points (fee) or base units (reserve). */
  amount?: bigint;
}

/**
 * A trade of the viewer. It is private, so it is not a `MarkerKind`: the compiler then refuses it wherever a
 * public page takes `Marker[]`.
 */
export type OwnTradeMarkerKind = "buy" | "sell";

/**
 * How far the evidence for an observed event reaches.
 * finalized: the event cannot be undone any more.
 * provisional: confirmed a moment ago. A rollback can still undo it.
 * stale: confirmed, but nobody saw it become final in time, or the source was not read lately. It may be undone.
 * unknown: nobody knows the age of the source. Or a notice contradicts a finalized event.
 */
export type MarkerEvidence = "finalized" | "provisional" | "stale" | "unknown";

/** What the marker of an observed event says besides its time, kind and label. */
export interface ObservedMarker {
  /** The canonical event id. */
  readonly id: string;
  readonly network: LiveChartNetwork;
  readonly mint: string;
  readonly signature: string;
  readonly slot: number;
  readonly evidence: MarkerEvidence;
  /** Start of the bucket that holds the event, unix seconds. A candle of that bucket has the same `time`. */
  readonly candleTime: number;
  /** False when the chart has no candle for that bucket. Never move the marker to a neighbour then. */
  readonly hasCandle: boolean;
}

/** One confirmed marketplace trade of the viewer. The label repeats what is not certain or not known. */
export interface OwnTradeMarker extends ObservedMarker {
  /** Never for a shared page, a link preview or another viewer. */
  readonly audience: "private";
  /** Unix seconds from the block. */
  readonly time: number;
  readonly kind: OwnTradeMarkerKind;
  readonly label: string;
  /** Token base units. Null when unknown, never zero. */
  readonly amount: bigint | null;
}

/** The verified graduation of the chart's token. It is a public `Marker` too. */
export interface VerifiedGraduationMarker extends ObservedMarker, Readonly<Omit<Marker, "kind" | "amount">> {
  readonly audience: "public";
  readonly kind: "graduation";
  /** The pool where the token trades from then on. Null when unknown. */
  readonly pool: string | null;
}

const BPS = 10_000;

/** Every schedule mode, keyed so the compiler refuses a missing or an extra one. */
const SCHEDULE_MODES: Record<FeeScheduleMode, true> = { fixed: true, linear: true, exponential: true };

/** Accepts only a whole, nonnegative number of Unix seconds within the safe integer range. */
function assertUnixSeconds(value: unknown, what: string): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new RangeError(what + " must be a nonnegative safe integer of Unix seconds");
  }
}

/**
 * Refuses a value that is not an array, or an array with a hole. The scan stops at the first hole,
 * so a huge `length` over few entries costs at most one step per real entry.
 */
function assertDenseArray(value: unknown, what: string): asserts value is readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new TypeError(what + " must be an array");
  }
  for (let position = 0; position < value.length; position += 1) {
    if (!Object.hasOwn(value, position)) {
      throw new TypeError(what + " must not have holes: entry " + position + " is missing");
    }
  }
}

/**
 * One marker per fee period, starting at launch.
 *
 * A decaying schedule may state at most the launch package's `MAX_SCHEDULE_PERIODS` periods, the
 * same bound `validateLaunchConfig` applies, so every schedule a launch accepts can be charted and a
 * runaway count cannot hang the loop. The last marker time is checked in exact integer maths, so
 * every marker time is an exact safe integer.
 */
export function feeChangeMarkers(
  startTime: number,
  schedule: FeeSchedule,
  periodSeconds: number,
): Marker[] {
  assertUnixSeconds(startTime, "fee schedule start time");
  if (!Number.isSafeInteger(periodSeconds) || periodSeconds <= 0) {
    throw new RangeError("fee period length must be a positive safe integer of seconds");
  }
  if (typeof schedule !== "object" || schedule === null) {
    throw new TypeError("fee markers need a fee schedule");
  }
  const mode: unknown = schedule.mode;
  if (typeof mode !== "string" || !Object.hasOwn(SCHEDULE_MODES, mode)) {
    throw new RangeError("unknown fee schedule mode: it must be fixed, linear or exponential");
  }
  if (mode === "fixed") {
    return [];
  }
  const periods: unknown = schedule.periods;
  if (!Number.isSafeInteger(periods) || (periods as number) < 0 || (periods as number) > MAX_SCHEDULE_PERIODS) {
    throw new RangeError("fee schedule periods must be a whole number within 0.." + MAX_SCHEDULE_PERIODS);
  }
  const count = periods as number;
  if (BigInt(startTime) + BigInt(count) * BigInt(periodSeconds) > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError("the last fee period ends beyond the safe integer range of Unix seconds");
  }
  const markers: Marker[] = [];
  for (let period = 1; period <= count; period += 1) {
    markers.push({
      time: startTime + period * periodSeconds,
      kind: "fee-change",
      label: "fee period " + period,
    });
  }
  return markers;
}

/** One marker per staged reserve release. */
export function reserveMarkers(reserved: ReservedSupply): Marker[] {
  if (typeof reserved !== "object" || reserved === null) {
    throw new TypeError("reserve markers need a reserved supply");
  }
  const rounds: unknown = reserved.rounds;
  assertDenseArray(rounds, "reserve rounds");
  const markers: Marker[] = [];
  for (let index = 0; index < rounds.length; index += 1) {
    const round: unknown = rounds[index];
    const name = "reserve round " + (index + 1);
    if (typeof round !== "object" || round === null) {
      throw new TypeError(name + " must state when it opens and what it releases");
    }
    // Each field is read once, so the marker shows exactly the checked value.
    const { opensAt, shareBps } = round as { opensAt: unknown; shareBps: unknown };
    assertUnixSeconds(opensAt, name + " opening time");
    if (!Number.isSafeInteger(shareBps) || (shareBps as number) < 0 || (shareBps as number) > BPS) {
      throw new RangeError(name + " share must be a whole number within 0.." + BPS + " bps");
    }
    const bps = shareBps as number;
    markers.push({
      time: opensAt,
      kind: "reserve-release",
      label: name + " (" + (bps / 100).toFixed(2) + "%)",
      amount: BigInt(bps),
    });
  }
  return markers;
}

/** The launch marker, always present. */
export function launchMarker(startTime: number): Marker {
  assertUnixSeconds(startTime, "launch time");
  return { time: startTime, kind: "launch", label: "launch" };
}

/**
 * Sorts markers by time and drops ones outside the displayed window, both ends included. It takes
 * every kind of marker and keeps its type.
 *
 * The window must be finite, and it must not end before it starts. Every marker needs a finite
 * time, because a marker with a NaN time would otherwise vanish from every window silently.
 */
export function markersInWindow<M extends { readonly time: number }>(markers: readonly M[], from: number, to: number): M[] {
  assertDenseArray(markers, "markers");
  for (let position = 0; position < markers.length; position += 1) {
    const marker: unknown = markers[position];
    if (typeof marker !== "object" || marker === null || !Number.isFinite((marker as { time: unknown }).time)) {
      throw new TypeError("marker " + position + " must be an object with a finite time");
    }
  }
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    throw new RangeError("the marker window bounds must be finite numbers");
  }
  if (from > to) {
    throw new RangeError("the marker window starts after it ends");
  }
  return markers.filter((m) => m.time >= from && m.time <= to).sort((a, b) => a.time - b.time);
}
