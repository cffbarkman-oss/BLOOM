import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryCommunityRepository, SocialBackend, type CommunityIdentity } from "@bark/community";
import { MessagingBackend, type MessagingBackendOptions } from "../src/backend.js";
import { MessagingConflict, MessagingDenied, MessagingInputError, MessagingRateLimited, MessagingService } from "../src/service.js";
import type { MessagingOptions, MessagingRecord } from "../src/types.js";

// Synthetic people and rooms only.
const START = 1_700_000_000, WINDOW = 60;
const user = (principalId: string): CommunityIdentity =>
  ({ principalId, credential: { id: "synthetic-credential-" + principalId, scopes: ["read"] }, roles: [], chatProjects: [] });
const people = ["synthetic-ann", "synthetic-ben", "synthetic-cat", "synthetic-dan"].map(user);
const [ann, ben, cat, dan] = people as [CommunityIdentity, CommunityIdentity, CommunityIdentity, CommunityIdentity];
const group = { kind: "group", title: "Synthetic group" } as const;
const limits = { retentionSeconds: 1_000, windowSeconds: WINDOW, accountMax: 100, roomMax: 100, requestMax: 50, inviteMax: 5 };

type Answer = ReturnType<MessagingOptions["relationship"]>;
const pair = (a: string, b: string): string => [a, b].sort().join(" ");

/** One journal, a clock and a social graph that the test controls. Everybody is an unrelated known person at first. */
function world(overrides: Partial<MessagingOptions> = {}) {
  const answers = new Map<string, Answer>(), asked: string[] = [], clock = { at: START };
  const journal = new InMemoryCommunityRepository<MessagingRecord>(() => new Date(clock.at * 1000).toISOString());
  const open = () => new MessagingService(journal, () => clock.at, {
    ...limits,
    relationship: (identity, peerId) => {
      asked.push(peerId);
      const key = pair(identity.principalId, peerId);
      return answers.has(key) ? answers.get(key)! : "others";
    },
    eligibility: () => ({ eligible: true, reason: "eligible" }),
    ...overrides,
  });
  const service = open();
  return {
    clock, journal, asked, open, service,
    relate: (a: CommunityIdentity, b: CommunityIdentity, answer: Answer) => { answers.set(pair(a.principalId, b.principalId), answer); },
    invite: (roomId: string, person: string, s = service, owner = ann) => s.setMembership(owner, roomId, person, true),
  };
}
type World = ReturnType<typeof world>;

/** What a caller can learn from a refusal: its class, its text and every own field. */
function refusal(run: () => unknown): unknown {
  let value: unknown;
  try { value = run(); } catch (error) {
    assert.ok(error instanceof Error);
    return { type: error.constructor, name: error.name, message: error.message, fields: { ...error } };
  }
  return assert.fail("not refused, but answered " + JSON.stringify(value));
}
const DENIED = { type: MessagingDenied, name: "MessagingDenied", message: "Messaging access denied", fields: { name: "MessagingDenied" } };
function refusedWithoutWrite(w: World, run: () => unknown, label: string): void {
  const before = w.journal.all().length;
  assert.deepEqual(refusal(run), DENIED, label);
  assert.equal(w.journal.all().length, before, label + " writes nothing");
}
const limited = (wait: number) => (error: unknown) => {
  assert.ok(error instanceof MessagingRateLimited, String(error));
  assert.equal(error.retryAfterSeconds, wait);
  return true;
};

/** The shipped composition: blocks and profiles live in the real social backend. */
function composed(overrides: Partial<MessagingBackendOptions> = {}) {
  const social = SocialBackend.memory(() => START);
  for (const person of [ann, ben, cat])
    social.service.upsertProfile(person, { handle: person.principalId.replace("synthetic-", ""), displayName: "Synthetic person", bio: "Synthetic bio" });
  const { service } = MessagingBackend.memory(social, () => START,
    { ...limits, holderFreshnessSeconds: 10, subscriptionFreshnessSeconds: 10, ...overrides });
  const block = (by: CommunityIdentity, target: CommunityIdentity, on: boolean) => social.service.preference(by, target.principalId, "block", on);
  return { service, block };
}

