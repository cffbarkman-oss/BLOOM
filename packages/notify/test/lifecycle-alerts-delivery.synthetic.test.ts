import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { InMemoryEventLog, TRANSITION_TABLE, type LifecycleEventType, type LifecycleStepRecord, type LoggedLifecycleEvent } from "@bark/lifecycle";
import {
  LIFECYCLE_ALERT_COPY, LIFECYCLE_ALERT_KINDS, NOTIFICATION_CATEGORIES, NotificationEngine, lifecycleAlertEvent,
  lifecycleAlertNotificationEvent, lifecycleNotificationEvent, type LaunchCreatorBinding, type LifecycleAlertKind,
  type NotificationConfig, type NotificationEvent, type Preference, type ProjectAudience, type SavedNotifications,
  type SavedNotificationsReading,
} from "../src/index.js";

// Offline and synthetic. Every instant, ID and record is a fixed literal. A "restart" is a second engine.
const NOW = 1_782_907_200; // 2026-07-01T12:00:00Z
const MINUTE = 60;
const HOUR = 3600;
const LAUNCH = "launch-a";
const CREATOR = "creator-a";
const HOLDER = "holder-1";
const PEOPLE = [HOLDER, CREATOR, "follower-1"];
/** One hour for repeats: an earlier kind must not hide a later one inside it. */
const config: NotificationConfig = { synthetic: true, retentionSeconds: 24 * HOUR, dedupeWindowSeconds: HOUR, maxEntries: 1000 };
const EVENT_ERROR = /^Error: Invalid synthetic notification event$/;

const unknown = { status: "unknown" } as const;
const finalized: LifecycleStepRecord["finality"] = { status: "observed", value: "finalized",
  evidence: { id: "finality-1", source: "fixture", observedAt: "2026-07-01T11:59:00.000Z" } };
/** One accepted record of the real lifecycle log, written at `at`. */
function logged(type: LifecycleEventType, at: number, finality: LifecycleStepRecord["finality"] = unknown, launchId = LAUNCH): LoggedLifecycleEvent {
  return new InMemoryEventLog(() => new Date(at * 1000).toISOString()).append({
    type, launchId, idempotencyKey: `${type}-${at}`, synthetic: true, evidenceRefs: [],
    step: {
      stepId: "step-1", actualStage: unknown, confirmation: unknown, finality, ownership: unknown, amountsSpent: unknown, unusedReserves: unknown,
      receipts: { sourceDebit: unknown, inTransit: unknown, destinationSpendability: unknown }, permittedNextActions: unknown,
    },
  });
}
const audience = (record: LoggedLifecycleEvent, recipientIds: readonly string[] = PEOPLE): ProjectAudience =>
  ({ synthetic: true, sourceEventId: record.id, projectId: record.event.launchId, recipientIds });
const creator = (launchId = LAUNCH): LaunchCreatorBinding => ({ synthetic: true, launchId, creatorId: CREATOR });
/** What a host gives to the engine. The audience names holders and followers too. */
function alertFor(record: LoggedLifecycleEvent, people: readonly string[] = PEOPLE): NotificationEvent {
  const event = lifecycleAlertNotificationEvent(record, audience(record, people), creator(record.event.launchId));
  assert(event);
  return event;
}
const launched = alertFor(logged("curve-trading-observed", NOW));
const curveComplete = alertFor(logged("graduation-pending-observed", NOW + 20 * MINUTE));
const graduated = alertFor(logged("graduation-observed", NOW + 40 * MINUTE, finalized));
const needsReview = alertFor(logged("reconciliation-required", NOW + 50 * MINUTE));

const optIn = (overrides: Partial<Preference> = {}): Preference => ({ category: "lifecycle", channel: "in-app", enabled: true, ...overrides });
function start(options: { config?: NotificationConfig; preference?: Preference; locale?: string; history?: boolean } = {}): NotificationEngine {
  const engine = new NotificationEngine(options.config ?? config, undefined, undefined, () => options.locale);
  for (const person of PEOPLE) engine.setPreference(person, options.preference ?? optIn());
  // The host states that nothing was ever saved for this user. So every read label is known.
  if (options.history !== false) engine.loadNotifications(CREATOR, current(null), NOW);
  return engine;
}
const rowId = ({ eventId }: { readonly eventId: string }, userId = CREATOR): string =>
  createHash("sha256").update(JSON.stringify([userId, eventId, "in-app"])).digest("hex");
