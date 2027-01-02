import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { conservativeContentDecision, FileCommunityRepository, InMemoryCommunityRepository, SocialBackend,
  type AbusePolicy, type CommunityIdentity } from "@bark/community";
import { MessagingBackend } from "../src/backend.js";
import { MessagingDenied, MessagingInputError, MessagingRateLimited, MessagingService } from "../src/service.js";
import type { MessageModerationPort, MessagingOptions, MessagingRecord } from "../src/types.js";

const fixture = {
  synthetic: true,
  at: 100,
  policy: {
    synthetic: true,
    windowSeconds: 20, duplicateWindowSeconds: 20, massMentionMin: 3,
    addressEdgeLength: 4, shortenerHosts: ["fixture-short.invalid"], protectedHosts: ["fixture-safe.invalid"],
    roomMax: 10, newAccountSeconds: 10, newAccountMax: 10, slowModeSeconds: 1,
  } satisfies AbusePolicy,
} as const;
const actor = (principalId: string, credentialId = "fixture-read"): CommunityIdentity =>
  ({ principalId, credential: { id: credentialId, scopes: ["read"] }, roles: [], chatProjects: [] });
const owner = actor("fixture-owner");
const member = actor("fixture-member"), third = actor("fixture-third"), outsider = actor("fixture-outsider");
const staff: CommunityIdentity = { ...actor("fixture-staff"), roles: [{ role: "bark-moderator" }] };
const mentionText = "Fixture @alice @bob @carol";

function setup(overrides: Partial<MessagingOptions> = {}) {
  let at: number = fixture.at;
  let port: MessageModerationPort | undefined;
  const hidden = new Set<string>();
  const blocked = new Set<string>();
  const repo = new InMemoryCommunityRepository<MessagingRecord>(() => new Date(at * 1000).toISOString());
  const clock = () => at;
  const options: MessagingOptions = {
    retentionSeconds: 120, windowSeconds: 20, accountMax: 100, roomMax: 100, requestMax: 2, inviteMax: 100,
    abuse: fixture.policy, allowedHosts: ["fixture-short.invalid", "fixture-safe.invalid", "fixture-safee.invalid"],
    relationship: (_identity, peerId) => blocked.has(peerId) ? "blocked" : "others",
    eligibility: () => ({ eligible: true, reason: "eligible" }),
    moderation: id => hidden.has(id),
    ...overrides,
    captureModerationPort: value => { port = value; },
  };
  const make = (newOptions: Partial<MessagingOptions> = {}) => new MessagingService(repo, clock, { ...options, ...newOptions });
  return { service: make(), make, repo, options, clock, hidden, blocked, move: (delta: number) => { at += delta; },
    get port() { return port!; } };
}
function room(s: MessagingService) {
  const id = s.createRoom(owner, { kind: "group", title: "Fixture room" }).id;
  for (const participant of [member, third]) {
    s.setMembership(owner, id, participant.principalId, true);
    s.setMembership(participant, id, participant.principalId, true);
  }
  return { kind: "room", id } as const;
}

