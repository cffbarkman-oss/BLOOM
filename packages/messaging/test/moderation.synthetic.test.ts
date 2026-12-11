import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  FileCommunityRepository, InMemoryCommunityRepository,
  type CommunityIdentity, type CommunityRepository, type RoleGrant,
} from "@bark/community";
import {
  MessageModerationService, type MessageModerationRecord,
} from "../src/moderation.js";
import type { Message, MessageTarget, MessageModerationPort } from "../src/types.js";

const fixture = {
  synthetic: true,
  now: 100,
  author: "synthetic-author",
  recipient: "synthetic-recipient",
  roomOwner: "synthetic-owner",
  outsider: "synthetic-outsider",
  moderator: "synthetic-moderator",
  reviewer: "synthetic-reviewer",
  messageId: "synthetic-dm",
  roomMessageId: "synthetic-room-message",
  otherRoomMessageId: "synthetic-other-room-message",
} as const;

const actor = (principalId: string, roles: readonly RoleGrant[] = []): CommunityIdentity => ({
  principalId,
  credential: { id: "credential-" + principalId, scopes: ["read"] },
  roles,
  chatProjects: [],
});
const author = actor(fixture.author), recipient = actor(fixture.recipient);
const owner = actor(fixture.roomOwner), outsider = actor(fixture.outsider);
const mod = actor(fixture.moderator, [{ role: "bark-moderator" }]);
const reviewer = actor(fixture.reviewer, [{ role: "independent-reviewer" }]);
const reviewerAssignment = { isAssigned: (reviewerId: string, scope: string, appealId: string) =>
  reviewerId === reviewer.principalId && scope === "messaging:dm:synthetic-conversation" && appealId === "appeal" };
const denied = { name: "MessageModerationDenied" };
const clock = () => fixture.now;
const iso = () => new Date(clock() * 1000).toISOString();

function target(id: string, roomId: string | null, roomOwnerId: string | null): MessageTarget {
  return {
    id, authorId: author.principalId, roomId, roomOwnerId, revision: 1,
    conversationId: roomId === null ? "synthetic-conversation" : null,
    participantIds: roomId === null ? [author.principalId, recipient.principalId] : null,
  };
}
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

function setup(repo: CommunityRepository<MessageModerationRecord> = new InMemoryCommunityRepository(iso)) {
  const targets = new Map<string, Mutable<MessageTarget>>([
    [fixture.messageId, target(fixture.messageId, null, null)],
    [fixture.roomMessageId, target(fixture.roomMessageId, "synthetic-room", owner.principalId)],
    [fixture.otherRoomMessageId, target(fixture.otherRoomMessageId, "synthetic-other-room", outsider.principalId)],
  ]);
  const messages = new Map<string, Message>([...targets.values()].map(value => [value.id, {
    id: value.id, scope: value.roomId === null ? { kind: "dm", id: value.conversationId! } : { kind: "room", id: value.roomId },
    authorId: value.authorId, createdAt: fixture.now, updatedAt: fixture.now, revision: value.revision, expiresAt: fixture.now + 60,
    state: "active", content: [{ kind: "text", text: "Synthetic private content" }],
  }]));
  let inspections = 0;
  const earlier = new Map<string, Message>();
  const port: MessageModerationPort = {
    reportTarget(who, id) {
      const t = targets.get(id), message = messages.get(id);
      if (!t || message?.state !== "active") return null;
      if (t.conversationId !== null) return t.participantIds?.includes(who.principalId) ? t : null;
      return [t.roomOwnerId, author.principalId].includes(who.principalId) ? t : null;
    },
    lookupModerationTarget(id) { return targets.get(id) ?? null; },
    reportedMessage(id, revision) {
      inspections++;
      const message = messages.get(id);
      if (message?.state !== "active") return null;
      return message.revision === revision ? message : earlier.get(id + "#" + revision) ?? null;
    },
  };
  const service = new MessageModerationService(repo, port, clock, reviewerAssignment);
  return {
    service, repo, port, targets, messages, inspections: () => inspections,
    edit(id: string) {
      targets.get(id)!.revision++;
      const message = messages.get(id)!;
      assert.equal(message.state, "active");
      earlier.set(id + "#" + message.revision, message);
      messages.set(id, { ...message, revision: message.revision + 1, state: "active", content: [{ kind: "text", text: "Synthetic revised text" }] });
    },
  };
}

