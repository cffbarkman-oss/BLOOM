import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { pathToFileURL } from "node:url";
// Only the public entry, because that is how a host and a page get the labels.
import {
  ageLiveTapeFreshness,
  applyLiveTapeUpdate,
  createGapDetector,
  createLiveTape,
  eventId,
  liveTapeLabels,
  type FailedTransaction,
  type LiveTape,
  type LiveTapeFreshness,
  type LiveTapeGaps,
  type LiveTapePolicy,
  type LiveTapeStep,
  type StreamCommitment,
} from "../src/index.js";

const MAX_AGE_MS = 15_000;
const BOUND = 150;
/** Unix seconds. The wall clock starts here, and every block has this time unless a test says otherwise. */
const START = 1_790_000_000;

/** A tape whose clocks move only when the test says so: arrival clock, wall clock and chain slots. */
interface Bench {
  readonly tape: LiveTape;
  /** Time passes on both clocks. Then the chain reports this slot, if one is given. */
  wait(ms: number, slot?: number): void;
  /** Sets the arrival clock only. */
  setTime(ms: number): void;
  /** Sets the wall clock only, in milliseconds after START. */
  setWall(ms: number): void;
  /** Without an argument, the feed has no gap. */
  label(gaps?: LiveTapeGaps): LiveTapeFreshness;
  /** Every label by signature, as a page computes them. */
  labels(gaps?: LiveTapeGaps): Record<string, string>;
}

/** The chain has reported firstSlot. Null: it has reported nothing yet. */
function bench(policy: Partial<LiveTapePolicy> = {}, firstSlot: number | null = 90): Bench {
  let time = 1_000_000;
  let wall = START * 1_000;
  const tape = createLiveTape({
    network: "synthetic", maxTrades: 100, maxUnfinalizedSlots: BOUND, maxSubscribers: 4, maxQueuedUpdates: 50,
    now: () => time, wallNow: () => wall, ...policy,
  });
  if (firstSlot !== null) tape.notice(clock(firstSlot));
  return {
    tape,
    wait(ms, slot) {
      time += ms;
      wall += ms;
      if (slot !== undefined) tape.notice(clock(slot));
    },
    setTime(ms) { time = ms; },
    setWall(ms) { wall = START * 1_000 + ms; },
    label: (gaps = []) => tape.freshness(MAX_AGE_MS, gaps),
    labels: (gaps = []) => ({ ...liveTapeLabels(tape.snapshot(), tape.freshness(MAX_AGE_MS, gaps)) }),
  };
}

/** `time` is the block time in seconds after START. */
interface Spec { slot?: number; time?: number; at?: number; index?: number; level?: StreamCommitment; size?: bigint }

function deliver(tape: LiveTape, signature: string, spec: Spec = {}): LiveTapeStep {
  const { slot = 100, time = 0, at, index = 0, level = "processed", size = 10n } = spec;
  return tape.observe({
    commitment: level,
    event: {
      id: eventId(signature, index, "pumpfun", "trade"), kind: "trade", source: "pumpfun", slot, index, signature,
      ...(at === undefined ? {} : { transactionIndex: at }), blockTime: START + time, mint: "mint-a",
      payload: { price: 2, baseSize: size, quoteSize: 20n, quoteMint: "sol", side: "buy", trader: "wallet-a" },
    },
  });
}

/** A failed transaction. A log subscription reports it without a block time. */
const failure = (signature: string, extra: Partial<FailedTransaction> = {}): FailedTransaction =>
  ({ signature, slot: 100, source: "pumpfun", commitment: "processed", ...extra });
const status = (signature: string, level: StreamCommitment, slot = 100, observedSlot = slot) =>
  ({ kind: "status" as const, signature, level, slot, observedSlot });
const clock = (observedSlot: number) => ({ kind: "clock" as const, observedSlot });
const levels = (tape: LiveTape): string[] => tape.snapshot().rows.map(({ signature, commitment }) => signature + " " + commitment);