const kinds = (engine: NotificationEngine, now: number, userId = CREATOR): readonly (LifecycleAlertKind | undefined)[] =>
  engine.listInbox(userId, now).map(item => item.alert);
const reads = (engine: NotificationEngine, now: number): readonly string[] =>
  engine.readNotifications(CREATOR, now).items.map(({ item, read }) => `${item.alert}: ${read}`);
/** What a host's JSON store gives back: equal data, no shared object. */
const stored = (saved: SavedNotifications): SavedNotifications => JSON.parse(JSON.stringify(saved));
function current(saved: SavedNotifications | null): SavedNotificationsReading { return { status: "current", saved }; }
const report = (loaded: number, refused = 0, withheld = 0) =>
  ({ synthetic: true, coverage: refused === 0 ? "complete" : "partial", loaded, withheld, refused });
function permutations<T>(items: readonly T[]): T[][] {
  if (items.length === 0) return [[]];
  return items.flatMap((item, index) => permutations(items.filter((_, other) => other !== index)).map(rest => [item, ...rest]));
}

test("launch, curve completion and graduation inside one hour still deliver the graduation notice", () => {
  const engine = start();
  assert.equal(engine.ingest(launched, NOW).noticed, 1);
  // The same kind again inside the hour: one notice is enough, as before.
  assert.deepEqual([curveComplete.alert, engine.ingest(curveComplete, NOW + 20 * MINUTE).unnoticed], ["launch-stage-recorded", 1]);
  assert.equal(engine.ingest(graduated, NOW + 40 * MINUTE).noticed, 1);
  assert.equal(engine.ingest(needsReview, NOW + 50 * MINUTE).noticed, 1);
  const href = "/v1/views/r1/lifecycle/launch-a";
  const row = { synthetic: true, category: "lifecycle", href, acknowledgedAt: null };
  assert.deepEqual(engine.listInbox(CREATOR, NOW + 50 * MINUTE), [
    { ...row, id: rowId(needsReview), alert: "launch-needs-review", title: "Launch needs review",
      body: "A step of your launch needs review. Do not retry it. Open the launch to see what is known.", createdAt: NOW + 50 * MINUTE },
    { ...row, id: rowId(graduated), alert: "launch-graduated", title: "Launch graduated",
      body: "Your launch's graduation is finalized on chain. Open the launch for details.", createdAt: NOW + 40 * MINUTE },
    { ...row, id: rowId(launched), alert: "launch-stage-recorded", title: "Launch status changed", body: "Lifecycle status changed.", createdAt: NOW },
  ]);

  // Whatever arrives first, each kind gets exactly one notice.
  const now = NOW + 50 * MINUTE;
  for (const order of permutations([launched, curveComplete, graduated, needsReview])) {
    const other = start();
    for (const event of order) other.ingest(event, now);
    assert.deepEqual([...kinds(other, now)].sort(), ["launch-graduated", "launch-needs-review", "launch-stage-recorded"]);
  }
});

