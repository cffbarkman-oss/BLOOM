import assert from "node:assert/strict";
import { test } from "node:test";
import { InMemoryCommunityRepository, SocialService, type CommunityIdentity, type SocialRecord, type Visibility } from "@bark/community";
import {
  NotificationEngine, socialNotificationEvent, socialNotificationId, type NotificationChannel, type NotificationEvent,
  type SavedNotifications, type SocialBlockLookup, type SocialNoticeRules, type SocialNotificationEvent, type SocialNotificationIntake,
} from "../src/index.js";

const NOW = Date.parse("2026-12-31T12:00:00Z") / 1000;
const HOUR = 3600, DAY = 86_400;
const synthetic = true as const;
const config = (dedupeWindowSeconds = 0) => ({ synthetic, retentionSeconds: 7 * DAY, dedupeWindowSeconds, maxEntries: 1000 });
const start = (social?: SocialNoticeRules, dedupeWindowSeconds = 0, hasBlocked?: SocialBlockLookup): NotificationEngine =>
  new NotificationEngine(config(dedupeWindowSeconds), undefined, undefined, undefined, hasBlocked, social);
const optIn = (engine: NotificationEngine, user: string, channel: NotificationChannel = "in-app", enabled = true): void =>
  engine.setPreference(user, { category: "social", channel, enabled });
const intake = (counts: Partial<SocialNotificationIntake>): SocialNotificationIntake =>
  ({ synthetic, noticed: 0, unnoticed: 0, repeated: 0, refused: 0, skipped: 0, ...counts });
const audience = (sourceEventId: string, ...recipientIds: string[]) => ({ synthetic, sourceEventId, recipientIds });
const actors = (engine: NotificationEngine, user: string, now: number): string[] =>
  engine.listInbox(user, now).map(row => row.href.split("/").at(-1)!).sort();
const identity = (principalId: string): CommunityIdentity =>
  ({ principalId, credential: { id: `key-${principalId}`, scopes: ["read"] }, chatProjects: [], roles: [] });

/** A real social service over its journal, with the lookup that a host binds. The clock moves only by hand. */
function community(...users: string[]) {
  const clock = { now: NOW };
  const journal = new InMemoryCommunityRepository<SocialRecord>(() => new Date(clock.now * 1000).toISOString());
  const service = new SocialService(journal, () => clock.now);
  users.forEach((user, i) => service.upsertProfile(identity(user), { handle: `synthetic_${i}`, displayName: "Synthetic", bio: "synthetic",
    privacy: { visibility: "public" } }));
  const last = (): SocialRecord => journal.all().at(-1)!;
  const post = (author: string, visibility: Visibility) => {
    const { id } = service.publish(identity(author), { kind: "ruff", text: "synthetic post", link: { kind: "asset", id: "synthetic-asset" }, visibility });
    return { id, record: last() };
  };
  const show = (author: string, id: string, visibility: Visibility): void => {
    service.edit(identity(author), id, { text: `synthetic ${visibility}`, visibility });
  };
  /** One friendship step and its journal record. */
  const step = (actor: string, target: string, action: "request" | "accept" | "revoke"): SocialRecord => {
    service.friendship(identity(actor), target, action);
    return last();
  };
  const canSee = (userId: string, eventId: string): boolean => {
    const record = journal.all().find(entry => socialNotificationId(entry.id) === eventId);
    return record !== undefined && (record.kind !== "post" || service.post(identity(userId), record.post.id) !== null);
  };
  return { clock, journal, service, post, show, step, canSee };
}

/** A friend request as the source adapter hands it over. */
const request = (id: string, at: number, from = "actor-1", to = "user-a"): SocialNotificationEvent => socialNotificationEvent({
  kind: "friendship", id, at, actorId: from, targetId: to, action: "request",
  friendship: { requesterId: from, recipientId: to, state: "pending", updatedAt: at },
}, audience(id, to))!;
const raw = (eventId: string, actorId: string, observedAt = NOW, recipientIds = ["user-a"]): NotificationEvent =>
  ({ synthetic, eventId, kind: "social", subjectId: actorId, recipientIds, observedAt });

// ---- posts that became private ----

