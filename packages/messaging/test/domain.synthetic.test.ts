import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { FileCommunityRepository, InMemoryCommunityRepository, type CommunityIdentity } from "@bark/community";
import { MessagingConflict, MessagingDenied, MessagingInputError, MessagingRateLimited, MessagingService } from "../src/service.js";
import type { MessagingOptions, MessagingRecord, MessageScope, MessageModerationPort } from "../src/types.js";
import type { Eligibility } from "../src/gates.js";

const fixture = {
  synthetic: true,
  now: 100,
  actor(principalId: string, project = false, credentialId = "fixture-read"): CommunityIdentity {
    return {
      principalId, credential: { id: credentialId, scopes: ["read"] },
      roles: project ? [{ role: "creator", projectId: "synthetic-project" }] : [],
      chatProjects: project ? ["synthetic-project"] : [],
    };
  },
} as const;
const alice = fixture.actor("alice"), bob = fixture.actor("bob"), carol = fixture.actor("carol");
const dave = fixture.actor("dave"), eve = fixture.actor("eve"), owner = fixture.actor("owner", true);
const staff: CommunityIdentity = { ...fixture.actor("staff"), roles: [{ role: "bark-moderator" }] };
const group = { kind: "group", title: "Synthetic group" } as const;

function setup(overrides: Partial<MessagingOptions> = {}) {
  let at = fixture.now as number;
  const relations = new Map<string, "friends" | "others" | "blocked" | "unknown">();
  const hidden = new Set<string>();
  let port: MessageModerationPort;
  let gate: Eligibility = { eligible: true, reason: "eligible" };
  const repo = new InMemoryCommunityRepository<MessagingRecord>(() => new Date(at * 1000).toISOString());
  const key = (a: string, b: string) => [a, b].sort().join(":");
  const options: MessagingOptions = {
    retentionSeconds: 20, windowSeconds: 10, accountMax: 10, roomMax: 10, requestMax: 2, inviteMax: 10,
    allowedHosts: ["synthetic.example"],
    relationship: (actor, peerId) => relations.get(key(actor.principalId, peerId)) ?? "others",
    eligibility: room => room.kind === "group" ? { eligible: true, reason: "eligible" } : gate,
    moderation: messageId => hidden.has(messageId),
    ...overrides,
    captureModerationPort: value => { port = value; },
  };
  const make = () => new MessagingService(repo, () => at, options);
  const service = make();
  return { repo, service, make, hidden, options, get moderation() { return port; }, move: (delta: number) => { at += delta; },
    setGate: (value: Eligibility) => { gate = value; },
    relation: (a: CommunityIdentity, b: CommunityIdentity, state: "friends" | "others" | "blocked" | "unknown") =>
      relations.set(key(a.principalId, b.principalId), state),
  };
}
function createGroup(s: MessagingService, creator = alice, member = bob): MessageScope {
  const room = s.createRoom(creator, group);
  s.setMembership(creator, room.id, member.principalId, true);
  s.setMembership(member, room.id, member.principalId, true);
  return { kind: "room", id: room.id };
}

test("groups require explicit owner invitation and membership acceptance; leave removes access", () => {
  const { service: s } = setup();
  const room = s.createRoom(alice, group, "fixture-room");
  const scope = { kind: "room", id: room.id } as const;
  assert.equal(room.ownerId, alice.principalId);
  assert.throws(() => s.room(carol, room.id), MessagingDenied);
  assert.throws(() => s.eligibility(carol, room.id), MessagingDenied);
  assert.throws(() => s.setMembership(carol, room.id, carol.principalId, true), MessagingDenied);
  assert.equal(s.setMembership(alice, room.id, bob.principalId, true).state, "invited");
  assert.throws(() => s.messages(bob, scope), MessagingDenied);
  assert.throws(() => s.setMembership(bob, room.id, carol.principalId, true), MessagingDenied);
  assert.deepEqual(s.rooms(bob), [room]);
  assert.equal(s.setMembership(bob, room.id, bob.principalId, true).state, "active");
  assert.equal(s.memberships(bob, room.id).length, 1);
  assert.equal(s.memberships(alice, room.id).length, 2);
  const m = s.send(bob, scope, "Room content");
  assert.equal(s.messages(alice, scope).items[0].id, m.id);
  assert.equal(s.setMembership(bob, room.id, bob.principalId, false).state, "left");
  assert.deepEqual(s.rooms(bob), []);
  assert.throws(() => s.events(bob, scope), MessagingDenied);
  assert.throws(() => s.send(bob, scope, "No access"), MessagingDenied);
});