test("a blocked inviter gets the same denial as for an unknown person, whichever side blocked the other", () => {
  const { service, block } = composed(), room = service.createRoom(ann, group);
  const invite = (person: string) => service.setMembership(ann, room.id, person, true);
  const unknown = refusal(() => invite("synthetic-nobody"));
  assert.deepEqual(unknown, DENIED);
  for (const [by, target] of [[ben, ann], [ann, ben]] as const) {
    block(by, target, true);
    assert.deepEqual(refusal(() => invite(ben.principalId)), unknown, by.principalId + " blocks");
    assert.equal(service.memberships(ann, room.id).length, 1, "no invite was made");
    block(by, target, false);
  }
  assert.equal(invite(ben.principalId).state, "invited");
  // Somebody without a profile is unknown as an inviter too.
  const own = service.createRoom(dan, group);
  assert.deepEqual(refusal(() => service.setMembership(dan, own.id, ben.principalId, true)), unknown);
});

test("only a plain yes from the relationship source allows an invite", () => {
  const w = world(), { service } = w, room = service.createRoom(ann, group);
  for (const answer of ["blocked", "unknown", undefined, null, "", "Friends", true, {}]) {
    w.relate(ann, ben, answer as Answer);
    refusedWithoutWrite(w, () => w.invite(room.id, ben.principalId), "answer " + JSON.stringify(answer));
  }
  for (const [person, answer] of [[ben, "friends"], [cat, "others"]] as const) {
    w.relate(ann, person, answer);
    assert.equal(w.invite(room.id, person.principalId).state, "invited");
  }
});

test("the sixth invite with inviteMax 5 is rate-limited until the first invite is out of the window", () => {
  const w = world(), { service } = w, rooms = [service.createRoom(ann, group), service.createRoom(ann, group)];
  for (let i = 0; i < 5; i++) {
    w.clock.at = START + i;
    assert.equal(w.invite(rooms[i % 2]!.id, "synthetic-guest-" + i).state, "invited");
  }
  w.clock.at = START + 10;
  const written = w.journal.all().length;
  // The count is per inviter, so neither another room nor a reopened service starts a new one.
  for (const s of [service, w.open()])
    for (const room of rooms) assert.throws(() => w.invite(room.id, "synthetic-guest-5", s), limited(WINDOW - 10));
  assert.equal(w.journal.all().length, written, "a refused invite is not stored");
  // Another inviter has a budget of their own.
  const other = service.createRoom(ben, group);
  assert.equal(w.invite(other.id, "synthetic-guest-5", service, ben).state, "invited");
  w.clock.at = START + WINDOW - 1;
  assert.throws(() => w.invite(rooms[0]!.id, "synthetic-guest-5"), limited(1));
  w.clock.at = START + WINDOW;
  assert.equal(w.invite(rooms[0]!.id, "synthetic-guest-5").state, "invited");
  assert.throws(() => w.invite(rooms[0]!.id, "synthetic-guest-6"), limited(1), "only one place came free");
});

test("the host must supply inviteMax, and the shipped composition uses it", () => {
  for (const bad of [undefined, null, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "5"])
    assert.throws(() => composed({ inviteMax: bad as number }), MessagingInputError, String(bad));
  const { service } = composed({ inviteMax: 1 }), room = service.createRoom(ann, group);
  service.setMembership(ann, room.id, ben.principalId, true);
  assert.throws(() => service.setMembership(ann, room.id, cat.principalId, true), limited(WINDOW));
});

test("leaving and being re-invited counts against the limit", () => {
  const w = world(), { service } = w, room = service.createRoom(ann, group);
  const join = (active: boolean, by = ben) => service.setMembership(by, room.id, ben.principalId, active);
  w.invite(room.id, ben.principalId); join(true); join(false); // one: joined, then left
  w.invite(room.id, ben.principalId); join(false); // two: declined
  w.invite(room.id, ben.principalId); join(false, ann); // three: withdrawn by the owner
  w.invite(room.id, ben.principalId); join(true); join(false); // four
  w.invite(room.id, ben.principalId); join(false); // five
  for (const s of [service, w.open()]) assert.throws(() => w.invite(room.id, ben.principalId, s), limited(WINDOW));
  assert.equal(service.memberships(ann, room.id).find(m => m.principalId === ben.principalId)?.state, "left");
});