test("each notice has its own kind, and curve completion is never called graduated", () => {
  const engine = start({ config: { ...config, dedupeWindowSeconds: 0 } });
  const confirmed = { ...finalized, value: "confirmed" } as unknown as LifecycleStepRecord["finality"];
  const records: readonly (readonly [LoggedLifecycleEvent, LifecycleAlertKind])[] = [
    [logged("publication-observed", NOW), "launch-stage-recorded"],
    [logged("curve-trading-observed", NOW + 1, finalized), "launch-stage-recorded"],
    [logged("graduation-pending-observed", NOW + 2, finalized), "launch-stage-recorded"],
    [logged("migration-started", NOW + 3, finalized), "launch-stage-recorded"],
    // A graduation that is not known to be final stays neutral.
    [logged("graduation-observed", NOW + 4), "launch-stage-recorded"],
    [logged("graduation-observed", NOW + 5, { status: "unavailable", reason: "rpc timeout" }), "launch-stage-recorded"],
    // A direct pool is its own end state (direct-pool-created). It had no curve and did not graduate.
    [logged("direct-pool-observed", NOW + 6, finalized), "launch-stage-recorded"],
    [logged("failure-recorded", NOW + 7, finalized), "launch-needs-review"],
  ];
  for (const [record, kind] of records) {
    const event = alertFor(record);
    assert.deepEqual([event.kind, event.alert], ["lifecycle", kind], record.event.type);
    assert.equal(engine.ingest(event, event.observedAt).noticed, 1);
    const [item] = engine.listInbox(CREATOR, event.observedAt);
    assert.deepEqual([item.id, item.alert, item.title, item.body], [rowId(event), kind, LIFECYCLE_ALERT_COPY[kind].title, LIFECYCLE_ALERT_COPY[kind].body]);
    assert.equal(/graduat|finali[sz]ed/i.test(item.title + item.body), kind === "launch-graduated", record.event.type);
  }
  assert.equal(kinds(engine, NOW + 7).length, records.length);
  // Finality with another value than finalized cannot come through the log, and gives no graduation either.
  const pending = logged("graduation-observed", NOW);
  const forged = { ...pending, event: { ...pending.event, step: { ...pending.event.step, finality: confirmed } } };
  assert.equal(lifecycleAlertNotificationEvent(forged, audience(pending), creator())?.alert, "launch-stage-recorded");
  // The state machine decides: with final evidence, only an event that leads to `graduated` is called graduated.
  for (const { event: type, to } of TRANSITION_TABLE) {
    const record = logged(type, NOW, finalized);
    const alert = lifecycleAlertNotificationEvent(record, audience(record), creator())?.alert;
    assert.equal(alert === "launch-graduated", to === "graduated", `${type} to ${to}`);
  }
  // Creator departure and the creator's own steps give no alert.
  for (const type of ["creator-departure-recorded", "validation-recorded", "funding-started"] as const) {
    const record = logged(type, NOW);
    assert.equal(lifecycleAlertNotificationEvent(record, audience(record), creator()), null, type);
  }
});

test("redelivery adds no notice, and a holder gets none", () => {
  const engine = start();
  for (const person of PEOPLE) engine.setPreference(person, optIn({ channel: "email" }));
  const events = [launched, graduated, needsReview];
  for (const event of events) {
    assert.deepEqual(event.recipientIds, [CREATOR]);
    assert.deepEqual(engine.ingest(event, NOW + HOUR), { synthetic: true, noticed: 1, unnoticed: 0, repeated: 0, refused: 0, skipped: 0 });
  }
  const before = { inbox: engine.listInbox(CREATOR, NOW + HOUR), outbox: engine.listOutbox(NOW + HOUR) };
  assert.deepEqual([before.inbox.length, before.outbox.length], [3, 3]);
  // Inside the repeat window, after it, and in the last second before expiry. The host's audience may come in any order.
  for (const at of [NOW + HOUR, NOW + 3 * HOUR, NOW + 24 * HOUR - 1]) {
    for (const people of permutations([...PEOPLE, CREATOR])) {
      const event = alertFor(logged("graduation-observed", NOW + 40 * MINUTE, finalized), people);
      assert.deepEqual(event, graduated);
      assert.deepEqual(engine.ingest(event, at), { synthetic: true, noticed: 0, unnoticed: 0, repeated: 1, refused: 0, skipped: 0 });
    }
    assert.deepEqual({ inbox: engine.listInbox(CREATOR, at), outbox: engine.listOutbox(at) }, before);
    for (const person of PEOPLE.filter(name => name !== CREATOR)) assert.deepEqual(engine.listInbox(person, at), [], person);
  }
  assert(before.outbox.every(message => message.userId === CREATOR && message.state === "disabled"));

  // Without the creator in the host's audience, or with the creator of another launch, there is no alert at all.
  const record = logged("graduation-observed", NOW, finalized);
  assert.equal(lifecycleAlertNotificationEvent(record, audience(record, [HOLDER]), creator()), null);
  assert.equal(lifecycleAlertNotificationEvent(record, audience(record), creator("launch-b")), null);
  // A binding that changes its answer cannot redirect the alert. The checked person gets it.
  const answers = [CREATOR, HOLDER, HOLDER, HOLDER];
  const shifting = { synthetic: true, launchId: LAUNCH, get creatorId() { return answers.shift()!; } } as const;
  assert.deepEqual(lifecycleAlertNotificationEvent(record, audience(record), shifting)?.recipientIds, [CREATOR]);
  // The engine refuses a kind for several people and for nobody.
  for (const recipientIds of [[CREATOR, HOLDER], PEOPLE, []]) {
    assert.throws(() => engine.ingest({ ...graduated, eventId: "crowd", recipientIds }, NOW + 24 * HOUR - 1), EVENT_ERROR);
  }
});

