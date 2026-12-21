import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_SCHEDULE_PERIODS, type FeeSchedule, type ReleaseRound, type ReservedSupply } from "@bark/launch";
import { feeChangeMarkers, launchMarker, markersInWindow, reserveMarkers, type Marker } from "../src/markers.js";

// Synthetic inputs only: every value below is made up, and nothing is read from a chain.

const MAX = Number.MAX_SAFE_INTEGER;
const linear = (periods: number): FeeSchedule => ({ mode: "linear", cliffBps: 500, floorBps: 100, periods });
const asNumber = (value: unknown): number => value as number;
const bad = (value: unknown): never => value as never;

const BAD_TIMES: unknown[] = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, 0.5, 2 ** 53, "100", null];

test("launch marker accepts whole nonnegative seconds", () => {
  assert.deepEqual(launchMarker(0), { time: 0, kind: "launch", label: "launch" });
  assert.equal(launchMarker(MAX).time, MAX);
});

test("launch marker refuses NaN, infinite, negative or fractional times", () => {
  for (const time of BAD_TIMES) {
    assert.throws(() => launchMarker(asNumber(time)), { name: "RangeError", message: /launch time must be a nonnegative safe integer/ });
  }
});

test("fee markers keep the derived times for a valid schedule", () => {
  assert.deepEqual(feeChangeMarkers(0, linear(2), 1).map((m) => m.time), [1, 2]);
  const exponential = feeChangeMarkers(1_000, { mode: "exponential", cliffBps: 900, floorBps: 50, periods: 2 }, 30);
  assert.deepEqual(exponential.map((m) => [m.time, m.label]), [[1_030, "fee period 1"], [1_060, "fee period 2"]]);
  assert.deepEqual(feeChangeMarkers(1_000, linear(0), 60), []);
});

test("fee markers refuse a bad start time, even when the schedule is fixed", () => {
  const fixed: FeeSchedule = { mode: "fixed", cliffBps: 300, floorBps: 300, periods: 0 };
  for (const time of BAD_TIMES) {
    assert.throws(() => feeChangeMarkers(asNumber(time), linear(3), 60), /fee schedule start time must be a nonnegative safe integer/);
    assert.throws(() => feeChangeMarkers(asNumber(time), fixed, 60), /fee schedule start time/);
  }
});

test("fee markers refuse a period length that is not positive", () => {
  for (const seconds of [0, -60, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "60"]) {
    assert.throws(() => feeChangeMarkers(1_000, linear(3), asNumber(seconds)), {
      name: "RangeError",
      message: /fee period length must be a positive safe integer/,
    });
  }
});

test("fee markers refuse a missing schedule or an unknown mode", () => {
  for (const schedule of [null, undefined, "linear", 7]) {
    assert.throws(() => feeChangeMarkers(1_000, bad(schedule), 60), { name: "TypeError", message: /need a fee schedule/ });
  }
  for (const mode of ["decay", "toString", "constructor", "__proto__", "", undefined]) {
    const schedule = bad({ mode, cliffBps: 500, floorBps: 100, periods: 3 });
    assert.throws(() => feeChangeMarkers(1_000, schedule, 60), /unknown fee schedule mode/);
  }
});

test("fee markers bound the decaying period count", () => {
  // The finite bound is checked first. Without the bound the test then fails here, before the
  // infinite count below could loop forever.
  assert.throws(() => feeChangeMarkers(0, linear(MAX_SCHEDULE_PERIODS + 1), 60), /periods must be a whole number within 0\.\./);
  for (const periods of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5, 2 ** 53, "3", null]) {
    assert.throws(() => feeChangeMarkers(0, linear(asNumber(periods)), 60), { name: "RangeError", message: /fee schedule periods/ });
  }
  const largest = feeChangeMarkers(0, linear(MAX_SCHEDULE_PERIODS), 60);
  assert.equal(largest.length, MAX_SCHEDULE_PERIODS);
  assert.equal(largest.at(-1)?.time, MAX_SCHEDULE_PERIODS * 60);
});

test("fee markers keep every time an exact safe integer", () => {
  const edge = feeChangeMarkers(MAX - 60, linear(1), 60);
  assert.equal(edge[0]?.time, MAX);
  assert.throws(() => feeChangeMarkers(MAX - 59, linear(1), 60), /beyond the safe integer range/);
  // 2 * (2^52 + 1) is above 2^53; a double product would round it, the bigint check does not.
  assert.throws(() => feeChangeMarkers(0, linear(2), 2 ** 52 + 1), /beyond the safe integer range/);
  assert.throws(() => feeChangeMarkers(MAX, linear(1), 1), /beyond the safe integer range/);
});

const round = (opensAt: number, shareBps: number): ReleaseRound => ({ opensAt, shareBps });
const reserve = (rounds: unknown): ReservedSupply => bad({ reservedBps: 3_500, rounds });

test("reserve markers label shares from 0 to 10000 bps", () => {
  const markers = reserveMarkers(reserve([round(0, 0), round(60, 1), round(120, 10_000)]));
  assert.deepEqual(markers.map((m) => [m.time, m.label, m.amount]), [
    [0, "reserve round 1 (0.00%)", 0n],
    [60, "reserve round 2 (0.01%)", 1n],
    [120, "reserve round 3 (100.00%)", 10_000n],
  ]);
  assert.ok(markers.every((m) => m.kind === "reserve-release"));
  assert.deepEqual(reserveMarkers(reserve([])), []);
});

