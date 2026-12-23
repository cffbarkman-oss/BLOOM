import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { buildCandles, type BarSeries } from "@bark/chart";
import { summarizeStreamBackfillAudit, type StreamBackfillAuditInput } from "../src/backfill-commitment-audit.js";
import type { SlotRange } from "../src/backfill.js";
import type { CommitmentLevel, CommitmentStatusNotice } from "../src/commitment.js";
import { eventId, type EventEnvelope } from "../src/events.js";

// Synthetic fixtures only: invented slots, times and signatures. Nothing here reads a network.
const WSOL = "So11111111111111111111111111111111111111112";
// Aligned to one minute, so bar windows start on a bucket.
const T0 = 1_699_920_000;

function event(slot: number, payload: unknown = { price: 1 }, signature = "syn" + slot): EventEnvelope {
  return {
    id: eventId(signature, 0, "pumpfun", "trade"), kind: "trade", source: "pumpfun", slot, transactionIndex: 0,
    index: 0, blockTime: T0 + slot, signature, payload,
  };
}

function notice(signature: string, level: CommitmentLevel, slot: number, observedSlot = slot): CommitmentStatusNotice {
  return { kind: "status", signature, level, slot, observedSlot };
}

function audit(overrides: Partial<StreamBackfillAuditInput> = {}) {
  return summarizeStreamBackfillAudit({
    coverage: { gaps: [], anchors: [] },
    live: [],
    backfilled: [],
    commitment: { notices: [], observedSlot: 1_000, policy: { maxUnfinalizedSlots: 150 } },
    ...overrides,
  });
}

function commitment(notices: CommitmentStatusNotice[], observedSlot = 1_000, maxUnfinalizedSlots = 150) {
  return { notices, observedSlot, policy: { maxUnfinalizedSlots } };
}

