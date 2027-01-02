/** Synthetic data only: injected integer clocks, no real users, keys or funds.
 * Unread counts and channel digests are held against what `messages` shows, and
 * a repository without `since` against how often it is read. */
import assert from "node:assert/strict";
import test from "node:test";
import { encodeCursor } from "@bark/api";
import {
  InMemoryCommunityRepository, SocialBackend, type AbusePolicy, type CommunityIdentity, type CommunityRepository,
} from "@bark/community";
import {
  MessagingBackend, MessagingDenied, MessagingInputError, MessagingService, messagingPageScope,
  type ChannelDigest, type ChannelDigestWindow, type ConversationSummary, type Message, type MessageScope, type MessagingOptions, type MessagingRecord,
} from "../src/index.js";

type Journal = CommunityRepository<MessagingRecord>;
const START = 1_700_000_000, RETENTION = 100;
const user = (principalId: string, chatProjects: string[] = []): CommunityIdentity =>
  ({ principalId, credential: { id: "synthetic-credential-" + principalId, scopes: ["read"] }, roles: [], chatProjects });
const people = ["synthetic-ann", "synthetic-ben", "synthetic-cat", "synthetic-dan"].map(name => user(name));
const [ann, ben, cat, dan] = people as [CommunityIdentity, CommunityIdentity, CommunityIdentity, CommunityIdentity];
const outsider = user("synthetic-outsider");
const staff: CommunityIdentity = { ...user("synthetic-staff"), roles: [{ role: "bark-moderator" }] };
const room = { kind: "room", id: "synthetic-room" } as const, other = { kind: "room", id: "synthetic-other" } as const;
const dm = { kind: "dm", id: "synthetic-dm" } as const, missing = { kind: "room", id: "synthetic-missing" } as const;
const everything = { from: 0, to: START + 10_000 } as const;
const policy: AbusePolicy = {
  synthetic: true, windowSeconds: 20, duplicateWindowSeconds: 20, massMentionMin: 3, addressEdgeLength: 4,
  shortenerHosts: ["short.example.test"], protectedHosts: ["trusted.example.test"],
  roomMax: 500, newAccountSeconds: 10, newAccountMax: 500, slowModeSeconds: 1,
};
const allowed = { eligible: true, reason: "eligible" } as const;

/** The same journal without `since`, counting how often it is read. */
function plain(journal: Journal) {
  const port = {
    reads: 0,
    all: (): readonly MessagingRecord[] => { port.reads++; return journal.all(); },
    get: (id: string) => journal.get(id),
    append: (record: MessagingRecord) => journal.append(record),
  };
  return port;
}
/** Ann owns two rooms that Ben, Cat and Dan have joined, and is a friend of Ben. */
function world(overrides: Partial<MessagingOptions> = {}, fallback = false) {
  const w = { at: START, onClock: () => {} };
  const journal = new InMemoryCommunityRepository<MessagingRecord>(() => "2026-01-01T00:00:00.000Z"), port = plain(journal);
  const hidden = new Set<string>(), blocked = new Set<string>();
  const pair = (a: string, b: string) => [a, b].sort().join(" ");
  const options: MessagingOptions = {
    retentionSeconds: RETENTION, windowSeconds: 1, accountMax: 500, roomMax: 500, requestMax: 5, inviteMax: 500,
    relationship: (identity, peerId) => blocked.has(pair(identity.principalId, peerId)) ? "blocked" :
      pair(identity.principalId, peerId) === pair(ann.principalId, ben.principalId) ? "friends" : "others",
    eligibility: () => allowed, moderation: id => hidden.has(id), ...overrides,
  };
  const open = (over: Journal = fallback ? port : journal) => new MessagingService(over, () => { w.onClock(); return w.at; }, options);
  const service = open();
  for (const { id } of [room, other]) {
    service.createRoom(ann, { kind: "group", title: "Synthetic" }, id);
    for (const guest of [ben, cat, dan]) {
      service.setMembership(ann, id, guest.principalId, true);
      service.setMembership(guest, id, guest.principalId, true);
    }
  }
  service.openConversation(ann, ben.principalId, dm.id);
  const say = (who: CommunityIdentity, id: string, scope: MessageScope = room) => service.send(who, scope, "Synthetic note " + id, id);
  return Object.assign(w, { journal, port, hidden, blocked, service, open, say,
    block: (a: CommunityIdentity, b: CommunityIdentity, on: boolean) => {
      if (on) blocked.add(pair(a.principalId, b.principalId)); else blocked.delete(pair(a.principalId, b.principalId));
    } });
}
const cursorOf = (viewer: CommunityIdentity, messageId: string, scope: MessageScope = room, list: "messages" | "events" = "messages") =>
  encodeCursor(messageId, messagingPageScope(viewer.principalId, scope, list));
