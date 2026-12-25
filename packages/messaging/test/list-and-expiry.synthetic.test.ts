// Synthetic data only: random rooms, blocks, hides and expiries, no real users.
import assert from "node:assert/strict";
import test from "node:test";
import { decodeCursor, paginate } from "@bark/api";
import { InMemoryCommunityRepository, SocialBackend, type CommunityIdentity, type CommunityRepository, type SocialRecord } from "@bark/community";
import { MessagingBackend, type MessagingBackendOptions } from "../src/backend.js";
import type { MessageModerationRecord } from "../src/moderation.js";
import { messagingPageScope, MessagingInputError, MessagingRateLimited, MessagingService } from "../src/service.js";
import type { Message, MessageEvent, MessageScope, MessagingPageOptions, MessagingRecord, Relationship } from "../src/types.js";

const START = 1_700_000_000;
const user = (principalId: string): CommunityIdentity => ({
  principalId, credential: { id: "synthetic-credential-" + principalId, scopes: ["read"] }, roles: [], chatProjects: [],
});
const config: MessagingBackendOptions = {
  retentionSeconds: 100, windowSeconds: 1, accountMax: 1000, roomMax: 1000, requestMax: 2,
  holderFreshnessSeconds: 10, subscriptionFreshnessSeconds: 10,
};

/** Counts reads and can refuse appends, before or after they were stored. */
class ProbeRepository<T extends { readonly id: string }> implements CommunityRepository<T> {
  reads = 0;
  failAt = Infinity;
  storeOnFailure = false;
  private readonly inner = new InMemoryCommunityRepository<T>(() => new Date(START * 1000).toISOString());
  append(record: T): void {
    if (--this.failAt === 0) {
      if (this.storeOnFailure) this.inner.append(record);
      throw new Error("synthetic append failure");
    }
    this.inner.append(record);
  }
  get(id: string): T | undefined { return this.inner.get(id); }
  all(): readonly T[] { this.reads++; return this.inner.all(); }
}

type PrivateBackend = new (repositories: object, clock: () => number, options: object) => SocialBackend;
type PrivateMessaging = new (social: SocialBackend, repositories: object, clock: () => number, options: MessagingBackendOptions) => MessagingBackend;

function world(authors: number, options: Partial<MessagingBackendOptions> = {}) {
  const w = { at: START };
  const clock = () => w.at, repo = () => new InMemoryCommunityRepository<never>(() => new Date(START * 1000).toISOString());
  const socialJournal = new ProbeRepository<SocialRecord>();
  const social = new (SocialBackend as unknown as PrivateBackend)({ domain: socialJournal, moderation: repo(), consent: repo() }, clock, {});
  const domain = new ProbeRepository<MessagingRecord>(), moderation = new ProbeRepository<MessageModerationRecord>();
  const open = () => new (MessagingBackend as unknown as PrivateMessaging)(social, { domain, moderation }, clock, { ...config, ...options });
  const names = Array.from({ length: authors }, (_, i) => "synthetic-user-" + i);
  names.forEach((name, i) => social.service.upsertProfile(user(name), { handle: "synthetic" + i, displayName: "Synthetic", bio: "" }));
  const backend = open(), rooms: MessageScope[] = [];
  for (const id of ["synthetic-room-a", "synthetic-room-b"]) {
    backend.service.createRoom(user(names[0]), { kind: "group", title: "Synthetic" }, id);
    rooms.push({ kind: "room", id });
    for (const name of names.slice(1)) {
      backend.service.setMembership(user(names[0]), id, name, true);
      backend.service.setMembership(user(name), id, name, true);
    }
  }
  const blocks = new Set<string>(), hides = new Map<string, string>(); // what the test itself asked for
  return Object.assign(w, { blocks, hides, clock, social, socialJournal, domain, moderation, open, backend, names, rooms });
}
type World = ReturnType<typeof world>;
const isBlocked = (w: World, a: string, b: string) => w.blocks.has(a + " " + b) || w.blocks.has(b + " " + a);