describe("tape freshness: empty, live and stale", () => {
  test("a tape without trades is empty while the chain runs, and never live", () => {
    const { tape, wait, label, labels } = bench();
    assert.deepEqual(label(), {
      label: "empty", revision: 0, ageMs: null, clockAgeMs: 0, maxAgeMs: MAX_AGE_MS, gapEnd: null, awaiting: [], rolledBack: [],
    });
    // Signs of life from the chain are no trades.
    tape.notice(clock(100));
    tape.notice(status("sig-x", "finalized"));
    tape.observe({ event: undefined, commitment: "processed" } as never);
    tape.rollback({ slot: 99 });
    assert.equal(label().label, "empty");
    wait(MAX_AGE_MS * 10);
    assert.equal(label().label, "unknown");
    tape.notice(clock(101));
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
    assert.deepEqual(label(), {
      label: "live", revision: 2, ageMs: 0, clockAgeMs: 0, maxAgeMs: MAX_AGE_MS, gapEnd: null, awaiting: [], rolledBack: [],
    });
    wait(MAX_AGE_MS);
    assert.deepEqual([label().label, label().ageMs, labels()], ["live", MAX_AGE_MS, { "sig-a": "live", "sig-f": "live" }]);
    wait(1, 101);
    // Finality does not help: the label is about the feed.
    assert.deepEqual([label().label, label().ageMs, labels()],
      ["stale", MAX_AGE_MS + 1, { "sig-a": "stale", "sig-f": "stale" }]);
    deliver(tape, "sig-b", { slot: 101, time: 16 });
    assert.deepEqual([label().label, labels()["sig-a"]], ["live", "live"]);
  });

  test("a failed transaction from a new block is an update too", () => {
    const { tape, wait, label } = bench();
    deliver(tape, "sig-a");
    wait(MAX_AGE_MS + 1, 101);
    assert.equal(label().label, "stale");
    assert.equal(tape.observeFailure(failure("sig-f", { slot: 101, blockTime: START + 16 })).status, "applied");
    assert.deepEqual([label().label, label().ageMs], ["live", 0]);
  });

  test("what a later copy or status adds to an old trade changes the row, not the age", () => {
    const additions: [string, (tape: LiveTape) => LiveTapeStep][] = [
      ["a higher commitment", (tape) => tape.notice(status("sig-a", "confirmed"))],
      ["finality by a status", (tape) => tape.notice(status("sig-a", "finalized"))],
      ["finality by a copy", (tape) => deliver(tape, "sig-a", { time: 20, level: "finalized" })],
      ["a filled field", (tape) => deliver(tape, "sig-a", { time: 20, at: 3 })],
      ["a second trade", (tape) => deliver(tape, "sig-a", { time: 20, index: 1 })],
    ];
    for (const [name, add] of additions) {
      const { tape, wait, setWall, label } = bench();
      // This block is 20 seconds ahead of the wall clock, so only the time since it came in shows how old it is.
      deliver(tape, "sig-a", { time: 20 });
      wait(MAX_AGE_MS + 1, 101);
      assert.equal(add(tape).status, "applied", name);
      assert.deepEqual([label().label, label().ageMs], ["stale", MAX_AGE_MS + 1], name);
      setWall(0);
      assert.deepEqual([label().label, label().ageMs], ["stale", MAX_AGE_MS + 1], name + ", wall clock set back");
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
    const inputs: [string, () => unknown, string, null?][] = [
      ["a new slot", () => tape.notice(clock(1_001)).status, "unchanged"],
      ["a repeat", () => deliver(tape, "sig-b", { slot: 1_000, at: 0 }).status, "unchanged"],
      ["a lower commitment", () => deliver(tape, "sig-a", { slot: 999, at: 0 }).status, "unchanged"],
      ["a dead fork's copy", () => deliver(tape, "sig-a", { slot: 997 }).status, "ignored"],
      ["an evicted trade", () => deliver(tape, "sig-low", { slot: 900, at: 0 }).status, "ignored"],
      ["a status without its trade", () => tape.notice(status("sig-x", "confirmed", 1_001)).status, "ignored"],
      ["another event kind", () => tape.observe({ commitment: "processed", event: { kind: "launch" } } as never).status, "ignored"],
      ["a malformed trade", () => deliver(tape, "sig-c", { slot: -1 }).status, "refused"],
      // Slot 1000 is history by then, so the age is unknown.
      ["rows that run out of time", () => tape.notice(clock(1_000 + BOUND + 1)).status, "applied", null],
    ];
    for (const [name, input, expected, ageMs = MAX_AGE_MS + 1] of inputs) {
      assert.equal(input(), expected, name);
      assert.deepEqual([label().label, label().ageMs], ["stale", ageMs], name);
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
    // While the slot clock lags, the newest row tells how old a block is.
    const other = bench();
    deliver(other.tape, "sig-b", { slot: 1_000 });
    other.wait(MAX_AGE_MS + 1, 101);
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
    deliver(tape, "sig-b", { time: 1 });
    setTime(1_000_000);
    assert.deepEqual([label().label, label().ageMs], ["stale", null]);
    deliver(tape, "sig-c", { time: 2 });
    assert.deepEqual([label().label, label().ageMs], ["live", 0]);
  });

  test("a bad age limit or clock is refused", () => {
    const { tape } = bench();
    for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "5", undefined, null]) {
      assert.throws(() => tape.freshness(limit as number, []), RangeError, String(limit));
    }
    for (const bad of [5, null, "now", {}]) {
      assert.throws(() => bench({ now: bad as never }), TypeError, String(bad));
      assert.throws(() => bench({ wallNow: bad as never }), TypeError, String(bad));
    }
  });

  test("performance.now times arrivals and Date.now dates blocks, unless the host injects its own clocks", (t) => {
    let [time, wall] = [50, START * 1_000];
    t.mock.method(performance, "now", () => time);
    t.mock.method(Date, "now", () => wall);
    const { tape, label } = bench({ now: undefined as never, wallNow: undefined as never });
    deliver(tape, "sig-a");
    wall += 2_000;
    assert.deepEqual([label().label, label().ageMs], ["live", 2_000]);
    time += 5_000;
    assert.deepEqual([label().label, label().ageMs], ["live", 5_000]);
    time += MAX_AGE_MS;
    wall = START * 1_000;
    tape.notice(clock(101));
    assert.deepEqual([label().label, label().ageMs], ["stale", MAX_AGE_MS + 5_000]);
  });
});

