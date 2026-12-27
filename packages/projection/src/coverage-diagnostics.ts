/** Replay coverage, holder-snapshot and observation-state diagnostics for synthetic projection input.
 *
 * Pure: no clock, file, network or environment access. Every count comes only from the caller's events
 * through `prepareReplay`, `holderFact` and `holderAge`. So the summary cannot disagree with the projection.
 * The summary never claims complete coverage. An empty replay is "unknown", never "covered" or "safe",
 * and a missing supply, fraction or age stays null instead of becoming zero.
 */
import type { SlotRange } from "@bark/stream";
import type { Timestamp } from "@bark/project";
import { prepareReplay } from "./coverage.js";
import { holderAge, holderFact, type CoverageFraction, type HolderAge, type HolderFact } from "./holders.js";
import { observed, unavailable, unknown, type Observation } from "./observations.js";
import type { Commitment, FixtureEvent } from "./source.js";

export type ObservationStatus = Observation<unknown>["status"];

/** Count per evidence state. The three states are never merged. */
export interface ObservationTally {
  readonly observed: number;
  readonly unknown: number;
  readonly unavailable: number;
}

export interface FreshnessTally {
  readonly fresh: number;
  readonly stale: number;
  readonly unknown: number;
}

export interface TimeBounds {
  readonly earliest: Timestamp;
  readonly latest: Timestamp;
}

export interface BlockTimeBounds {
  /** Unix seconds as supplied by the event (@bark/stream refuses zero or negative values). */
  readonly min: number;
  readonly max: number;
}

export interface StreamCoverageDiagnostic {
  readonly chain: string;
  readonly commitment: Commitment;
  /** Same as `prepareReplay`: only the observed window, never a claim about slots outside it. */
  readonly coverage: "partial";
  readonly window: SlotRange;
  readonly eventCount: number;
  readonly distinctSlots: number;
  readonly gapCount: number;
  readonly missingSlots: number;
  readonly observedAt: TimeBounds;
  readonly blockTime: BlockTimeBounds;
  /** Adjacent pairs in replay order whose observation time goes backwards. */
  readonly observedAtRegressions: number;
  /** Adjacent pairs in replay order whose block time goes backwards. */
  readonly blockTimeRegressions: number;
  /** Events observed before their own block time, a clock inconsistency in the input. */
  readonly observedBeforeBlock: number;
}

/** Why an age is or is not available. Only "measured" carries both an age and a freshness verdict. */
export type HolderAgeReason =
  | "measured"
  | "no-freshness-limit"
  | "no-reference-time"
  | "observation-after-reference"
  | "snapshot-unavailable";

export interface HolderCoverageDiagnostic {
  readonly eventId: string;
  readonly chain: string;
  readonly commitment: Commitment;
  readonly slot: number;
  readonly observedAt: Timestamp;
  readonly snapshotReference: string;
  /** Observed (always "truncated" coverage) or unavailable when `holderFact` rejected the rows. */
  readonly snapshot: Observation<HolderFact>;
  readonly reason: string | null;
  readonly coveredAccounts: number | null;
  readonly observedSupply: bigint | null;
  readonly totalSupply: ObservationStatus;
  readonly coverageFraction: ObservationStatus;
  /** Exact fraction only when observed; null for unknown or unavailable, never 0/1. */
  readonly fraction: CoverageFraction | null;
  readonly age: HolderAge;
  readonly ageReason: HolderAgeReason;
}

export interface HolderCoverageTally {
  readonly snapshots: number;
  readonly snapshot: ObservationTally;
  readonly totalSupply: ObservationTally;
  readonly coverageFraction: ObservationTally;
  readonly freshness: FreshnessTally;
}

