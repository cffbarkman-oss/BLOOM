import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS, NOTIFICATION_RULES, NotificationEngine,
  nextNotificationTime, notificationReleaseStatus, parseNotificationConfig, parsePreference,
  type NotificationConfig, type NotificationEvent, type Preference,
} from "../src/index.js";
const config: NotificationConfig = { synthetic: true, retentionSeconds: 604800, dedupeWindowSeconds: 300, maxEntries: 10000 };
function time(iso: string): number { return Date.parse(iso) / 1000; }
const now = time("2026-07-01T12:00:00Z");
function event(eventId: string, overrides: Partial<NotificationEvent> = {}): NotificationEvent {
  return { synthetic: true, eventId, observedAt: now, kind: "launch", subjectId: "project-1", recipientIds: ["user-a"], ...overrides };
}
function preference(overrides: Partial<Preference> = {}): Preference {
  return { category: "launch", channel: "in-app", enabled: true, ...overrides };
}

// Actual checked synthetic configuration, no implicit loading or live default.
test("explicit synthetic retention, dedupe and memory bounds come from local config", () => {
  const raw = JSON.parse(readFileSync(new URL("../../../../config/notifications.synthetic.json", import.meta.url), "utf8"));
  assert.deepEqual(parseNotificationConfig(raw), config);
  for (const invalid of [undefined, {}, { ...config, synthetic: false }, { ...config, retentionSeconds: 0 },
    { ...config, dedupeWindowSeconds: -1 }, { ...config, dedupeWindowSeconds: config.retentionSeconds + 1 },
    { ...config, maxEntries: 0 }, { ...config, maxEntries: 100001 }, { ...config, maxEntries: Infinity },
    { ...config, retentionSeconds: 1.5 }, { ...config, enableDelivery: true }]) {
    assert.throws(() => parseNotificationConfig(invalid), /Invalid synthetic notification configuration/);
  }
});

test("preference matrix isolates all categories, channels and recipients", () => {
  const store = new NotificationEngine(config);
  for (const [i, category] of NOTIFICATION_CATEGORIES.entries()) {
    for (const [j, channel] of NOTIFICATION_CHANNELS.entries()) {
      store.setPreference("user-a", { category, channel, enabled: (i + j) % 2 === 0 });
      store.setPreference("user-b", { category, channel, enabled: (i + j) % 2 !== 0 });
    }
    store.ingest(event(`event-${category}`, { kind: category, recipientIds: ["user-a", "user-b", "user-c"] }), now);
  }
  for (const [i, category] of NOTIFICATION_CATEGORIES.entries()) {
    for (const [j, channel] of NOTIFICATION_CHANNELS.entries()) {
      const optedIn = (i + j) % 2 === 0 ? "user-a" : "user-b";
      const optedOut = optedIn === "user-a" ? "user-b" : "user-a";
      if (category === "wallet-activity" || category === "market-alert") {
        // Saved consent alone cannot enable the conditional category.
        assert.equal(store.listInbox(optedIn, now).filter(row => row.category === category).length, 0);
        assert.equal(store.listInbox(optedOut, now).filter(row => row.category === category).length, 0);
        assert.equal(store.listOutbox(now).filter(row => row.category === category && row.channel === channel).length, 0);
        continue;
      }
      if (channel === "in-app") {
        assert.equal(store.listInbox(optedIn, now).filter(row => row.category === category).length, 1);
        assert.equal(store.listInbox(optedOut, now).filter(row => row.category === category).length, 0);
      } else {
        const rows = store.listOutbox(now).filter(row => row.category === category && row.channel === channel);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].userId, optedIn);
        assert.equal(rows[0].state, "disabled");
      }
    }
  }
  assert.deepEqual(store.listInbox("user-c", now), []);
  assert.equal(store.listOutbox(now).length, 18);
});

