/**
 * Quiet-hours release range and exact liquidity-drop rounding.
 *
 * Synthetic data only, with no clock and no network. The expected values come from integers or from
 * a scan, never from the arithmetic under test. The sibling invariants suite holds the short cases.
 * Tests stay at the top level, where the package test count can see them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { liquidityDrop, liquidityDropAlert } from "../src/liquidity-drop.js";
import { LiquidityWatch } from "../src/liquidity-watch.js";
import {
  createQuietHours,
  QUIET_HOURS_MAX_SECONDS as MAX,
  releaseDue,
  type QuietCandidate,
  type QuietRecord,
} from "../src/quiet-hours.js";

const MINT = "synthetic-mint-a";

// Quiet hours.

const candidate = (ruleId: string, at: number, throttleSeconds = 0, alertClass = "trade"): QuietCandidate =>
  ({ delivery: { ruleId, mint: MINT, channels: ["app"], message: ruleId, at }, alertClass, throttleSeconds });
const refused = (input: QuietCandidate): QuietRecord =>
  ({ status: "refused", delivery: input.delivery, alertClass: input.alertClass, reason: "release time out of range" });
/** The release time of a scheduled record, or the reason it was refused. */
const outcome = (entry: QuietRecord): number | string => entry.status === "scheduled" ? entry.deliverAt : entry.reason;
const utc = (year: number, month: number, day: number, hour: number, minute = 0): number =>
  Date.UTC(year, month - 1, day, hour, minute) / 1000;
const window = (timeZone: string, startMinute: number, endMinute: number, urgentClasses: string[] = []) =>
  createQuietHours({ timeZone, startMinute, endMinute, urgentClasses });

test("quiet hours: a release may be as late as the last accepted second", () => {
  // The range ends at 23:59:59 UTC. This window ends one second later, at midnight.
  const midnight = window("UTC", 23 * 60, 0);
  const late = candidate("r", MAX - 600);
  assert.deepEqual(midnight.schedule([late]), [refused(late)]);
  assert.throws(() => midnight.nextOpen(MAX - 600), {
    name: "RangeError",
    message: "release time out of range: the quiet window ends after 253402300799",
  });
  assert.throws(() => midnight.nextOpen(MAX), { name: "RangeError" });
  assert.equal(midnight.isQuiet(MAX), true, "the clock itself still reads the last second");

  // One minute earlier the window ends in range, so the alert is held and comes due.
  const minuteBefore = window("UTC", 23 * 60, 23 * 60 + 59);
  assert.equal(minuteBefore.nextOpen(MAX - 600), MAX - 59);
  const held = minuteBefore.schedule([late, candidate("last", MAX)]);
  assert.deepEqual(held.map(outcome), [MAX - 59, MAX]);
  assert.equal(releaseDue(held, MAX).due.length, 2);

  // An urgent alert does not wait for the window. It is released at its own time.
  const urgent = window("UTC", 23 * 60, 0, ["claim"]).schedule([candidate("r", MAX - 600, 0, "claim"), late]);
  assert.deepEqual(urgent.map(outcome), [MAX - 600, "release time out of range"]);
});

test("quiet hours: near the end of the range each alert matches a scan or is refused", () => {
  // Every offset and window bound is a multiple of 15 minutes, so the window can only open at one.
  const step = 900;
  const zones = ["UTC", "Europe/Stockholm", "Asia/Kathmandu", "America/New_York", "Pacific/Kiritimati", "Pacific/Pago_Pago"];
  const bounds: Array<[number, number]> = [[22 * 60, 7 * 60], [23 * 60, 0], [0, 23 * 60 + 45], [12 * 60, 13 * 60]];
  let waited = 0;
  let refusals = 0;
  for (const zone of zones) {
    for (const [start, end] of bounds) {
      const hours = window(zone, start, end);
      for (let at = MAX - 36 * 3600; at <= MAX; at += 3541) {
        let open: number | undefined = at;
        while (open !== undefined && hours.isQuiet(open)) {
          const next: number = (Math.floor(open / step) + 1) * step;
          open = next <= MAX ? next : undefined;
        }
        const where = zone + " " + String(start) + "-" + String(end) + " at " + hours.localTime(at);
        const input = candidate("r", at);
        const [record] = hours.schedule([input]);
        if (open === undefined) {
          assert.deepEqual(record, refused(input), where);
          assert.throws(() => hours.nextOpen(at), { name: "RangeError" }, where);
          refusals += 1;
        } else {
          assert.equal(outcome(record!), open, where);
          assert.equal(hours.nextOpen(at), open, where);
          assert.equal(releaseDue([record!], MAX).due.length, 1, where);
          if (open > at) waited += 1;
        }
      }
    }
  }
  // Both answers occur often, so a constant answer could not pass.
  assert.ok(waited > 50 && refusals > 50, String(waited) + " " + String(refusals));
});

