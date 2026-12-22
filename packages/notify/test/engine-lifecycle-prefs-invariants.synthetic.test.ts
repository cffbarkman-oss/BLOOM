import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lifecycleEventId, type LifecycleEvent, type LifecycleEventType, type LoggedLifecycleEvent } from "@bark/lifecycle";
import {
  NOTIFICATION_CATEGORIES, NOTIFICATION_RULES, NotificationEngine, ORDER_ALERT_COPY, ORDER_ALERT_KINDS,
  notificationCategoryAllows, notificationReleaseStatus,
  type NotificationCategory, type NotificationConfig, type NotificationEvent, type OrderNotificationEvent, type Preference,
} from "../src/index.js";
import {
  LIFECYCLE_ALERT_COPY, LIFECYCLE_ALERT_KINDS, lifecycleAlertEvent, lifecycleAlertKind,
  type LaunchCreatorBinding, type LifecycleAlertEvent, type LifecycleAlertKind,
} from "../src/lifecycle-kinds.js";
import {
  ORDER_ALERT_TEST_LABEL, ORDER_FINAL_ALERT_COPY, ORDER_FINAL_ALERT_KINDS, latestOrderAlertsWithFinal, orderAlertText,
  orderFinalEvent, type OrderAlertEvent, type OrderFinalAlertKind, type OrderFinalAlertSource, type OrderFinalNotificationEvent,
} from "../src/order-final-sources.js";
import { MAX_NOTIFICATION_TIME, isNotificationTime, nextNotificationTime, parseNotificationConfig, parsePreference } from "../src/preferences.js";

// Class C1 invariants. Offline and synthetic: every instant, ID and record below is a fixed literal.
const NOW = 1_782_907_200; // 2026-07-01T12:00:00Z
const DAY = 86_400;
const config: NotificationConfig = { synthetic: true, retentionSeconds: 1000, dedupeWindowSeconds: 100, maxEntries: 1000 };
const EVENT_ERROR = /^Error: Invalid synthetic notification event$/;

const at = (iso: string): number => Date.parse(iso) / 1000;
const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
const notice = (eventId: string, overrides: Partial<NotificationEvent> = {}): NotificationEvent =>
  ({ synthetic: true, eventId, kind: "claims", subjectId: "project-1", recipientIds: ["user-a"], observedAt: NOW, ...overrides });
const optIn = (overrides: Partial<Preference> = {}): Preference =>
  ({ category: "claims", channel: "in-app", enabled: true, ...overrides });

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length === 0) return [[]];
  return items.flatMap((item, index) => permutations(items.filter((_, other) => other !== index)).map(rest => [item, ...rest]));
}

/** A copy table covers its kinds exactly and is frozen. */
function assertClosedCopy(kinds: readonly string[], copy: Readonly<Record<string, { readonly title: string; readonly body: string }>>): void {
  assert.deepEqual(Object.keys(copy), [...kinds]);
  assert(Object.isFrozen(kinds) && Object.isFrozen(copy));
  for (const kind of kinds) {
    const { title, body } = copy[kind];
    assert(Object.isFrozen(copy[kind]), kind);
    for (const text of [title, body]) assert(text.length > 0 && text === text.trim(), kind);
    assert.match(body, /\.$/, kind);
    assert.doesNotMatch(title + body, /[0-9{}<>$]|undefined|null/, kind + " has no inserted value or placeholder");
  }
  assert.equal(new Set(kinds.map(kind => copy[kind].title)).size, kinds.length, "each kind has its own title");
  assert.equal(new Set(kinds.map(kind => copy[kind].body)).size, kinds.length, "each kind has its own body");
}

// ---- lifecycle alerts ----

const RECORDED = "2026-12-19T10:00:00.999Z";
const unknown = { status: "unknown" } as const;
const finalized = { status: "observed", value: "finalized",
  evidence: { id: "finality-1", source: "fixture", observedAt: "2026-12-19T09:00:00.000Z" } } as const;