test("absent preferences and live release stay denied; later opt-in cannot resurrect replayed event", () => {
  const store = new NotificationEngine(config);
  store.ingest(event("event-1"), now);
  assert.deepEqual(store.listInbox("user-a", now), []);
  assert.deepEqual(store.listOutbox(now), []);
  store.setPreference("user-a", preference());
  store.ingest(event("event-1"), now + 1);
  assert.deepEqual(store.listInbox("user-a", now + 1), []);
  assert.deepEqual(notificationReleaseStatus(), { state: "unavailable", reason: "frontier-pending" });
});

test("preference parser fails closed on invalid category, channel, time, zone or digest", () => {
  for (const invalid of [null, {}, { ...preference(), category: "wallet" }, { ...preference(), channel: "sms" },
    { ...preference(), enabled: "true" }, { ...preference(), quietHours: { timeZone: "Mars/Test", start: "01:00", end: "03:00" } },
    { ...preference(), quietHours: { timeZone: "UTC", start: "24:00", end: "03:00" } },
    { ...preference(), quietHours: { timeZone: "UTC", start: "01:00", end: "01:00" } },
    { ...preference(), digest: "daily" }, { ...preference(), digest: "hourly" }, { ...preference(), digestAt: "10:00" }]) {
    assert.throws(() => parsePreference(invalid));
  }
});

test("quiet hours respect start-inclusive and end-exclusive same-day and overnight windows", () => {
  const sameDay = preference({ quietHours: { timeZone: "UTC", start: "12:00", end: "13:00" } });
  assert.equal(nextNotificationTime(sameDay, now - 1), now - 1);
  assert.equal(nextNotificationTime(sameDay, now), now + 3600);
  assert.equal(nextNotificationTime(sameDay, now + 3600), now + 3600);
  const night = preference({ quietHours: { timeZone: "UTC", start: "22:00", end: "07:00" } });
  assert.equal(nextNotificationTime(night, time("2026-07-01T23:00:00Z")), time("2026-07-02T07:00:00Z"));
  assert.equal(nextNotificationTime(night, time("2026-07-02T03:00:00Z")), time("2026-07-02T07:00:00Z"));
});

test("quiet hours across spring-forward gap defer to first valid minute after missing civil end", () => {
  const p = preference({ quietHours: { timeZone: "Europe/Stockholm", start: "22:00", end: "02:30" } });
  assert.equal(nextNotificationTime(p, time("2026-03-29T00:00:00Z")), time("2026-03-29T01:00:00Z"));
  assert.equal(nextNotificationTime(p, time("2026-03-29T01:00:00Z")), time("2026-03-29T01:00:00Z"));
});

test("quiet hours across fall-back overlap remain continuous through last repeated end", () => {
  const p = preference({ quietHours: { timeZone: "Europe/Stockholm", start: "02:30", end: "03:00" } });
  for (const instant of ["2026-10-25T00:45:00Z", "2026-10-25T01:10:00Z", "2026-10-25T01:45:00Z"]) {
    assert.equal(nextNotificationTime(p, time(instant)), time("2026-10-25T02:00:00Z"));
  }
  const repeatedEnd = preference({ quietHours: { timeZone: "Europe/Stockholm", start: "01:00", end: "02:30" } });
  assert.equal(nextNotificationTime(repeatedEnd, time("2026-10-25T00:40:00Z")), time("2026-10-25T01:30:00Z"));
  assert.equal(nextNotificationTime(repeatedEnd, time("2026-10-25T01:30:00Z")), time("2026-10-25T01:30:00Z"));
});

test("daily digest has one slot on overlap day and a valid replacement on spring-forward day", () => {
  const p = preference({ digest: "daily", digestAt: "02:30", digestTimeZone: "Europe/Stockholm" });
  assert.equal(nextNotificationTime(p, time("2026-03-29T00:00:00Z")), time("2026-03-29T01:00:00Z"));
  assert.equal(nextNotificationTime(p, time("2026-10-25T00:10:00Z")), time("2026-10-25T00:30:00Z"));
  assert.equal(nextNotificationTime(p, time("2026-10-25T00:30:00Z")), time("2026-10-25T00:30:00Z"));
  assert.equal(nextNotificationTime(p, time("2026-10-25T01:10:00Z")), time("2026-10-26T01:30:00Z"));
});