test("a post made private leaves every other inbox, and its author still sees their own notice", () => {
  const world = community("author-1", "user-a", "user-b");
  const engine = start({ canSee: world.canSee });
  for (const user of ["author-1", "user-a", "user-b"]) {
    optIn(engine, user);
    optIn(engine, user, "email");
    engine.loadNotifications(user, { status: "current", saved: null }, NOW);
  }
  const { id, record } = world.post("author-1", "public");
  world.service.follow(identity("user-b"), "author-1", true);
  const follow = world.journal.all().at(-1)!;
  const event = socialNotificationEvent(record, audience(record.id, "user-a", "user-b"))!;
  // The adapter never names the author. A host may still tell authors about their own post.
  assert.deepEqual(engine.ingest({ ...event, recipientIds: [...event.recipientIds, "author-1"] }, NOW), intake({ noticed: 3 }));
  engine.ingest(socialNotificationEvent(follow, audience(follow.id, "author-1"))!, NOW);
  const mails = (): string[] => engine.listOutbox(NOW).filter(row => row.href.endsWith("author-1")).map(row => row.userId).sort();
  assert.deepEqual(["user-a", "user-b"].map(user => actors(engine, user, NOW)), [["author-1"], ["author-1"]]);
  assert.deepEqual(mails(), ["author-1", "user-a", "user-b"]);
  const hidden = engine.listInbox("user-a", NOW)[0]!;

  world.show("author-1", id, "private");
  for (const user of ["user-a", "user-b"]) {
    assert.deepEqual(engine.listInbox(user, NOW), [], user);
    const view = engine.readNotifications(user, NOW);
    assert.deepEqual([view.coverage, view.unread, view.items.length], ["complete", 0, 0], user);
  }
  assert.equal(engine.ackInbox("user-a", hidden.id, NOW), undefined);
  assert.deepEqual(actors(engine, "author-1", NOW), ["author-1", "user-b"], "the own post and the new follower");
  assert.deepEqual(mails(), ["author-1"]);

  // Followers only: just the follower may see it again. The notice is the first one, not a new one.
  world.show("author-1", id, "followers");
  assert.deepEqual([actors(engine, "user-a", NOW), actors(engine, "user-b", NOW)], [[], ["author-1"]]);
  world.service.follow(identity("user-b"), "author-1", false);
  assert.deepEqual(engine.listInbox("user-b", NOW), []);
  world.show("author-1", id, "public");
  assert.deepEqual(engine.listInbox("user-a", NOW), [hidden]);
  assert.equal(engine.ackInbox("user-a", hidden.id, NOW)?.acknowledgedAt, NOW);
});

test("only the private post loses its notice, also after a restart and for a late delivery", () => {
  const world = community("author-1", "user-a");
  const posts = [world.post("author-1", "public"), world.post("author-1", "friends"), world.post("author-1", "public")];
  const events = posts.map(({ record }) => socialNotificationEvent(record, audience(record.id, "user-a"))!);
  const engine = start({ canSee: world.canSee });
  optIn(engine, "user-a");
  engine.loadNotifications("user-a", { status: "current", saved: null }, NOW);
  for (const event of events.slice(0, 2)) engine.ingest(event, NOW);
  assert.equal(engine.listInbox("user-a", NOW).length, 1, "a post for friends stays hidden from a stranger");
  world.show("author-1", posts[0]!.id, "private");
  assert.deepEqual(engine.listInbox("user-a", NOW), []);
  // This post became private while its event was on its way.
  world.show("author-1", posts[2]!.id, "private");
  engine.ingest(events[2]!, NOW);
  assert.deepEqual(engine.listInbox("user-a", NOW), []);

  const saved = JSON.parse(JSON.stringify(engine.saveNotifications("user-a", NOW))) as SavedNotifications;
  const restarted = start({ canSee: world.canSee });
  assert.equal(restarted.loadNotifications("user-a", { status: "current", saved }, NOW).loaded, 3);
  assert.deepEqual(restarted.listInbox("user-a", NOW), []);
  world.step("user-a", "author-1", "request");
  world.step("author-1", "user-a", "accept");
  const seen = restarted.listInbox("user-a", NOW);
  assert.equal(seen.length, 1);
  assert.deepEqual(engine.listInbox("user-a", NOW), seen);
});