/** Simple reference: project the journal, then ask every question for every
 * message in the scope, and only then cut out the page. */
function reference(w: World, viewer: string, scope: MessageScope, list: "messages" | "events", options: MessagingPageOptions) {
  const messages = new Map<string, Message>(), history = new Map<string, Message["content"][]>(), events: MessageEvent[] = [];
  const put = (r: MessagingRecord, m: Message, kind: MessageEvent["kind"]) => {
    messages.set(m.id, m);
    events.push({ id: r.id, messageId: m.id, revision: m.revision, state: m.state, kind, at: r.at });
    if (m.state === "active") history.set(m.id, [...history.get(m.id) ?? [], m.content]);
  };
  for (const r of w.domain.all()) {
    if (r.kind === "sent" || r.kind === "edited") put(r, r.message, r.kind);
    else if (r.kind === "deleted" || r.kind === "expired") {
      const { content: _unused, ...rest } = messages.get(r.messageId)!;
      put(r, { ...rest, revision: rest.revision + 1, state: r.kind, updatedAt: r.at }, r.kind);
    } else if (r.kind === "restored") {
      const prior = messages.get(r.messageId)!;
      put(r, { ...prior, revision: prior.revision + 1, state: "active", updatedAt: r.at, content: history.get(prior.id)!.at(-1)! }, "restored");
    }
  }
  const visible = (m: Message) => m.scope.kind === scope.kind && m.scope.id === scope.id &&
    (scope.kind === "dm" || m.authorId === viewer || !isBlocked(w, viewer, m.authorId)) &&
    ![...w.hides.values()].includes(m.id);
  const cursorScope = messagingPageScope(viewer, scope, list), limit = options.limit ?? 50;
  if (list === "messages") return paginate([...messages.values()].reverse().filter(visible), limit, options.after, cursorScope);
  return paginate(events.reverse().filter(e => {
    const m = messages.get(e.messageId)!;
    return visible(m) && (m.state === "active" || e.revision === m.revision);
  }), limit, options.after, cursorScope);
}

