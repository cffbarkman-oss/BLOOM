import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { encodeCursor, type Page } from "@bark/api";
import {
  InMemoryCommunityRepository, MODERATION_GROUNDS,
  type CommunityIdentity, type CommunityRepository, type ReviewerAssignment, type RoleGrant,
} from "@bark/community";
import {
  MessageModerationService, type MessageModerationRecord,
} from "../src/moderation.js";
import {
  MessagingConflict, MessagingDenied, MessagingInputError, MessagingRateLimited, MessagingService, messagingPageScope,
} from "../src/service.js";
import type {
  Message, MessageModerationPort, MessageScope, MessageTarget, MessagingOptions, MessagingRecord, RoomInput,
} from "../src/types.js";

// Synthetic only: injected integer clocks and in-memory journals.
const fixture = { synthetic: true, start: 1_000 } as const;
const iso = () => "2026-01-01T00:00:00.000Z";

const actor = (principalId: string, roles: readonly RoleGrant[] = []): CommunityIdentity =>
  ({ principalId, credential: { id: "credential-" + principalId, scopes: ["read"] }, roles, chatProjects: [] });
const withRole = (principalId: string, role: "bark-moderator" | "independent-reviewer") => actor(principalId, [{ role }]);
const author = actor("synthetic-author"), owner = actor("synthetic-owner");
const member = actor("synthetic-member"), peer = actor("synthetic-peer"), outsider = actor("synthetic-outsider");
const mod = withRole("synthetic-moderator", "bark-moderator");
const reviewer = withRole("synthetic-reviewer", "independent-reviewer");

/** Identities without a usable read grant. Each must be denied before any read or write. */
const unusableIdentities: readonly unknown[] = [
  null,
  undefined,
  { ...author, principalId: "" },
  { ...author, principalId: "   " },
  { ...author, credential: undefined },
  { ...author, credential: { id: "  ", scopes: ["read"] } },
  { ...author, credential: { id: "synthetic-credential", scopes: [] } },
  { ...author, credential: { id: "synthetic-credential", scopes: ["admin"] } },
];

// ---------------------------------------------------------------------------
// Moderation service

const refused = { name: "MessageModerationDenied", message: "Message moderation request denied" } as const;

function target(id: string, kind: "room" | "dm"): MessageTarget {
  return {
    id, authorId: author.principalId, revision: 1,
    roomId: kind === "room" ? "synthetic-room" : null,
    roomOwnerId: kind === "room" ? owner.principalId : null,
    conversationId: kind === "dm" ? "synthetic-dm" : null,
    participantIds: kind === "dm" ? [author.principalId, peer.principalId] : null,
  };
}

const targets = new Map([
  ["room-note", target("room-note", "room")],
  ["room-other", target("room-other", "room")],
  ["dm-note", target("dm-note", "dm")],
]);

const roomReporters = [owner.principalId, author.principalId, member.principalId];

/** A trusted host port over three fixed synthetic messages. */
const port: MessageModerationPort = {
  reportTarget(identity, messageId) {
    const found = targets.get(messageId);
    const allowed = found?.participantIds ?? roomReporters;
    return found && allowed.includes(identity.principalId) ? found : null;
  },
  lookupModerationTarget: messageId => targets.get(messageId) ?? null,
  reportedMessage(messageId, revision) {
    const found = targets.get(messageId);
    if (!found || revision !== found.revision) return null;
    return {
      id: found.id, authorId: found.authorId, revision, createdAt: fixture.start, updatedAt: fixture.start,
      expiresAt: fixture.start + 10_000, state: "active",
      scope: found.roomId === null ? { kind: "dm", id: found.conversationId! } : { kind: "room", id: found.roomId },
      content: [{ kind: "text", text: "Synthetic private content" }],
    };
  },
};

/** A journal that stores whatever it is given, for forged histories. */
function rawJournal(records: readonly MessageModerationRecord[] = []): CommunityRepository<MessageModerationRecord> {
  const rows = [...records];
  return {
    all: () => [...rows],
    get: id => rows.find(row => row.id === id),
    append: record => { rows.push(record); },
  };
}

function desk(reviewers: ReviewerAssignment | undefined = { isAssigned: () => true }) {
  let at: number = fixture.start;
  const repo = new InMemoryCommunityRepository<MessageModerationRecord>(iso);
  const service = new MessageModerationService(repo, port, () => at, reviewers);
  return {
    service, repo,
    /** Set the clock reading, including unusable values. */
    clock: (value: number) => { at = value; },
    reopen: () => new MessageModerationService(repo, port, () => at, reviewers),
  };
}
type Desk = ReturnType<typeof desk>;

const hide = (d: Desk, id: string, messageId = "room-note") =>
  d.service.moderate(owner, id, messageId, "spam", "Synthetic action");
const fileReport = (d: Desk, id: string, messageId = "room-note", by = member) =>
  d.service.report(by, id, messageId, "spam", "Synthetic report");
const fileAppeal = (d: Desk, id: string, actionId = "hide") =>
  d.service.appeal(author, id, actionId, "Synthetic appeal");
const decide = (d: Desk, id: string, outcome: "upheld" | "overturned", appealId = "appeal") =>
  d.service.decide(reviewer, id, appealId, outcome, "Synthetic decision");

/** A refused moderation call must leave the journal unchanged. */
function refusedWithoutWrite(d: Desk, call: () => unknown, label: string): void {
  const before = d.repo.all();
  assert.throws(call, refused, label);
  assert.deepEqual(d.repo.all(), before, label + " wrote to the journal");
}

test("action state matrix admits only legal transitions", () => {
  type State = "active" | "pending" | "upheld" | "overturned" | "reversed";
  type Op = "moderatorReverse" | "ownerReverse" | "appeal" | "uphold" | "overturn";
  const reach: Record<State, (d: Desk) => void> = {
    active: () => {},
    pending: d => { fileAppeal(d, "appeal"); },
    upheld: d => { fileAppeal(d, "appeal"); decide(d, "first-decision", "upheld"); },
    overturned: d => { fileAppeal(d, "appeal"); decide(d, "first-decision", "overturned"); },
    reversed: d => { d.service.reverse(mod, "first-reversal", "hide", "Synthetic reversal"); },
  };
  const run: Record<Op, (d: Desk) => unknown> = {
    moderatorReverse: d => d.service.reverse(mod, "op-record", "hide", "Synthetic reversal"),
    ownerReverse: d => d.service.reverse(owner, "op-record", "hide", "Synthetic reversal"),
    appeal: d => fileAppeal(d, "op-record"),
    uphold: d => decide(d, "op-record", "upheld"),
    overturn: d => decide(d, "op-record", "overturned"),
  };
  const legal: Record<State, readonly Op[]> = {
    active: ["moderatorReverse", "ownerReverse", "appeal"],
    pending: ["uphold", "overturn"],
    upheld: ["moderatorReverse", "ownerReverse"],
    overturned: [],
    reversed: [],
  };
  const hiddenIn: Record<State, boolean> = { active: true, pending: true, upheld: true, overturned: false, reversed: false };
  const hiddenAfter: Record<Op, boolean> = {
    moderatorReverse: false, ownerReverse: false, appeal: true, uphold: true, overturn: false,
  };

  for (const state of Object.keys(reach) as State[]) {
    for (const op of Object.keys(run) as Op[]) {
      const d = desk(), label = state + " then " + op;
      hide(d, "hide");
      reach[state](d);
      assert.equal(d.service.isHidden("room-note"), hiddenIn[state], label);
      if (legal[state].includes(op)) {
        const length = d.repo.all().length;
        run[op](d);
        assert.equal(d.repo.all().length, length + 1, label);
        assert.equal(d.service.isHidden("room-note"), hiddenAfter[op], label);
        assert.equal(d.reopen().isHidden("room-note"), hiddenAfter[op], label);
      } else {
        refusedWithoutWrite(d, () => run[op](d), label);
      }
    }
  }
});