test("DM report admission requires participant visibility; moderation inspection is report-id and global-role scoped", () => {
  const f = setup();
  assert.throws(() => f.service.report(outsider, "outside-report", fixture.messageId, "spam", "Synthetic report"), denied);
  assert.throws(() => f.service.report(mod, "staff-report", fixture.messageId, "spam", "Synthetic report"), denied);
  assert.throws(() => f.service.reviewReport(mod, fixture.messageId), denied);
  assert.throws(() => f.service.report(recipient, "wrong-scope", fixture.messageId, "spam", "Synthetic report", "room"), denied);
  const report = f.service.report(recipient, "report", fixture.messageId, "spam", "Synthetic report", "dm");
  assert.equal(report.revision, 1);
  assert.equal(report.reporterId, recipient.principalId);
  assert.equal(report.ground, "spam");
  for (const identity of [
    owner, author, recipient, reviewer, outsider,
    actor("synthetic-scoped-mod", [{ role: "project-moderator", projectId: "synthetic-room" }]),
    { ...mod, credential: { id: "synthetic-admin-credential", scopes: ["admin"] as ["admin"] } },
  ]) assert.throws(() => f.service.reviewReport(identity, report.id), denied);
  assert.throws(() => f.service.reviewReport(mod, report.id, "room"), denied);
  assert.equal(f.inspections(), 0);
  const reviewed = f.service.reviewReport(mod, report.id, "dm");
  assert.deepEqual(reviewed.message?.content, [{ kind: "text", text: "Synthetic private content" }]);
  assert.deepEqual(f.repo.all().map(entry => entry.kind), ["report", "report-read"]);
  const audit = f.repo.all().at(-1);
  assert.equal(audit?.kind, "report-read");
  if (audit?.kind === "report-read") {
    assert.equal(audit.reportId, report.id);
    assert.equal(audit.actorId, mod.principalId);
  }
  assert.ok(!JSON.stringify(f.repo.all()).includes("Synthetic private content"));
  reviewed.message && ((reviewed.message.content as { text: string }[])[0]!.text = "Synthetic tamper");
  assert.equal(f.service.reviewReport(mod, report.id).message?.content?.[0]?.text, "Synthetic private content");
});

test("room owners may hide and undo only their own room messages; no owner or creator DM moderation", () => {
  const f = setup();
  for (const id of [fixture.messageId, fixture.otherRoomMessageId]) {
    assert.throws(() => f.service.moderate(owner, "wrong-action", id, "spam", "Synthetic reason"), denied);
  }
  assert.throws(() => f.service.moderate(author, "wrong-action", fixture.roomMessageId, "spam", "Synthetic reason"), denied);
  const creator = actor("synthetic-creator", [{ role: "creator", projectId: "synthetic-room" }]);
  assert.throws(() => f.service.moderate(creator, "wrong-action", fixture.roomMessageId, "spam", "Synthetic reason"), denied);
  assert.throws(() => f.service.moderate(mod, "wrong-action", fixture.roomMessageId, "spam", "Synthetic reason"), denied);
  const hide = f.service.moderate(owner, "owner-hide", fixture.roomMessageId, "spam", "Synthetic reason", undefined, "hide", "room");
  f.service.moderate(owner, "second-hide", fixture.roomMessageId, "harassment", "Synthetic reason", undefined, "remove");
  assert.equal(hide.role, "creator");
  assert.equal(f.service.isHidden(fixture.roomMessageId), true);
  assert.equal(f.service.isHidden(fixture.otherRoomMessageId), false);
  assert.equal(f.service.isHidden(fixture.messageId), false);
  assert.throws(() => f.service.reverse(outsider, "wrong-owner", hide.id, "Synthetic reversal"), denied);
  assert.throws(() => f.service.reverse(owner, "wrong-scope", hide.id, "Synthetic reversal", "dm"), denied);
  f.service.reverse(owner, "reverse-first", hide.id, "Synthetic reversal");
  assert.equal(f.service.isHidden(fixture.roomMessageId), true);
  f.service.reverse(owner, "reverse-second", "second-hide", "Synthetic reversal");
  assert.equal(f.service.isHidden(fixture.roomMessageId), false);
  assert.deepEqual(f.service.ownActions(mod), []);
  assert.deepEqual(f.service.ownActions(owner), []);
  assert.equal(f.service.ownActions(author, "room").length, 2);
  assert.deepEqual(f.service.ownActions(author, "dm"), []);
});