test("refused and repeated invites, joining and leaving cost nothing", () => {
  const w = world({ inviteMax: 2 }), { service } = w, room = service.createRoom(ann, group);
  w.relate(ann, cat, "blocked");
  for (let i = 0; i < 5; i++) refusedWithoutWrite(w, () => w.invite(room.id, cat.principalId), "blocked");
  w.invite(room.id, ben.principalId);
  const written = w.journal.all().length;
  for (let i = 0; i < 5; i++) assert.equal(w.invite(room.id, ben.principalId).state, "invited");
  service.setMembership(ben, room.id, ben.principalId, true);
  for (let i = 0; i < 5; i++) assert.equal(w.invite(room.id, ben.principalId).state, "active");
  assert.equal(w.journal.all().length, written + 1, "only the acceptance was stored");
  w.invite(room.id, dan.principalId); // the second place
  assert.throws(() => w.invite(room.id, "synthetic-guest"), limited(WINDOW));
  assert.equal(w.invite(room.id, dan.principalId).state, "invited", "a repeat needs no budget");
});

test("invites and written messages do not use up each other's budget", () => {
  const w = world({ accountMax: 2, requestMax: 1, inviteMax: 3 }), { service } = w, room = service.createRoom(ann, group);
  const scope = { kind: "room", id: room.id } as const;
  for (const guest of ["synthetic-one", "synthetic-two"]) w.invite(room.id, guest);
  service.request(ann, ben.principalId);
  service.send(ann, scope, "Synthetic note");
  assert.throws(() => service.send(ann, scope, "Synthetic note"), limited(WINDOW));
  w.invite(room.id, "synthetic-three");
  assert.throws(() => w.invite(room.id, "synthetic-four"), limited(WINDOW));
});

/** Every way in which an invited person can look at a room, or enter it. */
const looks = (s: MessagingService, viewer: CommunityIdentity, roomId: string): readonly (() => unknown)[] => [
  () => s.room(viewer, roomId), () => s.memberships(viewer, roomId), () => s.eligibility(viewer, roomId),
  () => s.setMembership(viewer, roomId, viewer.principalId, true),
];

test("an earlier invite disappears after a block and returns after unblock", () => {
  for (const [by, target] of [[ben, ann], [ann, ben]] as const) {
    const { service, block } = composed(), room = service.createRoom(ann, group), kept = service.createRoom(cat, group);
    const invitation = service.setMembership(ann, room.id, ben.principalId, true);
    service.setMembership(cat, kept.id, ben.principalId, true);
    const owned = service.memberships(ann, room.id);
    assert.deepEqual(service.rooms(ben), [room, kept]);

    block(by, target, true);
    assert.deepEqual(service.rooms(ben), [kept], by.principalId + " blocks");
    looks(service, ben, room.id).forEach((look, i) =>
      assert.deepEqual(refusal(look), refusal(looks(service, ben, "synthetic-missing")[i]!), "like a missing room, look " + i));
    assert.deepEqual(service.memberships(ann, room.id), owned, "the owner's own record says nothing about a block");
    assert.deepEqual(service.rooms(ann), [room]);

    block(by, target, false);
    assert.deepEqual(service.rooms(ben), [room, kept]);
    assert.deepEqual(service.room(ben, room.id), room);
    assert.deepEqual(service.memberships(ben, room.id), [invitation]);
    assert.equal(service.eligibility(ben, room.id).eligible, true);
    assert.equal(service.setMembership(ben, room.id, ben.principalId, true).state, "active");
  }
});

test("an invite from a person who became unknown is hidden as well, even after a reopen", () => {
  const w = world(), room = w.service.createRoom(ann, group);
  w.invite(room.id, ben.principalId);
  for (const answer of ["unknown", "blocked", undefined, "Others"]) {
    w.relate(ann, ben, answer as Answer);
    for (const s of [w.service, w.open()]) {
      assert.deepEqual(s.rooms(ben), []);
      for (const look of looks(s, ben, room.id)) refusedWithoutWrite(w, look, String(answer));
    }
  }
  w.relate(ann, ben, "friends");
  for (const s of [w.service, w.open()]) assert.deepEqual(s.rooms(ben), [room]);
});