test("after a restart both alerts remain and redelivery adds none", () => {
  let engine = start();
  engine.ingest(launched, NOW);
  engine.ingest(curveComplete, NOW + 20 * MINUTE);
  engine.ingest(graduated, NOW + 40 * MINUTE);
  engine.ackInbox(CREATOR, rowId(launched), NOW + 41 * MINUTE);
  const inbox = engine.listInbox(CREATOR, NOW + 42 * MINUTE);
  const states = ["launch-graduated: unread", "launch-stage-recorded: read"];
  for (const at of [NOW + 42 * MINUTE, NOW + 43 * MINUTE]) {
    const saved = stored(engine.saveNotifications(CREATOR, at));
    assert.deepEqual(saved.events.map(({ eventId, alert, notice }) => [eventId, alert, notice?.item.alert]).sort(), [
      [launched.eventId, "launch-stage-recorded", "launch-stage-recorded"],
      [graduated.eventId, "launch-graduated", "launch-graduated"],
      // Nobody saw this one. Its kind is kept, so that it stays one event.
      [curveComplete.eventId, "launch-stage-recorded", undefined],
    ].sort());
    engine = start({ history: false });
    assert.deepEqual(engine.loadNotifications(CREATOR, current(saved), at), report(2));
    for (const event of [launched, curveComplete, graduated]) assert.equal(engine.ingest(event, at).repeated, 1);
    assert.deepEqual(engine.listInbox(CREATOR, at), inbox);
    assert.deepEqual(reads(engine, at), states);
  }
  // The open windows came back per kind. The next stage is a repeat. The first review is not.
  const at = NOW + 50 * MINUTE;
  assert.equal(engine.ingest(alertFor(logged("migration-started", at)), at).unnoticed, 1);
  assert.equal(engine.ingest(needsReview, at).noticed, 1);
  assert.deepEqual(kinds(engine, at), ["launch-needs-review", "launch-graduated", "launch-stage-recorded"]);

  // A redelivery that arrives before the saved copy ends in the same state.
  const saved = stored(engine.saveNotifications(CREATOR, at));
  const late = start({ history: false });
  for (const event of [graduated, launched]) late.ingest(event, at + 1);
  assert.deepEqual(reads(late, at + 1).map(line => line.split(": ")[1]), ["unknown", "unknown"]);
  assert.deepEqual(late.loadNotifications(CREATOR, current(saved), at + 2), report(3));
  assert.deepEqual(late.listInbox(CREATOR, at + 2), engine.listInbox(CREATOR, at + 2));
  assert.deepEqual(reads(late, at + 2), ["launch-needs-review: unread", ...states]);
});

/** Exactly what the engine saved before this change. There is no `alert` anywhere. */
function copyFromBefore(): { saved: SavedNotifications; neutral: NotificationEvent } {
  const record = logged("publication-observed", NOW);
  const neutral = lifecycleNotificationEvent(record, audience(record))!;
  const item = (event: { readonly eventId: string }, overrides: object) => ({ synthetic: true, id: rowId(event), category: "lifecycle", title: "Lifecycle update",
    body: "Lifecycle status changed.", href: "/v1/views/r1/lifecycle/launch-a", createdAt: NOW, acknowledgedAt: null, ...overrides });
  const claim = { eventId: "synthetic-claim" };
  const events = [
    { eventId: neutral.eventId, category: "lifecycle", subjectId: LAUNCH, observedAt: NOW, notice: { item: item(neutral, { acknowledgedAt: NOW + 5 }), notBefore: NOW, read: "read" } },
    { eventId: "synthetic-claim", category: "claims", subjectId: LAUNCH, observedAt: NOW,
      notice: { item: item(claim, { category: "claims", title: "Claims update", body: "Claims status changed.", href: "/v1/views/r1/claims/launch-a" }), notBefore: NOW, read: "unread" } },
    { eventId: "synthetic-suppressed", category: "lifecycle", subjectId: LAUNCH, observedAt: NOW + 1, notice: null },
  ];
  return { neutral, saved: JSON.parse(JSON.stringify({ synthetic: true, version: 1, userId: CREATOR, savedAt: NOW + 10, coverage: "complete", completeFrom: NOW + 11 - 24 * HOUR, events })) };
}