test("global moderation requires a matching current report and a recorded closed ground", () => {
  const f = setup();
  const report = f.service.report(recipient, "report", fixture.messageId, "harassment", "Synthetic report");
  assert.throws(() => f.service.moderate(mod, "wrong-action", fixture.messageId, "spam", "Synthetic action"), denied);
  assert.throws(() => f.service.moderate(mod, "wrong-action", fixture.messageId, "spam", "Synthetic action", report.id), denied);
  assert.throws(() => f.service.moderate(mod, "wrong-action", fixture.roomMessageId, "harassment", "Synthetic action", report.id), denied);
  const action = f.service.moderate(mod, "action", fixture.messageId, "harassment", "Synthetic action", report.id, "remove");
  assert.equal(action.reportId, report.id);
  assert.equal(action.affectedId, author.principalId);
  assert.equal(f.service.isHidden(fixture.messageId), true);
  assert.equal(f.service.ownActions(recipient).length, 0);
  assert.equal(f.service.ownActions(mod).length, 0);
  assert.equal(f.service.ownActions(author)[0]?.action.id, action.id);
  assert.throws(() => f.service.report(recipient, "unknown-ground", fixture.messageId, "other" as "spam", "Synthetic report"), denied);
});

test("a report reviews its filed revision after an edit, never a later revision, a deleted message or an expired tombstone", () => {
  const f = setup();
  const report = f.service.report(recipient, "report", fixture.messageId, "spam", "Synthetic report");
  f.edit(fixture.messageId);
  // CLAUDE-server-api-003: an edit does not void the report; the reviewer sees the filed revision, not the edit.
  const filed = f.service.reviewReport(mod, report.id).message;
  assert.equal(filed?.revision, 1);
  assert.equal(filed?.content?.[0]?.text, "Synthetic private content");
  const revised = f.service.report(recipient, "report-new", fixture.messageId, "spam", "Synthetic report");
  assert.equal(f.service.reviewReport(mod, revised.id).message?.revision, 2);
  assert.equal(f.service.reviewReport(mod, revised.id).message?.content?.[0]?.text, "Synthetic revised text");
  assert.throws(() => f.service.moderate(mod, "wrong-ground", fixture.messageId, "harassment", "Synthetic action", report.id), denied);
  const stale = f.service.moderate(mod, "stale-action", fixture.messageId, "spam", "Synthetic action", report.id);
  assert.equal(stale.revision, 2);
  assert.equal(stale.reportId, report.id);
  assert.equal(f.service.isHidden(fixture.messageId), true);
  assert.equal(new MessageModerationService(f.repo, f.port, clock).isHidden(fixture.messageId), true);
  // Once decided, the earlier revision is no longer re-read; the undecided report on the current revision still is.
  assert.equal(f.service.reviewReport(mod, report.id).message, null);
  assert.equal(f.service.reviewReport(mod, revised.id).message?.revision, 2);
  for (const state of ["deleted", "expired"] as const) {
    const { content: _, ...metadata } = f.messages.get(fixture.messageId)!;
    f.messages.set(fixture.messageId, { ...metadata, state });
    for (const id of [report.id, revised.id]) {
      assert.equal(f.service.reviewReport(mod, id).message, null);
      assert.throws(() => f.service.moderate(mod, "unavailable-action", fixture.messageId, "spam", "Synthetic action", id), denied);
    }
  }
  assert.ok(!JSON.stringify(f.repo.all()).includes("Synthetic revised text"));
  assert.ok(!JSON.stringify(f.repo.all()).includes("Synthetic private content"));
});

