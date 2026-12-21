import test from "node:test";
import assert from "node:assert/strict";
import { NotificationEngine, nextNotificationTime, parseNotificationConfig, parsePreference,
  type NotificationConfig, type Preference } from "../src/index.js";
import { MAX_NOTIFICATION_TIME, isNotificationTime } from "../src/preferences.js";

// Offline synthetic boundary tests. Every instant is a fixed literal.
const config: NotificationConfig = { synthetic: true, retentionSeconds: 604800, dedupeWindowSeconds: 300, maxEntries: 10000 };
const CONFIG_ERROR = /^Error: Invalid synthetic notification configuration$/;
const PREFERENCE_ERROR = /^Error: Invalid notification preference$/;
const QUIET_ERROR = /^Error: Invalid notification quiet hours$/;
const CIVIL_ERROR = /^Error: Invalid notification civil time$/;
const ZONE_ERROR = /^Error: Invalid notification time zone$/;
function time(iso: string): number { return Date.parse(iso) / 1000; }
function preference(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { category: "launch", channel: "in-app", enabled: true, ...overrides };
}
function quiet(start: string, end: string, timeZone = "UTC"): Preference {
  return parsePreference(preference({ quietHours: { timeZone, start, end } }));
}
function daily(digestAt: string, digestTimeZone: string): Record<string, unknown> {
  return preference({ digest: "daily", digestAt, digestTimeZone });
}
// A getter that passes the first read and then answers with another value.
function switching<T extends object>(base: T, key: string, first: unknown, later: unknown): T {
  let reads = 0;
  return Object.defineProperty({ ...base }, key, { enumerable: true, configurable: true,
    get: () => (reads++ === 0 ? first : later) });
}
// A Proxy whose get trap lies on every read after the first one.
function lyingProxy<T extends object>(base: T, key: string, later: unknown): T {
  let reads = 0;
  return new Proxy({ ...base }, {
    get: (target, property, receiver) => property === key && reads++ > 0 ? later : Reflect.get(target, property, receiver),
  });
}
function revoked(): object {
  const handle = Proxy.revocable({}, {});
  handle.revoke();
  return handle.proxy;
}

test("isNotificationTime accepts only canonical safe integers in range", () => {
  for (const valid of [0, 1, 86400, MAX_NOTIFICATION_TIME - 1, MAX_NOTIFICATION_TIME]) {
    assert.equal(isNotificationTime(valid), true, String(valid));
  }
  for (const invalid of [-0, -1, MAX_NOTIFICATION_TIME + 1, Number.MAX_SAFE_INTEGER, 2 ** 53, NaN, Infinity, -Infinity,
    0.5, 1.5, MAX_NOTIFICATION_TIME - 0.5, Number.EPSILON, -Number.MIN_VALUE, "0", "1", 0n, 1n, new Number(1), null,
    undefined, true, [1], { valueOf: () => 1 }]) {
    assert.equal(isNotificationTime(invalid), false, Object.is(invalid, -0) ? "-0" : String(invalid));
  }
});

test("nextNotificationTime refuses non-canonical and overflow clocks", () => {
  const plain = parsePreference(preference());
  assert.equal(nextNotificationTime(plain, 0), 0);
  assert.equal(nextNotificationTime(plain, MAX_NOTIFICATION_TIME), MAX_NOTIFICATION_TIME);
  for (const clock of [-0, -1, MAX_NOTIFICATION_TIME + 1, NaN, Infinity, 1.5, 2 ** 53]) {
    assert.throws(() => nextNotificationTime(plain, clock), /^Error: Invalid notification clock$/);
  }
  // The clock ceiling leaves room for a next-day digest slot.
  const lastDigest = parsePreference(daily("23:59", "UTC"));
  assert.equal(time("9999-12-28T23:59:59Z"), MAX_NOTIFICATION_TIME);
  assert.equal(nextNotificationTime(lastDigest, MAX_NOTIFICATION_TIME), time("9999-12-29T23:59:00Z"));
});

