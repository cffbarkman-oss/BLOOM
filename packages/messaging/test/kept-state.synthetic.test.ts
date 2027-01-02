/** Synthetic data only. MessagingService keeps one validated replay and adds later
 * records to a copy of it. These tests hold it against services that have
 * just replayed the whole journal, and against a port without `since`, where every
 * call replays every record. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspect } from "node:util";
import { FileCommunityRepository, InMemoryCommunityRepository, type AbusePolicy, type CommunityIdentity, type CommunityRepository } from "@bark/community";
import { MessagingService } from "../src/service.js";
import type { MessageModerationPort, MessageScope, MessagingOptions, MessagingRecord } from "../src/types.js";

type Journal = CommunityRepository<MessagingRecord>;
const START = 1_700_000_000, RETENTION = 100;
const user = (principalId: string): CommunityIdentity => ({
  principalId, credential: { id: "synthetic-credential-" + principalId, scopes: ["read"] }, roles: [], chatProjects: [],
});
const people = ["synthetic-ann", "synthetic-ben", "synthetic-cat", "synthetic-dan"].map(user);
const [ann, ben, cat, dan] = people as [CommunityIdentity, CommunityIdentity, CommunityIdentity, CommunityIdentity];
const staff: CommunityIdentity = { ...user("synthetic-staff"), roles: [{ role: "bark-moderator" }] };
const policy: AbusePolicy = {
  synthetic: true, windowSeconds: 20, duplicateWindowSeconds: 20, massMentionMin: 3, addressEdgeLength: 4,
  shortenerHosts: ["short.example.test"], protectedHosts: ["trusted.example.test"],
  roomMax: 6, newAccountSeconds: 10, newAccountMax: 50, slowModeSeconds: 1,
};
const mentions = "Synthetic @one @two @three";
const allowed = { eligible: true, reason: "eligible" } as const;

/** The same journal without `since`: every call replays every record. */
const plain = (journal: Journal): Journal =>
  ({ all: () => journal.all(), get: id => journal.get(id), append: record => journal.append(record) });
/** The same journal, counting full reads and the records that `since` hands out. */
function counted(journal: Journal) {
  const port = {
    full: 0, delivered: 0,
    append: (record: MessagingRecord) => journal.append(record),
    get: (id: string) => journal.get(id),
    all: () => { port.full++; return journal.all(); },
    since: (count: number, last: string, all: () => readonly MessagingRecord[]) => {
      const rows = all === port.all ? journal.since!(count, last, journal.all) : undefined;
      port.delivered += rows?.length ?? 0;
      return rows;
    },
  };
  return port;
}

function world(overrides: Partial<MessagingOptions> = {}, journal?: Journal) {
  const w = { at: START };
  const clock = () => w.at;
  const blocked = new Set<string>(), hidden = new Set<string>();
  const options: MessagingOptions = {
    retentionSeconds: RETENTION, windowSeconds: 1, accountMax: 50, roomMax: 50, requestMax: 20, inviteMax: 50,
    relationship: (identity, peerId) => blocked.has(identity.principalId + " " + peerId) || blocked.has(peerId + " " + identity.principalId) ? "blocked" :
      [identity.principalId, peerId].every(id => id === ann.principalId || id === ben.principalId) ? "friends" : "others",
    eligibility: () => allowed, moderation: id => hidden.has(id), ...overrides,
  };
  const own = journal ?? new InMemoryCommunityRepository<MessagingRecord>(() => new Date(w.at * 1000).toISOString());
  const open = (over: Journal = own, changes: Partial<MessagingOptions> = {}) => {
    let port!: MessageModerationPort;
    const service = new MessagingService(over, () => (changes as { clock?: () => number }).clock?.() ?? clock(),
      { ...options, ...changes, captureModerationPort: value => { port = value; } });
    return { service, port };
  };
  return Object.assign(w, { blocked, hidden, journal: own, options, open });
}
type World = ReturnType<typeof world>;
type Instance = ReturnType<World["open"]>;

/** One room with every person in it, and one message by each of them. */
function room(service: MessagingService, id = "synthetic-room"): MessageScope {
  service.createRoom(ann, { kind: "group", title: "Synthetic" }, id);
  for (const person of people.slice(1)) {
    service.setMembership(ann, id, person.principalId, true);
    service.setMembership(person, id, person.principalId, true);
  }
  for (const person of people) service.send(person, { kind: "room", id }, "Synthetic hello", id + "-" + person.principalId);
  return { kind: "room", id };
}
function outcome(run: () => unknown): unknown {
  try { return { value: run() }; }
  catch (error) { return { refused: (error as Error).name + ": " + (error as Error).message }; }
}
/** Every read surface for each viewer, refusals included. */
function reads({ service, port }: Instance, scopes: readonly MessageScope[], messages: readonly string[], viewers = people) {
  const rooms = scopes.filter(scope => scope.kind === "room");
  return [
    outcome(() => [service.abuseMetrics(staff), service.abuseReviewExport(staff)]),
    messages.map(id => outcome(() => port.lookupModerationTarget(id))),
    messages.map(id => [1, 2, 3].map(revision => outcome(() => port.reportedMessage(id, revision)))),
    ...viewers.map(viewer => [
      outcome(() => [service.rooms(viewer), service.conversations(viewer), service.requests(viewer)]),
      outcome(() => [service.ownAbuseHolds(viewer), service.ownAbuseAppeals(viewer)]),
      rooms.map(({ id }) => outcome(() => [service.room(viewer, id), service.memberships(viewer, id), service.eligibility(viewer, id)])),
      scopes.map(scope => [outcome(() => service.messages(viewer, scope, { limit: 200 })), outcome(() => service.events(viewer, scope, { limit: 200 }))]),
      outcome(() => port.reportTarget(viewer, messages.at(-1) ?? "synthetic-missing")),
    ]),
  ];
}
/** Overwrite everything reachable, as a careless caller could. */
function scramble(value: unknown): void {
  if (typeof value !== "object" || value === null) return;
  for (const key of Object.keys(value)) {
    scramble((value as Record<string, unknown>)[key]);
    (value as Record<string, unknown>)[key] = "scrambled";
  }
  if (Array.isArray(value)) value.length = 0;
}

