import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AlertRule } from "../src/alerts.js";
import type { AlertChannel, Delivery } from "../src/delivery.js";
import { createEngine } from "../src/engine.js";
import { createQuietHours, releaseDue, type QuietCandidate, type QuietRecord } from "../src/quiet-hours.js";

// All times are synthetic Unix seconds; nothing reads a clock or the network.
const utc = (year: number, month: number, day: number, hour: number, minute = 0, second = 0): number =>
  Date.UTC(year, month - 1, day, hour, minute, second) / 1000;
const MINT = "So11111111111111111111111111111111111111112";
const delivery = (ruleId: string, at: number): Delivery => ({ ruleId, mint: MINT, channels: ["app"], message: ruleId + " fired", at });
const candidate = (ruleId: string, at: number, alertClass = "trade", throttleSeconds?: number): QuietCandidate =>
  throttleSeconds === undefined ? { delivery: delivery(ruleId, at), alertClass } : { delivery: delivery(ruleId, at), alertClass, throttleSeconds };
const scheduled = (entry: QuietRecord | undefined): Extract<QuietRecord, { status: "scheduled" }> => {
  assert.equal(entry?.status, "scheduled");
  return entry as Extract<QuietRecord, { status: "scheduled" }>;
};
/** 22:00-07:00 in Stockholm: the window from the item. */
const night = (urgentClasses: string[] = []) =>
  createQuietHours({ timeZone: "Europe/Stockholm", startMinute: 22 * 60, endMinute: 7 * 60, urgentClasses });