const closed = (scope: MessageScope, observedAt = START): ConversationSummary =>
  ({ scope, observedAt, readable: false, visible: null, unread: null, latestVisibleAt: null, readCursor: null });
const removal = (at: number, principalId: string): MessagingRecord => ({ id: "synthetic-removal", at, actorId: ann.principalId, kind: "membership",
  membership: { roomId: room.id, principalId, state: "left", updatedAt: at } });
/** All that `messages` shows this viewer, newest first. */
function shown(service: MessagingService, viewer: CommunityIdentity, scope: MessageScope): Message[] {
  const rows: Message[] = [];
  for (let after: string | undefined; ;) {
    const page = service.messages(viewer, scope, { after, limit: 7 });
    rows.push(...page.items);
    if (page.nextCursor === undefined) return rows;
    after = page.nextCursor;
  }
}

// ---------------------------------------------------------------------------
// Conversation summary

test("a summary counts what a reader can see and what others wrote after the read cursor", () => {
  const w = world(), s = w.service;
  assert.deepEqual(s.conversationSummary(ben, room),
    { scope: room, observedAt: START, readable: true, visible: 0, unread: null, latestVisibleAt: null, readCursor: null }, "an empty channel");
  w.say(ann, "m1"); w.at += 1;
  w.say(cat, "m2"); w.say(ann, "elsewhere", other); w.say(ann, "private", dm); w.at += 1;
  w.say(ben, "m3"); w.say(dan, "m4"); w.at += 5;
  // No cursor says nothing about what Ben has read, so the count is unknown and not 4.
  const first = s.conversationSummary(ben, room);
  assert.deepEqual(first, { scope: room, observedAt: START + 7, readable: true, visible: 4, unread: null,
    latestVisibleAt: START + 2, readCursor: cursorOf(ben, "m4") });
  // Ben's own m3 is never unread to Ben, but it is to Ann.
  assert.deepEqual(["m1", "m2", "m3", "m4"].map(id => s.conversationSummary(ben, room, cursorOf(ben, id)).unread), [2, 1, 1, 0]);
  assert.deepEqual(["m1", "m2", "m3", "m4"].map(id => s.conversationSummary(ann, room, cursorOf(ann, id)).unread), [3, 2, 1, 0]);

  // The returned cursor marks everything as read, and a page cursor works as well.
  assert.equal(s.conversationSummary(ben, room, first.readCursor!).unread, 0);
  assert.equal(s.conversationSummary(ben, room, s.messages(ben, room, { limit: 3 }).nextCursor).unread, 1);
  w.say(cat, "m5"); w.say(ben, "m6");
  s.edit(ann, room, "m1", "Synthetic edit"); // an edit is not a new message
  const next = s.conversationSummary(ben, room, first.readCursor!);
  assert.deepEqual([next.visible, next.unread, next.latestVisibleAt, next.readCursor], [6, 1, START + 7, cursorOf(ben, "m6")]);
  assert.deepEqual(s.conversationSummary(ben, dm, cursorOf(ben, "private", dm)),
    { scope: dm, observedAt: START + 7, readable: true, visible: 1, unread: 0, latestVisibleAt: START + 1, readCursor: cursorOf(ben, "private", dm) });
});