test("an open service reads the full journal zero times and each new record once", () => {
  const w = world(), port = counted(w.journal);
  const { service } = w.open(port), scope = room(service);
  assert.equal(port.full, 1, "opening reads it");
  const before = w.journal.all().length;
  port.delivered = 0;
  service.room(ann, scope.id); // the last record of the setup
  assert.equal(port.delivered, 1);
  for (let i = 0; i < 20; i++) {
    service.room(ben, scope.id);
    service.messages(ben, scope);
    service.events(ben, scope);
  }
  assert.equal(port.delivered, 1, "nothing new, so nothing is handed out");
  service.send(ben, scope, "Synthetic", "synthetic-sent");
  service.edit(ben, scope, "synthetic-sent", "Synthetic edit");
  service.revertEdit(ben, scope, "synthetic-sent", 1);
  service.setDeleted(ben, scope, "synthetic-sent", true);
  service.setDeleted(ben, scope, "synthetic-sent", false);
  assert.equal(service.messages(ann, scope).items[0]!.revision, 5);
  assert.equal(service.expire(), 0);
  service.abuseMetrics(staff);
  assert.deepEqual({ full: port.full, delivered: port.delivered }, { full: 1, delivered: 6 });
  assert.equal(w.journal.all().length, before + 5);
});

test("random writes through two instances and the shared journal read exactly like a fresh open and a full replay", () => {
  let accepted = 0, refused = 0, plainReads = 0;
  const kinds = new Set<string>();
  for (let seed = 1; seed <= 3; seed++) {
    let x = seed * 7919;
    const random = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 12) % n; };
    const pick = <T>(rows: readonly T[]): T => rows[random(rows.length)]!;
    const w = world(seed % 2 ? { abuse: policy } : {}), port = counted(w.journal);
    const instances = [w.open(port), w.open(port)], reference = w.open(plain(w.journal));
    const opened = port.full, scopes: MessageScope[] = [], messages: string[] = [], requests = ["synthetic-missing"];
    for (let step = 0; step < 60; step++) {
      w.at += random(3) ? random(3) : random(12) ? 0 : 60;
      const { service } = pick(instances), me = pick(people), other = pick(people), id = `synthetic-${seed}-${step}`;
      const scope = scopes.length ? pick(scopes) : { kind: "room", id: "synthetic-missing" } as const;
      const message = messages.length ? pick(messages.slice(-6)) : "synthetic-missing";
      const author = people.find(p => p.principalId === instances[0]!.port.lookupModerationTarget(message)?.authorId) ?? me;
      const home = instances[0]!.port.lookupModerationTarget(message);
      const at = home?.roomId ? { kind: "room", id: home.roomId } as const : home?.conversationId ? { kind: "dm", id: home.conversationId } as const : scope;
      const write = (): unknown => {
        switch (step < 2 ? 0 : random(16)) {
          case 0: { const made = room(service, id); scopes.push(made); messages.push(...people.map(p => id + "-" + p.principalId)); return made; }
          case 1: return service.setMembership(random(2) ? ann : me, pick(scopes).id, other.principalId, random(2) > 0);
          case 2: { const made = service.openConversation(ann, ben.principalId, id); scopes.push({ kind: "dm", id }); return made; }
          case 3: { const made = service.request(me, other.principalId, id); requests.push(id); return made; }
          case 4: case 5: {
            const made = service.decideRequest(random(4) ? other : me, pick(requests), pick(["accepted", "accepted", "declined", "blocked"] as const), id);
            if (made.state === "accepted") scopes.push({ kind: "dm", id });
            return made;
          }
          case 6: case 7: case 8: { const made = service.send(me, scope, random(4) ? "Synthetic " + step : mentions, id); messages.push(id); return made; }
          case 9: case 10: return service.edit(author, at, message, "Synthetic edit " + step);
          case 11: return service.revertEdit(author, at, message, 1);
          case 12: return service.setDeleted(author, at, message, true);
          case 13: { service.setDeleted(author, at, message, true); return service.setDeleted(author, at, message, false); }
          case 14: return service.appealAbuse(author, service.ownAbuseHolds(author)[0]?.messageId ?? message, "Synthetic appeal");
          default: { // straight to the shared journal, past every service
            const room = pick(scopes), held = service.memberships(ann, room.id).find(m => m.principalId === me.principalId);
            if (held?.state !== "active") return null;
            return w.journal.append({ id, at: Math.max(w.at, w.journal.all().at(-1)!.at), actorId: ann.principalId, kind: "membership",
              membership: { roomId: room.id, principalId: me.principalId, state: "left", updatedAt: Math.max(w.at, w.journal.all().at(-1)!.at) } });
          }
        }
      };
      const result = outcome(write) as { value?: unknown };
      if ("value" in result) { accepted++; scramble(result.value); } else refused++;
      const recent = messages.slice(-5), label = `seed ${seed} step ${step}`;
      // A kept instance goes first, so the expiries due now are its own.
      const first = reads(instances[step % 2]!, scopes.slice(-3), recent);
      assert.deepEqual(reads(w.open(w.journal), scopes.slice(-3), recent), first, label + ", fresh open");
      const second = reads(instances[1 - step % 2]!, scopes.slice(-3), recent);
      assert.deepEqual(second, first, label + ", other instance");
      if (step % 20 === 19) {
        assert.deepEqual(reads(reference, scopes.slice(-3), recent), first, label + ", full replay");
        plainReads++;
      }
      scramble(first); scramble(second);
    }
    assert.equal(port.full, opened, "no call after opening read the whole journal");
    for (const record of w.journal.all()) kinds.add(record.kind);
  }
  assert.deepEqual([...kinds].sort(), ["abuse-appeal", "abuse-throttled", "conversation", "deleted", "edited", "expired", "membership", "request",
    "request-decision", "restored", "reverted", "room", "sent"]);
  assert.ok(accepted > 60 && refused > 30 && plainReads === 9, JSON.stringify({ accepted, refused, plainReads }));
});