test("project and channel creation is creator-scoped; gate checked on join, read and each new message", () => {
  const f = setup(), s = f.service;
  const input = { kind: "holder-gated", projectId: "synthetic-project", assetId: "synthetic-asset", title: "Holder room" } as const;
  assert.throws(() => s.createRoom(alice, input), MessagingDenied);
  const room = s.createRoom(owner, input);
  const scope = { kind: "room", id: room.id } as const;
  s.setMembership(owner, room.id, bob.principalId, true);
  f.setGate({ eligible: false, reason: "eligibility-unknown" });
  assert.deepEqual(s.eligibility(bob, room.id), { eligible: false, reason: "eligibility-unknown" });
  assert.throws(() => s.setMembership(bob, room.id, bob.principalId, true), MessagingDenied);
  f.setGate({ eligible: true, reason: "eligible" });
  s.setMembership(bob, room.id, bob.principalId, true);
  const m = s.send(bob, scope, "Eligible content");
  f.setGate({ eligible: false, reason: "eligibility-unknown" });
  assert.equal(s.eligibility(bob, room.id).reason, "eligibility-unknown");
  assert.throws(() => s.messages(bob, scope), MessagingDenied);
  assert.throws(() => s.events(bob, scope), MessagingDenied);
  assert.throws(() => s.send(bob, scope, "Stale access"), MessagingDenied);
  assert.throws(() => s.edit(bob, scope, m.id, "Stale edit"), MessagingDenied);
  // Privacy withdrawal is independent of current holder evidence.
  s.setDeleted(bob, scope, m.id, true);
  assert.throws(() => s.setDeleted(bob, scope, m.id, false), MessagingDenied);
  f.setGate({ eligible: true, reason: "eligible" });
  assert.equal(s.messages(bob, scope).items[0].state, "deleted");
});

test("DMs are friend-only until accepted request and never expose content to ordinary staff", () => {
  const f = setup(), s = f.service;
  assert.throws(() => s.openConversation(alice, bob.principalId), MessagingDenied);
  f.relation(alice, bob, "friends");
  const c = s.openConversation(alice, bob.principalId, "fixture-conversation");
  const scope = { kind: "dm", id: c.id } as const;
  assert.throws(() => s.openConversation(bob, alice.principalId), MessagingConflict);
  const m = s.send(alice, scope, "Private content");
  assert.deepEqual(s.messages(bob, scope).items, [m]);
  assert.deepEqual(s.conversations(bob), [c]);
  for (const third of [carol, staff]) {
    assert.deepEqual(s.conversations(third), []);
    assert.throws(() => s.messages(third, scope), MessagingDenied);
    assert.throws(() => s.events(third, scope), MessagingDenied);
    assert.throws(() => s.send(third, scope, "Denied"), MessagingDenied);
    assert.equal(f.moderation.reportTarget(third, m.id), null);
  }
  assert.equal(f.moderation.reportTarget(bob, m.id)?.conversationId, c.id);
  f.relation(alice, bob, "others");
  assert.throws(() => s.messages(bob, scope), MessagingDenied);
  const req = s.request(alice, bob.principalId);
  s.decideRequest(bob, req.id, "accepted");
  assert.deepEqual(s.conversations(bob), [c]);
  assert.deepEqual(s.messages(bob, scope).items, [m]);
  f.relation(alice, bob, "blocked");
  assert.throws(() => s.messages(alice, scope), MessagingDenied);
  assert.throws(() => s.messages(bob, scope), MessagingDenied);
});

