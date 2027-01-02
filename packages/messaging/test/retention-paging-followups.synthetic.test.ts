// Synthetic data only: injected integer clocks, no real users, keys or funds.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { encodeCursor, type Page } from "@bark/api";
import {
  InMemoryCommunityRepository, SocialBackend,
  type AbusePolicy, type CommunityIdentity, type CommunityRepository,
} from "@bark/community";
import { MessagingBackend, type MessagingBackendOptions } from "../src/backend.js";
import {
  MessagingConflict, MessagingDenied, MessagingInputError, MessagingRateLimited, MessagingService, messagingPageScope,
} from "../src/service.js";
import type { MessageScope, MessagingOptions, MessagingRecord } from "../src/types.js";

const NOW = 1_700_000_000;
/** The last second that a JavaScript Date can show. */
const LAST = 8_640_000_000_000;
/** The widest retention whose deadline stays exact up to that second. */
const WIDEST = Number.MAX_SAFE_INTEGER - LAST;

const iso = () => "2026-01-01T00:00:00.000Z";
const actor = (principalId: string): CommunityIdentity =>
  ({ principalId, credential: { id: "credential-" + principalId, scopes: ["read"] }, roles: [], chatProjects: [] });
const alice = actor("synthetic-alice"), bob = actor("synthetic-bob"), carol = actor("synthetic-carol");
const group = { kind: "group", title: "Synthetic group" } as const;
const roomA = { kind: "room", id: "room-a" } as const, roomB = { kind: "room", id: "room-b" } as const;
const LISTS = ["messages", "events"] as const;
type List = typeof LISTS[number];

const settings = (overrides: Partial<MessagingOptions> = {}): MessagingOptions => ({
  retentionSeconds: 1_000, windowSeconds: 10, accountMax: 500, roomMax: 500, requestMax: 5, inviteMax: 500,
  relationship: () => "others", eligibility: () => ({ eligible: true, reason: "eligible" }), ...overrides,
});

/** Alice owns two rooms that Bob and Carol have joined. */
function world(overrides: Partial<MessagingOptions> = {}) {
  let at = NOW;
  const repo = new InMemoryCommunityRepository<MessagingRecord>(iso);
  const hidden = new Set<string>(), blocked = new Set<string>();
  const open = (more: Partial<MessagingOptions> = {}) => new MessagingService(repo, () => at, settings({
    moderation: id => hidden.has(id),
    relationship: (_identity, peerId) => blocked.has(peerId) ? "blocked" : "others", ...overrides, ...more,
  }));
  const service = open();
  for (const { id } of [roomA, roomB]) {
    service.createRoom(alice, group, id);
    for (const guest of [bob, carol]) {
      service.setMembership(alice, id, guest.principalId, true);
      service.setMembership(guest, id, guest.principalId, true);
    }
  }
  return { service, open, repo, hidden, blocked, move: (seconds: number) => { at += seconds; } };
}

type Entry = { readonly id: string; readonly messageId?: string };
/** The message that an entry of either list belongs to. */
const about = (entry: Entry): string => entry.messageId ?? entry.id;
const read = (s: MessagingService, list: List, after?: string, limit = 200, scope: MessageScope = roomA): Page<Entry> =>
  s[list](bob, scope, { after, limit });
/** Every entry from `after` to the end of the list. */
function walk(s: MessagingService, list: List, after: string | undefined, limit: number): Entry[] {
  const seen: Entry[] = [];
  for (let pages = 0; pages < 50; pages++) {
    const page = read(s, list, after, limit);
    seen.push(...page.items);
    if (page.nextCursor === undefined) return seen;
    after = page.nextCursor;
  }
  return assert.fail("paging did not end");
}

const callerErrors = [MessagingDenied, MessagingInputError, MessagingConflict, MessagingRateLimited];
/** A fault of the host. A sender must never see it as one of the caller errors. */
const hostFault = (message: string) => (error: unknown): boolean => {
  assert.ok(error instanceof Error && !callerErrors.some(type => error instanceof type), String(error));
  assert.equal(error.message, message);
  return true;
};

// ---------------------------------------------------------------------------
// Retention

