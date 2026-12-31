import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { MarketAlertService, type MarketAlertObservation, type MarketAlertRuleInput } from "@bark/alerts";
import {
  NotificationEngine, type NotificationConfig, type NotificationEvent, type Preference, type SavedNotifications,
  type SavedNotificationsReading, type WalletActivityAccess,
} from "../src/index.js";

// Offline and synthetic. Every instant, ID and record is a fixed literal. A "restart" is a second engine.
const NOW = 1_782_907_200; // 2026-07-01T12:00:00Z
const HOUR = 3600;
const RETENTION = 4 * HOUR;
const config: NotificationConfig = { synthetic: true, retentionSeconds: RETENTION, dedupeWindowSeconds: 0, maxEntries: 1000 };
const windowed: NotificationConfig = { ...config, dedupeWindowSeconds: HOUR };
/** Quiet from 12:00 to 13:00 UTC. A notice from NOW stays pending until NOW + HOUR. */
const quietHours = { timeZone: "UTC", start: "12:00", end: "13:00" } as const;

const notice = (eventId: string, observedAt = NOW, overrides: Partial<NotificationEvent> = {}): NotificationEvent =>
  ({ synthetic: true, eventId, kind: "claims", subjectId: `about-${eventId}`, recipientIds: ["user-a"], observedAt, ...overrides });
const optIn = (overrides: Partial<Preference> = {}): Preference => ({ category: "claims", channel: "in-app", enabled: true, ...overrides });
const rowId = (eventId: string, userId = "user-a"): string =>
  createHash("sha256").update(JSON.stringify([userId, eventId, "in-app"])).digest("hex");
function start(options: { config?: NotificationConfig; preference?: Preference | null; access?: WalletActivityAccess; users?: readonly string[] } = {}) {
  const engine = new NotificationEngine(options.config ?? config, options.access);
  if (options.preference !== null) for (const user of options.users ?? ["user-a"]) engine.setPreference(user, options.preference ?? optIn());
  return engine;
}
/** What a host's JSON store gives back: equal data, no shared object. */
const stored = (saved: SavedNotifications): SavedNotifications => JSON.parse(JSON.stringify(saved));
const current = (saved: SavedNotifications | null): SavedNotificationsReading => ({ status: "current", saved });
const stale = (saved: SavedNotifications): SavedNotificationsReading => ({ status: "stale", saved });
const labels = (engine: NotificationEngine, now: number, userId = "user-a"): Record<string, string> =>
  Object.fromEntries(engine.readNotifications(userId, now).items.map(({ item, read }) => [item.id, read]));
const report = (coverage: string, loaded: number, withheld = 0, refused = 0) => ({ synthetic: true, coverage, loaded, withheld, refused });

/** A process that knows its whole history: "read-1" is read at NOW + 5, "open-1" is not. */
function firstProcess(): { engine: NotificationEngine; saved: SavedNotifications } {
  const engine = start();
  engine.loadNotifications("user-a", current(null), NOW);
  engine.ingest(notice("read-1"), NOW + 1);
  engine.ingest(notice("open-1", NOW + 1), NOW + 2);
  assert.equal(engine.ackInbox("user-a", rowId("read-1"), NOW + 5)?.acknowledgedAt, NOW + 5);
  return { engine, saved: stored(engine.saveNotifications("user-a", NOW + 10)) };
}