test("random rooms, DMs, blocks, hides and expiries page exactly like checking every message", () => {
  let seed = 20261225, pages = 0, blockedPages = 0, expired = 0, restarts = 0;
  const random = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 12) % n; };
  for (let round = 0; round < 3; round++) {
    const w = world(5), { service, moderation } = w.backend, sent: Message[] = [], cursors: [string, MessageScope, "messages" | "events", string][] = [];
    const pick = () => w.names[random(w.names.length)], scopes = [...w.rooms];
    w.social.service.friendship(user(w.names[1]), w.names[2], "request");
    w.social.service.friendship(user(w.names[2]), w.names[1], "accept");
    const dm: MessageScope = { kind: "dm", id: service.openConversation(user(w.names[1]), w.names[2]).id };
    for (let step = 0; step < 80; step++) {
      w.at += random(4) === 0 ? random(30) : 0;
      const action = random(12), target = sent[random(Math.max(1, sent.length))];
      try {
        if (action < 5) sent.push(service.send(user(pick()), scopes[random(2)], "Synthetic message " + step));
        else if (action === 5) sent.push(service.send(user(w.names[1 + random(2)]), dm, "Synthetic direct " + step));
        else if (action === 6 && target) service.edit(user(target.authorId), target.scope, target.id, "Synthetic edit " + step);
        else if (action === 7 && target) service.setDeleted(user(target.authorId), target.scope, target.id, random(3) > 0);
        else if (action === 8) {
          const by = pick(), peer = pick(), on = random(3) > 0;
          w.social.service.preference(user(by), peer, "block", on);
          if (on) w.blocks.add(by + " " + peer); else w.blocks.delete(by + " " + peer);
        } else if (action === 9 && target?.scope.kind === "room") {
          moderation.moderate(user(w.names[0]), "synthetic-hide-" + step, target.id, "spam", "synthetic");
          w.hides.set("synthetic-hide-" + step, target.id);
        } else if (action === 10 && w.hides.size > 0) {
          const hide = [...w.hides.keys()][random(w.hides.size)];
          moderation.reverse(user(w.names[0]), "synthetic-unhide-" + step, hide, "synthetic");
          w.hides.delete(hide);
        }
      } catch (error) { assert.notEqual((error as Error).name, "AssertionError"); /* refused steps change nothing */ }
      const viewer = pick(), scope = random(5) ? scopes[random(2)] : dm, list = random(2) ? "messages" as const : "events" as const;
      if (scope === dm && (![w.names[1], w.names[2]].includes(viewer) ||
          isBlocked(w, w.names[1], w.names[2]))) continue;
      // Also replay an old cursor: its row may be hidden, blocked, edited or expired by now.
      const old = cursors[random(Math.max(1, cursors.length))];
      const [who, where, what, cursor] = old && random(2) && old[1].kind === "room" ? old : [viewer, scope, list, undefined];
      let options: MessagingPageOptions = { limit: 1 + random(7), ...(cursor === undefined ? {} : { after: cursor }) };
      for (let depth = 0; depth < 3; depth++) {
        const actual = service[what](user(who), where, options); // the read itself records what expired
        assert.deepEqual(actual, reference(w, who, where, what, options), `round ${round} step ${step} depth ${depth}`);
        if (options.after !== undefined) {
          const row = decodeCursor(options.after, messagingPageScope(who, where, what));
          const first = service[what](user(who), where, { limit: 200 }).items;
          if (!first.some(item => item.id === row)) { restarts++; assert.equal(actual.items[0]?.id, first[0]?.id); }
        }
        pages++;
        if (w.names.some(name => isBlocked(w, who, name))) blockedPages++;
        if (actual.nextCursor === undefined) break;
        cursors.push([who, where, what, actual.nextCursor]);
        options = { ...options, after: actual.nextCursor };
      }
    }
    assert.deepEqual(service.messages(user(w.names[0]), w.rooms[0], { limit: 200 }),
      w.open().service.messages(user(w.names[0]), w.rooms[0], { limit: 200 }), "a reopened journal reads the same");
    expired += w.domain.all().filter(r => r.kind === "expired").length;
  }
  assert.ok(pages > 200 && blockedPages > 80 && expired > 20 && restarts > 5, JSON.stringify({ pages, blockedPages, expired, restarts }));
});

test("a list asks once per author it needs, and never reuses an answer in the next call", () => {
  const w = world(6), [reader, blocked, ...others] = w.names, scope = w.rooms[0], { service } = w.backend;
  for (let i = 0; i < 60; i++) service.send(user(w.names[i % 6]), scope, "Synthetic " + i);
  const reads = (read: () => unknown) => { const before = w.socialJournal.reads; read(); return w.socialJournal.reads - before; };
  assert.equal(reads(() => service.messages(user(reader), scope)), 5, "five other authors, sixty messages");
  assert.equal(reads(() => service.events(user(reader), scope, { limit: 2 })), 3, "the page plus the row that proves a next page");
  const seen = () => new Set(service.messages(user(reader), scope, { limit: 200 }).items.map(m => m.authorId));
  assert.ok(seen().has(blocked));
  w.social.service.preference(user(blocked), reader, "block", true); // blocked by the author, not by the reader
  assert.ok(!seen().has(blocked) && others.every(name => seen().has(name)));
  w.social.service.preference(user(blocked), reader, "block", false);
  assert.ok(seen().has(blocked));
});