test("without an answer about a post its notice is not listed and there is no all-clear", () => {
  let answer: () => unknown = () => true;
  const asked: string[] = [];
  const canSee = ((userId: string, eventId: string) => { asked.push(`${userId}:${eventId}`); return eventId === "post-1" ? answer() : true; }) as SocialNoticeRules["canSee"];
  const engine = start({ canSee }, 0, (_, actorId) => actorId === "actor-blocked");
  optIn(engine, "user-a");
  engine.setPreference("user-a", { category: "claims", channel: "in-app", enabled: true });
  engine.loadNotifications("user-a", { status: "current", saved: null }, NOW);
  for (const [id, actor] of [["post-1", "actor-1"], ["post-2", "actor-2"], ["post-3", "actor-blocked"]] as const) engine.ingest(raw(id, actor), NOW);
  engine.ingest({ ...raw("claim-1", "project-1"), kind: "claims" }, NOW);
  assert.deepEqual(asked, [], "nobody is asked before a read");
  assert.equal(engine.readNotifications("user-a", NOW).unread, 3);
  assert.deepEqual(asked.sort(), ["user-a:post-1", "user-a:post-2"], "one question per social notice that no block hides");
  const id = engine.listInbox("user-a", NOW).find(row => row.href.endsWith("actor-1"))!.id;
  for (const broken of [() => { throw new Error("lookup down"); }, () => undefined, () => null, () => 1, () => "true", () => Promise.resolve(true)]) {
    answer = broken;
    assert.deepEqual(actors(engine, "user-a", NOW), ["actor-2", "project-1"]);
    const view = engine.readNotifications("user-a", NOW);
    assert.deepEqual([view.coverage, view.unread, view.items.length], ["partial", null, 2]);
    assert.equal(engine.ackInbox("user-a", id, NOW), undefined);
  }
  answer = () => true;
  assert.deepEqual([engine.readNotifications("user-a", NOW).coverage, engine.readNotifications("user-a", NOW).unread], ["complete", 3]);
});

test("hiding and sharing posts in turn brings no notice inside the dedupe window", () => {
  const hidden = new Set<string>();
  const engine = start({ canSee: (_, eventId) => !hidden.has(eventId) }, 300);
  optIn(engine, "user-a");
  engine.ingest(raw("post-1", "actor-1"), NOW);
  assert.equal(engine.listInbox("user-a", NOW).length, 1);
  hidden.add("post-1");
  assert.deepEqual(engine.ingest(raw("post-2", "actor-1", NOW + 299), NOW + 299), intake({ unnoticed: 1 }));
  assert.deepEqual(engine.ingest(raw("post-3", "actor-1", NOW + 300), NOW + 300), intake({ noticed: 1 }));
  assert.deepEqual(engine.listInbox("user-a", NOW + 300).map(row => row.createdAt), [NOW + 300]);
});

// ---- repeated friend requests ----

test("friend requests over the limit are counted without a notice, and one after the window is delivered", () => {
  const world = community("actor-1", "user-a");
  const engine = start({ canSee: world.canSee, friendRequests: { maxNotices: 2, windowSeconds: HOUR } });
  optIn(engine, "user-a");
  const cycle = (at: number): SocialNotificationEvent => {
    world.clock.now = at;
    const record = world.step("actor-1", "user-a", "request");
    const withdrawn = world.step("actor-1", "user-a", "revoke");
    assert.equal(socialNotificationEvent(withdrawn, audience(withdrawn.id, "user-a")), null);
    return socialNotificationEvent(record, audience(record.id, "user-a"))!;
  };
  assert.deepEqual(engine.ingest(cycle(NOW), NOW), intake({ noticed: 1 }));
  assert.deepEqual(engine.ingest(cycle(NOW + 60), NOW + 60), intake({ noticed: 1 }));
  const over: SocialNotificationEvent[] = [];
  let limited = 0;
  for (let at = NOW + 120; at < NOW + HOUR; at += 120) {
    over.push(cycle(at));
    const report = engine.ingest(over.at(-1)!, at);
    assert.deepEqual(report, intake({ unnoticed: 1, limited: 1 }));
    limited += report.limited!;
  }
  assert.equal(limited, 29);
  assert.deepEqual(engine.ingest(cycle(NOW + HOUR - 1), NOW + HOUR - 1), intake({ unnoticed: 1, limited: 1 }));
  assert.equal(engine.listInbox("user-a", NOW + HOUR - 1).length, 2);
  // The refused requests do not extend the window. It ends one hour after the first notice.
  const later = cycle(NOW + HOUR);
  assert.deepEqual(engine.ingest(later, NOW + HOUR), intake({ noticed: 1 }));
  assert.deepEqual(engine.ingest(cycle(NOW + HOUR + 59), NOW + HOUR + 59), intake({ unnoticed: 1, limited: 1 }));
  // No redelivery brings back a refused request, however late.
  for (const event of [...over, later]) assert.deepEqual(engine.ingest(event, NOW + DAY), intake({ repeated: 1 }));
  assert.deepEqual(engine.listInbox("user-a", NOW + DAY).map(row => row.createdAt), [NOW + HOUR, NOW + 60, NOW]);
});