test("an unknown read position gives an unknown unread count, and a foreign or malformed cursor is refused", () => {
  const w = world(), s = w.service;
  w.say(ann, "m1"); w.say(ann, "elsewhere", other);
  const before = w.journal.all();
  for (const id of ["never-sent", "elsewhere"]) {
    const { visible, unread, readCursor } = s.conversationSummary(ben, room, cursorOf(ben, id));
    assert.deepEqual([visible, unread, readCursor], [1, null, cursorOf(ben, "m1")], id);
  }
  const refused = ["", "!!", cursorOf(ben, "m1") + "=", cursorOf(ann, "m1"), cursorOf(ben, "m1", other),
    cursorOf(ben, "m1", { kind: "dm", id: room.id }), cursorOf(ben, "m1", room, "events"), encodeCursor("m1"), null, 7, {}];
  for (const bad of refused) for (const viewer of [ben, outsider])
    assert.throws(() => s.conversationSummary(viewer, room, bad as string), MessagingInputError, String(bad));
  for (const bad of [null, "room", { kind: "group", id: room.id }, { kind: "room" }, { ...room, extra: 1 }, { kind: "room", id: " " }])
    for (const run of [() => s.conversationSummary(ben, bad as MessageScope), () => s.channelDigest(ben, bad as MessageScope, everything)])
      assert.throws(run, MessagingInputError);
  const noScope = { ...ben, credential: { id: "synthetic-credential", scopes: [] } };
  assert.throws(() => s.conversationSummary(noScope, room), MessagingDenied);
  assert.throws(() => s.channelDigest(noScope, room, everything), MessagingDenied);
  assert.deepEqual(w.journal.all(), before);
});

test("a message that the reader may not see leaves no trace in the summary or the digest", () => {
  const ways: Record<string, (w: ReturnType<typeof world>) => void> = {
    withdrawn: w => w.service.setDeleted(cat, room, "gone", true),
    hidden: w => { w.hidden.add("gone"); },
    blocked: w => w.block(ben, cat, true),
  };
  const views = (w: ReturnType<typeof world>, viewer = ben) => [undefined, "m1", "m2"].map(id =>
    w.service.conversationSummary(viewer, room, id && cursorOf(viewer, id))).concat(w.service.channelDigest(viewer, room, everything) as never);
  for (const [way, remove] of Object.entries(ways)) {
    const w = world();
    w.say(ann, "m1"); w.say(dan, "m2"); w.at += 3;
    const before = views(w);
    w.say(cat, "gone");
    assert.equal(w.service.conversationSummary(ben, room, cursorOf(ben, "m2")).unread, 1, way);
    remove(w);
    assert.deepEqual(views(w), before, way);
  }
  // A held message is invisible to everyone, its author included.
  const held = world({ abuse: policy });
  held.say(ann, "m1"); held.say(dan, "m2"); held.at += 3;
  const readers = [ben, cat], before = readers.map(viewer => views(held, viewer));
  held.service.send(cat, room, "Synthetic @one @two @three", "gone");
  assert.equal(held.service.ownAbuseHolds(cat).length, 1);
  assert.deepEqual(readers.map(viewer => views(held, viewer)), before);

  // At its deadline a message stops counting, and it is no longer the latest.
  const w = world();
  w.say(cat, "old"); w.at += 1; w.say(ann, "new"); w.at = START + RETENTION - 1;
  assert.equal(w.service.conversationSummary(ben, room).visible, 2);
  w.at += 1;
  const { visible, latestVisibleAt } = w.service.conversationSummary(ben, room);
  assert.deepEqual([visible, latestVisibleAt], [1, START + 1]);
  assert.deepEqual(w.service.channelDigest(ben, room, everything).authors.map(a => a.authorId), [ann.principalId]);
  w.at += 1;
  assert.deepEqual(w.service.conversationSummary(ben, room, cursorOf(ben, "old")),
    { scope: room, observedAt: w.at, readable: true, visible: 0, unread: 0, latestVisibleAt: null, readCursor: cursorOf(ben, "old") });
  assert.equal(w.service.channelDigest(ben, room, everything).messageCount, 0);
});

test("a read position holds after its message has gone, and the new cursor is never behind it", () => {
  const ways: Record<string, (w: ReturnType<typeof world>) => void> = {
    hidden: w => { w.hidden.add("m3"); }, blocked: w => w.block(ben, cat, true),
    withdrawn: w => w.service.setDeleted(cat, room, "m3", true),
  };
  for (const [way, remove] of Object.entries(ways)) {
    const w = world(), s = w.service;
    for (const [who, id] of [[ann, "m1"], [dan, "m2"], [cat, "m3"]] as const) w.say(who, id);
    const read = s.conversationSummary(ben, room).readCursor!;
    remove(w);
    const now = s.conversationSummary(ben, room, read);
    assert.deepEqual([now.visible, now.unread, now.readCursor], [2, 0, read], way);
    w.say(ann, "m4");
    assert.deepEqual([s.conversationSummary(ben, room, read).unread, s.conversationSummary(ben, room, read).readCursor], [1, cursorOf(ben, "m4")], way);
  }
});