test("an invited person can decline while the invite is hidden, and it stays declined", () => {
  const w = world(), { service } = w, room = service.createRoom(ann, group);
  w.invite(room.id, ben.principalId);
  w.relate(ann, ben, "blocked");
  assert.equal(service.setMembership(ben, room.id, ben.principalId, false).state, "left");
  w.relate(ann, ben, "others");
  assert.deepEqual(service.rooms(ben), []);
  for (const look of looks(service, ben, room.id)) refusedWithoutWrite(w, look, "declined");
  // The owner can also withdraw an invite that the other person does not see.
  w.invite(room.id, cat.principalId);
  w.relate(ann, cat, "blocked");
  assert.equal(service.setMembership(ann, room.id, cat.principalId, false).state, "left");
});

test("a block removes neither an active member nor the owner from the room lists", () => {
  const w = world(), { service } = w, room = service.createRoom(ann, group);
  w.invite(room.id, ben.principalId);
  service.setMembership(ben, room.id, ben.principalId, true);
  w.relate(ann, ben, "blocked");
  w.asked.length = 0;
  for (const viewer of [ann, ben]) {
    assert.deepEqual(service.rooms(viewer), [room]);
    assert.deepEqual(service.room(viewer, room.id), room);
    assert.equal(service.setMembership(viewer, room.id, viewer.principalId, true).state, "active");
  }
  assert.equal(service.memberships(ben, room.id).length, 1);
  assert.deepEqual(w.asked, [], "only an open invite depends on the relationship");
});

test("the sender still sees their own pending request while the recipient does not", () => {
  for (const [by, target] of [[ben, ann], [ann, ben]] as const) {
    const { service, block } = composed(), request = service.request(ann, ben.principalId), other = service.request(cat, ben.principalId);
    assert.deepEqual(service.requests(ben), [request, other]);
    block(by, target, true);
    assert.deepEqual(service.requests(ann), [request], "the sender's row does not change");
    assert.deepEqual(service.requests(ben), [other], by.principalId + " blocks");
    assert.deepEqual(refusal(() => service.decideRequest(ben, request.id, "accepted")), DENIED);
    block(by, target, false);
    assert.deepEqual(service.requests(ben), [request, other]);
    assert.equal(service.decideRequest(ben, request.id, "accepted").state, "accepted");
  }
});

test("a hidden request can still be declined, and all decided requests stay listed", () => {
  const w = world(), { service } = w;
  const first = service.request(ann, ben.principalId), second = service.request(cat, ben.principalId);
  service.decideRequest(ben, second.id, "accepted");
  w.relate(ann, ben, "blocked"); w.relate(cat, ben, "blocked");
  assert.deepEqual(service.requests(ben).map(r => r.state), ["accepted"]);
  assert.equal(service.decideRequest(ben, first.id, "declined").state, "declined");
  for (const s of [service, w.open()]) {
    assert.deepEqual(s.requests(ben).map(r => r.state), ["declined", "accepted"]);
    assert.deepEqual(s.requests(ann).map(r => r.state), ["declined"]);
  }
});

test("a repeated invite or request gets the same answer before and after a block", () => {
  const w = world(), { service } = w, room = service.createRoom(ann, group);
  w.invite(room.id, ben.principalId);
  service.request(ann, ben.principalId, "synthetic-pending");
  service.request(ann, cat.principalId, "synthetic-declined");
  service.decideRequest(cat, "synthetic-declined", "declined");
  const written = w.journal.all().length;
  const answers = () => [w.invite(room.id, ben.principalId),
    refusal(() => service.request(ann, ben.principalId)), refusal(() => service.request(ann, cat.principalId))];
  const before = answers();
  assert.equal((before[1] as { type: unknown }).type, MessagingConflict);
  for (const answer of ["blocked", "unknown"] as const) {
    w.relate(ann, ben, answer); w.relate(ann, cat, answer);
    assert.deepEqual(answers(), before, answer);
    // The other side wrote no request, so that person gets the plain denial.
    refusedWithoutWrite(w, () => service.request(ben, ann.principalId), "the recipient " + answer);
  }
  assert.equal(w.journal.all().length, written);
});

