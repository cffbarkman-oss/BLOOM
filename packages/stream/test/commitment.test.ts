import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  applyCommitmentNotice,
  expireCommitment,
  stepCommitment,
  type CommitmentBook,
  type CommitmentLevel,
  type CommitmentStatusNotice,
  type CommitmentStep,
  type CommitmentTrack,
} from "../src/commitment.js";

// Synthetic signatures; not real transactions.
const SIG = "synthetic-sig-a";
const OTHER = "synthetic-sig-b";
const policy = { maxUnfinalizedSlots: 150 };

function status(level: CommitmentLevel, slot: number, observedSlot: number, signature = SIG): CommitmentStatusNotice {
  return { kind: "status", signature, level, slot, observedSlot };
}

function accepted(step: CommitmentStep): { track: CommitmentTrack; change: string } {
  assert.equal(step.ok, true, step.ok ? "" : JSON.stringify(step.refusal));
  if (!step.ok) throw new Error("unreachable");
  return step;
}

function refused(step: CommitmentStep): Extract<CommitmentStep, { ok: false }> {
  assert.equal(step.ok, false);
  if (step.ok) throw new Error("unreachable");
  return step;
}

function run(levels: Array<[CommitmentLevel, number, number]>): CommitmentTrack {
  let track: CommitmentTrack | undefined;
  for (const [level, slot, observed] of levels) track = accepted(stepCommitment(track, status(level, slot, observed), policy)).track;
  return track!;
}