test("a channel that may not be read looks like a missing one, and its messages are never looked at", () => {
  let asked = 0, eligible = true;
  const w = world({ moderation: () => { asked++; return false; },
    eligibility: (_room, identity) => identity.principalId !== dan.principalId || eligible ? allowed : { eligible: false, reason: "not-subscribed" } }), s = w.service;
  w.say(ann, "m1"); w.say(ann, "private", dm);
  s.setMembership(cat, room.id, cat.principalId, false);
  s.setMembership(ann, room.id, outsider.principalId, true); // only invited
  eligible = false;
  asked = 0;
  const length = w.journal.all().length;
  const refused = (viewer: CommunityIdentity, scope: MessageScope, label: string) => {
    for (const cursor of [undefined, cursorOf(viewer, "m1", scope), cursorOf(viewer, "never-sent", scope)])
      assert.deepEqual(s.conversationSummary(viewer, scope, cursor), closed(scope), label);
    assert.throws(() => s.channelDigest(viewer, scope, everything), MessagingDenied, label);
    assert.throws(() => s.messages(viewer, scope), MessagingDenied, label);
  };
  refused(cat, room, "left"); refused(outsider, room, "invited"); refused(staff, room, "staff"); refused(dan, room, "not eligible");
  refused(cat, dm, "not a participant"); refused(staff, dm, "staff");
  refused(ben, missing, "missing room"); refused(ben, { kind: "dm", id: "synthetic-missing" }, "missing dm");
  w.block(ann, ben, true);
  refused(ben, dm, "blocked"); refused(ann, dm, "blocked");
  assert.deepEqual([asked, w.journal.all().length], [0, length]);
  w.block(ann, ben, false);
  eligible = true;
  assert.equal(s.conversationSummary(dan, room).visible, 1);
  assert.equal(s.conversationSummary(ben, dm).visible, 1);
});

test("access that ends while the host answers about messages releases nothing", () => {
  for (const scope of [room, dm]) {
    let ended = false, armed = false;
    const w = world({ moderation: () => { if (armed) ended = true; return false; },
      eligibility: () => ended ? { eligible: false, reason: "unavailable" } : allowed,
      relationship: () => ended ? "blocked" : "friends" });
    w.say(ann, "m1", scope);
    armed = true;
    assert.deepEqual(w.service.conversationSummary(ben, scope), closed(scope));
    ended = false;
    assert.throws(() => w.service.channelDigest(ben, scope, everything), MessagingDenied);
    armed = ended = false;
    assert.equal(w.service.conversationSummary(ben, scope).visible, 1);
  }
});

test("a failing host source is an error, never an answer that the reader has no access", () => {
  let broken = false;
  const fail = () => { if (broken) throw new Error("synthetic outage"); };
  for (const [scope, overrides] of [
    [room, { eligibility: () => { fail(); return allowed; } }], [dm, { relationship: () => { fail(); return "friends"; } }],
    [room, { moderation: () => { fail(); return false; } }],
  ] as [MessageScope, Partial<MessagingOptions>][]) {
    broken = false;
    const w = world(overrides);
    w.say(ann, "m1", scope);
    broken = true;
    assert.throws(() => w.service.conversationSummary(ben, scope), /synthetic outage/);
    assert.throws(() => w.service.channelDigest(ben, scope, everything), /synthetic outage/);
  }
});

// ---------------------------------------------------------------------------
// Channel digest