test("a marketplace notice stays read when its alert is delivered again, also after restarts", () => {
  const asset = { chain: "synthetic-chain", address: "synthetic-token" };
  const rule: MarketAlertRuleInput = { asset, metric: "price", intervalSeconds: 60, unit: "quote:synthetic-quote-per-base-unit",
    sourceId: "market-candles-finalized", cooldownSeconds: 0, condition: { kind: "above", threshold: "10" } };
  const observation = (closedAt: number, numerator: string): MarketAlertObservation => ({
    synthetic: true, asset, metric: "price", unit: rule.unit, sourceId: rule.sourceId, intervalSeconds: 60, closedAt, value: { numerator, denominator: "1" },
    sourceHref: `/v1/market/synthetic-token/candles?chain=synthetic-chain&interval=1m&commitment=finalized&from=${closedAt - 60}&to=${closedAt}` });
  const alerts = new MarketAlertService({ synthetic: true });
  const list = alerts.create("user-a", { assets: [asset], rules: [rule] });
  alerts.ingest(observation(NOW - 60, "9"), NOW - 60);
  const [fire] = alerts.ingest(observation(NOW, "11"), NOW);
  const preferences = [optIn({ category: "market-alert", digest: "immediate", quietHours: { ...quietHours, start: "01:00", end: "02:00" } }),
    optIn({ category: "market-alert", channel: "email", enabled: false, digest: "immediate" })];
  const boot = (): NotificationEngine => {
    const engine = new NotificationEngine(config, undefined, alerts);
    for (const preference of preferences) engine.setPreference("user-a", preference);
    return engine;
  };

  let engine = boot();
  engine.loadNotifications("user-a", current(null), NOW);
  engine.ingestMarketAlert(fire, NOW);
  assert.deepEqual(engine.readNotifications("user-a", NOW).unread, 1);
  const read = engine.ackInbox("user-a", rowId(fire.eventId), NOW + 1);
  assert.equal(read?.acknowledgedAt, NOW + 1);

  for (const at of [NOW + 2, NOW + HOUR, NOW + RETENTION - 1]) {
    engine.ingestMarketAlert(fire, at);
    assert.deepEqual(engine.listInbox("user-a", at), [read], "a redelivery in the same process");
    const saved = stored(engine.saveNotifications("user-a", at));
    engine = boot();
    assert.deepEqual(engine.loadNotifications("user-a", current(saved), at), report("complete", 1));
    engine.ingestMarketAlert(fire, at);
    assert.deepEqual(engine.listInbox("user-a", at), [read], "a redelivery after a restart");
    assert.deepEqual(engine.readNotifications("user-a", at), { synthetic: true, coverage: "complete", unread: 0, items: [{ item: read, read: "read" }] });
    assert.deepEqual(engine.listPreferences("user-a"), preferences, "no delivery or load changes a preference");
  }

  // A copy is no way around the source: once the rule is gone, its notice is not loaded.
  const saved = stored(engine.saveNotifications("user-a", NOW + RETENTION - 1));
  assert.equal(alerts.delete("user-a", list.id), true);
  const after = boot();
  assert.deepEqual(after.loadNotifications("user-a", current(saved), NOW + RETENTION - 1), report("complete", 0, 1));
  assert.deepEqual(after.listInbox("user-a", NOW + RETENTION - 1), []);
});

test("a redelivery that arrives before the saved copy is unknown first, then read", () => {
  const { engine: before, saved } = firstProcess();
  const engine = start();
  engine.ingest(notice("read-1"), NOW + 20);
  engine.ingest(notice("open-1", NOW + 1), NOW + 20);
  engine.ingest(notice("fresh", NOW + 21), NOW + 21);
  assert.deepEqual(labels(engine, NOW + 21), { [rowId("read-1")]: "unknown", [rowId("open-1")]: "unknown", [rowId("fresh")]: "unread" });
  assert.equal(engine.readNotifications("user-a", NOW + 21).unread, null);

  assert.deepEqual(engine.loadNotifications("user-a", current(saved), NOW + 22), report("complete", 2));
  const fresh = engine.listInbox("user-a", NOW + 22)[0];
  assert.deepEqual([fresh.id, fresh.createdAt], [rowId("fresh"), NOW + 21]);
  // The original notices are back unchanged, with their first delivery and acknowledgement times.
  assert.deepEqual(engine.listInbox("user-a", NOW + 22).slice(1), before.listInbox("user-a", NOW + 22));
  assert.deepEqual(labels(engine, NOW + 22), { [rowId("read-1")]: "read", [rowId("open-1")]: "unread", [rowId("fresh")]: "unread" });
  assert.equal(engine.readNotifications("user-a", NOW + 22).unread, 2);

  // The other order ends in the same state.
  const other = start();
  other.loadNotifications("user-a", current(saved), NOW + 20);
  other.ingest(notice("read-1"), NOW + 20);
  other.ingest(notice("open-1", NOW + 1), NOW + 20);
  other.ingest(notice("fresh", NOW + 21), NOW + 21);
  assert.deepEqual(other.saveNotifications("user-a", NOW + 22), engine.saveNotifications("user-a", NOW + 22));
});

test("a redelivery with fields that change between reads cannot replace a read notice", () => {
  const engine = start();
  engine.ingest(notice("read-1"), NOW);
  const read = engine.ackInbox("user-a", rowId("read-1"), NOW);
  for (let first = 1; first <= 12; first++) {
    // The first reads name a new event. All later reads name the one that is already read.
    let reads = 0;
    const shifting = { ...notice("new"), subjectId: "about-read-1", get eventId() { return ++reads <= first ? `new-${first}` : "read-1"; } };
    engine.ingest(shifting, NOW + 1);
    assert.deepEqual(engine.listInbox("user-a", NOW + 1).find(item => item.id === rowId("read-1")), read, `changed after ${first} reads`);
    assert.equal(reads, 1);
  }
});