describe("stream commitment promotion", () => {
  test("a first notice starts a track at its level", () => {
    for (const level of ["processed", "confirmed"] as const) {
      const step = accepted(stepCommitment(undefined, status(level, 100, 101), policy));
      assert.equal(step.change, "tracked");
      assert.deepEqual(step.track, { signature: SIG, phase: "pending", level, slot: 100, firstObservedSlot: 101 });
    }
    const final = accepted(stepCommitment(undefined, status("finalized", 100, 140), policy));
    assert.equal(final.change, "tracked");
    assert.deepEqual(final.track, {
      signature: SIG, phase: "finalized", level: "finalized", slot: 100, firstObservedSlot: 140, settledAtSlot: 140,
    });
  });

  test("processed -> confirmed -> finalized promotes one step at a time", () => {
    const processed = accepted(stepCommitment(undefined, status("processed", 100, 100), policy)).track;
    const confirmed = accepted(stepCommitment(processed, status("confirmed", 100, 102), policy));
    assert.equal(confirmed.change, "promoted");
    assert.equal(confirmed.track.level, "confirmed");
    assert.equal(confirmed.track.phase, "pending");
    assert.equal(confirmed.track.firstObservedSlot, 100);
    const finalized = accepted(stepCommitment(confirmed.track, status("finalized", 100, 132), policy));
    assert.equal(finalized.change, "promoted");
    assert.deepEqual(finalized.track, {
      signature: SIG, phase: "finalized", level: "finalized", slot: 100, firstObservedSlot: 100, settledAtSlot: 132,
    });
    assert.equal(processed.level, "processed", "input track is not mutated");
  });

  test("processed may promote straight to finalized", () => {
    const processed = run([["processed", 100, 100]]);
    const finalized = accepted(stepCommitment(processed, status("finalized", 100, 133), policy));
    assert.equal(finalized.change, "promoted");
    assert.equal(finalized.track.phase, "finalized");
  });

  test("a repeated notice at the same level and slot is unchanged and returns the same track", () => {
    for (const level of ["processed", "confirmed", "finalized"] as const) {
      const track = run([[level, 100, 100]]);
      const again = accepted(stepCommitment(track, status(level, 100, 120), policy));
      assert.equal(again.change, "unchanged");
      assert.equal(again.track, track);
    }
  });

  test("demotion is refused with a typed refusal and leaves the track as it was", () => {
    const cases: Array<[CommitmentLevel, CommitmentLevel]> = [
      ["confirmed", "processed"], ["finalized", "processed"], ["finalized", "confirmed"],
    ];
    for (const [from, to] of cases) {
      const track = run([[from, 100, 100]]);
      const step = refused(stepCommitment(track, status(to, 100, 101), policy));
      assert.equal(step.track, track);
      assert.deepEqual({ ...step.refusal, message: "" }, { code: "demotion", signature: SIG, from, to, message: "" });
      assert.match(step.refusal.message, new RegExp(from + " -> " + to));
    }
  });

  test("promotion out of processed may move the slot; confirmed and finalized slots are fixed", () => {
    const moved = accepted(stepCommitment(run([["processed", 100, 100]]), status("confirmed", 101, 103), policy));
    assert.equal(moved.change, "promoted");
    assert.equal(moved.track.slot, 101);

    const conflicts: Array<[CommitmentLevel, CommitmentLevel]> = [
      ["processed", "processed"], ["confirmed", "confirmed"], ["confirmed", "finalized"], ["finalized", "finalized"],
    ];
    for (const [held, incoming] of conflicts) {
      const track = run([[held, 100, 100]]);
      const step = refused(stepCommitment(track, status(incoming, 105, 106), policy));
      assert.equal(step.track, track);
      assert.deepEqual({ ...step.refusal, message: "" }, {
        code: "slot-conflict", signature: SIG, level: held, slot: 100, noticeSlot: 105, message: "",
      });
    }
  });

  test("expiry drops a pending track only after more than the bound has passed", () => {
    for (const level of ["processed", "confirmed"] as const) {
      const track = run([[level, 100, 200]]);
      const atBound = accepted(expireCommitment(track, 350, policy));
      assert.equal(atBound.change, "unchanged");
      assert.equal(atBound.track, track);
      const past = accepted(expireCommitment(track, 351, policy));
      assert.equal(past.change, "dropped");
      assert.deepEqual(past.track, {
        signature: SIG, phase: "dropped", level, slot: 100, firstObservedSlot: 200,
        settledAtSlot: 351, dropReason: "not-finalized-within-bound",
      });
    }
  });

  test("expiry counts from the first notice, not from the latest promotion", () => {
    const confirmed = run([["processed", 100, 200], ["confirmed", 100, 340]]);
    assert.equal(accepted(expireCommitment(confirmed, 351, policy)).change, "dropped");
  });

  test("finalized and dropped tracks never expire again", () => {
    const finalized = run([["finalized", 100, 100]]);
    assert.equal(accepted(expireCommitment(finalized, 10_000, policy)).change, "unchanged");
    const dropped = accepted(expireCommitment(run([["processed", 100, 100]]), 251, policy)).track;
    const again = accepted(expireCommitment(dropped, 10_000, policy));
    assert.equal(again.change, "unchanged");
    assert.equal(again.track.settledAtSlot, 251);
  });

  test("a non-final notice observed past the bound drops the track", () => {
    const processed = run([["processed", 100, 100]]);
    const repeat = accepted(stepCommitment(processed, status("processed", 100, 251), policy));
    assert.equal(repeat.change, "dropped");
    assert.equal(repeat.track.level, "processed");
    const promoted = accepted(stepCommitment(processed, status("confirmed", 100, 251), policy));
    assert.equal(promoted.change, "dropped");
    assert.equal(promoted.track.level, "confirmed", "the dropped track keeps the highest level it reached");
  });

  test("a finalized notice observed past the bound is still accepted as finalized", () => {
    const processed = run([["processed", 100, 100]]);
    const finalized = accepted(stepCommitment(processed, status("finalized", 100, 900), policy));
    assert.equal(finalized.change, "promoted");
    assert.equal(finalized.track.phase, "finalized");
  });

  test("any notice after a drop is refused as after-drop, never revived", () => {
    const dropped = accepted(expireCommitment(run([["confirmed", 100, 100]]), 300, policy)).track;
    for (const level of ["processed", "confirmed", "finalized"] as const) {
      const step = refused(stepCommitment(dropped, status(level, 100, 310), policy));
      assert.equal(step.track, dropped);
      assert.deepEqual({ ...step.refusal, message: "" }, {
        code: "after-drop", signature: SIG, level, droppedAtSlot: 300, message: "",
      });
    }
  });

  test("malformed notices are refused as invalid-notice", () => {
    const track = run([["processed", 100, 100]]);
    const bad: CommitmentStatusNotice[] = [
      status("processed", 100, 100, ""),
      { ...status("processed", 100, 100), level: "rooted" as CommitmentLevel },
      status("processed", -1, 100),
      status("processed", 100, 1.5),
      status("processed", Number.MAX_SAFE_INTEGER + 1, 100),
      status("confirmed", 100, 101, OTHER),
    ];
    for (const notice of bad) {
      const step = refused(stepCommitment(track, notice, policy));
      assert.equal(step.refusal.code, "invalid-notice");
      assert.equal(step.track, track);
    }
    assert.equal(refused(expireCommitment(track, -1, policy)).refusal.code, "invalid-notice");
  });

  test("an invalid bound throws before any notice is applied", () => {
    for (const maxUnfinalizedSlots of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => stepCommitment(undefined, status("processed", 1, 1), { maxUnfinalizedSlots }), RangeError);
      assert.throws(() => applyCommitmentNotice({}, { kind: "clock", observedSlot: 1 }, { maxUnfinalizedSlots }), RangeError);
    }
  });

  test("a book applies status and clock notices without mutating its input", () => {
    const empty: CommitmentBook = {};
    const first = applyCommitmentNotice(empty, status("processed", 100, 100), policy);
    assert.deepEqual(first.refusals, []);
    assert.deepEqual(first.changes.map((c) => [c.signature, c.change]), [[SIG, "tracked"]]);
    assert.deepEqual(Object.keys(empty), []);

    const second = applyCommitmentNotice(first.book, status("finalized", 120, 130, OTHER), policy);
    assert.deepEqual(Object.keys(second.book).sort(), [SIG, OTHER]);
    assert.equal(first.book[OTHER], undefined);

    const quiet = applyCommitmentNotice(second.book, { kind: "clock", observedSlot: 250 }, policy);
    assert.equal(quiet.book, second.book, "nothing expired, so the same book comes back");
    assert.deepEqual(quiet.changes, []);

    const tick = applyCommitmentNotice(second.book, { kind: "clock", observedSlot: 251 }, policy);
    assert.deepEqual(tick.changes.map((c) => [c.signature, c.change]), [[SIG, "dropped"]]);
    assert.equal(tick.book[SIG]!.phase, "dropped");
    assert.equal(tick.book[OTHER]!.phase, "finalized");
    assert.equal(second.book[SIG]!.phase, "pending");

    const late = applyCommitmentNotice(tick.book, status("finalized", 100, 260), policy);
    assert.equal(late.book, tick.book);
    assert.deepEqual(late.changes, []);
    assert.deepEqual(late.refusals.map((r) => r.code), ["after-drop"]);

    const demoted = applyCommitmentNotice(tick.book, status("confirmed", 120, 261, OTHER), policy);
    assert.equal(demoted.book, tick.book);
    assert.deepEqual(demoted.refusals.map((r) => r.code), ["demotion"]);
  });

  test("a book refuses malformed clock notices and unknown notice kinds", () => {
    const book = applyCommitmentNotice({}, status("processed", 100, 100), policy).book;
    const badClock = applyCommitmentNotice(book, { kind: "clock", observedSlot: -5 }, policy);
    assert.equal(badClock.book, book);
    assert.deepEqual(badClock.refusals.map((r) => r.code), ["invalid-notice"]);
    const unknown = applyCommitmentNotice(book, { kind: "tick", observedSlot: 999 } as never, policy);
    assert.equal(unknown.book, book);
    assert.deepEqual(unknown.refusals.map((r) => r.code), ["invalid-notice"]);
  });

  test("a book looks up only its own keys", () => {
    const step = applyCommitmentNotice({}, status("processed", 1, 1, "toString"), policy);
    assert.deepEqual(step.refusals, []);
    assert.deepEqual(step.changes.map((c) => c.change), ["tracked"]);
  });
});
