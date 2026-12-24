import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { MarketAlertService, type MarketAlertFire, type MarketAlertObservation, type MarketAlertRuleInput } from "@bark/alerts";
import {
  NotificationEngine, type ExternalChannel, type NotificationChannel, type NotificationConfig, type NotificationEvent, type Preference,
} from "../src/index.js";

// A dedupe window belongs to the notice that opened it. If nobody saw that notice and it is withdrawn, the window goes too.
// Offline and synthetic. Every instant, ID and record is a fixed literal.
const NOW = 1_782_907_200; // 2026-07-01T12:00:00Z
const HOUR = 3600;
const config: NotificationConfig = { synthetic: true, retentionSeconds: 4 * HOUR, dedupeWindowSeconds: 2 * HOUR, maxEntries: 1000 };
const EXTERNAL: readonly ExternalChannel[] = ["email", "push", "webhook"];

const notice = (eventId: string, observedAt: number, overrides: Partial<NotificationEvent> = {}): NotificationEvent =>
  ({ synthetic: true, eventId, kind: "claims", subjectId: "project-1", recipientIds: ["user-a"], observedAt, ...overrides });
const optIn = (overrides: Partial<Preference> = {}): Preference =>
  ({ category: "claims", channel: "in-app", enabled: true, ...overrides });
/** Quiet from 12:00 to 13:00 UTC. A notice taken at NOW falls due at NOW + HOUR. */
const quietHours = { timeZone: "UTC", start: "12:00", end: "13:00" } as const;
const digest = { digest: "daily", digestAt: "13:00", digestTimeZone: "UTC" } as const;

const rowId = (eventId: string, channel: NotificationChannel = "in-app", userId = "user-a"): string =>
  createHash("sha256").update(JSON.stringify([userId, eventId, channel])).digest("hex");
const inboxIds = (engine: NotificationEngine, now: number, userId = "user-a"): string[] =>
  engine.listInbox(userId, now).map(row => row.id);
const outboxIds = (engine: NotificationEngine, now: number): string[] => engine.listOutbox(now).map(row => row.id);
function turnOffAndOn(engine: NotificationEngine, preference: Preference, userId = "user-a"): void {
  engine.setPreference(userId, { category: preference.category, channel: preference.channel, enabled: false });
  engine.setPreference(userId, preference);
}

test("a waiting notice cancelled by opt-out frees the next event", () => {
  for (const [name, waiting] of [["quiet hours", optIn({ quietHours })], ["daily digest", optIn(digest)]] as const) {
    const engine = new NotificationEngine(config);
    engine.setPreference("user-a", waiting);
    engine.ingest(notice("cancelled", NOW), NOW);
    // Control: the waiting notice still mutes a second event.
    engine.ingest(notice("muted", NOW + 1), NOW + 1);
    turnOffAndOn(engine, waiting);
    engine.ingest(notice("next", NOW + 2), NOW + 2);
    // The new notice opens a window of its own.
    engine.ingest(notice("muted-again", NOW + 3), NOW + 3);
    assert.deepEqual(inboxIds(engine, NOW + HOUR - 1), [], name);
    assert.deepEqual(inboxIds(engine, NOW + HOUR), [rowId("next")], name);
  }
});

test("an external intent cancelled by opt-out frees the next event", () => {
  for (const channel of EXTERNAL) {
    // An external intent is never sent, so it is unseen even at or after its notBefore. The digest is cancelled before its slot.
    for (const [preference, at] of [[optIn({ channel }), NOW + HOUR], [optIn({ channel, quietHours }), NOW + HOUR],
      [optIn({ channel, ...digest }), NOW + 10]] as const) {
      const engine = new NotificationEngine(config);
      engine.setPreference("user-a", preference);
      engine.ingest(notice("cancelled", NOW), NOW);
      engine.ingest(notice("muted", at), at);
      assert.deepEqual(outboxIds(engine, at), [rowId("cancelled", channel)], channel);
      turnOffAndOn(engine, preference);
      assert.deepEqual(outboxIds(engine, at), [], channel);
      engine.ingest(notice("next", at + 1), at + 1);
      engine.ingest(notice("muted-again", at + 2), at + 2);
      assert.deepEqual(outboxIds(engine, at + 2), [rowId("next", channel)], channel);
    }
  }
});