describe("tape freshness: the slot clock", () => {
  test("a trade without a clock notice is stale, and the first notice can prove it is history", () => {
    const { tape, label, labels } = bench({}, null);
    deliver(tape, "sig-a", { slot: 1_000, level: "finalized" });
    assert.deepEqual([label().label, label().ageMs, labels()], ["stale", null, { "sig-a": "stale" }]);
    // About a week later.
    tape.notice(clock(1_512_000));
    assert.deepEqual([label().label, label().ageMs, labels()], ["stale", null, { "sig-a": "stale" }]);
  });

  test("a trade that comes in long after the last slot is stale until its own slot is proven recent", () => {
    const { tape, wait, label } = bench({}, 1_000);
    wait(600_000);
    deliver(tape, "sig-a", { slot: 1_200, time: 600, level: "finalized" });
    assert.deepEqual([label().label, label().ageMs], ["stale", null]);
    tape.notice(clock(2_500));
    assert.deepEqual([label().label, label().ageMs], ["stale", null]);
    deliver(tape, "sig-b", { slot: 2_500, time: 600 });
    assert.deepEqual([label().label, label().ageMs], ["live", 0]);
  });

  test("the clock is recent up to the age limit, and only a higher slot renews it", () => {
    const { tape, wait, label } = bench({}, 100);
    wait(10_000);
    deliver(tape, "sig-a", { time: 10 });
    wait(5_000);
    assert.deepEqual([label().label, label().ageMs], ["live", 5_000]);
    const noNews: [string, () => LiveTapeStep, string][] = [
      ["the same slot", () => tape.notice(clock(100)), "unchanged"],
      ["a lower slot", () => tape.notice(clock(99)), "unchanged"],
      ["a malformed slot", () => tape.notice(clock(100.5)), "refused"],
      ["a status that names a higher slot", () => tape.notice(status("sig-a", "confirmed", 100, 140)), "applied"],
    ];
    for (const [name, input, expected] of noNews) assert.equal(input().status, expected, name);
    wait(1);
    assert.deepEqual([label().label, label().ageMs], ["stale", null]);
    tape.notice(clock(101));
    assert.deepEqual([label().label, label().ageMs], ["live", 5_001]);
  });

  test("a status is no clock notice, and the first notice counts at the slot of a status", () => {
    const { tape, wait, label } = bench({}, null);
    deliver(tape, "sig-a");
    tape.notice(status("sig-a", "confirmed", 100, 105));
    assert.deepEqual([label().label, label().ageMs], ["stale", null]);
    tape.notice(clock(104));
    assert.equal(label().label, "stale", "a lower slot than the known one");
    tape.notice(clock(105));
    assert.deepEqual([label().label, label().ageMs], ["live", 0]);
    wait(MAX_AGE_MS + 1);
    tape.notice(clock(105));
    assert.deepEqual([label().label, label().ageMs], ["stale", null]);
  });

  test("a slot clock with a broken arrival time proves nothing", () => {
    const { tape, setTime, label } = bench();
    deliver(tape, "sig-a");
    for (const time of [Number.NaN, Number.NEGATIVE_INFINITY, 1_000_001]) {
      setTime(time);
      tape.notice(clock(Number.isNaN(time) ? 101 : time < 0 ? 102 : 103));
      setTime(1_000_000);
      assert.deepEqual([label().label, label().ageMs], ["stale", null], String(time));
    }
    tape.notice(clock(104));
    assert.equal(label().label, "live");
  });

  test("rolled-back wins over awaiting, and both win over live", () => {
    const { tape, wait, label, labels } = bench();
    deliver(tape, "sig-a");
    deliver(tape, "sig-b", { slot: 101 });
    deliver(tape, "sig-c", { slot: 102 });
    tape.notice(status("sig-b", "confirmed", 100));
    tape.rollback({ slot: 101 });
    assert.deepEqual([label().label, labels()], ["rolled-back", { "sig-a": "live", "sig-b": "awaiting", "sig-c": "rolled-back" }]);
    deliver(tape, "sig-c", { slot: 103 });
    assert.deepEqual([label().label, labels()], ["awaiting", { "sig-a": "live", "sig-b": "awaiting", "sig-c": "live" }]);
    deliver(tape, "sig-b", { slot: 100 });
    assert.equal(label().label, "live");
    wait(MAX_AGE_MS + 1);
    assert.equal(label().label, "stale");
  });

  test("a late trade from a lower slot does not make a live tape history", () => {
    const { tape, label } = bench({}, 2_500);
    deliver(tape, "sig-a", { slot: 2_500 });
    deliver(tape, "sig-b", { slot: 2_360, time: -56 });
    deliver(tape, "sig-c", { slot: 2_360 });
    tape.notice(clock(2_360 + BOUND + 1));
    assert.deepEqual([label().label, label().ageMs], ["live", 0]);
  });
});

