// Synthetic data only: random rooms, blocks, hides and expiries, no real users.
import assert from "node:assert/strict";
import test from "node:test";
import { paginate } from "@bark/api";
import { InMemoryCommunityRepository, SocialBackend, SocialInputError, type CommunityIdentity, type CommunityRepository } from "@bark/community";
import { MessagingBackend, type MessagingBackendOptions } from "../src/backend.js";
import { MessageModerationDenied, type MessageModerationRecord } from "../src/moderation.js";
import { MessagingConflict, MessagingDenied, MessagingInputError, MessagingRateLimited, MessagingService, messagingPageScope } from "../src/service.js";
import type { Message, MessageEvent, MessageScope, MessagingPageOptions, MessagingRecord } from "../src/types.js";

const START = 1_700_000_000;
const user = (principalId: string): CommunityIdentity => ({
  principalId, credential: { id: "synthetic-credential-" + principalId, scopes: ["read"] }, roles: [], chatProjects: [],
});
const config: MessagingBackendOptions = {
  retentionSeconds: 100, windowSeconds: 1, accountMax: 1000, roomMax: 1000, requestMax: 2, inviteMax: 1000,
  holderFreshnessSeconds: 10, subscriptionFreshnessSeconds: 10,
};

/** Counts reads and can refuse appends, before or after they were stored. */
class ProbeRepository<T extends { readonly id: string }> implements CommunityRepository<T> {
  reads = 0;
  failAt = Infinity;
  storeOnFailure = false;
  private readonly inner: InMemoryCommunityRepository<T>;
  constructor(clock: () => number) { this.inner = new InMemoryCommunityRepository<T>(() => new Date(clock() * 1000).toISOString()); }
  append(record: T): void {
    if (--this.failAt === 0) {
      if (this.storeOnFailure) this.inner.append(record);
      throw new Error("synthetic append failure");
    }
    this.inner.append(record);
  }
  get(id: string): T | undefined { return this.inner.get(id); }
  all(): readonly T[] { this.reads++; return this.inner.all(); }
  since(count: number, last: string, all: () => readonly T[]): readonly T[] | undefined {
    return all === ProbeRepository.prototype.all ? this.inner.since(count, last, this.inner.all) : undefined;
  }
}

type PrivateBackend = new (repositories: object, clock: () => number, options: object) => SocialBackend;
type PrivateMessaging = new (social: SocialBackend, repositories: object, clock: () => number, options: MessagingBackendOptions) => MessagingBackend;

function world(authors: number, options: Partial<MessagingBackendOptions> = {}) {
  const w = { at: START, onClock: () => {} };
  // As in `MessagingBackend.file`, one clock serves the service and its journal.
  const clock = () => { w.onClock(); return w.at; }, repo = () => new InMemoryCommunityRepository<never>(() => new Date(START * 1000).toISOString());
  const social = new (SocialBackend as unknown as PrivateBackend)({ domain: repo(), moderation: repo(), consent: repo() }, clock, {});
  const domain = new ProbeRepository<MessagingRecord>(clock), moderation = new ProbeRepository<MessageModerationRecord>(clock);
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
  return Object.assign(w, { blocks, hides, social, domain, open, backend, names, rooms });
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

test("random rooms, DMs, blocks, hides and expiries read exactly like the journal, each message expiring once", () => {
  let seed = 20261225, pages = 0, blockedPages = 0, expired = 0;
  const random = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 12) % n; };
  for (let round = 0; round < 3; round++) {
    const w = world(5), { service, moderation } = w.backend, sent: Message[] = [];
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
      } catch (error) {
        if (!(error instanceof MessagingDenied || error instanceof MessagingInputError ||
              error instanceof MessagingConflict || error instanceof MessagingRateLimited ||
              error instanceof MessageModerationDenied || error instanceof SocialInputError)) throw error;
        /* refused steps change nothing */
      }
      const viewer = pick(), scope = random(5) ? scopes[random(2)] : dm, list = random(2) ? "messages" as const : "events" as const;
      if (scope === dm && (![w.names[1], w.names[2]].includes(viewer) ||
          isBlocked(w, w.names[1], w.names[2]))) continue;
      let options: MessagingPageOptions = { limit: 1 + random(7) };
      for (let depth = 0; depth < 3; depth++) {
        const actual = service[list](user(viewer), scope, options); // the read itself records what expired
        assert.deepEqual(actual, reference(w, viewer, scope, list, options), `round ${round} step ${step} depth ${depth}`);
        pages++;
        if (w.names.some(name => isBlocked(w, viewer, name))) blockedPages++;
        if (actual.nextCursor === undefined) break;
        options = { ...options, after: actual.nextCursor };
      }
    }
    assert.deepEqual(service.messages(user(w.names[0]), w.rooms[0], { limit: 200 }),
      w.open().service.messages(user(w.names[0]), w.rooms[0], { limit: 200 }), "a reopened journal reads the same");
    const recorded = w.domain.all().flatMap(r => r.kind === "expired" ? [r.messageId] : []);
    assert.deepEqual([...recorded].sort(), sent.filter(m => w.at >= m.expiresAt).map(m => m.id).sort());
    expired += recorded.length;
  }
  assert.ok(pages > 200 && blockedPages > 80 && expired > 20, JSON.stringify({ pages, blockedPages, expired }));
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