test("a visible notice keeps muting duplicates after off and on", () => {
  // Visible at once, read or unread.
  for (const acknowledge of [false, true]) {
    const engine = new NotificationEngine(config);
    engine.setPreference("user-a", optIn());
    engine.ingest(notice("seen", NOW), NOW);
    if (acknowledge) assert.equal(engine.ackInbox("user-a", rowId("seen"), NOW)?.acknowledgedAt, NOW);
    turnOffAndOn(engine, optIn());
    engine.ingest(notice("duplicate", NOW + 2 * HOUR - 1), NOW + 2 * HOUR - 1);
    assert.deepEqual(inboxIds(engine, NOW + 2 * HOUR - 1), [rowId("seen")]);
    // The window still ends when it always did.
    engine.ingest(notice("later", NOW + 2 * HOUR), NOW + 2 * HOUR);
    assert.deepEqual(inboxIds(engine, NOW + 2 * HOUR), [rowId("later"), rowId("seen")]);
  }
  // Under quiet hours: unseen before the due second, visible after.
  for (const [readAt, expected] of [[NOW + HOUR - 1, ["next"]], [NOW + HOUR, ["cancelled"]]] as const) {
    const engine = new NotificationEngine(config);
    engine.setPreference("user-a", optIn({ quietHours }));
    engine.ingest(notice("cancelled", NOW), NOW);
    engine.prune(readAt);
    turnOffAndOn(engine, optIn());
    engine.ingest(notice("next", readAt), readAt);
    assert.deepEqual(inboxIds(engine, NOW + HOUR), expected.map(eventId => rowId(eventId)));
  }
});

test("opt-out never reopens an event id, cancelled or muted", () => {
  const engine = new NotificationEngine(config);
  for (const channel of ["in-app", "email"] as const) engine.setPreference("user-a", optIn({ channel, quietHours }));
  engine.ingest(notice("cancelled", NOW), NOW);
  engine.ingest(notice("muted", NOW + 1), NOW + 1);
  for (const channel of ["in-app", "email"] as const) turnOffAndOn(engine, optIn({ channel }));
  for (const replay of [notice("cancelled", NOW), notice("muted", NOW + 1)]) engine.ingest(replay, NOW + 2);
  assert.deepEqual(outboxIds(engine, NOW + 2), []);
  assert.deepEqual(inboxIds(engine, NOW + HOUR), []);
  // The refused replays opened no window either.
  engine.ingest(notice("next", NOW + HOUR), NOW + HOUR);
  assert.deepEqual(inboxIds(engine, NOW + HOUR), [rowId("next")]);
  assert.deepEqual(outboxIds(engine, NOW + HOUR), [rowId("next", "email")]);
});

test("an old waiting notice cannot close a newer window", () => {
  const short: NotificationConfig = { ...config, dedupeWindowSeconds: 100 };
  const inbox = new NotificationEngine(short);
  inbox.setPreference("user-a", optIn({ quietHours }));
  inbox.ingest(notice("old", NOW), NOW);
  // The old window ends at NOW + 100 while its notice still waits. The next notice is visible and owns a new window.
  inbox.setPreference("user-a", optIn());
  inbox.ingest(notice("newer", NOW + 100), NOW + 100);
  assert.deepEqual(inboxIds(inbox, NOW + 100), [rowId("newer")]);
  turnOffAndOn(inbox, optIn());
  inbox.ingest(notice("duplicate", NOW + 199), NOW + 199);
  assert.deepEqual(inboxIds(inbox, NOW + 199), [rowId("newer")]);
  inbox.ingest(notice("after", NOW + 200), NOW + 200);
  assert.deepEqual(inboxIds(inbox, NOW + HOUR), [rowId("after"), rowId("newer")]);

  // The newer email intent expires first and leaves its window behind.
  const outbox = new NotificationEngine(short);
  outbox.setPreference("user-a", optIn({ channel: "email" }));
  outbox.ingest(notice("old", NOW), NOW);
  outbox.ingest(notice("newer", NOW + 150 - short.retentionSeconds), NOW + 100);
  assert.deepEqual(outboxIds(outbox, NOW + 149).sort(), [rowId("old", "email"), rowId("newer", "email")].sort());
  assert.deepEqual(outboxIds(outbox, NOW + 150), [rowId("old", "email")]);
  turnOffAndOn(outbox, optIn({ channel: "email" }));
  outbox.ingest(notice("duplicate", NOW + 199), NOW + 199);
  assert.deepEqual(outboxIds(outbox, NOW + 199), []);
  outbox.ingest(notice("after", NOW + 200), NOW + 200);
  assert.deepEqual(outboxIds(outbox, NOW + 200), [rowId("after", "email")]);
});

