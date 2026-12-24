import assert from "node:assert/strict";
import { test } from "node:test";
import { measureOrder, phasesInOrder, type Moment, type OrderTiming, type Phase } from "../src/spans.js";

// Synthetic, offline and deterministic: every order and timestamp in this file is invented.

const LIFECYCLE: readonly Phase[] = ["requested", "quoted", "signed", "submitted", "confirmed"];

/** Unix milliseconds of an invented order, one per lifecycle phase; every gap is different. */
const TIMES: readonly number[] = [
  1_766_534_400_000, 1_766_534_400_127, 1_766_534_404_258, 1_766_534_404_269, 1_766_534_405_100,
];

const EMPTY = "a timing needs at least one moment";
const PHASES = "phases are out of order";

/** The whole error is compared: a message that only contains the expected words is not enough. */
const exactly = (message: string) => ({ name: "Error", message });

const refuses = (trace: readonly Moment[], message: string, note?: string) =>
  assert.throws(() => measureOrder(trace), exactly(message), note);

/** The first `length` lifecycle moments, as fresh objects. */
const prefix = (length: number): Moment[] =>
  LIFECYCLE.slice(0, length).map((phase, i) => ({ phase, at: TIMES[i]! }));

/** Every legal place a phase can stand: the lifecycle itself, and a failure after each open prefix. */
const COMPLETE_AND_FAILED: readonly (readonly Moment[])[] = [
  prefix(5),
  ...[1, 2, 3, 4].map((length): Moment[] => [...prefix(length), { phase: "failed", at: TIMES[length]! }]),
];

const withAt = (trace: readonly Moment[], index: number, at: number): Moment[] =>
  trace.map((moment, i) => (i === index ? { ...moment, at } : { ...moment }));

test("an empty trace is in order but has no timing", () => {
  assert.equal(phasesInOrder([]), true);
  refuses([], EMPTY);
});

test("every trace of up to six phases is judged and timed by the written lifecycle grammar", () => {
  // The lifecycle as a grammar over one letter per phase, independent of the index walk under test.
  const LETTERS: Readonly<Record<string, Phase>> = {
    r: "requested", q: "quoted", s: "signed", u: "submitted", c: "confirmed", f: "failed",
  };
  const open = /^r+(q+(s+(u+c?)?)?)?$/;
  const failed = /^r+(q+(s+u*)?)?f$/;

  const seen = { legal: 0, illegal: 0, settled: 0, failed: 0 };
  let words = [""];
  for (let length = 1; length <= 6; length += 1) {
    words = words.flatMap((word) => Object.keys(LETTERS).map((letter) => word + letter));
    for (const word of words) {
      // With offsets of 1, 2, 4, 8 and so on, each difference names the one pair of moments behind it.
      const at = (i: number) => TIMES[0]! + 2 ** i;
      const trace = [...word].map((letter, i): Moment => ({ phase: LETTERS[letter]!, at: at(i) }));
      const legal = open.test(word) || failed.test(word);
      assert.equal(phasesInOrder(trace), legal, word);
      if (!legal) {
        seen.illegal += 1;
        // The longest traces stop at the verdict above, because 46,611 throws would be slow.
        if (length < 6) refuses(trace, PHASES, word);
        continue;
      }
      const between = (from: string, to: string) =>
        word.includes(from) && word.includes(to) ? at(word.indexOf(to)) - at(word.indexOf(from)) : null;
      const expected: OrderTiming = {
        quoteMs: between("r", "q"),
        signMs: between("q", "s"),
        submitMs: between("s", "u"),
        confirmMs: between("u", "c"),
        totalMs: 2 ** (length - 1) - 1,
        settled: word.endsWith("c"),
      };
      assert.deepEqual(measureOrder(trace), expected, word);
      seen.legal += 1;
      if (word.endsWith("c")) seen.settled += 1;
      if (word.endsWith("f")) seen.failed += 1;
    }
  }
  // Counted by hand, so no branch above can go quiet. By length: 1+2+4+8+15+26 = 56 open traces,
  // 1+4 = 5 confirmed ones and 1+2+4+8+15 = 30 failed ones, out of 6+36+...+46,656 = 55,986.
  assert.deepEqual(seen, { legal: 91, illegal: 55_895, settled: 5, failed: 30 });
});

