// CLAUDE-server-api-001: one message listing replays the whole domain journal once per
// (listed message x report), so ordinary report volume blocks the event loop for seconds.
import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryCommunityRepository } from "../../packages/community/dist/src/index.js";
import { MessageModerationService, MessagingService } from "../../packages/messaging/dist/src/index.js";

const user = (id) => ({
  principalId: id, credential: { id: "synthetic-credential-" + id, scopes: ["read"] }, roles: [], chatProjects: [],
});

test("listing a room does not re-validate every report once per message", () => {
  const alice = user("alice"), bob = user("bob");
  let now = 1_700_000_000;
  const clock = () => now;
  const iso = () => new Date(now * 1000).toISOString();
  let port, moderation, lookups = 0;
  const service = new MessagingService(new InMemoryCommunityRepository(iso), clock, {
    retentionSeconds: 100_000, windowSeconds: 60, accountMax: 1000, roomMax: 1000, requestMax: 2, inviteMax: 1000,
    relationship: () => "others",
    eligibility: () => ({ eligible: true, reason: "eligible" }),
    moderation: (id) => moderation.isHidden(id),
    captureModerationPort: (value) => { port = value; },
  });
  // Same port the backend wires; only count how often each lookup (a full journal replay) runs.
  moderation = new MessageModerationService(new InMemoryCommunityRepository(iso), {
    reportTarget: port.reportTarget,
    reportedMessage: port.reportedMessage,
    lookupModerationTarget: (id) => { lookups++; return port.lookupModerationTarget(id); },
  }, clock);
  const room = service.createRoom(alice, { kind: "group", title: "synthetic room" });
  service.setMembership(alice, room.id, "bob", true);
  service.setMembership(bob, room.id, "bob", true);
  const scope = { kind: "room", id: room.id };
  const messages = 50, reports = 20; // 20 = one minute of the per-principal report route window
  let first;
  for (let i = 0; i < messages; i++) {
    const sent = service.send(alice, scope, "synthetic message " + i).id;
    first ??= sent;
  }
  for (let i = 0; i < reports; i++) moderation.report(bob, "report-" + i, first, "spam", "synthetic report");

  lookups = 0;
  const started = performance.now();
  service.messages(bob, scope, { limit: 10 });
  const elapsed = Math.round(performance.now() - started);
  assert.ok(lookups <= messages + reports,
    `one 10-item page ran ${lookups} full journal replays through moderation (${elapsed} ms)`);
});

test("a wired moderation snapshot is read once per page and still hides moderated messages", () => {
  const alice = user("alice"), bob = user("bob");
  const clock = () => 1_700_000_000;
  const iso = () => new Date(clock() * 1000).toISOString();
  let port, moderation, single = 0, snapshots = 0, lookups = 0;
  const service = new MessagingService(new InMemoryCommunityRepository(iso), clock, {
    retentionSeconds: 100_000, windowSeconds: 60, accountMax: 1000, roomMax: 1000, requestMax: 2, inviteMax: 1000,
    relationship: () => "others",
    eligibility: () => ({ eligible: true, reason: "eligible" }),
    moderation: (id) => { single++; return moderation.isHidden(id); },
    moderationSnapshot: () => { snapshots++; return moderation.hiddenMessages(); },
    captureModerationPort: (value) => { port = value; },
  });
  moderation = new MessageModerationService(new InMemoryCommunityRepository(iso), {
    ...port, lookupModerationTarget: (id) => { lookups++; return port.lookupModerationTarget(id); },
  }, clock);
  const room = service.createRoom(alice, { kind: "group", title: "synthetic room" });
  service.setMembership(alice, room.id, "bob", true);
  service.setMembership(bob, room.id, "bob", true);
  const scope = { kind: "room", id: room.id };
  const sent = [];
  for (let i = 0; i < 30; i++) sent.push(service.send(alice, scope, "synthetic message " + i).id);
  for (let i = 0; i < 10; i++) moderation.report(bob, "report-" + i, sent[0], "spam", "synthetic report");
  moderation.moderate(alice, "owner-hide", sent[1], "spam", "synthetic owner action");
  single = 0; snapshots = 0; lookups = 0;
  const listed = service.messages(bob, scope, { limit: 100 }).items.map(m => m.id);
  assert.equal(snapshots, 1);
  assert.equal(single, 0);
  assert.equal(lookups, 0);
  assert.equal(listed.length, 29);
  assert.ok(!listed.includes(sent[1]), "an owner-hidden message must stay hidden");
  assert.ok(listed.includes(sent[0]), "a reported but undecided message stays listed");
  snapshots = 0;
  assert.equal(service.events(bob, scope, { limit: 100 }).items.some(e => e.messageId === sent[1]), false);
  assert.equal(snapshots, 1);
  assert.throws(() => new MessagingService(new InMemoryCommunityRepository(iso), clock, {
    retentionSeconds: 100, windowSeconds: 60, accountMax: 10, roomMax: 10, requestMax: 2, inviteMax: 1000,
    relationship: () => "others", eligibility: () => ({ eligible: true, reason: "eligible" }),
    moderationSnapshot: () => () => false,
  }), /Invalid messaging input/, "a snapshot alone would leave single-message checks unmoderated");
});