test("reused record ids are refused across every record kind", () => {
  const d = desk();
  fileReport(d, "report");
  d.service.moderate(mod, "hide", "room-note", "spam", "Synthetic action", "report");
  hide(d, "second-hide");
  fileAppeal(d, "appeal");
  decide(d, "decision", "upheld");
  d.service.reverse(mod, "reversal", "second-hide", "Synthetic reversal");
  const taken = d.repo.all().map(record => record.id);
  assert.deepEqual(taken, ["report", "hide", "second-hide", "appeal", "decision", "reversal"]);

  for (const id of taken) {
    refusedWithoutWrite(d, () => fileReport(d, id), "report as " + id);
    refusedWithoutWrite(d, () => hide(d, id), "action as " + id);
    refusedWithoutWrite(d, () => d.service.reverse(mod, id, "hide", "Synthetic reversal"), "reversal as " + id);
  }
  // A fresh appealable action isolates the id rule from the appeal state rules.
  hide(d, "third-hide");
  for (const id of taken) refusedWithoutWrite(d, () => fileAppeal(d, id, "third-hide"), "appeal as " + id);
  fileAppeal(d, "third-appeal", "third-hide");
  for (const id of taken) refusedWithoutWrite(d, () => decide(d, id, "upheld", "third-appeal"), "decision as " + id);

  // Current behaviour: identity is the record id only. The same principal may
  // report the same revision again under a new id. No per-reporter dedupe.
  assert.equal(fileReport(d, "report-again").revision, 1);
  assert.equal(d.repo.all().filter(record => record.kind === "report").length, 2);
});

test("a full case writes an exact content-free audit journal", () => {
  const runCase = () => {
    const d = desk();
    const at = (offset: number) => d.clock(fixture.start + offset);
    const report = fileReport(d, "report", "dm-note", peer);
    at(1);
    assert.equal(d.service.reviewReport(mod, "report").message?.id, "dm-note");
    at(2);
    d.service.reviewReport(mod, "report");
    at(3);
    const action = d.service.moderate(mod, "hide", "dm-note", "spam", "Synthetic action", "report", "remove");
    at(4);
    const appeal = fileAppeal(d, "appeal");
    at(5);
    const decision = decide(d, "decision", "overturned");
    return { d, report, action, appeal, decision };
  };
  const { d, report, action, appeal, decision } = runCase();

  const journal = d.repo.all();
  const reads = journal.flatMap(record => record.kind === "report-read" ? [record.id] : []);
  assert.equal(reads.length, 2);
  assert.notEqual(reads[0], reads[1]);
  for (const id of reads) assert.match(id, /^message-report-read-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);

  const expected: MessageModerationRecord[] = [
    { id: "report", kind: "report", report: {
      id: "report", messageId: "dm-note", reporterId: peer.principalId, revision: 1, ground: "spam",
      reason: "Synthetic report", createdAt: 1_000,
    } },
    { id: reads[0]!, kind: "report-read", reportId: "report", actorId: mod.principalId, createdAt: 1_001 },
    { id: reads[1]!, kind: "report-read", reportId: "report", actorId: mod.principalId, createdAt: 1_002 },
    { id: "hide", kind: "moderation", action: {
      id: "hide", messageId: "dm-note", revision: 1, scope: { kind: "dm", id: "synthetic-dm" }, actorId: mod.principalId,
      affectedId: author.principalId, role: "bark-moderator", action: "remove", reportId: "report", ground: "spam",
      reason: "Synthetic action", createdAt: 1_003,
    } },
    { id: "appeal", kind: "appeal", appeal: {
      id: "appeal", actionId: "hide", appellantId: author.principalId, reason: "Synthetic appeal", createdAt: 1_004,
    } },
    { id: "decision", kind: "appeal-decision", appealId: "appeal", decision: {
      reviewerId: reviewer.principalId, outcome: "overturned", reason: "Synthetic decision", createdAt: 1_005,
    } },
  ];
  assert.deepEqual(journal, expected);
  assert.ok(!JSON.stringify(journal).includes("Synthetic private content"));

  // A second identical run differs only in the random inspection ids.
  const stable = (records: readonly MessageModerationRecord[]) =>
    records.map(record => record.kind === "report-read" ? { ...record, id: "read" } : record);
  assert.deepEqual(stable(runCase().d.repo.all()), stable(journal));

  // Returned values are copies. Tampering with them cannot rewrite history.
  (report as { reason: string }).reason = "tampered";
  (action as { actorId: string }).actorId = "tampered";
  (appeal as { actionId: string }).actionId = "tampered";
  (decision as { outcome: string }).outcome = "tampered";
  (d.service.ownActions(author)[0]!.action as { affectedId: string }).affectedId = "tampered";
  (d.service.ownAppeals(author)[0]!.appeal as { appellantId: string }).appellantId = "tampered";
  assert.deepEqual(d.repo.all(), expected);
  assert.equal(d.service.ownActions(author)[0]?.action.actorId, mod.principalId);
  assert.equal(d.service.ownAppeals(author)[0]?.state, "decided");
});

test("fast hide reads agree with validated replay at every journal prefix", () => {
  const d = desk();
  hide(d, "owner-hide");
  fileReport(d, "report");
  d.service.moderate(mod, "staff-hide", "room-note", "spam", "Synthetic action", "report");
  hide(d, "other-hide", "room-other");
  fileAppeal(d, "appeal-one", "owner-hide");
  decide(d, "decision-one", "upheld", "appeal-one");
  fileAppeal(d, "appeal-two", "staff-hide");
  decide(d, "decision-two", "overturned", "appeal-two");
  d.service.reverse(owner, "reverse-owner", "owner-hide", "Synthetic reversal");
  d.service.reverse(mod, "reverse-other", "other-hide", "Synthetic reversal");

  // Hidden flags of room-note and room-other after each number of records.
  const table = [
    [false, false], [true, false], [true, false], [true, false], [true, true], [true, true],
    [true, true], [true, true], [true, true], [false, true], [false, false],
  ];
  const journal = d.repo.all();
  assert.equal(table.length, journal.length + 1);
  table.forEach((flags, length) => {
    const service = new MessageModerationService(rawJournal(journal.slice(0, length)), port, () => fixture.start);
    const view = service.hiddenMessages();
    const replayed = service.ownActions(author);
    ["room-note", "room-other"].forEach((messageId, index) => {
      const label = messageId + " after " + length;
      assert.equal(view(messageId), flags[index], label);
      assert.equal(service.isHidden(messageId), flags[index], label);
      assert.equal(replayed.some(entry => entry.state === "active" && entry.action.messageId === messageId), flags[index], label);
    });
    assert.equal(view("dm-note"), false);
    assert.equal(view("constructor"), false);
  });
});