test("a clock that calls the service again never makes a message expire twice", () => {
  // The sweep's own reading (0) comes first and is covered below; the journal reads the same clock once per record.
  for (const reading of [1, 2, 3]) for (const swallow of [true, false]) {
    const label = `reading ${reading}, swallow ${swallow}`;
    const w = world(2), { service } = w.backend, scope = w.rooms[0];
    for (let i = 0; i < 3; i++) service.send(user(w.names[i % 2]), scope, "Synthetic " + i);
    w.at += config.retentionSeconds;
    let left = reading, nested = 0;
    w.onClock = () => {
      if (left-- !== 0) return;
      nested++;
      if (!swallow) service.expire();
      else assert.throws(() => service.expire(), /Messaging expiry already in progress/, label);
    };
    const expired = () => w.domain.all().flatMap(r => r.kind === "expired" ? [r.messageId] : []);
    if (swallow) assert.equal(service.expire(), 3, label);
    else {
      assert.throws(() => service.expire(), /Messaging journal outcome unknown/, label);
      assert.equal(expired().length, reading - 1, label);
    }
    assert.equal(nested, 1, label);
    const items = w.open().service.messages(user(w.names[0]), scope).items;
    assert.ok(items.length === 3 && items.every(m => m.state === "expired"), label);
    assert.ok(expired().length === 3 && new Set(expired()).size === 3, label);
  }
});

test("an expiry written from inside the sweep's own clock reading is seen, not repeated", () => {
  for (const by of ["same instance", "second instance"]) {
    const w = world(2), { service } = w.backend, scope = w.rooms[0], other = w.open().service;
    for (let i = 0; i < 3; i++) service.send(user(w.names[i % 2]), scope, "Synthetic " + i);
    w.at += config.retentionSeconds;
    let depth = 0, nested = 0;
    w.onClock = () => {   // on every reading, not only the first
      if (depth > 0) return;
      depth++;
      try { nested += (by === "same instance" ? service : other).expire(); } finally { depth--; }
    };
    assert.equal(service.expire(), 0, by);
    assert.equal(nested, 3, by);
    assert.ok(service.messages(user(w.names[0]), scope).items.every(m => m.state === "expired"), by);
    const expired = w.domain.all().flatMap(r => r.kind === "expired" ? [r.messageId] : []);
    assert.ok(expired.length === 3 && new Set(expired).size === 3, by);
    assert.equal(w.open().service.expire(), 0, by + ", reopened");
  }
});

test("a clock that calls the service again is served when nothing expires", () => {
  const w = world(2), { service } = w.backend, scope = w.rooms[0];
  service.send(user(w.names[1]), scope, "Synthetic");
  let nested = 0;
  w.onClock = () => { if (nested++ === 0) assert.equal(service.messages(user(w.names[0]), scope).items.length, 1); };
  assert.equal(service.messages(user(w.names[0]), scope).items.length, 1);
  assert.equal(service.expire(), 0);
});