test("quiet hours delay a digest slot without losing individually linked inbox entries", () => {
  const store = new NotificationEngine({ ...config, dedupeWindowSeconds: 0 });
  const p = preference({ digest: "daily", digestAt: "13:00", digestTimeZone: "UTC",
    quietHours: { timeZone: "UTC", start: "12:30", end: "14:00" } });
  store.setPreference("user-a", p);
  store.setPreference("user-a", { ...p, channel: "email" });
  store.ingest(event("event-1"), now);
  store.ingest(event("event-2", { subjectId: "project-2", observedAt: now + 1 }), now + 1);
  const outbox = store.listOutbox(now + 1);
  assert.equal(outbox.length, 2);
  assert(outbox.every(row => row.notBefore === now + 7200 && row.state === "disabled"));
  assert.deepEqual(store.listInbox("user-a", now + 7199), []);
  assert.deepEqual(new Set(store.listInbox("user-a", now + 7200).map(row => row.href)),
    new Set(["/v1/views/r1/project/project-1", "/v1/views/r1/project/project-2"]));
});

test("window dedupe uses configured boundary and the suppressed event remains replay-idempotent", () => {
  const store = new NotificationEngine(config);
  store.setPreference("user-a", preference());
  store.ingest(event("event-1"), now);
  store.ingest(event("event-2", { observedAt: now + 299 }), now + 299);
  assert.equal(store.listInbox("user-a", now + 299).length, 1);
  store.ingest(event("event-2", { observedAt: now + 299 }), now + 300);
  assert.equal(store.listInbox("user-a", now + 300).length, 1);
  store.ingest(event("event-3", { observedAt: now + 300 }), now + 300);
  assert.equal(store.listInbox("user-a", now + 300).length, 2);
});

test("dedupe isolation covers user, category, channel and subject", () => {
  const store = new NotificationEngine(config);
  for (const user of ["user-a", "user-b"]) store.setPreference(user, preference());
  store.setPreference("user-a", preference({ category: "lifecycle" }));
  store.ingest(event("event-1"), now);
  store.setPreference("user-a", preference({ channel: "push" }));
  store.ingest(event("event-2", { recipientIds: ["user-a", "user-b"], observedAt: now + 1 }), now + 1);
  store.ingest(event("event-3", { kind: "lifecycle", observedAt: now + 2 }), now + 2);
  store.ingest(event("event-4", { subjectId: "project-2", observedAt: now + 3 }), now + 3);
  assert.equal(store.listInbox("user-a", now + 3).length, 3);
  assert.equal(store.listInbox("user-b", now + 3).length, 1);
  assert.equal(store.listOutbox(now + 3).length, 2);
});

test("replay identity is per event and recipient, even for split audiences; conflicting identity fails closed", () => {
  const store = new NotificationEngine({ ...config, dedupeWindowSeconds: 0 });
  for (const user of ["user-a", "user-b"]) store.setPreference(user, preference());
  store.ingest(event("event-1", { recipientIds: ["user-a", "user-a"] }), now);
  store.ingest(event("event-1", { recipientIds: ["user-b", "user-a"] }), now + 1);
  assert.equal(store.listInbox("user-a", now + 1).length, 1);
  assert.equal(store.listInbox("user-b", now + 1).length, 1);
  assert.notEqual(store.listInbox("user-a", now + 1)[0].id, store.listInbox("user-b", now + 1)[0].id);
  assert.throws(() => store.ingest(event("event-1", { kind: "claims" }), now + 1), /Conflicting notification event identity/);
  assert.throws(() => store.ingest(event("event-1", { subjectId: "project-2" }), now + 1), /Conflicting notification event identity/);
  assert.throws(() => store.ingest(event("event-1", { observedAt: now + 1 }), now + 1), /Conflicting notification event identity/);
});