test("abuse hold stays private and pending across replay", () => {
  const f = setup(), scope = room(f.service);
  const message = f.service.send(member, scope, mentionText);
  assert.equal(message.state, "active"); // accepted author submission; no delete or public safety verdict
  const journalEntry = f.repo.all().at(-1);
  assert.ok(journalEntry?.kind === "sent");
  assert.equal(journalEntry.abuse?.synthetic, true);
  assert.ok(journalEntry.abuse?.assessment.reasons.includes("mass-mention"));
  for (const s of [f.service, f.make(), f.make({ abuse: undefined })]) {
    for (const viewer of [owner, member]) {
      assert.deepEqual(s.messages(viewer, scope).items, []);
      assert.deepEqual(s.events(viewer, scope).items, []);
    }
    assert.throws(() => s.edit(member, scope, message.id, "changed content"), MessagingDenied);
    assert.throws(() => s.appealAbuse(outsider, message.id, "Fixture mistake"), MessagingDenied);
    assert.throws(() => s.abuseReviewExport(owner));
    assert.deepEqual(s.ownAbuseHolds(owner), []);
    assert.equal(s.ownAbuseHolds(member)[0].messageId, message.id);
    const exported = s.abuseReviewExport(staff);
    assert.ok(JSON.stringify(exported).includes("mass-mention"));
    assert.ok(!JSON.stringify(exported).includes(mentionText));
    assert.ok(!JSON.stringify(exported).includes(message.id));
    assert.ok(!JSON.stringify(exported).includes(member.principalId));
    assert.equal(s.abuseMetrics(staff).counts["mass-mention"], 1);
    assert.equal(f.port.reportTarget(owner, message.id), null);
    assert.equal(f.port.reportedMessage(message.id, 1), null);
  }
  const withoutPolicy = f.make({ abuse: undefined });
  assert.throws(() => withoutPolicy.send(member, scope, "No configuration"), MessagingDenied);
  f.service.setMembership(member, scope.id, member.principalId, false);
  const rotated = actor(member.principalId, "fixture-rotated");
  const pending = f.service.appealAbuse(rotated, message.id, "Fixture mistaken hold");
  assert.equal(pending.state, "pending");
  const reopened = f.make();
  assert.deepEqual(reopened.ownAbuseAppeals(member), [pending]);
  assert.equal(reopened.ownAbuseHolds(member)[0].evidence.appeal, "pending");
  assert.throws(() => reopened.appealAbuse(member, message.id, "Duplicate appeal"), MessagingDenied);
  assert.deepEqual(reopened.ownAbuseAppeals(owner), []);
  assert.equal(reopened.abuseMetrics(staff).pendingAppeals, 1);
  assert.deepEqual(reopened.messages(owner, scope).items, []);
  // Author withdrawal remains possible; it cannot be used to republish.
  reopened.setDeleted(member, scope, message.id, true);
  reopened.setMembership(owner, scope.id, member.principalId, true);
  reopened.setMembership(member, scope.id, member.principalId, true);
  assert.throws(() => reopened.setDeleted(member, scope, message.id, false), MessagingDenied);
  f.move(120);
  assert.deepEqual(reopened.messages(owner, scope).items, []);
  assert.deepEqual(reopened.events(owner, scope).items, []);
});

test("room throttle evidence coalesces across rotation and replay", () => {
  const f = setup({ abuse: { ...fixture.policy, roomMax: 3, newAccountMax: 2, slowModeSeconds: 2 },
    accountCreatedAt: principal => principal === owner.principalId ? 1 : null });
  const first = room(f.service), second = room(f.service);
  const delay = (seconds: number) => (error: unknown) =>
    error instanceof MessagingRateLimited && error.retryAfterSeconds === seconds;
  f.service.send(member, first, "Fixture first note");
  assert.throws(() => f.service.send(member, first, "Fixture second note"), delay(2));
  const denialCount = f.repo.all().filter(r => r.kind === "abuse-throttled").length;
  const rotated = actor(member.principalId, "fixture-rotated");
  assert.throws(() => f.make().send(rotated, first, "Fixture retry note"), delay(2));
  assert.equal(f.repo.all().filter(r => r.kind === "abuse-throttled").length, denialCount);
  f.service.send(member, second, "Fixture isolated room note");
  f.move(2);
  f.service.send(third, first, "Fixture third note");
  assert.throws(() => f.service.send(rotated, first, "Fixture new account note"), MessagingRateLimited);
  f.service.send(owner, first, "Fixture established account note");
  assert.throws(() => f.service.send(owner, first, "Fixture room limit note"), MessagingRateLimited);
  const counts = f.make().abuseMetrics(staff).counts;
  assert.ok(counts["slow-mode"] >= 1);
  assert.ok(counts["new-account-raid"] >= 1);
  assert.ok(counts["room-raid"] >= 1);
  assert.ok(f.repo.all().filter(r => r.kind === "abuse-throttled").every(r =>
    !Object.hasOwn(r, "message") && !Object.hasOwn(r, "original")));
  f.move(20);
  assert.doesNotThrow(() => f.make().send(rotated, first, "Fixture next window note"));
});

