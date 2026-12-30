import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { pathToFileURL } from "node:url";
// Only the public entry, because that is how a host and a page get the labels.
import {
  ageLiveTapeFreshness,
  applyLiveTapeUpdate,
  createLiveTape,
  eventId,
  liveTapeLabels,
  type FailedTransaction,
  type LiveTape,
  type LiveTapeFreshness,
  type LiveTapePolicy,
  type LiveTapeStep,
  type StreamCommitment,
} from "../src/index.js";

const MAX_AGE_MS = 15_000;
const BOUND = 150;

/** A tape with a clock that moves only when the test says so. */
interface Bench {
  readonly tape: LiveTape;
  wait(ms: number): void;
  setTime(ms: number): void;
  label(): LiveTapeFreshness;
  /** Every label by signature, as a page computes them. */
  labels(): Record<string, string>;
}

function bench(policy: Partial<LiveTapePolicy> = {}): Bench {
  let time = 1_000_000;
  const tape = createLiveTape({
    network: "synthetic", maxTrades: 100, maxUnfinalizedSlots: BOUND, maxSubscribers: 4, maxQueuedUpdates: 50,
    now: () => time, ...policy,
  });
  return {
    tape,
    wait(ms) { time += ms; },
    setTime(ms) { time = ms; },
    label: () => tape.freshness(MAX_AGE_MS),
    labels: () => ({ ...liveTapeLabels(tape.snapshot(), tape.freshness(MAX_AGE_MS)) }),
  };
}

interface Spec { slot?: number; at?: number; index?: number; level?: StreamCommitment; size?: bigint }

function deliver(tape: LiveTape, signature: string, spec: Spec = {}): LiveTapeStep {
  const { slot = 100, at, index = 0, level = "processed", size = 10n } = spec;
  return tape.observe({
    commitment: level,
    event: {
      id: eventId(signature, index, "pumpfun", "trade"), kind: "trade", source: "pumpfun", slot, index, signature,
      ...(at === undefined ? {} : { transactionIndex: at }), blockTime: 1_790_000_000 + slot, mint: "mint-a",
      payload: { price: 2, baseSize: size, quoteSize: 20n, quoteMint: "sol", side: "buy", trader: "wallet-a" },
    },
  });
}

const status = (signature: string, level: StreamCommitment, slot = 100, observedSlot = slot) =>
  ({ kind: "status" as const, signature, level, slot, observedSlot });
const clock = (observedSlot: number) => ({ kind: "clock" as const, observedSlot });
const levels = (tape: LiveTape): string[] => tape.snapshot().rows.map(({ signature, commitment }) => signature + " " + commitment);

