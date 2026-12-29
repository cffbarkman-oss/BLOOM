import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS, NotificationEngine, nextNotificationTime, parsePreference,
  type NotificationCategory, type NotificationChannel, type NotificationConfig, type NotificationEvent, type Preference,
} from "../src/index.js";

// Saved preferences as a set: unknown names, repeated saves, revocation and untouched inputs.
// Offline and synthetic. Every instant, ID and record is a fixed literal.
const NOW = 1_782_907_200; // 2026-07-01T12:00:00Z
const HOUR = 3600;
const config: NotificationConfig = { synthetic: true, retentionSeconds: 4 * HOUR, dedupeWindowSeconds: 2 * HOUR, maxEntries: 1000 };
/** Both schedules move a notice taken at NOW to NOW + HOUR. */
const quietHours = { timeZone: "UTC", start: "12:00", end: "13:00" } as const;
const daily = { digest: "daily", digestAt: "13:00", digestTimeZone: "UTC" } as const;

const PREFERENCE = "Invalid notification preference";
const EVENT = "Invalid synthetic notification event";
const CAPACITY = "Synthetic notification capacity reached";
const DISABLED = "Disabled notification preference";

const optIn = (overrides: Partial<Preference> = {}): Preference =>
  ({ category: "claims", channel: "in-app", enabled: true, ...overrides });
const notice = (eventId: string, observedAt: number, overrides: Partial<NotificationEvent> = {}): NotificationEvent =>
  ({ synthetic: true, eventId, kind: "claims", subjectId: "about-" + eventId, recipientIds: ["user-a"], observedAt, ...overrides });
const rowId = (eventId: string, channel: NotificationChannel): string =>
  createHash("sha256").update(JSON.stringify(["user-a", eventId, channel])).digest("hex");
const inboxIds = (engine: NotificationEngine, now: number): string[] => engine.listInbox("user-a", now).map(row => row.id);
const outboxIds = (engine: NotificationEngine, now: number): string[] => engine.listOutbox(now).map(row => row.id);
/** Every row of one channel that a reader can see at `now`. */
const idsOn = (engine: NotificationEngine, channel: NotificationChannel, now: number): string[] => channel === "in-app"
  ? inboxIds(engine, now) : engine.listOutbox(now).filter(row => row.channel === channel).map(row => row.id);
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The refusal is a plain Error with one fixed text. It is no TypeError, and it carries no input or cause. */
function refuses(call: () => unknown, message: string, label: string): void {
  assert.throws(call, (error: unknown) => {
    assert(error instanceof Error, label);
    assert.equal(Object.getPrototypeOf(error), Error.prototype, label);
    assert.equal(error.message, message, label);
    assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ["message", "stack"], label);
    return true;
  }, label);
}
function permutations<T>(items: readonly T[]): T[][] {
  if (items.length === 0) return [[]];
  return items.flatMap((item, index) => permutations(items.filter((_, other) => other !== index)).map(rest => [item, ...rest]));
}

/** Known to neither list. The last few throw when anything turns them into text or a number. */
const throwing = (): never => { throw new TypeError("coerced"); };
const UNKNOWN: readonly unknown[] = [
  "sms", "telegram", "all", "*", "orders", "order-outcome-unknown", "in-app,email", "claims,support", "claim", "e-mail",
  "\u0441laims", "em\u0430il", "claims\u200b", "email\u200b", // a Cyrillic letter or a zero-width space
  "constructor", "toString", "hasOwnProperty", "__proto__", "length", "0", 0, 1, -1, NaN, 1n, true, undefined, null,
  Symbol("email"), ["claims"], ["email"], new String("claims"), new String("email"), () => "email",
  { toString: throwing, valueOf: throwing, toJSON: throwing }, { [Symbol.toPrimitive]: throwing },
  new Proxy({}, { get: throwing, has: throwing, ownKeys: throwing, getPrototypeOf: throwing }),
];