test("nonfriend request acceptance is recipient-only and atomically creates a private DM", () => {
  const f = setup(), s = f.service;
  const r = s.request(alice, bob.principalId, "fixture-request");
  assert.equal(r.state, "pending");
  assert.deepEqual(s.requests(alice), [r]);
  assert.deepEqual(s.requests(bob), [r]);
  assert.deepEqual(s.requests(staff), []);
  assert.deepEqual(s.conversations(alice), []);
  assert.throws(() => s.decideRequest(alice, r.id, "accepted"), MessagingDenied);
  assert.throws(() => s.decideRequest(carol, r.id, "accepted"), MessagingDenied);
  assert.throws(() => s.request(bob, alice.principalId), MessagingConflict);
  const before = f.repo.all().length;
  assert.equal(s.decideRequest(bob, r.id, "accepted", "accepted-dm").state, "accepted");
  assert.equal(f.repo.all().length, before + 1);
  const scope = { kind: "dm", id: "accepted-dm" } as const;
  const m = s.send(alice, scope, "Accepted content");
  assert.deepEqual(f.make().messages(bob, scope).items, [m]);
  s.decideRequest(bob, r.id, "blocked");
  f.relation(alice, bob, "friends");
  assert.throws(() => s.send(alice, scope, "Still blocked"), MessagingDenied);
  assert.throws(() => f.make().messages(bob, scope), MessagingDenied);
  assert.throws(() => s.openConversation(alice, bob.principalId), MessagingDenied);
  assert.throws(() => s.decideRequest(bob, r.id, "accepted"), MessagingDenied);
});

test("declined and blocked requests do not create conversations or permit repeated unsolicited requests", () => {
  const f = setup(), s = f.service;
  const declined = s.request(alice, bob.principalId);
  assert.equal(s.decideRequest(bob, declined.id, "declined").state, "declined");
  assert.throws(() => s.request(alice, bob.principalId), MessagingConflict);
  assert.throws(() => s.decideRequest(bob, declined.id, "accepted"), MessagingDenied);
  const blocked = s.request(alice, carol.principalId);
  assert.equal(s.decideRequest(carol, blocked.id, "blocked").state, "blocked");
  assert.throws(() => s.request(alice, carol.principalId), MessagingDenied);
  assert.deepEqual(s.conversations(alice), []);
  f.relation(alice, dave, "unknown");
  assert.throws(() => s.request(alice, dave.principalId), MessagingDenied);
});

test("message text and edits use support detector and sanitizer before any message storage", () => {
  const { service: s, repo } = setup();
  const scope = createGroup(s);
  const before = repo.all().length;
  // Deliberately invalid synthetic lookalikes; no credential material.
  const suspiciousPhrase = Array.from({ length: 12 }, () => "zzzz").join(" ");
  const suspiciousKey = "Z".repeat(40);
  for (const badText of [suspiciousPhrase, suspiciousKey, "[fake](http://synthetic.example)", "[fake](https://elsewhere.example)", "<markup>"]) {
    assert.throws(() => s.send(alice, scope, badText), MessagingInputError);
  }
  assert.equal(repo.all().length, before);
  const m = s.send(alice, scope, "Hello [fixture](https://synthetic.example/read)");
  assert.deepEqual(m.state === "active" ? m.content.at(-1) : null, { kind: "link", text: "fixture", href: "https://synthetic.example/read" });
  const after = repo.all().length;
  assert.throws(() => s.edit(alice, scope, m.id, suspiciousPhrase), MessagingInputError);
  assert.equal(repo.all().length, after);
  assert.deepEqual(s.messages(bob, scope).items, [m]);
});