test("unusable or backwards clock readings write no moderation record", () => {
  const d = desk();
  fileReport(d, "report");
  hide(d, "hide");
  hide(d, "appealed", "room-other");
  fileAppeal(d, "appeal", "appealed");
  const journal = d.repo.all();
  for (const reading of [Number.NaN, -1, 1_000.5, Number.POSITIVE_INFINITY, fixture.start - 1]) {
    d.clock(reading);
    const label = "clock " + reading;
    refusedWithoutWrite(d, () => fileReport(d, "late-report"), label);
    refusedWithoutWrite(d, () => hide(d, "late-hide"), label);
    refusedWithoutWrite(d, () => d.service.reverse(mod, "late-reversal", "hide", "Synthetic reversal"), label);
    refusedWithoutWrite(d, () => fileAppeal(d, "late-appeal"), label);
    refusedWithoutWrite(d, () => decide(d, "late-decision", "upheld"), label);
    refusedWithoutWrite(d, () => d.service.reviewReport(mod, "report"), label);
    // The report path checks the reading before looking at content expiry.
    assert.throws(() => d.service.moderate(mod, "late-action", "room-note", "spam", "Synthetic action", "report"),
      reading === fixture.start - 1 ? refused : { name: "Error", message: "Invalid local timestamp" }, label);
    assert.deepEqual(d.repo.all(), journal, label);
  }
  d.clock(fixture.start);
  decide(d, "on-time-decision", "upheld");
  assert.equal(d.repo.all().length, journal.length + 1);
});

test("unusable identities are denied by every moderation entry point", () => {
  const d = desk();
  fileReport(d, "report");
  hide(d, "hide");
  fileAppeal(d, "appeal");
  for (const [index, bad] of unusableIdentities.entries()) {
    const who = bad as CommunityIdentity, s = d.service;
    const calls: readonly (() => unknown)[] = [
      () => s.report(who, "bad-report", "room-note", "spam", "Synthetic report"),
      () => s.reviewReport(who, "report"),
      () => s.moderate(who, "bad-action", "room-note", "spam", "Synthetic action"),
      () => s.reverse(who, "bad-reversal", "hide", "Synthetic reversal"),
      () => s.appeal(who, "bad-appeal", "hide", "Synthetic appeal"),
      () => s.ownActions(who),
      () => s.ownAppeals(who),
      () => s.reviewCase(who, "appeal"),
      () => s.decide(who, "bad-decision", "appeal", "upheld", "Synthetic decision"),
    ];
    calls.forEach((call, position) => refusedWithoutWrite(d, call, "identity " + index + " call " + position));
  }
});

test("project-scoped staff grants confer no global moderation authority", () => {
  const d = desk();
  fileReport(d, "report");
  d.service.moderate(mod, "hide", "room-note", "spam", "Synthetic action", "report");
  const scoped = (principalId: string, role: string) =>
    ({ ...actor(principalId), roles: [{ role, projectId: "synthetic-room" }] }) as unknown as CommunityIdentity;
  const fakeModerator = scoped("synthetic-scoped-moderator", "bark-moderator");
  refusedWithoutWrite(d, () => d.service.reviewReport(fakeModerator, "report"), "review");
  refusedWithoutWrite(d, () => d.service.moderate(fakeModerator, "x", "room-note", "spam", "Synthetic action", "report"), "action");
  refusedWithoutWrite(d, () => d.service.reverse(fakeModerator, "x", "hide", "Synthetic reversal"), "reversal");
  const roleless = { ...actor("synthetic-roleless"), roles: null } as unknown as CommunityIdentity;
  refusedWithoutWrite(d, () => d.service.reviewReport(roleless, "report"), "no role list");

  fileAppeal(d, "appeal");
  const fakeReviewer = scoped("synthetic-scoped-reviewer", "independent-reviewer");
  refusedWithoutWrite(d, () => d.service.reviewCase(fakeReviewer, "appeal"), "case");
  refusedWithoutWrite(d, () => d.service.decide(fakeReviewer, "x", "appeal", "overturned", "Synthetic decision"), "decision");
});

test("room creator authority never reaches a staff action", () => {
  const d = desk();
  fileReport(d, "report");
  d.service.moderate(mod, "staff-hide", "room-note", "spam", "Synthetic action", "report");
  refusedWithoutWrite(d, () => d.service.reverse(owner, "x", "staff-hide", "Synthetic reversal"), "creator undoes staff");
  refusedWithoutWrite(d, () => d.service.moderate(owner, "x", "room-note", "spam", "Synthetic action", "report"),
    "creator cites a report");
  refusedWithoutWrite(d, () => d.service.reverse(author, "x", "staff-hide", "Synthetic reversal"), "author undoes staff");
  assert.equal(d.service.isHidden("room-note"), true);
  // Staff may lift a creator action.
  hide(d, "creator-hide", "room-other");
  d.service.reverse(mod, "lift", "creator-hide", "Synthetic reversal");
  assert.equal(d.service.isHidden("room-other"), false);
});

test("hostile reasons, grounds and verbs never reach the journal", () => {
  const d = desk();
  fileReport(d, "report");
  hide(d, "hide");
  hide(d, "appealed", "room-other");
  fileAppeal(d, "appeal", "appealed");
  const longest = "1234 ".repeat(400);
  assert.equal(longest.length, 2_000);
  const badReasons: readonly unknown[] = [
    "   ", "\n\t", longest + "5", 7, null, "Synthetic \u202ereason", "Synthetic\u200breason", "<b>Synthetic</b>",
  ];
  for (const bad of badReasons) {
    const reason = bad as string, label = "reason " + JSON.stringify(bad).slice(0, 40);
    refusedWithoutWrite(d, () => d.service.report(member, "x", "room-note", "spam", reason), label);
    refusedWithoutWrite(d, () => d.service.moderate(owner, "x", "room-note", "spam", reason), label);
    refusedWithoutWrite(d, () => d.service.reverse(mod, "x", "hide", reason), label);
    refusedWithoutWrite(d, () => d.service.appeal(author, "x", "hide", reason), label);
    refusedWithoutWrite(d, () => d.service.decide(reviewer, "x", "appeal", "upheld", reason), label);
  }
  for (const bad of ["fraud", "SPAM", "", undefined]) {
    const ground = bad as "spam";
    refusedWithoutWrite(d, () => d.service.report(member, "x", "room-note", ground, "Synthetic report"), "ground");
    refusedWithoutWrite(d, () => d.service.moderate(owner, "x", "room-note", ground, "Synthetic action"), "ground");
  }
  for (const bad of ["ban", "restore", "HIDE", ""]) {
    refusedWithoutWrite(d, () => d.service.moderate(owner, "x", "room-note", "spam", "Synthetic action", undefined, bad as "hide"),
      "verb " + bad);
  }
  refusedWithoutWrite(d, () => d.service.decide(reviewer, "x", "appeal", "maybe" as "upheld", "Synthetic decision"), "outcome");
  for (const id of ["", "  ", "x".repeat(1_025)]) {
    refusedWithoutWrite(d, () => d.service.report(member, id, "room-note", "spam", "Synthetic report"), "record id");
  }
  // The bounds are inclusive, and every closed ground is usable.
  const length = d.repo.all().length;
  d.service.report(member, "x".repeat(1_024), "room-note", "spam", longest);
  for (const ground of MODERATION_GROUNDS) d.service.report(member, "ground-" + ground, "room-note", ground, "Synthetic report");
  assert.equal(d.repo.all().length, length + 1 + MODERATION_GROUNDS.length);
});