test("config refuses symbol, hidden, accessor and negative-zero fields", () => {
  assert.deepEqual(parseNotificationConfig({ ...config }), config);
  assert.deepEqual(parseNotificationConfig(Object.assign(Object.create(null), config)), config);
  assert.deepEqual(parseNotificationConfig(Object.freeze({ ...config })), config);
  assert.deepEqual(parseNotificationConfig({ ...config, dedupeWindowSeconds: 0 }), { ...config, dedupeWindowSeconds: 0 });
  const { synthetic: _synthetic, ...withoutSynthetic } = config;
  const invalid: unknown[] = [
    { ...config, [Symbol("enableDelivery")]: true },
    Object.defineProperty({ ...config }, "enableDelivery", { value: true, enumerable: false }),
    Object.defineProperty({ ...withoutSynthetic }, "synthetic", { value: true, enumerable: false }),
    switching(config, "maxEntries", 10, 1e300),
    { ...config, dedupeWindowSeconds: -0 },
    { ...config, maxEntries: -0 },
    { ...config, retentionSeconds: MAX_NOTIFICATION_TIME + 1 },
    { ...config, retentionSeconds: "604800" },
    new (class { synthetic = true; retentionSeconds = 1; dedupeWindowSeconds = 0; maxEntries = 1; })(),
    [config], "config", 1, revoked(),
  ];
  for (const [index, value] of invalid.entries()) {
    assert.throws(() => parseNotificationConfig(value), CONFIG_ERROR, `case ${index}`);
  }
});

test("config is read once, so a later read cannot change it", () => {
  const proxy = lyingProxy(config, "retentionSeconds", Number.MAX_VALUE);
  assert.deepEqual(parseNotificationConfig(proxy), config);
  const raw = { ...config };
  const parsed = parseNotificationConfig(raw);
  raw.maxEntries = 1;
  assert.equal(parsed.maxEntries, config.maxEntries);
  assert.equal(Object.isFrozen(parsed), true);
  assert.throws(() => new NotificationEngine({ ...config, [Symbol("live")]: true } as NotificationConfig), CONFIG_ERROR);
});

test("preference refuses symbol, hidden and accessor fields at both levels", () => {
  const hours = { timeZone: "UTC", start: "22:00", end: "07:00" };
  assert.deepEqual(parsePreference(preference({ quietHours: hours })),
    { category: "launch", channel: "in-app", enabled: true, digest: "immediate", quietHours: hours });
  const invalid: [unknown, RegExp][] = [
    [{ ...preference(), [Symbol("admin")]: true }, PREFERENCE_ERROR],
    [Object.defineProperty(preference(), "admin", { value: true, enumerable: false }), PREFERENCE_ERROR],
    [{ ...preference(), ["__proto__"]: { admin: true } }, PREFERENCE_ERROR],
    [switching(preference(), "category", "launch", "orders"), PREFERENCE_ERROR],
    [switching(preference(), "enabled", true, "yes"), PREFERENCE_ERROR],
    [Object.defineProperty(preference(), "channel", { enumerable: true, set: () => undefined }), PREFERENCE_ERROR],
    [preference({ quietHours: { ...hours, [Symbol("timeZone")]: "Mars/Test" } }), QUIET_ERROR],
    [preference({ quietHours: Object.defineProperty({ ...hours }, "note", { value: "x", enumerable: false }) }), QUIET_ERROR],
    [preference({ quietHours: switching(hours, "timeZone", "UTC", "Mars/Test") }), QUIET_ERROR],
    [preference({ quietHours: switching(hours, "end", "07:00", "22:00") }), QUIET_ERROR],
    [preference({ quietHours: revoked() }), QUIET_ERROR],
    [revoked(), PREFERENCE_ERROR],
  ];
  for (const [index, [value, error]] of invalid.entries()) {
    assert.throws(() => parsePreference(value), error, `case ${index}`);
  }
});