test("a removal, a block and a leave written by another instance apply on the very next call", () => {
  const w = world(), port = counted(w.journal), { service } = w.open(port), other = w.open().service;
  const scope = room(service);
  const request = service.request(ann, cat.principalId, "synthetic-request");
  service.decideRequest(cat, request.id, "accepted", "synthetic-dm");
  const dm: MessageScope = { kind: "dm", id: "synthetic-dm" };
  service.send(ann, dm, "Synthetic private", "synthetic-private");
  assert.equal(service.messages(ben, scope).items.length, 4);
  assert.equal(service.messages(cat, dm).items.length, 1);

  other.setMembership(ann, scope.id, ben.principalId, false);
  const length = w.journal.all().length;
  for (const refused of [() => service.messages(ben, scope), () => service.events(ben, scope), () => service.room(ben, scope.id),
    () => service.eligibility(ben, scope.id), () => service.memberships(ben, scope.id), () => service.send(ben, scope, "Synthetic late"),
    () => service.edit(ben, scope, "synthetic-room-" + ben.principalId, "Synthetic late")])
    assert.throws(refused, /Messaging access denied/);
  assert.deepEqual(service.rooms(ben), []);
  assert.equal(service.messages(cat, scope).items.length, 4);

  other.decideRequest(cat, request.id, "blocked");
  for (const refused of [() => service.messages(cat, dm), () => service.messages(ann, dm), () => service.send(ann, dm, "Synthetic late")])
    assert.throws(refused, /Messaging access denied/);
  other.setDeleted(cat, scope, "synthetic-room-" + cat.principalId, true);
  assert.equal(service.messages(ann, scope).items.find(m => m.authorId === cat.principalId)?.content, undefined);
  assert.equal(port.full, 1);
  assert.equal(w.journal.all().length, length + 2, "only the other instance wrote");
});

test("an invalid outside record refuses every later call and nothing is written behind it", () => {
  const bad: ((last: MessagingRecord) => MessagingRecord[])[] = [
    last => [{ id: "synthetic-bad", at: last.at, kind: "expired", messageId: "synthetic-room-" + ben.principalId }], // before its deadline
    last => [{ id: "synthetic-bad", at: last.at - 1, actorId: ben.principalId, kind: "deleted", messageId: "synthetic-room-" + ben.principalId }], // back in time
    last => [ // a valid removal does not get through on its own
      { id: "synthetic-valid", at: last.at, actorId: ann.principalId, kind: "membership",
        membership: { roomId: "synthetic-room", principalId: ben.principalId, state: "left", updatedAt: last.at } },
      { id: "synthetic-bad", at: last.at, actorId: ben.principalId, kind: "restored", messageId: "synthetic-room-" + ben.principalId },
    ],
  ];
  for (const [i, make] of bad.entries()) {
    const w = world(), port = counted(w.journal), instance = w.open(port), { service } = instance, scope = room(service);
    assert.equal(service.messages(ben, scope).items.length, 4);
    for (const record of make(w.journal.all().at(-1)!)) w.journal.append(record);
    const before = w.journal.all();
    w.at += RETENTION;
    for (let round = 0; round < 3; round++) for (const call of [
      () => service.room(ann, scope.id), () => service.messages(ann, scope), () => service.events(ben, scope), () => service.expire(),
      () => service.send(ann, scope, "Synthetic"), () => service.setDeleted(ann, scope, "synthetic-room-" + ann.principalId, true),
      () => service.createRoom(ann, { kind: "group", title: "Synthetic" }), () => service.abuseMetrics(staff),
      () => service.ownAbuseHolds(ann), () => instance.port.lookupModerationTarget("synthetic-room-" + ann.principalId),
    ]) assert.throws(call, /Invalid messaging journal/, `case ${i}`);
    assert.throws(() => w.open(), /Invalid messaging journal/);
    assert.deepEqual(w.journal.all(), before);
    assert.equal(port.full, 1, "the good records are not read again");
  }
});

test("a refused replay leaves the kept state as it was", () => {
  const w = world(), port = counted(w.journal), since = port.since;
  const { service } = w.open(port), scope = room(service), other = w.open().service;
  assert.equal(service.messages(ben, scope).items.length, 4);
  other.setMembership(ann, scope.id, ben.principalId, false);
  other.send(ann, scope, "Synthetic", "synthetic-new");
  let bad = 0;
  port.since = (count, last, all) => {
    const rows = since(count, last, all);
    if (!rows?.length) return rows;
    bad++; // after the good removal comes a record that no replay accepts
    return [...rows, { id: "synthetic-bad", at: w.at, kind: "expired", messageId: "synthetic-missing" }];
  };
  for (let i = 0; i < 3; i++) assert.throws(() => service.messages(ann, scope), /Invalid messaging journal/);
  assert.equal(bad, 3);
  port.since = since;
  assert.throws(() => service.messages(ben, scope), /Messaging access denied/);
  assert.equal(service.messages(ann, scope).items.length, 5);
  assert.equal(port.full, 1);
});

test("a refused record in the confirming answer leaves the kept state as it was", () => {
  // First comes a good removal, seen while loading or after the clock was read. The invalid record comes with the answer that confirms it.
  for (const late of [false, true]) {
    let inside: (() => void) | undefined;
    const w = world(), port = counted(w.journal), since = port.since;
    const clock = () => { const once = inside; inside = undefined; once?.(); return w.at; };
    const { service } = w.open(port, { clock } as Partial<MessagingOptions>), scope = room(service), other = w.open().service;
    assert.equal(service.messages(ben, scope).items.length, 4);
    const kept = w.journal.all().length, remove = () => { other.setMembership(ann, scope.id, ben.principalId, false); };
    if (late) inside = remove; else remove();
    let asked: number[] = [];
    port.since = (count, last, all) => {
      asked.push(count);
      return count > kept ? [{ id: "synthetic-bad", at: w.at, kind: "expired", messageId: "synthetic-missing" }] : since(count, last, all);
    };
    for (let round = 0; round < 3; round++) {
      asked = [];
      assert.throws(() => service.messages(ben, scope), /Invalid messaging journal/);
      assert.deepEqual(asked, late && round === 0 ? [kept, kept, kept + 1] : [kept, kept + 1], `late ${late}, round ${round}`);
    }
    port.since = since;
    assert.throws(() => service.messages(ben, scope), /Messaging access denied/);
    assert.equal(service.messages(ann, scope).items.length, 4);
    assert.equal(port.full, 1);
  }
});