test("only the person who blocked a request sees it as blocked", () => {
  const w = world(), { service } = w;
  const cases = [
    { by: "recipient", accept: false }, { by: "recipient", accept: true }, { by: "sender", accept: true },
  ] as const;
  const guests = [ben, cat, dan];
  cases.forEach(({ by, accept }, i) => {
    const guest = guests[i]!, request = service.request(ann, guest.principalId);
    if (accept) service.decideRequest(guest, request.id, "accepted");
    const [blocker, blocked] = by === "sender" ? [ann, guest] : [guest, ann];
    assert.equal(service.decideRequest(blocker, request.id, "blocked").state, "blocked");
    const label = `${by} blocks, accepted ${accept}`;
    for (const s of [service, w.open()]) {
      assert.deepEqual(s.requests(blocker).filter(r => r.id === request.id).map(r => r.state), ["blocked"], label);
      assert.deepEqual(s.requests(blocked).filter(r => r.id === request.id), [], label);
      refusedWithoutWrite(w, () => s.request(blocked, blocker.principalId), label + ", a new request");
      refusedWithoutWrite(w, () => s.decideRequest(blocked, request.id, "blocked"), label + ", a decision");
    }
  });
});

test("one list asks about each person once, so a changing answer cannot split it", () => {
  let calls = 0;
  const flip = { on: false };
  const w = world({ relationship: () => flip.on && ++calls % 2 === 0 ? "blocked" : "others" }), { service } = w;
  for (let i = 0; i < 4; i++) w.invite(service.createRoom(ann, group).id, ben.principalId);
  flip.on = true;
  assert.equal(service.rooms(ben).length, 4);
  assert.equal(calls, 1);
  assert.equal(service.rooms(ben).length, 0, "the next list asks again");
  assert.equal(calls, 2);
});

test("a relationship source that fails stops the call and writes nothing", () => {
  const fail = { on: false };
  const w = world({ relationship: () => { if (fail.on) throw new Error("synthetic outage"); return "others"; } }), { service } = w;
  const room = service.createRoom(ann, group);
  w.invite(room.id, ben.principalId); service.request(cat, ben.principalId);
  const written = w.journal.all().length;
  fail.on = true;
  for (const run of [() => w.invite(room.id, cat.principalId), () => service.rooms(ben), () => service.requests(ben),
    () => service.setMembership(ben, room.id, ben.principalId, true)]) assert.throws(run, /synthetic outage/);
  assert.equal(w.journal.all().length, written);
  fail.on = false;
  assert.deepEqual(service.rooms(ben), [room]);
});

/** The rules once more, written without the service: plain tables and one answer per call. */
function model(inviteMax: number) {
  const members = new Map<string, string>(), invites: { by: string; at: number }[] = [], requests: { id: string; from: string; to: string; state: string; blockedBy?: string }[] = [];
  const related = new Map<string, Answer>(), owners = new Map<string, string>();
  const ok = (a: string, b: string) => ["others", "friends"].includes(related.get(pair(a, b)) ?? "others");
  return {
    members, invites, requests, related, owners,
    invite(roomId: string, by: string, guest: string, at: number): string {
      const state = members.get(roomId + " " + guest);
      if (owners.get(roomId) !== by) return "denied";
      if (state === "invited" || state === "active") return state;
      if (!ok(by, guest)) return "denied";
      if (invites.filter(row => row.by === by && row.at > at - WINDOW).length >= inviteMax) return "limited";
      invites.push({ by, at }); members.set(roomId + " " + guest, "invited");
      return "invited";
    },
    join(roomId: string, who: string): string {
      const state = members.get(roomId + " " + who), open = state === "active" || (state === "invited" && ok(owners.get(roomId)!, who));
      if (open) members.set(roomId + " " + who, "active");
      return open ? "active" : "denied";
    },
    leave(roomId: string, who: string): string {
      if (!["invited", "active"].includes(members.get(roomId + " " + who) ?? "")) return "denied";
      members.set(roomId + " " + who, "left");
      return "left";
    },
    rooms: (who: string) => [...owners].filter(([roomId, owner]) => owner === who || members.get(roomId + " " + who) === "active" ||
      (members.get(roomId + " " + who) === "invited" && ok(owner, who))).map(([roomId]) => roomId),
    listed: (who: string) => requests.filter(r => r.state === "blocked" ? r.blockedBy === who :
      r.from === who || (r.to === who && (r.state !== "pending" || ok(r.from, who)))).map(r => r.id + " " + r.state),
  };
}