test("message edits append revisions, delete creates reversible tombstone with no content leakage", () => {
  const f = setup(), s = f.service, scope = createGroup(s);
  const m = s.send(alice, scope, "Original text");
  assert.throws(() => s.edit(bob, scope, m.id, "Not author"), MessagingDenied);
  assert.throws(() => s.setDeleted(bob, scope, m.id, true), MessagingDenied);
  const edited = s.edit(alice, scope, m.id, "New text");
  assert.equal(edited.revision, 2);
  assert.equal(edited.expiresAt, m.expiresAt);
  assert.deepEqual(f.moderation.reportedMessage(m.id, 1), m); // CLAUDE-server-api-003: the filed revision, not the edit
  s.setDeleted(alice, scope, m.id, true);
  const tombstone = s.messages(bob, scope).items[0];
  assert.equal(tombstone.state, "deleted");
  assert.equal(tombstone.revision, 3);
  assert.equal(Object.hasOwn(tombstone, "content"), false);
  assert.equal(f.moderation.reportedMessage(m.id, 3), null);
  s.setDeleted(alice, scope, m.id, false);
  const restored = s.messages(bob, scope).items[0];
  assert.equal(restored.state, "active");
  assert.equal(restored.revision, 4);
  assert.deepEqual(restored.state === "active" && restored.content, edited.content);
  const revisions = f.repo.all().filter(r => ["sent", "edited", "deleted", "restored"].includes(r.kind));
  assert.equal(revisions.length, 4);
  assert.deepEqual(f.make().messages(bob, scope).items, [restored]);
});

test("retention permanently expires original and deleted text; retention edit does not extend deadline", () => {
  const f = setup(), s = f.service, scope = createGroup(s);
  const a = s.send(alice, scope, "Original words");
  const b = s.send(bob, scope, "Other words");
  f.move(5);
  s.edit(alice, scope, a.id, "Edited words");
  s.setDeleted(bob, scope, b.id, true);
  f.move(15);
  const tombstones = s.messages(alice, scope).items;
  assert.equal(tombstones.length, 2);
  assert.ok(tombstones.every(m => m.state === "expired" && !Object.hasOwn(m, "content")));
  assert.equal(f.repo.all().filter(r => r.kind === "expired").length, 2);
  assert.equal(s.expire(), 0);
  assert.throws(() => s.setDeleted(bob, scope, b.id, false), MessagingDenied);
  assert.equal(f.moderation.reportedMessage(a.id, 3), null);
  assert.deepEqual(f.make().messages(alice, scope).items, tombstones);
  // A larger retention config affects future sends only, not persisted expiry.
  let at = fixture.now + 20;
  const reopened = new MessagingService(f.repo, () => at, { ...f.options, retentionSeconds: 1_000 });
  assert.deepEqual(reopened.messages(alice, scope).items, tombstones);
  at--;
  assert.throws(() => reopened.messages(alice, scope), /clock moved backwards/i);
});

test("rate budgets are per stable account across rooms and credential changes", () => {
  const f = setup({ accountMax: 3, requestMax: 1 });
  const s = f.service, first = createGroup(s), second = createGroup(s);
  s.send(alice, first, "One");
  s.send(alice, second, "Two");
  const rotated = fixture.actor("alice", false, "new-synthetic-credential");
  s.send(rotated, first, "Three");
  assert.throws(() => s.send(rotated, second, "Four"), MessagingRateLimited);
  assert.throws(() => s.request(rotated, carol.principalId), MessagingRateLimited);
  assert.throws(() => f.make().send(alice, first, "Four"), MessagingRateLimited);
  s.send(bob, first, "Independent");
  f.move(10);
  s.send(rotated, second, "Window released");
});

test("room rate budget is shared and requests have an independent harder budget", () => {
  const f = setup({ roomMax: 2, accountMax: 10, requestMax: 1 });
  const s = f.service, first = createGroup(s), second = createGroup(s);
  s.send(alice, first, "One");
  s.send(bob, first, "Two");
  assert.throws(() => s.send(bob, first, "Three"), MessagingRateLimited);
  s.send(bob, second, "Another room");
  s.request(alice, carol.principalId);
  assert.throws(() => s.request(alice, dave.principalId), MessagingRateLimited);
  s.request(bob, dave.principalId);
  f.move(10);
  s.request(alice, eve.principalId);
  s.send(bob, first, "Window released");
});