test("a digest groups a half-open window by author and keeps its totals when the list is cut", () => {
  const w = world(), s = w.service;
  for (const [who, id, seconds] of [[ann, "a0", 1], [ben, "b1", 0], [ann, "a1", 2], [cat, "c1", 0], [cat, "c2", 1], [dan, "d1", 0], [ben, "b2", 1], [ann, "a2", 0]] as const) {
    w.say(who, id); w.at += seconds;
  }
  w.say(ann, "elsewhere", other); w.say(ann, "private", dm);
  // Seconds: a0 is at 0, b1 and a1 at 1, c1 and c2 at 3, d1 and b2 at 4, and a2 is at 5.
  const entry = (who: CommunityIdentity, messages: number, first: number, latest: number, latestMessageId: string) =>
    ({ authorId: who.principalId, messages, firstAt: START + first, latestAt: START + latest, latestMessageId });
  const window: ChannelDigestWindow = Object.freeze({ from: START + 1, to: START + 5 }), scope = Object.freeze({ ...room });
  const full = s.channelDigest(dan, scope, window);
  assert.deepEqual(full, { scope: room, from: START + 1, to: START + 5, observedAt: START + 5, partial: false, messageCount: 6, authorCount: 4, authors: [
    entry(ben, 2, 1, 4, "b2"), entry(cat, 2, 3, 3, "c2"), entry(dan, 1, 4, 4, "d1"), entry(ann, 1, 1, 1, "a1") ] });
  assert.deepEqual(s.channelDigest(dan, room, { ...window, limit: 1 }), { ...full, authors: full.authors.slice(0, 1) });
  assert.deepEqual(s.channelDigest(dan, room, { ...window, limit: 200 }), full);
  // Equal counts and times fall back to the author id.
  const tied = s.channelDigest(dan, room, { from: START + 1, to: START + 2 });
  assert.deepEqual(tied.authors.map(a => a.authorId), [ann.principalId, ben.principalId]);
  assert.deepEqual(s.channelDigest(ann, dm, everything).authors, [entry(ann, 1, 5, 5, "private")]);
  assert.doesNotMatch(JSON.stringify(full), /Synthetic note/, "no text");
  // The answer belongs to the caller: changing it changes nothing in the service.
  const kept = structuredClone(full);
  for (const author of full.authors) Object.assign(author, { authorId: "changed", messages: 0 });
  Object.assign(full.scope, { id: "changed" });
  assert.deepEqual(s.channelDigest(dan, room, window), kept);
});

test("a digest is partial when its window is open or reaches behind the retention", () => {
  const w = world(), s = w.service;
  w.say(ann, "m1"); w.at += RETENTION - 1;
  const partial = (from: number, to: number) => { const d = s.channelDigest(ben, room, { from: w.at + from, to: w.at + to }); return [d.partial, d.messageCount]; };
  // A message exactly as old as the retention has just expired.
  assert.deepEqual(partial(1 - RETENTION, 0), [false, 1]);
  assert.deepEqual(partial(-RETENTION, 0), [true, 1]);
  assert.deepEqual(partial(1 - RETENTION, 1), [true, 1], "more can still be sent in this second");
  assert.deepEqual(partial(10, 20), [true, 0], "a window that has not begun");
  w.at += 1;
  assert.deepEqual(partial(1 - RETENTION, 0), [false, 0]);
});

test("a digest refuses a malformed window before it reads the journal", () => {
  const w = world({}, true), s = w.service, good = { from: START, to: START + 1 };
  w.port.reads = 0;
  for (const bad of [null, undefined, 7, "window", [], {}, { from: START }, { to: START }, { from: START, to: START }, { from: START + 1, to: START },
    { from: -1, to: START }, { from: 0.5, to: START }, { from: NaN, to: START }, { from: 0, to: Infinity }, { from: "0", to: START }, { from: 0, to: 2 ** 53 },
    ...[0, -1, 201, 1.5, NaN, Infinity, "5", null].map(limit => ({ ...good, limit }))])
    assert.throws(() => s.channelDigest(ben, room, bad as ChannelDigestWindow), MessagingInputError, JSON.stringify(bad));
  assert.equal(w.port.reads, 0);
  assert.equal(s.channelDigest(ben, room, good).messageCount, 0);
});

test("one read asks the host once per author and once for the moderation view", () => {
  let relationships = 0, views = 0;
  const w = world({ relationship: () => { relationships++; return "friends"; }, moderation: () => false,
    moderationSnapshot: () => { views++; return id => id === "hidden-1"; } });
  for (let i = 0; i < 12; i++) w.say(people[i % 4]!, i === 1 ? "hidden-1" : "m" + i);
  relationships = views = 0;
  assert.equal(w.service.conversationSummary(ann, room).visible, 11);
  assert.deepEqual([relationships, views], [3, 1]);
  assert.equal(w.service.channelDigest(ann, room, everything).messageCount, 11);
  assert.deepEqual([relationships, views], [6, 2]);
});

// ---------------------------------------------------------------------------
// Both against `messages`, and the composed backend