test("fixed status-only content never consumes amount, post body or arbitrary href", () => {
  const store = new NotificationEngine(config, { synthetic: true, enabled: true, allows: () => true });
  for (const category of NOTIFICATION_CATEGORIES) store.setPreference("user-a", preference({ category }));
  for (const kind of NOTIFICATION_CATEGORIES) {
    const untrusted = { ...event(`event-${kind}`, { kind, subjectId: "project:1" }), amount: 123456n, body: "raw body", href: "arbitrary" };
    store.ingest(untrusted, now);
  }
  const rows = store.listInbox("user-a", now);
  assert.equal(rows.length, NOTIFICATION_RULES.filter(rule => rule.category !== "market-alert").length);
  assert(!rows.some(row => row.category === "market-alert"), "unbound market notices are not generic event text");
  for (const row of rows) {
    const rule = NOTIFICATION_RULES.find(rule => rule.category === row.category)!;
    assert.equal(row.title, rule.title);
    assert.equal(row.body, rule.body);
    assert(!JSON.stringify(row).includes("123456"));
    assert(!JSON.stringify(row).includes("raw body"));
    assert(!JSON.stringify(row).includes("arbitrary"));
  }
  const claims = rows.find(row => row.category === "claims")!;
  assert.equal(claims.body, "Claims status changed.");
  assert.equal(claims.href, "/v1/views/r1/claims/project%3A1");
  assert.equal(rows.find(row => row.category === "wallet-activity")!.href, "/v1/wallet-tracking");
});

test("inbox ack is idempotent, immutable and not a cross-user existence oracle", () => {
  const store = new NotificationEngine(config);
  store.setPreference("user-a", preference());
  store.ingest(event("event-1"), now);
  const row = store.listInbox("user-a", now)[0];
  assert.equal(row.acknowledgedAt, null);
  assert.equal(store.ackInbox("user-b", row.id, now), undefined);
  assert.equal(store.ackInbox("user-b", "a".repeat(64), now), undefined);
  const first = store.ackInbox("user-a", row.id, now + 1)!;
  assert.equal(first.acknowledgedAt, now + 1);
  assert.equal(row.acknowledgedAt, null);
  assert.equal(store.ackInbox("user-a", row.id, now + 2)!.acknowledgedAt, now + 1);
  assert.throws(() => { (first as { body: string }).body = "changed"; }, TypeError);
});

test("source-time retention rejects expired replay", () => {
  const local = new NotificationEngine({ ...config, retentionSeconds: 600, dedupeWindowSeconds: 10 });
  local.setPreference("user-a", preference());
  local.setPreference("user-a", preference({ channel: "webhook" }));
  const original = event("event-1");
  local.ingest(original, now + 100);
  assert.equal(local.listInbox("user-a", now + 599).length, 1);
  assert.equal(local.listOutbox(now + 599).length, 1);
  const id = local.listInbox("user-a", now + 599)[0].id;
  local.prune(now + 600);
  assert.deepEqual(local.listInbox("user-a", now + 600), []);
  assert.deepEqual(local.listOutbox(now + 600), []);
  assert.equal(local.ackInbox("user-a", id, now + 600), undefined);
  local.ingest(original, now + 601);
  assert.deepEqual(local.listInbox("user-a", now + 601), []);
});

test("schedule beyond retention does not resurrect data after expiry or later preference edit", () => {
  const store = new NotificationEngine({ ...config, retentionSeconds: 60, dedupeWindowSeconds: 0 });
  store.setPreference("user-a", preference({ quietHours: { timeZone: "UTC", start: "12:00", end: "13:00" } }));
  store.ingest(event("event-1"), now);
  store.setPreference("user-a", preference());
  store.ingest(event("event-1"), now + 1);
  assert.deepEqual(store.listInbox("user-a", now + 1), []);
  assert.deepEqual(store.listInbox("user-a", now + 3600), []);
});