test("only the owner can mark a notice read, in the inbox or through a saved copy", () => {
  const engine = start({ users: ["user-a", "user-b"] });
  for (const user of ["user-a", "user-b"]) engine.loadNotifications(user, current(null), NOW);
  engine.ingest(notice("shared", NOW, { recipientIds: ["user-a", "user-b"] }), NOW);
  assert.equal(engine.ackInbox("user-b", rowId("shared"), NOW + 1), undefined);
  assert.deepEqual(labels(engine, NOW + 1), { [rowId("shared")]: "unread" });
  assert.equal(engine.ackInbox("user-b", rowId("shared", "user-b"), NOW + 1)?.acknowledgedAt, NOW + 1);
  assert.deepEqual(labels(engine, NOW + 1), { [rowId("shared")]: "unread" }, "the same event, read by someone else");

  const mine = stored(engine.saveNotifications("user-a", NOW + 2)), theirs = stored(engine.saveNotifications("user-b", NOW + 2));
  assert.equal(theirs.events[0].notice?.read, "read");
  for (const [name, reading, expected] of [
    ["another user's copy", current(theirs), report("unknown", 0)],
    ["another user's notice in the own copy", current({ ...mine, events: theirs.events }), report("partial", 0, 0, 1)],
  ] as const) {
    const next = start();
    assert.deepEqual(next.loadNotifications("user-a", reading, NOW + 3), expected, name);
    next.ingest(notice("shared", NOW, { recipientIds: ["user-a", "user-b"] }), NOW + 3);
    assert.deepEqual(labels(next, NOW + 3), { [rowId("shared")]: "unknown" }, name);
    assert.equal(next.listInbox("user-a", NOW + 3)[0].acknowledgedAt, null, name);
  }
});

test("stored notices load unchanged, refused events stay refused and a new event starts unread as before", () => {
  const first = start({ config: windowed });
  first.loadNotifications("user-a", current(null), NOW);
  first.ingest(notice("read-1", NOW, { subjectId: "project-1" }), NOW);
  first.ackInbox("user-a", rowId("read-1"), NOW + 1);
  first.ingest(notice("muted", NOW + 2, { subjectId: "project-1" }), NOW + 2);
  first.ingest(notice("not-asked-for", NOW + 2, { kind: "support" }), NOW + 2);
  first.ingest(notice("open-1", NOW + 3), NOW + 3);
  const listed = first.listInbox("user-a", NOW + 3);
  const saved = first.saveNotifications("user-a", NOW + 3);
  assert.deepEqual(saved.events.map(({ eventId, notice }) => [eventId, notice?.read ?? null]),
    [["muted", null], ["not-asked-for", null], ["open-1", "unread"], ["read-1", "read"]]);
  assert(Object.isFrozen(saved) && Object.isFrozen(saved.events) && saved.events.every(event => Object.isFrozen(event)));

  const engine = start({ config: windowed });
  const copy = stored(saved);
  assert.deepEqual(engine.loadNotifications("user-a", current(copy), NOW + 4), report("complete", 2));
  // The engine keeps nothing of the host's own object.
  (copy.events[3].notice as unknown as { item: { acknowledgedAt: null } }).item.acknowledgedAt = null;
  assert.equal(JSON.stringify(engine.listInbox("user-a", NOW + 4)), JSON.stringify(listed));
  engine.setPreference("user-a", optIn({ category: "support" }));
  for (const event of [notice("read-1", NOW, { subjectId: "project-1" }), notice("muted", NOW + 2, { subjectId: "project-1" }),
    notice("not-asked-for", NOW + 2, { kind: "support" }), notice("open-1", NOW + 3)]) engine.ingest(event, NOW + 4);
  assert.deepEqual(engine.listInbox("user-a", NOW + 4), listed);

  // A new event starts unread. One about the same project is muted for exactly the first notice's window.
  engine.ingest(notice("new", NOW + 5), NOW + 5);
  engine.ingest(notice("muted-again", NOW + HOUR - 1, { subjectId: "project-1" }), NOW + HOUR - 1);
  engine.ingest(notice("next", NOW + HOUR, { subjectId: "project-1" }), NOW + HOUR);
  assert.deepEqual(labels(engine, NOW + HOUR),
    { [rowId("next")]: "unread", [rowId("new")]: "unread", [rowId("open-1")]: "unread", [rowId("read-1")]: "read" });
  assert.equal(engine.readNotifications("user-a", NOW + HOUR).unread, 3);
});