describe("tape freshness: block times", () => {
  test("a trade from an old block is stale although it arrived just now", () => {
    const { tape, label, labels } = bench();
    deliver(tape, "sig-a", { time: -49 });
    assert.deepEqual([label().label, label().ageMs, labels()], ["stale", 49_000, { "sig-a": "stale" }]);
  });

  test("a new trade is live at the age of its block, and an older block that comes later changes nothing", () => {
    const { tape, wait, label } = bench();
    deliver(tape, "sig-a", { slot: 101, time: -7 });
    assert.deepEqual([label().label, label().ageMs], ["live", 7_000]);
    wait(3_000, 102);
    deliver(tape, "sig-b", { slot: 100, time: -30 });
    assert.deepEqual([label().label, label().ageMs], ["live", 10_000]);
    deliver(tape, "sig-c", { slot: 102, time: 3 });
    assert.deepEqual([label().label, label().ageMs], ["live", 0]);
  });

  test("a block time may be at most 60 seconds ahead of the wall clock", () => {
    const { tape, wait, label } = bench();
    deliver(tape, "sig-a", { time: 60 });
    assert.deepEqual([label().label, label().ageMs], ["live", 0]);
    deliver(tape, "sig-b", { slot: 101, time: 61 });
    assert.deepEqual([label().label, label().ageMs], ["stale", null]);
    wait(999, 102);
    assert.deepEqual([label().label, label().ageMs], ["stale", null]);
    wait(1, 103);
    assert.deepEqual([label().label, label().ageMs], ["live", 1_000]);
  });

  test("an impossible block time leaves the label together with its row", () => {
    const exits: [string, (tape: LiveTape) => unknown, string][] = [
      ["rollback", (tape) => tape.rollback({ slot: 100 }), "rolled-back"],
      ["eviction", (tape) => { for (const n of [2, 3]) deliver(tape, "sig-" + n, { slot: 100 + n }); }, "live"],
      ["another block", (tape) => deliver(tape, "sig-x", { slot: 102, level: "confirmed" }), "live"],
    ];
    for (const [name, leave, expected] of exits) {
      const { tape, label } = bench({ maxTrades: 2 });
      deliver(tape, "sig-a");
      deliver(tape, "sig-x", { slot: 101, time: 1e9 });
      assert.deepEqual([label().label, label().ageMs], ["stale", null], name);
      leave(tape);
      assert.deepEqual([label().label, label().ageMs], [expected, 0], name);
    }
  });

  test("a wall clock that is set back never makes a silent tape live", () => {
    const { tape, wait, setWall, label } = bench();
    deliver(tape, "sig-a");
    wait(600_000, 101);
    assert.deepEqual([label().label, label().ageMs], ["stale", 600_000]);
    setWall(0);
    assert.deepEqual([label().label, label().ageMs], ["stale", 600_000]);
    // None of these is a new trade with a known time.
    const inputs: [string, () => LiveTapeStep][] = [
      ["a failure without a block time", () => tape.observeFailure(failure("sig-f", { slot: 101 }))],
      ["finality of that failure", () => tape.observeFailure(failure("sig-f", { slot: 101, commitment: "finalized" }))],
      ["finality of the old trade", () => tape.notice(status("sig-a", "finalized"))],
    ];
    for (const [name, input] of inputs) {
      assert.equal(input().status, "applied", name);
      assert.deepEqual([label().label, label().ageMs], ["stale", 600_000], name);
    }
    // Set back further, it is wrong for sure, and then no age is known. A new block does not help before it is right.
    setWall(-61_000);
    assert.deepEqual([label().label, label().ageMs], ["stale", null]);
    deliver(tape, "sig-b", { slot: 101, time: 600 });
    assert.deepEqual([label().label, label().ageMs], ["stale", null]);
    setWall(600_000);
    assert.deepEqual([label().label, label().ageMs], ["live", 0]);
  });

  test("a wall clock that fails gives no age, and one that jumps ahead makes the tape older", () => {
    const { tape, setWall, label } = bench();
    deliver(tape, "sig-a");
    for (const ms of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      setWall(ms);
      assert.deepEqual([label().label, label().ageMs], ["stale", null], String(ms));
    }
    setWall(MAX_AGE_MS);
    assert.deepEqual([label().label, label().ageMs], ["live", MAX_AGE_MS]);
    setWall(MAX_AGE_MS + 1);
    assert.deepEqual([label().label, label().ageMs], ["stale", MAX_AGE_MS + 1]);
  });

  test("a failure has no age until its block time is known, and then it counts from its first arrival", () => {
    const { tape, wait, label, labels } = bench();
    tape.observeFailure(failure("sig-f"));
    assert.deepEqual([label().label, label().ageMs, labels()], ["stale", null, { "sig-f": "stale" }]);
    wait(4_000, 101);
    // The block time is ahead of the wall clock, so the age shows when the failure came in, not when its time did.
    tape.observeFailure(failure("sig-f", { blockTime: START + 30, commitment: "finalized" }));
    assert.deepEqual([label().label, label().ageMs], ["live", 4_000]);
  });

  test("a trade that moves to an older block takes the age of that block", () => {
    const { tape, label } = bench();
    deliver(tape, "sig-a", { slot: 102 });
    assert.deepEqual([label().label, label().ageMs], ["live", 0]);
    deliver(tape, "sig-a", { slot: 101, time: -49, level: "confirmed" });
    assert.deepEqual([label().label, label().ageMs], ["stale", 49_000]);
  });

  test("a block that left the tape does not keep the other rows live", () => {
    const { tape, wait, label, labels } = bench();
    deliver(tape, "sig-a", { time: -10 });
    deliver(tape, "sig-b", { slot: 101 });
    wait(6_000, 102);
    assert.deepEqual([label().label, label().ageMs], ["live", 6_000]);
    tape.rollback({ slot: 100 });
    assert.deepEqual([label().label, label().ageMs, labels()], ["stale", 16_000, { "sig-a": "stale", "sig-b": "rolled-back" }]);
    // The only row left has no known time, so the time of the trade it replaced says nothing about it.
    const small = bench({ maxTrades: 1 });
    deliver(small.tape, "sig-a");
    small.tape.observeFailure(failure("sig-f", { slot: 101 }));
    assert.deepEqual([small.label().label, small.label().ageMs, small.labels()], ["stale", null, { "sig-f": "stale" }]);
  });
});