test("capacity refusal is atomic; expiry frees bounded memory", () => {
  const store = new NotificationEngine({ synthetic: true, maxEntries: 2, retentionSeconds: 30, dedupeWindowSeconds: 0 });
  store.setPreference("user-a", preference());
  store.setPreference("user-b", preference());
  store.ingest(event("event-1"), now);
  assert.throws(() => store.ingest(event("event-2", { recipientIds: ["user-a", "user-b"], observedAt: now + 1 }), now + 1), /capacity/);
  assert.equal(store.listInbox("user-a", now + 1).length, 1);
  assert.equal(store.listInbox("user-b", now + 1).length, 0);
  store.prune(now + 30);
  store.ingest(event("event-2", { recipientIds: ["user-a", "user-b"], observedAt: now + 1 }), now + 30);
  assert.equal(store.listInbox("user-a", now + 30).length, 1);
  assert.equal(store.listInbox("user-b", now + 30).length, 1);
});

test("revocation cancels pending inbox and external intent; visible inbox history persists", () => {
  const store = new NotificationEngine({ ...config, dedupeWindowSeconds: 0 });
  store.setPreference("user-a", preference());
  store.setPreference("user-a", preference({ channel: "email" }));
  store.ingest(event("visible"), now);
  store.setPreference("user-a", preference({ quietHours: { timeZone: "UTC", start: "12:00", end: "13:00" } }));
  store.ingest(event("pending", { observedAt: now + 1 }), now + 1);
  store.setPreference("user-a", preference({ enabled: false }));
  store.setPreference("user-a", preference({ channel: "email", enabled: false }));
  assert.deepEqual(store.listOutbox(now + 1), []);
  assert.equal(store.listInbox("user-a", now + 3600).length, 1);
  store.setPreference("user-a", preference());
  store.ingest(event("pending", { observedAt: now + 1 }), now + 3601);
  assert.equal(store.listInbox("user-a", now + 3601).length, 1);
});

test("validation rejects non-synthetic, malformed identities, sparse audience, future event and clock rollback", () => {
  const store = new NotificationEngine(config);
  store.setPreference("user-a", preference());
  const invalid: unknown[] = [{ ...event("live"), synthetic: false }, { ...event("unknown"), kind: "wallet" },
    event("bad/id"), event("valid", { subjectId: "../case" }), event("future", { observedAt: now + 1 }),
    event("fraction", { observedAt: now + 0.5 }), event("sparse", { recipientIds: new Array<string>(1) }),
    event("bad-user", { recipientIds: ["user/a"] })];
  for (const value of invalid) assert.throws(() => store.ingest(value as NotificationEvent, now));
  store.prune(now);
  assert.throws(() => store.listInbox("user-a", now - 1), /Invalid notification clock/);
  assert.deepEqual(store.listInbox("user-a", now), []);
});

test.todo("TODO(frontier: F14) Q05 approved notification copy, purpose/audience, real data retention and erasure");
test.todo("TODO(frontier: F14) Q14 wallet tracking stays unavailable until scope and privacy approval");

