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
 */

import type { FeeSchedule, ReservedSupply } from "@bark/launch";

export type MarkerKind = "launch" | "graduation" | "fee-change" | "reserve-release";

export interface Marker {
  /** Unix seconds. */
  time: number;
  kind: MarkerKind;
  label: string;
  /** Optional value attached to the marker, in basis points (fee) or base units (reserve). */
  amount?: bigint;
}

/** One marker per fee period, starting at launch. */
export function feeChangeMarkers(
  startTime: number,
  schedule: FeeSchedule,
  periodSeconds: number,
): Marker[] {
  if (schedule.mode === "fixed") {
    return [];
  }
  const markers: Marker[] = [];
  for (let period = 1; period <= schedule.periods; period += 1) {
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
  return reserved.rounds.map((round, index) => ({
    time: round.opensAt,
    kind: "reserve-release",
    label: "reserve round " + (index + 1) + " (" + (round.shareBps / 100).toFixed(2) + "%)",
    amount: BigInt(round.shareBps),
  }));
}

/** The launch marker, always present. */
export function launchMarker(startTime: number): Marker {
  return { time: startTime, kind: "launch", label: "launch" };
}

/** Sorts markers by time and drops ones outside the displayed window. */
export function markersInWindow(markers: Marker[], from: number, to: number): Marker[] {
  return markers.filter((m) => m.time >= from && m.time <= to).sort((a, b) => a.time - b.time);
}