// CLAUDE-server-api-003 (same slice): an author edit must not dead-end a pending report. The reviewer sees the
// filed revision, never the edit in its place, and a decision on it hides the message.
test("a report filed before an edit is reviewed and decided on its filed revision", () => {
  const alice = user("alice"), bob = user("bob");
  const mod = { ...user("moderator"), roles: [{ role: "bark-moderator" }] };
  let now = 1_700_000_000;
  const clock = () => now;
  const iso = () => new Date(now * 1000).toISOString();
  let port, moderation;
  const service = new MessagingService(new InMemoryCommunityRepository(iso), clock, {
    retentionSeconds: 100, windowSeconds: 60, accountMax: 1000, roomMax: 1000, requestMax: 2, inviteMax: 1000,
    relationship: () => "others",
    eligibility: () => ({ eligible: true, reason: "eligible" }),
    moderation: (id) => moderation.isHidden(id),
    moderationSnapshot: () => moderation.hiddenMessages(),
    captureModerationPort: (value) => { port = value; },
  });
  moderation = new MessageModerationService(new InMemoryCommunityRepository(iso), port, clock);
  const room = service.createRoom(alice, { kind: "group", title: "synthetic room" });
  service.setMembership(alice, room.id, "bob", true);
  service.setMembership(bob, room.id, "bob", true);
  const scope = { kind: "room", id: room.id };
  const sent = service.send(alice, scope, "synthetic filed words");
  const report = moderation.report(bob, "report-1", sent.id, "spam", "synthetic report");
  now += 1;
  service.edit(alice, scope, sent.id, "synthetic edited words");
  const reviewed = moderation.reviewReport(mod, report.id).message;
  assert.equal(reviewed?.revision, 1);
  assert.equal(reviewed?.content?.[0]?.text, "synthetic filed words");
  assert.equal(JSON.stringify(reviewed).includes("synthetic edited words"), false);
  assert.equal(port.reportedMessage(sent.id, 3), null, "no revision after the current one");
  const action = moderation.moderate(mod, "hide-1", sent.id, "spam", "synthetic decision", report.id);
  assert.equal(action.revision, 2);
  assert.equal(service.messages(bob, scope).items.some(m => m.id === sent.id), false);
  // Withdrawn and expired messages stay unavailable to review.
  const other = service.send(alice, scope, "synthetic second words");
  const second = moderation.report(bob, "report-2", other.id, "spam", "synthetic report");
  service.setDeleted(alice, scope, other.id, true);
  assert.equal(moderation.reviewReport(mod, second.id).message, null);
  assert.equal(port.reportedMessage(other.id, 1), null);
  service.setDeleted(alice, scope, other.id, false);
  assert.equal(moderation.reviewReport(mod, second.id).message?.revision, 1);
  now += 200;
  assert.equal(moderation.reviewReport(mod, second.id).message, null);
});
