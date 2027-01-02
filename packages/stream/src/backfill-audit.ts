/**
 * An offline auditor for a slot-gap backfill.
 *
 * A backfill is only as good as its weakest step: a miscounted gap, a plan that skips or repeats a slot, two
 * provider replies for one batch that disagree, a merge whose winner depends on luck, or a run report that
 * claims more than it did. `auditBackfillPlan` re-derives each of those from the inputs and says which held.
 * It performs no I/O and never throws on bad evidence: every refusal is a finding and the verdict is "fail".
 *
 * Five checks, each "pass", "fail" or "not-checked". Evidence that was not supplied never counts as a pass.
 *
 *   slot-count  `missingSlotCount` equals an independent union sweep of the gaps and the slot total of the plan
 *   plan        the plan tiles the gap union exactly: ordered, non-overlapping, at most the batch size each,
 *               and greedy (only the last batch of a gap may be short), which makes it the unique plan
 *   chunks      every provider reply answers exactly one planned batch, holds only slots of that batch, and
 *               repeated replies for the same batch agree
 *   merge       `mergeBackfillWithConflicts` is reproducible, ordered and unique, the first observation wins
 *               every conflict, and any conflict fails the audit (coverage must not advance over it)
 *   run         a `runBackfill` report matches the plan minus the prior checkpoint: bounded completion, the
 *               failure (if any) is the next pending batch, events stay inside fetched batches, and the
 *               checkpoint after the run covers exactly the completed batches
 */

import { isDeepStrictEqual } from "node:util";
import {
  mergeBackfillWithConflicts,
  missingSlotCount,
  planBackfill,
  type BackfillBatch,
  type BackfillMerge,
  type BackfillOptions,
  type EventEnvelopeLike,
  type SlotRange,
} from "./backfill.js";
import type { BackfillRunResult } from "./backfill-run.js";
import { canonicalEventId, compareEvents } from "./events.js";
import { normalizeSlotRanges } from "./slot-ranges.js";

/** One provider reply: the batch that was requested and the events it returned. */
export interface BackfillChunk<T = unknown> {
  range: SlotRange;
  events: EventEnvelopeLike<T>[];
}

/** What a caller of `runBackfill` can show afterwards: its report and the checkpoint before and after. */
export interface BackfillRunEvidence<T = unknown> {
  checkpointBefore: SlotRange[];
  checkpointAfter: SlotRange[];
  result: BackfillRunResult<T>;
}

export interface BackfillAuditInput<T = unknown> {
  gaps: SlotRange[];
  options?: BackfillOptions;
  /** A plan recorded elsewhere (for example a persisted job). Audited instead of a fresh `planBackfill`. */
  plan?: BackfillBatch[];
  live?: EventEnvelopeLike<T>[];
  chunks?: BackfillChunk<T>[];
  run?: BackfillRunEvidence<T>;
}

export type BackfillAuditCheck = "slot-count" | "plan" | "chunks" | "merge" | "run";
export type BackfillAuditStatus = "pass" | "fail" | "not-checked";

export type BackfillAuditCode =
  | "gaps-refused"
  | "slot-count-mismatch"
  | "plan-refused"
  | "plan-malformed"
  | "plan-overlap"
  | "plan-coverage"
  | "plan-not-greedy"
  | "chunks-refused"
  | "unplanned-chunk"
  | "event-outside-chunk"
  | "conflicting-chunk"
  | "live-refused"
  | "merge-refused"
  | "merge-nondeterministic"
  | "replay-conflict"
  | "run-refused"
  | "checkpoint-refused"
  | "run-planned-mismatch"
  | "run-completed-out-of-bounds"
  | "run-failure-mismatch"
  | "run-event-outside-batches"
  | "checkpoint-mismatch";

export interface BackfillAuditFinding {
  check: BackfillAuditCheck;
  code: BackfillAuditCode;
  message: string;
  /** The batch, chunk or gap the finding is about, when there is one. */
  range?: SlotRange;
  /** The canonical occurrence id, for event-level findings. */
  id?: string;
  /** JSON pointer paths of a replay conflict (never the contradictory values). */
  fields?: string[];
}