test("an unavailable social journal fails a list whenever the room holds another author's message, on any page", () => {
  const w = world(3), [reader, author] = w.names, [mixed, own] = w.rooms, { service } = w.backend;
  service.send(user(author), mixed, "Synthetic old message");
  for (let i = 0; i < 5; i++) for (const scope of [mixed, own]) service.send(user(reader), scope, "Synthetic own " + i);
  assert.equal(service.messages(user(reader), mixed, { limit: 2 }).items.length, 2);
  w.socialJournal.failAt = 1;
  assert.throws(() => w.social.service.preference(user(author), reader, "block", true), /synthetic append failure/);
  for (const list of ["messages", "events"] as const) {
    assert.throws(() => service[list](user(reader), mixed, { limit: 2 }), /Social journal write failed/);
    assert.throws(() => service[list](user(reader), mixed, { limit: 0 }), /Social journal write failed/, "before the page options are refused");
    // No row there depends on a relationship, so nothing about it is unknown.
    assert.equal(service[list](user(reader), own, { limit: 2 }).items.length, 2);
    for (const options of [{ limit: 0 }, { limit: 201 }, { limit: 1.5 }, { after: "synthetic" }, { after: "" }])
      assert.throws(() => service[list](user(reader), own, options), MessagingInputError);
  }
});

test("expiry validates once, writes one record per message and matches a replay of its journal", () => {
  const reads = (messages: number) => {
    const w = world(3), { service } = w.backend, scope = w.rooms[0];
    const ids = Array.from({ length: messages }, (_, i) => service.send(user(w.names[i % 3]), scope, "Synthetic " + i).id);
    service.setDeleted(user(w.names[1]), scope, ids[1], true);
    w.at += config.retentionSeconds;
    const late = w.domain.all().length, before = w.domain.reads;
    const events = service.events(user(w.names[0]), scope, { limit: 200 }), used = w.domain.reads - before;
    const added = w.domain.all().slice(late);
    assert.deepEqual(added.map(r => ({ ...r, id: null })), ids.map(messageId => ({ id: null, at: w.at, kind: "expired", messageId })));
    assert.equal(events.items.length, messages);
    assert.ok(events.items.every(e => e.state === "expired" && e.kind === "expired"));
    assert.equal(service.expire(), 0);
    assert.deepEqual(w.open().service.events(user(w.names[0]), scope, { limit: 200 }), events);
    assert.ok(service.messages(user(w.names[0]), scope).items.every(m => m.state === "expired" && !Object.hasOwn(m, "content")));
    return used;
  };
  assert.equal(reads(4), reads(40), "journal reads do not grow with the number of expired messages");
});

test("a failed expiry write keeps the records before it, serves nothing, and finishes after reopening", () => {
  for (const storeOnFailure of [false, true]) {
    const w = world(2), { service } = w.backend, scope = w.rooms[0];
    for (let i = 0; i < 6; i++) service.send(user(w.names[i % 2]), scope, "Synthetic " + i);
    const before = w.domain.all().length;
    w.at += config.retentionSeconds;
    w.domain.failAt = 4; w.domain.storeOnFailure = storeOnFailure;
    assert.throws(() => service.messages(user(w.names[0]), scope), /Messaging journal outcome unknown/);
    for (const read of [() => service.messages(user(w.names[0]), scope), () => service.expire(), () => service.rooms(user(w.names[0]))])
      assert.throws(read, /Messaging journal outcome unknown/);
    const kept = w.domain.all().slice(before);
    assert.equal(kept.length, storeOnFailure ? 4 : 3);
    const reopened = w.open().service.messages(user(w.names[0]), scope).items;
    assert.ok(reopened.length === 6 && reopened.every(m => m.state === "expired"));
    const expired = w.domain.all().slice(before);
    assert.deepEqual(expired.slice(0, kept.length), kept);
    assert.equal(new Set(expired.map(r => r.kind === "expired" && r.messageId)).size, 6);
    assert.equal(expired.length, 6);
  }
});