test("preference and quiet hours are read once and detached", () => {
  const proxy = lyingProxy(preference(), "category", "orders");
  assert.equal(parsePreference(proxy).category, "launch");
  const hoursProxy = lyingProxy({ timeZone: "UTC", start: "22:00", end: "07:00" }, "end", "22:00");
  assert.equal(parsePreference(preference({ quietHours: hoursProxy })).quietHours?.end, "07:00");
  const hours = { timeZone: "UTC", start: "22:00", end: "07:00" };
  const parsed = parsePreference(preference({ quietHours: hours }));
  hours.end = "22:00";
  assert.equal(parsed.quietHours?.end, "07:00");
  assert.notEqual(parsed.quietHours, hours);
  assert.equal(Object.isFrozen(parsed), true);
  assert.equal(Object.isFrozen(parsed.quietHours), true);
  // A parsed preference parses again to the same value.
  assert.deepEqual(parsePreference(parsed), parsed);
});

test("category, channel and digest must match a closed value exactly", () => {
  const invalid: Record<string, unknown>[] = [];
  for (const category of [" launch", "launch ", "Launch", "LAUNCH", "launch\n", "launch\u0000", "", 0, null, false,
    ["launch"], new String("launch"), "orders", "__proto__"]) invalid.push(preference({ category }));
  for (const channel of ["in-app ", " in-app", "In-App", "inapp", "in_app", "", 1, null, ["email"], new String("email"), "sms"]) {
    invalid.push(preference({ channel }));
  }
  for (const digest of [" daily", "daily ", "Daily", "DAILY", "", null, false, 0, ["daily"], new String("daily"), "hourly"]) {
    invalid.push({ ...daily("08:00", "UTC"), digest });
  }
  for (const enabled of ["true", 1, 0, null, new Boolean(true)]) invalid.push(preference({ enabled }));
  for (const [index, value] of invalid.entries()) {
    assert.throws(() => parsePreference(value), PREFERENCE_ERROR, `case ${index}`);
  }
  assert.equal(parsePreference(preference({ digest: "immediate" })).digest, "immediate");
  assert.equal(parsePreference(preference({ digest: undefined })).digest, "immediate");
});

test("quiet hours and digest civil times accept only zero-padded HH:mm", () => {
  for (const clock of ["00:00", "07:05", "23:59"]) {
    assert.equal(parsePreference(daily(clock, "UTC")).digestAt, clock);
  }
  const invalid = ["24:00", "23:60", "7:00", "07:0", "0700", "07.00", "07:00:00", " 07:00", "07:00 ", "07:00\n",
    "-0:00", "-00:00", "+07:00", "\uff10\uff17:\uff10\uff10", "", 700, -0, null, ["07:00"], new String("07:00")];
  for (const clock of invalid) {
    const label = Object.is(clock, -0) ? "-0" : JSON.stringify(clock);
    assert.throws(() => parsePreference(daily(clock as string, "UTC")), CIVIL_ERROR, `digestAt ${label}`);
    assert.throws(() => parsePreference(preference({ quietHours: { timeZone: "UTC", start: clock, end: "07:00" } })),
      CIVIL_ERROR, `start ${label}`);
    assert.throws(() => parsePreference(preference({ quietHours: { timeZone: "UTC", start: "07:00", end: clock } })),
      CIVIL_ERROR, `end ${label}`);
  }
  for (const missing of ["timeZone", "start", "end"]) {
    const hours: Record<string, unknown> = { timeZone: "UTC", start: "22:00", end: "07:00" };
    delete hours[missing];
    assert.throws(() => parsePreference(preference({ quietHours: hours })), missing === "timeZone" ? ZONE_ERROR : CIVIL_ERROR);
  }
  for (const hours of [null, [], "22:00-07:00", { timeZone: "UTC", start: "00:00", end: "00:00" },
    { timeZone: "UTC", start: "22:00", end: "07:00", note: "x" }]) {
    assert.throws(() => parsePreference(preference({ quietHours: hours })), QUIET_ERROR);
  }
  assert.throws(() => parsePreference({ ...daily("08:00", "UTC"), digest: "immediate" }),
    /^Error: Unexpected notification digest time$/);
});