test("random channels: summary and digest agree with the message list, also without since", () => {
  let summaries = 0, unreadable = 0, unreadSeen = 0, cut = 0;
  for (let seed = 1; seed <= 4; seed++) {
    let x = seed * 7919;
    const random = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 12) % n; };
    const pick = <T>(rows: readonly T[]): T => rows[random(rows.length)]!;
    const w = world(seed % 2 ? { abuse: policy } : {}), { service } = w, fallback = w.open(w.port), sent: Message[] = [];
    for (let step = 0; step < 90; step++) {
      w.at += random(3) ? 1 : random(20);
      const target = sent.length ? pick(sent.slice(-12)) : undefined, author = people.find(p => p.principalId === target?.authorId);
      try {
        switch (random(9)) {
          case 0: if (target) service.setDeleted(author!, target.scope, target.id, random(3) > 0); break;
          case 1: if (target && !w.hidden.delete(target.id)) w.hidden.add(target.id); break;
          case 2: { const a = pick(people), b = pick(people); if (a !== b) w.block(a, b, random(2) > 0); break; }
          case 3: { const guest = pick([cat, dan]); service.setMembership(random(2) ? ann : guest, room.id, guest.principalId, random(3) > 0); break; }
          default: {
            const scope = pick([room, room, other, dm]);
            sent.push(service.send(pick(scope === dm ? [ann, ben] : people), scope, random(8) ? "Synthetic " + step : "Synthetic @one @two @three", "m" + step));
          }
        }
      } catch (error) { if (!(error instanceof Error && error.name.startsWith("Messaging"))) throw error; }

      const viewer = pick(people), scope = pick([room, room, other, dm]), order = sent.filter(m => m.scope.id === scope.id).map(m => m.id);
      const mark = order.length && random(5) ? pick(order) : undefined, label = `seed ${seed} step ${step}`;
      const window = { from: w.at - 1 - random(RETENTION + 20), to: w.at - random(10) + 1, limit: 1 + random(4) };
      const answers = [service, fallback].map(s => {
        let digest: ChannelDigest | "denied";
        try { digest = s.channelDigest(viewer, scope, window.from < window.to ? window : { ...window, from: 0 }); }
        catch (error) { if (!(error instanceof MessagingDenied)) throw error; digest = "denied"; }
        return { summary: s.conversationSummary(viewer, scope, mark && cursorOf(viewer, mark, scope)), digest };
      });
      assert.deepEqual(answers[1], answers[0], label + ", without since");
      const { summary, digest } = answers[0]!;
      let list: Message[];
      try { list = shown(service, viewer, scope).filter(m => m.state === "active"); }
      catch (error) {
        if (!(error instanceof MessagingDenied)) throw error;
        assert.deepEqual([summary, digest], [closed(scope, w.at), "denied"], label);
        unreadable++;
        continue;
      }
      const after = (id: string) => mark !== undefined && order.indexOf(id) > order.indexOf(mark), latest = list[0];
      const unread = list.filter(m => after(m.id) && m.authorId !== viewer.principalId).length;
      const end = mark !== undefined && !(latest && after(latest.id)) ? mark : latest?.id;
      assert.deepEqual(summary, { scope, observedAt: w.at, readable: true, visible: list.length, unread: mark === undefined ? null : unread,
        latestVisibleAt: latest?.createdAt ?? null, readCursor: end === undefined ? null : cursorOf(viewer, end, scope) }, label);
      summaries++; if (unread > 0) unreadSeen++;

      assert.ok(digest !== "denied");
      const inside = list.filter(m => m.createdAt >= digest.from && m.createdAt < digest.to);
      const authors = people.map(p => p.principalId).filter(id => inside.some(m => m.authorId === id)).map(authorId => {
        const own = inside.filter(m => m.authorId === authorId);
        return { authorId, messages: own.length, firstAt: own.at(-1)!.createdAt, latestAt: own[0]!.createdAt, latestMessageId: own[0]!.id };
      });
      const place = (a: typeof authors[number]) => authors.filter(b => b.messages > a.messages || (b.messages === a.messages &&
        (b.latestAt > a.latestAt || (b.latestAt === a.latestAt && b.authorId < a.authorId)))).length;
      assert.deepEqual([digest.messageCount, digest.authorCount], [inside.length, authors.length], label);
      assert.deepEqual(digest.authors, Array.from(authors, (_, i) => authors.find(a => place(a) === i)).slice(0, window.limit), label);
      if (authors.length > window.limit) cut++;
    }
  }
  assert.ok(summaries > 200 && unreadable > 20 && unreadSeen > 50 && cut > 20, JSON.stringify({ summaries, unreadable, unreadSeen, cut }));
});