test("non-test launch and social notification publication refuses new events and replays, hides retained rows before reads", () => {
  const prior = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "test";
    const store = new NotificationEngine({ ...config, dedupeWindowSeconds: 0 });
    const restricted = ["launch", "social"] as const;
    const status = ["lifecycle", "claims", "support", "moderation"] as const;
    for (const category of [...restricted, ...status]) {
      for (const channel of ["in-app", "email"] as const) {
        store.setPreference("user-a", preference({ category, channel }));
      }
      store.ingest(event("synthetic-" + category, { kind: category }), now);
    }
    const retained = store.listInbox("user-a", now);
    const outbox = store.listOutbox(now);
    assert.equal(retained.length, 6);
    assert.equal(outbox.length, 6);
    const statusRows = retained.filter(row => row.category !== "launch" && row.category !== "social");
    const statusOutbox = outbox.filter(row => row.category !== "launch" && row.category !== "social");
    for (const profile of ["devnet", "localnet", "production", "unknown"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.deepEqual(store.listInbox("user-a", now).map(row => row.id), statusRows.map(row => row.id));
      assert.deepEqual(store.listOutbox(now), statusOutbox);
      for (const category of restricted) {
        assert.throws(() => store.ingest(event("synthetic-" + category, { kind: category }), now), { code: "compliance-pending", question: "Q05" });
        assert.throws(() => store.ingest(event("synthetic-new-" + category, { kind: category }), now + 1), { code: "compliance-pending" });
        assert.equal(store.ackInbox("user-a", retained.find(row => row.category === category)!.id, now), undefined);
      }
      for (const row of statusRows) assert.equal(store.ackInbox("user-a", row.id, now)?.acknowledgedAt, now);
      assert.deepEqual(notificationReleaseStatus(), { state: "unavailable", reason: "frontier-pending" });
    }
    // Revocation is not publication; allow withdrawal even when Q05 is pending.
    store.setPreference("user-a", preference({ category: "social", channel: "email", enabled: false }));
    process.env.BARK_FRONTIER_PROFILE = "test";
    assert.equal(store.listInbox("user-a", now).length, 6, "retained synthetic history is not destroyed by policy refusal");
    assert.equal(store.listOutbox(now).some(row => row.category === "social"), false);
    assert.equal(store.listInbox("user-a", now).find(row => row.category === "social")?.acknowledgedAt, null);
    // A denied intake did not advance the clock, dedupe or consume the event identity.
    store.ingest(event("synthetic-new-launch"), now);
    assert.equal(store.listInbox("user-a", now).filter(row => row.category === "launch").length, 2);

    process.env.BARK_FRONTIER_PROFILE = "localnet";
    for (const category of status) store.ingest(event("synthetic-new-" + category, { kind: category }), now);
    assert.equal(store.listInbox("user-a", now).length, 8, "factual status intake remains unchanged");
    assert(store.listOutbox(now).every(row => row.state === "disabled"));
  } finally {
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prior;
  }
});

test("a cancelled notice does not mute the next one after a new opt-in", () => {
  const quietHours = { timeZone: "UTC", start: "12:00", end: "13:00" };
  for (const channel of NOTIFICATION_CHANNELS) {
    const store = new NotificationEngine(config);
    const ids = (at: number) => channel === "in-app" ? store.listInbox("user-a", at).map(row => row.id)
      : store.listOutbox(at).filter(row => row.channel === channel).map(row => row.id);
    store.setPreference("user-a", preference({ channel, quietHours }));
    // Neighbours that the cancel must not touch: another user, category, subject window.
    store.setPreference("user-b", preference({ channel, quietHours }));
    store.setPreference("user-a", preference({ channel, category: "lifecycle", quietHours }));
    store.ingest(event("event-1", { recipientIds: ["user-a", "user-b"] }), now);
    store.ingest(event("event-2", { kind: "lifecycle" }), now);
    store.setPreference("user-a", preference({ channel, enabled: false }));
    store.setPreference("user-a", preference({ channel }));
    store.ingest(event("event-1", { recipientIds: ["user-a"] }), now + 1);
    assert.equal(ids(now + 1).length, channel === "in-app" ? 0 : 2, "the cancelled event itself never comes back");
    store.ingest(event("event-3", { observedAt: now + 1, recipientIds: ["user-a", "user-b"] }), now + 1);
    store.ingest(event("event-4", { observedAt: now + 1, kind: "lifecycle" }), now + 1);
    assert.equal(ids(now + 1).length, channel === "in-app" ? 1 : 3, "only the reopened window admits a notice");
    store.ingest(event("event-5", { observedAt: now + 2 }), now + 2);
    assert.equal(ids(now + 2).length, channel === "in-app" ? 1 : 3, "the new notice opens its own window");
  }
});

