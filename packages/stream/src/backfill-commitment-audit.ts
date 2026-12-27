/**
 * One deterministic health summary of a stream. It covers unread slots, backfill requests, replay
 * agreement, commitment per signature and chart buckets.
 *
 * Each question already has one owner in this package. This module only composes them, so the summary can
 * never disagree with the planner, the merge, the commitment machine or the chart about the same input:
 *
 *   unread slots   gapTimeSpans removes the filled ranges; missingSlotCount counts what is left
 *   requests       planBackfill, over those same runs
 *   replays        mergeBackfillWithConflicts
 *   commitment     stepCommitment per notice, then expireCommitment (through a clock notice) at the end
 *   chart buckets  barSlotsWithCoverage
 *
 * Rules:
 *
 *   - Unknown is never reported as zero. A run with an open side has no slot count. It is left out of
 *     `missingSlots` and clears `missingSlotsExact`. Bars that were not supplied are `null`, not empty.
 *   - An event has commitment evidence only when a track holds its signature at its own slot. A track for
 *     another slot describes another block, so that event counts as untracked.
 *   - "no-findings" means none of these checks found a problem. It does not prove that the source's
 *     history is complete. A dropped signature may still have executed.
 *   - Malformed events, ranges, anchors, bar windows or policies throw. A malformed commitment notice is
 *     recorded as a refusal and a finding, because the commitment machine defines it that way.
 *
 * Pure: no I/O, no clock, and the input is never changed.
 */

import type { BarSeries } from "@bark/chart";
import {
  mergeBackfillWithConflicts, missingSlotCount, planBackfill,
  type BackfillBatch, type BackfillOptions, type ReplayConflict, type SlotRange,
} from "./backfill.js";
import {
  barSlotsWithCoverage, gapTimeSpans, type BarCoverage, type GapTimeSpan, type StreamCoverage,
} from "./bar-coverage.js";
import {
  applyCommitmentNotice, stepCommitment,
  type CommitmentPolicy, type CommitmentRefusal, type CommitmentStatusNotice, type CommitmentTrack,
} from "./commitment.js";
import { assertEvents, type EventEnvelope } from "./events.js";

export interface StreamBackfillAuditInput {
  /** Reported gaps, ranges a backfill durably filled, and the block times that place gaps in time. */
  coverage: StreamCoverage;
  /** Batch limit for the backfill plan; planBackfill's default applies when absent. */
  plan?: BackfillOptions;
  /** Events the live feed delivered, in arrival order. The first accepted observation of an id wins. */
  live: readonly EventEnvelope[];
  /** Events a backfill returned, in arrival order. */
  backfilled: readonly EventEnvelope[];
  commitment: {
    /** Status notices in arrival order. */
    notices: readonly CommitmentStatusNotice[];
    /** Chain slot at which the audit is taken. It may not be behind any notice's own observed slot. */
    observedSlot: number;
    policy: CommitmentPolicy;
  };
  /** Chart window to label with stream coverage. Leave it out when there is no chart to check. */
  bars?: { series: BarSeries; from: number; to: number };
}

/** Always listed in this order. */
export type StreamAuditFinding =
  /** Slots with a known start and end are still unread; the plan covers them. */
  | "unread-slots"
  /** A gap has an open side, so its size is unknown and no plan covers it. */
  | "open-ended-gap"
  /** Two observations of one event contradict each other. */
  | "replay-conflict"
  /** A signature is reported in a second slot after its slot was fixed. */
  | "commitment-slot-conflict"
  /** A signature was not finalized within the policy bound. */
  | "commitment-expired"
  /** A notice arrived for a signature already dropped; it needs reconciliation. */
  | "commitment-after-drop"
  /** A notice was malformed and carries no evidence. */
  | "commitment-invalid-notice"
  /** A merged event has no commitment track for its signature at its slot. */
  | "untracked-events";

/**
 * conflicted: sources contradict each other, which more backfill cannot settle. incomplete: something is
 * unread, expired or without evidence. no-findings: neither; see the module comment for what that omits.
 */
export type StreamAuditHealth = "conflicted" | "incomplete" | "no-findings";

export interface StreamBackfillAudit {
  health: StreamAuditHealth;
  findings: StreamAuditFinding[];
  gaps: {
    /** Unread slots in runs with a known start and end. */
    missingSlots: number;
    /** False when an open-ended run exists. Then `missingSlots` is a lower bound. */
    missingSlotsExact: boolean;
    /** Every run of unread slots after filled ranges are removed, in slot order. */
    spans: GapTimeSpan[];
    /** Requests that would read exactly the slots `missingSlots` counts. */
    plan: BackfillBatch[];
  };
  replay: {
    liveEvents: number;
    backfilledEvents: number;
    /** Distinct events after the merge. */
    mergedEvents: number;
    /** Repeated observations that agreed with the accepted one. */
    compatibleReplays: number;
    /** Repeated observations that were rejected, in arrival order. */
    conflicts: ReplayConflict[];
    /** Merged events without a commitment track at their own slot. */
    untrackedEvents: number;
  };
  commitment: {
    signatures: number;
    /** Tracks still pending, by the level reached. */
    processed: number;
    confirmed: number;
    finalized: number;
    dropped: number;
    /** Sorted. */
    droppedSignatures: string[];
    /**
     * In arrival order. A demotion is an ordinary late notice, so it is listed here without being a finding.
     */
    refusals: CommitmentRefusal[];
  };
  /** Null when no chart window was supplied: not checked. */
  bars: {
    buckets: number;
    /** An observed bar under a gap label may be built from only part of its trades. */
    byCoverage: Record<BarCoverage, { observed: number; missing: number }>;
  } | null;
}