test("a phase outside the lifecycle is refused wherever it appears", () => {
  for (const unknown of ["", "Requested", "failed ", "cancelled", "constructor", undefined, null, 0]) {
    const phase = unknown as unknown as Phase;
    for (let length = 0; length <= 4; length += 1) {
      const trace = [...prefix(length), { phase, at: TIMES[length]! }];
      const note = String(unknown) + " after " + length;
      assert.equal(phasesInOrder(trace), false, note);
      refuses(trace, PHASES, note);
    }
  }
});

test("a non-finite timestamp is refused by name at every phase", () => {
  for (const trace of COMPLETE_AND_FAILED) {
    for (const [i, { phase }] of trace.entries()) {
      for (const at of [NaN, Infinity, -Infinity]) {
        const broken = withAt(trace, i, at);
        refuses(broken, "timestamp must be finite at " + phase, at + " at " + i);
        // Only the clock is wrong here; the phases themselves are still in order.
        assert.equal(phasesInOrder(broken), true);
      }
    }
  }
});

test("a timestamp that is not a number is refused, never coerced", () => {
  const values: readonly unknown[] = [String(TIMES[1]), new Date(TIMES[1]!), BigInt(TIMES[1]!), null, undefined, true, ""];
  for (const value of values) {
    refuses(withAt(prefix(3), 1, value as number), "timestamp must be finite at quoted", typeof value);
  }
});

test("a timestamp before the previous moment is refused by name at every phase", () => {
  for (const trace of COMPLETE_AND_FAILED) {
    for (let i = 1; i < trace.length; i += 1) {
      const { phase } = trace[i]!;
      const previous = trace[i - 1]!.at;
      // From the third moment on, these are still later than the first moment of the trace.
      for (const back of [0.5, 1]) {
        const broken = withAt(trace, i, previous - back);
        refuses(broken, "moments are out of order at " + phase, phase + " back by " + back);
        assert.equal(phasesInOrder(broken), true);
      }
      // The boundary: the same instant is not a step backwards.
      assert.equal(measureOrder(withAt(trace, i, previous).slice(0, i + 1)).totalMs, previous - TIMES[0]!);
    }
  }
});

test("a repeated phase may not step backwards either", () => {
  for (let length = 1; length <= 4; length += 1) {
    const { phase, at } = prefix(length).at(-1)!;
    refuses([...prefix(length), { phase, at: at - 1 }], "moments are out of order at " + phase);
  }
});

test("the first fault in a trace is the one reported", () => {
  // Phase order belongs to the whole trace, so it is checked before any clock is read.
  refuses([{ phase: "quoted", at: NaN }, { phase: "requested", at: 0 }], PHASES);
  refuses([{ phase: "requested", at: 9 }, { phase: "signed", at: 1 }], PHASES);
  refuses(
    [{ phase: "requested", at: 9 }, { phase: "quoted", at: 5 }, { phase: "signed", at: NaN }],
    "moments are out of order at quoted",
  );
  refuses(
    [{ phase: "requested", at: 9 }, { phase: "quoted", at: NaN }, { phase: "signed", at: 5 }],
    "timestamp must be finite at quoted",
  );
});

test("each lifecycle prefix is timed to the exact millisecond", () => {
  const none = { quoteMs: null, signMs: null, submitMs: null, confirmMs: null, settled: false };
  const expected: readonly OrderTiming[] = [
    { ...none, totalMs: 0 },
    { ...none, quoteMs: 127, totalMs: 127 },
    { ...none, quoteMs: 127, signMs: 4_131, totalMs: 4_258 },
    { ...none, quoteMs: 127, signMs: 4_131, submitMs: 11, totalMs: 4_269 },
    { quoteMs: 127, signMs: 4_131, submitMs: 11, confirmMs: 831, totalMs: 5_100, settled: true },
  ];
  for (const [i, timing] of expected.entries()) {
    assert.deepEqual(measureOrder(prefix(i + 1)), timing, LIFECYCLE[i]);
  }
});