test("appeal is affected-author only; reversal awaits independent case decision and other hides remain", () => {
  const f = setup();
  const report = f.service.report(recipient, "report", fixture.messageId, "spam", "Synthetic report");
  const first = f.service.moderate(mod, "first", fixture.messageId, "spam", "Synthetic action", report.id);
  f.service.moderate(mod, "second", fixture.messageId, "spam", "Synthetic action", report.id);
  assert.throws(() => f.service.appeal(recipient, "wrong-appellant", first.id, "Synthetic appeal"), denied);
  assert.throws(() => f.service.appeal(author, "wrong-scope", first.id, "Synthetic appeal", "room"), denied);
  const appeal = f.service.appeal(author, "appeal", first.id, "Synthetic appeal", "dm");
  assert.throws(() => f.service.reverse(mod, "pending-appeal", first.id, "Synthetic reversal"), denied);
  for (const who of [
    actor(mod.principalId, [{ role: "independent-reviewer" }]),
    actor(recipient.principalId, [{ role: "independent-reviewer" }]),
    actor(author.principalId, [{ role: "independent-reviewer" }]),
    actor("synthetic-unassigned", [{ role: "independent-reviewer" }]),
    actor(reviewer.principalId, [{ role: "independent-reviewer" }, { role: "bark-moderator" }]),
  ]) assert.throws(() => f.service.reviewCase(who, appeal.id), denied);
  assert.throws(() => f.service.reviewCase(reviewer, appeal.id, "room"), denied);
  const metadata = f.service.reviewCase(reviewer, appeal.id, "dm");
  assert.deepEqual(metadata.appeal, appeal);
  assert.equal(metadata.action.id, first.id);
  assert.ok(!JSON.stringify(metadata).includes("Synthetic private content"));
  assert.deepEqual(f.service.ownAppeals(reviewer), []);
  f.service.decide(reviewer, "appeal-decision", appeal.id, "overturned", "Synthetic decision");
  assert.equal(f.service.isHidden(fixture.messageId), true);
  assert.equal(f.service.ownAppeals(author, "dm")[0]?.state, "decided");
  assert.throws(() => f.service.decide(reviewer, "duplicate-decision", appeal.id, "upheld", "Synthetic decision"), denied);
  f.service.reverse(mod, "reverse-other", "second", "Synthetic reversal");
  assert.equal(f.service.isHidden(fixture.messageId), false);
});

test("moderation free-text reason rejection precedes journal storage", () => {
  const f = setup();
  for (const reason of ["", "<synthetic-markup>", "password: synthetic-placeholder", "https://example.invalid [test](https://example.invalid)"]) {
    assert.throws(() => f.service.report(recipient, "report", fixture.messageId, "spam", reason), denied);
  }
  assert.deepEqual(f.repo.all(), []);
  const report = f.service.report(recipient, "report", fixture.messageId, "spam", "Synthetic report");
  assert.throws(() => f.service.moderate(mod, "action", fixture.messageId, "spam", "private-key: synthetic-placeholder", report.id), denied);
  assert.equal(f.repo.all().length, 1);
});