test("retry delay covers all blocking room and account budgets", () => {
  const f = setup({ accountMax: 2, roomMax: 2, requestMax: 1 });
  const s = f.service, first = createGroup(s), second = createGroup(s);
  s.send(alice, second, "First charge");
  f.move(3);
  s.send(bob, first, "Room charge");
  f.move(1);
  s.request(alice, carol.principalId);
  f.move(1);
  s.send(bob, first, "Second room charge");
  f.move(1);
  const rotated = fixture.actor("alice", false, "synthetic-rotation");
  const before = f.repo.all();
  const delay = (seconds: number) => (err: unknown) =>
    err instanceof MessagingRateLimited && err.retryAfterSeconds === seconds;
  const reopened = f.make();
  assert.throws(() => reopened.send(rotated, first, "Room budget"), delay(7));
  assert.throws(() => reopened.request(rotated, dave.principalId), delay(8));
  assert.deepEqual(f.repo.all(), before);
  f.move(6);
  assert.throws(() => reopened.send(rotated, first, "Room budget"), delay(1));
  assert.throws(() => reopened.request(rotated, dave.principalId), delay(2));
  assert.deepEqual(f.repo.all(), before);
  f.move(1);
  reopened.send(rotated, first, "Room budget released");
  f.move(1);
  reopened.request(rotated, dave.principalId);
});