test("reserve markers refuse a missing reserve or non-array rounds", () => {
  for (const reserved of [null, undefined, 3_500]) {
    assert.throws(() => reserveMarkers(bad(reserved)), { name: "TypeError", message: /need a reserved supply/ });
  }
  for (const rounds of [undefined, null, {}, "rounds", { length: 1, 0: round(1, 1) }]) {
    assert.throws(() => reserveMarkers(reserve(rounds)), { name: "TypeError", message: /reserve rounds must be an array/ });
  }
});

test("reserve markers refuse a round list with holes", () => {
  const holey: ReleaseRound[] = [round(1, 1)];
  holey[2] = round(3, 3);
  assert.throws(() => reserveMarkers(reserve(holey)), /reserve rounds must not have holes: entry 1 is missing/);
  // A huge length over one entry stops at the first hole instead of walking every index.
  const huge: ReleaseRound[] = [round(1, 1)];
  huge.length = 2 ** 32 - 1;
  assert.throws(() => reserveMarkers(reserve(huge)), /entry 1 is missing/);
});

test("reserve markers refuse a bad round, opening time or share", () => {
  assert.throws(() => reserveMarkers(reserve([round(1, 1), null])), { name: "TypeError", message: /reserve round 2 must state/ });
  for (const opensAt of BAD_TIMES) {
    assert.throws(() => reserveMarkers(reserve([round(asNumber(opensAt), 1_000)])), {
      name: "RangeError",
      message: /reserve round 1 opening time must be a nonnegative safe integer/,
    });
  }
  for (const shareBps of [-1, 10_001, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "100", null]) {
    assert.throws(() => reserveMarkers(reserve([round(60, 100), round(120, asNumber(shareBps))])), {
      name: "RangeError",
      message: /reserve round 2 share must be a whole number within 0\.\.10000 bps/,
    });
  }
});

test("reserve markers read each round field exactly once", () => {
  const reads = { opensAt: 0, shareBps: 0 };
  const shifting = {
    get opensAt() {
      reads.opensAt += 1;
      return reads.opensAt === 1 ? 600 : Number.NaN;
    },
    get shareBps() {
      reads.shareBps += 1;
      return reads.shareBps === 1 ? 2_500 : 99_999;
    },
  };
  const [released] = reserveMarkers(reserve([shifting]));
  assert.deepEqual(reads, { opensAt: 1, shareBps: 1 });
  assert.equal(released?.time, 600);
  assert.equal(released?.label, "reserve round 1 (25.00%)");
  assert.equal(released?.amount, 2_500n);
});

const marker = (time: number, label = "m" + time): Marker => ({ time, kind: "fee-change", label });

test("window keeps both ends, sorts stably and leaves the input alone", () => {
  const input = [marker(300), marker(100, "first"), marker(50), marker(100, "second"), marker(400)];
  const before = input.map((m) => m.label);
  const visible = markersInWindow(input, 100, 300);
  assert.deepEqual(visible.map((m) => m.label), ["first", "second", "m300"]);
  assert.deepEqual(input.map((m) => m.label), before);
  assert.deepEqual(markersInWindow(input, 100, 100).map((m) => m.label), ["first", "second"]);
  assert.deepEqual(markersInWindow([], 0, 0), []);
});

test("window refuses bounds that are not finite or are inverted", () => {
  const input = [marker(100)];
  for (const bound of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "100", null]) {
    assert.throws(() => markersInWindow(input, asNumber(bound), 200), { name: "RangeError", message: /bounds must be finite numbers/ });
    assert.throws(() => markersInWindow(input, 0, asNumber(bound)), { name: "RangeError", message: /bounds must be finite numbers/ });
  }
  assert.throws(() => markersInWindow(input, 200, 100), { name: "RangeError", message: /starts after it ends/ });
  assert.throws(() => markersInWindow([], 1, 0), /starts after it ends/);
});

test("window refuses a marker list that is not dense", () => {
  for (const markers of [null, undefined, {}, "markers"]) {
    assert.throws(() => markersInWindow(bad(markers), 0, 1), { name: "TypeError", message: /markers must be an array/ });
  }
  const holey: Marker[] = [marker(1)];
  holey[2] = marker(3);
  assert.throws(() => markersInWindow(holey, 0, 10), /markers must not have holes: entry 1 is missing/);
  const huge: Marker[] = [marker(1)];
  huge.length = 2 ** 32 - 1;
  assert.throws(() => markersInWindow(huge, 0, 10), /entry 1 is missing/);
});

test("window refuses a marker without a finite time", () => {
  for (const entry of [null, 5, { kind: "launch", label: "launch" }, marker(Number.NaN), marker(Number.POSITIVE_INFINITY), { ...marker(1), time: "1" }]) {
    assert.throws(() => markersInWindow([marker(1), bad(entry)], 0, 10), {
      name: "TypeError",
      message: /marker 1 must be an object with a finite time/,
    });
  }
});