test("persistent report and moderation journal reopens after message edit and keeps message content out of the journal", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-message-moderation-"));
  try {
    const file = join(dir, "moderation.synthetic.jsonl");
    const f = setup(new FileCommunityRepository<MessageModerationRecord>(file, iso));
    const report = f.service.report(recipient, "report", fixture.messageId, "spam", "Synthetic report");
    f.service.moderate(mod, "hide", fixture.messageId, "spam", "Synthetic action", report.id);
    f.edit(fixture.messageId);
    const reopened = new MessageModerationService(new FileCommunityRepository(file, iso), f.port, clock);
    assert.equal(reopened.isHidden(fixture.messageId), true);
    assert.equal(reopened.reviewReport(mod, report.id).message, null); // decided before the edit
    assert.equal(reopened.ownActions(author).length, 1);
    assert.ok(!readFileSync(file, "utf8").includes("Synthetic private content"));
    assert.ok(!readFileSync(file, "utf8").includes("Synthetic revised text"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a failed report-access audit never returns content and poisons reads until validated reopen", () => {
  const underlying = new InMemoryCommunityRepository<MessageModerationRecord>(iso);
  let fail = false;
  const repo: CommunityRepository<MessageModerationRecord> = {
    all: () => underlying.all(),
    get: id => underlying.get(id),
    append(record) {
      underlying.append(record);
      if (fail) throw new Error("Synthetic uncertain append");
    },
  };
  const f = setup(repo);
  f.service.report(recipient, "report", fixture.messageId, "spam", "Synthetic report");
  fail = true;
  assert.throws(() => f.service.reviewReport(mod, "report"));
  assert.equal(f.inspections(), 0);
  assert.throws(() => f.service.isHidden(fixture.messageId));
  assert.throws(() => f.service.reviewReport(mod, "report"));
  const reopened = new MessageModerationService(underlying, f.port, clock);
  assert.equal(reopened.reviewReport(mod, "report").message?.id, fixture.messageId);
  assert.deepEqual(underlying.all().map(record => record.kind), ["report", "report-read", "report-read"]);
});

test("replay refuses malformed, nonparticipant and unreported moderation histories", () => {
  const f = setup();
  const report = f.service.report(recipient, "report", fixture.messageId, "spam", "Synthetic report");
  const action = f.service.moderate(mod, "action", fixture.messageId, "spam", "Synthetic action", report.id);
  const invalid: MessageModerationRecord[][] = [
    [{ id: "report", kind: "report", report: { ...report, reporterId: outsider.principalId } }],
    [{ id: "action", kind: "moderation", action }],
    [{ id: "action", kind: "moderation", action: { ...action, role: "creator", reportId: null } }],
    [{ id: "report", kind: "report", report: { ...report, revision: 99 } }],
    [{ id: "access", kind: "report-read", reportId: "missing", actorId: mod.principalId, createdAt: clock() }],
  ];
  for (const records of invalid) {
    const repo = new InMemoryCommunityRepository<MessageModerationRecord>(iso);
    for (const record of records) repo.append(record);
    assert.throws(() => new MessageModerationService(repo, f.port, clock));
  }
});

test("reported content is still bound to the exact target and deadline when a host port misroutes", () => {
  const f = setup();
  const report = f.service.report(recipient, "report", fixture.messageId, "spam", "Synthetic report");
  const message = f.messages.get(fixture.messageId)!;
  assert.equal(message.state, "active");
  for (const misbound of [
    { ...message, id: "synthetic-other-id" },
    { ...message, revision: 2 },
    { ...message, scope: { kind: "room", id: "synthetic-room" } } as const,
    { ...message, authorId: "synthetic-other-author" },
    { ...message, expiresAt: fixture.now },
  ]) {
    const service = new MessageModerationService(f.repo, {
      ...f.port, reportedMessage: () => misbound,
    }, clock);
    assert.equal(service.reviewReport(mod, report.id).message, null);
    assert.throws(() => service.moderate(mod, "action", fixture.messageId, "spam", "Synthetic action", report.id), denied);
  }
});