const creator: LaunchCreatorBinding = { synthetic: true, launchId: "launch-a", creatorId: "creator-a" };
/** One event type per alert kind, always logged with finalized evidence. */
const TYPE_FOR_KIND: Readonly<Record<LifecycleAlertKind, LifecycleEventType>> = {
  "launch-stage-recorded": "migration-started",
  "launch-graduated": "graduation-observed",
  "launch-needs-review": "failure-recorded",
};

function logged(type: LifecycleEventType): LoggedLifecycleEvent {
  const event: LifecycleEvent = {
    type, launchId: "launch-a", idempotencyKey: "key-1", synthetic: true, evidenceRefs: [],
    step: {
      stepId: "step-1", actualStage: unknown, confirmation: unknown, finality: finalized, ownership: unknown,
      amountsSpent: unknown, unusedReserves: unknown,
      receipts: { sourceDebit: unknown, inTransit: unknown, destinationSpendability: unknown }, permittedNextActions: unknown,
    },
  };
  return { id: lifecycleEventId(event), recordedAt: RECORDED, event };
}
function creatorAlert(kind: LifecycleAlertKind, recipientIds: readonly string[] = ["creator-a"]): LifecycleAlertEvent {
  const record = logged(TYPE_FOR_KIND[kind]);
  const alert = lifecycleAlertEvent(record, { synthetic: true, sourceEventId: record.id, projectId: "launch-a", recipientIds }, creator);
  assert(alert, kind);
  return alert;
}

test("every lifecycle alert kind has closed copy and one reproducible event", () => {
  assertClosedCopy(LIFECYCLE_ALERT_KINDS, LIFECYCLE_ALERT_COPY);
  const ids = LIFECYCLE_ALERT_KINDS.map(kind => {
    const alert = creatorAlert(kind);
    assert.deepEqual(alert, {
      synthetic: true, eventId: "lifecycle:" + sha(JSON.stringify([logged(TYPE_FOR_KIND[kind]).id, kind])), category: "lifecycle",
      kind, subjectId: "launch-a", recipientIds: ["creator-a"], observedAt: at("2026-12-19T10:00:00Z"),
    });
    assert(Object.isFrozen(alert) && Object.isFrozen(alert.recipientIds), kind);
    // The host's audience order, duplicates and extra people change nothing.
    for (const audience of permutations(["holder-1", "creator-a", "creator-a", "zeta"])) {
      assert.deepEqual(creatorAlert(kind, audience), alert);
    }
    return alert.eventId;
  });
  assert.equal(new Set(ids).size, LIFECYCLE_ALERT_KINDS.length);
});

test("inherited object names and near-miss lifecycle types select no alert", () => {
  const base = logged("failure-recorded").event;
  assert.equal(lifecycleAlertKind(base), "launch-needs-review");
  for (const type of ["toString", "constructor", "__proto__", "hasOwnProperty", "", "Failure-recorded", "failure-recorded ",
    "launch-needs-review", 7, null, undefined, ["failure-recorded"]]) {
    assert.equal(lifecycleAlertKind({ ...base, type } as unknown as LifecycleEvent), null, String(type));
  }
});

// ---- order-final alerts ----

