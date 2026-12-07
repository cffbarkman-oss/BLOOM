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
    retentionSeconds: 100_000, windowSeconds: 60, accountMax: 1000, roomMax: 1000, requestMax: 2,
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