export interface ProjectionCoverageSummary {
  /** "unknown" for an empty replay; otherwise "partial", because replay windows never prove completeness. */
  readonly coverage: "unknown" | "partial";
  readonly inputEvents: number;
  readonly replayedEvents: number;
  /** Repeated ids within one chain and commitment that `prepareReplay` dropped. */
  readonly duplicatesDropped: number;
  /** Lowest window start and highest window end across streams; null when nothing was replayed. */
  readonly slotBounds: SlotRange | null;
  readonly observedAt: TimeBounds | null;
  readonly gapCount: number;
  /** Sum over streams: one slot missing on two streams counts twice. */
  readonly missingSlots: number;
  readonly streams: readonly StreamCoverageDiagnostic[];
  readonly holders: readonly HolderCoverageDiagnostic[];
  readonly holderTally: HolderCoverageTally;
  /** "unknown" with no holder snapshot, "unavailable" if none was usable, else "truncated" (top-20 only). */
  readonly holderCoverage: "unknown" | "unavailable" | "truncated";
  readonly asOf: Timestamp | null;
  readonly limitSeconds: number | null;
}

export interface ProjectionCoverageOptions {
  /** Synthetic read time for holder ages. There is no implicit wall clock. */
  readonly asOf?: Timestamp;
  /** Explicit freshness limit in seconds (Q09: no default policy limit exists). */
  readonly limitSeconds?: number;
}

const millis = (time: Timestamp): number => Date.parse(time);

function timeBounds(times: readonly Timestamp[]): TimeBounds | null {
  if (times.length === 0) return null;
  let earliest = times[0]!;
  let latest = earliest;
  for (const time of times) {
    if (millis(time) < millis(earliest)) earliest = time;
    if (millis(time) > millis(latest)) latest = time;
  }
  return {earliest, latest};
}

function safeSum(total: number, value: number): number {
  const sum = total + value;
  if (!Number.isSafeInteger(sum)) throw new RangeError("Coverage count exceeds the safe integer domain");
  return sum;
}

function streamDiagnostic(
  stream: ReturnType<typeof prepareReplay>["streamCoverage"][number],
  ordered: readonly FixtureEvent[],
): StreamCoverageDiagnostic {
  let distinctSlots = 0;
  let observedAtRegressions = 0;
  let blockTimeRegressions = 0;
  let observedBeforeBlock = 0;
  let min = ordered[0]!.blockTime;
  let max = min;
  ordered.forEach((event, position) => {
    const previous = position === 0 ? undefined : ordered[position - 1]!;
    if (previous === undefined || previous.slot !== event.slot) distinctSlots += 1;
    if (previous !== undefined && millis(event.observedAt) < millis(previous.observedAt)) observedAtRegressions += 1;
    if (previous !== undefined && event.blockTime < previous.blockTime) blockTimeRegressions += 1;
    // blockTime * 1000 is exact: assertFixtureMetadata bounds it to a valid Date range below 2^53 ms.
    if (millis(event.observedAt) < event.blockTime * 1000) observedBeforeBlock += 1;
    if (event.blockTime < min) min = event.blockTime;
    if (event.blockTime > max) max = event.blockTime;
  });
  return {
    chain: stream.chain, commitment: stream.commitment, coverage: stream.coverage,
    window: {from: stream.window.from, to: stream.window.to},
    eventCount: ordered.length, distinctSlots, gapCount: stream.gaps.length, missingSlots: stream.missingSlots,
    observedAt: timeBounds(ordered.map(event => event.observedAt))!,
    blockTime: {min, max},
    observedAtRegressions, blockTimeRegressions, observedBeforeBlock,
  };
}

function ageReason(snapshot: Observation<HolderFact>, age: HolderAge, options: ProjectionCoverageOptions): HolderAgeReason {
  if (snapshot.status !== "observed") return "snapshot-unavailable";
  if (options.asOf === undefined) return "no-reference-time";
  if (age.ageSeconds === null) return "observation-after-reference";
  return options.limitSeconds === undefined ? "no-freshness-limit" : "measured";
}