function closedRuns(spans: readonly GapTimeSpan[]): SlotRange[] {
  return spans.flatMap(({ slots: { from, to } }) => (from === null || to === null ? [] : [{ from, to }]));
}

function commitmentTracks(input: StreamBackfillAuditInput["commitment"]): {
  tracks: Readonly<Record<string, CommitmentTrack>>;
  refusals: CommitmentRefusal[];
} {
  const { notices, observedSlot, policy } = input;
  if (!Array.isArray(notices)) throw new TypeError("commitment notices must be an array");
  // No prototype, so no signature resolves to an inherited property.
  const tracks = Object.create(null) as Record<string, CommitmentTrack>;
  const refusals: CommitmentRefusal[] = [];
  for (const notice of notices as readonly CommitmentStatusNotice[]) {
    const step = stepCommitment(tracks[notice.signature], notice, policy);
    if (step.ok) tracks[notice.signature] = step.track;
    else {
      refusals.push(step.refusal);
      if (step.refusal.code === "invalid-notice") continue;
    }
    // An audit clock behind its own evidence would hide expirations.
    if (notice.observedSlot > observedSlot) {
      throw new RangeError("audit observedSlot " + observedSlot + " is behind a notice observed at " + notice.observedSlot);
    }
  }
  // The clock notice runs expireCommitment on every track.
  // It checks the slot and policy even with no tracks.
  const clock = applyCommitmentNotice(tracks, { kind: "clock", observedSlot }, policy);
  const refused = clock.refusals[0];
  if (refused !== undefined) throw new RangeError("audit " + refused.message);
  return { tracks: clock.book, refusals };
}

function barTotals(bars: NonNullable<StreamBackfillAuditInput["bars"]>, coverage: StreamCoverage): StreamBackfillAudit["bars"] {
  const byCoverage: Record<BarCoverage, { observed: number; missing: number }> = {
    "no-open-gap": { observed: 0, missing: 0 },
    "stream-gap": { observed: 0, missing: 0 },
    "unbounded-gap": { observed: 0, missing: 0 },
  };
  const covered = barSlotsWithCoverage(bars.series, bars.from, bars.to, coverage);
  for (const slot of covered) byCoverage[slot.coverage][slot.status] += 1;
  return { buckets: covered.length, byCoverage };
}

/** Audits one stream snapshot. The same input always gives the same summary. */
export function summarizeStreamBackfillAudit(input: StreamBackfillAuditInput): StreamBackfillAudit {
  const { coverage, live, backfilled } = input;
  if (!Array.isArray(live) || !Array.isArray(backfilled)) throw new TypeError("live and backfilled must be arrays of events");
  assertEvents(live);
  assertEvents(backfilled);

  const spans = gapTimeSpans(coverage);
  const closed = closedRuns(spans);
  const missingSlots = missingSlotCount(closed);
  const missingSlotsExact = closed.length === spans.length;

  const merge = mergeBackfillWithConflicts<unknown>(live, backfilled);
  const { tracks, refusals } = commitmentTracks(input.commitment);
  const untrackedEvents = (merge.events as EventEnvelope[])
    .filter((event) => tracks[event.signature]?.slot !== event.slot).length;

  const settled = Object.values(tracks);
  const pendingAt = (level: CommitmentTrack["level"]): number =>
    settled.filter((track) => track.phase === "pending" && track.level === level).length;
  const droppedSignatures = settled.filter((track) => track.phase === "dropped").map((track) => track.signature).sort();
  const refusedAs = (code: CommitmentRefusal["code"]): boolean => refusals.some((refusal) => refusal.code === code);

  const checks: Array<[StreamAuditFinding, boolean]> = [
    ["unread-slots", missingSlots > 0],
    ["open-ended-gap", !missingSlotsExact],
    ["replay-conflict", merge.conflicts.length > 0],
    ["commitment-slot-conflict", refusedAs("slot-conflict")],
    ["commitment-expired", droppedSignatures.length > 0],
    ["commitment-after-drop", refusedAs("after-drop")],
    ["commitment-invalid-notice", refusedAs("invalid-notice")],
    ["untracked-events", untrackedEvents > 0],
  ];
  const findings = checks.filter(([, found]) => found).map(([finding]) => finding);
  const conflicted = findings.includes("replay-conflict") || findings.includes("commitment-slot-conflict");

  return {
    health: conflicted ? "conflicted" : findings.length > 0 ? "incomplete" : "no-findings",
    findings,
    gaps: { missingSlots, missingSlotsExact, spans, plan: planBackfill(closed, input.plan) },
    replay: {
      liveEvents: live.length,
      backfilledEvents: backfilled.length,
      mergedEvents: merge.events.length,
      // Every observation is either the accepted one, a compatible repeat or a rejected one.
      compatibleReplays: live.length + backfilled.length - merge.events.length - merge.conflicts.length,
      conflicts: merge.conflicts,
      untrackedEvents,
    },
    commitment: {
      signatures: settled.length,
      processed: pendingAt("processed"),
      confirmed: pendingAt("confirmed"),
      finalized: settled.filter((track) => track.phase === "finalized").length,
      dropped: droppedSignatures.length,
      droppedSignatures,
      refusals,
    },
    bars: input.bars === undefined ? null : barTotals(input.bars, coverage),
  };
}