test("quiet hours: a pace that lands in the last window is refused, and the pace stays", () => {
  const midnight = MAX + 1;
  const hours = window("UTC", 23 * 60, 60, ["claim"]);
  const input = [
    candidate("r", midnight - 90 * 60, 3600),
    candidate("r", midnight - 80 * 60, 3600), // Paced to 23:30, and that window ends at 01:00.
    candidate("r", midnight - 70 * 60, 600), // Twenty minutes after the first one, so it goes at once.
    candidate("r", midnight - 10 * 60, 0), // Inside the window with no pace of its own.
    candidate("r", midnight - 5 * 60, 0, "claim"),
  ];
  const records = hours.schedule(input);
  assert.deepEqual(records.map(outcome), [
    midnight - 90 * 60,
    "release time out of range",
    midnight - 70 * 60,
    "release time out of range",
    midnight - 5 * 60,
  ]);
  assert.deepEqual(records[1], refused(input[1]!));
  // Nothing is left waiting at the end of the range. The host has a reason for each refused alert.
  const released = releaseDue(records, MAX);
  assert.deepEqual([released.due.length, released.waiting.length], [3, 0]);
});

test("quiet hours: a pace beyond any date is refused, not thrown", () => {
  const hours = window("UTC", 60, 120);
  const at = utc(2026, 1, 15, 12);
  const input = [candidate("r", at), candidate("r", at + 1, Number.MAX_SAFE_INTEGER), candidate("r", at + 2)];
  assert.deepEqual(hours.schedule(input).map(outcome), [at, "release time out of range", at + 2]);
});

test("quiet hours: releases across zone transitions keep their exact seconds", () => {
  const cases: Array<[string, number, number, number, number]> = [
    // Spring forward and fall back in Stockholm. Both open at 07:00 local time.
    ["Europe/Stockholm", 22 * 60, 7 * 60, utc(2026, 3, 28, 22), utc(2026, 3, 29, 5)],
    ["Europe/Stockholm", 22 * 60, 7 * 60, utc(2026, 10, 24, 22), utc(2026, 10, 25, 6)],
    // The repeated hour in New York stays quiet twice.
    ["America/New_York", 60, 120, utc(2026, 11, 1, 5, 30), utc(2026, 11, 1, 7)],
    // Lord Howe skips 02:00 to 02:30, so a window that ends at 02:15 opens at the transition.
    ["Australia/Lord_Howe", 60, 135, utc(2026, 10, 3, 15), utc(2026, 10, 3, 15, 30)],
  ];
  for (const [zone, start, end, at, open] of cases) {
    const hours = window(zone, start, end);
    assert.equal(hours.nextOpen(at), open, zone);
    assert.deepEqual(hours.schedule([candidate("r", at)]).map(outcome), [open], zone);
  }
});

// Liquidity drops.

/** A fixed linear congruential sequence, so the run is the same every time. */
function sequence(seed: bigint): (below: number) => number {
  let state = seed;
  return below => {
    state = (state * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) % 2n ** 64n;
    return Number((state >> 11n) % BigInt(below));
  };
}

/** `units` with the decimal point moved `places` to the left, read as JSON would read it. */
function amount(units: number, places: number): number {
  const text = String(units).padStart(places + 1, "0");
  return Number(places === 0 ? text : text.slice(0, -places) + "." + text.slice(-places));
}