const owner = { synthetic: true, requestId: "order-a", principal: "key-a", ownerId: "user-a" } as const;
const SETTLED: Readonly<Record<OrderFinalAlertKind, Partial<OrderFinalAlertSource>>> = {
  "order-finalized": { state: "landed", error: null },
  "order-reverted": { state: "failed", error: { InstructionError: [0, { Custom: 6001 }] } },
};
function settled(kind: OrderFinalAlertKind, overrides: Partial<OrderFinalAlertSource> = {}, endedAt = 1_765_000_002_999): OrderFinalAlertSource {
  const state = SETTLED[kind].state!;
  return { requestId: "order-a", principal: "key-a", state, signature: "sig-a", lastValidBlockHeight: 500n, slot: 42, error: null,
    history: [{ state: "quoted", at: 1_765_000_000_000 }, { state: "submitted", at: 1_765_000_001_000 }, { state, at: endedAt }],
    ...SETTLED[kind], ...overrides };
}
function finalAlert(kind: OrderFinalAlertKind, overrides: Partial<OrderFinalAlertSource> = {}): OrderFinalNotificationEvent {
  const alert = orderFinalEvent(settled(kind, overrides), owner);
  assert(alert, kind);
  return alert;
}
/** An O3 or O4 alert built by hand. Its date is always before the final alert. On a tie in step, the final sorts first. */
function earlier(kind: OrderNotificationEvent["kind"], step: number, subjectId = "order-a", ownerId = "user-a"): OrderNotificationEvent {
  return { synthetic: true, eventId: "orders:" + sha([kind, step, subjectId, ownerId].join("|")), category: "orders", kind, subjectId,
    recipientIds: [ownerId], observedAt: 1_764_999_000 + step, step };
}

test("every final order kind has closed copy and one reproducible event and text", () => {
  assertClosedCopy(ORDER_FINAL_ALERT_KINDS, ORDER_FINAL_ALERT_COPY);
  const ids = ORDER_FINAL_ALERT_KINDS.map(kind => {
    const alert = finalAlert(kind);
    const identity = `7:order-a${kind.length}:${kind}5:sig-a1:2`;
    assert.deepEqual(alert, { synthetic: true, eventId: "orders:" + sha(identity), category: "orders", kind, subjectId: "order-a",
      recipientIds: ["user-a"], observedAt: 1_765_000_002, step: 2 });
    assert.deepEqual(finalAlert(kind), alert);
    const text = orderAlertText(alert);
    assert.deepEqual(text, { ...ORDER_FINAL_ALERT_COPY[kind], label: ORDER_ALERT_TEST_LABEL, href: "/orders/order-a" });
    assert(Object.isFrozen(text), kind);
    assert.deepEqual(orderAlertText({ ...alert }), text);
    return alert.eventId;
  });
  assert.equal(new Set(ids).size, ORDER_FINAL_ALERT_KINDS.length);
});

test("final order events hold their slot, signature and clock bounds", () => {
  for (const kind of ORDER_FINAL_ALERT_KINDS) {
    assert.equal(finalAlert(kind, { slot: 0 }).kind, kind);
    assert.equal(finalAlert(kind, { slot: Number.MAX_SAFE_INTEGER }).kind, kind);
    assert.equal(finalAlert(kind, { signature: "s".repeat(256) }).kind, kind);
    for (const slot of [-1, 0.5, NaN, Number.MAX_SAFE_INTEGER + 1, "42", 42n, null, undefined]) {
      assert.equal(orderFinalEvent(settled(kind, { slot: slot as number }), owner), null, kind + " slot " + String(slot));
    }
    for (const signature of ["", "s".repeat(257), "sig a", "sig\n", "sig\u00e9", null]) {
      assert.equal(orderFinalEvent(settled(kind, { signature }), owner), null, kind + " signature " + JSON.stringify(signature));
    }
    // The last instant a JavaScript date can hold is accepted, and nothing after it.
    assert.equal(orderFinalEvent(settled(kind, {}, 0), owner)?.observedAt, 0);
    assert.equal(orderFinalEvent(settled(kind, {}, 8_640_000_000_000_000), owner)?.observedAt, 8_640_000_000_000);
    for (const endedAt of [-1, 0.5, 8_640_000_000_000_001]) {
      assert.equal(orderFinalEvent(settled(kind, {}, endedAt), owner), null, kind + " time " + endedAt);
    }
  }
});