test("opt-out leaves every other user, category, subject and channel alone", () => {
  const engine = new NotificationEngine(config);
  const everyone = ["user-a", "user-b"];
  engine.setPreference("user-a", optIn());
  // This subject is visible to user-a before quiet hours start.
  engine.ingest(notice("visible", NOW, { subjectId: "project-2" }), NOW);
  for (const user of everyone) {
    for (const category of ["claims", "support"] as const) {
      for (const channel of ["in-app", "email"] as const) engine.setPreference(user, optIn({ category, channel, quietHours }));
    }
  }
  engine.ingest(notice("claims-1", NOW, { recipientIds: everyone }), NOW);
  engine.ingest(notice("support-1", NOW, { recipientIds: everyone, kind: "support" }), NOW);
  turnOffAndOn(engine, optIn({ quietHours }));
  engine.ingest(notice("claims-2", NOW + 1, { recipientIds: everyone }), NOW + 1);
  engine.ingest(notice("support-2", NOW + 1, { recipientIds: everyone, kind: "support" }), NOW + 1);
  engine.ingest(notice("visible-2", NOW + 1, { subjectId: "project-2" }), NOW + 1);
  // Only user-a's own in-app claims notice about project-1 was replaced.
  assert.deepEqual(new Set(inboxIds(engine, NOW + HOUR)), new Set([rowId("visible"), rowId("claims-2"), rowId("support-1")]));
  assert.deepEqual(new Set(inboxIds(engine, NOW + HOUR, "user-b")),
    new Set([rowId("claims-1", "in-app", "user-b"), rowId("support-1", "in-app", "user-b")]));
  // Email had no window for project-2, so that event is delivered.
  assert.deepEqual(new Set(outboxIds(engine, NOW + HOUR)), new Set([rowId("visible-2", "email"),
    ...everyone.flatMap(user => [rowId("claims-1", "email", user), rowId("support-1", "email", user)])]));
});

test("a preference edit that stays on closes no window", () => {
  const engine = new NotificationEngine(config);
  for (const channel of ["in-app", "email"] as const) {
    engine.setPreference("user-a", optIn({ channel, quietHours }));
    engine.ingest(notice("waiting-" + channel, NOW), NOW);
    engine.setPreference("user-a", optIn({ channel }));
  }
  engine.ingest(notice("muted", NOW + 1), NOW + 1);
  assert.deepEqual(inboxIds(engine, NOW + 1), []);
  assert.deepEqual(inboxIds(engine, NOW + HOUR), [rowId("waiting-in-app")]);
  assert.deepEqual(outboxIds(engine, NOW + HOUR), [rowId("waiting-email", "email")]);
});

test("without a dedupe window opt-out only cancels", () => {
  const engine = new NotificationEngine({ ...config, dedupeWindowSeconds: 0 });
  for (const channel of ["in-app", "email"] as const) engine.setPreference("user-a", optIn({ channel, quietHours }));
  engine.ingest(notice("first", NOW), NOW);
  engine.ingest(notice("second", NOW + 1), NOW + 1);
  assert.equal(engine.listOutbox(NOW + 1).length, 2);
  for (const channel of ["in-app", "email"] as const) turnOffAndOn(engine, optIn({ channel, quietHours }));
  engine.ingest(notice("first", NOW), NOW + 2);
  for (const eventId of ["third", "fourth"]) engine.ingest(notice(eventId, NOW + 2), NOW + 2);
  assert.deepEqual(new Set(inboxIds(engine, NOW + HOUR)), new Set([rowId("third"), rowId("fourth")]));
  assert.deepEqual(new Set(outboxIds(engine, NOW + HOUR)), new Set([rowId("third", "email"), rowId("fourth", "email")]));
});

