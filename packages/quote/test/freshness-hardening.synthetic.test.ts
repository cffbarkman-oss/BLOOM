import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { checkQuoteFreshness } from "../src/index.js";
import type { QuoteAgeNow, QuoteAgeStamp, QuoteFreshnessLimits, QuoteFreshnessVerdict } from "../src/index.js";

// Offline synthetic inputs only: no clock, no network, no environment reads.
const U64_MAX = 0xffff_ffff_ffff_ffffn;
const stamp: QuoteAgeStamp = { quotedSlot: 1_000n, quotedAt: 5_000 };
const current: QuoteAgeNow = { slot: 1_010n, now: 5_004 };
const limits: QuoteFreshnessLimits = { maxAgeSlots: 150n, maxAgeSeconds: 60 };

type Argument = "stamp" | "current" | "limits";

/** Calls the guard the way an untyped caller could. */
function call(quoted: unknown, observed: unknown, bounds: unknown): QuoteFreshnessVerdict {
  return checkQuoteFreshness(quoted as QuoteAgeStamp, observed as QuoteAgeNow, bounds as QuoteFreshnessLimits);
}

function notAnObject(argument: Argument): { name: string; message: string } {
  return { name: "TypeError", message: `quote freshness ${argument} must be a non-null object` };
}

const nonObjects: [string, unknown][] = [
  ["null", null], ["undefined", undefined], ["zero", 0], ["a number", 5_000], ["a bigint", 1_000n],
  ["an empty string", ""], ["a string", "unknown"], ["a boolean", false], ["a symbol", Symbol("synthetic")],
  ["a function", Object.assign(() => undefined, stamp, current, limits)],
];

function check(quotedSlot: bigint, slot: bigint, maxAgeSlots: bigint): QuoteFreshnessVerdict {
  return checkQuoteFreshness({ quotedSlot, quotedAt: 5_000 }, { slot, now: 5_000 }, { maxAgeSlots, maxAgeSeconds: 0 });
}

function checkTime(quotedAt: number, now: number, maxAgeSeconds: number): QuoteFreshnessVerdict {
  return checkQuoteFreshness({ quotedSlot: 7n, quotedAt }, { slot: 7n, now }, { maxAgeSlots: 0n, maxAgeSeconds });
}

function assertDeeplyFrozen(verdict: QuoteFreshnessVerdict): void {
  assert.ok(Object.isFrozen(verdict), "verdict");
  assert.ok(Object.isFrozen(verdict.slots), "slots");
  assert.ok(Object.isFrozen(verdict.time), "time");
  if (verdict.state !== "fresh") assert.ok(Object.isFrozen(verdict.reasons), "reasons");
}

describe("quote freshness input guards", () => {
  const positions: [Argument, (bad: unknown) => QuoteFreshnessVerdict][] = [
    ["stamp", bad => call(bad, current, limits)],
    ["current", bad => call(stamp, bad, limits)],
    ["limits", bad => call(stamp, current, bad)],
  ];

  for (const [argument, invoke] of positions) {
    test(`a non-object ${argument} throws a TypeError naming it`, () => {
      for (const [label, bad] of nonObjects) assert.throws(() => invoke(bad), notAnObject(argument), label);
    });
  }

  test("the first non-object argument is the one reported", () => {
    assert.throws(() => call(null, null, null), notAnObject("stamp"));
    assert.throws(() => call(stamp, null, null), notAnObject("current"));
    assert.throws(() => call(stamp, current, null), notAnObject("limits"));
  });

  test("argument shapes are checked before limit values", () => {
    const badValues = { maxAgeSlots: -1n, maxAgeSeconds: -1 };
    assert.throws(() => call(null, current, badValues), notAnObject("stamp"));
    assert.throws(() => call(stamp, null, badValues), notAnObject("current"));
    assert.throws(() => call(stamp, current, badValues), RangeError);
  });

  test("an empty object or array is never fresh", () => {
    for (const empty of [{}, []]) {
      const noStamp = call(empty, current, limits);
      assert.equal(noStamp.state, "unknown");
      assert.deepEqual(noStamp.reasons, ["quote-slot-unknown", "quote-time-unknown"]);
      const noNow = call(stamp, empty, limits);
      assert.equal(noNow.state, "unknown");
      assert.deepEqual(noNow.reasons, ["current-slot-unknown", "current-time-unknown"]);
      assert.throws(() => call(stamp, current, empty), RangeError);
    }
  });

  test("objects without a prototype are accepted", () => {
    const bare = <T extends object>(value: T): T => Object.assign(Object.create(null) as T, value);
    assert.equal(call(bare(stamp), bare(current), bare(limits)).state, "fresh");
  });
});