test("an unknown category or channel is refused alike everywhere and changes no saved preference", () => {
  // Three entries fit. Two are saved here, so a refused save that took a place would block the third.
  const engine = new NotificationEngine({ ...config, maxEntries: 3 });
  engine.setPreference("user-a", optIn({ quietHours }));
  engine.setPreference("user-a", optIn({ channel: "push", enabled: false }));
  engine.ingest(notice("waiting", NOW), NOW);

  const malformed: unknown[] = [];
  for (const enabled of [true, false]) {
    for (const name of UNKNOWN) malformed.push({ category: name, channel: "in-app", enabled }, { category: "claims", channel: name, enabled });
    // A known name in the wrong field is unknown there.
    for (const category of NOTIFICATION_CATEGORIES) malformed.push({ category: "claims", channel: category, enabled });
    for (const channel of NOTIFICATION_CHANNELS) malformed.push({ category: channel, channel: "in-app", enabled });
    // A name that is missing or only inherited does not count as given.
    malformed.push({ category: "claims", enabled }, { channel: "in-app", enabled },
      Object.assign(Object.create({ channel: "in-app" }), { category: "claims", enabled }),
      Object.assign(Object.create({ category: "claims" }), { channel: "in-app", enabled }));
  }
  assert.equal(malformed.length, 2 * (2 * UNKNOWN.length + NOTIFICATION_CATEGORIES.length + NOTIFICATION_CHANNELS.length + 4));
  for (const [index, value] of malformed.entries()) {
    const preference = value as Preference;
    refuses(() => parsePreference(preference), PREFERENCE, `parse ${index}`);
    refuses(() => nextNotificationTime(preference, NOW), PREFERENCE, `schedule ${index}`);
    refuses(() => engine.setPreference("user-a", preference), PREFERENCE, `save ${index}`);
  }

  // No refused opt-out cancelled the waiting notice, and no refused opt-in turned push back on.
  engine.setPreference("user-a", optIn({ channel: "email" }));
  engine.ingest(notice("later", NOW + HOUR), NOW + HOUR);
  assert.deepEqual(inboxIds(engine, NOW + HOUR), [rowId("later", "in-app"), rowId("waiting", "in-app")]);
  assert.deepEqual(outboxIds(engine, NOW + HOUR), [rowId("later", "email")]);
});

test("an unknown event kind is refused under full opt-in and uses up neither its event id nor a window", () => {
  const engine = new NotificationEngine(config);
  for (const category of NOTIFICATION_CATEGORIES) {
    for (const channel of NOTIFICATION_CHANNELS) engine.setPreference("user-a", optIn({ category, channel }));
  }
  const kinds: readonly unknown[] = [...UNKNOWN, ...NOTIFICATION_CHANNELS];
  for (const [index, kind] of kinds.entries()) {
    refuses(() => engine.ingest(notice("event-1", NOW, { kind: kind as NotificationCategory }), NOW), EVENT, `kind ${index}`);
  }
  assert.deepEqual([...inboxIds(engine, NOW), ...outboxIds(engine, NOW)], []);
  engine.ingest(notice("event-1", NOW), NOW);
  for (const channel of NOTIFICATION_CHANNELS) assert.deepEqual(idsOn(engine, channel, NOW), [rowId("event-1", channel)], channel);
});

test("repeated saves of one category and channel leave only the last one in force", () => {
  // Every run of one to four saves over two channels, with schedules that a merge of two saves would mix up.
  const saves: readonly Preference[] = [
    optIn(), optIn({ enabled: false }),
    optIn({ channel: "email" }), optIn({ channel: "email", ...daily }), optIn({ channel: "email", enabled: false }),
  ];
  const runs: Preference[][] = [];
  let longest: Preference[][] = [[]];
  for (let length = 1; length <= 4; length++) {
    longest = longest.flatMap(run => saves.map(save => [...run, save]));
    runs.push(...longest);
  }
  assert.equal(runs.length, 5 + 25 + 125 + 625);
  // Two entries fit, so a repeated save that took a second place would hit the limit.
  const tight: NotificationConfig = { ...config, maxEntries: 2 };
  for (const run of runs) {
    const label = run.map(save => `${save.channel} ${save.enabled} ${save.digest ?? ""}`).join(", ");
    const lastOf = (channel: NotificationChannel): Preference | undefined => run.filter(save => save.channel === channel).at(-1);
    const inApp = lastOf("in-app"), email = lastOf("email");
    const repeated = new NotificationEngine(tight), collapsed = new NotificationEngine(tight);
    for (const save of run) repeated.setPreference("user-a", save);
    for (const save of [email, inApp]) if (save) collapsed.setPreference("user-a", save);
    for (const engine of [repeated, collapsed]) engine.ingest(notice("event-1", NOW), NOW);
    assert.deepEqual(inboxIds(repeated, NOW), inApp?.enabled ? [rowId("event-1", "in-app")] : [], label);
    assert.deepEqual(repeated.listOutbox(NOW).map(row => [row.id, row.notBefore]),
      email?.enabled ? [[rowId("event-1", "email"), email.digest === "daily" ? NOW + HOUR : NOW]] : [], label);
    assert.deepEqual(repeated.listInbox("user-a", NOW), collapsed.listInbox("user-a", NOW), label);
    assert.deepEqual(repeated.listOutbox(NOW), collapsed.listOutbox(NOW), label);
  }
});