test("a copy saved before this change loads with 0 refused", () => {
  const { saved, neutral } = copyFromBefore();
  const engine = start({ history: false });
  assert.deepEqual(engine.loadNotifications(CREATOR, current(saved), NOW + 20), report(2));
  const expected = saved.events.flatMap(({ notice }) => notice ? [notice.item] : []).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(engine.listInbox(CREATOR, NOW + 20), expected);
  assert(engine.listInbox(CREATOR, NOW + 20).every(item => !("alert" in item)), "an old notice gets no kind");
  // A new copy of old notices has the old form.
  const again = engine.saveNotifications(CREATOR, NOW + 20);
  assert.deepEqual([...again.events].sort((a, b) => a.observedAt - b.observedAt || a.category.localeCompare(b.category)),
    [...saved.events].sort((a, b) => a.observedAt - b.observedAt || a.category.localeCompare(b.category)));
  assert.equal(engine.ingest(neutral, NOW + 21).repeated, 1, "only the creator had this notice before");
  // The window of the old neutral notice is open. It holds back the next neutral one and no alert.
  const next = logged("curve-trading-observed", NOW + 30);
  assert.equal(engine.ingest(lifecycleNotificationEvent(next, audience(next, [CREATOR]))!, NOW + 30).unnoticed, 1);
  assert.equal(engine.ingest(alertFor(next), NOW + 30).noticed, 1);
  assert.equal(engine.ingest(graduated, NOW + 40 * MINUTE).noticed, 1);
  assert.deepEqual(kinds(engine, NOW + 40 * MINUTE), ["launch-graduated", "launch-stage-recorded", undefined, undefined]);
});

test("an unknown kind in one saved notice is refused while the other notices load", () => {
  const source = start();
  for (const event of [launched, graduated, needsReview]) source.ingest(event, NOW + 50 * MINUTE);
  const now = NOW + 51 * MINUTE;
  const good = stored(source.saveNotifications(CREATOR, now));
  const target = good.events.find(({ alert }) => alert === "launch-graduated")!;
  /** The copy with one changed event. `undefined` removes the field. */
  const changed = (event: object, item: object): SavedNotifications => stored({ ...good, events: good.events.map(entry => entry !== target ? entry
    : { ...entry, ...event, notice: { ...entry.notice!, item: { ...entry.notice!.item, ...item } } }) } as SavedNotifications);
  const load = (saved: SavedNotifications) => {
    const engine = start({ history: false });
    return { engine, result: engine.loadNotifications(CREATOR, current(saved), now) };
  };
  assert.deepEqual(load(changed({}, {})).result, report(3));
  const damaged: readonly (readonly [object, object])[] = [
    ...["launch-moon", "Launch-graduated", "launch-graduated ", "lifecycle", "", "toString", "__proto__", 0, null, true, ["launch-graduated"], { kind: "launch-graduated" }]
      .flatMap(alert => [[{ alert }, { alert }], [{}, { alert }], [{ alert }, {}], [{ alert }, { alert: undefined }]] as const),
    // The event and its notice must name the same kind. A lost kind is not a neutral notice.
    [{}, { alert: "launch-needs-review" }], [{ alert: "launch-stage-recorded" }, {}], [{}, { alert: undefined }], [{ alert: undefined }, {}],
    // A kind belongs to lifecycle only.
    ...NOTIFICATION_CATEGORIES.filter(category => category !== "lifecycle").map(category => [{ category }, { category }] as const),
  ];
  for (const [event, item] of damaged) {
    const { engine, result } = load(changed(event, item));
    const what = JSON.stringify([event, item]);
    assert.deepEqual(result, report(2, 1), what);
    assert.deepEqual([...kinds(engine, now)].sort(), ["launch-needs-review", "launch-stage-recorded"], what);
    // A lost entry is a gap. Nothing claims that the rest is all there was.
    assert.equal(engine.readNotifications(CREATOR, now).unread, null, what);
  }
  // The same holds for an event that gave no notice.
  const silent = (alert: string | undefined) => stored({ ...good, events: good.events.map(entry => entry === target ? { ...entry, alert, notice: null } : entry) } as SavedNotifications);
  assert.deepEqual(load(silent("launch-graduated")).result, report(2));
  assert.deepEqual(load(silent("launch-moon")).result, report(2, 1));
});