test("neither a host hook nor a caller can change what the service keeps", () => {
  const w = world({ abuse: policy }), rooms: unknown[] = [], stored: MessagingRecord[] = [];
  const port = counted(w.journal);
  port.append = record => { w.journal.append(record); stored.push(record); scramble(record); };
  const instance = w.open(port, { eligibility: given => { rooms.push(given); scramble(given); return { ...allowed }; } });
  const { service } = instance;
  const scope = { kind: "room", id: "synthetic-room" } as const;
  scramble(service.createRoom(ann, { kind: "group", title: "Synthetic" }, scope.id));
  scramble(service.setMembership(ann, scope.id, ben.principalId, true));
  scramble(service.setMembership(ben, scope.id, ben.principalId, true));
  scramble(service.openConversation(ann, ben.principalId, "synthetic-dm"));
  scramble(service.request(ann, cat.principalId, "synthetic-request"));
  scramble(service.decideRequest(cat, "synthetic-request", "accepted", "synthetic-dm-two"));
  const sent = service.send(ben, scope, "Synthetic", "synthetic-sent");
  scramble(sent.content); scramble(sent.scope);
  w.at += 2;
  scramble(service.edit(ben, scope, "synthetic-sent", "Synthetic edit"));
  w.at += 2;
  scramble(service.revertEdit(ben, scope, "synthetic-sent", 1));
  service.setDeleted(ben, scope, "synthetic-sent", true);
  w.at += 2;
  service.setDeleted(ben, scope, "synthetic-sent", false);
  w.at += 2;
  scramble(service.send(ben, scope, mentions, "synthetic-held"));
  scramble(service.appealAbuse(ben, "synthetic-held", "Synthetic appeal"));
  scramble(service.send(ann, { kind: "dm", id: "synthetic-dm" }, "Synthetic direct", "synthetic-direct"));

  const scopes: MessageScope[] = [scope, { kind: "dm", id: "synthetic-dm" }, { kind: "dm", id: "synthetic-dm-two" }];
  const messages = ["synthetic-sent", "synthetic-held", "synthetic-direct"];
  const expected = reads(w.open(plain(w.journal)), scopes, messages);
  assert.match(JSON.stringify(expected), /mass-mention/);
  assert.doesNotMatch(JSON.stringify(expected), /scrambled/);
  for (let i = 0; i < 3; i++) {
    const actual = reads(instance, scopes, messages);
    assert.deepEqual(actual, expected, `read ${i}`);
    scramble(actual);
    for (const given of rooms) assert.deepEqual(Object.values(given as object), Array(5).fill("scrambled"));
  }
  assert.ok(rooms.length > 10 && stored.length === w.journal.all().length);
  assert.equal(port.full, 1);
});

test("after an expiry sweep every read equals a freshly opened service, for memory and file journals", t => {
  const dir = mkdtempSync(join(tmpdir(), "messaging-kept.synthetic."));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const iso = () => new Date(START * 1000).toISOString();
  for (const journal of [new InMemoryCommunityRepository<MessagingRecord>(iso), new FileCommunityRepository<MessagingRecord>(join(dir, "journal.synthetic.jsonl"), iso)]) {
    const w = world({}, journal), port = counted(journal), instance = w.open(port), { service } = instance, scope = room(service);
    service.edit(ben, scope, "synthetic-room-" + ben.principalId, "Synthetic SECRET edit");
    service.setDeleted(cat, scope, "synthetic-room-" + cat.principalId, true);
    w.at += RETENTION - 1;
    service.send(dan, scope, "Synthetic late", "synthetic-late");
    w.at += 1;
    const length = journal.all().length;
    port.delivered = 0;
    assert.equal(service.expire(), 4);
    // The late message first, then each expiry, read back from the store once.
    assert.deepEqual({ full: port.full, delivered: port.delivered }, { full: 1, delivered: 5 });
    assert.equal(service.messages(ann, scope).items.length, 5);
    assert.equal(port.delivered, 5, "the swept state was kept");
    assert.deepEqual(journal.all().slice(length).map(r => r.kind === "expired" && r.messageId), people.map(p => "synthetic-room-" + p.principalId));

    const ids = [...people.map(p => "synthetic-room-" + p.principalId), "synthetic-late"], actual = reads(instance, [scope], ids);
    assert.deepEqual(actual, reads(w.open(journal), [scope], ids));
    assert.deepEqual(actual, reads(w.open(plain(journal)), [scope], ids));
    assert.doesNotMatch(JSON.stringify(actual), /SECRET|hello/);
    assert.match(JSON.stringify(actual), /Synthetic late/);
    // Every later kind of write still works on the swept state.
    service.edit(dan, scope, "synthetic-late", "Synthetic later");
    service.setMembership(ann, scope.id, ben.principalId, false);
    assert.throws(() => service.messages(ben, scope), /Messaging access denied/);
    assert.throws(() => service.edit(ben, scope, "synthetic-room-" + ben.principalId, "Synthetic"), /Messaging access denied/);
    assert.deepEqual(reads(instance, [scope], ids), reads(w.open(plain(journal)), [scope], ids));
    assert.equal(port.full, 1);
  }
});

test("records that arrive while a sweep writes are applied in journal order, without a full read", () => {
  const w = world(), port = counted(w.journal), instance = w.open(port), { service } = instance, scope = room(service);
  w.at += RETENTION - 1;
  service.send(ann, scope, "Synthetic late", "synthetic-late");
  w.at += 1;
  let writes = 0;
  port.append = record => {
    const outside = (id: string, principalId: string): MessagingRecord => ({ id, at: w.at, actorId: ann.principalId, kind: "membership",
      membership: { roomId: scope.id, principalId, state: "left", updatedAt: w.at } });
    writes++;
    if (writes === 1) w.journal.append(outside("synthetic-before", ben.principalId)); // ahead of the expiry
    w.journal.append(record);
    if (writes === 2) w.journal.append(outside("synthetic-after", cat.principalId)); // behind it
  };
  assert.throws(() => service.messages(ben, scope), /Messaging access denied/);
  assert.throws(() => service.messages(cat, scope), /Messaging access denied/);
  assert.equal(service.messages(dan, scope).items.filter(m => m.state === "expired").length, 4);
  const order = w.journal.all().slice(-6).map(r => r.kind);
  assert.deepEqual(order, ["membership", "expired", "expired", "membership", "expired", "expired"]);
  assert.deepEqual(reads(instance, [scope], ["synthetic-late"]), reads(w.open(plain(w.journal)), [scope], ["synthetic-late"]));
  assert.equal(port.full, 1);
});