test("the limit is per requester and recipient and counts only friend requests, nothing else", () => {
  const engine = start({ friendRequests: { maxNotices: 1, windowSeconds: HOUR } });
  for (const user of ["user-a", "user-b", "actor-1"]) optIn(engine, user);
  assert.equal(engine.ingest(request("request-1", NOW), NOW).noticed, 1);
  assert.equal(engine.ingest(request("request-2", NOW), NOW).limited, 1);
  for (const [id, from, to] of [["request-3", "actor-2", "user-a"], ["request-4", "actor-1", "user-b"], ["request-5", "user-a", "actor-1"]] as const) {
    assert.deepEqual(engine.ingest(request(id, NOW, from, to), NOW), intake({ noticed: 1 }), id);
  }
  // Posts, follows and accepted requests of the same person are other news.
  const accepted = socialNotificationEvent({ kind: "friendship", id: "accept-1", at: NOW, actorId: "actor-1", targetId: "user-a", action: "accept",
    friendship: { requesterId: "user-a", recipientId: "actor-1", state: "accepted", updatedAt: NOW } }, audience("accept-1", "user-a"))!;
  const follow = socialNotificationEvent({ kind: "follow", id: "follow-1", at: NOW,
    follow: { enabled: true, followerId: "actor-1", targetId: "user-a", updatedAt: NOW } }, audience("follow-1", "user-a"))!;
  for (const event of [accepted, follow, raw("post-1", "actor-1")]) {
    assert.equal(Object.hasOwn(event, "friendRequest"), false);
    assert.deepEqual(engine.ingest(event, NOW), intake({ noticed: 1 }));
  }
  // Without a host limit every request outside the dedupe window gives a notice, as before.
  const open = start();
  optIn(open, "user-a");
  for (let i = 0; i < 20; i++) assert.deepEqual(open.ingest(request(`request-${i}`, NOW), NOW), intake({ noticed: 1 }));
});

test("in any order of arrival no period holds more request notices than the limit", () => {
  let seed = 7, limited = 0, noticed = 0;
  const next = (bound: number): number => (seed = seed * 48271 % 2147483647) % bound;
  for (let round = 0; round < 40; round++) {
    const maxNotices = 1 + next(3), windowSeconds = 50 + next(100);
    const engine = start({ friendRequests: { maxNotices, windowSeconds } });
    optIn(engine, "user-a");
    const told: number[] = [];
    for (let i = 0; i < 60; i++) {
      const at = NOW + next(600), report = engine.ingest(request(`request-${i}`, at), NOW + 600);
      const near = told.filter(time => Math.abs(time - at) < windowSeconds).length;
      assert.deepEqual(report, near < maxNotices ? intake({ noticed: 1 }) : intake({ unnoticed: 1, limited: 1 }), `round ${round}, request ${i}`);
      if (report.noticed) { told.push(at); noticed++; } else limited++;
    }
    for (const from of told) assert(told.filter(time => time >= from && time < from + windowSeconds).length <= maxNotices);
    assert.equal(engine.listInbox("user-a", NOW + 600).length, told.length);
  }
  assert(limited > 500 && noticed > 200, JSON.stringify({ limited, noticed }));
});

test("only a notice counts: not an opted-out, deduplicated or cancelled request, and once for all channels", () => {
  const rules = { friendRequests: { maxNotices: 1, windowSeconds: HOUR } };
  const engine = start(rules);
  assert.deepEqual(engine.ingest(request("request-1", NOW), NOW), intake({ unnoticed: 1 }), "no opt-in, so no limit was needed");
  // Quiet hours hold the notice back. The opt-out cancels it before anyone saw it.
  engine.setPreference("user-a", { category: "social", channel: "in-app", enabled: true, quietHours: { timeZone: "UTC", start: "11:00", end: "13:00" } });
  assert.deepEqual(engine.ingest(request("request-2", NOW), NOW), intake({ noticed: 1 }));
  assert.deepEqual(engine.ingest(request("request-3", NOW), NOW), intake({ unnoticed: 1, limited: 1 }), "a pending notice counts");
  optIn(engine, "user-a", "in-app", false);
  optIn(engine, "user-a");
  assert.deepEqual(engine.ingest(request("request-4", NOW), NOW), intake({ noticed: 1 }));

  const deduplicated = start({ friendRequests: { maxNotices: 2, windowSeconds: HOUR } }, 300);
  for (const channel of ["in-app", "email", "push"] as const) optIn(deduplicated, "user-a", channel);
  const at = (id: string, seconds: number) => deduplicated.ingest(request(id, NOW + seconds), NOW + seconds);
  assert.deepEqual(at("request-1", 0), intake({ noticed: 1 }));
  assert.deepEqual(at("request-2", 299), intake({ unnoticed: 1 }), "the dedupe window kept this one back");
  assert.deepEqual(at("request-3", 300), intake({ noticed: 1 }), "three channels are one notice");
  assert.deepEqual(at("request-4", 600), intake({ unnoticed: 1, limited: 1 }));

  const external = start(rules);
  optIn(external, "user-a", "email");
  assert.deepEqual(external.ingest(request("request-1", NOW), NOW), intake({ noticed: 1 }));
  assert.deepEqual(external.ingest(request("request-2", NOW), NOW), intake({ unnoticed: 1, limited: 1 }));
  assert.equal(external.listOutbox(NOW).length, 1);
});