test("a kind on a social event is refused, and so is every other misuse", () => {
  const engine = start();
  for (const category of NOTIFICATION_CATEGORIES) engine.setPreference(CREATOR, optIn({ category }));
  engine.ingest(launched, NOW);
  const before = engine.saveNotifications(CREATOR, NOW);
  const refuse = (change: object, what: string): void => {
    assert.throws(() => engine.ingest({ ...graduated, observedAt: NOW, eventId: "misuse", ...change } as NotificationEvent, NOW + 1), EVENT_ERROR, what);
  };
  for (const alert of LIFECYCLE_ALERT_KINDS) {
    refuse({ kind: "social", alert }, "social with " + alert);
    for (const kind of NOTIFICATION_CATEGORIES.filter(category => category !== "lifecycle")) refuse({ kind, alert }, kind);
  }
  for (const alert of ["launch-moon", "", "toString", "__proto__", 0, null, false, ["launch-graduated"], new String("launch-graduated")]) {
    refuse({ alert }, String(alert));
  }
  // The alert of the adapter in its own shape names its kind in `kind`. The engine takes only the converted event.
  const record = logged("graduation-observed", NOW, finalized);
  refuse(lifecycleAlertEvent(record, audience(record), creator())!, "unconverted");
  // No refusal stored anything or moved the clock.
  assert.deepEqual(engine.saveNotifications(CREATOR, NOW), before);

  // The kind is read once. What was checked is what is stored.
  const answers: LifecycleAlertKind[] = ["launch-stage-recorded", "launch-graduated", "launch-graduated", "launch-graduated"];
  const other = start();
  other.ingest({ ...launched, get alert() { return answers.shift()!; } }, NOW);
  assert.deepEqual(other.listInbox(CREATOR, NOW).map(({ alert, title }) => [alert, title]), [["launch-stage-recorded", "Launch status changed"]]);
  assert.equal(other.saveNotifications(CREATOR, NOW).events[0].alert, "launch-stage-recorded");
});

test("one event ID keeps one kind: another kind is a conflict, in a delivery and in a saved copy", () => {
  const engine = start();
  engine.ingest(launched, NOW);
  const before = engine.listInbox(CREATOR, NOW);
  for (const alert of ["launch-graduated", "launch-needs-review", undefined] as const) {
    assert.throws(() => engine.ingest({ ...launched, alert }, NOW), /^Error: Conflicting notification event identity$/, String(alert));
  }
  assert.deepEqual(engine.listInbox(CREATOR, NOW), before);

  // The copy says that this event was a graduation. The delivered event says otherwise, so the copy is not believed.
  const text = JSON.stringify(engine.saveNotifications(CREATOR, NOW + 1)).replaceAll("launch-stage-recorded", "launch-graduated");
  const late = start({ history: false });
  late.ingest(launched, NOW + 2);
  assert.deepEqual(late.loadNotifications(CREATOR, current(JSON.parse(text)), NOW + 3), report(0, 1));
  assert.deepEqual(reads(late, NOW + 3), ["launch-stage-recorded: unknown"]);
});

