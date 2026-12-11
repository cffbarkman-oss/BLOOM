import { evidence, UNKNOWN_PROVENANCE, type Context, type Coverage, type Evidence } from "./evidence.js";

/** Structural read-only projection port: projection already depends on evidence.
 * No reverse package dependency, lifecycle transition or attribution inference. */
export type IntelCommitment = "confirmed" | "finalized";
export type ProjectionObservation<T> = {
  readonly source: string | null;
  readonly observedAt: string | null;
  readonly commitment: IntelCommitment;
} & ({ readonly status: "observed"; readonly value: T } |
  { readonly status: "unknown" | "unavailable" });
export interface ProjectedLaunch {
  readonly creatorAddress: string;
  /** Launch block time, Unix seconds, not the snapshot acquisition time. */
  readonly createdAt: number;
}
export interface HistoryTrack {
  readonly tokenId: ProjectionObservation<{ readonly chain: string; readonly address: string }>;
  readonly launch: ProjectionObservation<ProjectedLaunch>;
  readonly stage: ProjectionObservation<string>;
  readonly lastObservedActivity: ProjectionObservation<string>;
}
export interface HistoryProjection {
  readonly synthetic: true;
  readonly projects: ReadonlyMap<string, {
    readonly id: string;
    readonly confirmed: HistoryTrack;
    readonly finalized: HistoryTrack;
  }>;
}

/** Explicit recorded lifecycle status from the same project/chain/commitment.
 * No replay of lifecycle guards, and no claim of settled economic effects. */
export interface RecordedLifecycle {
  readonly projectId: string;
  readonly chain: string;
  readonly commitment: IntelCommitment;
  readonly state: Evidence<"draft" | "validated" | "funding" | "published" | "curve-trading" |
    "graduation-pending" | "migrating" | "graduated" | "direct-pool-created" |
    "incomplete" | "abandoned" | "failed" | "awaiting-reconciliation">;
}
export interface HistoryScope {
  readonly chain: string;
  readonly commitment: IntelCommitment;
  readonly before: number;
  readonly currentMint?: string;
  /** Default three, configurable only for private synthetic reads (Q05/Q09). */
  readonly maximum?: number;
}
export const DEFAULT_HISTORY_MAXIMUM = 3;
export const MAX_HISTORY_MAXIMUM = 200;
export interface DeveloperLaunch {
  readonly projectId: string;
  readonly mint: string;
  readonly createdAt: number;
  readonly launch: Evidence<ProjectedLaunch>;
  /** Observation of stage, not proof of successful settlement. */
  readonly graduated: Evidence<boolean>;
  /** Recorded lifecycle status only; absence of a record is unknown. */
  readonly abandoned: Evidence<boolean>;
  readonly lastObservedActivity: Evidence<number>;
}
export function observationTime(value: string | null): number | null {
  if (typeof value !== "string") return null;
  const milliseconds = Date.parse(value);
  // Match the projection's canonical UTC timestamp contract. Date.parse alone
  // can normalize an impossible calendar date or guess an unstated time zone.
  return Number.isFinite(milliseconds) && milliseconds >= 0 &&
    new Date(milliseconds).toISOString() === value ? milliseconds / 1000 : null;
}
export function observationContext(value: ProjectionObservation<unknown>, counts: Coverage = {examined: null, total: null}): Context {
  return {source: value.source, observedAt: observationTime(value.observedAt), coverage: counts, confidence: null};
}
export function projectionEvidence<T, U>(
  method: string, observation: ProjectionObservation<T>, select: (value: T) => U | null,
  counts?: Coverage,
): Evidence<U> {
  if (observation.status !== "observed")
    return evidence("fact", method, {state: observation.status}, observationContext(observation, counts));
  const value = select(observation.value);
  return evidence("fact", method, value === null ? {state: "unknown"} : {state: "observed", value},
    observationContext(observation, counts));
}

export function historyMaximum(maximum = DEFAULT_HISTORY_MAXIMUM): number {
  if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > MAX_HISTORY_MAXIMUM)
    throw new RangeError("Invalid history maximum");
  return maximum;
}

export function developerHistory(
  projection: HistoryProjection, creatorAddress: string, scope: HistoryScope,
  lifecycle: ReadonlyMap<string, RecordedLifecycle> = new Map(),
): Evidence<readonly DeveloperLaunch[]> {
  const maximum = historyMaximum(scope.maximum);
  if (projection.synthetic !== true || !Number.isFinite(scope.before) || scope.before < 0)
    throw new RangeError("Invalid history scope");
  const rows: DeveloperLaunch[] = [];
  for (const project of projection.projects.values()) {
    const track = project[scope.commitment];
    if (track.tokenId.status !== "observed" || track.tokenId.value.chain !== scope.chain ||
        track.tokenId.value.address === scope.currentMint || track.launch.status !== "observed" ||
        track.launch.value.creatorAddress !== creatorAddress) continue;
    const {createdAt} = track.launch.value;
    if (!Number.isFinite(createdAt) || createdAt < 0)
      return evidence("fact", "projection.developerHistory", {state: "unavailable"});
    if (createdAt >= scope.before) continue;
    const record = lifecycle.get(project.id);
    const lifecycleState = record?.projectId === project.id && record.chain === scope.chain &&
      record.commitment === scope.commitment ? record.state : undefined;
    const abandoned = lifecycleState === undefined
      ? evidence<boolean>("fact", "lifecycle.recordedAbandonment", {state: "unknown"})
      : evidence<boolean>("fact", "lifecycle.recordedAbandonment", lifecycleState.kind === "prediction" ? {state: "unavailable"} : lifecycleState.state === "observed"
        ? {state: "observed", value: lifecycleState.value === "abandoned"}
        : {state: lifecycleState.state}, lifecycleState);
    rows.push({
      projectId: project.id, mint: track.tokenId.value.address, createdAt,
      launch: projectionEvidence("projection.launch", track.launch, value => value),
      graduated: projectionEvidence("projection.graduation", track.stage, value => value === "graduated" ? true : null),
      abandoned,
      lastObservedActivity: projectionEvidence("projection.lastActivity", track.lastObservedActivity, observationTime),
    });
  }
  rows.sort((a, b) => b.createdAt - a.createdAt || (a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0));
  if (new Set(rows.map(r => r.mint)).size !== rows.length)
    return evidence("fact", "projection.developerHistory", {state: "unavailable"});
  const latest = rows.slice(0, maximum);
  // The projection is not an address-wide census. Even all local matches are not a known total.
  return evidence("fact", "projection.developerHistory", latest.length
    ? {state: "observed", value: latest} : {state: "unknown"}, {
    ...UNKNOWN_PROVENANCE, source: "synthetic-projection",
    coverage: {examined: latest.length, total: null},
  });
}