test("a failed order keeps its finished intervals and is never settled", () => {
  const none = { quoteMs: null, signMs: null, submitMs: null, confirmMs: null, settled: false };
  // Failing takes another 2,000 ms, which only the total may show.
  const expected: readonly OrderTiming[] = [
    { ...none, totalMs: 2_000 },
    { ...none, quoteMs: 127, totalMs: 2_127 },
    { ...none, quoteMs: 127, signMs: 4_131, totalMs: 6_258 },
    { ...none, quoteMs: 127, signMs: 4_131, submitMs: 11, totalMs: 6_269 },
  ];
  for (const [i, timing] of expected.entries()) {
    const trace: Moment[] = [...prefix(i + 1), { phase: "failed", at: TIMES[i]! + 2_000, detail: "synthetic" }];
    assert.equal(phasesInOrder(trace), true);
    assert.deepEqual(measureOrder(trace), timing, "failed after " + LIFECYCLE[i]);
  }
});

test("retries are timed from the first attempt at each phase", () => {
  const trace: Moment[] = [
    { phase: "requested", at: 1_000 },
    { phase: "requested", at: 1_040 },
    { phase: "quoted", at: 1_100 },
    { phase: "quoted", at: 1_190 },
    { phase: "signed", at: 1_500 },
    { phase: "submitted", at: 1_510 },
    { phase: "submitted", at: 1_700 },
    { phase: "submitted", at: 1_700 },
    { phase: "confirmed", at: 2_000 },
  ];
  assert.deepEqual(measureOrder(trace), {
    quoteMs: 100, signMs: 400, submitMs: 10, confirmMs: 490, totalMs: 1_000, settled: true,
  });
  // A trailing retry still moves the total, because the user was still waiting.
  assert.deepEqual(measureOrder(trace.slice(0, 7)), {
    quoteMs: 100, signMs: 400, submitMs: 10, confirmMs: null, totalMs: 700, settled: false,
  });
});

test("zero, pre-epoch and fractional timestamps are measured without rounding", () => {
  // Quarter milliseconds are exact in binary, so any rounding shows.
  const times = [-0.75, 0, 0.25, 0.25, 2.5];
  const trace = LIFECYCLE.map((phase, i): Moment => ({ phase, at: times[i]! }));
  assert.deepEqual(measureOrder(trace), {
    quoteMs: 0.75, signMs: 0.25, submitMs: 0, confirmMs: 2.25, totalMs: 3.25, settled: true,
  });
});

test("an elapsed time too large for a number is refused, not reported as infinite", () => {
  for (const phase of ["quoted", "failed"] as const) {
    refuses(
      [{ phase: "requested", at: -Number.MAX_VALUE }, { phase, at: Number.MAX_VALUE }],
      "total interval must be finite",
    );
  }
});

test("a frozen read-only trace is accepted and left unchanged", () => {
  const build = (): readonly Moment[] => [
    { phase: "requested", at: 1_000, detail: "provider-a" },
    { phase: "quoted", at: 1_120 },
    { phase: "quoted", at: 1_130, detail: "provider-b" },
    { phase: "failed", at: 1_400, detail: "expired" },
  ];
  // Read-only is the contract: with a mutable parameter this file does not compile.
  const trace: readonly Moment[] = Object.freeze(build().map((moment) => Object.freeze(moment)));
  const order = [...trace];

  assert.equal(phasesInOrder(trace), true);
  const timing = measureOrder(trace);
  assert.deepEqual(timing, {
    quoteMs: 120, signMs: null, submitMs: null, confirmMs: null, totalMs: 400, settled: false,
  });
  assert.deepEqual(trace, build());
  for (const [i, moment] of trace.entries()) assert.equal(moment, order[i]);
  // Nothing is remembered between calls, and results are not shared.
  const again = measureOrder(trace);
  assert.deepEqual(again, timing);
  assert.notEqual(again, timing);
});