test("clock is sampled after replay so deadline crossings during replay expire messages and enforce eligibility freshness", () => {
  const w = world(2), { service } = w.backend, scope = w.rooms[0];
  const m = service.send(user(w.names[1]), scope, "Synthetic secret");
  w.at = m.expiresAt - 1;
  const baseAll = w.domain.all.bind(w.domain);
  let ticked = false;
  w.domain.all = () => {
    const rows = baseAll();
    if (!ticked) { ticked = true; w.at = m.expiresAt; }
    return rows;
  };
  const listed = service.messages(user(w.names[0]), scope).items;
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.state, "expired");
  assert.equal(listed[0]?.content, undefined);
});

test("same-instance reentry during repository.all() and repository.append() is refused without stale state", () => {
  {
    const w = world(2), { service } = w.backend, scope = w.rooms[0];
    service.send(user(w.names[1]), scope, "Synthetic");
    w.at += config.retentionSeconds;
    const baseAll = w.domain.all.bind(w.domain);
    let fired = false;
    w.domain.all = () => {
      const snap = baseAll();
      if (!fired) { fired = true; assert.throws(() => service.expire(), /Messaging expiry already in progress/); }
      return snap;
    };
    assert.equal(service.expire(), 1);
    assert.ok(fired);
    assert.equal(w.open().service.messages(user(w.names[0]), scope).items[0]?.state, "expired");
  }
  {
    const w = world(2), { service } = w.backend, scope = w.rooms[0];
    const m1 = service.send(user(w.names[1]), scope, "Expiring");
    w.at += 1;
    const m2 = service.send(user(w.names[1]), scope, "Stays alive");
    w.at = m1.expiresAt;
    const baseAppend = w.domain.append.bind(w.domain);
    let fired = false;
    w.domain.append = record => {
      baseAppend(record);
      if (!fired && record.kind === "expired") {
        fired = true;
        assert.throws(() => service.setDeleted(user(w.names[0]), scope, m2.id, true), /Messaging expiry already in progress/);
      }
    };
    const items = service.messages(user(w.names[0]), scope).items;
    assert.ok(fired);
    assert.equal(items.find(x => x.id === m1.id)?.state, "expired");
    assert.equal(items.find(x => x.id === m2.id)?.state, "active");
  }
});

test("detached repository snapshots do not force a second replay after clock sampling and enforce expiry and eligibility deadlines", () => {
  const repo = new InMemoryCommunityRepository<MessagingRecord>(() => new Date(at * 1000).toISOString());
  let at = START;
  const eligibilityAt: number[] = [];
  const service = new MessagingService(repo, () => at, {
    retentionSeconds: 100, windowSeconds: 1, accountMax: 1000, roomMax: 1000, requestMax: 2, inviteMax: 1000,
    relationship: () => "friends",
    eligibility: (_room, identity, now) => {
      eligibilityAt.push(now);
      if (identity.principalId === "synthetic-alice") return { eligible: true, reason: "eligible" };
      return now < START + 100
        ? { eligible: true, reason: "eligible" }
        : { eligible: false, reason: "not-subscribed" };
    },
  });
  const alice = user("synthetic-alice"), bob = user("synthetic-bob");
  const roomId = service.createRoom(alice, { kind: "group", title: "Synthetic gated" }, "synthetic-gated").id;
  service.setMembership(alice, roomId, bob.principalId, true);
  service.setMembership(bob, roomId, bob.principalId, true);
  const scope: MessageScope = { kind: "room", id: roomId };
  const m = service.send(bob, scope, "Synthetic gated secret");
  for (let i = 0; i < 40; i++) service.send(bob, scope, "Synthetic filler " + i);
  at = m.expiresAt - 1;
  const baseAll = repo.all.bind(repo);
  let calls = 0;
  repo.all = () => {
    calls++;
    const snap = baseAll();
    if (calls === 1) at = m.expiresAt;
    return snap;
  };
  assert.throws(() => service.messages(bob, scope), MessagingDenied);
  assert.equal(eligibilityAt.at(-1), m.expiresAt);
  at = m.expiresAt;
  const ownerListed = service.messages(alice, scope).items;
  const expired = ownerListed.find(item => item.id === m.id);
  assert.equal(expired?.state, "expired");
  assert.equal(expired?.content, undefined);
});