test("a replaced reader is read in full on every call, and nothing that it returned is kept", () => {
  const w = world(), journal = w.journal as InMemoryCommunityRepository<MessagingRecord>;
  const { service } = w.open(), scope = room(service);
  service.setMembership(ann, scope.id, ben.principalId, false);
  const shown = () => outcome(() => service.messages(ben, scope).items.length);
  const denied = { refused: "MessagingDenied: Messaging access denied" }, own = InMemoryCommunityRepository.prototype.all;
  assert.deepEqual(shown(), denied);
  const withoutLeave = () => own.call(journal).filter(r => (r as MessagingRecord).kind !== "membership" ||
    (r as Extract<MessagingRecord, { kind: "membership" }>).membership.state !== "left") as MessagingRecord[];
  let full = 0;
  journal.all = () => { full++; return withoutLeave(); };
  for (let i = 1; i <= 3; i++) {
    const before = full;
    assert.deepEqual(shown(), { value: 4 }, "the reader the service sees decides");
    assert.ok(full > before);
  }
  delete (journal as Partial<typeof journal>).all;
  assert.deepEqual([shown(), shown()], [denied, denied]);

  // This reader puts the journal's own back while it runs. So the look after the clock uses the other one.
  const once = (rows: () => MessagingRecord[]) => {
    journal.all = () => { delete (journal as Partial<typeof journal>).all; return rows(); };
  };
  once(withoutLeave);
  assert.deepEqual([shown(), shown()], [denied, denied]);
  once(() => withoutLeave().map(r => r.kind === "room" ? { ...r, room: { ...r.room, title: "Altered" } } : r));
  assert.deepEqual([shown(), shown()], [{ refused: "Error: Invalid messaging journal" }, denied]);
  once(withoutLeave);
  assert.equal(service.abuseMetrics(staff).total, 0); // does not read the clock, and nothing of the other reader is kept
  assert.deepEqual(shown(), denied);
});

test("another reader counts as replaced even when the port vouches for any reader", () => {
  const w = world(), port = counted(w.journal);
  port.since = (count, last) => w.journal.since!(count, last, w.journal.all);
  const { service } = w.open(port), scope = room(service), first = port.all;
  service.messages(ben, scope);
  assert.equal(port.full, 1);
  let other = 0;
  port.all = () => { other++; return w.journal.all(); };
  service.messages(ben, scope);
  assert.equal(other, 1, "read once in full, then kept with the new reader");
  service.messages(ben, scope);
  assert.equal(other, 1);
  port.all = first;
  service.messages(ben, scope);
  assert.deepEqual({ full: port.full, other }, { full: 2, other: 1 });
});

test("a kept state is used only while the journal confirms it", () => {
  // This write reaches the store but not the journal's list.
  const w = world(), { service } = w.open(), scope = room(service);
  assert.equal(service.messages(ben, scope).items.length, 4);
  const store = (w.journal as unknown as { records: { append(record: MessagingRecord, version: 0): void } }).records;
  store.append({ id: "synthetic-missed", at: w.at, actorId: ann.principalId, kind: "membership",
    membership: { roomId: scope.id, principalId: ben.principalId, state: "left", updatedAt: w.at } }, 0);
  assert.throws(() => service.messages(ben, scope), /Messaging access denied/);

  // Another journal with as many records and another last one.
  const v = world(), base = v.open().service, target = room(base), other = new InMemoryCommunityRepository<MessagingRecord>(() => new Date(START * 1000).toISOString());
  base.send(ann, target, "Synthetic last", "synthetic-last");
  for (const record of v.journal.all().slice(0, -1)) other.append(record);
  other.append({ id: "synthetic-other", at: v.at, actorId: ann.principalId, kind: "membership",
    membership: { roomId: target.id, principalId: ben.principalId, state: "left", updatedAt: v.at } });
  let current: Journal = v.journal;
  const swapped = v.open({ all: () => current.all(), get: id => current.get(id), append: record => current.append(record),
    since: (count, last) => current.since!(count, last, current.all) }).service;
  assert.equal(swapped.messages(ben, target).items.length, 5);
  current = other;
  assert.throws(() => swapped.messages(ben, target), /Messaging access denied/);

  // A live array instead of a snapshot does not grow the kept records.
  const rows: MessagingRecord[] = [], live = world().open({ all: () => rows, get: () => undefined, append: record => { rows.push(record); },
    since: (count, last) => count > 0 && rows[count - 1]?.id !== last ? undefined : rows.slice(count) }).service, place = room(live);
  assert.equal(live.messages(ben, place).items.length, 4);
  rows.push({ id: "synthetic-live", at: START, actorId: ann.principalId, kind: "membership",
    membership: { roomId: place.id, principalId: ben.principalId, state: "left", updatedAt: START } });
  assert.throws(() => live.messages(ben, place), /Messaging access denied/);
});

test("state is built from what the store holds, never from the caller's objects", () => {
  const w = world(), port = counted(w.journal);
  port.append = record => w.journal.append(record.kind === "room" ? { ...record, room: { ...record.room, title: "Stored title" } } :
    record.kind === "expired" ? { ...record, id: "stored-" + record.messageId } : record);
  const instance = w.open(port), { service } = instance, scope = room(service);
  assert.equal(service.room(ann, scope.id).title, "Stored title");
  w.at += RETENTION;
  assert.equal(service.expire(), 4);
  assert.deepEqual(service.events(ann, scope).items.map(event => event.id), people.map(p => "stored-synthetic-room-" + p.principalId).reverse());
  assert.deepEqual(reads(instance, [scope], []), reads(w.open(plain(w.journal)), [scope], []));
  assert.equal(port.full, 1);
});