test("a missing, unreadable or older copy is labelled and never counts as all clear", () => {
  const { saved } = firstProcess();
  let getterCalls = 0;
  const unusable: readonly [string, unknown][] = [
    ["no answer", { status: "unavailable" }], ["no answer with a copy", { status: "unavailable", saved }], ["nothing", undefined], ["null", null],
    ["no copy", { status: "current" }], ["no older copy", { status: "stale", saved: null }], ["an unknown status", { status: "live", saved }],
    ["another version", current({ ...saved, version: 2 } as never)], ["an unknown field", current({ ...saved, extra: 1 } as never)],
    ["not synthetic", current({ ...saved, synthetic: false } as never)], ["an unknown coverage", current({ ...saved, coverage: "live" } as never)],
    ["a copy from the future", current({ ...saved, savedAt: NOW + 21 })], ["no save time", current({ ...saved, savedAt: undefined } as never)],
    ["complete from after the save", current({ ...saved, completeFrom: saved.savedAt + 2 })],
    ["no list", current({ ...saved, events: { length: 0 } } as never)], ["text", JSON.stringify(current(saved))],
    ["a list with its own length", current({ ...saved, events: new Proxy([...saved.events], { get() { getterCalls++; return 0; },
      getOwnPropertyDescriptor: () => undefined }) })],
    ["a list that throws", current({ ...saved, events: new Proxy([], { getOwnPropertyDescriptor() { throw new Error("synthetic"); } }) })],
    ["an unread getter", { status: "current", get saved() { getterCalls++; return saved; } }],
  ];
  for (const [name, reading] of unusable) {
    const engine = start();
    assert.deepEqual(engine.loadNotifications("user-a", reading as SavedNotificationsReading, NOW + 20), report("unknown", 0), name);
    assert.deepEqual(engine.readNotifications("user-a", NOW + 20), { synthetic: true, coverage: "unknown", unread: null, items: [] }, name);
    engine.ingest(notice("read-1"), NOW + 20);
    assert.deepEqual(labels(engine, NOW + 20), { [rowId("read-1")]: "unknown" }, name);
    // The host tries again, and the failure has cost nothing.
    assert.deepEqual(engine.loadNotifications("user-a", current(saved), NOW + 21), report("complete", 2), name);
    assert.deepEqual(labels(engine, NOW + 21), { [rowId("read-1")]: "read", [rowId("open-1")]: "unread" }, name);
  }
  assert.equal(getterCalls, 0, "no getter and no trap value is ever used");

  const engine = start();
  assert.deepEqual(engine.loadNotifications("user-a", stale(saved), NOW + 20), report("stale", 2));
  const view = engine.readNotifications("user-a", NOW + 20);
  assert.deepEqual([view.coverage, view.unread], ["stale", null]);
  // An acknowledgement is final. A notice that was unread then may have been read since.
  assert.deepEqual(labels(engine, NOW + 20), { [rowId("read-1")]: "read", [rowId("open-1")]: "unknown" });
  // The last copy settles it. After that, neither an older copy nor a failed read takes it back.
  const last = stored((() => { const next = start(); next.loadNotifications("user-a", current(saved), NOW + 11);
    next.ackInbox("user-a", rowId("open-1"), NOW + 12); return next.saveNotifications("user-a", NOW + 13); })());
  assert.deepEqual(engine.loadNotifications("user-a", current(last), NOW + 21), report("complete", 2));
  for (const reading of [stale(saved), { status: "unavailable" } as const, current(saved)]) {
    assert.deepEqual(engine.loadNotifications("user-a", reading, NOW + 22), report("complete", 0));
    assert.equal(engine.readNotifications("user-a", NOW + 22).unread, 0);
    assert.deepEqual(engine.listInbox("user-a", NOW + 22).map(item => item.acknowledgedAt), [NOW + 12, NOW + 5]);
  }
});

test("a damaged entry is refused alone, and its event stays unknown", () => {
  const { saved } = firstProcess();
  const [open, read] = saved.events;
  assert.deepEqual([open.eventId, read.eventId], ["open-1", "read-1"]);
  const withItem = (change: object) => ({ ...read, notice: { ...read.notice, item: { ...read.notice!.item, ...change } } });
  const without = (value: object, field: string) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== field));
  let getterCalls = 0;
  const damaged: readonly [string, unknown][] = [
    ["no acknowledgement time", { ...read, notice: { ...read.notice, item: without(read.notice!.item, "acknowledgedAt") } }],
    ["an unread label on a read notice", { ...read, notice: { ...read.notice, read: "unread" } }],
    ["a read label without a time", withItem({ acknowledgedAt: null })], ["read before it was shown", withItem({ acknowledgedAt: NOW })],
    ["read after the save", withItem({ acknowledgedAt: saved.savedAt + 1 })], ["a time as text", withItem({ acknowledgedAt: String(NOW + 5) })],
    ["another notice's ID", withItem({ id: rowId("open-1") })], ["another category", withItem({ category: "support" })],
    ["not synthetic", withItem({ synthetic: false })], ["no title", withItem({ title: "" })], ["a body that is no text", withItem({ body: 1 })],
    ["another site", withItem({ href: "//outside.invalid/x" })], ["a script link", withItem({ href: "javascript:void" })],
    ["shown before it happened", withItem({ createdAt: NOW - 1 })],
    ["shown after the save", { ...read, notice: { notBefore: saved.savedAt + 1, read: "unread",
      item: { ...read.notice!.item, createdAt: saved.savedAt + 1, acknowledgedAt: null } } }],
    ["an extra field", withItem({ extra: 1 })], ["due before it arrived", { ...read, notice: { ...read.notice, notBefore: NOW } }],
    ["no notice field", without(read, "notice")], ["no observation time", without(read, "observedAt")], ["negative zero", { ...read, observedAt: -0 }],
    ["observed after the save", { ...read, observedAt: saved.savedAt + 1, notice: null }], ["an unknown category", { ...read, category: "orders" }],
    ["a bad subject", { ...read, subjectId: "" }], ["no entry", null],
    ["a getter", Object.defineProperty(without(read, "notice"), "notice", { enumerable: true, get: () => { getterCalls++; return read.notice; } })],
  ];
  for (const [name, entry] of damaged) {
    const engine = start();
    assert.deepEqual(engine.loadNotifications("user-a", current({ ...saved, events: [entry, open] } as never), NOW + 20), report("partial", 1, 0, 1), name);
    engine.ingest(notice("read-1"), NOW + 20);
    const view = engine.readNotifications("user-a", NOW + 20);
    assert.deepEqual([view.coverage, view.unread], ["partial", null], name);
    assert.deepEqual(labels(engine, NOW + 20), { [rowId("open-1")]: "unread", [rowId("read-1")]: "unknown" }, name);
  }

  assert.equal(getterCalls, 0);

  // The same event twice contradicts itself. A hole is an entry that could not be read.
  const unread = { ...read, notice: { ...read.notice, read: "unread", item: { ...read.notice!.item, acknowledgedAt: null } } };
  const holed: unknown[] = [open];
  holed.length = 2;
  for (const [events, refused] of [[[unread, open, read], 2], [[read, unread, open], 2], [holed, 1]] as const) {
    const engine = start();
    assert.deepEqual(engine.loadNotifications("user-a", current({ ...saved, events } as never), NOW + 20), report("partial", 1, 0, refused));
    engine.ingest(notice("read-1"), NOW + 20);
    assert.equal(labels(engine, NOW + 20)[rowId("read-1")], "unknown");
  }
});