test("at the entry limit a known preference can be saved again or revoked, while a new one is refused", () => {
  const engine = new NotificationEngine({ ...config, maxEntries: 2 });
  const known = [optIn(), optIn({ channel: "email" })];
  for (let round = 0; round < 3; round++) for (const save of known) engine.setPreference("user-a", save);
  const refuseOthers = (): void => {
    for (const enabled of [true, false]) {
      refuses(() => engine.setPreference("user-a", optIn({ channel: "push", enabled })), CAPACITY, `channel ${enabled}`);
      refuses(() => engine.setPreference("user-a", optIn({ category: "support", enabled })), CAPACITY, `category ${enabled}`);
      refuses(() => engine.setPreference("user-b", optIn({ enabled })), CAPACITY, `user ${enabled}`);
    }
  };
  refuseOthers();
  // An opt-out must never fail for lack of room.
  engine.setPreference("user-a", optIn({ channel: "email", enabled: false }));
  refuseOthers();
  engine.ingest(notice("event-1", NOW), NOW);
  assert.deepEqual(inboxIds(engine, NOW), [rowId("event-1", "in-app")]);
  assert.deepEqual(outboxIds(engine, NOW), []);
});

test("the listed order never depends on the order or repetition of the saves", () => {
  const saves: readonly Preference[] = [optIn(), optIn({ channel: "email" }), optIn({ channel: "push", ...daily }),
    optIn({ channel: "webhook", quietHours })];
  const events = ["one", "two", "three", "four"].map((eventId, index) => notice(eventId, NOW + (index >> 1)));
  // The due time decides first, then the ID as plain text. The inbox shows the newest notice first.
  const due = (channel: NotificationChannel, at: number): number => (channel === "email" ? at : NOW + HOUR);
  const expectedOutbox = events.flatMap(event => (["webhook", "push", "email"] as const).map(channel =>
    ({ id: rowId(event.eventId, channel), notBefore: due(channel, event.observedAt) })))
    .sort((a, b) => a.notBefore - b.notBefore || byText(a.id, b.id));
  const expectedInbox = [[events[2], events[3]], [events[0], events[1]]]
    .flatMap(pair => pair.map(event => rowId(event.eventId, "in-app")).sort(byText));

  const orders = permutations(saves);
  assert.equal(orders.length, 24);
  let first: unknown;
  for (const order of orders) {
    for (const repeat of [false, true]) {
      const engine = new NotificationEngine(config);
      // Stale opposite saves come first and in the reverse order.
      if (repeat) for (const save of [...order].reverse()) engine.setPreference("user-a", optIn({ channel: save.channel, enabled: false }));
      for (const save of order) engine.setPreference("user-a", save);
      for (const event of events) engine.ingest(event, event.observedAt);
      // Saving the same rows again after delivery doubles and reorders nothing.
      if (repeat) for (const save of order) engine.setPreference("user-a", save);
      const listed = { inbox: engine.listInbox("user-a", NOW + 1), outbox: engine.listOutbox(NOW + 1) };
      assert.deepEqual(listed.inbox.map(row => row.id), expectedInbox);
      assert.deepEqual(listed.outbox.map(({ id, notBefore }) => ({ id, notBefore })), expectedOutbox);
      first ??= listed;
      assert.deepEqual(listed, first);
    }
  }
});

test("a revoked channel stays silent through reads, repeated opt-outs and refused edits, past the retention time", () => {
  for (const channel of NOTIFICATION_CHANNELS) {
    const engine = new NotificationEngine(config);
    const other: NotificationChannel = channel === "in-app" ? "email" : "in-app";
    engine.setPreference("user-a", optIn({ channel: other }));
    engine.setPreference("user-a", optIn({ channel, quietHours }));
    engine.ingest(notice("before", NOW), NOW);
    // The caller keeps the object that it saved. A later write to it is not consent.
    const saved = { category: "claims" as const, channel, enabled: false };
    engine.setPreference("user-a", saved);
    saved.enabled = true;

    // One step per half hour, well past the time when the first notices expire.
    const missed: NotificationEvent[] = [];
    for (let now = NOW + 1; now < NOW + 6 * HOUR; now += HOUR / 2) {
      const event = notice(`missed-${missed.length}`, now);
      missed.push(event);
      engine.ingest(event, now);
      for (let read = 0; read < 2; read++) assert.deepEqual(idsOn(engine, channel, now), [], `${channel} at ${now - NOW}`);
      // The other channel shows that the same event was real and deliverable.
      assert(idsOn(engine, other, now).includes(rowId(event.eventId, other)), `${other} at ${now - NOW}`);
      for (const enabled of ["true", 1, undefined, null]) {
        refuses(() => engine.setPreference("user-a", optIn({ channel, enabled: enabled as unknown as boolean })), PREFERENCE, String(enabled));
      }
      // Only every other step repeats the opt-out. The next event after a skipped step shows a read or refused edit that undid it.
      if (missed.length % 2 === 0) engine.setPreference("user-a", optIn({ channel, enabled: false }));
    }
    assert.equal(missed.length, 12);

    // Only a new valid opt-in ends it. That covers new events and none of the missed ones.
    const end = NOW + 6 * HOUR;
    engine.setPreference("user-a", optIn({ channel }));
    for (const event of missed) engine.ingest(event, end);
    assert.deepEqual(idsOn(engine, channel, end), [], channel);
    engine.ingest(notice("after", end), end);
    assert.deepEqual(idsOn(engine, channel, end), [rowId("after", channel)], channel);
  }
});