test("a write that the store silently lost leaves no trace in the kept state", () => {
  const w = world({ abuse: policy }), port = counted(w.journal), instance = w.open(port), { service } = instance;
  const scope = { kind: "room", id: "synthetic-room" } as const, messages = ["synthetic-sent", "synthetic-lost", "synthetic-held"];
  const scopes: MessageScope[] = [scope, { kind: "room", id: "synthetic-lost" }, { kind: "dm", id: "synthetic-dm" }];
  service.createRoom(ann, { kind: "group", title: "Synthetic" }, scope.id);
  service.setMembership(ann, scope.id, ben.principalId, true);
  service.setMembership(ben, scope.id, ben.principalId, true);
  service.request(cat, dan.principalId, "synthetic-request");
  service.send(ben, scope, "Synthetic first", "synthetic-sent");
  w.at += 2;
  service.send(ben, scope, mentions, "synthetic-held");
  const store = port.append;
  const lose = (write: () => unknown) => {
    w.at += 2;
    const length = w.journal.all().length;
    port.append = () => {};
    try { write(); } finally { port.append = store; }
    assert.equal(w.journal.all().length, length);
    assert.deepEqual(reads(instance, scopes, messages), reads(w.open(plain(w.journal)), scopes, messages), String(write));
  };
  lose(() => service.createRoom(ann, { kind: "group", title: "Synthetic" }, "synthetic-lost"));
  lose(() => service.setMembership(ann, scope.id, cat.principalId, true));
  lose(() => service.setMembership(ann, scope.id, ben.principalId, false));
  lose(() => service.openConversation(ann, ben.principalId, "synthetic-dm"));
  lose(() => service.request(ann, cat.principalId, "synthetic-lost"));
  lose(() => service.decideRequest(dan, "synthetic-request", "accepted", "synthetic-dm"));
  lose(() => service.send(ben, scope, "Synthetic lost", "synthetic-lost"));
  lose(() => service.send(ben, scope, mentions, "synthetic-lost"));
  lose(() => service.appealAbuse(ben, "synthetic-held", "Synthetic lost appeal"));
  lose(() => service.setDeleted(ben, scope, "synthetic-sent", true));
  lose(() => service.edit(ben, scope, "synthetic-sent", "Synthetic lost edit"));
  // The lost second revision comes back neither by a restore nor by a revert.
  service.setDeleted(ben, scope, "synthetic-sent", true);
  w.at += 2;
  service.setDeleted(ben, scope, "synthetic-sent", false);
  assert.deepEqual(service.messages(ann, scope).items.map(m => [m.revision, m.content?.[0]?.text]), [[3, "Synthetic first"]]);
  w.at += 2;
  assert.throws(() => service.revertEdit(ben, scope, "synthetic-sent", 2), /Messaging access denied/);
  assert.equal(service.revertEdit(ben, scope, "synthetic-sent", 1).revision, 4);
  assert.equal(service.appealAbuse(ben, "synthetic-held", "Synthetic appeal").state, "pending");
  assert.deepEqual(reads(instance, scopes, messages), reads(w.open(plain(w.journal)), scopes, messages));
  assert.equal(port.full, 1);

  w.at += RETENTION;
  port.append = () => {};
  assert.throws(() => service.expire(), /Invalid messaging journal/, "a lost expiry is no expiry");
  port.append = store;
  assert.equal(service.expire(), 2);
});

test("a sweep that stops half way keeps nothing of its own, and the next one finishes it", () => {
  const w = world(), port = counted(w.journal), instance = w.open(port), { service } = instance, scope = room(service);
  assert.equal(service.messages(ben, scope).items.length, 4);
  w.at += RETENTION;
  const store = port.append;
  port.append = record => {
    port.append = store;
    store(record);
    w.journal.append({ id: "synthetic-future", at: w.at + 1, actorId: ann.principalId, kind: "membership",
      membership: { roomId: scope.id, principalId: ben.principalId, state: "left", updatedAt: w.at + 1 } });
  };
  assert.throws(() => service.expire(), /clock moved backwards/);
  assert.throws(() => service.expire(), /clock moved backwards/);
  w.at += 1;
  assert.throws(() => service.messages(ben, scope), /Messaging access denied/);
  const ids = people.map(p => "synthetic-room-" + p.principalId);
  assert.deepEqual(w.journal.all().flatMap(r => r.kind === "expired" ? [r.messageId] : []), ids);
  assert.deepEqual(reads(instance, [scope], ids), reads(w.open(plain(w.journal)), [scope], ids));
  assert.equal(port.full, 1);
});

test("what the port did not vouch for is not kept, even when it later vouches for as many records", () => {
  const w = world(), port = counted(w.journal), own = { all: w.journal.all.bind(w.journal), since: port.since };
  let sure = true;
  port.all = () => { port.full++; return own.all().map(r => sure || r.kind !== "room" ? r : { ...r, room: { ...r.room, title: "Unsure title" } }); };
  port.since = (count, last) => sure ? w.journal.since!(count, last, w.journal.all) : undefined;
  const { service } = w.open(port), scope = room(service), title = () => service.room(ann, scope.id).title;
  assert.equal(title(), "Synthetic");
  assert.equal(port.full, 1);
  sure = false;
  assert.equal(title(), "Unsure title");
  const unsure = port.full;
  assert.equal(service.abuseMetrics(staff).total, 0);
  assert.equal(port.full, unsure + 2, "a refusal after a full read starts exactly one more");
  sure = true;
  const before = port.full;
  assert.equal(title(), "Synthetic");
  assert.equal(port.full, before + 1, "nothing was kept, so the journal is read once more");
  assert.equal(title(), "Synthetic");
  assert.equal(port.full, before + 1);
});

test("a write from inside a host hook does not change the state that the running call holds", () => {
  const scope = { kind: "room", id: "synthetic-room" } as const, mine = "synthetic-mine", removed = "synthetic-removed";
  const calls: Record<string, (s: MessagingService) => unknown> = {
    messages: s => s.messages(cat, scope), events: s => s.events(cat, scope), eligibility: s => s.eligibility(cat, scope.id),
    conversations: s => s.conversations(ann), accept: s => s.setMembership(cat, scope.id, cat.principalId, true),
    send: s => s.send(cat, scope, "Synthetic sent", "synthetic-sent"), edit: s => s.edit(ben, scope, mine, "Synthetic outer"),
    revert: s => s.revertEdit(ben, scope, mine, 1), restore: s => s.setDeleted(dan, scope, removed, false),
  };
  /** Runs one call, makes the writes inside its host call number `at`, then reads. */
  const run = (call: (s: MessagingService) => unknown, at: number, kept: boolean) => {
    let count = 0, wrote = false, armed = false;
    const host = () => {
      if (!armed || ++count !== at || wrote) return;
      wrote = true;
      w.at += 1; // the first four messages expire inside the running call
      const { service } = instance;
      service.edit(ben, scope, mine, "Synthetic nested");
      service.setDeleted(dan, scope, removed, false);
      service.edit(dan, scope, removed, "Synthetic nested too");
      service.send(ann, scope, "Synthetic nested three", "synthetic-nested");
      service.request(dan, cat.principalId, "synthetic-request");
      service.createRoom(cat, { kind: "group", title: "Synthetic nested" }, "synthetic-room-two");
      service.setMembership(ann, scope.id, cat.principalId, false);
    };
    const w = world({ accountMax: 4, requestMax: 3, moderation: () => { host(); return false; }, eligibility: () => { host(); return allowed; },
      relationship: (identity, peerId) => { host(); return [identity.principalId, peerId].includes(dan.principalId) ? "others" : "friends"; } });
    const instance = w.open(kept ? w.journal : plain(w.journal)), { service } = instance;
    room(service);
    w.at += RETENTION - 1;
    service.send(ben, scope, "Synthetic first", mine);
    service.edit(ben, scope, mine, "Synthetic second");
    service.send(dan, scope, "Synthetic removed", removed);
    service.setDeleted(dan, scope, removed, true);
    service.openConversation(ann, ben.principalId, "synthetic-dm");
    armed = true;
    const during = outcome(() => call(service));
    const fired = wrote;
    wrote = true; // from here on the hooks only answer
    const after = reads(instance, [scope, { kind: "dm", id: "synthetic-dm" }], [mine, "synthetic-nested"], [ann, cat]);
    // Event ids are random; everything else must match.
    const text = JSON.stringify({ during, after, journal: w.journal.all() }).replaceAll(/message-event-[0-9a-f-]+/g, "event");
    return { fired, text };
  };
  for (const [name, call] of Object.entries(calls)) {
    let at = 1;
    for (;; at++) {
      const kept = run(call, at, true);
      // The plain journal is replayed in full on every call: the reference answer.
      assert.deepEqual(kept, run(call, at, false), `${name}, write in host call ${at}`);
      if (!kept.fired) break;
    }
    assert.ok(at > 1, `${name} calls the host`);
  }
});