test("repository read errors during sweep are normalized to Invalid messaging journal", () => {
  const w = world(2), { service } = w.backend;
  w.domain.all = () => { throw new MessagingInputError(); };
  assert.throws(() => service.expire(), /Invalid messaging journal/);
});

test("sweep uses CommunityRepository.since() after clock sampling without a second full all() clone", () => {
  const inner = new InMemoryCommunityRepository<MessagingRecord>(() => new Date(at * 1000).toISOString());
  let at = START;
  let allCalls = 0;
  let sinceCalls = 0;
  const repo: CommunityRepository<MessagingRecord> = {
    append: r => inner.append(r),
    get: id => inner.get(id),
    all: () => { allCalls++; return inner.all(); },
    since: (count, last) => { sinceCalls++; return inner.since(count, last, inner.all); },
  };
  const service = new MessagingService(repo, () => at, {
    retentionSeconds: 100, windowSeconds: 1, accountMax: 1000, roomMax: 1000, requestMax: 2, inviteMax: 1000,
    relationship: () => "friends",
    eligibility: () => ({ eligible: true, reason: "eligible" }),
  });
  const alice = user("synthetic-alice-since"), bob = user("synthetic-bob-since");
  const roomId = service.createRoom(alice, { kind: "group", title: "Synthetic since" }, "synthetic-since").id;
  service.setMembership(alice, roomId, bob.principalId, true);
  service.setMembership(bob, roomId, bob.principalId, true);
  const scope: MessageScope = { kind: "room", id: roomId };
  const m = service.send(bob, scope, "Synthetic since secret");
  for (let i = 0; i < 40; i++) service.send(bob, scope, "Synthetic since filler " + i);
  allCalls = 0;
  sinceCalls = 0;
  at = m.expiresAt;
  const listed = service.messages(alice, scope).items;
  assert.ok(allCalls <= 1, "post-clock reconciliation must use since() instead of a second full all() clone");
  assert.ok(sinceCalls >= 1);
  const expired = listed.find(item => item.id === m.id);
  assert.equal(expired?.state, "expired");
  assert.equal(expired?.content, undefined);
});


test("non-since repository mutations during expiry append are reconciled before returning state", () => {
  const inner = new InMemoryCommunityRepository<MessagingRecord>(() => new Date(at * 1000).toISOString());
  let at = START;
  let injected = false;
  let roomId = "";
  let aliceId = "";
  let bobId = "";
  const repo: CommunityRepository<MessagingRecord> = {
    append: r => {
      inner.append(r);
      if (!injected && r.kind === "expired") {
        injected = true;
        inner.append({
          id: "message-event-injected-revoke",
          at,
          actorId: aliceId,
          kind: "membership",
          membership: { roomId, principalId: bobId, state: "left", updatedAt: at },
        });
      }
    },
    get: id => inner.get(id),
    all: () => inner.all(),
  };
  const service = new MessagingService(repo, () => at, {
    retentionSeconds: 100, windowSeconds: 1, accountMax: 1000, roomMax: 1000, requestMax: 2, inviteMax: 1000,
    relationship: () => "friends",
    eligibility: () => ({ eligible: true, reason: "eligible" }),
  });
  const alice = user("synthetic-alice-reconcile"), bob = user("synthetic-bob-reconcile");
  aliceId = alice.principalId;
  bobId = bob.principalId;
  roomId = service.createRoom(alice, { kind: "group", title: "Synthetic reconcile" }, "synthetic-reconcile").id;
  service.setMembership(alice, roomId, bob.principalId, true);
  service.setMembership(bob, roomId, bob.principalId, true);
  const scope: MessageScope = { kind: "room", id: roomId };
  const m1 = service.send(alice, scope, "Synthetic secret one");
  service.send(alice, scope, "Synthetic secret two");
  at = m1.expiresAt;
  assert.throws(() => service.messages(bob, scope), MessagingDenied);
  assert.ok(injected);
  const reopened = new MessagingService(inner, () => at, {
    retentionSeconds: 100, windowSeconds: 1, accountMax: 1000, roomMax: 1000, requestMax: 2, inviteMax: 1000,
    relationship: () => "friends",
    eligibility: () => ({ eligible: true, reason: "eligible" }),
  });
  assert.throws(() => reopened.messages(bob, scope), MessagingDenied);
  assert.equal(reopened.messages(alice, scope).items.every(x => x.state === "expired" && x.content === undefined), true);
});