test("a retention that can overflow is refused before the journal is touched", () => {
  const untouched: CommunityRepository<MessagingRecord> = {
    all: () => assert.fail("read"), get: () => assert.fail("read"), append: () => assert.fail("written"),
  };
  // The middle values still fit at NOW. They would only fail for a later sender.
  for (const retentionSeconds of [WIDEST + 1, Number.MAX_SAFE_INTEGER - NOW - 1, Number.MAX_SAFE_INTEGER - NOW, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => new MessagingService(untouched, () => assert.fail("clock read"), settings({ retentionSeconds })),
      MessagingInputError, String(retentionSeconds));
    assert.throws(() => MessagingService.memory(() => NOW, settings({ retentionSeconds })), MessagingInputError);
  }
});

test("the widest retention gives an exact deadline up to the last clock second", () => {
  let at = NOW;
  const repo = new InMemoryCommunityRepository<MessagingRecord>(iso);
  const s = new MessagingService(repo, () => at, settings({ retentionSeconds: WIDEST }));
  s.createRoom(alice, group, roomA.id);
  assert.equal(s.send(alice, roomA, "Synthetic early note").expiresAt, NOW + WIDEST);
  at = LAST;
  assert.equal(s.send(alice, roomA, "Synthetic last note").expiresAt, Number.MAX_SAFE_INTEGER);
  assert.deepEqual(s.messages(alice, roomA).items.map(message => message.state), ["active", "active"]);

  // One second later no Date can show the time. That is a clock fault for everyone.
  at = LAST + 1;
  const before = repo.all();
  for (const call of [() => s.send(alice, roomA, "Synthetic late note"), () => s.messages(alice, roomA), () => s.expire(),
    () => new MessagingService(repo, () => at, settings())]) {
    assert.throws(call, hostFault("Messaging clock unavailable"));
  }
  assert.deepEqual(repo.all(), before);
  at = LAST;
  assert.equal(s.messages(alice, roomA).items.length, 2, "the refused reading is not remembered");
});

const backendOptions: MessagingBackendOptions = {
  retentionSeconds: 1_000, windowSeconds: 10, accountMax: 50, roomMax: 50, requestMax: 2, inviteMax: 50,
  holderFreshnessSeconds: 10, subscriptionFreshnessSeconds: 10,
};