test("order threads do not depend on arrival order or replays", () => {
  for (const kind of ORDER_FINAL_ALERT_KINDS) {
    const final = finalAlert(kind);
    const held = earlier("order-outcome-unknown", 0);
    const closable = earlier("order-attempt-closable", 1);
    const otherOrder = earlier("order-outcome-unknown", 9, "order-b");
    const otherOwner = earlier("order-outcome-unknown", 9, "order-a", "user-b");
    const expected = [
      { ownerId: "user-a", requestId: "order-a", current: final, superseded: [closable, held] },
      { ownerId: "user-a", requestId: "order-b", current: otherOrder, superseded: [] },
      { ownerId: "user-b", requestId: "order-a", current: otherOwner, superseded: [] },
    ];
    const orders = permutations<OrderAlertEvent>([final, held, closable, otherOrder, otherOwner]);
    assert.equal(orders.length, 120);
    for (const alerts of orders) assert.deepEqual(latestOrderAlertsWithFinal([...alerts, alerts[0], { ...alerts[2] }]), expected);
    // A later or equal step after a final outcome is conflicting input, in either arrival order.
    for (const step of [final.step, final.step + 1]) {
      for (const alerts of permutations<OrderAlertEvent>([final, earlier("order-outcome-unknown", step)])) {
        assert.throws(() => latestOrderAlertsWithFinal(alerts), /^Error: Conflicting final order outcome$/);
      }
    }
  }
  assert.deepEqual(latestOrderAlertsWithFinal([]), []);
});

test("order alert text uses the copy of its kind and refuses malformed fields", () => {
  for (const kind of ORDER_ALERT_KINDS) {
    assert.deepEqual(orderAlertText(earlier(kind, 1, "order:b")),
      { ...ORDER_ALERT_COPY[kind], label: "Devnet test. Not real funds.", href: "/orders/order%3Ab" });
  }
  const good = finalAlert("order-finalized");
  assert(orderAlertText(good));
  const forged: Record<string, unknown>[] = [
    { synthetic: false }, { category: "lifecycle" }, { kind: "launch-graduated" }, { kind: "toString" },
    { eventId: "orders:" + "a".repeat(63) }, { eventId: "orders:" + "A".repeat(64) }, { eventId: "lifecycle:" + "a".repeat(64) },
    { subjectId: "../order" }, { subjectId: "" }, { subjectId: "a".repeat(201) },
    { recipientIds: [] }, { recipientIds: ["user-a", "user-b"] }, { recipientIds: ["user/a"] }, { recipientIds: "u" },
    { observedAt: -1 }, { observedAt: 0.5 }, { step: -1 }, { step: 0.5 }, { step: "2" },
  ];
  for (const change of forged) {
    const alert = { ...good, ...change } as unknown as OrderAlertEvent;
    assert.equal(orderAlertText(alert), null, JSON.stringify(change));
    assert.throws(() => latestOrderAlertsWithFinal([alert]), /^Error: Invalid order notification event$/, JSON.stringify(change));
  }
  for (const missing of [null, undefined, "order-finalized"]) assert.equal(orderAlertText(missing as unknown as OrderAlertEvent), null);
});

// ---- engine ----