test("in the composed backend a project grant, a block and an owner hide decide both reads", () => {
  let at = START;
  const project = "synthetic-project", owner: CommunityIdentity = { ...user("synthetic-ann", [project]), roles: [{ role: "creator", projectId: project }] };
  const reader = user("synthetic-ben", [project]), writer = user("synthetic-cat", [project]);
  const social = SocialBackend.memory(() => at);
  for (const [i, who] of [owner, reader, writer].entries())
    social.service.upsertProfile(who, { handle: "synthetic" + i, displayName: "Synthetic", bio: "Synthetic profile" });
  const { service: s, moderation } = MessagingBackend.memory(social, () => at, {
    retentionSeconds: RETENTION, windowSeconds: 60, accountMax: 20, roomMax: 40, requestMax: 2, inviteMax: 20, holderFreshnessSeconds: 10, subscriptionFreshnessSeconds: 10 });
  s.createRoom(owner, { kind: "project", projectId: project, title: "Synthetic" }, room.id);
  for (const guest of [reader, writer]) { s.setMembership(owner, room.id, guest.principalId, true); s.setMembership(guest, room.id, guest.principalId, true); }
  for (const [who, id] of [[owner, "m1"], [writer, "m2"], [owner, "m3"], [writer, "m4"]] as const) { at += 1; s.send(who, room, "Synthetic " + id, id); }
  const look = (who = reader) => {
    const { readable, visible, unread, latestVisibleAt } = s.conversationSummary(who, room, cursorOf(who, "m1"));
    return [readable, visible, unread, latestVisibleAt, readable && s.channelDigest(who, room, everything).authors.map(a => a.messages)];
  };
  assert.deepEqual(look(), [true, 4, 3, START + 4, [2, 2]]);
  moderation.moderate(owner, "synthetic-hide", "m3", "spam", "Synthetic action");
  assert.deepEqual(look(), [true, 3, 2, START + 4, [2, 1]]);
  social.service.preference(reader, writer.principalId, "block", true);
  assert.deepEqual(look(), [true, 1, 0, START + 1, [1]]);
  social.service.preference(reader, writer.principalId, "block", false);
  moderation.reverse(owner, "synthetic-unhide", "synthetic-hide", "Synthetic reversal");
  assert.deepEqual(look(), [true, 4, 3, START + 4, [2, 2]]);
  assert.deepEqual(look(user("synthetic-ben")), [false, null, null, null, false], "the project grant has ended");

  // A direct conversation follows its consent: an accepted request opens it, and a block closes it.
  s.request(writer, reader.principalId, "synthetic-request");
  s.decideRequest(reader, "synthetic-request", "accepted", dm.id);
  s.send(writer, dm, "Synthetic private", "p1");
  assert.equal(s.conversationSummary(reader, dm).visible, 1);
  assert.deepEqual(s.conversationSummary(owner, dm), closed(dm, at));
  s.decideRequest(reader, "synthetic-request", "blocked");
  for (const who of [reader, writer]) {
    assert.deepEqual(s.conversationSummary(who, dm), closed(dm, at));
    assert.throws(() => s.channelDigest(who, dm, everything), MessagingDenied);
  }
});

// ---------------------------------------------------------------------------
// A repository without `since`

test("without since a read looks at the journal twice, a write three times, an expiry once more", () => {
  const w = world({}, true), s = w.service, reads = (run: () => unknown) => { w.port.reads = 0; run(); return w.port.reads; };
  w.say(ann, "m1"); w.at += 1; w.say(ann, "m2"); w.at += 1;
  // One look before the clock is read and one after it. Host code runs before a write, so that takes one more.
  assert.deepEqual({
    messages: reads(() => s.messages(ben, room)), events: reads(() => s.events(ben, room)), room: reads(() => s.room(ben, room.id)),
    summary: reads(() => s.conversationSummary(ben, room)), digest: reads(() => s.channelDigest(ben, room, everything)),
    metrics: reads(() => s.abuseMetrics(staff)), open: reads(() => w.open()),
    send: reads(() => w.say(ben, "m3")), edit: reads(() => s.edit(ben, room, "m3", "Synthetic edit")),
    revert: reads(() => s.revertEdit(ben, room, "m3", 1)), withdraw: reads(() => s.setDeleted(ben, room, "m3", true)),
    restore: reads(() => s.setDeleted(ben, room, "m3", false)), direct: reads(() => w.say(ben, "p1", dm)),
  }, { messages: 2, events: 2, room: 2, summary: 2, digest: 2, metrics: 1, open: 2, send: 3, edit: 3, revert: 3, withdraw: 3, restore: 3, direct: 3 });
  w.at = START + RETENTION + 1;
  assert.equal(reads(() => assert.equal(s.expire(), 2)), 4);
  assert.deepEqual(s.messages(ben, room).items, w.open(w.journal).messages(ben, room).items);
});

