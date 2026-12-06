export type Condition = "stale" | "partial";
export interface ArchiveObservation {
  observedAt: number;
  examined: number;
  total: number | null;
}

// Frozen review clock and window for the synthetic December 3 archive (seconds).
const reviewTime = Date.parse("2026-12-03T14:00:00Z") / 1000;
const windowSeconds = 3600;

export function scenarioObservation(fresh: ArchiveObservation, condition: Condition): Readonly<ArchiveObservation> {
  return Object.freeze(condition === "stale"
    ? {...fresh, observedAt: fresh.observedAt - 86400}
    : {...fresh, total: null});
}

export function observationAge(value: ArchiveObservation): number { return reviewTime - value.observedAt; }

export function observationState(value: ArchiveObservation): Condition | "archive" {
  if (!Number.isSafeInteger(value.observedAt) || value.observedAt < 0 || value.observedAt > reviewTime ||
      !Number.isSafeInteger(value.examined) || value.examined < 0 ||
      (value.total !== null && (!Number.isSafeInteger(value.total) || value.total < value.examined))) {
    throw Error("Invalid observation");
  }
  if (observationAge(value) > windowSeconds) return "stale";
  return value.total === null || value.total > value.examined ? "partial" : "archive";
}