test("liquidity drop: every exact half rounds up, in whole and in decimal amounts", () => {
  const wrong: string[] = [];
  let halves = 0;
  let floatShort = 0;
  for (let previous = 1; previous <= 1_600; previous += 1) {
    for (let lost = 1; lost <= previous; lost += 1) {
      // The drop is a half point exactly when it is an odd number of half basis points.
      const halfBps = (20_000 * lost) / previous;
      if (halfBps % 2 !== 1) continue;
      const expected = (halfBps + 1) / 2;
      for (const places of [0, 2, 8]) {
        const previousUsd = amount(previous, places);
        const currentUsd = amount(previous - lost, places);
        const { dropBps } = liquidityDrop({ previousUsd, currentUsd });
        if (dropBps !== expected && wrong.length < 5) wrong.push([previousUsd, currentUsd, dropBps, expected].join(" "));
        if (Math.round(((previousUsd - currentUsd) / previousUsd) * 10_000) !== expected) floatShort += 1;
        halves += 1;
      }
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(halves > 5_000, String(halves));
  // The sweep reaches the inputs that dividing doubles gets wrong.
  assert.ok(floatShort > 100, String(floatShort));
});

test("liquidity drop: one unit on either side of a half decides the rounding", () => {
  const next = sequence(20_261_228n);
  const wrong: string[] = [];
  const check = (previous: number, lost: number, places: number, expected: number): void => {
    const observation = { previousUsd: amount(previous, places), currentUsd: amount(previous - lost, places) };
    const { dropBps } = liquidityDrop(observation);
    if (dropBps !== expected && wrong.length < 5) wrong.push([previous, lost, places, dropBps, expected].join(" "));
  };
  for (let i = 0; i < 20_000; i += 1) {
    // Half a basis point of the baseline is `half` units. Baselines stay within 15 digits, which a double keeps.
    const half = 2 + next(10 ** (1 + next(10)));
    const previous = half * 20_000;
    const places = next(12);
    const bps = next(10_000);
    const lost = (2 * bps + 1) * half;
    check(previous, lost, places, bps + 1);
    check(previous, lost - 1, places, bps);
    check(previous, lost + 1, places, bps + 1);
  }
  assert.deepEqual(wrong, []);
});

test("liquidity drop: scattered amounts match integer rounding", () => {
  const next = sequence(7n);
  const wrong: string[] = [];
  for (let i = 0; i < 20_000; i += 1) {
    const places = next(12);
    const previous = 1 + next(10 ** (1 + next(15)));
    const current = next(previous + 1);
    const lost = BigInt(previous - current);
    const expected = Number((lost * 20_000n + BigInt(previous)) / (2n * BigInt(previous)));
    const { dropBps } = liquidityDrop({ previousUsd: amount(previous, places), currentUsd: amount(current, places) });
    if (dropBps !== expected && wrong.length < 5) wrong.push([previous, current, places, dropBps, expected].join(" "));
  }
  assert.deepEqual(wrong, []);
});

test("liquidity drop: amounts far apart in size and in exponent form stay exact", () => {
  const cases: Array<[number, number, number]> = [
    [Number.MAX_VALUE, 0, 10_000],
    [Number.MAX_VALUE, Number.MIN_VALUE, 10_000],
    [Number.MIN_VALUE, 0, 10_000],
    [Number.MIN_VALUE, -0, 10_000],
    [1e21, 5e20, 5_000],
    [3e-7, 2e-7, 3_333],
    [1e300, 9.99e299, 10],
    // A half of a basis point, a hair less, and the smallest step a double can take.
    [20_000, 19_999, 1],
    [20_000, 19_999.000000001, 0],
    [1, 1 - Number.EPSILON / 2, 0],
  ];
  for (const [previousUsd, currentUsd, dropBps] of cases) {
    assert.equal(liquidityDrop({ previousUsd, currentUsd }).dropBps, dropBps, String(previousUsd) + " to " + String(currentUsd));
  }
});

test("liquidity drop: nothing fires at any threshold unless liquidity fell", () => {
  // The first four thresholds lie inside the rounding allowance, where a loss of zero used to pass.
  const thresholds = [0, Number.MIN_VALUE, 1e-12, 1e-9, 1e-6, 1, 3_000, 10_000];
  const previousUsd = 10_000.1;
  for (const minDropBps of thresholds) {
    for (const currentUsd of [previousUsd, previousUsd + 2 ** -39, 10_000.11, 12_000, Number.MAX_VALUE]) {
      const observation = { previousUsd, currentUsd };
      const where = String(currentUsd) + " at " + String(minDropBps);
      assert.deepEqual(liquidityDrop(observation, { minDropBps }), { dropBps: 0, triggered: false, ...observation }, where);
      assert.equal(liquidityDropAlert(MINT, observation, { minDropBps }), null, where);
    }
    // A full drain reaches each of them.
    assert.equal(liquidityDrop({ previousUsd, currentUsd: 0 }, { minDropBps }).triggered, true, String(minDropBps));
  }
  // A zero threshold still reports the smallest real loss, shown as zero basis points.
  const smallest = liquidityDrop({ previousUsd, currentUsd: previousUsd - 2 ** -39 }, { minDropBps: 0 });
  assert.deepEqual([smallest.dropBps, smallest.triggered], [0, true]);
});

test("liquidity watch: at a zero threshold a rise does not consume the alert interval", () => {
  const watch = new LiquidityWatch({ minDropBps: 0, minAlertIntervalSeconds: 900 });
  assert.equal(watch.observe(MINT, 10_000, 100), null, "the first reading only seeds the baseline");
  assert.equal(watch.observe(MINT, 10_000, 200), null, "a flat reading");
  assert.equal(watch.observe(MINT, 12_000, 300), null, "a rise");
  // A false alert at 300 would have silenced this real one until 1200.
  assert.deepEqual(watch.observe(MINT, 6_000, 400), {
    kind: "liquidity-drop",
    mint: MINT,
    dropBps: 5_000,
    previousUsd: 12_000,
    currentUsd: 6_000,
    message: MINT + " liquidity fell 50.0% (from 12000 to 6000 USD)",
  });
});