function minuteBars(...minutes: number[]): BarSeries {
  const trades = minutes.map((minute) => ({
    timestamp: T0 + minute * 60, price: 1, baseSize: 10n, quoteSize: 100n, quoteMint: WSOL, quoteDecimals: 9,
  }));
  return {
    identity: {
      asset: "BarkAsset1111111111111111111111111111111111", venue: "pumpfun", quoteMint: WSOL, quoteDecimals: 9,
      interval: "1m", dataVersion: "trades@3",
    },
    bars: buildCandles(trades, "1m"),
  };
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

test("a contiguous finalized stream has no findings", () => {
  const live = [100, 101, 102].map((slot) => event(slot));
  const result = audit({
    live,
    commitment: commitment(live.map((item) => notice(item.signature, "finalized", item.slot))),
    bars: { series: minuteBars(0, 1), from: T0, to: T0 + 180 },
  });
  assert.deepEqual(result, {
    health: "no-findings",
    findings: [],
    gaps: { missingSlots: 0, missingSlotsExact: true, spans: [], plan: [] },
    replay: {
      liveEvents: 3, backfilledEvents: 0, mergedEvents: 3, compatibleReplays: 0, conflicts: [], untrackedEvents: 0,
    },
    commitment: {
      signatures: 3, processed: 0, confirmed: 0, finalized: 3, dropped: 0, droppedSignatures: [], refusals: [],
    },
    bars: {
      buckets: 3,
      byCoverage: {
        "no-open-gap": { observed: 2, missing: 1 },
        "stream-gap": { observed: 0, missing: 0 },
        "unbounded-gap": { observed: 0, missing: 0 },
      },
    },
  });
});

test("unsorted overlapping gaps become one exact batched plan", () => {
  const result = audit({
    coverage: { gaps: [{ from: 40, to: 44 }, { from: 10, to: 14 }, { from: 13, to: 16 }], anchors: [] },
    plan: { maxSlotsPerBatch: 3 },
  });
  assert.equal(result.gaps.missingSlots, 12);
  assert.equal(result.gaps.missingSlotsExact, true);
  assert.deepEqual(result.gaps.plan, [
    { from: 10, to: 12, slots: 3 }, { from: 13, to: 15, slots: 3 }, { from: 16, to: 16, slots: 1 },
    { from: 40, to: 42, slots: 3 }, { from: 43, to: 44, slots: 2 },
  ]);
  assert.deepEqual(result.findings, ["unread-slots"]);
  assert.equal(result.health, "incomplete");
});

test("the plan uses the planner's default batch limit", () => {
  const result = audit({ coverage: { gaps: [{ from: 1, to: 501 }], anchors: [] } });
  assert.deepEqual(result.gaps.plan, [{ from: 1, to: 500, slots: 500 }, { from: 501, to: 501, slots: 1 }]);
});

test("filled slots leave the count and the plan", () => {
  const gaps = [{ from: 10, to: 19 }];
  const partly = audit({ coverage: { gaps, filled: [{ from: 12, to: 15 }], anchors: [] } });
  assert.equal(partly.gaps.missingSlots, 6);
  assert.deepEqual(partly.gaps.plan, [{ from: 10, to: 11, slots: 2 }, { from: 16, to: 19, slots: 4 }]);

  const fully = audit({ coverage: { gaps, filled: [{ from: 10, to: 19 }], anchors: [] } });
  assert.deepEqual(fully.gaps, { missingSlots: 0, missingSlotsExact: true, spans: [], plan: [] });
  assert.equal(fully.health, "no-findings");
});

test("an open-ended gap is never counted or reported as zero", () => {
  const openOnly = audit({ coverage: { gaps: [{ from: 50, to: null }], anchors: [] } });
  assert.equal(openOnly.gaps.missingSlots, 0);
  assert.equal(openOnly.gaps.missingSlotsExact, false);
  assert.deepEqual(openOnly.findings, ["open-ended-gap"]);
  assert.equal(openOnly.health, "incomplete");

  // A fill in the middle leaves a known run before it and an open run after it.
  const split = audit({
    coverage: { gaps: [{ from: 50, to: null }], filled: [{ from: 60, to: 69 }], anchors: [{ slot: 49, blockTime: T0 }] },
  });
  assert.equal(split.gaps.missingSlots, 10);
  assert.equal(split.gaps.missingSlotsExact, false);
  assert.deepEqual(split.gaps.plan, [{ from: 50, to: 59, slots: 10 }]);
  assert.deepEqual(split.gaps.spans, [
    { coverage: "unbounded-gap", slots: { from: 50, to: 59 }, from: T0, to: null },
    { coverage: "unbounded-gap", slots: { from: 70, to: null }, from: T0, to: null },
  ]);
  assert.deepEqual(split.findings, ["unread-slots", "open-ended-gap"]);
});

test("agreeing replays are separated from contradicting ones", () => {
  const first = event(100, { price: 1 });
  const other = event(101, { price: 5 });
  const result = audit({
    live: [first, other],
    backfilled: [event(100, { price: 1 }), event(100, { price: 2, "a/b": 1 }), event(102)],
    commitment: commitment([100, 101, 102].map((slot) => notice("syn" + slot, "finalized", slot))),
  });
  assert.deepEqual(result.replay, {
    liveEvents: 2,
    backfilledEvents: 3,
    mergedEvents: 3,
    compatibleReplays: 1,
    conflicts: [{ id: first.id, fields: ["/payload/price"], firstSlot: 100, incomingSlot: 100 }],
    untrackedEvents: 0,
  });
  assert.deepEqual(result.findings, ["replay-conflict"]);
  assert.equal(result.health, "conflicted");
});

test("a replay in another slot conflicts and names both slots", () => {
  const moved = { ...event(107, { price: 1 }, "syn100"), blockTime: T0 + 100 };
  const result = audit({ live: [event(100)], backfilled: [moved] });
  assert.deepEqual(result.replay.conflicts, [
    { id: "syn100:pumpfun:trade:0", fields: ["/slot"], firstSlot: 100, incomingSlot: 107 },
  ]);
});

test("a legacy replay id matches its qualified live event", () => {
  const live = event(100);
  const result = audit({ live: [live], backfilled: [{ ...live, id: eventId("syn100", 0) }] });
  assert.equal(result.replay.mergedEvents, 1);
  assert.equal(result.replay.compatibleReplays, 1);
  assert.deepEqual(result.replay.conflicts, []);
});

test("commitment counts follow each signature's highest level", () => {
  const result = audit({
    commitment: commitment([
      notice("a", "processed", 900), notice("b", "processed", 900), notice("c", "processed", 900),
      notice("b", "confirmed", 900, 910), notice("c", "confirmed", 900, 910), notice("c", "finalized", 900, 940),
    ]),
  });
  assert.deepEqual(result.commitment, {
    signatures: 3, processed: 1, confirmed: 1, finalized: 1, dropped: 0, droppedSignatures: [], refusals: [],
  });
  assert.equal(result.health, "no-findings");
});

test("a signature expires only once its bound has passed", () => {
  const notices = [
    notice("z", "processed", 100), notice("a", "confirmed", 100), notice("done", "finalized", 100),
  ];
  const atBound = audit({ commitment: commitment(notices, 110, 10) });
  assert.equal(atBound.commitment.dropped, 0);
  assert.equal(atBound.health, "no-findings");

  const past = audit({ commitment: commitment(notices, 111, 10) });
  assert.deepEqual(past.commitment, {
    signatures: 3, processed: 0, confirmed: 0, finalized: 1, dropped: 2, droppedSignatures: ["a", "z"], refusals: [],
  });
  assert.deepEqual(past.findings, ["commitment-expired"]);
  assert.equal(past.health, "incomplete");
});

test("a notice after a drop needs reconciliation", () => {
  const result = audit({
    commitment: commitment([
      notice("a", "processed", 100), notice("a", "processed", 100, 111), notice("a", "finalized", 100, 120),
    ], 120, 10),
  });
  assert.equal(result.commitment.finalized, 0);
  assert.deepEqual(result.commitment.droppedSignatures, ["a"]);
  assert.deepEqual(result.commitment.refusals.map((refusal) => refusal.code), ["after-drop"]);
  assert.deepEqual(result.findings, ["commitment-expired", "commitment-after-drop"]);
});

test("a late lower level is listed but is not a finding", () => {
  const result = audit({ commitment: commitment([notice("a", "finalized", 100), notice("a", "processed", 100)]) });
  assert.deepEqual(result.commitment.refusals.map((refusal) => refusal.code), ["demotion"]);
  assert.equal(result.commitment.finalized, 1);
  assert.deepEqual(result.findings, []);
});

test("two finalized slots for one signature are a conflict", () => {
  const result = audit({ commitment: commitment([notice("a", "finalized", 100), notice("a", "finalized", 101)]) });
  assert.deepEqual(result.commitment.refusals.map((refusal) => refusal.code), ["slot-conflict"]);
  assert.deepEqual(result.findings, ["commitment-slot-conflict"]);
  assert.equal(result.health, "conflicted");
});

test("a malformed notice is a finding and creates no track", () => {
  const unknownLevel = { ...notice("a", "processed", 100), level: "rooted" } as unknown as CommitmentStatusNotice;
  // Its observed slot is past the audit clock, but a malformed notice is no evidence of time.
  const result = audit({ commitment: commitment([unknownLevel, notice("", "finalized", 100, 5_000)]) });
  assert.equal(result.commitment.signatures, 0);
  assert.deepEqual(result.commitment.refusals.map((refusal) => refusal.code), ["invalid-notice", "invalid-notice"]);
  assert.deepEqual(result.findings, ["commitment-invalid-notice"]);
});

test("signatures named like object members stay ordinary keys", () => {
  const names = ["__proto__", "constructor", "toString"];
  const live = names.map((name) => event(100, { price: 1 }, name));
  assert.equal(audit({ live }).replay.untrackedEvents, 3);
  const tracked = audit({ live, commitment: commitment(names.map((name) => notice(name, "finalized", 100))) });
  assert.equal(tracked.commitment.finalized, 3);
  assert.equal(tracked.replay.untrackedEvents, 0);
});

test("an event needs commitment evidence at its own slot", () => {
  const result = audit({
    live: [event(100), event(101), event(102)],
    // Slot 101 has no track. The last track names a different block.
    commitment: commitment([notice("syn100", "finalized", 100), notice("syn102", "finalized", 103)]),
  });
  assert.equal(result.replay.untrackedEvents, 2);
  assert.deepEqual(result.findings, ["untracked-events"]);
  assert.equal(result.health, "incomplete");
});

test("bar buckets split by gap label and by bar presence", () => {
  const coverage = {
    gaps: [{ from: 110, to: 119 }, { from: 200, to: null }],
    anchors: [{ slot: 109, blockTime: T0 + 65 }, { slot: 120, blockTime: T0 + 130 }, { slot: 199, blockTime: T0 + 245 }],
  };
  const result = audit({ coverage, bars: { series: minuteBars(0, 1, 5), from: T0, to: T0 + 360 } });
  // The bounded gap reaches minutes 1 and 2. The open one runs from minute 4 to the window edge.
  assert.deepEqual(result.bars, {
    buckets: 6,
    byCoverage: {
      "no-open-gap": { observed: 1, missing: 1 },
      "stream-gap": { observed: 1, missing: 1 },
      "unbounded-gap": { observed: 1, missing: 1 },
    },
  });
  assert.deepEqual(result.gaps.spans[0], {
    coverage: "stream-gap", slots: { from: 110, to: 119 }, from: T0 + 65, to: T0 + 130,
  });
  assert.equal(audit({ coverage }).bars, null);
});

test("findings keep one fixed order when everything is wrong", () => {
  const result = audit({
    coverage: { gaps: [{ from: 300, to: null }, { from: 10, to: 11 }], anchors: [] },
    live: [event(100, { price: 1 })],
    backfilled: [event(100, { price: 2 })],
    commitment: commitment([
      notice("", "processed", 1), notice("late", "processed", 1), notice("late", "processed", 1, 50),
      notice("late", "finalized", 1, 51), notice("two", "finalized", 1), notice("two", "finalized", 2),
    ], 60, 10),
  });
  assert.deepEqual(result.findings, [
    "unread-slots", "open-ended-gap", "replay-conflict", "commitment-slot-conflict", "commitment-expired",
    "commitment-after-drop", "commitment-invalid-notice", "untracked-events",
  ]);
  assert.equal(result.health, "conflicted");
});

test("malformed input throws instead of reading as healthy", () => {
  const range = { name: "RangeError" };
  assert.throws(() => audit({ coverage: { gaps: [{ from: 5, to: 4 }], anchors: [] } }), range);
  assert.throws(() => audit({ plan: { maxSlotsPerBatch: 0 } }), range);
  assert.throws(() => audit({ live: [{ ...event(1), slot: Number.NaN }] }), /negative-slot/);
  assert.throws(() => audit({ backfilled: [{ ...event(1), signature: "" }] }), /empty-signature/);
  assert.throws(() => audit({ live: new Set([event(1)]) as unknown as EventEnvelope[] }), TypeError);
  assert.throws(() => audit({ commitment: commitment("abc" as unknown as CommitmentStatusNotice[]) }), TypeError);
  // The slot and the policy are checked even when there are no notices.
  assert.throws(() => audit({ commitment: commitment([], -1) }), range);
  assert.throws(() => audit({ commitment: commitment([], Number.NaN) }), range);
  assert.throws(() => audit({ commitment: commitment([], 10, 0) }), range);
  assert.throws(() => audit({ bars: { series: minuteBars(0), from: T0 + 1, to: T0 + 60 } }), /aligned/);
});

test("an audit clock behind its own notices is refused", () => {
  const notices = [notice("a", "processed", 100, 120)];
  assert.throws(() => audit({ commitment: commitment(notices, 119) }), /observedSlot 119 is behind/);
  assert.equal(audit({ commitment: commitment(notices, 120) }).commitment.processed, 1);
});

test("a frozen input gives the same summary twice", () => {
  const input = deepFreeze<StreamBackfillAuditInput>({
    coverage: { gaps: [{ from: 30, to: 35 }, { from: 10, to: 12 }], filled: [{ from: 31, to: 31 }], anchors: [] },
    live: [event(20), event(9)],
    backfilled: [event(20, { price: 3 })],
    commitment: commitment([notice("syn20", "processed", 20), notice("syn9", "confirmed", 9)], 30, 15),
  });
  const once = summarizeStreamBackfillAudit(input);
  assert.deepEqual(summarizeStreamBackfillAudit(input), once);
  assert.equal(once.gaps.missingSlots, 8);
  assert.deepEqual(once.commitment.droppedSignatures, ["syn9"]);
});

test("the plan reads exactly the unread slots for any gaps", () => {
  const ranges = fc.array(
    fc.tuple(fc.nat(60), fc.nat(12)).map(([from, length]): SlotRange => ({ from, to: from + length })), { maxLength: 8 },
  );
  fc.assert(fc.property(ranges, ranges, fc.integer({ min: 1, max: 7 }), (gaps, filled, maxSlotsPerBatch) => {
    // A slot-by-slot oracle that shares no code with the range arithmetic.
    const holds = (list: SlotRange[], slot: number): boolean => list.some(({ from, to }) => from <= slot && slot <= to);
    const expected = Array.from({ length: 80 }, (_, slot) => slot).filter((slot) => holds(gaps, slot) && !holds(filled, slot));
    const result = audit({ coverage: { gaps, filled, anchors: [] }, plan: { maxSlotsPerBatch } });
    const planned = result.gaps.plan.flatMap(({ from, to }) => Array.from({ length: to - from + 1 }, (_, i) => from + i));
    assert.deepEqual(planned, expected);
    assert.equal(result.gaps.missingSlots, expected.length);
    assert.ok(result.gaps.plan.every((batch) => batch.slots <= maxSlotsPerBatch));
    assert.equal(result.health, expected.length === 0 ? "no-findings" : "incomplete");
  }), { numRuns: 200, seed: 820 });
});