test("copies of different quality add up in any order and never undo each other", () => {
  const { saved } = firstProcess();
  const [open] = saved.events;
  const partial = current({ ...saved, events: [open, null as never] });
  const both = { [rowId("open-1")]: "unread", [rowId("read-1")]: "read" };
  const orders: readonly (readonly (readonly [SavedNotificationsReading, string, Record<string, string>])[])[] = [
    // The intact entry of a partial copy is certain, and an older copy cannot make it doubtful.
    [[partial, "partial", { [rowId("open-1")]: "unread" }], [stale(saved), "partial", both], [{ status: "unavailable" }, "partial", both],
      [current(saved), "complete", both]],
    [[stale(saved), "stale", { ...both, [rowId("open-1")]: "unknown" }], [partial, "partial", both], [current(saved), "complete", both]],
    [[stale({ ...saved, events: [open] }), "stale", { [rowId("open-1")]: "unknown" }], [current(saved), "complete", both]],
  ];
  for (const deliverFirst of [false, true]) for (const [order, copies] of orders.entries()) {
    const engine = start();
    if (deliverFirst) engine.ingest(notice("open-1", NOW + 1), NOW + 20);
    for (const [reading, coverage, expected] of copies) {
      assert.equal(engine.loadNotifications("user-a", reading, NOW + 20).coverage, coverage, `order ${order}`);
      assert.deepEqual(labels(engine, NOW + 20), expected, `order ${order}, ${coverage}`);
      assert.equal(engine.readNotifications("user-a", NOW + 20).unread, coverage === "complete" ? 1 : null);
    }
  }
});

test("one user's wrong copy cannot block an event for others", () => {
  const { saved } = firstProcess();
  const [open, read] = saved.events;
  const wrong = current({ ...saved, events: [open, { ...read, observedAt: NOW - 1 }] });
  const engine = start({ users: ["user-a", "user-b"] });
  assert.deepEqual(engine.loadNotifications("user-a", wrong, NOW + 20), report("complete", 2));
  engine.ingest(notice("read-1", NOW, { recipientIds: ["user-a", "user-b"] }), NOW + 20);
  assert.equal(engine.listInbox("user-b", NOW + 20).length, 1);
  assert.equal(labels(engine, NOW + 20)[rowId("read-1")], "read");
  // If the event is known first, the entry that contradicts it is refused.
  const late = start();
  late.ingest(notice("read-1"), NOW + 20);
  assert.deepEqual(late.loadNotifications("user-a", wrong, NOW + 20), report("partial", 1, 0, 1));
  assert.equal(labels(late, NOW + 20)[rowId("read-1")], "unknown");
  // A source that stamps the retry time makes a read event look new. The copy shows that it is not.
  const restamped = start();
  assert.deepEqual(restamped.listInbox("user-a", NOW + 20), []);
  restamped.ingest(notice("read-1", NOW + 21), NOW + 21);
  assert.equal(labels(restamped, NOW + 21)[rowId("read-1")], "unread");
  assert.deepEqual(restamped.loadNotifications("user-a", current(saved), NOW + 22), report("partial", 1, 0, 1));
  assert.deepEqual(labels(restamped, NOW + 22), { [rowId("read-1")]: "unknown", [rowId("open-1")]: "unread" });
  assert.equal(restamped.ackInbox("user-a", rowId("read-1"), NOW + 23)?.acknowledgedAt, NOW + 23);
  assert.equal(labels(restamped, NOW + 23)[rowId("read-1")], "read");
  // Once the copy is loaded, such a retry changes nothing.
  const loaded = start();
  loaded.loadNotifications("user-a", current(saved), NOW + 20);
  loaded.ingest(notice("read-1", NOW + 21), NOW + 21);
  assert.deepEqual(labels(loaded, NOW + 21), { [rowId("read-1")]: "read", [rowId("open-1")]: "unread" });
});