test("a removal written while the clock is read applies to that same call, without a full read", () => {
  for (const by of ["same instance", "other instance", "journal"]) {
    let inside: (() => void) | undefined;
    const w = world(), port = counted(w.journal);
    const clock = () => { const once = inside; inside = undefined; once?.(); return w.at; };
    const { service } = w.open(port, { clock } as Partial<MessagingOptions>), other = w.open().service, scope = room(service);
    assert.equal(service.messages(ben, scope).items.length, 4);
    const remove = () => by === "journal" ? w.journal.append({ id: "synthetic-remove", at: w.at, actorId: ann.principalId, kind: "membership",
      membership: { roomId: scope.id, principalId: ben.principalId, state: "left", updatedAt: w.at } }) :
      void (by === "same instance" ? service : other).setMembership(ann, scope.id, ben.principalId, false);
    inside = remove;
    assert.throws(() => service.messages(ben, scope), /Messaging access denied/, by);
    assert.equal(service.messages(ann, scope).items.length, 4, by);
    assert.equal(port.full, 1, by);
  }
});

test("an adopted room guard, its holds and its throttles reach an instance that opened before it", () => {
  const w = world({ abuse: policy }), port = counted(w.journal);
  const unguarded = w.open(port, { abuse: undefined }).service, guarded = w.open().service, scope = { kind: "room", id: "synthetic-room" } as const;
  unguarded.createRoom(ann, { kind: "group", title: "Synthetic" }, scope.id);
  unguarded.send(ann, scope, "Synthetic first", "synthetic-first");
  w.at += 2;
  guarded.send(ann, scope, mentions, "synthetic-held");
  assert.deepEqual(unguarded.messages(ann, scope).items.map(m => m.id), ["synthetic-first"]);
  assert.equal(unguarded.ownAbuseHolds(ann).length, 1);
  guarded.setMembership(ann, scope.id, ben.principalId, true); // says nothing about the guard
  assert.equal(unguarded.memberships(ann, scope.id).length, 2);
  assert.throws(() => unguarded.send(ann, scope, "Synthetic without a guard"), /Messaging access denied/);
  assert.throws(() => guarded.send(ann, scope, "Synthetic too soon"), /rate limit/);
  assert.equal(unguarded.abuseMetrics(staff).total, 2);
  guarded.appealAbuse(ann, "synthetic-held", "Synthetic appeal");
  assert.equal(unguarded.abuseMetrics(staff).pendingAppeals, 1);
  assert.equal(unguarded.ownAbuseAppeals(ann).length, 1);
  assert.equal(port.full, 1);
});

test("a write that another instance made first is refused by the last check and leaves the next call right", () => {
  let hook: (() => void) | undefined;
  const w = world(), port = counted(w.journal), other = w.open().service;
  const instance = w.open(port, { eligibility: () => { const once = hook; hook = undefined; once?.(); return allowed; } }), { service } = instance;
  const scope = room(service);
  service.setMembership(ann, scope.id, cat.principalId, false);
  service.setMembership(ann, scope.id, cat.principalId, true);
  hook = () => { other.setMembership(cat, scope.id, cat.principalId, true); };
  const length = w.journal.all().length;
  assert.throws(() => service.setMembership(cat, scope.id, cat.principalId, true), /Invalid messaging input/);
  assert.equal(w.journal.all().length, length + 1);
  assert.equal(service.setMembership(cat, scope.id, cat.principalId, true).state, "active");
  assert.equal(w.journal.all().length, length + 1, "active already, so nothing is written");
  const ids = people.map(p => "synthetic-room-" + p.principalId);
  assert.deepEqual(reads(instance, [scope], ids), reads(w.open(plain(w.journal)), [scope], ids));
  assert.equal(port.full, 1);
});