test("sweep re-evaluates newly visible due messages discovered during append reconciliation", () => {
  const inner = new InMemoryCommunityRepository<MessagingRecord>(() => new Date(at * 1000).toISOString());
  let at = START;
  let hideTail = false;
  const repo: CommunityRepository<MessagingRecord> = {
    append: r => {
      inner.append(r);
      if (r.kind === "expired") hideTail = false;
    },
    get: id => inner.get(id),
    all: () => {
      const rows = inner.all();
      return hideTail ? rows.slice(0, -1) : rows;
    },
  };
  const service = new MessagingService(repo, () => at, {
    retentionSeconds: 100, windowSeconds: 1, accountMax: 1000, roomMax: 1000, requestMax: 2, inviteMax: 1000,
    relationship: () => "friends",
    eligibility: () => ({ eligible: true, reason: "eligible" }),
  });
  const alice = user("synthetic-alice-reeval");
  const roomId = service.createRoom(alice, { kind: "group", title: "Synthetic reeval" }, "synthetic-reeval").id;
  const scope: MessageScope = { kind: "room", id: roomId };
  service.send(alice, scope, "Synthetic first secret");
  const m2 = service.send(alice, scope, "Synthetic tail secret");
  hideTail = true;
  at = m2.expiresAt;
  const items = service.messages(alice, scope).items;
  assert.equal(items.length, 2);
  for (const item of items) {
    assert.equal(item.state, "expired");
    assert.equal(item.content, undefined);
  }
});

test("stale fallback snapshots that drop validated history are refused", () => {
  const inner = new InMemoryCommunityRepository<MessagingRecord>(() => new Date(at * 1000).toISOString());
  let at = START;
  let staleAfterFirst = false;
  let calls = 0;
  const repo: CommunityRepository<MessagingRecord> = {
    append: r => inner.append(r),
    get: id => inner.get(id),
    all: () => {
      calls += 1;
      const rows = inner.all();
      return staleAfterFirst && calls >= 2 ? rows.slice(0, -1) : rows;
    },
  };
  const service = new MessagingService(repo, () => at, {
    retentionSeconds: 100, windowSeconds: 1, accountMax: 1000, roomMax: 1000, requestMax: 2, inviteMax: 1000,
    relationship: () => "friends",
    eligibility: () => ({ eligible: true, reason: "eligible" }),
  });
  const alice = user("synthetic-alice-stale"), bob = user("synthetic-bob-stale");
  const roomId = service.createRoom(alice, { kind: "group", title: "Synthetic stale" }, "synthetic-stale").id;
  service.setMembership(alice, roomId, bob.principalId, true);
  service.setMembership(bob, roomId, bob.principalId, true);
  const scope: MessageScope = { kind: "room", id: roomId };
  service.send(alice, scope, "Synthetic stale secret");
  service.setMembership(alice, roomId, bob.principalId, false);
  calls = 0;
  staleAfterFirst = true;
  assert.throws(() => service.messages(bob, scope), /Invalid messaging journal/);
});