test("reviewer assignment must answer exactly true for the case scope", () => {
  const answers: readonly unknown[] = [false, undefined, null, 1, "true", {}];
  const appealed = (assignment: ReviewerAssignment) => {
    const d = desk(assignment);
    hide(d, "hide");
    fileAppeal(d, "appeal");
    return d;
  };
  for (const answer of answers) {
    const d = appealed({ isAssigned: () => answer as boolean });
    refusedWithoutWrite(d, () => d.service.reviewCase(reviewer, "appeal"), "case " + String(answer));
    refusedWithoutWrite(d, () => decide(d, "decision", "overturned"), "decision " + String(answer));
  }
  // A roster fault surfaces as itself and still decides nothing.
  const faulty = appealed({ isAssigned: () => { throw new Error("synthetic roster fault"); } });
  const before = faulty.repo.all();
  assert.throws(() => faulty.service.reviewCase(reviewer, "appeal"), /^Error: synthetic roster fault$/);
  assert.throws(() => decide(faulty, "decision", "overturned"), /^Error: synthetic roster fault$/);
  assert.deepEqual(faulty.repo.all(), before);
  // With no roster wired, nobody can decide.
  const repo = new InMemoryCommunityRepository<MessageModerationRecord>(iso);
  const unassigned = new MessageModerationService(repo, port, () => fixture.start);
  unassigned.moderate(owner, "hide", "room-note", "spam", "Synthetic action");
  unassigned.appeal(author, "appeal", "hide", "Synthetic appeal");
  assert.throws(() => unassigned.reviewCase(reviewer, "appeal"), refused);

  const asked: unknown[][] = [];
  const d = desk({ isAssigned: (...question) => { asked.push(question); return true; } });
  hide(d, "hide");
  fileAppeal(d, "appeal");
  refusedWithoutWrite(d, () => d.service.reviewCase(reviewer, "appeal", "dm"), "wrong scope kind");
  refusedWithoutWrite(d, () => d.service.decide(reviewer, "x", "appeal", "upheld", "Synthetic decision", "dm"), "wrong scope kind");
  assert.deepEqual(asked, []);
  assert.equal(d.service.reviewCase(reviewer, "appeal", "room").action.id, "hide");
  assert.deepEqual(asked, [[reviewer.principalId, "messaging:room:synthetic-room", "appeal"]]);
});

test("room owner and reporter cannot review their own room case", () => {
  const d = desk();
  fileReport(d, "report");
  d.service.moderate(mod, "hide", "room-note", "spam", "Synthetic action", "report");
  fileAppeal(d, "appeal");
  for (const conflicted of [owner, member, author, mod]) {
    const asReviewer = withRole(conflicted.principalId, "independent-reviewer");
    refusedWithoutWrite(d, () => d.service.reviewCase(asReviewer, "appeal"), conflicted.principalId);
    refusedWithoutWrite(d, () => d.service.decide(asReviewer, "x", "appeal", "overturned", "Synthetic decision"),
      conflicted.principalId);
  }
  assert.equal(decide(d, "decision", "upheld").reviewerId, reviewer.principalId);
});

test("forged histories fail replay for their own reason", () => {
  const d = desk();
  const at = (offset: number) => d.clock(fixture.start + offset);
  fileReport(d, "report");
  at(1);
  d.service.moderate(mod, "hide", "room-note", "spam", "Synthetic action", "report");
  at(2);
  fileAppeal(d, "appeal");
  at(3);
  decide(d, "decision", "upheld");
  const [report, action, appeal, decision] = d.repo.all() as [
    Extract<MessageModerationRecord, { kind: "report" }>, Extract<MessageModerationRecord, { kind: "moderation" }>,
    Extract<MessageModerationRecord, { kind: "appeal" }>, Extract<MessageModerationRecord, { kind: "appeal-decision" }>,
  ];
  const open = (records: readonly unknown[]) =>
    new MessageModerationService(rawJournal(records as MessageModerationRecord[]), port, () => fixture.start + 3);
  assert.equal(open(d.repo.all()).isHidden("room-note"), true);

  const forged = (patch: object) => [report, { ...action, action: { ...action.action, ...patch } }];
  let accessorReads = 0;
  const accessor = Object.defineProperty({ ...action.action }, "reason", {
    enumerable: true, get: () => { accessorReads++; return "Synthetic action"; },
  });
  const cases: readonly (readonly [readonly unknown[], RegExp])[] = [
    [[report, report], /^Duplicate message moderation record$/],
    [[report, action, appeal, decision, { id: "read", kind: "report-read", reportId: "report", actorId: mod.principalId,
      createdAt: fixture.start + 2 }], /^Message moderation clock moved backwards$/],
    [[report, { id: "purge", kind: "purge" }], /^Unknown message moderation record$/],
    [[report, null], /^Invalid message moderation record$/],
    [forged({ hidden: false }), /^Invalid message moderation shape$/],
    [[report, { ...action, action: accessor }], /^Invalid message moderation shape$/],
    [forged({ affectedId: member.principalId }), /^Invalid message moderation target$/],
    [forged({ revision: 2 }), /^Invalid message moderation target$/],
    [forged({ scope: { kind: "dm", id: "synthetic-dm" } }), /^Invalid message moderation scope$/],
    [forged({ role: "creator", reportId: null }), /^Message moderation authority required$/],
    [forged({ role: "bark-moderator", reportId: null }), /^Message moderation authority required$/],
    // Even the true room owner cannot attach a report to a creator action.
    [forged({ role: "creator", actorId: owner.principalId }), /^Message moderation authority required$/],
    [forged({ ground: "harassment" }), /^Matching report required$/],
    [forged({ createdAt: fixture.start - 1 }), /^Matching report required$/],
    [[report, action, { id: "undo", kind: "reversal", actionId: "hide", reversal: {
      actorId: owner.principalId, role: "creator", reason: "Synthetic reversal", createdAt: fixture.start + 1,
    } }], /^Reversal not authorized$/],
    [[report, action, { ...appeal, appeal: { ...appeal.appeal, appellantId: member.principalId } }],
      /^Only affected participant may appeal$/],
    [[report, action, appeal, { id: "again", kind: "appeal", appeal: { ...appeal.appeal, id: "again" } }],
      /^Invalid or duplicate appeal$/],
    [[report, action, appeal, { ...decision, decision: { ...decision.decision, reviewerId: owner.principalId } }],
      /^Independent message reviewer required$/],
    [[report, action, appeal, { ...decision, decision: { ...decision.decision, reviewerId: member.principalId } }],
      /^Independent message reviewer required$/],
  ];
  for (const [records, reason] of cases) {
    assert.throws(() => open(records), (error: unknown) => error instanceof Error && reason.test(error.message), reason.source);
  }
  assert.equal(accessorReads, 0);
});