test("room heuristic links do not weaken structural admission", () => {
  const f = setup(), scope = room(f.service);
  const deniedCount = f.repo.all().length;
  assert.throws(() => f.service.send(owner, scope, "[Fixture](https://unlisted.invalid/path)"), MessagingInputError);
  assert.throws(() => f.service.send(owner, scope, "https://fixture-short.invalid/path"), MessagingInputError);
  assert.equal(f.repo.all().length, deniedCount);
  const short = f.service.send(owner, scope, "[Fixture](https://fixture-short.invalid/path)");
  f.move(1);
  const lookalike = f.service.send(owner, scope, "[Fixture](https://fixture-safee.invalid/path)");
  f.move(1);
  const clear = f.service.send(owner, scope, "[Fixture](https://fixture-safe.invalid/path)");
  const visible = f.service.messages(member, scope).items;
  assert.deepEqual(visible.map(m => m.id), [clear.id]);
  const holds = f.service.ownAbuseHolds(owner);
  assert.ok(holds.find(h => h.messageId === short.id)?.evidence.assessment.reasons.includes("link-shortener"));
  assert.ok(holds.find(h => h.messageId === lookalike.id)?.evidence.assessment.reasons.includes("lookalike-domain"));
});

test("unrelated rooms, hidden records and private DMs do not enter review", () => {
  const f = setup(), first = room(f.service), second = room(f.service);
  const text = "Fixture content echoed";
  const original = f.service.send(member, first, text);
  f.move(1);
  const isolated = f.service.send(member, second, text);
  assert.equal(f.service.messages(owner, second).items[0]?.id, isolated.id);
  f.hidden.add(original.id);
  const unrelated = f.service.send(member, first, text);
  assert.equal(f.service.messages(owner, first).items[0]?.id, unrelated.id);
  f.move(1);
  const repeated = f.service.send(member, first, "  Fixture content  echoed  ");
  assert.ok(f.service.ownAbuseHolds(member).find(h => h.messageId === repeated.id)?.evidence.assessment.reasons.includes("repeated-content"));
  const request = f.service.request(owner, outsider.principalId);
  const conversationId = "fixture-private";
  f.service.decideRequest(outsider, request.id, "accepted", conversationId);
  const dm = { kind: "dm", id: conversationId } as const;
  const originalEvidenceCount = f.service.abuseMetrics(staff).total;
  const privateMessage = f.service.send(owner, dm, mentionText);
  assert.deepEqual(f.service.messages(outsider, dm).items, [privateMessage]);
  assert.equal(f.service.abuseMetrics(staff).total, originalEvidenceCount);
});

test("edit undo and restore cannot bypass a newly configured room guard", () => {
  const f = setup({ abuse: undefined }), scope = room(f.service);
  // Historical content was structurally accepted before this optional guard.
  const old = f.service.send(member, scope, mentionText);
  f.service.edit(member, scope, old.id, "Fixture edited note");
  const deleted = f.service.send(third, scope, mentionText);
  f.service.setDeleted(third, scope, deleted.id, true);
  f.move(1);
  const guarded = f.make({ abuse: fixture.policy });
  const reverted = guarded.revertEdit(member, scope, old.id, 1);
  assert.equal(reverted.revision, 3);
  guarded.setDeleted(third, scope, deleted.id, false);
  f.move(1);
  const ordinary = guarded.send(member, scope, "Fixture original note");
  f.move(1);
  guarded.edit(member, scope, ordinary.id, mentionText);
  assert.deepEqual(guarded.messages(owner, scope).items, []);
  assert.deepEqual(f.make({ abuse: fixture.policy }).events(owner, scope).items, []);
  for (const id of [old.id, ordinary.id]) assert.throws(() => guarded.revertEdit(member, scope, id, 1), MessagingDenied);
  assert.throws(() => guarded.edit(third, scope, deleted.id, "Fixture change"), MessagingDenied);
});