test("the inbox index matches a plain model over acks, cancels, revoked access and expiry", () => {
  // "user:subject" pairs that may currently see wallet notices.
  const access = new Set<string>();
  const store = new NotificationEngine({ synthetic: true, retentionSeconds: 60, dedupeWindowSeconds: 0, maxEntries: 10000 },
    { synthetic: true, enabled: true, allows: (user, subject) => access.has(`${user}:${subject}`) });
  const users = ["user-a", "user-b", "user-c", "user-d"];
  const categories = ["lifecycle", "claims", "support", "wallet-activity"] as const;
  type Row = { user: string; category: string; subject: string; at: number; notBefore: number; expiresAt: number; acknowledgedAt: number | null };
  const model = new Map<string, Row>();
  // Enabled "user:category" pairs. A quiet pair holds notices from 12:01 to 12:02.
  const enabled = new Map<string, { quiet: boolean }>();
  const quietStart = now + 60, quietEnd = now + 120;
  let seed = 7, ingested = 0, listed = 0, held = 0, acked = 0, cancelled = 0, revoked = 0, expired = 0;
  const next = (bound: number) => (seed = seed * 48271 % 2147483647) % bound;
  const enable = (user: string, category: typeof categories[number], on: boolean, at: number) => {
    const quiet = next(2) === 0;
    store.setPreference(user, { category, channel: "in-app", enabled: on,
      ...(quiet ? { quietHours: { timeZone: "UTC", start: "12:01", end: "12:02" } } : {}) });
    if (on) { enabled.set(`${user}:${category}`, { quiet }); return; }
    enabled.delete(`${user}:${category}`);
    for (const [id, row] of model) {
      if (row.user === user && row.category === category && row.notBefore > at) { model.delete(id); cancelled++; }
    }
  };
  for (const user of users) for (const category of categories) enable(user, category, true, now);
  for (let step = 0; step < 1000; step++) {
    const at = now + Math.floor(step / 5);
    const category = categories[next(4)]!, subject = `subject-${next(3)}`, pair = `${users[next(4)]!}:${subject}`;
    if (next(3) === 0) access.delete(pair); else access.add(pair);
    const chosen = users.filter(() => next(2) === 0);
    // Late observations expire early, so expiry order is not insertion order.
    const observedAt = at - next(55);
    const eventId = `event-${step}`;
    store.ingest(event(eventId, { kind: category, subjectId: subject, observedAt, recipientIds: chosen }), at);
    for (const [id, row] of model) {
      if (row.expiresAt <= at) expired++;
      else if (row.category === "wallet-activity" && !access.has(`${row.user}:${row.subject}`)) revoked++;
      else continue;
      model.delete(id);
    }
    for (const user of chosen) {
      const saved = enabled.get(`${user}:${category}`);
      if (!saved || (category === "wallet-activity" && !access.has(`${user}:${subject}`))) continue;
      const notBefore = saved.quiet && at >= quietStart && at < quietEnd ? quietEnd : at;
      if (notBefore >= observedAt + 60) continue;
      const id = createHash("sha256").update(JSON.stringify([user, eventId, "in-app"])).digest("hex");
      model.set(id, { user, category, subject, at, notBefore, expiresAt: observedAt + 60, acknowledgedAt: null });
      ingested++;
    }
    if (next(5) === 0) enable(users[next(4)]!, categories[next(4)]!, next(3) !== 0, at);
    for (const user of users) {
      const own = [...model].filter(([, row]) => row.user === user);
      const expected = own.filter(([, row]) => row.notBefore <= at)
        .sort(([a, x], [b, y]) => y.at - x.at || a.localeCompare(b)).map(([id, row]) => [id, row.at, row.acknowledgedAt]);
      const rows = store.listInbox(user, at);
      assert.deepEqual(rows.map(row => [row.id, row.createdAt, row.acknowledgedAt]), expected);
      listed += rows.length;
      held += own.length - rows.length;
    }
    const target = [...model.keys()][next(Math.max(model.size, 1))];
    if (target) {
      const row = model.get(target)!;
      const other = users.find(user => user !== row.user)!;
      assert.equal(store.ackInbox(other, target, at), undefined);
      if (row.notBefore <= at) { row.acknowledgedAt ??= at; acked++; }
      assert.equal(store.ackInbox(row.user, target, at)?.acknowledgedAt, row.acknowledgedAt ?? undefined);
    }
  }
  assert(ingested > 500 && listed > 5000 && held > 500 && acked > 300 && cancelled > 20 && revoked > 50 && expired > 300,
    `the run must exercise real rows: ${JSON.stringify({ ingested, listed, held, acked, cancelled, revoked, expired })}`);
  store.prune(now + 1000);
  for (const user of users) assert.deepEqual(store.listInbox(user, now + 1000), []);
});