test("an unknown notice is settled by its owner, not by another save and load", () => {
  let engine = start();
  engine.ingest(notice("maybe-1"), NOW);
  engine.ingest(notice("maybe-2"), NOW);
  engine.ingest(notice("fresh", NOW + 1), NOW + 1);
  const expected = { [rowId("maybe-1")]: "unknown", [rowId("maybe-2")]: "unknown", [rowId("fresh")]: "unread" };
  for (const at of [NOW + 2, NOW + 3]) {
    assert.deepEqual(labels(engine, at), expected);
    const saved = stored(engine.saveNotifications("user-a", at));
    assert.deepEqual([saved.coverage, saved.completeFrom], ["unknown", NOW + 1]);
    engine = start();
    // The last copy is a good copy, and it still says what nobody knew.
    assert.deepEqual(engine.loadNotifications("user-a", current(saved), at), report("unknown", 3));
  }
  assert.equal(engine.ackInbox("user-a", rowId("maybe-1"), NOW + 4)?.acknowledgedAt, NOW + 4);
  assert.deepEqual(labels(engine, NOW + 4), { ...expected, [rowId("maybe-1")]: "read" });
  // The reason for a gap does not improve by going through an older copy.
  const older = start();
  assert.equal(older.loadNotifications("user-a", stale(stored(engine.saveNotifications("user-a", NOW + 5))), NOW + 6).coverage, "unknown");
});

test("an acknowledgement made before the late copy arrives is kept", () => {
  const { saved } = firstProcess();
  const engine = start();
  engine.ingest(notice("read-1"), NOW + 20);
  engine.ingest(notice("open-1", NOW + 1), NOW + 20);
  for (const id of ["read-1", "open-1"]) assert.equal(engine.ackInbox("user-a", rowId(id), NOW + 21)?.acknowledgedAt, NOW + 21);
  engine.loadNotifications("user-a", current(saved), NOW + 22);
  // The first acknowledgement of each notice counts.
  assert.deepEqual(engine.listInbox("user-a", NOW + 22).map(item => [item.id, item.acknowledgedAt]),
    [[rowId("open-1"), NOW + 21], [rowId("read-1"), NOW + 5]]);
  assert.equal(engine.readNotifications("user-a", NOW + 22).unread, 0);
});

test("a gap closes in the second in which the last possible lost event expires", () => {
  const engine = start();
  engine.ingest(notice("maybe"), NOW);
  engine.ingest(notice("fresh", NOW + 1), NOW + 1);
  const early = engine.readNotifications("user-a", NOW + RETENTION - 1);
  assert.deepEqual([early.coverage, early.unread, early.items.length], ["unknown", null, 2]);
  const view = engine.readNotifications("user-a", NOW + RETENTION);
  assert.deepEqual([view.coverage, view.unread, view.items.map(({ item }) => item.id)], ["complete", 1, [rowId("fresh")]]);
  // A partial copy keeps its reason for as long.
  const { saved } = firstProcess();
  const partial = start();
  partial.loadNotifications("user-a", current({ ...saved, events: [null as never] }), NOW + 20);
  assert.equal(partial.readNotifications("user-a", NOW + 20 + RETENTION - 1).coverage, "partial");
  assert.deepEqual(partial.readNotifications("user-a", NOW + 20 + RETENTION), { synthetic: true, coverage: "complete", unread: 0, items: [] });
});

test("a longer retention does not bring a forgotten notice back as an unread one", () => {
  const { engine: first } = firstProcess();
  const saved = stored(first.saveNotifications("user-a", NOW + RETENTION));
  assert.deepEqual([saved.coverage, saved.completeFrom, saved.events.map(event => event.eventId)], ["complete", NOW + 1, ["open-1"]]);
  const engine = start({ config: { ...config, retentionSeconds: 2 * RETENTION } });
  assert.deepEqual(engine.loadNotifications("user-a", current(saved), NOW + RETENTION + 1), report("partial", 1));
  engine.ingest(notice("read-1"), NOW + RETENTION + 1);
  assert.deepEqual(labels(engine, NOW + RETENTION + 1), { [rowId("read-1")]: "unknown", [rowId("open-1")]: "unread" });
  // A shorter retention applies to the copy at once.
  const shorter = start({ config: { ...config, retentionSeconds: HOUR } });
  assert.deepEqual(shorter.loadNotifications("user-a", current(saved), NOW + RETENTION + 1), report("complete", 0));
});