test("the composed backend also refuses the same retention and leaves no journal file", t => {
  const folder = mkdtempSync(join(tmpdir(), "bark-messaging-retention-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const clock = () => NOW, social = SocialBackend.memory(clock);
  const paths = { domain: join(folder, "domain.jsonl"), moderation: join(folder, "moderation.jsonl") };
  for (const retentionSeconds of [WIDEST + 1, Number.MAX_SAFE_INTEGER, 0]) {
    const options = { ...backendOptions, retentionSeconds };
    assert.throws(() => MessagingBackend.memory(social, clock, options), MessagingInputError);
    assert.throws(() => MessagingBackend.file(paths, social, clock, options), MessagingInputError);
  }
  assert.deepEqual([existsSync(paths.domain), existsSync(paths.moderation)], [false, false]);
  const { service } = MessagingBackend.file(paths, social, clock, { ...backendOptions, retentionSeconds: WIDEST });
  service.createRoom(alice, group, roomA.id);
  assert.equal(service.send(alice, roomA, "Synthetic note").expiresAt, NOW + WIDEST);
});

// ---------------------------------------------------------------------------
// Paging

test("a walk resumes at its cursor whatever is hidden between two pages", () => {
  const w = world(), s = w.service;
  const ids = ["n0", "n1", "n2", "n3", "n4"];
  for (const id of ids) s.send(alice, roomA, "Synthetic note", id);
  s.edit(alice, roomA, "n1", "Synthetic revision");
  for (const list of LISTS) {
    const whole = walk(s, list, undefined, 200);
    assert.equal(whole.length, list === "messages" ? 5 : 6);
    for (const limit of [1, 2, 3]) {
      const first = read(s, list, undefined, limit);
      for (let mask = 0; mask < 1 << ids.length; mask++) {
        ids.forEach((id, bit) => { if (mask & 1 << bit) w.hidden.add(id); });
        // Exactly the older entries that are still visible: no repeat, no gap, no leak.
        assert.deepEqual(walk(s, list, first.nextCursor, limit), whole.slice(limit).filter(entry => !w.hidden.has(about(entry))),
          list + " limit " + limit + " hidden " + [...w.hidden].join(","));
        w.hidden.clear();
      }
    }
  }
});

const policy: AbusePolicy = {
  synthetic: true, windowSeconds: 20, duplicateWindowSeconds: 1, massMentionMin: 3, addressEdgeLength: 4,
  shortenerHosts: ["fixture-short.invalid"], protectedHosts: ["fixture-safe.invalid"],
  roomMax: 100, newAccountSeconds: 1, newAccountMax: 100, slowModeSeconds: 1,
};
/** Bob has read "newest" and "edge" on page one, and then `lose` happens to "edge". */
function lost(list: List, lose: (w: ReturnType<typeof world>) => void) {
  const w = world({ abuse: policy });
  // The older notes were sent under a longer retention, so they outlive the boundary.
  const longer = w.open({ retentionSeconds: 5_000 });
  for (const [s, author, id] of [
    [longer, alice, "old-1"], [longer, alice, "old-2"], [w.service, carol, "edge"], [w.service, alice, "newest"],
  ] as const) {
    s.send(author, roomA, "Synthetic " + id, id);
    w.move(2);
  }
  const { items, nextCursor } = read(w.service, list, undefined, 2);
  assert.deepEqual(items.map(about), ["newest", "edge"]);
  lose(w);
  const rest = read(w.service, list, nextCursor);
  assert.deepEqual(read(w.open(), list, nextCursor), rest, "the same answer after a reopen");
  return { rest: rest.items.map(about), start: read(w.service, list).items.map(about) };
}

test("a boundary keeps its position however it was hidden from the reader", () => {
  const hides: Record<string, Parameters<typeof lost>[1]> = {
    "moderation hide": w => { w.hidden.add("edge"); },
    "blocked author": w => { w.blocked.add(carol.principalId); },
    "abuse hold": w => { w.service.edit(carol, roomA, "edge", "Synthetic @one @two @three"); },
  };
  for (const [label, hide] of Object.entries(hides)) {
    for (const list of LISTS) assert.deepEqual(lost(list, hide).rest, ["old-2", "old-1"], label + " " + list);
  }
});

test("a withdrawn or expired boundary holds its message place and frees its old event place", () => {
  const ends: Record<string, Parameters<typeof lost>[1]> = {
    withdrawal: w => { w.service.setDeleted(carol, roomA, "edge", true); },
    expiry: w => { w.move(1_000); },
  };
  for (const [label, end] of Object.entries(ends)) {
    // The tombstone is still listed, so nothing is lost.
    assert.deepEqual(lost("messages", end).rest, ["old-2", "old-1"], label);
    // Unchanged privacy rule, pending Q05: a superseded event is no position any more.
    const events = lost("events", end);
    assert.deepEqual(events.rest, events.start, label);
  }
});

test("new entries and a lifted hide never move a kept cursor", () => {
  for (const list of LISTS) {
    const w = world(), s = w.service;
    for (const id of ["first", "second", "third"]) s.send(alice, roomA, "Synthetic note", id);
    const { nextCursor } = read(s, list, undefined, 2);
    w.hidden.add("second");
    s.send(alice, roomA, "Synthetic late note", "late");
    assert.deepEqual(read(s, list, nextCursor).items.map(about), ["first"], list);
    w.hidden.clear();
    assert.deepEqual(read(s, list, nextCursor).items.map(about), ["first"], list + " lifted");
  }
});

test("a cursor that names no entry of the list restarts it and tells nothing more", () => {
  const w = world(), s = w.service;
  // The other room's entries lie between these two, so a lookup across rooms would drop one.
  s.send(alice, roomA, "Synthetic note", "a-1");
  for (const id of ["b-1", "b-2", "b-3"]) s.send(alice, roomB, "Synthetic other", id);
  s.send(alice, roomA, "Synthetic note", "a-2");
  const foreign = { messages: "b-2", events: read(s, "events", undefined, 200, roomB).items[1]!.id };
  w.hidden.add("b-2");
  for (const list of LISTS) {
    const cursor = (position: string) => encodeCursor(position, messagingPageScope(bob.principalId, roomA, list));
    const start = read(s, list);
    assert.equal(start.items.length, 2);
    // A hidden entry of another room answers exactly like a position that never existed.
    for (const position of ["never-sent", foreign[list]]) assert.deepEqual(read(s, list, cursor(position)), start, list);
    for (const bad of ["", "!!", cursor("a-1") + "=", encodeCursor("a-1", messagingPageScope(alice.principalId, roomA, list))]) {
      assert.throws(() => read(s, list, bad), MessagingInputError);
    }
  }
});

test("a real owner hide and a real block keep the reader's place in the composed backend", () => {
  const clock = () => NOW, social = SocialBackend.memory(clock);
  for (const who of [alice, bob, carol]) {
    social.service.upsertProfile(who, { handle: who.principalId.replace("synthetic-", ""), displayName: who.principalId, bio: "Synthetic profile" });
  }
  const { service: s, moderation } = MessagingBackend.memory(social, clock, backendOptions);
  s.createRoom(alice, group, roomA.id);
  for (const guest of [bob, carol]) {
    s.setMembership(alice, roomA.id, guest.principalId, true);
    s.setMembership(guest, roomA.id, guest.principalId, true);
  }
  for (const [id, author] of [["n1", alice], ["n2", alice], ["n3", carol], ["n4", alice]] as const) {
    s.send(author, roomA, "Synthetic note", id);
  }
  const page = s.messages(bob, roomA, { limit: 2 }), feed = s.events(bob, roomA, { limit: 2 });
  const rest = () => [s.messages(bob, roomA, { after: page.nextCursor }).items.map(about),
    s.events(bob, roomA, { after: feed.nextCursor }).items.map(about)];
  assert.deepEqual(page.items.map(about), ["n4", "n3"]);
  assert.deepEqual(rest(), [["n2", "n1"], ["n2", "n1"]]);
  social.service.preference(bob, carol.principalId, "block", true);
  assert.deepEqual(rest(), [["n2", "n1"], ["n2", "n1"]], "blocked author");
  social.service.preference(bob, carol.principalId, "block", false);
  moderation.moderate(alice, "hide", "n3", "spam", "Synthetic action");
  assert.deepEqual(rest(), [["n2", "n1"], ["n2", "n1"]], "hidden boundary");
  moderation.moderate(alice, "hide-older", "n2", "spam", "Synthetic action");
  assert.deepEqual(rest(), [["n1"], ["n1"]], "hidden boundary and next entry");
});

// ---------------------------------------------------------------------------
// Ids

test("send refuses a lone surrogate anywhere in an id and writes nothing", () => {
  const w = world(), before = w.repo.all();
  for (const bad of ["\ud800", "\udfff", "\ud83d-note", "note-\ude00", "note\udbffnote", "\ude00\ud83d", "\ud83d\ud83d\ude00", "\ud83d\ude00\ude00"]) {
    assert.throws(() => w.service.send(alice, roomA, "Synthetic note", bad), MessagingInputError, JSON.stringify(bad));
  }
  assert.deepEqual(w.repo.all(), before);
});

test("every id that send accepts works as a page boundary", () => {
  const w = world(), s = w.service;
  const ids = ["note", "\u{1f600}", "\u{10ffff}", "\ud7ff\ue000", "\uffff".repeat(256), "\u{1f600}".repeat(128), "\"\\".repeat(128), "__proto__"];
  for (const id of ids) assert.equal(s.send(alice, roomA, "Synthetic note", id).id, id);
  for (const list of LISTS) assert.deepEqual(walk(s, list, undefined, 1).map(about), [...ids].reverse(), list);
});

test("a stored lone surrogate id is a journal fault and never reaches a page", () => {
  const w = world();
  w.service.send(alice, roomA, "Synthetic note", "note");
  const good = w.repo.all(), sent = good.at(-1);
  assert.ok(sent?.kind === "sent");
  const forged: readonly MessagingRecord[] = [
    { ...sent, message: { ...sent.message, id: "note-\ud800" } }, { ...sent, id: "event-\ud800" },
  ];
  const open = (last: MessagingRecord) => {
    const repo = new InMemoryCommunityRepository<MessagingRecord>(iso);
    for (const record of [...good.slice(0, -1), last]) repo.append(record);
    return new MessagingService(repo, () => NOW, settings());
  };
  assert.equal(open(sent).messages(bob, roomA).items.length, 1);
  for (const record of forged) assert.throws(() => open(record), hostFault("Invalid messaging journal"));
});