describe("tape freshness: empty, live and stale", () => {
  test("a tape without trades is empty at any age, never live", () => {
    const { tape, wait, label, labels } = bench();
    assert.deepEqual(label(), { label: "empty", revision: 0, ageMs: null, maxAgeMs: MAX_AGE_MS, awaiting: [], rolledBack: [] });
    // Signs of life from the chain are no trades.
    tape.notice(clock(100));
    tape.notice(status("sig-x", "finalized"));
    tape.observe({ event: undefined, commitment: "processed" } as never);
    tape.rollback({ slot: 99 });
    assert.equal(label().label, "empty");
    wait(MAX_AGE_MS * 10);
    assert.equal(label().label, "empty");
    assert.deepEqual(labels(), {});
  });

  test("a tape that lost its last row is empty again", () => {
    const { tape, label } = bench({ maxUnfinalizedSlots: 5 });
    tape.notice(clock(100));
    deliver(tape, "sig-a");
    assert.equal(label().label, "live");
    tape.notice(clock(106));
    assert.deepEqual([label().label, label().revision], ["empty", 2]);
  });

  test("a tape is live up to the age limit and stale one millisecond later", () => {
    const { tape, wait, label, labels } = bench();
    deliver(tape, "sig-a");
    deliver(tape, "sig-f", { level: "finalized" });
    assert.deepEqual(label(), { label: "live", revision: 2, ageMs: 0, maxAgeMs: MAX_AGE_MS, awaiting: [], rolledBack: [] });
    wait(MAX_AGE_MS);
    assert.deepEqual([label().label, label().ageMs, labels()], ["live", MAX_AGE_MS, { "sig-a": "live", "sig-f": "live" }]);
    wait(1);
    // Finality does not help: the label is about the feed.
    assert.deepEqual([label().label, label().ageMs, labels()],
      ["stale", MAX_AGE_MS + 1, { "sig-a": "stale", "sig-f": "stale" }]);
    deliver(tape, "sig-b", { slot: 101 });
    assert.deepEqual([label().label, labels()["sig-a"]], ["live", "live"]);
  });

  test("a failed transaction, a higher commitment and a filled field are updates too", () => {
    const failure: FailedTransaction = { signature: "sig-f", slot: 100, source: "pumpfun", commitment: "processed" };
    const updates: Array<(tape: LiveTape) => LiveTapeStep> = [
      (tape) => tape.observeFailure(failure),
      (tape) => tape.notice(status("sig-a", "confirmed")),
      (tape) => deliver(tape, "sig-a", { at: 3 }),
    ];
    for (const update of updates) {
      const { tape, wait, label } = bench();
      deliver(tape, "sig-a");
      wait(MAX_AGE_MS + 1);
      assert.equal(label().label, "stale");
      assert.equal(update(tape).status, "applied");
      assert.deepEqual([label().label, label().ageMs], ["live", 0]);
    }
  });

  test("nothing but a fresh row makes a stale tape live", () => {
    const { tape, wait, label } = bench({ maxTrades: 3 });
    tape.notice(clock(1_000));
    deliver(tape, "sig-low", { slot: 900, at: 0 });
    deliver(tape, "sig-old", { slot: 998, at: 0, level: "finalized" });
    deliver(tape, "sig-a", { slot: 999, at: 0, level: "confirmed" });
    deliver(tape, "sig-b", { slot: 1_000, at: 0 });
    wait(MAX_AGE_MS + 1);
    const inputs: [string, () => unknown, string][] = [
      ["a new slot", () => tape.notice(clock(1_001)).status, "unchanged"],
      ["a repeat", () => deliver(tape, "sig-b", { slot: 1_000, at: 0 }).status, "unchanged"],
      ["a lower commitment", () => deliver(tape, "sig-a", { slot: 999, at: 0 }).status, "unchanged"],
      ["a dead fork's copy", () => deliver(tape, "sig-a", { slot: 997 }).status, "ignored"],
      ["an evicted trade", () => deliver(tape, "sig-low", { slot: 900, at: 0 }).status, "ignored"],
      ["a status without its trade", () => tape.notice(status("sig-x", "confirmed", 1_001)).status, "ignored"],
      ["another event kind", () => tape.observe({ commitment: "processed", event: { kind: "launch" } } as never).status, "ignored"],
      ["a malformed trade", () => deliver(tape, "sig-c", { slot: -1 }).status, "refused"],
      ["rows that run out of time", () => tape.notice(clock(1_000 + BOUND + 1)).status, "applied"],
    ];
    for (const [name, input, expected] of inputs) {
      assert.equal(input(), expected, name);
      assert.deepEqual([label().label, label().ageMs], ["stale", MAX_AGE_MS + 1], name);
    }
    assert.deepEqual(levels(tape), ["sig-old finalized"]);
  });

  test("history that is loaded late does not make the tape live", () => {
    const { tape, label, labels } = bench();
    tape.notice(clock(1_000));
    // The host fills a new tape from old blocks. Nothing has happened yet that is new.
    assert.equal(deliver(tape, "sig-h", { slot: 1_000 - BOUND - 1, level: "finalized" }).status, "applied");
    assert.deepEqual([label().label, label().ageMs, labels()], ["stale", null, { "sig-h": "stale" }]);
    deliver(tape, "sig-a", { slot: 1_000 - BOUND, level: "finalized" });
    assert.equal(label().label, "live");
    // Without a slot clock the newest row tells how old a block is.
    const other = bench();
    deliver(other.tape, "sig-b", { slot: 1_000 });
    other.wait(MAX_AGE_MS + 1);
    deliver(other.tape, "sig-h", { slot: 1_000 - BOUND - 1, level: "finalized" });
    assert.equal(other.label().label, "stale");
  });

  test("a clock that goes back or fails never makes it live", () => {
    const { tape, setTime, label } = bench();
    deliver(tape, "sig-a");
    for (const time of [999_999, 0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      setTime(time);
      assert.deepEqual([label().label, label().ageMs], ["stale", null], String(time));
    }
    // An update that comes in while the clock is broken never gets an age.
    setTime(Number.NaN);
    deliver(tape, "sig-b");
    setTime(1_000_000);
    assert.deepEqual([label().label, label().ageMs], ["stale", null]);
    deliver(tape, "sig-c");
    assert.deepEqual([label().label, label().ageMs], ["live", 0]);
  });

  test("a bad age limit or clock is refused, and the default clock works", () => {
    const { tape } = bench();
    for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "5", undefined, null]) {
      assert.throws(() => tape.freshness(limit as number), RangeError, String(limit));
    }
    for (const now of [5, null, "now", {}]) assert.throws(() => bench({ now: now as never }), TypeError, String(now));
    const { tape: real } = bench({ now: undefined as never });
    deliver(real, "sig-a");
    // An hour is far more than this test takes.
    assert.equal(real.freshness(3_600_000).label, "live");
  });
});