test("read and unread state survives repeated delivery", () => {
  const engine = start();
  for (const event of [launched, graduated, needsReview]) engine.ingest(event, NOW + HOUR);
  const acknowledged = engine.ackInbox(CREATOR, rowId(graduated), NOW + HOUR + 5);
  assert.deepEqual([acknowledged?.alert, acknowledged?.acknowledgedAt], ["launch-graduated", NOW + HOUR + 5]);
  const view = engine.readNotifications(CREATOR, NOW + HOUR + 5);
  assert.deepEqual([view.coverage, view.unread], ["complete", 2]);
  assert.deepEqual([...reads(engine, NOW + HOUR + 5)].sort(), ["launch-graduated: read", "launch-needs-review: unread", "launch-stage-recorded: unread"]);
  for (const at of [NOW + HOUR + 5, NOW + 2 * HOUR, NOW + 20 * HOUR]) {
    for (const event of [needsReview, graduated, launched, graduated]) engine.ingest(event, at);
    assert.deepEqual(engine.readNotifications(CREATOR, at), view);
  }
});

test("quiet hours, opt-in and opt-out keep their rules for every kind", () => {
  // Quiet from 12:00 to 13:00 UTC: the graduation waits for the end and is then delivered.
  const quiet = optIn({ quietHours: { timeZone: "UTC", start: "12:00", end: "13:00" } });
  const engine = start({ preference: quiet });
  engine.ingest(launched, NOW);
  engine.ingest(graduated, NOW + 40 * MINUTE);
  assert.deepEqual(kinds(engine, NOW + HOUR - 1), []);
  assert.deepEqual(kinds(engine, NOW + HOUR), ["launch-graduated", "launch-stage-recorded"]);

  // An opt-out cancels what nobody saw, and closes the window of each kind. So new events come through again.
  const left = start({ preference: quiet });
  left.ingest(launched, NOW);
  left.ingest(graduated, NOW + 40 * MINUTE);
  left.setPreference(CREATOR, optIn({ enabled: false }));
  assert.equal(left.ingest(needsReview, NOW + 50 * MINUTE).unnoticed, 1);
  left.setPreference(CREATOR, optIn());
  for (const event of [launched, graduated, needsReview]) assert.equal(left.ingest(event, NOW + 51 * MINUTE).repeated, 1);
  assert.deepEqual(kinds(left, NOW + HOUR), []);
  for (const record of [logged("graduation-observed", NOW + HOUR, finalized), logged("migration-started", NOW + HOUR)]) {
    assert.equal(left.ingest(alertFor(record), NOW + HOUR).noticed, 1, record.event.type);
  }

  // No saved choice is no opt-in.
  const silent = new NotificationEngine(config);
  assert.equal(silent.ingest(graduated, NOW + HOUR).unnoticed, 1);
  assert.deepEqual(silent.listInbox(CREATOR, NOW + HOUR), []);
});

test("each launch has its own windows, and a neutral notice keeps today's copy", () => {
  const engine = start();
  const elsewhere = alertFor(logged("graduation-observed", NOW + 41 * MINUTE, finalized, "launch-b"));
  const again = alertFor(logged("graduation-observed", NOW + 42 * MINUTE, finalized));
  const at = NOW + 50 * MINUTE;
  assert.deepEqual([graduated, elsewhere, again].map(event => engine.ingest(event, at).noticed), [1, 1, 0]);
  const record = logged("publication-observed", at);
  const neutral = lifecycleNotificationEvent(record, audience(record))!;
  assert.equal(engine.ingest(neutral, at).noticed, PEOPLE.length, "the neutral notice still goes to the host's audience");
  assert.deepEqual(engine.listInbox(HOLDER, at), [{ synthetic: true, id: rowId(neutral, HOLDER), category: "lifecycle", title: "Lifecycle update",
    body: "Lifecycle status changed.", href: "/v1/views/r1/lifecycle/launch-a", createdAt: at, acknowledgedAt: null }]);
});

test("a Swedish reader gets Swedish copy that states the same facts", () => {
  const engine = start({ locale: "sv" });
  for (const event of [launched, graduated, needsReview]) engine.ingest(event, event.observedAt);
  assert.deepEqual(engine.listInbox(CREATOR, NOW + HOUR).map(({ alert, title, body }) => [alert, title, body]), [
    ["launch-needs-review", "Lanseringen behöver granskas", "Ett steg i din lansering behöver granskas. Försök inte igen. Öppna lanseringen för att se vad som är känt."],
    ["launch-graduated", "Lanseringen har graduerat", "Din lanserings graduering är slutgiltig på kedjan. Öppna lanseringen för att se detaljerna."],
    ["launch-stage-recorded", "Lanseringens status har ändrats", "Livscykelns status har ändrats."],
  ]);
});