test("a corrupt record refuses reads and the sweep before anything is written", () => {
  const w = world(2), { service } = w.backend, scope = w.rooms[0];
  const m = service.send(user(w.names[1]), scope, "Synthetic");
  w.domain.append({ id: "synthetic-corrupt", at: w.at, kind: "expired", messageId: m.id }); // long before its deadline
  const before = w.domain.all();
  w.at += config.retentionSeconds;
  for (const read of [() => service.messages(user(w.names[0]), scope), () => service.expire(), () => w.open()])
    assert.throws(read, /Invalid messaging journal/);
  assert.deepEqual(w.domain.all(), before);
});

test("the relationship view is refused without whole-request moderation or when it is not a view", () => {
  const options = { ...config, relationship: () => "others" as const, eligibility: () => ({ eligible: true, reason: "eligible" }) as const };
  const view = () => (): Relationship => "others";
  const make = (extra: object) => MessagingService.memory(() => START, { ...options, ...extra });
  assert.throws(() => make({ relationshipSnapshot: true }), MessagingInputError);
  assert.throws(() => make({ relationshipSnapshot: view, moderation: () => false }), MessagingInputError);
  make({ relationshipSnapshot: view, moderation: () => false, moderationSnapshot: () => () => false });
  const s = make({ relationshipSnapshot: () => undefined });
  s.createRoom(user("synthetic-owner"), { kind: "group", title: "Synthetic" }, "synthetic-room");
  assert.throws(() => s.messages(user("synthetic-owner"), { kind: "room", id: "synthetic-room" }), /relationships unavailable/);
});

test("the room abuse guard scores the same with one relationship answer per author", () => {
  const abuse = { synthetic: true, windowSeconds: 20, duplicateWindowSeconds: 20, massMentionMin: 3, addressEdgeLength: 4,
    shortenerHosts: [], protectedHosts: [], roomMax: 40, newAccountSeconds: 10, newAccountMax: 40, slowModeSeconds: 1 } as const;
  const w = world(4, { abuse }), scope = w.rooms[0], outcomes: string[][] = [[], []];
  // The same steps on a host without the view, which asks once per message.
  let at = START;
  const plain = MessagingService.memory(() => at, { ...config, abuse, eligibility: () => ({ eligible: true, reason: "eligible" }),
    relationship: (identity, peer) => w.social.service.relationshipForMessaging(identity, peer).blocked ? "blocked" : "others" });
  plain.createRoom(user(w.names[0]), { kind: "group", title: "Synthetic" }, scope.id);
  for (const name of w.names.slice(1)) for (const by of [w.names[0], name]) plain.setMembership(user(by), scope.id, name, true);
  w.social.service.preference(user(w.names[1]), w.names[2], "block", true);
  for (let i = 0; i < 40; i++) {
    at = w.at += i % 3;
    // Users 1 and 2 (blocked) repeat each other, and so do users 3 and 0 (not blocked).
    const text = "Synthetic repeated text " + (i % 4 === 1 || i % 4 === 2 ? "a" : "b") + (i + 1 >> 2);
    for (const [n, service] of [w.backend.service, plain].entries()) {
      const before = w.socialJournal.reads;
      try {
        service.send(user(w.names[i % 4]), scope, text, "synthetic-message-" + i);
        const record = (n === 0 ? w.domain.all() : []).at(-1);
        outcomes[n].push("sent"); if (record?.kind === "sent") assert.equal(record.abuse?.synthetic, true);
      } catch (error) { assert.ok(error instanceof MessagingRateLimited); outcomes[n].push("retry " + error.retryAfterSeconds); }
      if (n === 0) assert.ok(w.socialJournal.reads - before <= 3);
    }
    const holds = (s: MessagingService) => s.ownAbuseHolds(user(w.names[i % 4])).map(h => [h.messageId, h.evidence.assessment]);
    assert.deepEqual(holds(w.backend.service), holds(plain));
  }
  assert.deepEqual(outcomes[0], outcomes[1]);
  assert.ok(w.backend.service.ownAbuseHolds(user(w.names[0])).length > 0);
  assert.equal(w.backend.service.ownAbuseHolds(user(w.names[2])).length, 0, "a blocked author's text is not used");
});