test("a pending notice needs a current opt-in, and a cancelled one is not revived", () => {
  const first = start({ preference: optIn({ quietHours }) });
  first.loadNotifications("user-a", current(null), NOW);
  first.ingest(notice("waiting"), NOW);
  assert.deepEqual(first.listInbox("user-a", NOW + 1), []);
  const saved = stored(first.saveNotifications("user-a", NOW + 1));

  const engine = start({ preference: optIn({ quietHours }) });
  assert.deepEqual(engine.loadNotifications("user-a", current(saved), NOW + 2), report("complete", 1));
  assert.deepEqual(engine.listInbox("user-a", NOW + HOUR - 1), []);
  assert.deepEqual(labels(engine, NOW + HOUR), { [rowId("waiting")]: "unread" });

  for (const preference of [null, optIn({ enabled: false })]) {
    const refused = start({ preference });
    assert.deepEqual(refused.loadNotifications("user-a", current(saved), NOW + 2), report("complete", 0, 1));
    refused.setPreference("user-a", optIn());
    refused.ingest(notice("waiting"), NOW + 3);
    assert.deepEqual(refused.listInbox("user-a", NOW + HOUR), [], "refused on redelivery too");
  }

  // After an older copy more copies are read, but this notice stays away.
  const twice = start({ preference: optIn({ quietHours }) });
  assert.equal(twice.loadNotifications("user-a", stale(saved), NOW + 2).loaded, 1);
  twice.setPreference("user-a", optIn({ enabled: false }));
  twice.setPreference("user-a", optIn());
  assert.deepEqual(twice.loadNotifications("user-a", stale(saved), NOW + 3), report("stale", 0, 1));
  assert.deepEqual(twice.listInbox("user-a", NOW + HOUR), []);
  // A visible notice is history and stays after an opt-out, as in one process.
  const history = start({ preference: optIn({ enabled: false }) });
  assert.equal(history.loadNotifications("user-a", current(firstProcess().saved), NOW + 20).loaded, 2);
});

test("a late copy withdraws a redelivered notice that was cancelled before the restart", () => {
  const first = start({ config: windowed, preference: optIn({ quietHours }) });
  first.loadNotifications("user-a", current(null), NOW);
  first.ingest(notice("cancelled", NOW, { subjectId: "project-1" }), NOW);
  first.setPreference("user-a", optIn({ enabled: false }));
  const saved = stored(first.saveNotifications("user-a", NOW + 1));
  assert.deepEqual(saved.events.map(event => event.notice), [null]);
  const engine = start({ config: windowed });
  engine.ingest(notice("cancelled", NOW, { subjectId: "project-1" }), NOW + 2);
  assert.deepEqual(labels(engine, NOW + 2), { [rowId("cancelled")]: "unknown" });
  assert.deepEqual(engine.loadNotifications("user-a", current(saved), NOW + 3), report("complete", 0));
  assert.deepEqual(engine.listInbox("user-a", NOW + 3), []);
  // Its window goes with it, so the next event is delivered.
  engine.ingest(notice("next", NOW + 4, { subjectId: "project-1" }), NOW + 4);
  assert.deepEqual(labels(engine, NOW + 4), { [rowId("next")]: "unread" });
});

test("a redelivery before the copy does not extend the dedupe window", () => {
  const first = start({ config: windowed });
  first.loadNotifications("user-a", current(null), NOW);
  first.ingest(notice("first", NOW, { subjectId: "project-1" }), NOW);
  const saved = stored(first.saveNotifications("user-a", NOW));
  const engine = start({ config: windowed });
  engine.ingest(notice("first", NOW, { subjectId: "project-1" }), NOW + 1800);
  engine.loadNotifications("user-a", current(saved), NOW + 1801);
  engine.ingest(notice("muted", NOW + HOUR - 1, { subjectId: "project-1" }), NOW + HOUR - 1);
  engine.ingest(notice("second", NOW + HOUR, { subjectId: "project-1" }), NOW + HOUR);
  assert.deepEqual(labels(engine, NOW + HOUR), { [rowId("second")]: "unread", [rowId("first")]: "unread" });
});