test("window bookkeeping never reaches a listed row", () => {
  const engine = new NotificationEngine(config);
  for (const channel of ["in-app", "email"] as const) engine.setPreference("user-a", optIn({ channel }));
  engine.ingest(notice("event-1", NOW), NOW);
  const common = ["acknowledgedAt", "body", "category", "createdAt", "href", "id", "synthetic", "title"];
  const [item] = engine.listInbox("user-a", NOW);
  assert.deepEqual(Object.keys(item).sort(), common);
  assert.deepEqual(Object.keys(engine.ackInbox("user-a", item.id, NOW)!).sort(), common);
  const [message] = engine.listOutbox(NOW);
  assert.deepEqual(Object.keys(message).sort(),
    ["body", "category", "channel", "createdAt", "href", "id", "notBefore", "state", "synthetic", "title", "userId"]);
});

test("a refused insertion opens no window", () => {
  // Two entries per map. The second recipient makes the event too large, so neither person gets it.
  const engine = new NotificationEngine({ ...config, maxEntries: 2 });
  engine.setPreference("user-a", optIn({ quietHours }));
  engine.setPreference("user-b", optIn({ quietHours }));
  engine.ingest(notice("cancelled", NOW), NOW);
  turnOffAndOn(engine, optIn({ quietHours }));
  assert.throws(() => engine.ingest(notice("too-large", NOW + 1, { recipientIds: ["user-a", "user-b"] }), NOW + 1),
    /^Error: Synthetic notification capacity reached$/);
  engine.ingest(notice("next", NOW + 2), NOW + 2);
  assert.deepEqual(inboxIds(engine, NOW + HOUR), [rowId("next")]);
  assert.deepEqual(inboxIds(engine, NOW + HOUR, "user-b"), []);
});

test("lost wallet access frees the window of an unseen notice only", () => {
  const wallet = (eventId: string, observedAt: number) => notice(eventId, observedAt, { kind: "wallet-activity", subjectId: "record-1" });
  /** One quiet-hours wallet notice. Access is gone at lostAt and then returns. A new event follows one second later. */
  const run = (readAt: readonly number[], lostAt: number, first = wallet("first", NOW)): string[] => {
    let allowed = true;
    const engine = new NotificationEngine(config, { synthetic: true, enabled: true, allows: () => allowed });
    engine.setPreference("user-a", optIn({ category: "wallet-activity", quietHours }));
    engine.ingest(first, NOW);
    for (const now of readAt) engine.prune(now);
    allowed = false;
    assert.deepEqual(engine.listInbox("user-a", lostAt), []);
    allowed = true;
    engine.ingest(wallet("next", lostAt + 1), lostAt + 1);
    return inboxIds(engine, NOW + HOUR + 2);
  };
  // Withdrawn while it waits.
  assert.deepEqual(run([], NOW + 10), [rowId("next")]);
  // Due between two clock steps, but withdrawn by the first step that could have shown it.
  assert.deepEqual(run([NOW + HOUR - 1], NOW + HOUR), [rowId("next")]);
  // Visible for one clock step before access was lost.
  assert.deepEqual(run([NOW + HOUR], NOW + HOUR), []);
  // Expired in the same step: expiry decides and keeps the window.
  assert.deepEqual(run([], NOW + HOUR + 1, wallet("first", NOW + HOUR + 1 - config.retentionSeconds)), []);
});

test("an expired unseen notice keeps its window until the window ends", () => {
  const engine = new NotificationEngine(config);
  for (const channel of ["in-app", "email"] as const) engine.setPreference("user-a", optIn({ channel, quietHours }));
  // The source event is old. Both rows expire one second after they fall due. The window ends much later.
  const expiresAt = NOW + HOUR + 1;
  engine.ingest(notice("old", expiresAt - config.retentionSeconds), NOW);
  assert.equal(engine.listOutbox(NOW).length, 1);
  engine.ingest(notice("muted", expiresAt), expiresAt);
  assert.deepEqual([...inboxIds(engine, expiresAt), ...outboxIds(engine, expiresAt)], []);
  engine.ingest(notice("after", NOW + 2 * HOUR), NOW + 2 * HOUR);
  assert.deepEqual(inboxIds(engine, NOW + 2 * HOUR), [rowId("after")]);
  assert.deepEqual(outboxIds(engine, NOW + 2 * HOUR), [rowId("after", "email")]);
});

// ---- market alerts ----

