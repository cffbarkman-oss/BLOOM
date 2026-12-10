import test from "node:test";
import assert from "node:assert/strict";
import { withLocale } from "@bark/i18n";
import { EXTERNAL_DELIVERY, NOTIFICATION_RULES, NotificationEngine } from "../src/index.js";

const config = { synthetic: true, retentionSeconds: 600, dedupeWindowSeconds: 0, maxEntries: 100 } as const;

test("English notification catalogue preserves all existing status copy exactly", () => {
  assert.deepEqual(NOTIFICATION_RULES.map(({ category, title, body }) => [category, title, body]), [
    ["launch", "Launch observed", "Launch activity observed. View project status."],
    ["lifecycle", "Lifecycle update", "Lifecycle status changed."],
    ["claims", "Claims update", "Claims status changed."],
    ["social", "Social update", "Social activity observed."],
    ["support", "Support update", "Support case status changed."],
    ["moderation", "Moderation update", "Moderation status changed."],
    ["wallet-activity", "Wallet activity", "Wallet activity observed."],
    ["market-alert", "Observed market alert", "Observed market-data rule status."],
  ]);
});

test("recipient locale: isolated notification fanout, disabled email, no ambient locale", () => {
  const recipientLookups: string[] = [];
  const store = new NotificationEngine(config, undefined, undefined, userId => {
    recipientLookups.push(userId);
    if (userId === "user-lookup-failed") throw new Error("preference unavailable");
    return userId === "user-sv" ? "sv-SE" : userId === "user-unsupported" ? "fr" : undefined;
  });
  const recipients = ["user-sv", "user-default", "user-unsupported", "user-lookup-failed"];
  for (const userId of recipients) {
    for (const channel of ["in-app", "email"] as const) {
      store.setPreference(userId, { category: "support", channel, enabled: true });
    }
  }
  const event = { synthetic: true as const, kind: "support" as const, eventId: "synthetic-localized-event",
    observedAt: 10, subjectId: "case-1", recipientIds: [...recipients, "user-opted-out"] };
  withLocale("sv", () => store.ingest(event, 10));
  assert.deepEqual(recipientLookups, recipients, "only opted-in recipients are looked up, once each");
  for (const userId of recipients) {
    const [row] = store.listInbox(userId, 10);
    const [email] = store.listOutbox(10).filter(item => item.userId === userId);
    assert.ok(row);
    assert.ok(email);
    assert.equal(row.title, userId === "user-sv" ? "Supportuppdatering" : "Support update");
    assert.equal(row.body, userId === "user-sv" ? "Supportärendets status har ändrats." : "Support case status changed.");
    assert.equal(row.href, "/v1/views/r1/support");
    assert.equal(email.title, row.title);
    assert.equal(email.body, row.body);
    assert.equal(email.href, row.href);
    assert.equal(email.state, "disabled");
    assert.equal(email.channel, "email");
    assert.equal(email.synthetic, true);
  }
  assert.deepEqual(store.listInbox("user-opted-out", 10), []);
  assert.deepEqual(EXTERNAL_DELIVERY, { email: false, push: false, webhook: false });
  withLocale("en", () => store.ingest(event, 11));
  assert.deepEqual(recipientLookups, recipients, "replay is not re-rendered");
  assert.equal(store.listInbox("user-sv", 11)[0].title, "Supportuppdatering");
  assert.equal(store.listInbox("user-sv", 11).length, 1);
});

test("a recipient's changed locale applies to new notices only", () => {
  let preference = "sv";
  const store = new NotificationEngine(config, undefined, undefined, () => preference);
  store.setPreference("user-1", { category: "claims", channel: "in-app", enabled: true });
  const event = { synthetic: true as const, kind: "claims" as const, subjectId: "project-1", recipientIds: ["user-1"] };
  store.ingest({ ...event, eventId: "synthetic-first", observedAt: 10 }, 10);
  preference = "en";
  store.ingest({ ...event, eventId: "synthetic-second", observedAt: 11 }, 11);
  assert.deepEqual(store.listInbox("user-1", 11).map(row => row.body), [
    "Claims status changed.", "Status för anspråk har ändrats.",
  ]);
});