describe("tape freshness: awaiting a re-read", () => {
  test("a transaction that moved is labelled awaiting until its new block is read", () => {
    const { tape, wait, label, labels } = bench();
    deliver(tape, "sig-a");
    deliver(tape, "sig-b", { slot: 101 });
    tape.notice(status("sig-a", "confirmed", 101));
    assert.deepEqual(tape.awaiting(), ["sig-a"]);
    assert.deepEqual([label().label, label().awaiting, label().rolledBack], ["awaiting", ["sig-a"], []]);
    assert.deepEqual(labels(), { "sig-a": "awaiting", "sig-b": "live" });
    // The age limit does not hide it, and the old block's copy does not answer it.
    wait(MAX_AGE_MS + 1);
    deliver(tape, "sig-a");
    assert.deepEqual([label().label, labels()], ["stale", { "sig-a": "awaiting", "sig-b": "stale" }]);
    deliver(tape, "sig-a", { slot: 101 });
    assert.deepEqual([label().label, labels()], ["live", { "sig-a": "live", "sig-b": "live" }]);
  });

  test("a tape whose only transaction is awaited is awaiting, not empty", () => {
    const { tape, label, labels } = bench({ maxUnfinalizedSlots: 5 });
    tape.notice(clock(100));
    deliver(tape, "sig-a");
    tape.notice(status("sig-a", "confirmed", 101));
    assert.deepEqual([tape.snapshot().rows, label().label, labels()], [[], "awaiting", { "sig-a": "awaiting" }]);
    // It ran out of time, so the host no longer has to read it.
    tape.notice(clock(106));
    assert.deepEqual([label().label, labels()], ["empty", {}]);
  });
});