test("a misrouting host port cannot redirect reports or actions", () => {
  const other = targets.get("room-other")!;
  const bad: readonly (readonly [Partial<MessageModerationPort>, "report" | "action", string])[] = [
    [{ reportTarget: () => other }, "report", "room-note"],
    // Replay checks participation against the lookup, not the report answer.
    [{ lookupModerationTarget: () => ({ ...targets.get("dm-note")!, participantIds: [author.principalId] }) },
      "report", "dm-note"],
    [{ lookupModerationTarget: () => other }, "action", "room-note"],
    [{ lookupModerationTarget: () => null }, "action", "room-note"],
  ];
  for (const [patch, verb, messageId] of bad) {
    const repo = new InMemoryCommunityRepository<MessageModerationRecord>(iso);
    const service = new MessageModerationService(repo, { ...port, ...patch }, () => fixture.start);
    const call = verb === "report"
      ? () => service.report(messageId === "dm-note" ? peer : member, "x", messageId, "spam", "Synthetic report")
      : () => service.moderate(owner, "x", messageId, "spam", "Synthetic action");
    assert.throws(call, refused);
    assert.deepEqual(repo.all(), []);
  }

  // A lookup that later misroutes fails validated reads closed. The fast list
  // read deliberately consults the journal only.
  const d = desk();
  fileReport(d, "report");
  hide(d, "hide");
  let lookups = 0, broken = false;
  const service = new MessageModerationService(d.repo, {
    ...port, lookupModerationTarget: id => { lookups++; return broken ? other : port.lookupModerationTarget(id); },
  }, () => fixture.start);
  broken = true;
  assert.throws(() => service.ownActions(author), /Invalid report message or participant/);
  assert.throws(() => service.reviewReport(mod, "report"), /Invalid report message or participant/);
  const seen = lookups;
  assert.equal(service.isHidden("room-note"), true);
  assert.equal(lookups, seen);
});

test("current behaviour: global moderators may act in their own case", () => {
  // Pinned, not endorsed. No conflict-of-interest guard exists for staff who
  // wrote the message or filed the report. A follow-up fix should flip these.
  const d = desk();
  const moderatorAuthor = withRole(author.principalId, "bark-moderator");
  const moderatorReporter = withRole(member.principalId, "bark-moderator");

  fileReport(d, "report");
  assert.equal(d.service.reviewReport(moderatorAuthor, "report").report.reporterId, member.principalId);
  d.service.moderate(mod, "hide", "room-note", "spam", "Synthetic action", "report");
  d.service.reverse(moderatorAuthor, "self-reversal", "hide", "Synthetic reversal");
  assert.equal(d.service.isHidden("room-note"), false);

  const own = d.service.moderate(moderatorReporter, "own-report-hide", "room-note", "spam", "Synthetic action", "report");
  assert.equal(own.actorId, member.principalId);
  assert.equal(d.service.isHidden("room-note"), true);
});

// ---------------------------------------------------------------------------
// Messaging service

const group = { kind: "group", title: "Synthetic group" } as const;
const alice = actor("fixture-alice"), bob = actor("fixture-bob"), carol = actor("fixture-carol");
const mallory = actor("fixture-mallory"), erin = actor("fixture-erin");
const staff = withRole("fixture-staff", "bark-moderator");

const options = (overrides: Partial<MessagingOptions> = {}): MessagingOptions => ({
  retentionSeconds: 10_000, windowSeconds: 100, accountMax: 500, roomMax: 500, requestMax: 5,
  relationship: (identity, peerId) => [identity.principalId, peerId].includes(carol.principalId) ? "friends" : "others",
  eligibility: () => ({ eligible: true, reason: "eligible" }),
  ...overrides,
});

/** Alice owns two rooms with Bob, and has a friend DM with Carol. */
function host(overrides: Partial<MessagingOptions> = {}) {
  const repo = new InMemoryCommunityRepository<MessagingRecord>(iso);
  const hidden = new Set<string>();
  const service = new MessagingService(repo, () => fixture.start, options({ moderation: id => hidden.has(id), ...overrides }));
  for (const roomId of ["room-a", "room-b"]) {
    service.createRoom(alice, group, roomId);
    service.setMembership(alice, roomId, bob.principalId, true);
    service.setMembership(bob, roomId, bob.principalId, true);
  }
  service.openConversation(alice, carol.principalId, "dm-1");
  return { service, repo, hidden };
}
const roomA = { kind: "room", id: "room-a" } as const, roomB = { kind: "room", id: "room-b" } as const;
const dm = { kind: "dm", id: "dm-1" } as const;

/** A refused call must raise the typed error and append nothing. */
function rejectedWithoutWrite(
  h: ReturnType<typeof host>, call: () => unknown,
  type: typeof MessagingDenied | typeof MessagingInputError | typeof MessagingConflict, label: string,
): void {
  const before = h.repo.all().length;
  assert.throws(call, (error: unknown) => {
    assert.ok(error instanceof type, label + " raised " + String(error));
    return true;
  });
  assert.equal(h.repo.all().length, before, label + " wrote to the journal");
}

test("page scope digests exactly viewer, kind, id and list", () => {
  const wire = (text: string) => "messaging:" + createHash("sha256").update(text).digest("hex");
  const scope = { kind: "room", id: "room-1" } as const;
  assert.equal(messagingPageScope("viewer-1", scope, "messages"), wire('["viewer-1","room","room-1","messages"]'));
  assert.equal(messagingPageScope("viewer-1", scope, "events"), wire('["viewer-1","room","room-1","events"]'));
  assert.equal(messagingPageScope("viewer-1", { ...scope, extra: "ignored" } as MessageScope, "events"),
    messagingPageScope("viewer-1", scope, "events"));
  const variants: readonly (readonly [string, MessageScope, "messages" | "events"])[] = [
    ["viewer-1", scope, "messages"], ["viewer-1", scope, "events"], ["viewer-2", scope, "messages"],
    ["viewer-1", { kind: "dm", id: "room-1" }, "messages"], ["viewer-1", { kind: "room", id: "room-2" }, "messages"],
    // Delimiters inside a field cannot move a boundary.
    ["a:b", { kind: "room", id: "c" }, "messages"], ["a", { kind: "room", id: "b:c" }, "messages"],
    ['a","room', { kind: "room", id: "b" }, "messages"], ["a", { kind: "room", id: 'room","b' }, "messages"],
  ];
  assert.equal(new Set(variants.map(variant => messagingPageScope(...variant))).size, variants.length);
});

test("out-of-range page limits are rejected and never clamped", () => {
  const h = host(), s = h.service;
  for (let index = 0; index < 51; index++) s.send(alice, roomA, "Synthetic note", "note-" + index);
  const bad: readonly unknown[] = [
    0, -1, -200, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 201, Number.MAX_SAFE_INTEGER,
    "1", null,
  ];
  for (const list of ["messages", "events"] as const) {
    for (const limit of bad) {
      rejectedWithoutWrite(h, () => s[list](alice, roomA, { limit: limit as number }), MessagingInputError,
        list + " limit " + String(limit));
    }
    assert.equal(s[list](alice, roomA, { limit: 1 }).items.length, 1);
    const defaulted = s[list](alice, roomA);
    assert.equal(defaulted.items.length, 50);
    assert.ok(defaulted.nextCursor);
    const widest = s[list](alice, roomA, { limit: 200 });
    assert.equal(widest.items.length, 51);
    assert.equal(widest.nextCursor, undefined);
  }
});

