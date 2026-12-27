import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  auditBackfillPlan,
  type BackfillAuditCode,
  type BackfillAuditInput,
  type BackfillAuditReport,
  type BackfillChunk,
} from "../src/backfill-audit.js";
import { BackfillProgress } from "../src/backfill-progress.js";
import { runBackfill, type BackfillRunResult } from "../src/backfill-run.js";
import type { BackfillBatch, EventEnvelopeLike, SlotRange } from "../src/backfill.js";
import { eventId } from "../src/events.js";

// Synthetic devnet-shaped fixtures only: no keys, no network, no real chain data.
type Payload = { synthetic: true; amount?: number };
type Event = EventEnvelopeLike<Payload>;

function occurrence(signature: string, slot: number, amount?: number): Event {
  return {
    id: eventId(signature, 0, "pumpfun", "trade"),
    signature,
    index: 0,
    source: "pumpfun",
    kind: "trade",
    slot,
    payload: amount === undefined ? { synthetic: true } : { synthetic: true, amount },
  };
}

function codes(report: BackfillAuditReport): BackfillAuditCode[] {
  return report.findings.map((finding) => finding.code);
}

/** Runs the real loop against an in-memory provider and returns all audit evidence. */
async function recordRun(
  gaps: SlotRange[],
  maxSlotsPerBatch: number,
  checkpointBefore: SlotRange[],
  failAt?: { from: number; stage: "provider" | "save" },
): Promise<{ chunks: BackfillChunk<Payload>[]; run: NonNullable<BackfillAuditInput<Payload>["run"]> }> {
  const progress = BackfillProgress.fromJSON(checkpointBefore);
  const chunks: BackfillChunk<Payload>[] = [];
  let lastFrom = -1;
  const provider = async (batch: SlotRange): Promise<Event[]> => {
    lastFrom = batch.from;
    if (failAt?.stage === "provider" && failAt.from === batch.from) throw new Error("synthetic provider outage");
    const reply = [occurrence("sig-" + batch.from, batch.from, batch.from), occurrence("sig-end-" + batch.to, batch.to)];
    chunks.push({ range: { from: batch.from, to: batch.to }, events: reply });
    return reply;
  };
  const result = await runBackfill(gaps, progress, provider, {
    commitEvents: () => undefined,
    saveProgress: () => {
      if (failAt?.stage === "save" && failAt.from === lastFrom) throw new Error("synthetic save failure");
    },
  }, { maxSlotsPerBatch });
  return { chunks, run: { checkpointBefore, checkpointAfter: progress.toJSON(), result } };
}

test("a clean recorded run passes every check with exact counts", async () => {
  const gaps = [{ from: 10, to: 19 }, { from: 15, to: 24 }, { from: 40, to: 40 }];
  const recorded = await recordRun(gaps, 4, []);
  const live = [occurrence("sig-live", 30), occurrence("sig-10", 10, 10)];
  const report = auditBackfillPlan({ gaps, options: { maxSlotsPerBatch: 4 }, live, ...recorded });
  assert.deepEqual(report.findings, []);
  assert.equal(report.verdict, "pass");
  assert.deepEqual(report.checks, { "slot-count": "pass", plan: "pass", chunks: "pass", merge: "pass", run: "pass" });
  assert.equal(report.missingSlots, 16);
  assert.equal(report.plannedBatches, 5);
  assert.equal(report.unfetchedBatches, 0);
  assert.equal(report.duplicateChunks, 0);
  // Five batches of two events each, one live-only event; the live copy of sig-10 merges with its replay.
  assert.equal(report.mergedEvents, 11);
});

test("slot arithmetic is exact for overlapping, adjacent and top-of-domain gaps", () => {
  const overlapping = auditBackfillPlan({ gaps: [{ from: 0, to: 9 }, { from: 5, to: 14 }, { from: 15, to: 15 }, { from: 100, to: 100 }] });
  assert.equal(overlapping.missingSlots, 17);
  assert.equal(overlapping.plannedBatches, 2);
  const top = Number.MAX_SAFE_INTEGER;
  const high = auditBackfillPlan({ gaps: [{ from: top - 999, to: top }], options: { maxSlotsPerBatch: 1000 } });
  assert.equal(high.missingSlots, 1000);
  assert.equal(high.plannedBatches, 1);
  assert.equal(high.checks["slot-count"], "pass");
  const whole = auditBackfillPlan({ gaps: [{ from: 0, to: top }] });
  assert.equal(whole.verdict, "fail");
  assert.deepEqual(codes(whole), ["gaps-refused"]);
  assert.match(whole.findings[0].message, /safe integer domain/);
});