test("each category has one frozen rule and its own link", () => {
  const links: Readonly<Record<Exclude<NotificationCategory, "market-alert">, string>> = {
    launch: "/v1/views/r1/project/subject%3A1",
    lifecycle: "/v1/views/r1/lifecycle/subject%3A1",
    claims: "/v1/views/r1/claims/subject%3A1",
    social: "/v1/views/r2/profile/subject%3A1",
    support: "/v1/views/r1/support",
    moderation: "/v1/views/r2/moderation",
    "wallet-activity": "/v1/wallet-tracking",
  };
  assert.deepEqual(NOTIFICATION_RULES.map(rule => rule.category), [...NOTIFICATION_CATEGORIES]);
  assert(Object.isFrozen(NOTIFICATION_RULES) && NOTIFICATION_RULES.every(rule => Object.isFrozen(rule)));
  assert.equal(new Set(NOTIFICATION_RULES.map(rule => rule.view)).size, NOTIFICATION_CATEGORIES.length);
  for (const [category, href] of Object.entries(links) as [NotificationCategory, string][]) {
    const engine = new NotificationEngine(config, { synthetic: true, enabled: true, allows: () => true });
    engine.setPreference("user-a", optIn({ category }));
    engine.ingest(notice("event-1", { kind: category, subjectId: "subject:1" }), NOW);
    const rule = NOTIFICATION_RULES.find(candidate => candidate.category === category)!;
    assert(rule.title.trim().length > 0 && rule.body.trim().length > 0, category);
    assert.deepEqual(engine.listInbox("user-a", NOW), [{ synthetic: true, id: sha(JSON.stringify(["user-a", "event-1", "in-app"])),
      category, title: rule.title, body: rule.body, href, createdAt: NOW, acknowledgedAt: null }]);
  }
});

test("the category gate refuses unlisted names and release stays unavailable", () => {
  for (const category of NOTIFICATION_CATEGORIES) assert.equal(notificationCategoryAllows(category), true, category);
  for (const name of ["orders", "", "Launch", "launch ", "toString", "__proto__", ...LIFECYCLE_ALERT_KINDS, ...ORDER_FINAL_ALERT_KINDS,
    undefined, null, 0, ["launch"]]) {
    assert.equal(notificationCategoryAllows(name as NotificationCategory), false, String(name));
  }
  // A caller that edits one answer cannot change the next one.
  Object.assign(notificationReleaseStatus(), { state: "available", reason: "edited" });
  assert.deepEqual(notificationReleaseStatus(), { state: "unavailable", reason: "frontier-pending" });
});

test("the engine refuses lifecycle and final order alert kinds and keeps its state untouched", () => {
  const engine = new NotificationEngine(config);
  for (const category of NOTIFICATION_CATEGORIES) engine.setPreference("user-a", optIn({ category }));
  engine.ingest(notice("kept"), NOW);
  const before = engine.listInbox("user-a", NOW);
  const alerts: object[] = [...LIFECYCLE_ALERT_KINDS.map(kind => creatorAlert(kind)), ...ORDER_FINAL_ALERT_KINDS.map(kind => finalAlert(kind))];
  assert.equal(alerts.length, 5);
  for (const alert of alerts) {
    assert.throws(() => engine.ingest({ ...alert, recipientIds: ["user-a"], observedAt: NOW } as unknown as NotificationEvent, NOW + 50), EVENT_ERROR);
  }
  // The refused calls did not move the engine clock from NOW to NOW + 50.
  assert.deepEqual(engine.listInbox("user-a", NOW), before);
  assert.equal(before.length, 1);
});

test("only a stored notice opens a dedupe window", () => {
  const ids = (engine: NotificationEngine, now: number): string[] => engine.listInbox("user-a", now).map(row => row.id);
  const id = (eventId: string): string => sha(JSON.stringify(["user-a", eventId, "in-app"]));

  // An event missed for lack of a preference consumes its own replay identity, not the window.
  const optedOut = new NotificationEngine(config);
  optedOut.setPreference("user-a", optIn({ enabled: false }));
  optedOut.ingest(notice("missed"), NOW);
  optedOut.setPreference("user-a", optIn());
  optedOut.ingest(notice("missed"), NOW + 1);
  assert.deepEqual(ids(optedOut, NOW + 1), []);
  optedOut.ingest(notice("shown"), NOW + 1);
  assert.deepEqual(ids(optedOut, NOW + 1), [id("shown")]);

  // An event that is still quiet at its expiry opens no window either.
  const quiet = new NotificationEngine({ ...config, retentionSeconds: 3600 });
  quiet.setPreference("user-a", optIn({ quietHours: { timeZone: "UTC", start: "12:00", end: "13:00" } }));
  quiet.ingest(notice("expires-in-quiet"), NOW);
  quiet.ingest(notice("outlives-quiet", { observedAt: NOW + 1 }), NOW + 1);
  assert.deepEqual(ids(quiet, NOW + 3599), []);
  assert.deepEqual(ids(quiet, NOW + 3600), [id("outlives-quiet")]);

  // A window equal to the retention, the longest allowed, ends in the same second as the notice.
  const longest = new NotificationEngine({ ...config, dedupeWindowSeconds: config.retentionSeconds });
  longest.setPreference("user-a", optIn());
  longest.ingest(notice("first"), NOW);
  longest.ingest(notice("muted", { observedAt: NOW + 999 }), NOW + 999);
  assert.deepEqual(ids(longest, NOW + 999), [id("first")]);
  longest.ingest(notice("second", { observedAt: NOW + 1000 }), NOW + 1000);
  assert.deepEqual(ids(longest, NOW + 1000), [id("second")]);
});