test("invalid IANA time zones fail closed for quiet hours and digest", () => {
  const invalid = ["Mars/Test", "", " UTC", "UTC ", "UTC\n", "+01:00", "-0", "Z", "GMT+5", "Etc/GMT+15", "Europe/",
    "Europe//Stockholm", "../UTC", "Europe/Stockholm/", "Etc/Unknown", "etc/unknown", "Factory", "Europe\\Stockholm",
    "A".repeat(129), 0, -0, null, ["UTC"], new String("UTC")];
  for (const zone of invalid) {
    const label = Object.is(zone, -0) ? "-0" : JSON.stringify(zone);
    assert.throws(() => parsePreference(daily("08:00", zone as string)), ZONE_ERROR, `digest ${label}`);
    assert.throws(() => parsePreference(preference({ quietHours: { timeZone: zone, start: "22:00", end: "07:00" } })),
      ZONE_ERROR, `quiet ${label}`);
  }
  // Valid names, links and fixed offsets keep the caller's exact spelling.
  for (const zone of ["UTC", "Etc/GMT+5", "Asia/Kolkata", "America/Argentina/Buenos_Aires", "Europe/Stockholm"]) {
    assert.equal(parsePreference(daily("08:00", zone)).digestTimeZone, zone);
    assert.equal(quiet("22:00", "07:00", zone).quietHours?.timeZone, zone);
  }
});

test("quiet hours 22:00 to 07:00 wrap midnight start-inclusive, end-exclusive", () => {
  const night = quiet("22:00", "07:00");
  const cases: [string, string][] = [
    ["2026-07-01T21:59:59Z", "2026-07-01T21:59:59Z"],
    ["2026-07-01T22:00:00Z", "2026-07-02T07:00:00Z"],
    ["2026-07-01T23:59:59Z", "2026-07-02T07:00:00Z"],
    ["2026-07-02T00:00:00Z", "2026-07-02T07:00:00Z"],
    ["2026-07-02T06:59:59Z", "2026-07-02T07:00:00Z"],
    ["2026-07-02T07:00:00Z", "2026-07-02T07:00:00Z"],
    ["2026-12-31T23:30:00Z", "2027-01-01T07:00:00Z"],
  ];
  for (const [at, expected] of cases) assert.equal(nextNotificationTime(night, time(at)), time(expected), at);
  // UTC+05:30 without daylight saving: 22:00 local is 16:30Z.
  const kolkata = quiet("22:00", "07:00", "Asia/Kolkata");
  assert.equal(nextNotificationTime(kolkata, time("2026-07-01T16:29:59Z")), time("2026-07-01T16:29:59Z"));
  assert.equal(nextNotificationTime(kolkata, time("2026-07-01T16:30:00Z")), time("2026-07-02T01:30:00Z"));
  assert.equal(nextNotificationTime(kolkata, time("2026-07-01T20:00:00Z")), time("2026-07-02T01:30:00Z"));
  assert.equal(nextNotificationTime(kolkata, time("2026-07-02T01:30:00Z")), time("2026-07-02T01:30:00Z"));
});

test("windows ending or starting exactly at midnight stay bounded", () => {
  const toMidnight = quiet("23:00", "00:00");
  assert.equal(nextNotificationTime(toMidnight, time("2026-07-01T22:59:59Z")), time("2026-07-01T22:59:59Z"));
  assert.equal(nextNotificationTime(toMidnight, time("2026-07-01T23:30:00Z")), time("2026-07-02T00:00:00Z"));
  assert.equal(nextNotificationTime(toMidnight, time("2026-07-02T00:00:00Z")), time("2026-07-02T00:00:00Z"));
  const fromMidnight = quiet("00:00", "06:00");
  assert.equal(nextNotificationTime(fromMidnight, time("2026-07-01T23:59:59Z")), time("2026-07-01T23:59:59Z"));
  assert.equal(nextNotificationTime(fromMidnight, time("2026-07-02T00:00:00Z")), time("2026-07-02T06:00:00Z"));
  // A digest slot inside the overnight window waits for its end.
  const late = parsePreference({ ...daily("23:30", "UTC"), quietHours: { timeZone: "UTC", start: "22:00", end: "07:00" } });
  assert.equal(nextNotificationTime(late, time("2026-07-01T12:00:00Z")), time("2026-07-02T07:00:00Z"));
});