test("walking every page visits each entry exactly once, newest first", () => {
  const h = host(), s = h.service;
  const sent = Array.from({ length: 7 }, (_, index) => s.send(alice, roomA, "Synthetic note", "note-" + index).id);
  s.send(alice, roomB, "Other room note", "elsewhere");
  s.edit(alice, roomA, "note-3", "Synthetic revision");
  const newestFirst = [...sent].reverse();
  function walk<T extends { readonly id: string }>(read: (after?: string) => Page<T>): T[] {
    const items: T[] = [];
    let after: string | undefined;
    for (let pages = 0; pages < 20; pages++) {
      const page = read(after);
      items.push(...page.items);
      if (page.nextCursor === undefined) return items;
      after = page.nextCursor;
    }
    return assert.fail("paging did not end");
  }
  for (const limit of [1, 2, 3, 7, 8, 50]) {
    const messages = walk<Message>(after => s.messages(bob, roomA, { limit, after }));
    assert.deepEqual(messages.map(message => message.id), newestFirst, "limit " + limit);
    const events = walk(after => s.events(bob, roomA, { limit, after }));
    assert.deepEqual(events.map(event => [event.messageId, event.kind]),
      [["note-3", "edited"], ...newestFirst.map(id => [id, "sent"])], "limit " + limit);
    assert.equal(new Set(events.map(event => event.id)).size, events.length);
  }
});

test("hostile cursors are rejected and no cursor grants access", () => {
  const h = host(), s = h.service;
  s.send(alice, roomA, "Older note", "older");
  s.send(alice, roomA, "Newer note", "newer");
  const cursor = s.messages(alice, roomA, { limit: 1 }).nextCursor!;
  assert.deepEqual(s.messages(alice, roomA, { after: cursor }).items.map(message => message.id), ["older"]);
  const hostile: readonly unknown[] = [
    "", "!!", " " + cursor, cursor + "=", cursor.slice(0, -2), "x".repeat(5_000), 42, null,
    s.messages(bob, roomA, { limit: 1 }).nextCursor,
    s.events(alice, roomA, { limit: 1 }).nextCursor,
  ];
  for (const after of hostile) {
    rejectedWithoutWrite(h, () => s.messages(alice, roomA, { after: after as string }), MessagingInputError,
      "cursor " + String(after).slice(0, 40));
  }
  rejectedWithoutWrite(h, () => s.messages(alice, roomB, { after: cursor }), MessagingInputError, "other room");

  // Anyone can compute a scope digest, so a cursor is only ever a position.
  const forged = encodeCursor("older", messagingPageScope(mallory.principalId, roomA, "messages"));
  rejectedWithoutWrite(h, () => s.messages(mallory, roomA, { after: forged }), MessagingDenied, "forged");
  // Access is checked first, so outsiders learn nothing about paging input.
  rejectedWithoutWrite(h, () => s.messages(mallory, roomA, { limit: 0 }), MessagingDenied, "bad limit");
  rejectedWithoutWrite(h, () => s.events(mallory, roomA, { after: "!!" }), MessagingDenied, "bad cursor");
});

test("current behaviour: a hidden boundary message restarts paging", () => {
  // The pure list helper restarts when it cannot find the position. A client
  // can therefore see an entry twice after a hide. Pinned for a follow-up.
  const h = host(), s = h.service;
  for (const id of ["first", "second", "third"]) s.send(alice, roomA, "Synthetic note", id);
  const page = s.messages(bob, roomA, { limit: 2 });
  assert.deepEqual(page.items.map(message => message.id), ["third", "second"]);
  h.hidden.add("second");
  assert.deepEqual(s.messages(bob, roomA, { limit: 2, after: page.nextCursor }).items.map(message => message.id),
    ["third", "first"]);
});

test("current behaviour: a lone surrogate message id breaks a page boundary", () => {
  // The id check admits a lone surrogate that the cursor encoder then refuses.
  // The error is therefore untyped. Only an in-process host chooses ids today.
  const h = host(), s = h.service;
  for (const id of ["older", "bad-\uD800", "newer"]) s.send(alice, roomA, "Synthetic note", id);
  assert.equal(s.messages(bob, roomA, { limit: 1 }).items[0]?.id, "newer");
  assert.equal(s.messages(bob, roomA, { limit: 3 }).items.length, 3);
  for (const viewer of [alice, bob]) {
    assert.throws(() => s.messages(viewer, roomA, { limit: 2 }), { name: "RangeError", message: /lone UTF-16 surrogate/ });
  }
});

test("constructor refuses unusable budgets and host hooks", () => {
  const open = (value: object) => new MessagingService(
    new InMemoryCommunityRepository<MessagingRecord>(iso), () => fixture.start, { ...options(), ...value });
  for (const key of ["retentionSeconds", "windowSeconds", "accountMax", "roomMax", "requestMax"]) {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "10", undefined, null]) {
      assert.throws(() => open({ [key]: bad }), MessagingInputError, key + " " + String(bad));
    }
  }
  // Unsolicited requests must stay strictly under the account budget.
  assert.throws(() => open({ accountMax: 5, requestMax: 5 }), MessagingInputError);
  assert.throws(() => open({ accountMax: 5, requestMax: 6 }), MessagingInputError);
  assert.doesNotThrow(() => open({ accountMax: 5, requestMax: 4 }));
  const view = () => () => false;
  for (const bad of [
    { relationship: undefined }, { relationship: "friends" }, { eligibility: undefined }, { moderation: true },
    { accountCreatedAt: 1 }, { moderationSnapshot: view }, { moderation: () => false, moderationSnapshot: 1 },
  ]) assert.throws(() => open(bad), MessagingInputError, Object.keys(bad).join(" "));
  assert.doesNotThrow(() => open({ moderation: () => false, moderationSnapshot: view }));

  // A snapshot hook that yields no view fails the list closed.
  const h = host({ moderationSnapshot: () => undefined as unknown as () => boolean });
  h.service.send(alice, roomA, "Synthetic note");
  assert.throws(() => h.service.messages(bob, roomA), /^Error: Message moderation unavailable$/);
  assert.throws(() => h.service.events(bob, roomA), /^Error: Message moderation unavailable$/);
});