test("reopened rolling budget counts accepted events under changed host limits", () => {
  const f = setup();
  let at = fixture.now as number;
  const dir = mkdtempSync(join(tmpdir(), "messaging-limits.synthetic."));
  const path = join(dir, "domain.synthetic.jsonl");
  try {
    const s = MessagingService.file(path, () => at, f.options);
    const scope = createGroup(s);
    s.send(alice, scope, "First charge");
    at += 1;
    s.send(alice, scope, "Second charge");
    at += 2;
    s.send(alice, scope, "Third charge");
    at += 1;
    const reopened = MessagingService.file(path, () => at, { ...f.options, accountMax: 2, requestMax: 1 });
    const delay = (seconds: number) => (err: unknown) =>
      err instanceof MessagingRateLimited && err.retryAfterSeconds === seconds;
    assert.throws(() => reopened.send(alice, scope, "Pending charge"), delay(7));
    at += 6;
    assert.throws(() => reopened.send(alice, scope, "Pending charge"), delay(1));
    at += 1;
    reopened.send(alice, scope, "Pending charge");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("paged pulls and event feeds bind viewer, scope and list; hide suppression has no content export", () => {
  const f = setup(), s = f.service, first = createGroup(s), second = createGroup(s);
  const a = s.send(alice, first, "First");
  const b = s.send(bob, first, "Second");
  s.send(alice, second, "Different");
  const p1 = s.messages(alice, first, { limit: 1 });
  assert.equal(p1.items[0].id, b.id);
  assert.ok(p1.nextCursor);
  assert.throws(() => s.messages(bob, first, { after: p1.nextCursor }), MessagingInputError);
  assert.throws(() => s.messages(alice, second, { after: p1.nextCursor }), MessagingInputError);
  assert.throws(() => s.events(alice, first, { after: p1.nextCursor }), MessagingInputError);
  s.send(alice, first, "Third");
  assert.deepEqual(s.messages(alice, first, { after: p1.nextCursor }).items.map(m => m.id), [a.id]);
  const events = s.events(alice, first).items;
  assert.equal(events.length, 3);
  assert.ok(events.every(e => !Object.hasOwn(e, "content") && !Object.hasOwn(e, "authorId")));
  f.hidden.add(b.id);
  assert.ok(s.events(alice, first).items.every(e => e.messageId !== b.id));
  assert.ok(s.messages(alice, first).items.every(m => m.id !== b.id));
  f.relation(alice, bob, "blocked");
  f.hidden.clear();
  assert.ok(s.messages(alice, first).items.every(m => m.id !== b.id));
});

test("journal replay uses defensive copies and fails closed after an uncertain append", () => {
  const f = setup(), s = f.service, scope = createGroup(s);
  const m = s.send(alice, scope, "Content");
  const result = s.messages(bob, scope).items[0];
  (result as { revision: number }).revision = 999;
  assert.equal(s.messages(bob, scope).items[0].revision, 1);
  const actualAppend = f.repo.append.bind(f.repo);
  f.repo.append = r => { actualAppend(r); throw new Error("synthetic outcome unknown"); };
  assert.throws(() => s.setDeleted(alice, scope, m.id, true), /outcome unknown/i);
  assert.throws(() => s.messages(bob, scope), /outcome unknown/i);
  f.repo.append = actualAppend;
  assert.equal(f.make().messages(bob, scope).items[0].state, "deleted");
});

test("file journal reopens with tombstones and validates historical revisions", () => {
  const dir = mkdtempSync(join(tmpdir(), "messaging-domain-synthetic-"));
  try {
    const path = join(dir, "domain.synthetic.jsonl");
    const f = setup();
    const open = () => MessagingService.file(path, () => fixture.now, f.options);
    const s = open(), scope = createGroup(s);
    const m = s.send(alice, scope, "Durable");
    s.setDeleted(alice, scope, m.id, true);
    assert.equal(open().messages(bob, scope).items[0].state, "deleted");
    const repository = new FileCommunityRepository<MessagingRecord>(path, () => new Date(fixture.now * 1000).toISOString());
    // Duplicate message identity cannot be admitted even if journal envelope
    // has a distinct record ID; suppress the entire malformed journal.
    const sent = repository.all().find(r => r.kind === "sent")!;
    repository.append({ ...sent, id: "malformed-synthetic-event" });
    assert.throws(open, /Invalid messaging journal/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("edit undo is an audited new revision gated by author, current visibility and active revision", () => {
  const f = setup(), s = f.service, scope = createGroup(s);
  const m = s.send(alice, scope, "Original content");
  s.edit(alice, scope, m.id, "Updated content");
  assert.throws(() => s.revertEdit(bob, scope, m.id, 1), MessagingDenied);
  assert.throws(() => s.revertEdit(staff, scope, m.id, 1), MessagingDenied);
  assert.throws(() => s.revertEdit(alice, scope, m.id, 0), MessagingInputError);
  assert.throws(() => s.revertEdit(alice, scope, m.id, 2), MessagingDenied);
  f.hidden.add(m.id);
  assert.throws(() => s.revertEdit(alice, scope, m.id, 1), MessagingDenied);
  f.hidden.clear();
  const reverted = s.revertEdit(alice, scope, m.id, 1);
  assert.equal(reverted.revision, 3);
  assert.equal(reverted.expiresAt, m.expiresAt);
  assert.deepEqual(reverted.content, m.content);
  const audit = f.repo.all().find(r => r.kind === "reverted");
  assert.equal(audit?.kind === "reverted" ? audit.targetRevision : null, 1);
  assert.equal(s.events(bob, scope).items[0].kind, "reverted");
  assert.deepEqual(f.make().messages(bob, scope).items, [reverted]);
  s.setDeleted(alice, scope, m.id, true);
  assert.throws(() => s.revertEdit(alice, scope, m.id, 1), MessagingDenied);
  s.setDeleted(alice, scope, m.id, false);
  assert.throws(() => s.revertEdit(alice, scope, m.id, 4), MessagingDenied);
});

test("edit undo charges the edit budget, respects current link policy and never extends expiry", () => {
  const f = setup({ accountMax: 3, requestMax: 1 }), s = f.service, scope = createGroup(s);
  const m = s.send(alice, scope, "See [fixture](https://synthetic.example/read)");
  s.edit(alice, scope, m.id, "No link");
  s.revertEdit(alice, scope, m.id, 1);
  assert.throws(() => s.revertEdit(alice, scope, m.id, 2), MessagingRateLimited);
  f.move(10);
  s.revertEdit(alice, scope, m.id, 2);
  const reopened = new MessagingService(f.repo, () => fixture.now + 10, { ...f.options, allowedHosts: [] });
  assert.throws(() => reopened.revertEdit(alice, scope, m.id, 1), MessagingDenied);
  f.move(10);
  assert.throws(() => s.revertEdit(alice, scope, m.id, 1), MessagingDenied);
  assert.equal(s.messages(bob, scope).items[0].state, "expired");
});


test("current DM block persists after replay", () => {
  const f = setup(), s = f.service;
  const request = s.request(alice, bob.principalId);
  assert.deepEqual(s.conversations(alice), []);
  s.decideRequest(bob, request.id, "accepted", "synthetic-dm");
  const scope = { kind: "dm", id: "synthetic-dm" } as const;
  const message = s.send(alice, scope, "Synthetic consensual message");
  const visible = s.messages(bob, scope, { limit: 1 });
  assert.deepEqual(visible.items, [message]);
  f.relation(alice, bob, "blocked");
  const before = f.repo.all().length;
  for (const reopened of [s, f.make()]) {
    for (const who of [alice, bob]) {
      assert.deepEqual(reopened.conversations(who), []);
      assert.throws(() => reopened.messages(who, scope), MessagingDenied);
      assert.throws(() => reopened.events(who, scope), MessagingDenied);
      assert.throws(() => reopened.send(who, scope, "No current consent"), MessagingDenied);
    }
    assert.throws(() => reopened.edit(alice, scope, message.id, "Changed"), MessagingDenied);
    assert.equal(f.moderation.reportTarget(bob, message.id), null);
  }
  assert.equal(f.repo.all().length, before);
});

test("request budget persists across rotation and replay", () => {
  const f = setup({ accountMax: 3, requestMax: 1 });
  const request = f.service.request(alice, bob.principalId);
  assert.equal(request.state, "pending");
  assert.equal(Object.hasOwn(request, "content"), false);
  const rotated = fixture.actor("alice", false, "synthetic-rotation");
  const reopened = f.make();
  const before = f.repo.all().length;
  assert.throws(() => reopened.request(rotated, carol.principalId), MessagingRateLimited);
  assert.equal(f.repo.all().length, before);
  assert.equal(reopened.request(bob, carol.principalId).state, "pending");
  f.move(10);
  assert.equal(reopened.request(rotated, carol.principalId).state, "pending");
});

test("retained tombstones suppress historical event positions and payloads on replay", () => {
  const f = setup(), s = f.service, scope = createGroup(s);
  const older = s.send(bob, scope, "Still active");
  f.move(1);
  const withdrawn = s.send(alice, scope, "Private original");
  s.edit(alice, scope, withdrawn.id, "Private edit");
  const before = s.events(bob, scope, { limit: 1 });
  assert.equal(before.items[0].kind, "edited");
  assert.ok(before.nextCursor);
  s.setDeleted(alice, scope, withdrawn.id, true);
  for (const reopened of [s, f.make()]) {
    const expected = reopened.events(bob, scope).items;
    assert.deepEqual(expected.map(e => [e.messageId, e.kind]), [[withdrawn.id, "deleted"], [older.id, "sent"]]);
    assert.deepEqual(reopened.events(bob, scope, { after: before.nextCursor }).items, expected);
    const first = reopened.events(bob, scope, { limit: 1 });
    assert.ok(first.nextCursor);
    const last = reopened.events(bob, scope, { after: first.nextCursor, limit: 1 });
    assert.equal(last.items[0].messageId, older.id);
    assert.equal(last.nextCursor, undefined);
    const messages = reopened.messages(bob, scope).items;
    assert.equal(messages[0].state, "deleted");
    assert.ok(!Object.hasOwn(messages[0], "content"));
    assert.equal(f.moderation.reportedMessage(withdrawn.id, messages[0].revision), null);
  }

  // The previously configured immutable deadline, not an edit or a reopen,
  // determines expiry for both the active and withdrawn message.
  f.move(20);
  for (const reopened of [s, f.make()]) {
    const events = reopened.events(bob, scope);
    assert.equal(events.items.length, 2);
    assert.ok(events.items.every(e => e.kind === "expired" && !Object.hasOwn(e, "content")));
    const messages = reopened.messages(bob, scope);
    assert.equal(messages.items.length, 2);
    assert.ok(messages.items.every(m => m.state === "expired" && !Object.hasOwn(m, "content")));
    assert.equal(f.moderation.reportedMessage(withdrawn.id, messages.items[0].revision), null);
  }
});

test("default conservative messaging admission keeps link and media policy pending", () => {
  const f = setup({ allowedHosts: [] });
  const scope = createGroup(f.service);
  const before = f.repo.all().length;
  for (const text of ["Please visit https://example.invalid", "[synthetic link](https://example.invalid)", "<img>"]) {
    assert.throws(() => f.service.send(alice, scope, text), MessagingInputError);
  }
  assert.equal(f.repo.all().length, before);
  const plain = f.service.send(alice, scope, "Synthetic text only");
  assert.deepEqual(plain.content, [{ kind: "text", text: "Synthetic text only" }]);

  // Explicit local hosts admit typed, exact-host links only, not raw URLs.
  const configured = setup();
  const configuredScope = createGroup(configured.service);
  assert.throws(() => configured.service.send(alice, configuredScope, "Visit https://example.invalid"), MessagingInputError);
  const linked = configured.service.send(alice, configuredScope, "[fixture](https://synthetic.example/read)");
  assert.deepEqual(linked.content, [{ kind: "link", text: "fixture", href: "https://synthetic.example/read" }]);
});

test("gated room compliance denies synthetic holder or tier permission outside test without blocking withdrawal or groups", t => {
  const priorProfile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (priorProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = priorProfile; });
  for (const profile of ["devnet", "localnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = "test";
    const { service: s } = setup();
    const room = s.createRoom(owner, { kind: "holder-gated", projectId: "synthetic-project", assetId: "synthetic-asset", title: "Holder fixture" });
    const scope = { kind: "room", id: room.id } as const;
    s.setMembership(owner, room.id, bob.principalId, true);
    s.setMembership(bob, room.id, bob.principalId, true);
    const message = s.send(bob, scope, "Synthetic content");
    s.edit(bob, scope, message.id, "Synthetic revised content");
    const unrestricted = createGroup(s);
    const groupMessage = s.send(bob, unrestricted, "Synthetic group note");
    process.env.BARK_FRONTIER_PROFILE = profile;
    const pending = { code: "compliance-pending" };
    assert.throws(() => s.createRoom(owner, { kind: "tier-gated", title: "Tier fixture", projectId: "synthetic-project" }), pending);
    assert.throws(() => s.setMembership(owner, room.id, carol.principalId, true), pending);
    assert.throws(() => s.eligibility(bob, room.id), pending);
    assert.throws(() => s.send(bob, scope, "Synthetic retry"), pending);
    assert.throws(() => s.edit(bob, scope, message.id, "Synthetic edit"), pending);
    assert.throws(() => s.revertEdit(bob, scope, message.id, 1), pending);
    assert.throws(() => s.messages(bob, scope), pending);
    assert.throws(() => s.events(bob, scope), pending);
    s.setDeleted(bob, scope, message.id, true);
    assert.throws(() => s.setDeleted(bob, scope, message.id, false), pending);
    assert.equal(s.setMembership(bob, room.id, bob.principalId, false).state, "left");
    assert.equal(s.messages(bob, unrestricted).items[0]?.id, groupMessage.id);
  }
  // A host eligibility callback cannot convert an observed fixture into a
  // permit after the configured profile has changed inside that callback.
  process.env.BARK_FRONTIER_PROFILE = "test";
  const h = setup({ eligibility: () => {
    process.env.BARK_FRONTIER_PROFILE = "devnet";
    return { eligible: true, reason: "eligible" };
  } });
  const room = h.service.createRoom(owner, { kind: "tier-gated", title: "Tier fixture", projectId: "synthetic-project" });
  h.service.setMembership(owner, room.id, bob.principalId, true);
  const before = h.repo.all().length;
  assert.throws(() => h.service.setMembership(bob, room.id, bob.principalId, true), { code: "compliance-pending" });
  assert.equal(h.repo.all().length, before);
});