interface InboxReply { readonly status: number; readonly body: { readonly unread: number | null; readonly items: readonly Record<string, unknown>[] } }

test("the inbox response returns the kind, and the published contract lists exactly these kinds", async t => {
  const contract = JSON.parse(readFileSync(new URL("../../../../docs/openapi.json", import.meta.url), "utf8")) as {
    components: { schemas: { NotificationInboxItem: { properties: Record<string, { enum?: string[] }>; required: string[] } } } };
  const { properties, required } = contract.components.schemas.NotificationInboxItem;
  assert.deepEqual(properties.alert.enum, [...LIFECYCLE_ALERT_KINDS]);
  assert(!required.includes("alert"), "most notices have no kind");

  // The server depends on this package, so its build is loaded at run time and not as a dependency.
  const load = async (path: string): Promise<unknown> => import(new URL("../../../" + path, import.meta.url).href);
  const { createServer } = await load("server/dist/src/index.js") as { createServer(options: Record<string, unknown>): Server };
  const { FileEventStore } = await load("runner/dist/src/store.js") as { FileEventStore: new (path: string) => object };
  const { KeyStore, hashKey } = await load("auth/dist/src/index.js") as { KeyStore: new (keys: readonly object[]) => object; hashKey(key: string): string };
  const dir = mkdtempSync(join(tmpdir(), "bark-synthetic-launch-alerts-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const backend = start();
  const plain = logged("publication-observed", NOW + 1);
  for (const event of [launched, lifecycleNotificationEvent(plain, audience(plain))!, graduated, needsReview]) backend.ingest(event, event.observedAt);
  const credential = (user: string): string => "bk_synthetic-launch-alerts-" + user;
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")), now: () => NOW + HOUR, logger: { log() {} },
    keys: new KeyStore([CREATOR, HOLDER].map(user => ({ id: user, hash: hashKey(credential(user)), prefix: "synthetic", scopes: ["read"],
      label: "synthetic in-process fixture", createdAt: NOW, expiresAt: null }))),
    notifications: { synthetic: true, backend, bind: (id: string) => ({ userId: id, canWrite: true }) },
  });
  /** One request to the real request listener, with in-memory streams and no socket. */
  const call = (user: string, method = "GET", path = ""): Promise<InboxReply> => new Promise(resolve => {
    const authorization = "Bearer " + credential(user);
    const req = Object.assign(Readable.from([]), { method, url: "/notifications/inbox" + path, headers: { authorization }, headersDistinct: { authorization: [authorization] } });
    let status = 0;
    const res = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number) { status = code; res.headersSent = true; },
      end(body: string) { res.emit("finish"); res.emit("close"); resolve({ status, body: JSON.parse(body) }); },
    });
    server.emit("request", req, res);
  });

  const own = await call(CREATOR);
  assert.deepEqual([own.status, own.body.unread], [200, 4]);
  assert.deepEqual(own.body.items.map(item => [item.title, item.alert, "alert" in item]), [
    ["Launch needs review", "launch-needs-review", true], ["Launch graduated", "launch-graduated", true],
    ["Lifecycle update", undefined, false], ["Launch status changed", "launch-stage-recorded", true],
  ]);
  for (const item of own.body.items) assert(Object.keys(item).every(name => Object.hasOwn(properties, name)), "no field outside the contract");
  assert.equal((await call(CREATOR, "POST", `/${rowId(graduated)}/ack`)).status, 200);
  assert.deepEqual((await call(CREATOR)).body.items.map(item => [item.alert, item.read]),
    [["launch-needs-review", "unread"], ["launch-graduated", "read"], [undefined, "unread"], ["launch-stage-recorded", "unread"]]);
  // The holder sees the neutral notice of the host's audience and no alert.
  assert.deepEqual((await call(HOLDER)).body.items.map(item => [item.title, "alert" in item]), [["Lifecycle update", false]]);
});