test("a user's inbox read does no work for the claim notices of other users", t => {
  const steps = (others: number): number => {
    const store = new NotificationEngine(config);
    const recipientIds = ["user-a", ...Array.from({ length: others }, (_, i) => `other-${i}`)];
    for (const user of recipientIds) store.setPreference(user, preference({ category: "claims" }));
    for (const [i, id] of ["first", "second", "third"].entries()) {
      store.ingest(event(id, { kind: "claims", subjectId: `subject-${i}`, recipientIds }), now);
    }
    // Count every entry that any Map or Set walk visits during one read.
    const walks = [new Map().entries(), new Set().values()].map(iterator => t.mock.method(Object.getPrototypeOf(iterator), "next"));
    const rows = store.listInbox("user-a", now + 1);
    const visited = walks.reduce((sum, walk) => sum + walk.mock.callCount(), 0);
    for (const walk of walks) walk.mock.restore();
    assert.equal(rows.length, 3);
    return visited;
  };
  const alone = steps(0);
  assert(alone >= 3, "the counter must see the reader's own rows");
  assert.equal(steps(400), alone);
});

test("a skipped store walk never delays an expiry in any store", () => {
  const store = new NotificationEngine({ synthetic: true, retentionSeconds: 100, dedupeWindowSeconds: 10, maxEntries: 2 });
  store.setPreference("user-a", preference({ category: "claims" }));
  store.setPreference("user-a", preference({ category: "claims", channel: "email" }));
  const claim = (id: string, observedAt: number, at: number) => store.ingest(event(id, { kind: "claims", observedAt }), at);
  const inbox = (at: number) => store.listInbox("user-a", at).map(row => row.createdAt - now);
  const outbox = (at: number) => store.listOutbox(at).map(row => row.createdAt - now);
  claim("long", now, now);
  // The window ends at 10 s, well before any row expires.
  claim("muted", now + 9, now + 9);
  assert.deepEqual([inbox(now + 9), outbox(now + 9)], [[0], [0]]);
  // Two event identities are the limit here, so this one is refused until "long" and "muted" expire.
  assert.throws(() => claim("refused", now + 10, now + 10), /capacity/);
  assert.deepEqual([inbox(now + 99), outbox(now + 99)], [[0], [0]]);
  assert.deepEqual([inbox(now + 100), outbox(now + 100)], [[], []]);
  // An old observation arrives last and expires first.
  claim("late", now + 21, now + 109);
  assert.deepEqual([inbox(now + 120), outbox(now + 120)], [[109], [109]]);
  assert.deepEqual([inbox(now + 121), outbox(now + 121)], [[], []]);
  claim("fresh", now + 121, now + 121);
  assert.deepEqual([inbox(now + 121), outbox(now + 121)], [[121], [121]]);
});