function holderDiagnostic(event: FixtureEvent, options: ProjectionCoverageOptions): HolderCoverageDiagnostic {
  const payload = event.payload as Extract<FixtureEvent["payload"], {type: "holders"}>;
  let snapshot: Observation<HolderFact>;
  try {
    snapshot = observed(event, holderFact(event, payload), "truncated");
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    // The event exists, so the snapshot is unavailable, not unknown: it was seen and could not be used.
    snapshot = unavailable<HolderFact>(event, "Holder snapshot rejected: " + error.message);
  }
  const age = holderAge(snapshot, options.asOf, options.limitSeconds);
  const fact = snapshot.status === "observed" ? snapshot.value : null;
  const fraction = fact?.coverageFraction.status === "observed" ? fact.coverageFraction.value : null;
  return {
    eventId: event.id, chain: event.chain, commitment: event.commitment, slot: event.slot,
    observedAt: event.observedAt, snapshotReference: payload.snapshotReference, snapshot,
    reason: snapshot.status === "unavailable" ? snapshot.reason : null,
    coveredAccounts: fact?.coveredAccounts ?? null,
    observedSupply: fact?.observedSupply ?? null,
    totalSupply: fact?.totalSupply.status ?? "unavailable",
    coverageFraction: fact?.coverageFraction.status ?? "unavailable",
    fraction: fraction === null ? null : {numerator: fraction.numerator, denominator: fraction.denominator},
    age, ageReason: ageReason(snapshot, age, options),
  };
}

function tallyStatus(statuses: readonly ObservationStatus[]): ObservationTally {
  return {
    observed: statuses.filter(status => status === "observed").length,
    unknown: statuses.filter(status => status === "unknown").length,
    unavailable: statuses.filter(status => status === "unavailable").length,
  };
}

/** Summarize what a synthetic replay does and does not cover. Invalid events or options throw. */
export function summarizeProjectionCoverage(
  input: readonly FixtureEvent[],
  options: ProjectionCoverageOptions = {},
): ProjectionCoverageSummary {
  // Validate the read time and limit once, even for a replay with no holder snapshot at all.
  holderAge(unknown<HolderFact>("finalized"), options.asOf, options.limitSeconds);
  const prepared = prepareReplay(input);
  const streams = prepared.streamCoverage.map(stream => streamDiagnostic(stream,
    prepared.events.filter(event => event.chain === stream.chain && event.commitment === stream.commitment)));
  const holders = prepared.events.filter(event => event.payload.type === "holders")
    .map(event => holderDiagnostic(event, options));
  const holderTally: HolderCoverageTally = {
    snapshots: holders.length,
    snapshot: tallyStatus(holders.map(holder => holder.snapshot.status)),
    totalSupply: tallyStatus(holders.map(holder => holder.totalSupply)),
    coverageFraction: tallyStatus(holders.map(holder => holder.coverageFraction)),
    freshness: {
      fresh: holders.filter(holder => holder.age.freshness === "fresh").length,
      stale: holders.filter(holder => holder.age.freshness === "stale").length,
      unknown: holders.filter(holder => holder.age.freshness === "unknown").length,
    },
  };
  return {
    coverage: prepared.events.length === 0 ? "unknown" : "partial",
    inputEvents: input.length,
    replayedEvents: prepared.events.length,
    duplicatesDropped: input.length - prepared.events.length,
    slotBounds: streams.length === 0 ? null : {
      from: Math.min(...streams.map(stream => stream.window.from)),
      to: Math.max(...streams.map(stream => stream.window.to)),
    },
    observedAt: timeBounds(prepared.events.map(event => event.observedAt)),
    gapCount: streams.reduce((total, stream) => safeSum(total, stream.gapCount), 0),
    missingSlots: streams.reduce((total, stream) => safeSum(total, stream.missingSlots), 0),
    streams, holders, holderTally,
    holderCoverage: holders.length === 0 ? "unknown" : holderTally.snapshot.observed === 0 ? "unavailable" : "truncated",
    asOf: options.asOf ?? null,
    limitSeconds: options.limitSeconds ?? null,
  };
}