test("random gap sets match a brute-force slot count and plan cleanly", () => {
  const gap = fc.tuple(fc.nat({ max: 300 }), fc.nat({ max: 40 })).map(([from, width]) => ({ from, to: from + width }));
  fc.assert(fc.property(fc.array(gap, { maxLength: 8 }), fc.integer({ min: 1, max: 17 }), (gaps, size) => {
    const marked: boolean[] = [];
    for (const { from, to } of gaps) for (let slot = from; slot <= to; slot += 1) marked[slot] = true;
    const brute = marked.filter(Boolean).length;
    const report = auditBackfillPlan({ gaps, options: { maxSlotsPerBatch: size } });
    assert.equal(report.missingSlots, brute);
    assert.equal(report.checks.plan, "pass");
    assert.equal(report.checks["slot-count"], "pass");
    assert.equal(report.verdict, "incomplete");
  }), { numRuns: 300, seed: 1617 });
});

test("inverted, negative, sparse or non-array gaps fail closed and stop every dependent check", () => {
  const cases: unknown[] = [
    [{ from: 9, to: 3 }],
    [{ from: -1, to: 3 }],
    [{ from: 1.5, to: 3 }],
    [, { from: 1, to: 2 }],
    [null],
    { from: 1, to: 2 },
  ];
  for (const gaps of cases) {
    const report = auditBackfillPlan({ gaps: gaps as SlotRange[], run: { checkpointBefore: [], checkpointAfter: [], result: { planned: 0, completed: 0, events: [] } } });
    assert.equal(report.verdict, "fail");
    assert.deepEqual(codes(report), ["gaps-refused"]);
    assert.equal(report.missingSlots, null);
    assert.equal(report.plannedBatches, null);
    assert.deepEqual(report.checks, { "slot-count": "fail", plan: "not-checked", chunks: "not-checked", merge: "not-checked", run: "not-checked" });
  }
});

test("a refused batch size or oversized plan is a plan failure, not an empty plan", () => {
  for (const maxSlotsPerBatch of [0, -4, 2.5, Number.NaN]) {
    const report = auditBackfillPlan({ gaps: [{ from: 0, to: 9 }], options: { maxSlotsPerBatch } });
    assert.equal(report.verdict, "fail");
    assert.deepEqual(codes(report), ["plan-refused"]);
    assert.equal(report.plannedBatches, null);
    assert.equal(report.checks["slot-count"], "pass");
  }
  const huge = auditBackfillPlan({ gaps: [{ from: 0, to: 100_000 }], options: { maxSlotsPerBatch: 1 } });
  assert.deepEqual(codes(huge), ["plan-refused"]);
  assert.match(huge.findings[0].message, /100000 batches/);
});

test("a recorded plan with a repeated or overlapping chunk fails closed", () => {
  const gaps = [{ from: 0, to: 9 }];
  const good: BackfillBatch[] = [{ from: 0, to: 3, slots: 4 }, { from: 4, to: 7, slots: 4 }, { from: 8, to: 9, slots: 2 }];
  assert.equal(auditBackfillPlan({ gaps, options: { maxSlotsPerBatch: 4 }, plan: good }).checks.plan, "pass");

  const repeated = auditBackfillPlan({ gaps, options: { maxSlotsPerBatch: 4 }, plan: [good[0], good[1], good[1], good[2]] });
  assert.deepEqual(codes(repeated), ["plan-overlap"]);
  assert.match(repeated.findings[0].message, /repeats/);
  assert.deepEqual(repeated.findings[0].range, { from: 4, to: 7 });

  const overlapping = auditBackfillPlan({
    gaps, options: { maxSlotsPerBatch: 4 },
    plan: [good[0], { from: 3, to: 6, slots: 4 }, { from: 7, to: 9, slots: 3 }],
  });
  assert.equal(overlapping.verdict, "fail");
  assert.deepEqual(codes(overlapping), ["plan-overlap", "plan-coverage", "slot-count-mismatch"]);
});

