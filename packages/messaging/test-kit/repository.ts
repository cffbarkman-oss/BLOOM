/** Offline messaging storage contracts. Factory calls address the same
 * isolated committed journal, without a network or retention/erasure policy. */
import assert from "node:assert/strict";
import type { CommunityIdentity, CommunityRepository } from "@bark/community";
import { MessagingService } from "../src/service.js";
import { MessageModerationService, type MessageModerationRecord } from "../src/moderation.js";
import type { Message, MessageModerationPort, MessageTarget, MessagingOptions, MessagingRecord } from "../src/types.js";

const fixture = { synthetic: true, at: 1767225600 } as const;
export const repositoryClock = () => new Date(fixture.at * 1000).toISOString();
const actor = (principalId: string): CommunityIdentity => ({
  principalId, credential: { id: "synthetic-credential-" + principalId, scopes: ["read"] }, roles: [], chatProjects: [],
});
const owner = actor("synthetic-owner"), member = actor("synthetic-member"), outsider = actor("synthetic-outsider");
const moderator: CommunityIdentity = { ...actor("synthetic-moderator"), roles: [{ role: "bark-moderator" }] };

const options: MessagingOptions = {
  retentionSeconds: 120, windowSeconds: 60, accountMax: 20, roomMax: 20, requestMax: 2, inviteMax: 20,
  relationship: () => "others",
  eligibility: room => room.kind === "group" ? { eligible: true, reason: "eligible" } :
    { eligible: false, reason: "eligibility-unknown" },
};

/** Rooms, membership, messages and logical deletion/expiry are projections
 * of append-only events. Restore/restart must not rewrite earlier revisions. */
export function messagingRepositoryContract(open: () => CommunityRepository<MessagingRecord>): void {
  let now: number = fixture.at;
  const clock = () => now;
  let repo = open();
  let service = new MessagingService(repo, clock, options);
  const room = service.createRoom(owner, { kind: "group", title: "Synthetic room" }, "synthetic-room");
  assert.equal(service.setMembership(owner, room.id, member.principalId, true).state, "invited");
  assert.equal(service.setMembership(member, room.id, member.principalId, true).state, "active");
  const scope = { kind: "room", id: room.id } as const;
  assert.throws(() => service.messages(outsider, scope));
  const message = service.send(member, scope, "Synthetic original", "synthetic-message");
  const prefix = repo.all();
  const edit = service.edit(member, scope, message.id, "Synthetic revised");
  assert.equal(edit.revision, 2);
  assert.throws(() => service.send(member, scope, "Duplicate identifier", message.id));
  assert.deepEqual(repo.all().slice(0, prefix.length), prefix);
  repo = open();
  service = new MessagingService(repo, clock, options);
  assert.deepEqual(service.messages(owner, scope).items, [edit]);
  service.setDeleted(member, scope, message.id, true);
  const tombstone = service.messages(owner, scope).items[0]!;
  assert.equal(tombstone.state, "deleted");
  assert.equal(Object.hasOwn(tombstone, "content"), false);
  service.setDeleted(member, scope, message.id, false);
  assert.equal(service.messages(owner, scope).items[0]?.state, "active");
  const beforeExpiry = repo.all();
  now = message.expiresAt;
  assert.equal(service.expire(), 1);
  assert.equal(service.expire(), 0);
  repo = open();
  service = new MessagingService(repo, clock, options);
  assert.deepEqual(repo.all().slice(0, beforeExpiry.length), beforeExpiry);
  assert.equal(repo.all().length, beforeExpiry.length + 1);
  assert.equal(service.messages(owner, scope).items[0]?.state, "expired");
  assert.equal(Object.hasOwn(service.messages(owner, scope).items[0]!, "content"), false);
  assert.deepEqual(service.events(owner, scope).items.map(item => item.kind),
    service.events(member, scope).items.map(item => item.kind));

  // Accepted requests introduce the conversation in one journal event.
  const request = service.request(owner, outsider.principalId, "synthetic-request");
  const beforeAccept = repo.all();
  assert.equal(service.decideRequest(outsider, request.id, "accepted", "synthetic-dm").state, "accepted");
  assert.equal(repo.all().length, beforeAccept.length + 1);
  assert.deepEqual(repo.all().slice(0, beforeAccept.length), beforeAccept);
  const dm = { kind: "dm", id: "synthetic-dm" } as const;
  const privateMessage = service.send(owner, dm, "Synthetic private message", "synthetic-dm-message");
  service = new MessagingService(open(), clock, options);
  assert.deepEqual(service.messages(outsider, dm).items, [privateMessage]);
  assert.throws(() => service.messages(member, dm));

}

/** Moderation report and report-read audit are separate immutable records.
 * Reads do not duplicate content into the audit journal. */
export function messagingModerationRepositoryContract(open: () => CommunityRepository<MessageModerationRecord>): void {
  const target: MessageTarget = {
    id: "synthetic-message", authorId: member.principalId, roomId: "synthetic-room",
    roomOwnerId: owner.principalId, conversationId: null, participantIds: null, revision: 1,
  };
  const message: Message = {
    id: target.id, scope: { kind: "room", id: target.roomId! }, authorId: target.authorId,
    createdAt: fixture.at, updatedAt: fixture.at, expiresAt: fixture.at + 120, revision: 1, state: "active",
    content: [{ kind: "text", text: "Synthetic private content" }],
  };
  const port: MessageModerationPort = {
    reportTarget: (identity, id) => id === target.id && identity.principalId === owner.principalId ? target : null,
    lookupModerationTarget: id => id === target.id ? target : null,
    reportedMessage: (id, revision) => id === target.id && revision === target.revision ? message : null,
  };
  let repo = open();
  let service = new MessageModerationService(repo, port, () => fixture.at);
  const report = service.report(owner, "synthetic-report", message.id, "spam", "Synthetic report");
  assert.throws(() => service.report(owner, report.id, message.id, "spam", "Synthetic duplicate"));
  assert.throws(() => service.reviewReport(outsider, report.id));
  assert.deepEqual(service.reviewReport(moderator, report.id), { report, message });
  assert.deepEqual(repo.all().map(record => record.kind), ["report", "report-read"]);
  assert.ok(!JSON.stringify(repo.all()).includes("Synthetic private content"));
  const action = service.moderate(moderator, "synthetic-hide", message.id, "spam", "Synthetic report", report.id);
  assert.equal(service.isHidden(message.id), true);
  const prefix = repo.all();
  repo = open();
  assert.deepEqual(repo.all(), prefix);
  service = new MessageModerationService(repo, port, () => fixture.at);
  assert.equal(service.isHidden(message.id), true);
  service.reverse(moderator, "synthetic-reversal", action.id, "Synthetic reversal");
  assert.equal(service.isHidden(message.id), false);
  const recovered = open();
  assert.deepEqual(recovered.all().slice(0, prefix.length), prefix);
  assert.equal(recovered.all().length, prefix.length + 1);
  assert.equal(new MessageModerationService(recovered, port, () => fixture.at).isHidden(message.id), false);
}