test("the same event stream gives the same inbox and outbox, whatever the audience order", () => {
  const people = ["user-a", "user-b", "user-c"];
  const run = (audience: readonly string[]) => {
    const engine = new NotificationEngine(config);
    for (const user of people) for (const channel of ["in-app", "email", "push"] as const) engine.setPreference(user, optIn({ channel }));
    engine.ingest(notice("event-1", { recipientIds: audience }), NOW);
    engine.ingest(notice("event-1", { recipientIds: [...audience, ...audience] }), NOW + 1);
    engine.ingest(notice("event-2", { recipientIds: audience, subjectId: "project-2" }), NOW + 2);
    engine.ingest(notice("event-3", { recipientIds: audience }), NOW + 3);
    return { inbox: people.map(user => engine.listInbox(user, NOW + 3)), outbox: engine.listOutbox(NOW + 3) };
  };
  const expected = run(people);
  // Two subjects reach each person. The replay and the windowed third event add nothing.
  assert.deepEqual(expected.inbox.map(rows => rows.map(row => row.createdAt)), [[NOW + 2, NOW], [NOW + 2, NOW], [NOW + 2, NOW]]);
  assert.equal(expected.outbox.length, 12);
  for (const row of expected.outbox) {
    assert.equal(row.id, sha(JSON.stringify([row.userId, row.href.endsWith("project-2") ? "event-2" : "event-1", row.channel])));
  }
  for (const audience of permutations(people)) assert.deepEqual(run(audience), expected);
});

// ---- time and preference bounds ----

test("the engine and the time check share one upper clock bound", () => {
  assert.equal(new Date(MAX_NOTIFICATION_TIME * 1000).toISOString(), "9999-12-28T23:59:59.000Z");
  assert.equal(isNotificationTime(MAX_NOTIFICATION_TIME), true);
  assert.equal(isNotificationTime(MAX_NOTIFICATION_TIME + 1), false);
  assert.equal(isNotificationTime(String(MAX_NOTIFICATION_TIME)), false);
  const engine = new NotificationEngine(config);
  engine.setPreference("user-a", optIn());
  engine.ingest(notice("last", { observedAt: MAX_NOTIFICATION_TIME }), MAX_NOTIFICATION_TIME);
  assert.equal(engine.listInbox("user-a", MAX_NOTIFICATION_TIME).length, 1);
  assert.throws(() => engine.ingest(notice("late"), MAX_NOTIFICATION_TIME + 1), EVENT_ERROR);
  assert.throws(() => engine.ingest(notice("late", { observedAt: MAX_NOTIFICATION_TIME + 1 }), MAX_NOTIFICATION_TIME + 1), EVENT_ERROR);
  assert.throws(() => engine.listInbox("user-a", MAX_NOTIFICATION_TIME + 1), /^Error: Invalid notification clock$/);
});