describe("alerts quiet hours", () => {
  test("a non-urgent alert at 23:00 Stockholm winter time waits until 07:00 local, not 07:00 UTC", () => {
    const hours = night();
    const at = utc(2026, 1, 15, 22); // 23:00 CET
    const [entry] = hours.schedule([candidate("whale", at)]);
    const record = scheduled(entry);
    assert.equal(record.deliverAt, utc(2026, 1, 16, 6));
    assert.equal(hours.localTime(record.deliverAt), "2026-01-16T07:00:00");
    assert.deepEqual(record.deferredBy, ["quiet-hours"]);
    assert.equal(record.heldSeconds, 8 * 3600);
    assert.equal(record.urgent, false);
    assert.equal(record.delivery.message, "whale fired");
  });

  test("summer time moves the UTC release by the zone offset", () => {
    const hours = night();
    assert.equal(hours.nextOpen(utc(2026, 7, 15, 21)), utc(2026, 7, 16, 5)); // 23:00 CEST -> 07:00 CEST
  });

  test("outside the window an alert is delivered at once", () => {
    const hours = night();
    const at = utc(2026, 1, 15, 11); // 12:00 CET
    const record = scheduled(hours.schedule([candidate("whale", at)])[0]);
    assert.equal(record.deliverAt, at);
    assert.deepEqual(record.deferredBy, []);
    assert.equal(record.heldSeconds, 0);
  });

  test("window boundaries: start is inclusive, end is exclusive, to the second", () => {
    const hours = night();
    assert.equal(hours.isQuiet(utc(2026, 1, 15, 20, 59, 59)), false); // 21:59:59 local
    assert.equal(hours.isQuiet(utc(2026, 1, 15, 21)), true); // 22:00:00 local
    assert.equal(hours.nextOpen(utc(2026, 1, 15, 21)), utc(2026, 1, 16, 6));
    assert.equal(hours.isQuiet(utc(2026, 1, 16, 5, 59, 59)), true); // 06:59:59 local
    assert.equal(hours.nextOpen(utc(2026, 1, 16, 5, 59, 59)), utc(2026, 1, 16, 6));
    assert.equal(hours.isQuiet(utc(2026, 1, 16, 6)), false); // 07:00:00 local
    assert.equal(hours.nextOpen(utc(2026, 1, 16, 6)), utc(2026, 1, 16, 6));
  });

  test("a window that does not cross midnight", () => {
    const hours = createQuietHours({ timeZone: "Europe/Stockholm", startMinute: 13 * 60, endMinute: 14 * 60 });
    assert.equal(hours.isQuiet(utc(2026, 1, 15, 11, 59)), false);
    assert.equal(hours.nextOpen(utc(2026, 1, 15, 12, 30)), utc(2026, 1, 15, 13));
    assert.equal(hours.isQuiet(utc(2026, 1, 15, 22)), false);
  });

  test("spring forward: the short night still ends at 07:00 local, one hour earlier in UTC", () => {
    const hours = night();
    // 28 Mar 23:30 CET; clocks go 02:00 CET -> 03:00 CEST at 01:00Z on 29 Mar 2026.
    const release = hours.nextOpen(utc(2026, 3, 28, 22, 30));
    assert.equal(release, utc(2026, 3, 29, 5));
    assert.equal(hours.localTime(release), "2026-03-29T07:00:00");
    assert.equal(hours.isQuiet(release - 1), true);
  });

  test("spring forward: a window ending inside the skipped hour releases at the transition", () => {
    const hours = createQuietHours({ timeZone: "Europe/Stockholm", startMinute: 23 * 60, endMinute: 2 * 60 + 30 });
    const release = hours.nextOpen(utc(2026, 3, 29, 0, 30)); // 01:30 CET; 02:30 never happens that night
    assert.equal(release, utc(2026, 3, 29, 1));
    assert.equal(hours.localTime(release), "2026-03-29T03:00:00");
    assert.equal(hours.localTime(release - 1), "2026-03-29T01:59:59");
  });

  test("fall back: the repeated hour stays quiet and the window ends at the second 03:00", () => {
    const hours = createQuietHours({ timeZone: "Europe/Stockholm", startMinute: 60, endMinute: 180 });
    // 25 Oct 01:30 CEST; clocks go 03:00 CEST -> 02:00 CET at 01:00Z.
    assert.equal(hours.isQuiet(utc(2026, 10, 25, 1, 30)), true); // 02:30 CET, the repeated hour
    const release = hours.nextOpen(utc(2026, 10, 24, 23, 30));
    assert.equal(release, utc(2026, 10, 25, 2));
    assert.equal(hours.localTime(release), "2026-10-25T03:00:00");
  });

  test("fall back: the long night ends at 07:00 standard time", () => {
    assert.equal(night().nextOpen(utc(2026, 10, 24, 21)), utc(2026, 10, 25, 6)); // 23:00 CEST -> 07:00 CET
  });

  test("other zones: a quarter-hour offset and a US transition", () => {
    const kathmandu = createQuietHours({ timeZone: "Asia/Kathmandu", startMinute: 22 * 60, endMinute: 7 * 60 });
    assert.equal(kathmandu.nextOpen(utc(2026, 1, 15, 17, 15)), utc(2026, 1, 16, 1, 15)); // UTC+05:45
    const newYork = createQuietHours({ timeZone: "America/New_York", startMinute: 23 * 60, endMinute: 6 * 60 });
    // 7 Mar 23:30 EST; 8 Mar 02:00 EST -> 03:00 EDT; 06:00 EDT is 10:00Z.
    assert.equal(newYork.nextOpen(utc(2026, 3, 8, 4, 30)), utc(2026, 3, 8, 10));
  });

  test("nextOpen matches a minute-by-minute scan across transition days, including a 30-minute DST shift", () => {
    const cases: Array<[string, number, number, [number, number, number]]> = [
      ["Europe/Stockholm", 60, 180, [2026, 10, 25]],
      ["Europe/Stockholm", 23 * 60, 150, [2026, 3, 29]],
      ["Australia/Lord_Howe", 90, 150, [2026, 4, 5]], // 02:00 -> 01:30 local
      ["Australia/Lord_Howe", 120, 150, [2026, 10, 4]], // 02:00 -> 02:30 local, the whole window skipped
    ];
    let checked = 0;
    for (const [timeZone, startMinute, endMinute, [year, month, day]] of cases) {
      const hours = createQuietHours({ timeZone, startMinute, endMinute });
      const from = utc(year, month, day, 0) - 86_400;
      for (let at = from; at < from + 2 * 86_400; at += 41 * 60) {
        let scan = at;
        while (hours.isQuiet(scan)) scan += 60;
        assert.equal(hours.nextOpen(at), scan, timeZone + " " + hours.localTime(at));
        checked += 1;
      }
    }
    assert.equal(checked, 4 * 71);
  });

  test("urgent classes bypass the window; unlisted or differently spelled classes wait", () => {
    const hours = night(["claim-available"]);
    const at = utc(2026, 1, 15, 23);
    const records = hours.schedule([
      candidate("claim", at, "claim-available"),
      candidate("claim", at + 1, "Claim-Available"),
      candidate("other", at, "never-configured"),
    ]);
    const urgent = scheduled(records[0]);
    assert.equal(urgent.urgent, true);
    assert.equal(urgent.deliverAt, at);
    assert.deepEqual(urgent.deferredBy, []);
    assert.equal(scheduled(records[1]).deliverAt, utc(2026, 1, 16, 6));
    assert.equal(scheduled(records[2]).urgent, false);
    assert.equal(scheduled(records[2]).deliverAt, utc(2026, 1, 16, 6));
  });

  test("held alerts leave at the rule's throttle pace, in time order, and none is dropped", () => {
    const hours = night();
    const input = [
      candidate("r1", utc(2026, 1, 16, 6, 5), "trade", 600), // 07:05 local, after the window
      candidate("r2", utc(2026, 1, 16, 2), "trade"),
      candidate("r1", utc(2026, 1, 16, 2), "trade", 600),
      candidate("r1", utc(2026, 1, 16, 0), "trade", 600),
      candidate("r1", utc(2026, 1, 15, 22), "trade", 600),
    ];
    const records = hours.schedule(input).map(scheduled);
    assert.equal(records.length, input.length);
    assert.deepEqual(records.map(entry => entry.deliverAt), [
      utc(2026, 1, 16, 6, 30),
      utc(2026, 1, 16, 6),
      utc(2026, 1, 16, 6, 20),
      utc(2026, 1, 16, 6, 10),
      utc(2026, 1, 16, 6),
    ]);
    assert.deepEqual(records.map(entry => entry.deferredBy), [
      ["throttle"],
      ["quiet-hours"],
      ["quiet-hours", "throttle"],
      ["quiet-hours", "throttle"],
      ["quiet-hours"],
    ]);
  });

  test("a throttle that lands inside the next window waits for that window too", () => {
    const hours = createQuietHours({ timeZone: "Europe/Stockholm", startMinute: 13 * 60, endMinute: 14 * 60 });
    const records = hours.schedule([
      candidate("r1", utc(2026, 1, 15, 11, 30), "trade", 3600),
      candidate("r1", utc(2026, 1, 15, 11, 40), "trade", 3600), // paced to 13:30 local, inside the window
    ]).map(scheduled);
    assert.equal(records[0]?.deliverAt, utc(2026, 1, 15, 11, 30));
    assert.equal(records[1]?.deliverAt, utc(2026, 1, 15, 13));
    assert.deepEqual(records[1]?.deferredBy, ["throttle", "quiet-hours"]);
  });

  test("unknown or malformed data is refused per record with a reason, never scheduled or lost", () => {
    const hours = night();
    const good = candidate("ok", utc(2026, 1, 15, 11));
    const bad: unknown[] = [
      null,
      { alertClass: "trade" },
      { delivery: { ...delivery("x", 1), ruleId: "" }, alertClass: "trade" },
      { delivery: { ...delivery("x", 1), channels: "app" }, alertClass: "trade" },
      { delivery: delivery("x", Number.NaN), alertClass: "trade" },
      { delivery: delivery("x", -1), alertClass: "trade" },
      { delivery: delivery("x", 1.5), alertClass: "trade" },
      { delivery: delivery("x", 253_402_300_800), alertClass: "trade" },
      { delivery: delivery("x", 1), alertClass: "" },
      { delivery: delivery("x", 1) },
      { delivery: delivery("x", 1), alertClass: "trade", throttleSeconds: -1 },
    ];
    const records = hours.schedule([good, ...bad] as QuietCandidate[]);
    assert.equal(records.length, bad.length + 1);
    assert.equal(records[0]?.status, "scheduled");
    assert.deepEqual(records.slice(1).map(entry => entry.status === "refused" ? entry.reason : entry.status), [
      "candidate unavailable",
      "delivery unavailable",
      "rule id unavailable",
      "delivery channels unavailable",
      "delivery time unavailable",
      "delivery time unavailable",
      "delivery time unavailable",
      "delivery time unavailable",
      "alert class unavailable",
      "alert class unavailable",
      "throttle must be whole nonnegative seconds",
    ]);
    const released = releaseDue(records, utc(2030, 1, 1, 0));
    assert.equal(released.due.length, 1);
    assert.equal(released.waiting.length, 0);
  });

  test("a policy the host cannot apply throws", () => {
    const base = { timeZone: "Europe/Stockholm", startMinute: 1320, endMinute: 420 };
    assert.throws(() => createQuietHours({ ...base, timeZone: "Mars/Olympus_Mons" }), /unknown time zone: Mars\/Olympus_Mons/);
    assert.throws(() => createQuietHours({ ...base, timeZone: " " }), /IANA time zone/);
    assert.throws(() => createQuietHours({ ...base, endMinute: 1320 }), /start and end must differ/);
    assert.throws(() => createQuietHours({ ...base, startMinute: 1440 }), /0 to 1439/);
    assert.throws(() => createQuietHours({ ...base, startMinute: 1.5 }), /0 to 1439/);
    assert.throws(() => createQuietHours({ ...base, urgentClasses: [""] }), /nonempty strings/);
    assert.throws(() => createQuietHours(null as unknown as typeof base), /policy object/);
    const hours = createQuietHours(base);
    assert.equal(hours.policy.timeZone, "Europe/Stockholm");
    assert.deepEqual(hours.policy.urgentClasses, []);
    assert.throws(() => hours.isQuiet(Number.NaN), /whole Unix seconds/);
    assert.throws(() => hours.nextOpen(-1), /whole Unix seconds/);
    assert.throws(() => releaseDue([], 0.5), /whole Unix seconds/);
  });

  test("releaseDue splits held records at a time, in release order", () => {
    const hours = night();
    const records = hours.schedule([
      candidate("r1", utc(2026, 1, 15, 22), "trade", 600),
      candidate("r1", utc(2026, 1, 16, 0), "trade", 600),
      candidate("r2", utc(2026, 1, 15, 11)),
    ]);
    const before = releaseDue(records, utc(2026, 1, 16, 5, 59, 59));
    assert.deepEqual(before.due.map(entry => entry.delivery.ruleId), ["r2"]);
    assert.deepEqual(before.waiting.map(entry => entry.deliverAt), [utc(2026, 1, 16, 6), utc(2026, 1, 16, 6, 10)]);
    const at = releaseDue(records, utc(2026, 1, 16, 6));
    assert.equal(at.due.length, 2);
    assert.equal(at.waiting.length, 1);
  });

  test("inputs are not mutated and the result is deterministic", () => {
    const hours = night(["urgent"]);
    const input = [candidate("r1", utc(2026, 1, 15, 22), "trade", 60), candidate("r1", utc(2026, 1, 15, 23), "urgent")];
    const copy = structuredClone(input);
    const first = hours.schedule(input);
    assert.deepEqual(input, copy);
    assert.deepEqual(hours.schedule(input), first);
    scheduled(first[0]).delivery.channels.push("telegram");
    assert.deepEqual(input[0]?.delivery.channels, ["app"]);
    assert.ok(Object.isFrozen(hours.policy));
  });

  test("engine deliveries feed quiet hours: the engine throttles fires, quiet hours defers sends", async () => {
    const captured: Delivery[] = [];
    const capture: AlertChannel = { channel: "app", send: async sent => { captured.push(sent); return { channel: "app", ok: true, error: null }; } };
    const rule: AlertRule = { id: "watch", source: { kind: "token", mint: MINT }, throttleSeconds: 600, channels: ["app"] };
    const engine = createEngine({ rules: [rule], channels: [capture] });
    const fire = (at: number, key: string) => engine.handle({ mint: MINT, quoteSize: 1n, at }, key);
    await fire(utc(2026, 1, 15, 22), "a");
    await fire(utc(2026, 1, 15, 22, 5), "b"); // throttled by the engine: never fired
    await fire(utc(2026, 1, 15, 22, 15), "c");
    assert.equal(captured.length, 2);
    const records = night().schedule(captured.map(sent => ({ delivery: sent, alertClass: "trade", throttleSeconds: rule.throttleSeconds })));
    assert.deepEqual(records.map(entry => scheduled(entry).deliverAt), [utc(2026, 1, 16, 6), utc(2026, 1, 16, 6, 10)]);
  });
});