test("a removal that arrives inside any look at the journal applies to the call that looked", () => {
  // One read and one write: every other call looks at the journal in the same places.
  const calls: Record<string, (s: MessagingService, scope: MessageScope) => unknown> = {
    messages: (s, scope) => s.messages(ben, scope), send: (s, scope) => s.send(ben, scope, "Synthetic late", "synthetic-late"),
  };
  const shown = (s: MessagingService, scope: MessageScope) => [s.messages(ann, scope), s.memberships(ann, scope.id), outcome(() => s.room(ben, scope.id))];
  // The second way misses the journal's list, so `since` refuses and names nothing.
  // With the third, the port hands on its own reader. So `since` refuses from the start.
  for (const way of ["listed", "behind", "refusing"]) for (const reopened of [false, true]) for (const [name, call] of Object.entries(calls)) {
    let at = 1;
    for (;; at++) {
      let looks = 0, armed = false, wrote = false;
      const w = world({ eligibility: () => {
        if (armed) { armed = false; other.send(ann, scope, "Synthetic other", "synthetic-other"); armed = true; }
        return allowed;
      } });
      const port = counted(w.journal), { since, all } = port, other = w.open().service;
      const look = () => {
        if (!armed || ++looks !== at) return;
        wrote = true;
        const record: MessagingRecord = { id: "synthetic-remove", at: w.at, actorId: ann.principalId, kind: "membership",
          membership: { roomId: scope.id, principalId: ben.principalId, state: "left", updatedAt: w.at } };
        if (way === "behind") (w.journal as unknown as { records: { append(record: MessagingRecord, version: 0): void } }).records.append(record, 0);
        else w.journal.append(record);
      };
      port.since = (count, last, reader) => { look(); return way === "refusing" ? w.journal.since!(count, last, reader) : since(count, last, reader); };
      port.all = () => { look(); return all(); };
      let instance = w.open(port);
      const scope = room(instance.service), label = `${name}, look ${at}, ${way}, reopened ${reopened}`;
      w.at += RETENTION - 1;
      instance.service.send(ben, scope, "Synthetic mine", "synthetic-mine");
      other.send(ann, scope, "Synthetic pending", "synthetic-pending"); // so the first look finds something
      if (reopened) instance = w.open(port); // unless a full read has just returned it
      w.at += 1; // and the first four messages expire
      armed = true;
      const during = outcome(() => call(instance.service, scope)) as { refused?: string };
      armed = false;
      if (!wrote) { assert.equal(during.refused, undefined, label); break; }
      assert.match(during.refused ?? "answered", /^Messaging(Denied|InputError): /, label);
      const rows = w.journal.all();
      assert.ok(!rows.slice(rows.findIndex(r => r.id === "synthetic-remove")).some(r => r.kind !== "expired" && r.actorId === ben.principalId), label);
      assert.deepEqual(shown(instance.service, scope), shown(w.open().service, scope), label);
    }
    // Two looks to load, one after the clock, one for each expiry and a last one. A write looks twice more.
    // After each refusal the whole journal is read, and that is a look too. Nothing is kept, so loading starts with such a read.
    assert.equal(at - 1, way === "refusing" ? (name === "send" ? 18 : 15) : (name === "send" ? 10 : 8) - (reopened ? 1 : 0), `${name}, ${way}`);
  }
});

test("records that arrive with the last look of a sweep meet its deadline and clock checks", () => {
  /** The clock read adds one harmless record, so that the sweep has something to confirm in its last look. */
  const swept = (refusing: boolean, late: (w: World, scope: MessageScope) => MessagingRecord) => {
    let armed = false, looks = 0;
    const w = world(), port = counted(w.journal), since = port.since, scope = { kind: "room", id: "synthetic-room" } as const;
    const clock = () => {
      if (armed) w.journal.append({ id: "synthetic-invite", at: START, actorId: ann.principalId, kind: "membership",
        membership: { roomId: scope.id, principalId: ben.principalId, state: "invited", updatedAt: START } });
      return w.at;
    };
    const instance = w.open(port, { clock } as Partial<MessagingOptions>);
    instance.service.createRoom(ann, { kind: "group", title: "Synthetic" }, scope.id);
    instance.service.room(ann, scope.id);
    port.since = (...given) => { if (armed && ++looks === 3) w.journal.append(late(w, scope)); return refusing ? undefined : since(...given); };
    w.at += RETENTION;
    armed = true;
    const during = outcome(() => instance.service.messages(ann, scope).items);
    armed = false;
    assert.ok(looks >= 3 && w.journal.get("synthetic-last"));
    return { w, port, instance, scope, during };
  };
  for (const refusing of [false, true]) {
    const old = swept(refusing, (_, scope) => ({ id: "synthetic-last", at: START, actorId: ann.principalId, kind: "sent", original: "Synthetic old",
      message: { id: "synthetic-old", scope, authorId: ann.principalId, createdAt: START, updatedAt: START, expiresAt: START + RETENTION,
        revision: 1, state: "active", content: [{ kind: "text", text: "Synthetic old" }] } }));
    const items = (old.during as { value: { state: string; content?: unknown }[] }).value;
    assert.deepEqual(items.map(m => [m.state, m.content]), [["expired", undefined]], "past its deadline on arrival");
    assert.equal(old.w.journal.all().filter(r => r.kind === "expired").length, 1);
    assert.deepEqual(reads(old.instance, [old.scope], ["synthetic-old"]), reads(old.w.open(plain(old.w.journal)), [old.scope], ["synthetic-old"]));

    const ahead = swept(refusing, (w, scope) => ({ id: "synthetic-last", at: w.at + 1, actorId: ann.principalId, kind: "membership",
      membership: { roomId: scope.id, principalId: ben.principalId, state: "left", updatedAt: w.at + 1 } }));
    assert.deepEqual(ahead.during, { refused: "Error: Messaging clock moved backwards" });
    ahead.w.at += 1;
    assert.deepEqual(ahead.instance.service.memberships(ann, ahead.scope.id).map(m => m.state), ["active", "left"]);
    if (!refusing) assert.deepEqual([old.port.full, ahead.port.full], [1, 1]);
  }
});

test("a call still ends when the journal grows at every look", () => {
  const w = world(), port = counted(w.journal), since = port.since, instance = w.open(port), { service } = instance, scope = room(service);
  let looks = 0;
  port.since = (...given) => {
    assert.ok(++looks < 100, "the call must not wait for a quiet journal");
    w.journal.append({ id: "synthetic-look-" + looks, at: w.at, actorId: ann.principalId, kind: "membership",
      membership: { roomId: scope.id, principalId: ben.principalId, state: looks % 2 ? "left" : "invited", updatedAt: w.at } });
    return since(...given);
  };
  for (let i = 0; i < 4; i++) {
    if (i === 2) w.at += RETENTION;
    const shown = service.memberships(ann, scope.id).find(m => m.principalId === ben.principalId)!.state;
    assert.equal(shown, looks % 2 ? "left" : "invited", "the state as of the last look");
  }
  port.since = since;
  assert.deepEqual(reads(instance, [scope], []), reads(w.open(plain(w.journal)), [scope], []));
  assert.equal(port.full, 1);
});

test("kept private text does not appear when the service itself is logged or serialized", () => {
  const w = world(), { service } = w.open(counted(w.journal)), scope = room(service);
  assert.match(JSON.stringify(service.messages(ben, scope)), /Synthetic hello/);
  assert.doesNotMatch(JSON.stringify(service) + inspect(service, { depth: Infinity, showHidden: true }) + JSON.stringify({ ...service }), /hello/);
});