test("configuration accepts exactly its bounds and returns a frozen copy", () => {
  const limits: NotificationConfig[] = [
    { synthetic: true, retentionSeconds: 1, dedupeWindowSeconds: 0, maxEntries: 1 },
    { synthetic: true, retentionSeconds: 1, dedupeWindowSeconds: 1, maxEntries: 100_000 },
    { synthetic: true, retentionSeconds: MAX_NOTIFICATION_TIME, dedupeWindowSeconds: MAX_NOTIFICATION_TIME, maxEntries: 1 },
  ];
  for (const limit of limits) {
    const kept = parseNotificationConfig(limit);
    assert.deepEqual(kept, limit);
    assert(kept !== limit && Object.isFrozen(kept));
  }
  const wrong: Record<string, unknown>[] = [
    { retentionSeconds: MAX_NOTIFICATION_TIME + 1 }, { retentionSeconds: "1000" }, { retentionSeconds: 1000n }, { retentionSeconds: NaN },
    { dedupeWindowSeconds: 1001 }, { dedupeWindowSeconds: "100" }, { dedupeWindowSeconds: 0.5 }, { dedupeWindowSeconds: undefined },
    { maxEntries: 100_001 }, { maxEntries: "1000" }, { maxEntries: null }, { synthetic: "true" }, { synthetic: 1 }, { extra: undefined },
  ];
  for (const change of wrong) {
    assert.throws(() => parseNotificationConfig({ ...config, ...change }), /^Error: Invalid synthetic notification configuration$/,
      Object.keys(change)[0] + " " + String(Object.values(change)[0]));
  }
});

test("a stored preference is canonical, and malformed civil times are refused", () => {
  const plain = parsePreference(optIn());
  assert.deepEqual(plain, { category: "claims", channel: "in-app", enabled: true, digest: "immediate" });
  const full = parsePreference(optIn({ digest: "daily", digestAt: "00:00", digestTimeZone: "Asia/Kathmandu",
    quietHours: { timeZone: "UTC", start: "23:59", end: "00:00" } }));
  for (const stored of [plain, full]) {
    assert(Object.isFrozen(stored));
    assert.deepEqual(parsePreference(stored), stored);
  }
  assert(Object.isFrozen(full.quietHours));
  // Digest times are refused without a daily digest, and are both needed with one.
  for (const extra of [{ digestAt: "08:00" }, { digestTimeZone: "UTC" }]) {
    assert.throws(() => parsePreference(optIn({ digest: "immediate", ...extra })), /^Error: Unexpected notification digest time$/);
  }
  assert.throws(() => parsePreference(optIn({ digest: "daily", digestAt: "08:00" })), /^Error: Invalid notification time zone$/);
  assert.throws(() => parsePreference(optIn({ digest: "daily", digestTimeZone: "UTC" })), /^Error: Invalid notification civil time$/);
  // Each bad time is tried in all three fields, and the scheduler refuses it as well.
  for (const time of ["24:00", "25:01", "29:59", "30:00", "99:00", "12:60", "12:99", "8:00", "08:0", "008:00", "08:000", "0800", "08.00",
    "-1:00", "08:-1", "", " 08:00", "08:00 ", "08:00\n", "08:00:00", "08:00Z", "8pm", "\u0660\u0668:00", 480, null, ["08:00"]]) {
    const bad = time as string;
    const malformed: Readonly<Record<string, Preference>> = {
      digestAt: optIn({ digest: "daily", digestAt: bad, digestTimeZone: "UTC" }),
      start: optIn({ quietHours: { timeZone: "UTC", start: bad, end: "07:00" } }),
      end: optIn({ quietHours: { timeZone: "UTC", start: "22:00", end: bad } }),
    };
    for (const [field, preference] of Object.entries(malformed)) {
      const label = field + " " + JSON.stringify(time);
      assert.throws(() => parsePreference(preference), /^Error: Invalid notification civil time$/, label);
      assert.throws(() => nextNotificationTime(preference, NOW), /^Error: Invalid notification civil time$/, label);
    }
  }
});