export interface BackfillAuditReport {
  /** "pass" only when all five checks ran and passed; "incomplete" when none failed but some were not run. */
  verdict: "pass" | "fail" | "incomplete";
  checks: Record<BackfillAuditCheck, BackfillAuditStatus>;
  findings: BackfillAuditFinding[];
  /** `missingSlotCount(gaps)`, or null when the gaps were refused. */
  missingSlots: number | null;
  /** Batches in the canonical `planBackfill` plan, or null when planning was refused. */
  plannedBatches: number | null;
  /** Planned batches with no provider reply, or null when chunks were not checked. */
  unfetchedBatches: number | null;
  /** Repeated, agreeing replies for one batch (an idempotent retry), or null when chunks were not checked. */
  duplicateChunks: number | null;
  /** Events after the merge; null when the merge was refused or not checked at all. */
  mergedEvents: number | null;
}

const DEFAULT_BATCH_SLOTS = 500;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Read every bound exactly once, so later steps see the same numbers as `missingSlotCount` did. */
function copyRanges(value: unknown, what: string): SlotRange[] {
  if (!Array.isArray(value)) throw new TypeError(what + " must be an array");
  const copies: SlotRange[] = [];
  for (let at = 0; at < value.length; at += 1) {
    if (!Object.hasOwn(value, at)) throw new TypeError(what + " must not be sparse (hole at " + at + ")");
    const range: unknown = value[at];
    if (!isObject(range)) throw new TypeError(what + " entry " + at + " must be an object");
    copies.push({ from: range.from as number, to: range.to as number });
  }
  return copies;
}

/** The sorted union of already-validated ranges, written independently of `normalizeSlotRanges`. */
function unionOf(ranges: readonly SlotRange[]): SlotRange[] {
  const sorted = [...ranges].sort((a, b) => a.from - b.from || a.to - b.to);
  const union: SlotRange[] = [];
  for (const range of sorted) {
    const last = union[union.length - 1];
    if (last !== undefined && range.from <= last.to + 1) {
      if (range.to > last.to) last.to = range.to;
    } else {
      union.push({ from: range.from, to: range.to });
    }
  }
  return union;
}