describe("tape freshness: rollbacks", () => {
  test("after a rollback the affected rows are rolled back and the others stay live", () => {
    const { tape, label, labels } = bench();
    deliver(tape, "sig-a", { slot: 100 });
    deliver(tape, "sig-b", { slot: 101 });
    deliver(tape, "sig-b", { slot: 101, index: 1 });
    deliver(tape, "sig-c", { slot: 102, level: "confirmed" });
    deliver(tape, "sig-f", { slot: 102, level: "finalized" });
    const before = tape.snapshot();
    tape.rollback({ slot: 100 });
    assert.deepEqual([label().label, label().rolledBack], ["rolled-back", ["sig-b", "sig-c"]]);
    const expected = { "sig-a": "live", "sig-b": "rolled-back", "sig-c": "rolled-back", "sig-f": "live" };
    assert.deepEqual(labels(), expected);
    // A page that still shows the old rows marks the same ones, and calls nothing live while it is behind.
    assert.deepEqual({ ...liveTapeLabels(before, label()) }, { ...expected, "sig-a": "stale", "sig-f": "stale" });
  });

  test("a rollback of an awaited transaction leaves it rolled back", () => {
    const { tape, label, labels } = bench();
    deliver(tape, "sig-a");
    tape.notice(status("sig-a", "confirmed", 101));
    tape.rollback({ slot: 100 });
    assert.deepEqual([label().awaiting, label().label, labels()], [[], "rolled-back", { "sig-a": "rolled-back" }]);
  });

  test("a late copy from an abandoned block is shown, but never as live", () => {
    const { tape, wait, label, labels } = bench();
    deliver(tape, "sig-z", { slot: 100 });
    deliver(tape, "sig-a", { slot: 102 });
    tape.rollback({ slot: 100 });
    wait(MAX_AGE_MS + 1);
    // The same trade, a second one of that transaction, and two that the tape had not seen.
    deliver(tape, "sig-a", { slot: 102 });
    deliver(tape, "sig-a", { slot: 102, index: 1 });
    deliver(tape, "sig-b", { slot: 102 });
    deliver(tape, "sig-c", { slot: 101 });
    assert.equal(tape.snapshot().rows.length, 5);
    assert.deepEqual(labels(), { "sig-z": "stale", "sig-a": "rolled-back", "sig-b": "rolled-back", "sig-c": "rolled-back" });
    assert.deepEqual([label().label, label().ageMs], ["stale", MAX_AGE_MS + 1], "they are not news");
    assert.deepEqual(label().rolledBack, ["sig-c", "sig-a", "sig-b"], "each once");
    // A trade at the slot that stays, or above the abandoned blocks, is an ordinary new one.
    deliver(tape, "sig-d", { slot: 100 });
    deliver(tape, "sig-e", { slot: 103 });
    assert.deepEqual([labels()["sig-d"], labels()["sig-e"], label().label], ["live", "live", "rolled-back"]);
  });

  test("a late copy is not live under the label that was sent before it", () => {
    const { tape, label, labels } = bench();
    deliver(tape, "sig-z", { slot: 100 });
    deliver(tape, "sig-a", { slot: 102 });
    const beforeRollback = label();
    tape.rollback({ slot: 100 });
    const afterRollback = label();
    // A trade of the abandoned block that the tape never held. No label sent so far can name it.
    deliver(tape, "sig-b", { slot: 102 });
    assert.deepEqual({ ...liveTapeLabels(tape.snapshot(), afterRollback) },
      { "sig-z": "stale", "sig-a": "rolled-back", "sig-b": "stale" });
    // One read brings the rollback and the late copy together.
    deliver(tape, "sig-a", { slot: 102 });
    assert.deepEqual({ ...liveTapeLabels(tape.snapshot(), beforeRollback) },
      { "sig-z": "stale", "sig-a": "stale", "sig-b": "stale" });
    assert.deepEqual(labels(), { "sig-z": "live", "sig-a": "rolled-back", "sig-b": "rolled-back" });
  });

  test("a later block or a stronger commitment makes a rolled-back trade live again", () => {
    const proofs: [string, StreamCommitment, Spec, string][] = [
      ["repeat of a processed trade", "processed", { slot: 102 }, "rolled-back"],
      ["earlier block", "processed", { slot: 99 }, "rolled-back"],
      ["later block", "processed", { slot: 103 }, "live"],
      ["confirmed", "processed", { slot: 102, level: "confirmed" }, "live"],
      ["repeat of a confirmed trade", "confirmed", { slot: 102, level: "confirmed" }, "rolled-back"],
      ["weaker than before", "confirmed", { slot: 102 }, "rolled-back"],
      ["finalized", "confirmed", { slot: 102, level: "finalized" }, "live"],
    ];
    for (const [name, level, copy, expected] of proofs) {
      const { tape, label, labels } = bench();
      deliver(tape, "sig-a", { slot: 102, level });
      tape.rollback({ slot: 100 });
      deliver(tape, "sig-a", copy);
      assert.deepEqual([labels(), label().label], [{ "sig-a": expected }, expected], name);
    }
  });

  test("a status proves a late copy that is on the tape", () => {
    const { tape, label, labels } = bench();
    deliver(tape, "sig-a", { slot: 102 });
    tape.rollback({ slot: 100 });
    // A status alone brings no trade back. The host has to read it.
    tape.notice(status("sig-a", "confirmed", 102));
    assert.deepEqual(labels(), { "sig-a": "rolled-back" });
    deliver(tape, "sig-a", { slot: 102 });
    assert.deepEqual(labels(), { "sig-a": "rolled-back" });
    tape.notice(status("sig-a", "confirmed", 102));
    assert.deepEqual([label().label, labels()], ["live", { "sig-a": "live" }]);
  });

  test("after a second rollback the first one's late copies are still not live", () => {
    const { tape, labels } = bench();
    deliver(tape, "sig-a", { slot: 102 });
    tape.rollback({ slot: 100 });
    deliver(tape, "sig-a", { slot: 104 });
    assert.deepEqual(labels(), { "sig-a": "live" });
    deliver(tape, "sig-b", { slot: 102 });
    tape.rollback({ slot: 103 });
    deliver(tape, "sig-a", { slot: 102 });
    deliver(tape, "sig-c", { slot: 102 });
    assert.deepEqual(labels(), { "sig-a": "rolled-back", "sig-b": "rolled-back", "sig-c": "rolled-back" });
  });

  test("a transaction that is rolled back twice is listed once", () => {
    const { tape, label } = bench();
    for (let round = 0; round < 3; round += 1) {
      deliver(tape, "sig-a", { slot: 102 });
      tape.rollback({ slot: 100 });
      assert.deepEqual(label().rolledBack, ["sig-a"]);
    }
  });

  test("a rolled-back transaction that a status finds elsewhere is only awaited", () => {
    const { tape, label, labels } = bench({ maxTrades: 1 });
    deliver(tape, "sig-a", { slot: 102 });
    tape.rollback({ slot: 100 });
    deliver(tape, "sig-a", { slot: 102 });
    tape.notice(status("sig-a", "confirmed", 104));
    assert.deepEqual([label().label, label().awaiting, label().rolledBack], ["awaiting", ["sig-a"], []]);
    // Newer trades took its place before it was read. The tape has nothing left to say.
    deliver(tape, "sig-b", { slot: 105 });
    assert.deepEqual([label().label, labels()], ["live", { "sig-b": "live" }]);
  });

  test("a rolled-back trade that is final in a block too old for the tape is settled", () => {
    const { tape, label, labels } = bench({ maxTrades: 1 });
    deliver(tape, "sig-b", { slot: 95, at: 0, level: "finalized" });
    deliver(tape, "sig-a", { slot: 102, at: 0 });
    tape.rollback({ slot: 100 });
    assert.deepEqual([label().label, labels()], ["rolled-back", { "sig-a": "rolled-back" }]);
    assert.deepEqual(deliver(tape, "sig-a", { slot: 90, at: 0, level: "finalized" }), { status: "ignored", reason: "older-than-tape" });
    assert.deepEqual([label().label, labels()], ["empty", {}]);
  });

  test("the tape recovers when a rolled-back transaction can no longer land", () => {
    const { tape, label, labels } = bench();
    tape.notice(clock(103));
    deliver(tape, "sig-a", { slot: 100, level: "finalized" });
    deliver(tape, "sig-b", { slot: 102 });
    tape.rollback({ slot: 101 });
    tape.notice(clock(102 + BOUND));
    assert.deepEqual([label().label, labels()["sig-b"]], ["rolled-back", "rolled-back"]);
    tape.notice(clock(103 + BOUND));
    assert.deepEqual([label().label, labels()], ["live", { "sig-a": "live" }]);
    // Its copy is still no proof, however late it comes.
    deliver(tape, "sig-b", { slot: 102 });
    assert.equal(labels()["sig-b"], "rolled-back");
  });

  test("a proven trade that is evicted later is not rolled back any more", () => {
    const { tape, label, labels } = bench({ maxTrades: 1 });
    deliver(tape, "sig-a", { slot: 102, at: 0 });
    tape.rollback({ slot: 100 });
    deliver(tape, "sig-a", { slot: 103, at: 0 });
    deliver(tape, "sig-b", { slot: 104, at: 0 });
    assert.deepEqual([label().label, labels()], ["live", { "sig-b": "live" }]);
  });
});