test("UTC schedules match plain integer arithmetic at every sampled minute", () => {
  const clock = (minute: number): string => String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
  // [digest minute or null for immediate, quiet start, quiet end], in minutes of the UTC day.
  const cases: readonly (readonly [number | null, number, number])[] = [
    [null, 1320, 420], [null, 720, 780], [null, 0, 1439], [null, 1439, 0], [450, 1320, 420], [300, 1320, 420], [1380, 1320, 420], [780, 720, 780],
  ];
  let delayed = 0;
  for (const [digest, start, end] of cases) {
    const preference = optIn({ quietHours: { timeZone: "UTC", start: clock(start), end: clock(end) },
      ...(digest === null ? {} : { digest: "daily", digestAt: clock(digest), digestTimeZone: "UTC" }) });
    // A step of 1801 seconds visits all parts of the minute as well as of the day.
    for (let now = NOW; now < NOW + 2 * DAY; now += 1801) {
      let due = digest === null ? now : now + (digest * 60 - now % DAY + DAY) % DAY;
      const sinceStart = (due % DAY - start * 60 + DAY) % DAY;
      const length = ((end - start + 1440) % 1440) * 60;
      if (sinceStart < length) due += length - sinceStart;
      const actual = nextNotificationTime(preference, now);
      assert.equal(actual, due, [digest, start, end, now].join(" "));
      if (digest === null) assert.equal(nextNotificationTime(preference, actual), actual, "an eligible instant stays eligible");
      if (actual > now) delayed += 1;
    }
  }
  assert(delayed > 0);
});

test("digests keep civil time in a quarter-hour zone and over a civil day that never happened", () => {
  const kathmandu = optIn({ digest: "daily", digestAt: "08:00", digestTimeZone: "Asia/Kathmandu" });
  assert.equal(nextNotificationTime(kathmandu, at("2026-07-01T02:15:00Z")), at("2026-07-01T02:15:00Z"));
  assert.equal(nextNotificationTime(kathmandu, at("2026-07-01T02:15:01Z")), at("2026-07-02T02:15:00Z"));
  // Samoa moved over the date line and skipped 30 December 2011, from UTC-10 to UTC+14.
  const apia = optIn({ digest: "daily", digestAt: "09:00", digestTimeZone: "Pacific/Apia" });
  assert.equal(nextNotificationTime(apia, at("2011-12-29T19:00:00Z")), at("2011-12-29T19:00:00Z"));
  assert.equal(nextNotificationTime(apia, at("2011-12-29T19:00:01Z")), at("2011-12-30T19:00:00Z"));
});

test("the clock bound limits the input, while a schedule may end just past it", () => {
  const midnight = optIn({ digest: "daily", digestAt: "00:00", digestTimeZone: "UTC" });
  const quiet = optIn({ quietHours: { timeZone: "UTC", start: "22:00", end: "07:00" } });
  // Current behaviour: the result is not checked against the bound. Such a notice can never be read.
  assert.equal(nextNotificationTime(midnight, MAX_NOTIFICATION_TIME), MAX_NOTIFICATION_TIME + 1);
  assert.equal(nextNotificationTime(quiet, MAX_NOTIFICATION_TIME), MAX_NOTIFICATION_TIME + 1 + 7 * 3600);
  assert.equal(nextNotificationTime(midnight, 0), 0);
  assert.equal(nextNotificationTime(midnight, 1), DAY);
  assert.equal(nextNotificationTime(quiet, 0), 7 * 3600);
  for (const preference of [midnight, quiet]) {
    for (const clock of [MAX_NOTIFICATION_TIME + 1, -1, 0.5, "0"]) {
      assert.throws(() => nextNotificationTime(preference, clock as number), /^Error: Invalid notification clock$/, String(clock));
    }
    assert.throws(() => nextNotificationTime({ ...preference, enabled: false }, 0), /^Error: Disabled notification preference$/);
  }
});