test("a wallet notice is loaded only while its owner has access", () => {
  const activity = notice("moved", NOW, { kind: "wallet-activity", subjectId: "wallet-1" });
  const boot = (allows: boolean) => start({ preference: optIn({ category: "wallet-activity" }), access: { synthetic: true, enabled: true, allows: () => allows } });
  const first = boot(true);
  first.loadNotifications("user-a", current(null), NOW);
  first.ingest(activity, NOW);
  first.ackInbox("user-a", rowId("moved"), NOW);
  const saved = stored(first.saveNotifications("user-a", NOW));

  assert.deepEqual(boot(false).loadNotifications("user-a", current(saved), NOW + 1), report("complete", 0, 1));
  const revoked = boot(true);
  revoked.revokeWalletAccess("user-a", "wallet-1");
  assert.deepEqual(revoked.loadNotifications("user-a", current(saved), NOW + 1), report("complete", 0, 1));
  assert.deepEqual(revoked.listInbox("user-a", NOW + 1), []);
  // A loaded notice can still be withdrawn at once.
  const engine = boot(true);
  assert.deepEqual(engine.loadNotifications("user-a", current(saved), NOW + 1), report("complete", 1));
  assert.deepEqual(labels(engine, NOW + 1), { [rowId("moved")]: "read" });
  engine.revokeWalletAccess("user-a", "wallet-1");
  engine.ingest(activity, NOW + 2);
  assert.deepEqual(engine.listInbox("user-a", NOW + 2), []);
});

test("a copy that does not fit is refused whole and can be loaded later", () => {
  const { saved } = firstProcess();
  const engine = start({ config: { ...config, maxEntries: 2 }, users: ["user-a", "user-b"] });
  engine.ingest(notice("other", NOW + 20 - RETENTION + 1, { recipientIds: ["user-b"] }), NOW + 20);
  const before = engine.saveNotifications("user-a", NOW + 20);
  assert.throws(() => engine.loadNotifications("user-a", current(saved), NOW + 20), { message: "Synthetic notification capacity reached" });
  assert.deepEqual(engine.saveNotifications("user-a", NOW + 20), before);
  assert.deepEqual(engine.readNotifications("user-a", NOW + 20), { synthetic: true, coverage: "unknown", unread: null, items: [] });
  // One second later the other notice has expired.
  assert.deepEqual(engine.loadNotifications("user-a", current(saved), NOW + 21), report("complete", 2));

  // Dedupe windows and read histories have the same limit.
  const first = start({ config: windowed });
  for (const eventId of ["one", "two"]) first.ingest(notice(eventId, NOW), NOW);
  const wide = stored(first.saveNotifications("user-a", NOW));
  const narrow = start({ config: { ...windowed, retentionSeconds: HOUR, maxEntries: 2 }, users: ["user-b"] });
  // This event expires a second later, but its window stays.
  narrow.ingest(notice("late", NOW + 1 - HOUR, { recipientIds: ["user-b"] }), NOW);
  assert.throws(() => narrow.loadNotifications("user-a", current(wide), NOW + 1), { message: "Synthetic notification capacity reached" });
  assert.equal(narrow.readNotifications("user-a", NOW + 1).items.length, 0);
  const people = start({ config: { ...config, maxEntries: 2 } });
  for (const user of ["user-a", "user-b", "user-b"]) assert.equal(people.loadNotifications(user, current(null), NOW).coverage, "complete");
  assert.throws(() => people.loadNotifications("user-c", current(null), NOW), { message: "Synthetic notification capacity reached" });
  assert.equal(people.loadNotifications("user-c", current(null), NOW + RETENTION).coverage, "complete");
});

test("preferences are listed per user and are not part of a saved copy", () => {
  const engine = start({ users: ["user-a", "user-b"] });
  engine.setPreference("user-a", optIn({ category: "support", enabled: false }));
  assert.deepEqual(engine.listPreferences("user-a"), [optIn({ digest: "immediate" }), optIn({ category: "support", enabled: false, digest: "immediate" })]);
  assert.deepEqual(engine.listPreferences("user-b"), [optIn({ digest: "immediate" })]);
  assert.deepEqual(engine.listPreferences("user-c"), []);
  // Stored preferences go back in as they came out.
  const next = start({ preference: null });
  for (const preference of JSON.parse(JSON.stringify(engine.listPreferences("user-a")))) next.setPreference("user-a", preference);
  assert.deepEqual(next.listPreferences("user-a"), engine.listPreferences("user-a"));
  const { saved } = firstProcess();
  assert.deepEqual(Object.keys(saved), ["synthetic", "version", "userId", "savedAt", "coverage", "completeFrom", "events"]);
  engine.loadNotifications("user-b", current({ ...saved, userId: "user-b", events: [] }), NOW + 20);
  assert.deepEqual(engine.listPreferences("user-b"), [optIn({ digest: "immediate" })]);
  for (const call of [() => engine.listPreferences(""), () => engine.saveNotifications("", NOW + 20), () => engine.readNotifications("", NOW + 20),
    () => engine.loadNotifications("", { status: "unavailable" }, NOW + 20)]) assert.throws(call, { message: "Invalid notification identifier" });
});