describe("tape freshness: evicted trades", () => {
  /** sig-a is final in slot 100 and has made room for sig-b and sig-c. */
  function evicted(): Bench {
    const made = bench({ maxTrades: 2 });
    deliver(made.tape, "sig-a", { slot: 100, at: 5, level: "finalized" });
    deliver(made.tape, "sig-b", { slot: 100, at: 8, level: "finalized" });
    deliver(made.tape, "sig-c", { slot: 101, at: 0, level: "finalized" });
    assert.deepEqual(levels(made.tape), ["sig-c finalized", "sig-b finalized"]);
    return made;
  }

  test("an evicted finalized trade never comes back from its own block at any level", () => {
    const { tape, wait, label, labels } = evicted();
    wait(MAX_AGE_MS + 1);
    const before = tape.snapshot();
    for (const level of ["processed", "confirmed", "finalized"] as const) {
      for (const at of [5, undefined]) {
        assert.deepEqual(deliver(tape, "sig-a", { slot: 100, level, ...(at === undefined ? {} : { at }) }),
          { status: "ignored", reason: "older-than-tape" }, level + " " + String(at));
      }
    }
    assert.equal(tape.snapshot(), before);
    assert.deepEqual([label().label, labels()], ["stale", { "sig-b": "stale", "sig-c": "stale" }]);
  });

  test("a dead fork's copy from a newer block is never live at any level", () => {
    const { tape, label, labels } = evicted();
    for (const level of ["processed", "confirmed"] as const) {
      deliver(tape, "sig-a", { slot: 102, level });
      assert.deepEqual([labels(), label().label], [{ "sig-c": "live", "sig-a": "rolled-back" }, "rolled-back"], level);
    }
    const ghost = evicted();
    deliver(ghost.tape, "sig-a", { slot: 102 });
    // Finality names the old block again, without a position. The ghost leaves and nothing waits for it.
    assert.equal(ghost.tape.notice(status("sig-a", "finalized", 100, 102)).status, "applied");
    assert.deepEqual([ghost.labels(), ghost.tape.awaiting(), ghost.label().label], [{ "sig-c": "live" }, [], "live"]);
  });

  test("an evicted trade that returns is not live under the label that was sent before it", () => {
    const { tape, label, labels } = evicted();
    const sent = label();
    assert.equal(sent.label, "live");
    deliver(tape, "sig-a", { slot: 102 });
    for (const elapsed of [0, MAX_AGE_MS]) {
      assert.deepEqual({ ...liveTapeLabels(tape.snapshot(), ageLiveTapeFreshness(sent, elapsed)) },
        { "sig-c": "stale", "sig-a": "stale" }, String(elapsed));
    }
    assert.deepEqual(labels(), { "sig-c": "live", "sig-a": "rolled-back" });
  });

  test("a held trade that is final in an older block never returns as live", () => {
    const finality: [string, (tape: LiveTape) => LiveTapeStep][] = [
      ["status", (tape) => tape.notice(status("sig-a", "finalized", 99, 103))],
      ["trade", (tape) => deliver(tape, "sig-a", { slot: 99, at: 0, level: "finalized" })],
    ];
    for (const [name, settle] of finality) {
      const { tape, label, labels } = bench({ maxTrades: 2 });
      deliver(tape, "sig-b", { slot: 100, at: 0, level: "finalized" });
      deliver(tape, "sig-c", { slot: 101, at: 0, level: "finalized" });
      deliver(tape, "sig-a", { slot: 103, at: 0 });
      assert.deepEqual(labels(), { "sig-c": "live", "sig-a": "live" }, name);
      assert.equal(settle(tape).status, "applied", name);
      assert.deepEqual([labels(), label().label], [{ "sig-c": "live" }, "live"], name);
      for (const level of ["processed", "confirmed"] as const) {
        deliver(tape, "sig-a", { slot: 103, at: 0, level });
        assert.deepEqual([labels(), label().label],
          [{ "sig-c": "live", "sig-a": "rolled-back" }, "rolled-back"], name + " " + level);
      }
    }
  });

  test("the memory of departed trades is bounded and keeps the newest", () => {
    const { tape, label } = bench({ maxTrades: 3 });
    for (let n = 0; n < 500; n += 1) {
      deliver(tape, "sig-" + n, { slot: 1_001 + n % 7 });
      tape.rollback({ slot: 1_000 });
      assert.ok(label().rolledBack.length <= 3);
    }
    assert.deepEqual(label().rolledBack, ["sig-497", "sig-498", "sig-499"]);
    // Trades 7 to 9 stay on this tape, and it remembers 4 to 6.
    for (const [signature, expected] of [["sig-6", "rolled-back"], ["sig-4", "rolled-back"], ["sig-3", "live"]] as const) {
      const final = bench({ maxTrades: 3 });
      for (let n = 0; n < 10; n += 1) deliver(final.tape, "sig-" + n, { slot: 100 + n, at: 0, level: "finalized" });
      deliver(final.tape, signature, { slot: 110 });
      assert.equal(final.labels()[signature], expected, signature);
    }
  });
});