test("after a restart the redelivered requests restore the count", () => {
  const rules = { friendRequests: { maxNotices: 2, windowSeconds: HOUR } };
  const engine = start(rules);
  optIn(engine, "user-a");
  const requests = [0, 1, 2].map(i => request(`request-${i}`, NOW + i));
  assert.deepEqual(requests.map(event => engine.ingest(event, NOW + 2).limited ?? 0), [0, 0, 1]);
  const saved = JSON.parse(JSON.stringify(engine.saveNotifications("user-a", NOW + 2))) as SavedNotifications;
  const restarted = start(rules);
  optIn(restarted, "user-a");
  restarted.loadNotifications("user-a", { status: "current", saved }, NOW + 3);
  for (const event of requests) assert.deepEqual(restarted.ingest(event, NOW + 3), intake({ repeated: 1 }));
  assert.deepEqual(restarted.ingest(request("request-3", NOW + HOUR - 1), NOW + HOUR - 1), intake({ unnoticed: 1, limited: 1 }));
  // The request that was over the limit before the restart does not count now.
  assert.deepEqual(restarted.ingest(request("request-4", NOW + HOUR), NOW + HOUR), intake({ noticed: 1 }));
  assert.equal(restarted.listInbox("user-a", NOW + HOUR).length, 3);
});

// ---- host input ----

test("broken host rules and marks are refused, and good rules are copied once", () => {
  const limit = { maxNotices: 1, windowSeconds: HOUR };
  for (const social of [null, [], "none", true, { extra: 1 }, { canSee: true }, { canSee: null }]) {
    assert.throws(() => start(social as unknown as SocialNoticeRules), /^Error: Invalid social notice rules$/, JSON.stringify(social));
  }
  const getter = Object.defineProperty({ windowSeconds: HOUR }, "maxNotices", { enumerable: true, get: () => 1 });
  for (const friendRequests of [null, 3, {}, { maxNotices: 1 }, { windowSeconds: HOUR }, { ...limit, maxNotices: 0 }, { ...limit, maxNotices: 1001 },
    { ...limit, maxNotices: 1.5 }, { ...limit, windowSeconds: 0 }, { ...limit, windowSeconds: 7 * DAY + 1 }, { ...limit, windowSeconds: "60" },
    { ...limit, extra: 1 }, getter]) {
    assert.throws(() => start({ friendRequests } as unknown as SocialNoticeRules), /^Error: Invalid friend request limit$/, JSON.stringify(friendRequests));
  }
  const engine = start({ friendRequests: limit });
  limit.maxNotices = 5;
  optIn(engine, "user-a");
  assert.equal(engine.ingest(request("request-1", NOW), NOW).noticed, 1);
  assert.equal(engine.ingest(request("request-2", NOW), NOW).limited, 1);
  const INVALID = /^Error: Invalid synthetic notification event$/;
  for (const friendRequest of [false, null, 1, "true"]) {
    assert.throws(() => engine.ingest({ ...raw("post-1", "actor-1"), friendRequest } as unknown as SocialNotificationEvent, NOW), INVALID);
  }
  assert.throws(() => engine.ingest({ ...raw("claim-1", "project-1"), kind: "claims", friendRequest: true }, NOW), INVALID);
  assert.equal(request("request-1", NOW).friendRequest, true);
  assert.equal(request("request-1", NOW).eventId, socialNotificationId("request-1"));
  for (const id of ["", undefined, 7, "x".repeat(1025)]) assert.throws(() => socialNotificationId(id as string), /^Error: Invalid social record identifier$/);
});