test("without since a write from inside a host call still counts in the call that made it", () => {
  for (const by of ["journal", "other instance", "same instance"]) {
    const remove = (w: ReturnType<typeof world>) => by === "journal" ? w.journal.append(removal(w.at, ben.principalId)) :
      void (by === "same instance" ? w.service : w.open(w.journal)).setMembership(ann, room.id, ben.principalId, false);
    const once = (w: ReturnType<typeof world>) => { w.onClock = () => { w.onClock = () => {}; remove(w); }; };
    const calls: Record<string, (s: MessagingService) => unknown> = {
      messages: s => s.messages(ben, room), send: s => s.send(ben, room, "Synthetic late", "late"),
      digest: s => s.channelDigest(ben, room, everything), summary: s => { if (!s.conversationSummary(ben, room).readable) throw new MessagingDenied(); },
    };
    for (const [name, call] of Object.entries(calls)) {
      const w = world({}, true);
      w.say(ann, "m1");
      once(w);
      assert.throws(() => call(w.service), MessagingDenied, `${name}, ${by}`);
    }
    // A send asks for eligibility after the state was read, so only the last look can see this removal.
    let armed = false;
    const w: ReturnType<typeof world> = world({ eligibility: () => { if (armed) { armed = false; remove(w); } return allowed; } }, true);
    armed = true;
    const length = w.journal.all().length;
    assert.throws(() => w.say(ben, "late"), MessagingInputError, by);
    assert.equal(w.journal.all().length, length + 1, "only the removal was written");
    assert.throws(() => w.open().messages(ben, room), MessagingDenied, "the journal is still valid and says that Ben left");
  }
});

test("without since a sweep inside the clock and a deadline passed during the read both count once", () => {
  const w = world({}, true), s = w.service;
  w.say(ann, "m1"); w.say(ann, "m2");
  w.at += RETENTION;
  let nested = 0;
  w.onClock = () => { w.onClock = () => {}; nested = s.expire(); };
  assert.equal(s.conversationSummary(ben, room).visible, 0);
  assert.equal(nested, 2);
  assert.deepEqual(w.journal.all().flatMap(r => r.kind === "expired" ? [r.messageId] : []), ["m1", "m2"]);

  const v = world({}, true), all = v.port.all;
  v.say(ann, "m1");
  v.at += RETENTION - 1;
  v.port.all = () => { const rows = all(); v.port.all = all; v.at += 1; return rows; };
  assert.deepEqual(v.service.messages(ben, room).items.map(m => [m.state, m.content]), [["expired", undefined]]);
});

test("without since a journal that changes its past inside one call is refused, and nothing is written", () => {
  for (const [name, looks] of [["messages", 2], ["send", 3]] as const) for (let at = 2; at <= looks; at++) {
    for (const change of ["altered", "shortened"]) {
      const w = world({}, true), all = w.port.all;
      w.say(ann, "m1");
      let look = 0;
      w.port.all = () => {
        const rows = [...all()];
        if (++look < at) return rows;
        return change === "shortened" ? rows.slice(0, -1) : rows.map(r => r.kind === "room" ? { ...r, room: { ...r.room, title: "Altered" } } : r);
      };
      const length = w.journal.all().length;
      assert.throws(() => name === "send" ? w.say(ben, "late") : w.service.messages(ben, room), /Invalid messaging journal/, `${name}, look ${at}, ${change}`);
      assert.equal(look, at);
      assert.equal(w.journal.all().length, length);
      w.port.all = all;
      assert.equal(w.service.conversationSummary(ben, room).visible, 1, "the next call reads for itself");
    }
  }
});