test("file replay rejects malformed or omitted adopted guard evidence", () => {
  const f = setup(), dir = mkdtempSync(join(tmpdir(), "messaging-abuse.synthetic."));
  const path = join(dir, "domain.synthetic.jsonl");
  try {
    const first = MessagingService.file(path, f.clock, f.options), scope = room(first);
    first.send(member, scope, mentionText);
    const old = MessagingService.file(path, f.clock, { ...f.options, abuse: undefined });
    assert.deepEqual(old.messages(owner, scope).items, []);
    const repo = new FileCommunityRepository<MessagingRecord>(path, () => new Date(f.clock() * 1000).toISOString());
    const sent = repo.all().at(-1)!;
    assert.equal(sent.kind, "sent");
    if (sent.kind !== "sent") throw new Error("Fixture sent expected");
    const bypass = { ...sent, id: "fixture-bypass", message: { ...sent.message, id: "fixture-other" } };
    const { abuse: _unused, ...omitted } = bypass;
    repo.append(omitted);
    assert.throws(() => MessagingService.file(path, f.clock, f.options), /Invalid messaging journal/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("room abuse backend remains synthetic-only", t => {
  const f = setup();
  // Exercise the trusted backend option, not request-provided state.
  const social = SocialBackend.memory(f.clock);
  // An invite needs two known people.
  for (const person of [owner, member, third])
    social.service.upsertProfile(person, { handle: person.principalId.replace("fixture-", ""), displayName: "Fixture person", bio: "Fixture bio" });
  const options = { ...f.options, holderFreshnessSeconds: 60, subscriptionFreshnessSeconds: 60 };
  const composed = MessagingBackend.memory(social, f.clock, options);
  const scope = room(composed.service);
  composed.service.send(member, scope, mentionText);
  assert.deepEqual(composed.service.messages(owner, scope).items, []);
  const previous = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => {
    if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = previous;
  });
  process.env.BARK_FRONTIER_PROFILE = "devnet";
  assert.throws(() => MessagingBackend.memory(social, f.clock, options), { code: "compliance-pending" });
  assert.throws(() => composed.service.messages(owner, scope), { code: "compliance-pending" });
  assert.throws(() => composed.service.abuseReviewExport(staff), { code: "compliance-pending" });
});

// The link check has become stricter over time. An earlier build accepted both names in a reason.
const OUTGROWN = ["evil.xn--p1ai", "डेटा.com"].flatMap(name => [name, "mistaken over " + name]);

/** A room with one readable note and one held note, whose author has appealed. In `records` the
 * appeal gives `reason` instead. A messaging record carries no digest, so nothing else differs. */
function appealed(reason: string) {
  const f = setup(), scope = room(f.service);
  const note = f.service.send(third, scope, "Fixture readable note");
  const held = f.service.send(member, scope, mentionText);
  const pending = f.service.appealAbuse(member, held.id, "Fixture mistaken hold");
  const changed = (change: (record: Record<string, unknown>, appeal: Record<string, unknown>) => void): MessagingRecord[] =>
    f.repo.all().map(original => {
      if (original.kind !== "abuse-appeal") return original;
      const record = structuredClone(original) as unknown as Record<string, unknown>, appeal = record.appeal as Record<string, unknown>;
      appeal.reason = reason;
      change(record, appeal);
      return record as unknown as MessagingRecord;
    });
  const open = (records: readonly MessagingRecord[]) => {
    const repo = new InMemoryCommunityRepository<MessagingRecord>(() => new Date(f.clock() * 1000).toISOString());
    for (const record of records) repo.append(record);
    return { repo, service: new MessagingService(repo, f.clock, f.options) };
  };
  return { f, scope, note, held, changed, open, records: changed(() => {}),
    expected: { ...pending, appeal: { ...pending.appeal, reason } } };
}

test("a room stays readable after the link check became stricter than a stored appeal", () => {
  for (const reason of OUTGROWN) {
    assert.equal(conservativeContentDecision([{ kind: "text", text: reason }]).decision, "hold", "today's policy holds it");
    const { f, scope, note, held, open, records, expected } = appealed(reason);
    const dir = mkdtempSync(join(tmpdir(), "messaging-abuse.synthetic."));
    try {
      const path = join(dir, "domain.synthetic.jsonl");
      const written = new FileCommunityRepository<MessagingRecord>(path, () => new Date(f.clock() * 1000).toISOString());
      for (const record of records) written.append(record);
      // A service that is already open meets the record in its next read instead.
      const early = open(records.slice(0, -1));
      assert.deepEqual(early.service.ownAbuseAppeals(member), []);
      early.repo.append(records.at(-1)!);
      for (const service of [open(records).service, MessagingService.file(path, f.clock, f.options), early.service]) {
        assert.deepEqual(service.messages(owner, scope).items, [note]);
        assert.deepEqual(service.messages(member, scope), f.service.messages(member, scope));
        assert.deepEqual(service.events(owner, scope), f.service.events(owner, scope));
        assert.deepEqual(service.rooms(owner), f.service.rooms(owner));
        assert.deepEqual(service.ownAbuseAppeals(member), [expected], "the author reads the stored words");
        assert.deepEqual(service.ownAbuseAppeals(owner), []);
        assert.deepEqual(service.ownAbuseHolds(member), f.service.ownAbuseHolds(member));
        assert.equal(service.abuseMetrics(staff).pendingAppeals, 1);
        assert.ok(!JSON.stringify(service.abuseReviewExport(staff)).includes(reason));
        assert.throws(() => service.appealAbuse(member, held.id, "Fixture second appeal"), MessagingDenied);
        const later = service.send(owner, scope, "Fixture later note");
        assert.deepEqual(service.messages(third, scope).items, [later, note]);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test("a stored appeal reason does not admit the same reason again", () => {
  for (const reason of OUTGROWN) {
    const { f, scope, open, records, expected } = appealed(reason), { repo, service } = open(records);
    f.move(1);
    const next = service.send(member, scope, mentionText), count = repo.all().length;
    const state = () => service.ownAbuseHolds(member).find(hold => hold.messageId === next.id)?.evidence.appeal;
    for (const text of OUTGROWN) {
      assert.throws(() => service.appealAbuse(member, next.id, text), MessagingInputError, text);
      assert.throws(() => service.send(owner, scope, text), MessagingInputError, text);
    }
    assert.equal(repo.all().length, count, "nothing was recorded");
    assert.equal(state(), "unfiled");
    const filed = service.appealAbuse(member, next.id, "Fixture mistaken hold");
    assert.equal(repo.all().length, count + 1, "an ordinary reason was");
    assert.equal(state(), "pending");
    assert.deepEqual(open(repo.all()).service.ownAbuseAppeals(member), [expected, filed]);
  }
});

test("a damaged appeal record is rejected whatever its reason is", () => {
  for (const reason of OUTGROWN) {
    const { f, note, changed, open, records } = appealed(reason);
    const rejected = (journal: readonly MessagingRecord[], label: string) =>
      assert.throws(() => open(journal), /Invalid messaging journal/, label);
    // Only the content policy is left out. A stored reason meets every other rule.
    assert.doesNotThrow(() => open(changed((_record, appeal) => { appeal.reason = (reason + " ").padEnd(2000, "-"); })));
    for (const text of ["", "   ", "\u3000", (reason + " ").padEnd(2001, "-"), reason + "<b>", reason + " > all", reason + "\u0000", reason + "\u007f",
      reason + "\u0085", reason + "\u200b", reason + "\u202e", "[" + reason + "](https://docs.example/start)",
      "[" + reason + "](https://fixture-safe.invalid/path)", reason + " " + "0a".repeat(32), 7, null, true, [reason], { reason }]) {
      rejected(changed((_record, appeal) => { appeal.reason = text; }), JSON.stringify(text));
    }
    const damages: readonly ((record: Record<string, unknown>, appeal: Record<string, unknown>) => void)[] = [
      (_record, appeal) => { delete appeal.reason; }, (_record, appeal) => { appeal.note = "other"; }, record => { record.note = "other"; },
      (_record, appeal) => { appeal.id = "other"; }, (_record, appeal) => { appeal.actionId = "other"; },
      (_record, appeal) => { appeal.appellantId = owner.principalId; }, (_record, appeal) => { appeal.createdAt = fixture.at + 1; },
      (record, appeal) => { record.actorId = appeal.appellantId = third.principalId; }, record => { record.messageId = note.id; },
      record => { record.messageId = "other"; }, (record, appeal) => { record.at = appeal.createdAt = fixture.at - 1; },
    ];
    for (const damage of damages) rejected(changed(damage), String(damage));
    const again = changed((record, appeal) => { record.id = appeal.id = "other"; }).at(-1)!;
    rejected([...records, again], "a second appeal of one hold");
    rejected([...records.slice(0, -2), records.at(-1)!, records.at(-2)!], "an appeal before its hold");
    assert.equal(open(records).service.ownAbuseAppeals(member).length, 1);
    assert.equal(f.repo.all().length, records.length);
  }
});