test("sweep refuses to persist a backdated expiry when an intervening record at T+1 is reconciled", () => {
  for (const withSince of [false, true]) {
    const inner = new InMemoryCommunityRepository<MessagingRecord>(() => new Date(at * 1000).toISOString());
    let at = START;
    let bumped = false;
    let roomId = "";
    let aliceId = "";
    const repo: CommunityRepository<MessagingRecord> = {
      append: r => {
        inner.append(r);
        if (!bumped && r.kind === "expired") {
          bumped = true;
          inner.append({
            id: "message-event-future-" + String(withSince),
            at: at + 1,
            actorId: aliceId,
            kind: "membership",
            membership: { roomId, principalId: "synthetic-observer", state: "invited", updatedAt: at + 1 },
          });
        }
      },
      get: id => inner.get(id),
      all: () => inner.all(),
      ...(withSince ? { since: (count, last) => inner.since(count, last, inner.all) } : {}),
    };
    const service = new MessagingService(repo, () => at, {
      retentionSeconds: 100, windowSeconds: 1, accountMax: 1000, roomMax: 1000, requestMax: 2, inviteMax: 1000,
      relationship: () => "friends",
      eligibility: () => ({ eligible: true, reason: "eligible" }),
    });
    const alice = user("synthetic-alice-backdate-" + String(withSince));
    aliceId = alice.principalId;
    roomId = service.createRoom(alice, { kind: "group", title: "Synthetic backdate" }, "synthetic-backdate-" + String(withSince)).id;
    const scope: MessageScope = { kind: "room", id: roomId };
    const m1 = service.send(alice, scope, "Synthetic backdate one");
    service.send(alice, scope, "Synthetic backdate two");
    at = m1.expiresAt;
    assert.throws(() => service.expire(), /Messaging clock moved backwards/);
    assert.ok(bumped);
    at = m1.expiresAt + 1;
    const reopened = new MessagingService(inner, () => at, {
      retentionSeconds: 100, windowSeconds: 1, accountMax: 1000, roomMax: 1000, requestMax: 2, inviteMax: 1000,
      relationship: () => "friends",
      eligibility: () => ({ eligible: true, reason: "eligible" }),
    });
    const items = reopened.messages(alice, scope).items;
    assert.equal(items.length, 2);
    assert.equal(items.every(x => x.state === "expired" && x.content === undefined), true);
  }
});

test("sweep accepts fallback repository records with reordered keys while rejecting mutations", () => {
  const inner = new InMemoryCommunityRepository<MessagingRecord>(() => new Date(at * 1000).toISOString());
  let at = START;
  let mode: "normal" | "reorder-second" | "mutate-second" = "normal";
  let reads = 0;
  const reorderKeys = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(reorderKeys);
    if (value && typeof value === "object") {
      const entries = Object.entries(value as Record<string, unknown>).reverse();
      return Object.fromEntries(entries.map(([k, v]) => [k, reorderKeys(v)]));
    }
    return value;
  };
  const repo: CommunityRepository<MessagingRecord> = {
    append: r => inner.append(r),
    get: id => inner.get(id),
    all: () => {
      reads += 1;
      const rows = inner.all();
      if (mode === "reorder-second" && reads >= 2) {
        return rows.map(r => reorderKeys(r)) as MessagingRecord[];
      }
      if (mode === "mutate-second" && reads >= 2 && rows.length > 0) {
        const copy = rows.map(r => structuredClone(r));
        copy[0] = { ...copy[0], at: copy[0].at + 1 };
        return copy;
      }
      return rows;
    },
  };
  const service = new MessagingService(repo, () => at, {
    retentionSeconds: 100, windowSeconds: 1, accountMax: 1000, roomMax: 1000, requestMax: 2, inviteMax: 1000,
    relationship: () => "friends",
    eligibility: () => ({ eligible: true, reason: "eligible" }),
  });
  const alice = user("synthetic-alice-reordered-keys");
  const room = service.createRoom(alice, { kind: "group", title: "Synthetic reordered keys" }, "synthetic-reordered-keys");
  const scope: MessageScope = { kind: "room", id: room.id };
  const sent = service.send(alice, scope, "Synthetic reordered payload");
  at = sent.expiresAt;
  reads = 0;
  mode = "reorder-second";
  assert.equal(service.expire(), 1);
  assert.ok(reads >= 2);
  reads = 0;
  const items = service.messages(alice, scope).items;
  assert.equal(items.length, 1);
  assert.equal(items[0].state, "expired");
  assert.equal(items[0].content, undefined);

  reads = 0;
  mode = "mutate-second";
  assert.throws(() => service.messages(alice, scope), /Invalid messaging journal/);
});