test("hostile identifiers are refused by every id-taking call", () => {
  const h = host(), s = h.service;
  s.send(alice, roomA, "Synthetic note", "note");
  const request = s.request(erin, alice.principalId, "request-1");
  const hostile: readonly unknown[] = [
    "", " ", "a b", "a\tb", "a\n", "a\u0000", "a\u007f", "a\u009f", "a\u00a0", "x".repeat(257), 42, null, {},
  ];
  for (const value of hostile) {
    const bad = value as string;
    const calls: readonly (() => unknown)[] = [
      () => s.createRoom(alice, group, bad),
      () => s.setMembership(alice, bad, bob.principalId, true),
      () => s.setMembership(alice, "room-a", bad, true),
      () => s.room(alice, bad),
      () => s.memberships(alice, bad),
      () => s.eligibility(alice, bad),
      () => s.openConversation(alice, bad),
      () => s.openConversation(bob, carol.principalId, bad),
      () => s.request(mallory, bad),
      () => s.request(mallory, alice.principalId, bad),
      () => s.decideRequest(alice, bad, "accepted"),
      () => s.decideRequest(alice, request.id, "accepted", bad),
      () => s.send(alice, roomA, "Synthetic note", bad),
      () => s.send(alice, { kind: "room", id: bad }, "Synthetic note"),
      () => s.edit(alice, roomA, bad, "Synthetic revision"),
      () => s.revertEdit(alice, roomA, bad, 1),
      () => s.setDeleted(alice, roomA, bad, true),
    ];
    calls.forEach((call, position) => rejectedWithoutWrite(h, call, MessagingInputError,
      "call " + position + " with " + JSON.stringify(value).slice(0, 40)));
  }
  for (const revision of [0, -1, 1.5, Number.NaN, "1", null]) {
    rejectedWithoutWrite(h, () => s.revertEdit(alice, roomA, "note", revision as number), MessagingInputError, "revision");
  }
  const nonBooleans: readonly unknown[] = ["true", 1, null, undefined];
  for (const flag of nonBooleans) {
    rejectedWithoutWrite(h, () => s.setMembership(alice, "room-a", bob.principalId, flag as boolean), MessagingInputError, "active");
    rejectedWithoutWrite(h, () => s.setDeleted(alice, roomA, "note", flag as boolean), MessagingInputError, "deleted");
  }
  for (const decision of ["pending", "approved", ""]) {
    rejectedWithoutWrite(h, () => s.decideRequest(alice, request.id, decision as "accepted"), MessagingInputError, decision);
  }
  assert.equal(s.send(alice, roomA, "Synthetic note", "x".repeat(256)).id.length, 256);
});

test("unusable identities are denied by every messaging entry point", () => {
  const h = host(), s = h.service;
  s.send(alice, roomA, "Synthetic note", "note");
  const spaced = { ...alice, principalId: "fixture alice" };
  for (const [index, bad] of [...unusableIdentities, spaced].entries()) {
    const who = bad as CommunityIdentity;
    const calls: readonly (() => unknown)[] = [
      () => s.createRoom(who, group), () => s.setMembership(who, "room-a", bob.principalId, false),
      () => s.room(who, "room-a"), () => s.rooms(who), () => s.memberships(who, "room-a"),
      () => s.eligibility(who, "room-a"), () => s.openConversation(who, carol.principalId), () => s.conversations(who),
      () => s.request(who, bob.principalId), () => s.requests(who), () => s.decideRequest(who, "request-1", "accepted"),
      () => s.send(who, roomA, "Synthetic note"), () => s.edit(who, roomA, "note", "Synthetic revision"),
      () => s.revertEdit(who, roomA, "note", 1), () => s.setDeleted(who, roomA, "note", true),
      () => s.messages(who, roomA), () => s.events(who, roomA), () => s.abuseMetrics(who), () => s.abuseReviewExport(who),
      () => s.ownAbuseHolds(who), () => s.appealAbuse(who, "note", "Synthetic appeal"), () => s.ownAbuseAppeals(who),
    ];
    calls.forEach((call, position) => rejectedWithoutWrite(h, call, MessagingDenied, "identity " + index + " call " + position));
  }
  // Staff views need the global grant, not merely a read scope.
  const scopedStaff = { ...staff, roles: [{ role: "bark-moderator", projectId: "synthetic-project" }] } as unknown as CommunityIdentity;
  for (const who of [alice, scopedStaff]) {
    rejectedWithoutWrite(h, () => s.abuseMetrics(who), MessagingDenied, "metrics");
    rejectedWithoutWrite(h, () => s.abuseReviewExport(who), MessagingDenied, "export");
  }
  assert.equal(s.abuseMetrics(staff).total, 0);
});

test("malformed scope objects are refused without running accessors", () => {
  const h = host(), s = h.service;
  s.send(alice, roomA, "Synthetic note", "note");
  let reads = 0;
  const accessor = Object.defineProperty({ kind: "room" }, "id", { enumerable: true, get: () => { reads++; return "room-a"; } });
  const hidden = Object.defineProperty({ kind: "room" }, "id", { enumerable: false, value: "room-a" });
  const hostile: readonly unknown[] = [
    null, undefined, "room-a", [], {}, { kind: "room" }, { id: "room-a" }, { kind: "channel", id: "room-a" },
    { kind: "room", id: "room-a", ownerId: alice.principalId }, Object.assign(Object.create({ inherited: true }), roomA),
    accessor, hidden,
  ];
  for (const [index, value] of hostile.entries()) {
    const scope = value as MessageScope;
    const calls: readonly (() => unknown)[] = [
      () => s.send(alice, scope, "Synthetic note"), () => s.edit(alice, scope, "note", "Synthetic revision"),
      () => s.revertEdit(alice, scope, "note", 1), () => s.setDeleted(alice, scope, "note", true),
      () => s.messages(alice, scope), () => s.events(alice, scope),
    ];
    calls.forEach((call, position) => rejectedWithoutWrite(h, call, MessagingInputError, "scope " + index + " call " + position));
  }
  assert.equal(reads, 0);
  assert.equal(s.messages(alice, Object.assign(Object.create(null), roomA)).items.length, 1);
});

test("room input rejects injected fields, markup titles and missing bindings", () => {
  const h = host(), s = h.service;
  const creator = actor("fixture-creator", [{ role: "creator", projectId: "synthetic-project" }]);
  const title = "Synthetic room";
  const longest = "1234 ".repeat(23) + "12345";
  assert.equal(longest.length, 120);
  const hostile: readonly unknown[] = [
    null, "group", [], { title }, { kind: "public", title }, { kind: "group" },
    { kind: "group", title, ownerId: mallory.principalId }, { kind: "group", title, id: "room-a" },
    { kind: "group", title, projectId: "synthetic-project" }, { kind: "project", title },
    { kind: "holder-gated", title, projectId: "synthetic-project" }, { kind: "project", title, projectId: "a b" },
    ...["", " x", "x ", "a\nb", "**Bold** name", "<b>x</b>", "x\u202ey", longest + "6", 7].map(bad => ({ kind: "group", title: bad })),
  ];
  for (const [index, value] of hostile.entries()) {
    rejectedWithoutWrite(h, () => s.createRoom(creator, value as RoomInput), MessagingInputError, "input " + index);
    assert.throws(() => s.validateRoomInput(value as RoomInput), MessagingInputError, "preflight " + index);
  }
  const project = { kind: "project", title, projectId: "synthetic-project" } as const;
  const stranger = actor("fixture-stranger", [{ role: "creator", projectId: "other-project" }]);
  for (const who of [alice, stranger]) {
    rejectedWithoutWrite(h, () => s.createRoom(who, project), MessagingDenied, who.principalId);
  }
  assert.equal(s.createRoom(creator, project).ownerId, creator.principalId);
  assert.equal(s.createRoom(creator, { kind: "group", title: longest }).title, longest);
});