const asset = { chain: "synthetic-chain", address: "synthetic-token" };
const marketRule: MarketAlertRuleInput = { asset, metric: "price", intervalSeconds: 60, unit: "quote:synthetic-quote-per-base-unit",
  sourceId: "market-candles-finalized", cooldownSeconds: 0, condition: { kind: "above", threshold: "10" } };
const observation = (closedAt: number, numerator: string): MarketAlertObservation => ({
  synthetic: true, asset, metric: "price", unit: marketRule.unit, sourceId: marketRule.sourceId, intervalSeconds: 60, closedAt,
  value: { numerator, denominator: "1" },
  sourceHref: `/v1/market/synthetic-token/candles?chain=synthetic-chain&interval=1m&commitment=finalized&from=${closedAt - 60}&to=${closedAt}`,
});
/** The alert service keeps the newest 128 firings of a rule. Firing n (from 1) is observed at 120 * n seconds. */
const RETAINED = 128;
function marketSource(): { readonly source: MarketAlertService; readonly nextFire: () => MarketAlertFire } {
  const source = new MarketAlertService({ synthetic: true });
  source.create("user-a", { assets: [asset], rules: [marketRule] });
  let fired = 0;
  return { source, nextFire: () => {
    const at = 120 * ++fired;
    source.ingest(observation(at - 60, "9"), at - 60);
    const [fire] = source.ingest(observation(at, "11"), at);
    assert.equal(fire?.observedAt, at);
    return fire;
  } };
}

test("a dropped market firing frees the window of unseen notices only", () => {
  const day: NotificationConfig = { ...config, retentionSeconds: 24 * HOUR, dedupeWindowSeconds: 24 * HOUR };
  const visibleAt = 6 * HOUR;
  for (const waiting of [true, false]) {
    const { source, nextFire } = marketSource();
    const engine = new NotificationEngine(day, undefined, source);
    const hours = waiting ? { quietHours: { timeZone: "UTC", start: "00:00", end: "06:00" } } : {};
    for (const channel of ["in-app", "email"] as const) engine.setPreference("user-a", optIn({ category: "market-alert", channel, ...hours }));
    const first = nextFire();
    engine.ingestMarketAlert(first, first.observedAt);
    let fire = first;
    while (source.allowsFire(first)) {
      // Control: later firings stay muted while the first one is retained.
      engine.ingestMarketAlert(fire, fire.observedAt);
      assert.deepEqual(outboxIds(engine, fire.observedAt), [rowId(first.eventId, "email")]);
      fire = nextFire();
    }
    assert.equal(fire.observedAt, 120 * (RETAINED + 1));
    engine.ingestMarketAlert(fire, fire.observedAt);
    // The visible in-app notice is withdrawn too. The user saw it, so its window stays.
    assert.deepEqual(inboxIds(engine, visibleAt), waiting ? [rowId(fire.eventId)] : []);
    // The email intent was never sent in either case.
    assert.deepEqual(outboxIds(engine, visibleAt), [rowId(fire.eventId, "email")]);
  }
});

test("a market webhook receipt always keeps its window", () => {
  const day: NotificationConfig = { ...config, retentionSeconds: 24 * HOUR, dedupeWindowSeconds: 24 * HOUR };
  const webhook = optIn({ category: "market-alert", channel: "webhook" });
  for (const optOut of [true, false]) {
    const { source, nextFire } = marketSource();
    const engine = new NotificationEngine(day, undefined, source);
    const admitted = (fire: MarketAlertFire, now: number): boolean =>
      engine.marketWebhookOccurrence(fire.ownerId, fire.ruleId, fire.observedAt, fire.eventId, now) !== null;
    engine.setPreference("user-a", webhook);
    const first = nextFire();
    engine.ingestMarketAlert(first, first.observedAt);
    assert.equal(admitted(first, first.observedAt), true);
    if (optOut) turnOffAndOn(engine, webhook);
    assert.equal(admitted(first, first.observedAt), !optOut);
    let fire = first;
    while (source.allowsFire(first)) {
      fire = nextFire();
      engine.ingestMarketAlert(fire, fire.observedAt);
      assert.equal(admitted(fire, fire.observedAt), false);
    }
    assert.equal(fire.observedAt, 120 * (RETAINED + 1));
    assert.equal(admitted(first, fire.observedAt), false);
    assert.deepEqual(engine.listOutbox(fire.observedAt), []);
  }
});