test("a revoked preference reads back as revoked for every category and channel, and has no due time", () => {
  for (const category of NOTIFICATION_CATEGORIES) {
    for (const channel of NOTIFICATION_CHANNELS) {
      const label = `${category} ${channel}`;
      const expected = { category, channel, enabled: false, ...daily, quietHours };
      let stored = parsePreference({ ...expected, quietHours: { ...quietHours } });
      for (let read = 0; read < 3; read++) {
        assert.deepEqual(stored, expected, label);
        refuses(() => nextNotificationTime(stored, NOW), DISABLED, label);
        // Read the stored copy again, first as it is and then from its saved text.
        stored = parsePreference(JSON.parse(JSON.stringify(parsePreference(stored))));
      }
    }
  }
});

test("no accepted or refused preference input is ever written to", () => {
  const writes: string[] = [];
  const refuseWrite = (name: string) => (): never => { writes.push(name); throw new Error("write"); };
  /** Reads pass through. Every way to change the object, a freeze included, is recorded. */
  const watched = <T extends object>(target: T): T => new Proxy(target, {
    set: refuseWrite("set"), defineProperty: refuseWrite("defineProperty"), deleteProperty: refuseWrite("deleteProperty"),
    setPrototypeOf: refuseWrite("setPrototypeOf"), preventExtensions: refuseWrite("preventExtensions"),
  });
  // Control: the watcher sees a freeze and a plain write.
  assert.throws(() => Object.freeze(watched({})), /^Error: write$/);
  assert.throws(() => Object.assign(watched({}), { enabled: true }), /^Error: write$/);
  assert.deepEqual(writes.splice(0), ["preventExtensions", "set"]);

  const cases: readonly (readonly [string, object, string | null])[] = [
    ["opt-in", { ...optIn(), ...daily, quietHours }, null],
    ["revoked", { ...optIn({ enabled: false }), ...daily, quietHours }, null],
    ["unknown category", { ...optIn(), category: "orders", quietHours }, PREFERENCE],
    ["unknown channel", { ...optIn(), channel: "sms", quietHours }, PREFERENCE],
    ["unknown key", { ...optIn(), note: "x", quietHours }, PREFERENCE],
    ["equal quiet times", { ...optIn(), quietHours: { ...quietHours, end: "12:00" } }, "Invalid notification quiet hours"],
    ["unknown zone", { ...optIn(), quietHours: { ...quietHours, timeZone: "Mars/Test" } }, "Invalid notification time zone"],
    ["malformed digest", { ...optIn(), ...daily, digestAt: "24:00", quietHours }, "Invalid notification civil time"],
    ["stray digest time", { ...optIn(), digestAt: "13:00", quietHours }, "Unexpected notification digest time"],
  ];
  for (const [label, value, error] of cases) {
    const before = structuredClone(value) as { quietHours: object };
    const frozen = structuredClone(before);
    Object.freeze(Object.freeze(frozen).quietHours);
    const inner = structuredClone(before.quietHours);
    const outer = { ...structuredClone(before), quietHours: watched(inner) };
    for (const input of [watched(outer), frozen] as unknown as Preference[]) {
      const engine = new NotificationEngine(config);
      if (error === null) {
        assert.deepEqual(parsePreference(input), before, label);
        engine.setPreference("user-a", input);
      } else {
        refuses(() => parsePreference(input), error, label);
        refuses(() => engine.setPreference("user-a", input), error, label);
      }
      if (label === "opt-in") assert.equal(nextNotificationTime(input, NOW), NOW + HOUR);
      else refuses(() => nextNotificationTime(input, NOW), error ?? DISABLED, label);
      engine.ingest(notice("event-1", NOW), NOW);
      assert.deepEqual(inboxIds(engine, NOW + HOUR), label === "opt-in" ? [rowId("event-1", "in-app")] : [], label);
    }
    assert.deepEqual(writes, [], label);
    assert.deepEqual({ ...outer, quietHours: inner }, before, label);
    assert(!Object.isFrozen(outer) && !Object.isFrozen(inner), label);
  }
});