describe("quote freshness slot boundaries", () => {
  test("zero and u64 maximum slots have zero age against themselves", () => {
    for (const slot of [0n, U64_MAX]) {
      const verdict = check(slot, slot, 0n);
      assert.equal(verdict.state, "fresh", String(slot));
      assert.deepEqual(verdict.slots, { state: "fresh", ageSlots: 0n, maxAgeSlots: 0n });
    }
  });

  test("an age at the limit is fresh across u64", () => {
    const cases: [bigint, bigint, bigint][] = [
      [0n, 150n, 150n],
      [U64_MAX - 150n, U64_MAX, 150n],
      [0n, U64_MAX, U64_MAX],
    ];
    for (const [quoted, slot, max] of cases) {
      const verdict = check(quoted, slot, max);
      assert.equal(verdict.state, "fresh");
      assert.deepEqual(verdict.slots, { state: "fresh", ageSlots: max, maxAgeSlots: max });
    }
  });

  test("one slot over the limit is stale across u64", () => {
    const cases: [bigint, bigint, bigint][] = [
      [0n, 151n, 150n],
      [U64_MAX - 151n, U64_MAX, 150n],
      [0n, U64_MAX, U64_MAX - 1n],
    ];
    for (const [quoted, slot, max] of cases) {
      const verdict = check(quoted, slot, max);
      assert.equal(verdict.state, "stale");
      assert.deepEqual(verdict.slots,
        { state: "stale", reason: "slot-age-over-limit", ageSlots: max + 1n, maxAgeSlots: max });
    }
  });

  test("the largest slot age is exact under a zero limit", () => {
    const verdict = check(0n, U64_MAX, 0n);
    assert.equal(verdict.state, "stale");
    assert.deepEqual(verdict.slots,
      { state: "stale", reason: "slot-age-over-limit", ageSlots: U64_MAX, maxAgeSlots: 0n });
  });

  test("a slot outside u64 is unknown even under the widest limit", () => {
    for (const outside of [-1n, U64_MAX + 1n]) {
      for (const [verdict, reason] of [
        [check(outside, U64_MAX, U64_MAX), "quote-slot-unknown"],
        [check(0n, outside, U64_MAX), "current-slot-unknown"],
      ] as const) {
        assert.equal(verdict.state, "unknown", `${reason} ${outside}`);
        assert.deepEqual(verdict.slots, { state: "unknown", reason, maxAgeSlots: U64_MAX });
      }
    }
  });
});

describe("quote freshness time boundaries", () => {
  test("an age equal to the limit is fresh and one second more is stale", () => {
    const last = Number.MAX_SAFE_INTEGER;
    const cases: [number, number, number][] = [
      [0, 0, 0],
      [0, 60, 60],
      [last - 60, last, 60],
      [0, last, last],
    ];
    for (const [quotedAt, now, max] of cases) {
      const verdict = checkTime(quotedAt, now, max);
      assert.equal(verdict.state, "fresh");
      assert.deepEqual(verdict.time, { state: "fresh", ageSeconds: max, maxAgeSeconds: max });
      if (max === 0) continue;
      const stale = checkTime(quotedAt, now, max - 1);
      assert.equal(stale.state, "stale");
      assert.deepEqual(stale.time,
        { state: "stale", reason: "time-age-over-limit", ageSeconds: max, maxAgeSeconds: max - 1 });
    }
    assert.equal(checkTime(0, 1, 0).state, "stale");
  });
});

describe("quote freshness clock skew", () => {
  const widest: QuoteFreshnessLimits = { maxAgeSlots: U64_MAX, maxAgeSeconds: Number.MAX_SAFE_INTEGER };

  test("a quoted slot ahead of the current slot is unknown under the widest limits", () => {
    for (const [quotedSlot, slot] of [[1n, 0n], [U64_MAX, U64_MAX - 1n], [U64_MAX, 0n]] as const) {
      const verdict = checkQuoteFreshness({ quotedSlot, quotedAt: 5_000 }, { slot, now: 5_000 }, widest);
      assert.equal(verdict.state, "unknown");
      assert.deepEqual(verdict.slots,
        { state: "unknown", reason: "quote-slot-after-current", maxAgeSlots: U64_MAX });
    }
  });

  test("a quoted time ahead of the current time is unknown under the widest limits", () => {
    for (const [quotedAt, now] of [[1, 0], [5_001, 5_000], [Number.MAX_SAFE_INTEGER, 0]] as const) {
      const verdict = checkQuoteFreshness({ quotedSlot: 7n, quotedAt }, { slot: 7n, now }, widest);
      assert.equal(verdict.state, "unknown");
      assert.deepEqual(verdict.time, {
        state: "unknown", reason: "quote-time-after-current", maxAgeSeconds: Number.MAX_SAFE_INTEGER,
      });
    }
  });

  test("skew on both clocks lists both reasons, slots first", () => {
    const verdict = checkQuoteFreshness(stamp, { slot: 999n, now: 4_999 }, limits);
    assert.equal(verdict.state, "unknown");
    assert.deepEqual(verdict.reasons, ["quote-slot-after-current", "quote-time-after-current"]);
  });

  test("an over-limit age stays stale despite skew elsewhere", () => {
    const oldSlot = checkQuoteFreshness(stamp, { slot: 1_151n, now: 4_999 }, limits);
    assert.equal(oldSlot.state, "stale");
    assert.deepEqual(oldSlot.reasons, ["slot-age-over-limit", "quote-time-after-current"]);
    const oldTime = checkQuoteFreshness(stamp, { slot: 999n, now: 5_061 }, limits);
    assert.equal(oldTime.state, "stale");
    assert.deepEqual(oldTime.reasons, ["quote-slot-after-current", "time-age-over-limit"]);
  });
});

describe("quote freshness verdicts are frozen", () => {
  const observations: [QuoteFreshnessVerdict["state"], QuoteAgeNow][] = [
    ["fresh", current],
    ["stale", { slot: 9_000n, now: 9_000 }],
    ["unknown", { slot: 999n, now: 4_999 }],
    ["unknown", { slot: "unknown", now: "unknown" }],
  ];

  for (const [index, [state, observed]] of observations.entries()) {
    test(`observation ${index} returns a deeply frozen ${state} verdict`, () => {
      const verdict = checkQuoteFreshness(stamp, observed, limits);
      assert.equal(verdict.state, state);
      assertDeeplyFrozen(verdict);
      assert.throws(() => Object.assign(verdict, { state: "fresh" }), TypeError);
      assert.throws(() => Object.assign(verdict.slots, { state: "fresh" }), TypeError);
      assert.throws(() => Object.assign(verdict.time, { state: "fresh" }), TypeError);
      assert.equal(verdict.state, state);
    });
  }
});