test("message text is bounded and refused before any write", () => {
  const h = host(), s = h.service;
  const longest = "1234 ".repeat(3_200);
  assert.equal(longest.length, 16_000);
  const note = s.send(alice, roomA, longest, "long-note");
  assert.equal(s.edit(alice, roomA, note.id, longest).revision, 2);
  for (const value of [longest + "5", "", "   \n ", 42, null, "a\u200bb", "a\u202eb", "a\u0000b", "<x>", "[x](javascript:alert)"]) {
    const text = value as string, label = "text " + JSON.stringify(value).slice(0, 40);
    rejectedWithoutWrite(h, () => s.send(alice, roomA, text), MessagingInputError, label);
    rejectedWithoutWrite(h, () => s.edit(alice, roomA, note.id, text), MessagingInputError, label);
    assert.throws(() => s.validateMessageText(text), MessagingInputError, label);
  }
});

test("duplicate identifiers conflict and keep the first record", () => {
  const h = host(), s = h.service;
  s.send(alice, roomA, "Synthetic note", "note");
  s.request(erin, alice.principalId, "request-1");
  rejectedWithoutWrite(h, () => s.createRoom(bob, group, "room-a"), MessagingConflict, "room id");
  assert.equal(s.room(alice, "room-a").ownerId, alice.principalId);
  // Message ids are global, so moderation lookups by id stay unambiguous.
  for (const scope of [roomA, roomB, dm]) {
    rejectedWithoutWrite(h, () => s.send(alice, scope, "Synthetic reuse", "note"), MessagingConflict, "message id");
  }
  rejectedWithoutWrite(h, () => s.openConversation(bob, carol.principalId, "dm-1"), MessagingConflict, "conversation id");
  rejectedWithoutWrite(h, () => s.request(erin, bob.principalId, "request-1"), MessagingConflict, "request id");
  rejectedWithoutWrite(h, () => s.decideRequest(alice, "request-1", "accepted", "dm-1"), MessagingConflict, "accept");
  assert.equal(s.requests(alice)[0]?.state, "pending");
  assert.equal(s.decideRequest(alice, "request-1", "accepted", "dm-2").state, "accepted");
});

test("a message cannot be changed through another room or a DM", () => {
  const h = host(), s = h.service;
  s.send(alice, roomA, "Synthetic original", "note");
  s.edit(alice, roomA, "note", "Synthetic revision");
  const through = (scope: MessageScope, messageId: string): readonly (() => unknown)[] => [
    () => s.edit(alice, scope, messageId, "Cross scope"),
    () => s.revertEdit(alice, scope, messageId, 1),
    () => s.setDeleted(alice, scope, messageId, true),
    () => s.setDeleted(alice, scope, messageId, false),
  ];
  for (const call of [...through(roomB, "note"), ...through(dm, "note"), ...through(roomA, "no-such-note")]) {
    rejectedWithoutWrite(h, call, MessagingDenied, "cross scope");
  }
  s.setDeleted(alice, roomA, "note", true);
  for (const scope of [roomB, dm]) {
    rejectedWithoutWrite(h, () => s.setDeleted(alice, scope, "note", false), MessagingDenied, "restore");
  }
  assert.equal(s.messages(bob, roomA).items[0]?.state, "deleted");
});

test("repeated membership, delete and restore calls append nothing", () => {
  const h = host(), s = h.service;
  s.send(alice, roomA, "Synthetic note", "note");
  const repeat = (call: () => unknown, appends: number, label: string) => {
    const before = h.repo.all().length;
    call();
    assert.equal(h.repo.all().length, before + appends, label);
  };
  repeat(() => s.setMembership(bob, "room-a", bob.principalId, true), 0, "rejoin");
  repeat(() => s.setMembership(alice, "room-a", bob.principalId, true), 0, "reinvite a member");
  repeat(() => s.setMembership(alice, "room-a", erin.principalId, true), 1, "invite");
  repeat(() => s.setMembership(alice, "room-a", erin.principalId, true), 0, "invite again");
  repeat(() => s.setDeleted(alice, roomA, "note", false), 0, "restore an active note");
  repeat(() => s.setDeleted(alice, roomA, "note", true), 1, "delete");
  repeat(() => s.setDeleted(alice, roomA, "note", true), 0, "delete again");
  repeat(() => s.setDeleted(alice, roomA, "note", false), 1, "restore");
  repeat(() => s.setDeleted(alice, roomA, "note", false), 0, "restore again");
});

test("unknown and private targets draw the same denial", () => {
  const h = host(), s = h.service;
  const probes: readonly ((roomId: string, dmId: string) => unknown)[] = [
    roomId => s.room(mallory, roomId),
    roomId => s.memberships(mallory, roomId),
    roomId => s.eligibility(mallory, roomId),
    roomId => s.setMembership(mallory, roomId, mallory.principalId, true),
    roomId => s.messages(mallory, { kind: "room", id: roomId }),
    roomId => s.events(mallory, { kind: "room", id: roomId }),
    roomId => s.send(mallory, { kind: "room", id: roomId }, "Synthetic probe"),
    (_, dmId) => s.messages(mallory, { kind: "dm", id: dmId }),
    (_, dmId) => s.send(mallory, { kind: "dm", id: dmId }, "Synthetic probe"),
  ];
  for (const probe of probes) {
    for (const [roomId, dmId] of [["room-a", "dm-1"], ["no-such-room", "no-such-dm"]] as const) {
      assert.throws(() => probe(roomId, dmId), { name: "MessagingDenied", message: "Messaging access denied" });
    }
  }
  rejectedWithoutWrite(h, () => s.openConversation(carol, carol.principalId), MessagingDenied, "self DM");
  rejectedWithoutWrite(h, () => s.request(erin, erin.principalId), MessagingDenied, "self request");
  rejectedWithoutWrite(h, () => s.decideRequest(mallory, "no-such-request", "blocked"), MessagingDenied, "unknown request");
});

test("send refuses by access, id, content and budget in that order", () => {
  const h = host({ accountMax: 3, requestMax: 1 }), s = h.service;
  s.send(alice, roomA, "Synthetic first", "note");
  const hostileCalls = () => {
    // Access outranks a taken id and bad content.
    rejectedWithoutWrite(h, () => s.send(mallory, roomA, "<x>", "note"), MessagingDenied, "access");
    rejectedWithoutWrite(h, () => s.send(alice, roomA, "<x>", "note"), MessagingConflict, "taken id");
    rejectedWithoutWrite(h, () => s.send(alice, roomA, "<x>", "fresh"), MessagingInputError, "content");
  };
  for (let attempt = 0; attempt < 5; attempt++) hostileCalls();
  // None of those refusals consumed budget: two charges remain.
  s.send(alice, roomA, "Synthetic second");
  s.send(alice, roomB, "Synthetic third");
  hostileCalls();
  const before = h.repo.all().length;
  for (const text of ["Synthetic fourth", "Synthetic fifth"]) {
    assert.throws(() => s.send(alice, roomA, text), (error: unknown) => {
      assert.ok(error instanceof MessagingRateLimited, String(error));
      assert.deepEqual([error.name, error.retryAfterSeconds, error.observedAt],
        ["MessagingRateLimited", 100, fixture.start]);
      return true;
    });
  }
  assert.equal(h.repo.all().length, before);
});