test("a recorded plan that skips, strays, mislabels or under-fills slots is named precisely", () => {
  const gaps = [{ from: 0, to: 9 }];
  const options = { maxSlotsPerBatch: 4 };
  const skips = auditBackfillPlan({ gaps, options, plan: [{ from: 0, to: 3, slots: 4 }, { from: 8, to: 9, slots: 2 }] });
  assert.deepEqual(codes(skips), ["plan-coverage", "slot-count-mismatch"]);
  assert.match(skips.findings[1].message, /requests 6 slots but missingSlotCount says 10/);

  const strays = auditBackfillPlan({
    gaps, options,
    plan: [{ from: 0, to: 3, slots: 4 }, { from: 4, to: 7, slots: 4 }, { from: 8, to: 11, slots: 4 }],
  });
  assert.deepEqual(codes(strays), ["plan-coverage", "plan-coverage", "slot-count-mismatch"]);

  const mislabelled = auditBackfillPlan({ gaps, options, plan: [{ from: 0, to: 3, slots: 5 }, { from: 4, to: 7, slots: 4 }, { from: 8, to: 9, slots: 2 }] });
  assert.equal(mislabelled.findings[0].code, "plan-malformed");
  const oversized = auditBackfillPlan({ gaps, options, plan: [{ from: 0, to: 4, slots: 5 }, { from: 5, to: 9, slots: 5 }] });
  assert.deepEqual(codes(oversized).slice(0, 2), ["plan-malformed", "plan-malformed"]);
  const inverted = auditBackfillPlan({ gaps, options, plan: [{ from: 3, to: 0, slots: 4 } as BackfillBatch] });
  assert.equal(inverted.findings[0].code, "plan-malformed");

  const shortFirst = auditBackfillPlan({
    gaps, options,
    plan: [{ from: 0, to: 2, slots: 3 }, { from: 3, to: 6, slots: 4 }, { from: 7, to: 9, slots: 3 }],
  });
  assert.deepEqual(codes(shortFirst), ["plan-not-greedy"]);
  assert.deepEqual(shortFirst.findings[0].range, { from: 0, to: 2 });
});

test("two disagreeing replies for one batch fail closed; an identical retry is only counted", async () => {
  const gaps = [{ from: 0, to: 7 }];
  const options = { maxSlotsPerBatch: 4 };
  const { chunks } = await recordRun(gaps, 4, []);
  const retry = { range: { from: 0, to: 3 }, events: chunks[0].events.map((event) => ({ ...event })) };
  const idempotent = auditBackfillPlan({ gaps, options, chunks: [...chunks, retry] });
  assert.deepEqual(idempotent.findings, []);
  assert.equal(idempotent.duplicateChunks, 1);
  assert.equal(idempotent.checks.chunks, "pass");

  const contradicting = { range: { from: 0, to: 3 }, events: [occurrence("sig-0", 0, 999), chunks[0].events[1]] };
  const conflicting = auditBackfillPlan({ gaps, options, chunks: [...chunks, contradicting] });
  assert.equal(conflicting.verdict, "fail");
  assert.deepEqual(codes(conflicting), ["conflicting-chunk", "replay-conflict"]);
  assert.deepEqual(conflicting.findings[1].fields, ["/payload/amount"]);
  assert.equal(conflicting.duplicateChunks, 0);

  const shorter = { range: { from: 0, to: 3 }, events: [chunks[0].events[0]] };
  const missing = auditBackfillPlan({ gaps, options, chunks: [...chunks, shorter] });
  assert.deepEqual(codes(missing), ["conflicting-chunk"]);
});

test("replies that straddle batches or carry foreign slots are refused", () => {
  const gaps = [{ from: 0, to: 7 }];
  const options = { maxSlotsPerBatch: 4 };
  const straddle = auditBackfillPlan({ gaps, options, chunks: [{ range: { from: 2, to: 5 }, events: [] }] });
  assert.deepEqual(codes(straddle), ["unplanned-chunk"]);
  assert.equal(straddle.unfetchedBatches, 2);

  const foreign = auditBackfillPlan({ gaps, options, chunks: [{ range: { from: 0, to: 3 }, events: [occurrence("sig-x", 6)] }] });
  assert.deepEqual(codes(foreign), ["event-outside-chunk"]);
  assert.equal(foreign.findings[0].id, "sig-x:pumpfun:trade:0");

  const refused = auditBackfillPlan({ gaps, options, chunks: [{ range: { from: 0, to: 3 } } as unknown as BackfillChunk] });
  assert.deepEqual(codes(refused), ["chunks-refused"]);
  const notList = auditBackfillPlan({ gaps, options, chunks: {} as unknown as BackfillChunk[] });
  assert.deepEqual(codes(notList), ["chunks-refused"]);
});

test("a live versus backfill contradiction keeps the live observation and fails the merge", () => {
  const live = [occurrence("sig-2", 2, 1)];
  const chunks = [{ range: { from: 0, to: 3 }, events: [{ ...occurrence("sig-2", 3, 2) }] }];
  const report = auditBackfillPlan({ gaps: [{ from: 0, to: 3 }], live, chunks });
  assert.equal(report.verdict, "fail");
  assert.equal(report.checks.chunks, "pass");
  assert.equal(report.checks.merge, "fail");
  assert.deepEqual(report.findings, [{
    check: "merge",
    code: "replay-conflict",
    message: "occurrence observed at slots 2 and 3 with contradictory fields",
    id: "sig-2:pumpfun:trade:0",
    fields: ["/payload/amount", "/slot"],
  }]);
  assert.equal(report.mergedEvents, 1);

  const legacyLive = [{ ...occurrence("sig-2", 2, 1), id: "sig-2:0" }];
  const legacy = auditBackfillPlan({ gaps: [{ from: 0, to: 3 }], live: legacyLive, chunks: [{ range: { from: 0, to: 3 }, events: [occurrence("sig-2", 2, 1)] }] });
  assert.deepEqual(legacy.findings, []);
  assert.equal(legacy.mergedEvents, 1);
});