/** The last range (sorted by `from`, non-overlapping) whose `from` is at or before `slot`, if it holds `slot`. */
function rangeHolding<R extends SlotRange>(sorted: readonly R[], slot: number): R | undefined {
  let low = 0;
  let high = sorted.length - 1;
  let found: R | undefined;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const range = sorted[middle];
    if (range.from <= slot) {
      found = range;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found !== undefined && slot <= found.to ? found : undefined;
}

function sameRange(a: SlotRange, b: SlotRange): boolean {
  return a.from === b.from && a.to === b.to;
}

function isSlot(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

type Report = (finding: BackfillAuditFinding) => void;

/** Structural audit of a plan against the gap union. Returns the slot total of the well-formed batches. */
function auditPlanShape(plan: unknown, union: readonly SlotRange[], maxSlots: number, report: Report): number {
  const fail = (code: BackfillAuditCode, text: string, range?: SlotRange) =>
    report({ check: "plan", code, message: text, ...(range === undefined ? {} : { range }) });
  if (!Array.isArray(plan)) {
    fail("plan-malformed", "plan must be an array");
    return 0;
  }
  let total = 0;
  let previous: SlotRange | undefined;
  const accepted: SlotRange[] = [];
  for (let at = 0; at < plan.length; at += 1) {
    const raw: unknown = Object.hasOwn(plan, at) ? plan[at] : undefined;
    if (!isObject(raw)) {
      fail("plan-malformed", "plan batch " + at + " must be an object");
      continue;
    }
    const batch = { from: raw.from, to: raw.to, slots: raw.slots };
    if (!isSlot(batch.from) || !isSlot(batch.to) || batch.from > batch.to) {
      fail("plan-malformed", "plan batch " + at + " is not an ordered range of non-negative safe integer slots");
      continue;
    }
    const range = { from: batch.from, to: batch.to };
    const width = batch.to - batch.from + 1;
    if (batch.slots !== width) {
      fail("plan-malformed", "plan batch " + at + " says " + String(batch.slots) + " slots but spans " + width, range);
      continue;
    }
    if (width > maxSlots) {
      fail("plan-malformed", "plan batch " + at + " spans " + width + " slots, over the batch size " + maxSlots, range);
      continue;
    }
    if (previous !== undefined && batch.from <= previous.to) {
      const kind = sameRange(previous, range) ? "repeats" : "overlaps or precedes";
      fail("plan-overlap", "plan batch " + at + " " + kind + " the batch before it", range);
      continue;
    }
    previous = range;
    total += width;
    const gap = rangeHolding(union, batch.from);
    if (gap === undefined || batch.to > gap.to) {
      fail("plan-coverage", "plan batch " + at + " requests slots outside the gaps", range);
      continue;
    }
    if (batch.to < gap.to && width !== maxSlots) {
      fail("plan-not-greedy", "plan batch " + at + " is short of the batch size but is not the last of its gap", range);
    }
    accepted.push(range);
  }
  const covered = unionOf(accepted);
  for (const gap of union) {
    const hit = rangeHolding(covered, gap.from);
    if (hit === undefined || !sameRange(hit, gap)) {
      fail("plan-coverage", "gap " + gap.from + "-" + gap.to + " is not fully requested by the plan", { ...gap });
    }
  }
  return total;
}

function canonicalIds<T>(events: readonly EventEnvelopeLike<T>[]): string[] {
  return events.map((event) => canonicalEventId(event)).sort();
}

/** Two replies for one batch agree when they hold the same occurrences and none contradicts the other. */
function repliesAgree<T>(a: readonly EventEnvelopeLike<T>[], b: readonly EventEnvelopeLike<T>[]): boolean {
  const left = mergeBackfillWithConflicts([], [...a]);
  const right = mergeBackfillWithConflicts([], [...b]);
  if (left.conflicts.length > 0 || right.conflicts.length > 0) return false;
  if (!isDeepStrictEqual(canonicalIds(left.events), canonicalIds(right.events))) return false;
  return mergeBackfillWithConflicts([...a], [...b]).conflicts.length === 0;
}

interface ChunkOutcome<T> {
  status: BackfillAuditStatus;
  backfilled: EventEnvelopeLike<T>[] | undefined;
  unfetched: number;
  duplicates: number;
}

function auditChunks<T>(chunks: unknown, plan: readonly BackfillBatch[], report: Report): ChunkOutcome<T> {
  let failed = false;
  const fail = (finding: Omit<BackfillAuditFinding, "check">) => {
    failed = true;
    report({ check: "chunks", ...finding });
  };
  if (!Array.isArray(chunks)) {
    fail({ code: "chunks-refused", message: "chunks must be an array" });
    return { status: "fail", backfilled: undefined, unfetched: plan.length, duplicates: 0 };
  }
  const backfilled: EventEnvelopeLike<T>[] = [];
  const answered: Array<{ batch: BackfillBatch; replied: EventEnvelopeLike<T>[] }> = [];
  for (let at = 0; at < chunks.length; at += 1) {
    const chunk: unknown = Object.hasOwn(chunks, at) ? chunks[at] : undefined;
    if (!isObject(chunk) || !isObject(chunk.range) || !Array.isArray(chunk.events)) {
      fail({ code: "chunks-refused", message: "chunk " + at + " must be an object with a range and an events array" });
      continue;
    }
    const range = { from: chunk.range.from, to: chunk.range.to } as SlotRange;
    const replied = [...(chunk.events as EventEnvelopeLike<T>[])];
    // One push per event: spreading a large reply into call arguments overflows the stack.
    for (const event of replied) backfilled.push(event);
    const batch = isSlot(range.from) ? rangeHolding(plan, range.from) : undefined;
    if (batch === undefined || !sameRange(batch, range)) {
      fail({ code: "unplanned-chunk", message: "chunk " + at + " does not answer exactly one planned batch", range });
      continue;
    }
    let inside = true;
    for (const event of replied) {
      const slot = isObject(event) ? event.slot : undefined;
      if (!isSlot(slot) || slot < batch.from || slot > batch.to) {
        inside = false;
        fail({
          code: "event-outside-chunk",
          message: "chunk " + at + " returned an event outside its requested slots",
          range,
          ...(isObject(event) && typeof event.id === "string" ? { id: canonicalEventId(event) } : {}),
        });
      }
    }
    if (inside) answered.push({ batch, replied });
  }
  answered.sort((a, b) => a.batch.from - b.batch.from);
  let distinct = 0;
  let duplicates = 0;
  for (let at = 0; at < answered.length; at += 1) {
    const current = answered[at];
    const before = at > 0 ? answered[at - 1] : undefined;
    if (before === undefined || before.batch !== current.batch) {
      distinct += 1;
      continue;
    }
    let agree: boolean;
    try {
      agree = repliesAgree(before.replied, current.replied);
    } catch {
      agree = false;
    }
    if (agree) {
      duplicates += 1;
    } else {
      fail({
        code: "conflicting-chunk",
        message: "two replies for batch " + current.batch.from + "-" + current.batch.to + " disagree",
        range: { from: current.batch.from, to: current.batch.to },
      });
    }
  }
  return { status: failed ? "fail" : "pass", backfilled, unfetched: plan.length - distinct, duplicates };
}

/** The slot kept for `id`, by binary search in pairs sorted by canonical id. */
function keptSlot(sortedKept: readonly { id: string; slot: number }[], id: string): number | undefined {
  let low = 0;
  let high = sortedKept.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const pair = sortedKept[middle];
    if (pair.id === id) return pair.slot;
    if (pair.id < id) low = middle + 1;
    else high = middle - 1;
  }
  return undefined;
}

function auditMerge<T>(
  live: EventEnvelopeLike<T>[],
  backfilled: EventEnvelopeLike<T>[],
  report: Report,
): { status: BackfillAuditStatus; merged: number | null } {
  let failed = false;
  const fail = (finding: Omit<BackfillAuditFinding, "check">) => {
    failed = true;
    report({ check: "merge", ...finding });
  };
  let first: BackfillMerge<T>;
  let second: BackfillMerge<T>;
  try {
    first = mergeBackfillWithConflicts([...live], [...backfilled]);
    second = mergeBackfillWithConflicts([...live], [...backfilled]);
  } catch (error) {
    fail({ code: "merge-refused", message: "the merge refused its input: " + message(error) });
    return { status: "fail", merged: null };
  }
  if (!isDeepStrictEqual(first, second)) {
    fail({ code: "merge-nondeterministic", message: "two merges of the same input differ" });
  }
  const merged = first.events;
  for (let at = 1; at < merged.length; at += 1) {
    if (compareEvents(merged[at - 1], merged[at]) >= 0) {
      fail({
        code: "merge-nondeterministic",
        message: "merged events are not in strict replay order at position " + at,
        id: canonicalEventId(merged[at]),
      });
    }
  }
  const kept = merged
    .map((event) => ({ id: canonicalEventId(event), slot: event.slot }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const conflict of first.conflicts) {
    if (keptSlot(kept, conflict.id) !== conflict.firstSlot) {
      fail({
        code: "merge-nondeterministic",
        message: "the first observation of a conflicting occurrence was not kept",
        id: conflict.id,
      });
    }
    fail({
      code: "replay-conflict",
      message: "occurrence observed at slots " + conflict.firstSlot + " and " + conflict.incomingSlot + " with contradictory fields",
      id: conflict.id,
      fields: [...conflict.fields],
    });
  }
  return { status: failed ? "fail" : "pass", merged: merged.length };
}

function covers(done: readonly SlotRange[], batch: SlotRange): boolean {
  const hit = rangeHolding(done, batch.from);
  return hit !== undefined && batch.to <= hit.to;
}

function auditRun<T>(run: unknown, plan: readonly BackfillBatch[], report: Report): BackfillAuditStatus {
  let failed = false;
  const fail = (finding: Omit<BackfillAuditFinding, "check">) => {
    failed = true;
    report({ check: "run", ...finding });
  };
  if (!isObject(run) || !isObject(run.result)) {
    fail({ code: "run-refused", message: "run evidence must hold a result object" });
    return "fail";
  }
  let before: SlotRange[];
  let after: SlotRange[];
  try {
    before = normalizeSlotRanges(copyRanges(run.checkpointBefore, "checkpoint before"));
    after = normalizeSlotRanges(copyRanges(run.checkpointAfter, "checkpoint after"));
  } catch (error) {
    fail({ code: "checkpoint-refused", message: "a checkpoint is not a list of valid slot ranges: " + message(error) });
    return "fail";
  }
  const result = run.result as unknown as Record<string, unknown>;
  const toFetch = plan.filter((batch) => !covers(before, batch));
  if (result.planned !== toFetch.length) {
    fail({
      code: "run-planned-mismatch",
      message: "run reports " + String(result.planned) + " planned batches; the plan minus the checkpoint has " + toFetch.length,
    });
  }
  const completed = result.completed;
  if (!Number.isSafeInteger(completed) || (completed as number) < 0 || (completed as number) > toFetch.length) {
    fail({
      code: "run-completed-out-of-bounds",
      message: "run reports " + String(completed) + " completed batches out of " + toFetch.length,
    });
    return "fail";
  }
  const done = completed as number;
  const reported = result.failed;
  let attempted = done;
  if (reported === undefined) {
    if (done !== toFetch.length) {
      fail({ code: "run-failure-mismatch", message: "run stopped after " + done + " of " + toFetch.length + " batches without a failure" });
    }
  } else if (done === toFetch.length) {
    fail({ code: "run-failure-mismatch", message: "run reports a failure after every batch completed" });
  } else {
    const next = toFetch[done];
    const range = isObject(reported) && isObject(reported.range) ? reported.range : undefined;
    if (range === undefined || range.from !== next.from || range.to !== next.to) {
      fail({
        code: "run-failure-mismatch",
        message: "the failed batch is not the next pending batch " + next.from + "-" + next.to,
        range: { from: next.from, to: next.to },
      });
    } else {
      // A checkpoint save can fail after its events were committed, so that batch may hold reported events.
      attempted = done + 1;
    }
  }
  const fetched = toFetch.slice(0, attempted);
  if (!Array.isArray(result.events)) {
    fail({ code: "run-refused", message: "run result events must be an array" });
  } else {
    for (const event of result.events as unknown[]) {
      const slot = isObject(event) ? event.slot : undefined;
      if (!isSlot(slot) || rangeHolding(fetched, slot) === undefined) {
        fail({
          code: "run-event-outside-batches",
          message: "run reports an event outside the batches it fetched",
          ...(isObject(event) && typeof event.id === "string" ? { id: canonicalEventId(event as unknown as EventEnvelopeLike) } : {}),
        });
      }
    }
  }
  const expectedAfter = normalizeSlotRanges([...before, ...toFetch.slice(0, done).map(({ from, to }) => ({ from, to }))]);
  if (!isDeepStrictEqual(after, expectedAfter)) {
    fail({
      code: "checkpoint-mismatch",
      message: "the checkpoint after the run is not the checkpoint before plus completed batches",
    });
  }
  return failed ? "fail" : "pass";
}

/**
 * Audit a backfill from its gaps to its run report. Pure and synchronous: it reads its input once, never
 * mutates it, and turns every refusal of the underlying helpers into a finding with verdict "fail".
 */
export function auditBackfillPlan<T = unknown>(input: BackfillAuditInput<T>): BackfillAuditReport {
  const findings: BackfillAuditFinding[] = [];
  const report: Report = (finding) => findings.push(finding);
  const checks: Record<BackfillAuditCheck, BackfillAuditStatus> = {
    "slot-count": "not-checked",
    plan: "not-checked",
    chunks: "not-checked",
    merge: "not-checked",
    run: "not-checked",
  };
  const source: Partial<BackfillAuditInput<T>> = isObject(input) ? input : {};
  const options: unknown = source.options;
  const maxSlots: unknown = isObject(options) && options.maxSlotsPerBatch !== undefined ? options.maxSlotsPerBatch : DEFAULT_BATCH_SLOTS;

  let missingSlots: number | null = null;
  let gaps: SlotRange[] | undefined;
  let union: SlotRange[] | undefined;
  try {
    gaps = copyRanges(source.gaps, "gaps");
    missingSlots = missingSlotCount(gaps);
    union = unionOf(gaps);
  } catch (error) {
    report({ check: "slot-count", code: "gaps-refused", message: "gaps refused: " + message(error) });
    checks["slot-count"] = "fail";
  }

  let canonical: BackfillBatch[] | undefined;
  if (gaps !== undefined && union !== undefined && missingSlots !== null) {
    let swept = 0;
    for (const gap of union) swept += gap.to - gap.from + 1;
    const countFails: BackfillAuditFinding[] = [];
    if (swept !== missingSlots) {
      countFails.push({
        check: "slot-count",
        code: "slot-count-mismatch",
        message: "missingSlotCount says " + missingSlots + " but the gap union holds " + swept,
      });
    }
    try {
      canonical = planBackfill(gaps, { maxSlotsPerBatch: maxSlots as number });
    } catch (error) {
      report({ check: "plan", code: "plan-refused", message: "planBackfill refused: " + message(error) });
      checks.plan = "fail";
    }
    if (canonical !== undefined) {
      const before = findings.length;
      const audited: unknown = source.plan !== undefined ? source.plan : canonical;
      const planned = auditPlanShape(audited, union, maxSlots as number, report);
      checks.plan = findings.length === before ? "pass" : "fail";
      if (planned !== missingSlots) {
        countFails.push({
          check: "slot-count",
          code: "slot-count-mismatch",
          message: "the plan requests " + planned + " slots but missingSlotCount says " + missingSlots,
        });
      }
    }
    findings.push(...countFails);
    checks["slot-count"] = countFails.length === 0 ? "pass" : "fail";
  }

  let unfetchedBatches: number | null = null;
  let duplicateChunks: number | null = null;
  let backfilled: EventEnvelopeLike<T>[] | undefined;
  if (source.chunks !== undefined && canonical !== undefined) {
    const outcome = auditChunks<T>(source.chunks, canonical, report);
    checks.chunks = outcome.status;
    backfilled = outcome.backfilled;
    unfetchedBatches = outcome.unfetched;
    duplicateChunks = outcome.duplicates;
  } else if (source.chunks !== undefined && Array.isArray(source.chunks)) {
    // Without a plan the replies cannot be matched to batches, but their events can still be merged.
    backfilled = source.chunks.flatMap((chunk) => (isObject(chunk) && Array.isArray(chunk.events) ? chunk.events : []));
  }

  let mergedEvents: number | null = null;
  if (source.live !== undefined || backfilled !== undefined) {
    if (source.live !== undefined && !Array.isArray(source.live)) {
      report({ check: "merge", code: "live-refused", message: "live events must be an array" });
      checks.merge = "fail";
    } else {
      const outcome = auditMerge<T>(source.live ?? [], backfilled ?? [], report);
      checks.merge = outcome.status;
      mergedEvents = outcome.merged;
    }
  }

  if (source.run !== undefined && canonical !== undefined) {
    checks.run = auditRun<T>(source.run, canonical, report);
  }

  const statuses = Object.values(checks);
  const verdict = statuses.includes("fail") ? "fail" : statuses.includes("not-checked") ? "incomplete" : "pass";
  return {
    verdict,
    checks,
    findings,
    missingSlots,
    plannedBatches: canonical === undefined ? null : canonical.length,
    unfetchedBatches,
    duplicateChunks,
    mergedEvents,
  };
}