describe("tape freshness: gaps in the feed", () => {
  const gap = (from: number | null, to: number | null) => ({ from, to });

  test("one new trade after a gap is partial, not live", () => {
    const { tape, wait, label, labels } = bench();
    deliver(tape, "sig-a", { slot: 100 });
    // The feed loses 20 seconds of messages. Then one trade comes in.
    wait(20_000, 150);
    deliver(tape, "sig-b", { slot: 150, time: 20 });
    const gaps = [gap(101, 149)];
    assert.deepEqual(label(gaps), {
      label: "partial", revision: 2, ageMs: 0, clockAgeMs: 0, maxAgeMs: MAX_AGE_MS, gapEnd: 149, awaiting: [], rolledBack: [],
    });
    assert.deepEqual(labels(gaps), { "sig-a": "stale", "sig-b": "live" });
    // More trades do not close it.
    deliver(tape, "sig-c", { slot: 151, time: 20 });
    assert.deepEqual([label(gaps).label, labels(gaps)], ["partial", { "sig-a": "stale", "sig-b": "live", "sig-c": "live" }]);
  });

  test("a confirmed row from before the gap is stale, a finalized one is not", () => {
    const { tape, labels } = bench();
    deliver(tape, "sig-p", { slot: 100 });
    deliver(tape, "sig-c", { slot: 100, level: "confirmed" });
    deliver(tape, "sig-f", { slot: 100, level: "finalized" });
    deliver(tape, "sig-end", { slot: 110, level: "confirmed" });
    deliver(tape, "sig-above", { slot: 111 });
    const before = { "sig-p": "stale", "sig-c": "stale", "sig-f": "live", "sig-end": "stale", "sig-above": "live" };
    assert.deepEqual(labels([gap(105, 110)]), before);
    // A late copy inside the gap does not vouch for its block either. Finality does.
    tape.notice(status("sig-c", "finalized", 100, 111));
    assert.deepEqual(labels([gap(105, 110)]), { ...before, "sig-c": "live" });
  });

  test("a filled gap makes the tape live again", () => {
    const { tape, label, labels } = bench();
    const detector = createGapDetector();
    for (const slot of [100, 110, 120]) {
      detector.observe({ source: "pumpfun", slot });
      deliver(tape, "sig-" + slot, { slot });
    }
    const seen = (): unknown => [label(detector.openRanges("pumpfun")).label, labels(detector.openRanges("pumpfun"))];
    assert.deepEqual(seen(), ["partial", { "sig-100": "stale", "sig-110": "stale", "sig-120": "live" }]);
    // The backfill reads the later gap first. The earlier one still counts, up to its own end.
    detector.markFilled("pumpfun", [{ from: 111, to: 119 }]);
    assert.deepEqual(seen(), ["partial", { "sig-100": "stale", "sig-110": "live", "sig-120": "live" }]);
    detector.markFilled("pumpfun", [{ from: 101, to: 108 }]);
    assert.deepEqual(seen(), ["partial", { "sig-100": "stale", "sig-110": "live", "sig-120": "live" }]);
    detector.markFilled("pumpfun", [{ from: 109, to: 109 }]);
    assert.deepEqual(seen(), ["live", { "sig-100": "live", "sig-110": "live", "sig-120": "live" }]);
  });

  test("a gap below the oldest row does not matter, and one that ends at it does", () => {
    const { tape, label } = bench({ maxTrades: 2 });
    deliver(tape, "sig-a", { slot: 100, at: 0 });
    deliver(tape, "sig-b", { slot: 105, at: 0 });
    assert.deepEqual([label([gap(90, 100)]).label, label([gap(90, 100)]).gapEnd], ["partial", 100]);
    for (const gaps of [[gap(90, 99)], [gap(null, 99)], [gap(1, 2), gap(null, 99), gap(50, 60)]]) {
      assert.deepEqual([label(gaps).label, label(gaps).gapEnd], ["live", null], JSON.stringify(gaps));
    }
    // The tape moves on, and the same gap ends below its oldest row now.
    deliver(tape, "sig-c", { slot: 106, at: 0 });
    assert.equal(label([gap(90, 100)]).label, "live");
    assert.equal(label([gap(90, 105)]).label, "partial");
    // Of several gaps the highest end decides, in any order.
    for (const gaps of [[gap(105, 105), gap(1, 2)], [gap(1, 2), gap(105, 105)]]) assert.equal(label(gaps).gapEnd, 105);
  });

  test("a hidden or awaited transaction is held too, so a gap above it counts", () => {
    const { tape, label } = bench({ maxUnfinalizedSlots: 5 }, 100);
    deliver(tape, "sig-old", { slot: 100 });
    deliver(tape, "sig-new", { slot: 105, level: "finalized" });
    tape.notice(clock(106));
    assert.deepEqual([levels(tape), tape.counts().overdue], [["sig-new finalized"], 1]);
    assert.deepEqual([label([gap(101, 104)]).label, label([gap(90, 99)]).label], ["partial", "live"]);
    const other = bench();
    deliver(other.tape, "sig-a", { slot: 100 });
    other.tape.notice(status("sig-a", "confirmed", 101));
    assert.deepEqual([other.label([gap(101, 101)]).label, other.label([gap(100, 100)]).label], ["partial", "awaiting"]);
    assert.deepEqual(other.labels([gap(101, 101)]), { "sig-a": "awaiting" });
  });

  test("unknown coverage is never live", () => {
    const { tape, wait, label, labels } = bench();
    assert.equal(label("unknown").label, "unknown");
    deliver(tape, "sig-a", { slot: 100, level: "confirmed" });
    deliver(tape, "sig-f", { slot: 101, level: "finalized" });
    deliver(tape, "sig-b", { slot: 102 });
    const doubted = { "sig-a": "stale", "sig-f": "live", "sig-b": "stale" };
    assert.deepEqual([label("unknown").label, label("unknown").gapEnd, labels("unknown")], ["partial", "open", doubted]);
    // A gap without an end is as bad, wherever it starts.
    for (const gaps of [[gap(103, null)], [gap(null, null)], [gap(900, null), gap(1, 2)]]) {
      assert.deepEqual([label(gaps).label, label(gaps).gapEnd, labels(gaps)], ["partial", "open", doubted], JSON.stringify(gaps));
    }
    wait(MAX_AGE_MS + 1, 103);
    assert.deepEqual([label("unknown").label, labels("unknown")["sig-f"]], ["stale", "stale"]);
  });

  test("stale wins over partial, and partial over rolled-back and awaiting", () => {
    const { tape, wait, label, labels } = bench();
    deliver(tape, "sig-a");
    deliver(tape, "sig-b", { slot: 101 });
    deliver(tape, "sig-c", { slot: 102 });
    tape.notice(status("sig-b", "confirmed", 100));
    tape.rollback({ slot: 101 });
    const gaps = [gap(100, 100)];
    assert.deepEqual([label().label, label(gaps).label], ["rolled-back", "partial"]);
    // What the tape knows about these two holds with or without the gap.
    assert.deepEqual(labels(gaps), { "sig-a": "stale", "sig-b": "awaiting", "sig-c": "rolled-back" });
    deliver(tape, "sig-c", { slot: 103 });
    assert.deepEqual([label().label, label(gaps).label], ["awaiting", "partial"]);
    wait(MAX_AGE_MS + 1, 104);
    assert.deepEqual([label(gaps).label, label(gaps).gapEnd], ["stale", 100]);
  });

  test("a tape that no feed reached is unknown", () => {
    const { tape, wait, label, labels } = bench({}, null);
    assert.deepEqual(label(), {
      label: "unknown", revision: 0, ageMs: null, clockAgeMs: null, maxAgeMs: MAX_AGE_MS, gapEnd: null, awaiting: [], rolledBack: [],
    });
    wait(MAX_AGE_MS * 10);
    // A status names a slot, but it is no clock notice.
    tape.notice(status("sig-x", "finalized"));
    assert.deepEqual([label().label, labels()], ["unknown", {}]);
    tape.notice(clock(100));
    assert.equal(label().label, "empty");
  });

  test("a recent clock and no trade is empty, unknown one millisecond past the limit", () => {
    const { tape, wait, setTime, label } = bench();
    wait(MAX_AGE_MS);
    assert.deepEqual([label().label, label().clockAgeMs], ["empty", MAX_AGE_MS]);
    wait(1);
    assert.deepEqual([label().label, label().clockAgeMs], ["unknown", MAX_AGE_MS + 1]);
    tape.notice(clock(90));
    assert.equal(label().label, "unknown", "the same slot again is no sign of life");
    tape.notice(clock(91));
    assert.equal(label().label, "empty");
    for (const time of [0, Number.NaN, Number.POSITIVE_INFINITY]) {
      setTime(time);
      assert.deepEqual([label().label, label().clockAgeMs], ["unknown", null], String(time));
    }
  });

  test("a tape without a row is never empty while any gap is open, however old it is", () => {
    const { tape, label } = bench();
    for (const gaps of [[gap(0, 0)], [gap(null, 5)], [gap(95, null)]]) assert.equal(label(gaps).label, "unknown", JSON.stringify(gaps));
    assert.equal(label([]).label, "empty");
    // The only trade ran out of time and is hidden. The gap below it can hide another one.
    const lost = bench({ maxUnfinalizedSlots: 5 }, 100);
    deliver(lost.tape, "sig-a");
    lost.tape.notice(clock(106));
    assert.deepEqual([lost.label().label, lost.label([gap(50, 60)]).label], ["empty", "unknown"]);
    // After a rollback of the only trade, that is what the tape knows.
    deliver(tape, "sig-a");
    tape.rollback({ slot: 99 });
    assert.deepEqual([label().label, label([gap(50, 60)]).label], ["rolled-back", "partial"]);
  });

  test("gaps that are missing or malformed are refused, also next to good ones", () => {
    const { tape } = bench();
    deliver(tape, "sig-a");
    for (const gaps of [undefined, null, {}, "none", 5, new Set([gap(1, 2)]), [null], [5], new Array(1)]) {
      assert.throws(() => tape.freshness(MAX_AGE_MS, gaps as never), TypeError, String(gaps));
    }
    const record = { range: { from: 1, to: 2 }, reason: "reconnect" };
    for (const bad of [record, { from: 1 }, { to: 1 }, gap(-1, 5), gap(5, 4), gap(1.5, 2), gap(1, Number.NaN), { from: "1", to: "2" }]) {
      for (const gaps of [[bad], [gap(1, null), bad], [bad, gap(1, 2)]]) {
        assert.throws(() => tape.freshness(MAX_AGE_MS, gaps as never), RangeError, JSON.stringify(bad));
      }
    }
  });

  test("each bound is read once, and a getter that feeds the tape cannot split the label from its revision", () => {
    const { tape, label } = bench();
    deliver(tape, "sig-a");
    let reads = 0;
    const shifty = { from: 1, get to() { reads += 1; return reads === 1 ? 100 : 5; } };
    assert.deepEqual([label([shifty]).gapEnd, reads], [100, 1]);
    deliver(tape, "sig-b", { slot: 101 });
    const feeding = { from: 1, get to() { tape.notice(status("sig-a", "confirmed", 102)); return 2; } };
    const { label: given, revision, awaiting } = label([feeding]);
    assert.deepEqual([given, revision, awaiting], ["awaiting", tape.snapshot().revision, ["sig-a"]]);
    // An iterator that hides the gap changes nothing.
    const hiding = Object.assign([gap(101, 101)], { [Symbol.iterator]: function* () { /* nothing */ } });
    assert.equal(label(hiding).label, "partial");
  });

  test("a page that hears nothing turns empty into unknown, and partial into stale", () => {
    const { tape, wait, label } = bench();
    wait(5_000);
    const empty = JSON.parse(JSON.stringify(label())) as LiveTapeFreshness;
    const rest = MAX_AGE_MS - 5_000;
    assert.deepEqual(ageLiveTapeFreshness(empty, rest), { ...empty, clockAgeMs: MAX_AGE_MS });
    assert.deepEqual(ageLiveTapeFreshness(empty, rest + 1), { ...empty, clockAgeMs: MAX_AGE_MS + 1, label: "unknown" });
    for (const elapsed of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.deepEqual(ageLiveTapeFreshness(empty, elapsed), { ...empty, clockAgeMs: null, label: "unknown" }, String(elapsed));
    }
    const { clockAgeMs: _left, ...older } = empty;
    assert.equal(ageLiveTapeFreshness(older as LiveTapeFreshness, 0).label, "unknown", "a label without the clock age");
    assert.equal(ageLiveTapeFreshness({ ...empty, label: "unknown" }, MAX_AGE_MS * 2).label, "unknown");
    deliver(tape, "sig-a", { slot: 100, time: 5 });
    deliver(tape, "sig-b", { slot: 105, time: 5 });
    const partial = JSON.parse(JSON.stringify(label([gap(101, 104)]))) as LiveTapeFreshness;
    const shown = (given: LiveTapeFreshness): unknown => ({ ...liveTapeLabels(tape.snapshot(), given) });
    assert.deepEqual([partial.label, shown(partial)], ["partial", { "sig-a": "stale", "sig-b": "live" }]);
    assert.deepEqual([ageLiveTapeFreshness(partial, MAX_AGE_MS).label, ageLiveTapeFreshness(partial, MAX_AGE_MS).gapEnd], ["partial", 104]);
    assert.deepEqual(shown(ageLiveTapeFreshness(partial, MAX_AGE_MS + 1)), { "sig-a": "stale", "sig-b": "stale" });
    // Without a readable end, no row is above the gap.
    for (const gapEnd of ["open", undefined, "104", Number.NaN]) {
      assert.deepEqual(shown({ ...partial, gapEnd: gapEnd as never }), { "sig-a": "stale", "sig-b": "stale" }, String(gapEnd));
    }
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
    wait(MAX_AGE_MS + 1, 102);
    deliver(tape, "sig-a");
    assert.deepEqual([label().label, labels()], ["stale", { "sig-a": "awaiting", "sig-b": "stale" }]);
    deliver(tape, "sig-a", { slot: 101, time: 16 });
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
    wait(MAX_AGE_MS + 1, 103);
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
    deliver(tape, "sig-d", { slot: 100, time: 16 });
    deliver(tape, "sig-e", { slot: 103, time: 16 });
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
    deliver(tape, "sig-a", { slot: 104, level: "finalized" });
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
    wait(MAX_AGE_MS + 1, 102);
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

  test("a dead fork's copy is no news, also when it is all that the tape shows", () => {
    const { tape, wait, label, labels } = bench({ maxTrades: 1 });
    deliver(tape, "sig-a", { slot: 100, level: "finalized" });
    deliver(tape, "sig-b", { slot: 101, level: "finalized" });
    wait(MAX_AGE_MS + 1, 102);
    deliver(tape, "sig-a", { slot: 102, time: 16 });
    assert.deepEqual([label().label, label().ageMs, labels()], ["stale", MAX_AGE_MS + 1, { "sig-a": "rolled-back" }]);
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
    assert.deepEqual(ageLiveTapeFreshness(sent, MAX_AGE_MS), { ...sent, ageMs: MAX_AGE_MS, clockAgeMs: MAX_AGE_MS });
    const late = ageLiveTapeFreshness(sent, MAX_AGE_MS + 0.5);
    assert.deepEqual(late, { ...sent, ageMs: MAX_AGE_MS + 0.5, clockAgeMs: MAX_AGE_MS + 0.5, label: "stale" });
    assert.deepEqual({ ...liveTapeLabels(tape.snapshot(), late) }, { "sig-a": "awaiting", "sig-b": "stale" });
    for (const elapsed of [-1, Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
      assert.deepEqual(ageLiveTapeFreshness(sent, elapsed as number),
        { ...sent, ageMs: null, clockAgeMs: null, label: "stale" }, String(elapsed));
    }
    const older = { ...sent, ageMs: 5_000 };
    assert.deepEqual(ageLiveTapeFreshness(older, -1), { ...sent, ageMs: null, clockAgeMs: null, label: "stale" });
    // Every field is read once, so the limit that was checked is the limit that is returned.
    let reads = 0;
    const shifting = Object.defineProperty({ ...older }, "maxAgeMs", { enumerable: true, get: () => (reads += 1) * MAX_AGE_MS });
    assert.deepEqual([ageLiveTapeFreshness(shifting, MAX_AGE_MS).label, reads], ["stale", 1]);
    // An unknown age stays unknown.
    assert.equal(ageLiveTapeFreshness({ ...sent, ageMs: null, label: "stale" }, 1).label, "stale");
  });

  test("a label covers its own revision only, and an unknown label means stale", () => {
    const { tape, label, labels } = bench();
    deliver(tape, "sig-a");
    const sent = label();
    deliver(tape, "sig-b");
    assert.deepEqual({ ...liveTapeLabels(tape.snapshot(), sent) }, { "sig-a": "stale", "sig-b": "stale" });
    assert.deepEqual(labels(), { "sig-a": "live", "sig-b": "live" });
    for (const other of ["empty", "unknown", "fresh", undefined]) {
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
  test("no label calls an old, awaited, rolled-back, returned or possibly missed trade live", () => {
    const RANK: Record<StreamCommitment, number> = { processed: 0, confirmed: 1, finalized: 2 };
    const steps: StreamCommitment[] = ["processed", "processed", "confirmed", "finalized"];
    const tally: Record<string, number> = { live: 0, stale: 0, awaiting: 0, "rolled-back": 0, partial: 0, empty: 0, unknown: 0, ghosts: 0, returned: 0 };
    for (let seed = 1; seed <= 60; seed += 1) {
      const next = random(seed);
      const { tape, wait, label } = bench({ maxTrades: 8, maxUnfinalizedSlots: 25 }, 100);
      // It has its own generator, so the traffic is the same without gaps.
      const nextGap = random(seed + 1_000);
      let gaps: { from: number; to: number | null }[] = [];
      const page = tape.subscribe();
      if (page.status !== "subscribed") throw new Error("refused");
      const first = page.subscription.take();
      if (first.status !== "snapshot") throw new Error("expected a snapshot");
      let held = first.snapshot;
      let previous = label();
      // What the test knows without the labels.
      let silentMs = Number.POSITIVE_INFINITY;
      let passedMs = 0;
      let clockMs = 0;
      /** Seconds after START, by slot. A block is made when the chain reports its slot. */
      const made: Record<number, number> = {};
      const taken: Record<string, { slot: number; level: StreamCommitment }> = {};
      const final: Record<string, true> = {};
      let tip = 100;
      for (let step = 0; step < 300; step += 1) {
        const signature = "sig-" + Math.max(0, (step >> 2) - next(8));
        const slot = tip - next(4);
        const before = tape.snapshot().rows;
        const roll = next(24);
        const time = made[slot] ?? 0;
        if (roll < 14) deliver(tape, signature, { slot, time, level: steps[next(4)]!, ...(next(2) === 0 ? {} : { at: Number(signature.slice(4)) }) });
        else if (roll < 17) tape.notice(status(signature, steps[next(4)]!, slot, tip));
        else if (roll < 22) {
          const elapsed = roll < 20 ? 0 : next(6) === 0 ? MAX_AGE_MS + 1 : next(4_000);
          passedMs += elapsed;
          clockMs += elapsed;
          silentMs += elapsed;
          // Most waits end with a new slot. After the others the slot clock is silent too.
          if (roll < 20 || next(3) > 0) {
            tip += 1;
            made[tip] = Math.floor(passedMs / 1_000);
            clockMs = 0;
          }
          wait(elapsed, tip);
        } else {
          const { removed } = tape.rollback({ slot: tip - 1 - next(4) });
          for (const row of before) if (removed.includes(row.id)) taken[row.signature] = { slot: row.slot, level: row.commitment };
        }
        const { rows } = tape.snapshot();
        // Some changes are no news, so the tape can be staler than this.
        if (rows.some((row) => !before.includes(row))) silentMs = 0;

        // Gaps open now and then, some without an end, and a backfill closes them all at once.
        const luck = nextGap(40);
        if (luck === 0) gaps = [...gaps, { from: tip - 6, to: nextGap(4) === 0 ? null : tip - nextGap(6) }];
        else if (luck < 4) gaps = [];
        const lastSlot = Math.max(-1, ...gaps.map(({ to }) => to ?? Number.POSITIVE_INFINITY));
        const given = label(gaps);
        const labels = liveTapeLabels(tape.snapshot(), given);
        tally[given.label] = tally[given.label]! + 1;
        const nothing = rows.length + given.awaiting.length + given.rolledBack.length === 0;
        assert.equal(given.label === "empty", nothing && clockMs <= MAX_AGE_MS && gaps.length === 0);
        assert.equal(given.label === "unknown", nothing && given.label !== "empty");
        // The same tape, read by a host that cannot tell what it missed.
        const blind = label("unknown");
        tally[blind.label] = tally[blind.label]! + 1;
        assert.equal(blind.label, nothing ? "unknown" : given.label === "stale" ? "stale" : "partial");
        if (["live", "awaiting", "rolled-back"].includes(given.label)) assert.ok(rows.every((row) => row.slot > lastSlot));
        else if (given.label === "partial") {
          // A hidden or awaited transaction can be older than every row.
          const more = given.awaiting.length + tape.counts().overdue > 0;
          assert.ok(lastSlot >= 0 && (more || rows.length === 0 || rows.some((row) => row.slot <= lastSlot)));
        }
        assert.ok(given.ageMs === null || given.ageMs >= silentMs, "never younger than the last change");
        // Every block comes in after it was made, so the newest proven block on the tape gives the exact age.
        const proven = rows.filter((row) => !given.rolledBack.includes(row.signature));
        const newest = [...proven].sort((a, b) => b.blockTime! - a.blockTime! || b.slot - a.slot)[0];
        if (clockMs > MAX_AGE_MS) assert.equal(given.ageMs, null, "no recent slot clock");
        else if (newest !== undefined) {
          assert.equal(given.ageMs, newest.slot < tip - 25 ? null : passedMs + START * 1_000 - newest.blockTime! * 1_000);
        } else assert.notEqual(given.label, "live");
        if (silentMs > MAX_AGE_MS && !nothing) assert.equal(given.label, "stale");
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
          if (given.label === "partial" && !listed.includes(row.signature)) {
            assert.equal(shown, row.commitment === "finalized" || row.slot > lastSlot ? "live" : "stale", row.id);
          }
          if (shown === "live") {
            assert.ok(row.commitment === "finalized" || row.slot > lastSlot);
            assert.ok(silentMs <= MAX_AGE_MS && clockMs <= MAX_AGE_MS && !given.rolledBack.includes(row.signature));
          }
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