describe("tape freshness: the page", () => {
  test("a page that hears nothing turns its own label stale", () => {
    const { tape, label } = bench();
    deliver(tape, "sig-a");
    deliver(tape, "sig-b", { slot: 101 });
    tape.notice(status("sig-a", "confirmed", 101));
    // What arrives is JSON.
    const sent = JSON.parse(JSON.stringify(label())) as LiveTapeFreshness;
    assert.deepEqual(sent, label());
    assert.deepEqual(ageLiveTapeFreshness(sent, 0), sent);
    assert.deepEqual(ageLiveTapeFreshness(sent, MAX_AGE_MS), { ...sent, ageMs: MAX_AGE_MS });
    const late = ageLiveTapeFreshness(sent, MAX_AGE_MS + 0.5);
    assert.deepEqual(late, { ...sent, ageMs: MAX_AGE_MS + 0.5, label: "stale" });
    assert.deepEqual({ ...liveTapeLabels(tape.snapshot(), late) }, { "sig-a": "awaiting", "sig-b": "stale" });
    for (const elapsed of [-1, Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
      assert.deepEqual(ageLiveTapeFreshness(sent, elapsed as number), { ...sent, ageMs: null, label: "stale" }, String(elapsed));
    }
    const older = { ...sent, ageMs: 5_000 };
    assert.deepEqual(ageLiveTapeFreshness(older, -1), { ...sent, ageMs: null, label: "stale" });
    // Every field is read once, so the limit that was checked is the limit that is returned.
    let reads = 0;
    const shifting = Object.defineProperty({ ...older }, "maxAgeMs", { enumerable: true, get: () => (reads += 1) * MAX_AGE_MS });
    assert.deepEqual([ageLiveTapeFreshness(shifting, MAX_AGE_MS).label, reads], ["stale", 1]);
    // An unknown age stays unknown, and an empty tape stays empty.
    assert.equal(ageLiveTapeFreshness({ ...sent, ageMs: null, label: "stale" }, 1).label, "stale");
    assert.equal(ageLiveTapeFreshness(bench().label(), MAX_AGE_MS * 2).label, "empty");
  });

  test("a label covers its own revision only, and an unknown label means stale", () => {
    const { tape, label, labels } = bench();
    deliver(tape, "sig-a");
    const sent = label();
    deliver(tape, "sig-b");
    assert.deepEqual({ ...liveTapeLabels(tape.snapshot(), sent) }, { "sig-a": "stale", "sig-b": "stale" });
    assert.deepEqual(labels(), { "sig-a": "live", "sig-b": "live" });
    for (const other of ["empty", "fresh", undefined]) {
      assert.deepEqual({ ...liveTapeLabels(tape.snapshot(), { ...label(), label: other as never }) }, { "sig-a": "stale", "sig-b": "stale" });
    }
  });

  test("labels are frozen, and names from Object.prototype are ordinary signatures", () => {
    const { tape, label } = bench();
    for (const name of ["__proto__", "constructor", "toString"]) deliver(tape, name, { slot: 102 });
    assert.equal(liveTapeLabels(tape.snapshot(), label())["__proto__"], "live");
    tape.rollback({ slot: 100 });
    const labels = liveTapeLabels(tape.snapshot(), label());
    assert.deepEqual(Object.entries(labels),
      [["__proto__", "rolled-back"], ["constructor", "rolled-back"], ["toString", "rolled-back"]]);
    assert.equal(labels["valueOf"], undefined);
    const given = label();
    for (const value of [given, given.awaiting, given.rolledBack, labels]) assert.ok(Object.isFrozen(value));
  });
});

/** A deterministic generator (mulberry32), so every run sees the same traffic. */
function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

describe("tape freshness: random synthetic traffic", () => {
  test("no label calls an old, awaited, rolled-back or returned trade live", () => {
    const RANK: Record<StreamCommitment, number> = { processed: 0, confirmed: 1, finalized: 2 };
    const steps: StreamCommitment[] = ["processed", "processed", "confirmed", "finalized"];
    const tally: Record<string, number> = { live: 0, stale: 0, awaiting: 0, "rolled-back": 0, empty: 0, ghosts: 0, returned: 0 };
    for (let seed = 1; seed <= 40; seed += 1) {
      const next = random(seed);
      const { tape, wait, label } = bench({ maxTrades: 8, maxUnfinalizedSlots: 25 });
      const page = tape.subscribe();
      if (page.status !== "subscribed") throw new Error("refused");
      const first = page.subscription.take();
      if (first.status !== "snapshot") throw new Error("expected a snapshot");
      let held = first.snapshot;
      let previous = label();
      // What the test knows without the labels.
      let silentMs = Number.POSITIVE_INFINITY;
      const taken: Record<string, { slot: number; level: StreamCommitment }> = {};
      const final: Record<string, true> = {};
      let tip = 100;
      for (let step = 0; step < 300; step += 1) {
        const signature = "sig-" + Math.max(0, (step >> 2) - next(8));
        const slot = tip - next(4);
        const before = tape.snapshot().rows;
        const roll = next(24);
        if (roll < 14) deliver(tape, signature, { slot, level: steps[next(4)]!, ...(next(2) === 0 ? {} : { at: Number(signature.slice(4)) }) });
        else if (roll < 17) tape.notice(status(signature, steps[next(4)]!, slot, tip));
        else if (roll < 20) { tip += 1; tape.notice(clock(tip)); }
        else if (roll < 22) {
          const elapsed = next(3) === 0 ? MAX_AGE_MS + 1 : next(4_000);
          wait(elapsed);
          silentMs += elapsed;
        } else {
          const { removed } = tape.rollback({ slot: tip - 1 - next(4) });
          for (const row of before) if (removed.includes(row.id)) taken[row.signature] = { slot: row.slot, level: row.commitment };
        }
        const { rows } = tape.snapshot();
        // Some changes are no news, so the tape can be staler than this.
        if (rows.some((row) => !before.includes(row))) silentMs = 0;

        const given = label();
        const labels = liveTapeLabels(tape.snapshot(), given);
        tally[given.label] = tally[given.label]! + 1;
        assert.equal(given.label === "empty", rows.length + given.awaiting.length + given.rolledBack.length === 0);
        assert.ok(given.ageMs === null || given.ageMs >= silentMs, "never younger than the last change");
        if (silentMs > MAX_AGE_MS && given.label !== "empty") assert.equal(given.label, "stale");
        assert.deepEqual(given.awaiting, tape.awaiting());
        const listed = [...given.awaiting, ...given.rolledBack];
        assert.equal(new Set(listed).size, listed.length, "each signature is listed once");
        for (const each of given.awaiting) assert.equal(labels[each], "awaiting");
        for (const row of rows) {
          const shown = labels[row.signature];
          const lost = taken[row.signature];
          if (lost !== undefined) {
            if (row.slot <= lost.slot && RANK[row.commitment] <= RANK[lost.level]) {
              assert.equal(shown, "rolled-back", row.id);
              tally["ghosts"] = tally["ghosts"]! + 1;
            } else delete taken[row.signature];
          }
          if (row.commitment === "finalized") final[row.signature] = true;
          // The tape is small, so its memory of eight can forget a trade. The seeds keep every return inside it.
          else if (final[row.signature] === true) {
            assert.equal(shown, "rolled-back", row.id);
            tally["returned"] = tally["returned"]! + 1;
          }
          if (shown === "live") assert.ok(silentMs <= MAX_AGE_MS && !given.rolledBack.includes(row.signature));
        }
        for (const lost of Object.keys(taken)) assert.notEqual(labels[lost], "live", lost);

        // A page that follows the updates computes the same labels from what was sent.
        const read = page.subscription.take();
        if (read.status === "updates") for (const update of read.updates) held = applyLiveTapeUpdate(held, update)!;
        assert.deepEqual(liveTapeLabels(held, JSON.parse(JSON.stringify(given)) as LiveTapeFreshness), labels);
        // With the label of the step before, no row is live that the new label rolls back.
        const behind = liveTapeLabels(held, previous);
        for (const each of given.rolledBack) assert.notEqual(behind[each], "live", each);
        previous = given;
      }
    }
    for (const [name, count] of Object.entries(tally)) assert.ok(count > 40, name + " was hardly tested: " + count);
  });
});

// The labels hold public signatures in process memory. Run it from the repo root.
test("the labels allocate nothing that the privacy data map gate counts as storage", async () => {
  const gate = await import(pathToFileURL(join(process.cwd(), "scripts/privacy-data-map.mjs")).href) as {
    storageSignals: (path: string, source: string) => string[];
  };
  const path = "packages/stream/src/stream-tape-freshness-label.ts";
  assert.deepEqual(gate.storageSignals(path, readFileSync(join(process.cwd(), path), "utf8")), []);
});