test("random invites, blocks and decisions match an independent model at each and every step", () => {
  const seen = new Map<string, number>();
  for (let seed = 1; seed <= 6; seed++) {
    let x = seed * 7919;
    const random = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 12) % n; };
    const pick = <T>(rows: readonly T[]): T => rows[random(rows.length)]!;
    const w = world({ inviteMax: 2 }), m = model(2);
    for (const owner of [ann, ann, ben]) m.owners.set(w.service.createRoom(owner, group).id, owner.principalId);
    for (let step = 0; step < 250; step++) {
      w.clock.at += random(4) ? random(3) : random(20);
      const s = random(5) ? w.service : w.open(), me = pick(people), other = pick(people.filter(p => p !== me)), roomId = pick([...m.owners.keys()]);
      const a = me.principalId, b = other.principalId, request = m.requests.find(r => pair(r.from, r.to) === pair(a, b));
      const observe = (run: () => { readonly state: string }): string => {
        try { return run().state; } catch (error) {
          if (error instanceof MessagingDenied) return "denied";
          if (error instanceof MessagingConflict) return "conflict";
          if (error instanceof MessagingRateLimited) return "limited";
          throw error;
        }
      };
      let expected: string, got: string, kind: string;
      switch (random(8)) {
        case 0: case 1: case 2: {
          const owner = people.find(p => p.principalId === m.owners.get(roomId))!, guest = pick(people.filter(p => p !== owner)).principalId;
          kind = "invite"; expected = m.invite(roomId, owner.principalId, guest, w.clock.at); got = observe(() => w.invite(roomId, guest, s, owner)); break;
        }
        case 3: {
          if (m.owners.get(roomId) === a) continue;
          kind = "join"; expected = m.join(roomId, a); got = observe(() => s.setMembership(me, roomId, a, true)); break;
        }
        case 4: {
          if (m.owners.get(roomId) === a) continue;
          kind = "leave"; expected = m.leave(roomId, a); got = observe(() => s.setMembership(me, roomId, a, false)); break;
        }
        case 5: {
          const answer = pick(["others", "others", "friends", "blocked", "blocked", "unknown"] as const);
          m.related.set(pair(a, b), answer); w.relate(me, other, answer);
          kind = "relate"; expected = got = answer; break;
        }
        case 6: {
          const relation = m.related.get(pair(a, b)) ?? "others", mine = request?.from === a;
          kind = "request";
          expected = request?.state === "blocked" || relation === "friends" ? "denied" : relation !== "others" ? mine ? "conflict" : "denied" : request ? "conflict" : "pending";
          if (expected === "pending") m.requests.push({ id: `synthetic-${seed}-${step}`, from: a, to: b, state: "pending" });
          got = observe(() => s.request(me, b, `synthetic-${seed}-${step}`)); break;
        }
        default: {
          if (!request) continue;
          const decision = pick(["accepted", "declined", "blocked"] as const), pending = request.state === "pending", mine = request.from === a;
          const allowed = decision === "blocked" ? request.state !== "blocked" && (!mine || request.state === "accepted") :
            pending && !mine && (decision === "declined" || ["others", "friends"].includes(m.related.get(pair(a, b)) ?? "others"));
          kind = "decide"; expected = allowed ? decision : "denied";
          if (allowed) Object.assign(request, { state: decision, ...(decision === "blocked" ? { blockedBy: a } : {}) });
          got = observe(() => s.decideRequest(me, request.id, decision));
        }
      }
      const label = `seed ${seed} step ${step} ${kind}`;
      assert.equal(got, expected, label);
      seen.set(kind + " " + got, (seen.get(kind + " " + got) ?? 0) + 1);
      for (const viewer of people) {
        assert.deepEqual(s.rooms(viewer).map(room => room.id), m.rooms(viewer.principalId), label + ", rooms of " + viewer.principalId);
        assert.deepEqual(s.requests(viewer).map(r => r.id + " " + r.state), m.listed(viewer.principalId), label + ", requests of " + viewer.principalId);
      }
    }
  }
  for (const outcome of ["invite invited", "invite active", "invite denied", "invite limited", "join active", "join denied", "leave left", "leave denied",
    "request pending", "request conflict", "request denied", "decide accepted", "decide declined", "decide blocked", "decide denied"])
    assert.ok((seen.get(outcome) ?? 0) > 0, "never reached: " + outcome);
});
