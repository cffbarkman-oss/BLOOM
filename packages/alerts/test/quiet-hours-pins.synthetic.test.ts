/**
 * Boundary pins for quiet hours: window edges, local midnight, and settings that cannot be applied.
 *
 * Synthetic data only, with no clock and no network. Expected instants are written out in UTC and never
 * reuse the arithmetic under test. The sibling suites check `isQuiet` and `nextOpen` for
 * every UTC minute. This one holds all four entry points to the same edge, in zones whose midnight is
 * not UTC midnight.
 *
 * Tests stay at the top level, where the package test count can see them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createQuietHours,
  QUIET_HOURS_MAX_SECONDS,
  releaseDue,
  type QuietCandidate,
  type QuietHoursPolicy,
} from "../src/quiet-hours.js";

/** Unix seconds of a UTC instant such as `2026-01-15T13:00:00Z`. */
const sec = (iso: string): number => {
  const at = Date.parse(iso) / 1000;
  assert.ok(Number.isSafeInteger(at), iso);
  return at;
};
/** Minutes after midnight of a wall time such as `22:00`. */
const minuteOf = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
const windowIn = (timeZone: string, start: string, end: string, urgentClasses: string[] = []) =>
  createQuietHours({ timeZone, startMinute: minuteOf(start), endMinute: minuteOf(end), urgentClasses });
const candidate = (at: number, alertClass = "trade"): QuietCandidate =>
  ({ delivery: { ruleId: "r", mint: "synthetic-mint-a", channels: ["app"], message: "fired", at }, alertClass });