test("malformed live events or merge input are refused instead of thrown", () => {
  const notList = auditBackfillPlan({ gaps: [{ from: 0, to: 3 }], live: "events" as unknown as Event[] });
  assert.deepEqual(codes(notList), ["live-refused"]);
  const holdsNull = auditBackfillPlan({ gaps: [{ from: 0, to: 3 }], live: [null as unknown as Event] });
  assert.deepEqual(codes(holdsNull), ["merge-refused"]);
  assert.equal(holdsNull.mergedEvents, null);
  assert.equal(holdsNull.verdict, "fail");
});

test("real runs that finish, fail at the provider or fail at the save reconcile", async () => {
  const gaps = [{ from: 0, to: 11 }];
  const options = { maxSlotsPerBatch: 4 };
  for (const failAt of [undefined, { from: 4, stage: "provider" as const }, { from: 4, stage: "save" as const }]) {
    const recorded = await recordRun(gaps, 4, [], failAt);
    const report = auditBackfillPlan({ gaps, options, ...recorded });
    assert.deepEqual(report.findings, [], "fail stage " + String(failAt?.stage));
    assert.equal(report.checks.run, "pass");
  }
  const resumed = await recordRun(gaps, 4, [{ from: 0, to: 3 }, { from: 9, to: 10 }]);
  assert.equal(resumed.run.result.planned, 2);
  const report = auditBackfillPlan({ gaps, options, run: resumed.run });
  assert.equal(report.checks.run, "pass");
  assert.equal(report.verdict, "incomplete");
});

test("a run report that overclaims, misplaces its failure or its checkpoint fails closed", async () => {
  const gaps = [{ from: 0, to: 11 }];
  const options = { maxSlotsPerBatch: 4 };
  const { run } = await recordRun(gaps, 4, [], { from: 4, stage: "provider" });
  const tamper = (result: Partial<BackfillRunResult<Payload>>, after = run.checkpointAfter) =>
    codes(auditBackfillPlan({ gaps, options, run: { ...run, checkpointAfter: after, result: { ...run.result, ...result } } }));

  assert.deepEqual(tamper({ planned: 2 }), ["run-planned-mismatch"]);
  assert.deepEqual(tamper({ completed: 4 }), ["run-completed-out-of-bounds"]);
  assert.deepEqual(tamper({ completed: -1 }), ["run-completed-out-of-bounds"]);
  assert.deepEqual(tamper({ failed: { range: { from: 8, to: 11 }, error: "x" } }), ["run-failure-mismatch"]);
  assert.deepEqual(tamper({ failed: undefined }), ["run-failure-mismatch"]);
  assert.deepEqual(tamper({ events: [...run.result.events, occurrence("sig-late", 9)] }), ["run-event-outside-batches"]);
  assert.deepEqual(tamper({}, [{ from: 0, to: 7 }]), ["checkpoint-mismatch"]);
  assert.deepEqual(tamper({}, [{ from: 5, to: 2 }]), ["checkpoint-refused"]);
  assert.deepEqual(tamper({ completed: 3, failed: { range: { from: 4, to: 7 }, error: "x" } }, [{ from: 0, to: 11 }]), ["run-failure-mismatch"]);
});

test("missing evidence reads as incomplete; the audit never mutates its input", () => {
  const input: BackfillAuditInput<Payload> = {
    gaps: [{ from: 5, to: 9 }, { from: 0, to: 2 }],
    options: { maxSlotsPerBatch: 2 },
    live: [occurrence("sig-1", 1, 1)],
  };
  const before = structuredClone(input);
  const report = auditBackfillPlan(input);
  assert.deepEqual(input, before);
  assert.equal(report.verdict, "incomplete");
  assert.deepEqual(report.checks, { "slot-count": "pass", plan: "pass", chunks: "not-checked", merge: "pass", run: "not-checked" });
  assert.equal(report.unfetchedBatches, null);
  assert.equal(report.duplicateChunks, null);
  assert.equal(report.plannedBatches, 5);
  assert.equal(auditBackfillPlan(null as unknown as BackfillAuditInput).verdict, "fail");
});