/** Freeze a value and all it holds, so that any write by the code under test throws. */
function deepFreeze<V>(value: V): V {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** The refusal the module documents. A stray TypeError or RangeError has another name and fails. */
const refusal = (message: string): { name: string; message: string } => ({ name: "Error", message });

test("quiet hours pins: every entry point agrees at the first and last second", () => {
  const rows: Array<[zone: string, start: string, end: string, startsAt: string, endsAt: string]> = [
    ["UTC", "13:00", "14:00", "2026-01-15T13:00:00Z", "2026-01-15T14:00:00Z"],
    ["Europe/Stockholm", "22:00", "07:00", "2026-07-15T20:00:00Z", "2026-07-16T05:00:00Z"],
    ["Asia/Kathmandu", "09:15", "17:45", "2026-01-15T03:30:00Z", "2026-01-15T12:00:00Z"],
    // Ends at midnight, starts at midnight, and the last minute of the day.
    ["America/New_York", "23:00", "00:00", "2026-01-16T04:00:00Z", "2026-01-16T05:00:00Z"],
    ["Asia/Tokyo", "00:00", "06:00", "2026-01-14T15:00:00Z", "2026-01-14T21:00:00Z"],
    ["Pacific/Kiritimati", "23:59", "00:00", "2026-01-15T09:59:00Z", "2026-01-15T10:00:00Z"],
  ];
  for (const [zone, start, end, startsAt, endsAt] of rows) {
    const hours = windowIn(zone, start, end, ["claim"]);
    const first = sec(startsAt);
    const open = sec(endsAt);
    assert.equal(hours.localTime(first).slice(11), start + ":00", zone);
    assert.equal(hours.localTime(open).slice(11), end + ":00", zone);

    const samples: Array<[at: number, quiet: boolean]> = [
      [first - 1, false], [first, true], [first + 1, true], [open - 1, true], [open, false], [open + 1, false],
    ];
    for (const [at, quiet] of samples) {
      const where = zone + " " + hours.localTime(at);
      const deliverAt = quiet ? open : at;
      assert.equal(hours.isQuiet(at), quiet, where);
      assert.equal(hours.nextOpen(at), deliverAt, where);

      const input = candidate(at);
      const records = hours.schedule([input]);
      assert.deepEqual(records, [{
        status: "scheduled",
        delivery: input.delivery,
        alertClass: "trade",
        urgent: false,
        deliverAt,
        heldSeconds: deliverAt - at,
        deferredBy: quiet ? ["quiet-hours"] : [],
      }], where);

      // It is held one second before its release and due at that release.
      assert.deepEqual(releaseDue(records, deliverAt - 1), { due: [], waiting: records }, where);
      assert.deepEqual(releaseDue(records, deliverAt), { due: records, waiting: [] }, where);

      // An urgent class leaves at its own second on either side of both edges.
      const [urgent] = hours.schedule([candidate(at, "claim")]);
      assert.ok(urgent?.status === "scheduled", where);
      assert.deepEqual([urgent.deliverAt, urgent.heldSeconds, urgent.deferredBy], [at, 0, []], where);
    }
  }
});

test("quiet hours pins: both sides of local midnight share one release", () => {
  // Local midnight here is also the turn of a year, a leap day and a month.
  const rows: Array<[zone: string, midnight: string, before: string, after: string]> = [
    ["Europe/Stockholm", "2026-12-31T23:00:00Z", "2026-12-31T23:59:59", "2027-01-01T00:00:00"],
    ["America/New_York", "2028-02-29T05:00:00Z", "2028-02-28T23:59:59", "2028-02-29T00:00:00"],
    ["Asia/Kathmandu", "2027-02-28T18:15:00Z", "2027-02-28T23:59:59", "2027-03-01T00:00:00"],
  ];
  for (const [zone, midnightAt, before, after] of rows) {
    const hours = windowIn(zone, "22:00", "07:00");
    const midnight = sec(midnightAt);
    assert.equal(hours.localTime(midnight - 1), before);
    assert.equal(hours.localTime(midnight), after);

    const open = midnight + 7 * 3600;
    const quiet = [-7200, -3600, -1, 0, 1, 3600, 7 * 3600 - 1].map(offset => midnight + offset);
    const loud = [-12 * 3600, -7201, 7 * 3600, 12 * 3600].map(offset => midnight + offset);
    for (const at of quiet) {
      assert.equal(hours.isQuiet(at), true, hours.localTime(at));
      assert.equal(hours.nextOpen(at), open, hours.localTime(at));
    }
    for (const at of loud) {
      assert.equal(hours.isQuiet(at), false, hours.localTime(at));
      assert.equal(hours.nextOpen(at), at, hours.localTime(at));
    }
  }
});

test("quiet hours pins: a window and its swapped twin split the whole clock", () => {
  // Swapping start and end turns a night into the day around it, so exactly one is quiet at any time.
  // The samples cover both clock changes in Stockholm, where a gap or an overlap would show.
  const night = windowIn("Europe/Stockholm", "22:00", "07:00");
  const day = windowIn("Europe/Stockholm", "07:00", "22:00");
  for (const from of ["2026-03-28T00:00:00Z", "2026-10-24T00:00:00Z"]) {
    let nights = 0;
    let days = 0;
    for (let at = sec(from); at < sec(from) + 3 * 86_400; at += 599) {
      const where = night.localTime(at);
      assert.notEqual(night.isQuiet(at), day.isQuiet(at), where);
      const [holding, other] = night.isQuiet(at) ? [night, day] : [day, night];
      const handover = holding.nextOpen(at);
      assert.ok(handover > at, where);
      assert.equal(holding.isQuiet(handover - 1), true, where);
      assert.equal(other.isQuiet(handover), true, where);
      assert.equal(other.isQuiet(handover - 1), false, where);
      if (holding === night) nights += 1;
      else days += 1;
    }
    // Both halves are really sampled.
    assert.ok(nights > 100 && days > 100, String(nights) + " " + String(days));
  }
});

test("quiet hours pins: a midnight the clocks skip ends the window at the jump", () => {
  // Sao Paulo went from 23:59:59 on 3 November 2018 straight to 01:00:00 on the 4th.
  const zone = "America/Sao_Paulo";
  const jump = sec("2018-11-04T03:00:00Z");
  for (const end of ["00:00", "00:30", "01:00"]) {
    const hours = windowIn(zone, "22:00", end);
    assert.equal(hours.localTime(jump - 1), "2018-11-03T23:59:59");
    assert.equal(hours.localTime(jump), "2018-11-04T01:00:00");
    assert.equal(hours.isQuiet(jump - 1), true, end);
    assert.equal(hours.isQuiet(jump), false, end);
    assert.equal(hours.nextOpen(jump - 2 * 3600), jump, end);
    assert.equal(hours.nextOpen(jump - 1), jump, end);
  }
  // A window that lies wholly inside the skipped hour holds nothing that night.
  const skipped = windowIn(zone, "00:00", "01:00");
  for (const at of [jump - 3600, jump - 1, jump, jump + 3600]) {
    assert.equal(skipped.isQuiet(at), false, skipped.localTime(at));
    assert.equal(skipped.nextOpen(at), at, skipped.localTime(at));
  }
  // The next night has a midnight, so the same window holds alerts again.
  assert.equal(skipped.nextOpen(sec("2018-11-05T02:00:00Z")), sec("2018-11-05T03:00:00Z"));
});

test("quiet hours pins: a repeated last hour is quiet both times", () => {
  // On 17 February 2018 Sao Paulo reached midnight and went back to 23:00 on the same date.
  const zone = "America/Sao_Paulo";
  const back = sec("2018-02-18T02:00:00Z");
  const midnight = sec("2018-02-18T03:00:00Z");
  const untilMidnight = windowIn(zone, "22:00", "00:00");
  assert.equal(untilMidnight.localTime(back - 1), "2018-02-17T23:59:59");
  assert.equal(untilMidnight.localTime(back), "2018-02-17T23:00:00");
  assert.equal(untilMidnight.localTime(midnight), "2018-02-18T00:00:00");
  for (const at of [back - 2 * 3600, back - 1, back, midnight - 1]) {
    assert.equal(untilMidnight.isQuiet(at), true, String(at));
    assert.equal(untilMidnight.nextOpen(at), midnight, String(at));
  }
  assert.equal(untilMidnight.isQuiet(midnight), false);

  // A half hour inside the repeated hour closes, opens, and closes once more.
  const half = windowIn(zone, "23:00", "23:30");
  assert.equal(half.nextOpen(back - 3600), back - 1800);
  assert.equal(half.nextOpen(back - 1), back - 1);
  assert.equal(half.nextOpen(back), back + 1800);
  assert.equal(half.isQuiet(back + 1800), false);
});

test("quiet hours pins: each unusable setting is refused by name", () => {
  const good = { timeZone: "UTC", startMinute: 22 * 60, endMinute: 7 * 60 };
  const build = (policy: unknown) => () => createQuietHours(policy as QuietHoursPolicy);
  const without = (key: keyof typeof good): Record<string, unknown> =>
    Object.fromEntries(Object.entries(good).filter(([name]) => name !== key));

  for (const policy of [undefined, null, "22:00-07:00", 7, true]) {
    assert.throws(build(policy), refusal("quiet hours need a policy object"), String(policy));
  }

  const noZone = refusal("quiet hours need an IANA time zone");
  assert.throws(build({}), noZone);
  assert.throws(build(without("timeZone")), noZone);
  for (const timeZone of [null, "", "\t", 60, ["UTC"]]) {
    assert.throws(build({ ...good, timeZone }), noZone, String(timeZone));
  }
  // The runtime throws a RangeError for these. The caller must see the module's own refusal.
  for (const timeZone of ["UTC ", "Europe/Atlantis", "+25:00"]) {
    assert.throws(build({ ...good, timeZone }), refusal("unknown time zone: " + timeZone));
  }

  const badMinute = refusal("quiet window minutes must be integers from 0 to 1439");
  for (const key of ["startMinute", "endMinute"] as const) {
    assert.throws(build(without(key)), badMinute, key);
    for (const value of [null, "22:00", "60", -1, 0.5, 1440, Number.NaN, Number.POSITIVE_INFINITY, 60n, true, [60], new Number(60)]) {
      assert.throws(build({ ...good, [key]: value }), badMinute, key + " " + typeof value + " " + String(value));
    }
  }
  // Equal bounds could mean always or never, so the module takes neither reading.
  for (const minute of [0, 720, 1439]) {
    assert.throws(build({ ...good, startMinute: minute, endMinute: minute }), refusal("quiet window start and end must differ"));
  }

  const badClasses = refusal("urgent classes must be nonempty strings");
  for (const urgentClasses of ["claim", {}, new Set(["claim"]), [""], [1], ["claim", null]]) {
    assert.throws(build({ ...good, urgentClasses }), badClasses, typeof urgentClasses);
  }
  // An absent list is the one optional setting, and it makes nothing urgent.
  for (const policy of [good, { ...good, urgentClasses: undefined }, { ...good, urgentClasses: null }, { ...good, urgentClasses: [] }]) {
    const hours = build(policy)();
    assert.deepEqual(hours.policy, { ...good, urgentClasses: [] });
    assert.equal(hours.isQuiet(sec("2026-01-15T22:00:00Z")), true);
  }
});

test("quiet hours pins: the outermost valid minutes and seconds are accepted", () => {
  // Minute 0 and minute 1439 are the ends of the documented range.
  const lastMinute = windowIn("UTC", "23:59", "00:00");
  const allButLast = windowIn("UTC", "00:00", "23:59");
  const epoch = 0;
  assert.equal(lastMinute.localTime(epoch), "1970-01-01T00:00:00");
  assert.equal(lastMinute.isQuiet(epoch), false);
  assert.equal(allButLast.isQuiet(epoch), true);
  assert.equal(allButLast.nextOpen(epoch), 86_400 - 60);
  assert.equal(allButLast.localTime(QUIET_HOURS_MAX_SECONDS), "9999-12-31T23:59:59");
  assert.equal(allButLast.nextOpen(QUIET_HOURS_MAX_SECONDS), QUIET_HOURS_MAX_SECONDS);
  assert.deepEqual(releaseDue([], epoch), { due: [], waiting: [] });
  assert.deepEqual(releaseDue([], QUIET_HOURS_MAX_SECONDS), { due: [], waiting: [] });
});

test("quiet hours pins: a bad time gets the documented refusal at every entry point", () => {
  const hours = windowIn("Europe/Stockholm", "22:00", "07:00");
  const range = " must be whole Unix seconds from 0 to 253402300799";
  const badTimes: unknown[] = [
    undefined, null, "0", "2026-01-15T22:00:00Z", 1n, true, new Date(0), {},
    -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, QUIET_HOURS_MAX_SECONDS + 1,
    Date.UTC(2026, 0, 15), // Milliseconds, the likeliest slip.
  ];
  // Milliseconds in 2026 are already past the last accepted second.
  assert.ok(Date.UTC(2026, 0, 15) > QUIET_HOURS_MAX_SECONDS);
  for (const value of badTimes) {
    const at = value as number;
    const label = typeof value + " " + String(value);
    assert.throws(() => hours.isQuiet(at), refusal("time" + range), label);
    assert.throws(() => hours.nextOpen(at), refusal("time" + range), label);
    assert.throws(() => hours.localTime(at), refusal("time" + range), label);
    assert.throws(() => releaseDue([], at), refusal("release time" + range), label);
    // In a batch the same value costs one record its schedule and throws nothing.
    const edge = sec("2026-01-15T21:00:00Z");
    const records = hours.schedule([candidate(at), candidate(edge)]);
    assert.deepEqual(records[0], {
      status: "refused", delivery: candidate(at).delivery, alertClass: "trade", reason: "delivery time unavailable",
    }, label);
    assert.ok(records[1]?.status === "scheduled", label);
    assert.equal(records[1].deliverAt, sec("2026-01-16T06:00:00Z"), label);
  }
  for (const batch of [undefined, null, {}, "alerts"]) {
    assert.throws(
      () => hours.schedule(batch as unknown as QuietCandidate[]),
      refusal("quiet hours schedule needs an array of candidates"),
    );
  }
});

test("quiet hours pins: frozen settings and alerts work and stay as they were", () => {
  const policy = deepFreeze({
    timeZone: "europe/stockholm", startMinute: 22 * 60, endMinute: 7 * 60, urgentClasses: ["claim"],
  });
  const start = sec("2026-01-15T21:00:00Z");
  const end = sec("2026-01-16T06:00:00Z");
  // Out of time order, with both edges, an urgent class and a refused time.
  const input = deepFreeze([candidate(end), candidate(start), candidate(-1), candidate(start, "claim")]);
  const policyBefore = structuredClone(policy);
  const inputBefore = structuredClone(input);

  const hours = createQuietHours(policy);
  const records = hours.schedule(input);
  assert.deepEqual(
    records.map(entry => entry.status === "scheduled" ? entry.deliverAt : entry.reason),
    [end, end, "delivery time unavailable", start],
  );
  assert.deepEqual(policy, policyBefore);
  assert.deepEqual(input, inputBefore);

  // A scheduled record owns its delivery. A refused one hands back the very object it was given.
  const [held, , refused] = records;
  assert.ok(held?.status === "scheduled" && refused?.status === "refused");
  held.delivery.message = "edited";
  held.delivery.channels.push("telegram");
  assert.equal(refused.delivery, input[2]?.delivery);
  assert.deepEqual(input, inputBefore);
  assert.notDeepEqual(records, hours.schedule(input), "the edit reached only the first result");
});
