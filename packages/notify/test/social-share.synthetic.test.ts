import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { InMemoryCommunityRepository, SocialService, type CommunityIdentity, type SocialRecord, type Visibility } from "@bark/community";
import type { ClaimReceipt } from "@bark/ledger";
import {
  NOTIFICATION_CHANNELS, NotificationEngine, SocialShareError, claimNotificationEvent, parseNotificationConfig, socialNotificationEvent,
  type NotificationCategory, type NotificationConfig, type NotificationEvent, type NotificationIntake, type Preference,
  type SavedNotifications, type SocialBlockLookup, type SocialShare, type SourceAudience,
} from "../src/index.js";

const NOW = Date.parse("2026-12-31T12:00:00Z") / 1000;
const DAY = 86_400;
const synthetic = true as const;
const CAPACITY = { name: "Error", message: "Synthetic notification capacity reached" };
const config = (maxEntries: number, social?: SocialShare, dedupeWindowSeconds = 0): NotificationConfig =>
  ({ synthetic, retentionSeconds: 7 * DAY, dedupeWindowSeconds, maxEntries, ...(social ? { social } : {}) });
const share = (maxEntries: number, maxEntriesPerActor = maxEntries): SocialShare => ({ maxEntries, maxEntriesPerActor });
const people = (count: number, prefix = "user"): string[] => Array.from({ length: count }, (_, i) => `${prefix}-${i}`);
const optIn = (engine: NotificationEngine, users: readonly string[], ...categories: NotificationCategory[]): void => {
  for (const user of users) for (const category of categories) engine.setPreference(user, { category, channel: "in-app", enabled: true });
};
const notice = (kind: NotificationCategory, eventId: string, subjectId: string, recipientIds: readonly string[], observedAt = NOW): NotificationEvent =>
  ({ synthetic, eventId, kind, subjectId, recipientIds, observedAt });
const social = (eventId: string, actorId: string, recipientIds: readonly string[], observedAt = NOW): NotificationEvent =>
  notice("social", eventId, actorId, recipientIds, observedAt);
const claims = (eventId: string, recipientIds: readonly string[], observedAt = NOW): NotificationEvent =>
  notice("claims", eventId, "project-1", recipientIds, observedAt);
const intake = (counts: Partial<NotificationIntake>): NotificationIntake =>
  ({ synthetic, noticed: 0, unnoticed: 0, repeated: 0, refused: 0, skipped: 0, ...counts });
/** The limit named by the refusal. Any other outcome fails the test. */
function refusedBy(run: () => unknown): string {
  try { run(); } catch (error) {
    assert(error instanceof SocialShareError, String(error));
    return error.limit;
  }
  assert.fail("the social limits must refuse this event");
}
const subjects = (engine: NotificationEngine, user: string, now = NOW): string[] =>
  engine.listInbox(user, now).map(row => `${row.category}:${row.href.split("/").at(-1)}`).sort();

// ---- the source records ----

const audience = (sourceEventId: string, ...recipientIds: unknown[]): SourceAudience =>
  ({ synthetic, sourceEventId, recipientIds: recipientIds as string[] });
const follow = (id: string, followerId: string, targetId: string, at = NOW): SocialRecord =>
  ({ kind: "follow", id, at, follow: { enabled: true, followerId, targetId, updatedAt: at } });
const claimReceipt = (beneficiaryId: string): ClaimReceipt => ({
  kind: "claimReceipt", synthetic, id: "receipt-1", projectId: "project-1", recordedAt: "2026-12-31T12:00:00Z",
  evidence: { status: "observed", reference: { id: "raw-1", source: "fixture", observedAt: "2026-12-31T12:00:00Z" } },
  claimRequestId: "request-1", beneficiaryId, idempotencyKey: "claim-1", amount: 5n,
  asset: { kind: "chainAsset", assetId: "synthetic-asset", chain: "solana-devnet", decimals: 9 },
});
const claimEvent = (user: string): NotificationEvent => {
  const audienceOfOne = { ...audience("receipt-1", user), projectId: "project-1", beneficiaryId: "beneficiary-1" };
  return claimNotificationEvent(claimReceipt("beneficiary-1"), audienceOfOne)!;
};
const identity = (principalId: string): CommunityIdentity =>
  ({ principalId, credential: { id: `key-${principalId}`, scopes: ["read"] }, chatProjects: [], roles: [] });
/** A real social service over its journal. The clock moves only by hand. */
function community(...users: string[]) {
  const clock = { now: NOW };
  const journal = new InMemoryCommunityRepository<SocialRecord>(() => new Date(clock.now * 1000).toISOString());
  const service = new SocialService(journal, () => clock.now);
  users.forEach((user, i) => service.upsertProfile(identity(user), { handle: `synthetic_${i}`, displayName: "Synthetic", bio: "synthetic",
    privacy: { visibility: "public" } }));
  const post = (author: string, visibility: Visibility): string => service.publish(identity(author),
    { kind: "ruff", text: "synthetic post", link: { kind: "asset", id: "synthetic-asset" }, visibility }).id;
  const edit = (author: string, id: string, text: string, visibility?: Visibility): void => {
    service.edit(identity(author), id, { text, ...(visibility ? { visibility } : {}) });
  };
  const posts = (): SocialRecord[] => journal.all().filter(record => record.kind === "post");
  return { clock, journal, service, post, edit, posts };
}
type PostRecord = Extract<SocialRecord, { kind: "post" }>;
/** Version `revision` of one post, as the journal holds it. */
const version = (revision: number, visibility: unknown, extra: object = {}): PostRecord => ({
  kind: "post", id: `entry-${revision}`, at: NOW + revision, original: "synthetic post", post: {
    id: "post-1", authorId: "author-1", kind: "ruff", link: { kind: "asset", id: "synthetic-asset" }, evidenceReferences: [],
    createdAt: NOW, updatedAt: NOW + revision, revision, content: [{ kind: "text", text: "synthetic post" }],
    visibility: visibility as Visibility, statement: "author-opinion", verification: { state: "unknown" }, endorsement: "not-implied",
  }, ...extra,
});

// ---- the social share ----

test("two posts to 5,000 recipients leave a claim notice deliverable", () => {
  const engine = new NotificationEngine(config(10_000, share(5000)));
  const followers = people(5000);
  optIn(engine, followers, "social");
  optIn(engine, ["user-0"], "claims");
  const world = community("author-1", "author-2");
  for (const author of ["author-1", "author-2"]) world.post(author, "public");
  const [first, second] = world.posts().map(record => socialNotificationEvent(record, audience(record.id, ...followers))!);
  assert.deepEqual(engine.ingest(first!, NOW), intake({ noticed: 5000 }));
  // Every recipient counts, so the second post does not fit. It is refused aloud and leaves nothing behind.
  assert.equal(refusedBy(() => engine.ingest(second!, NOW)), "share");
  assert.deepEqual(engine.ingest(claimEvent("user-0"), NOW), intake({ noticed: 1 }));
  assert.deepEqual(subjects(engine, "user-0"), ["claims:project-1", "social:author-1"]);
  // The same event fits once the first post has expired. A refusal is not a replay.
  assert.deepEqual(engine.ingest({ ...second!, observedAt: NOW + 7 * DAY }, NOW + 7 * DAY), intake({ noticed: 5000 }));
});

test("1,000 follow cycles by one actor leave capacity for another actor", () => {
  const engine = new NotificationEngine(config(1000, share(500, 100), 300));
  optIn(engine, ["user-a"], "social", "claims");
  const follows = (id: string, actor: string, at: number) => {
    const record = follow(id, actor, "user-a", at);
    return engine.ingest(socialNotificationEvent(record, audience(id, "user-a"))!, at);
  };
  let taken = 0, refused = 0;
  for (let cycle = 0; cycle < 1000; cycle++) {
    if (taken < 100) { follows(`cycle-${cycle}`, "actor-noisy", NOW + cycle); taken++; continue; }
    assert.equal(refusedBy(() => follows(`cycle-${cycle}`, "actor-noisy", NOW + cycle)), "actor");
    refused++;
  }
  assert.deepEqual([taken, refused], [100, 900]);
  assert.deepEqual(follows("quiet", "actor-quiet", NOW + 1000), intake({ noticed: 1 }));
  assert.deepEqual(engine.ingest(claims("claim-1", ["user-a"]), NOW + 1000), intake({ noticed: 1 }));
  assert(subjects(engine, "user-a", NOW + 1000).includes("social:actor-quiet"));
});

test("a full social share gives a different error than a full engine does", () => {
  const engine = new NotificationEngine(config(10, share(5, 3)));
  const users = people(12);
  optIn(engine, users.slice(0, 5), "social", "claims");
  // The narrowest limit is named first. It is one actor, then all social notices, then the engine.
  assert.equal(refusedBy(() => engine.ingest(social("post-1", "actor-1", users.slice(0, 4)), NOW)), "actor");
  assert.deepEqual(engine.ingest(social("post-1", "actor-1", users.slice(0, 3)), NOW), intake({ noticed: 3 }), "the refusal stored nothing");
  assert.equal(refusedBy(() => engine.ingest(social("post-2", "actor-1", ["user-9"]), NOW)), "actor");
  assert.equal(refusedBy(() => engine.ingest(social("post-3", "actor-2", users.slice(0, 3)), NOW)), "share");
  assert.throws(() => engine.ingest(social("post-3", "actor-2", users.slice(0, 3)), NOW),
    { name: "Error", limit: "share", message: "Synthetic social notification share reached" });
  assert.throws(() => engine.ingest(social("post-2", "actor-1", ["user-9"]), NOW),
    { limit: "actor", message: "Synthetic social notification limit of one actor reached" });
  // Other notices may fill all the rest. Then the engine itself is full, for social notices too.
  assert.deepEqual(engine.ingest(claims("claim-1", users.slice(0, 7)), NOW), intake({ noticed: 5, unnoticed: 2 }));
  for (const event of [claims("claim-2", ["user-0"]), social("post-4", "actor-2", ["user-0"])]) {
    assert.throws(() => engine.ingest(event, NOW), (error: Error) => {
      assert(!(error instanceof SocialShareError));
      return error.message === CAPACITY.message;
    });
  }
  assert.deepEqual(engine.ingest(social("post-1", "actor-1", users.slice(0, 3)), NOW), intake({ repeated: 3 }));
});

test("the reserved entries hold in every store, not only per recipient", () => {
  // Per recipient, four channels take four dedupe windows and three outbox rows, but one replay entry.
  const users = people(6);
  for (const { window, limit } of [{ window: 300, limit: 24 }, { window: 0, limit: 18 }]) {
    const start = (limits: SocialShare): NotificationEngine => {
      const engine = new NotificationEngine(config(48, limits, window));
      for (const user of users) for (const category of ["social", "claims"] as const) for (const channel of NOTIFICATION_CHANNELS) {
        engine.setPreference(user, { category, channel, enabled: true });
      }
      return engine;
    };
    assert.equal(refusedBy(() => start(share(limit, limit - 1)).ingest(social("post-1", "actor-1", users), NOW)), "actor", `window ${window}`);
    const engine = start(share(limit));
    assert.deepEqual(engine.ingest(social("post-1", "actor-1", users), NOW), intake({ noticed: 6 }));
    assert.equal(refusedBy(() => engine.ingest(social("post-2", "actor-2", ["user-5"]), NOW)), "share", `window ${window}`);
    assert.deepEqual(engine.ingest(claims("claim-1", users), NOW), intake({ noticed: 6 }));
    assert.equal(engine.listOutbox(NOW).filter(row => row.category === "claims").length, 18);
  }
  // Two stores can pass different limits at once. The narrowest one is still the one that is named.
  const external = (engine: NotificationEngine): void => {
    for (const channel of ["email", "push", "webhook"] as const) engine.setPreference("user-a", { category: "social", channel, enabled: true });
  };
  const mixed = new NotificationEngine(config(100, share(4, 3)));
  external(mixed);
  assert.deepEqual(mixed.ingest(social("post-1", "actor-1", people(3)), NOW), intake({ unnoticed: 3 }));
  assert.deepEqual(mixed.ingest(social("post-2", "actor-2", ["user-a"]), NOW), intake({ noticed: 1 }));
  assert.equal(refusedBy(() => mixed.ingest(social("post-3", "actor-1", ["user-a"]), NOW)), "actor", "replay entries of one actor, outbox rows of all");
  const full = new NotificationEngine(config(10, share(2)));
  external(full);
  full.ingest(claims("claim-1", people(10)), NOW);
  assert.equal(refusedBy(() => full.ingest(social("post-1", "actor-1", ["user-a"]), NOW)), "actor", "a full engine, and too many outbox rows");
  // Events count as well: here each one adds an identity and a replay entry, and no notice.
  const muted = new NotificationEngine(config(4, share(2)));
  for (const id of ["post-1", "post-2"]) assert.deepEqual(muted.ingest(social(id, id, ["user-a"]), NOW), intake({ unnoticed: 1 }));
  assert.equal(refusedBy(() => muted.ingest(social("post-3", "post-3", ["user-a"]), NOW)), "share");
  for (const id of ["claim-1", "claim-2"]) assert.deepEqual(muted.ingest(claims(id, ["user-a"]), NOW), intake({ unnoticed: 1 }));
});

test("after any mix of operations the reserve is free and the share is exact", () => {
  let seed = 11, blockedAttempts = 0, stored = 0, loads = 0;
  const next = (bound: number): number => (seed = seed * 48271 % 2147483647) % bound;
  for (let round = 0; round < 30; round++) {
    const engine = new NotificationEngine(config(100, share(20, 8), next(2) * 40));
    const users = people(6), fresh = people(80, "fresh");
    optIn(engine, fresh.slice(0, 40), "claims");
    optIn(engine, fresh.slice(0, 21), "social");
    const setChannel = (user: string, channel: Preference["channel"], enabled: boolean): void => {
      const quietHours = { timeZone: "UTC", start: "12:00", end: "12:05" };
      engine.setPreference(user, { category: "social", channel, enabled, ...(next(2) ? { quietHours } : {}) });
    };
    for (const user of users) for (const channel of ["in-app", "email"] as const) setChannel(user, channel, true);
    const copies = new Map<string, SavedNotifications>();
    let at = NOW;
    for (let step = 0; step < 120; step++) {
      at += next(30);
      const user = users[next(6)]!;
      switch (next(6)) {
        case 0: setChannel(user, next(2) ? "in-app" : "email", next(3) !== 0); break;
        case 1: for (const row of engine.listInbox(user, at)) engine.ackInbox(user, row.id, at); break;
        case 2: copies.set(user, engine.saveNotifications(user, at)); break;
        case 3: {
          const saved = copies.get(user);
          if (saved) { engine.loadNotifications(user, { status: "stale", saved }, at); loads++; }
          break;
        }
        default: try {
          stored += engine.ingest(social(`event-${step}`, `actor-${next(4)}`, users.filter(() => next(2)), at), at).noticed;
        } catch (error) {
          assert(error instanceof SocialShareError, String(error));
          blockedAttempts++;
        }
      }
    }
    assert.deepEqual(engine.ingest(claims("claim-1", fresh, at), at), intake({ noticed: 40, unnoticed: 40 }), `round ${round}: the reserve is free`);
    // Everything expires. A count that had drifted up refuses this, and one that had drifted down takes in more.
    at += 7 * DAY;
    assert.deepEqual(engine.ingest(social("last-1", "actor-0", fresh.slice(0, 8), at), at), intake({ noticed: 8 }), `round ${round}`);
    assert.equal(refusedBy(() => engine.ingest(social("last-2", "actor-0", ["fresh-8"], at), at)), "actor", `round ${round}`);
    assert.deepEqual(engine.ingest(social("last-3", "actor-1", fresh.slice(8, 16), at), at), intake({ noticed: 8 }));
    assert.deepEqual(engine.ingest(social("last-4", "actor-2", fresh.slice(16, 20), at), at), intake({ noticed: 4 }));
    assert.equal(refusedBy(() => engine.ingest(social("last-5", "actor-3", ["fresh-20"], at), at)), "share", `round ${round}`);
  }
  assert(blockedAttempts > 200 && stored > 200 && loads > 200, `the runs must reach the limits: ${JSON.stringify({ blockedAttempts, stored, loads })}`);
});

test("an old configuration still loads and still reserves entries for the other notices", () => {
  const shipped: unknown = JSON.parse(readFileSync(new URL("../../../../config/notifications.synthetic.json", import.meta.url), "utf8"));
  const old = { synthetic, retentionSeconds: 604_800, dedupeWindowSeconds: 300, maxEntries: 10_000 };
  assert.deepEqual(shipped, old);
  assert.deepEqual(parseNotificationConfig(shipped), old);
  assert.deepEqual(parseNotificationConfig({ ...old, social: undefined }), old);
  // All social notices get half. One actor gets half of that.
  const users = people(12);
  const engine = new NotificationEngine(config(11));
  assert.equal(refusedBy(() => engine.ingest(social("post-1", "actor-1", users.slice(0, 4)), NOW)), "actor");
  for (const [id, count] of [["post-1", 3], ["post-2", 2]] as const) {
    assert.deepEqual(engine.ingest(social(id, id, users.slice(0, count)), NOW), intake({ unnoticed: count }));
  }
  assert.equal(refusedBy(() => engine.ingest(social("post-3", "post-3", ["user-0"]), NOW)), "share");
  assert.deepEqual(engine.ingest(claims("claim-1", users.slice(0, 6)), NOW), intake({ unnoticed: 6 }));
  // A single entry cannot be shared, so it belongs to the other notices.
  const single = new NotificationEngine(config(1));
  refusedBy(() => single.ingest(social("post-1", "actor-1", ["user-a"]), NOW));
  assert.deepEqual(single.ingest(claims("claim-1", ["user-a"]), NOW), intake({ unnoticed: 1 }));
});

test("a configured share is checked, copied and frozen", () => {
  for (const limits of [share(0), share(9), share(5, 1), share(1)]) {
    const given = config(10, { ...limits });
    const parsed = parseNotificationConfig(given);
    assert.deepEqual(parsed, config(10, limits));
    assert(Object.isFrozen(parsed) && Object.isFrozen(parsed.social) && parsed.social !== given.social);
    assert.deepEqual(parseNotificationConfig(parsed), parsed);
  }
  const getter = Object.defineProperty({ maxEntriesPerActor: 1 }, "maxEntries", { enumerable: true, get: () => 5 });
  // A share of all ten entries reserves nothing.
  const wrong: unknown[] = [share(10), share(5, 6), share(5, 0), share(-1), share(1.5), share(NaN), { maxEntries: 5 }, { maxEntriesPerActor: 1 },
    { ...share(5), extra: 1 }, { maxEntries: "5", maxEntriesPerActor: 1 }, { maxEntries: 5, maxEntriesPerActor: 1n }, getter, null, [], 5, "5", {}];
  for (const [index, value] of wrong.entries()) {
    assert.throws(() => parseNotificationConfig({ ...config(10), social: value }), /^Error: Invalid synthetic notification configuration$/, `case ${index}`);
  }
  const none = new NotificationEngine(config(10, share(0)));
  refusedBy(() => none.ingest(social("post-1", "actor-1", ["user-a"]), NOW));
});

// ---- one notice per post ----

test("287 edits of a shared post give one notice", () => {
  const world = community("author-1");
  const id = world.post("author-1", "public");
  for (let edit = 1; edit <= 287; edit++) {
    world.clock.now += 300;
    world.edit("author-1", id, `synthetic edit ${edit}`);
  }
  const records = world.posts();
  assert.equal(records.length, 288);
  // Five minutes apart, no edit falls into the dedupe window of the one before.
  const engine = new NotificationEngine(config(1000, share(500), 300));
  optIn(engine, ["user-a"], "social");
  let noticed = 0;
  for (const record of records) {
    const event = socialNotificationEvent(record, audience(record.id, "author-1", "user-a"), world.journal.all());
    if (!event) continue;
    assert.deepEqual(event.recipientIds, ["user-a"], "the author is never told about their own post");
    noticed += engine.ingest(event, record.at).noticed;
  }
  assert.equal(noticed, 1);
  assert.deepEqual(engine.listInbox("user-a", world.clock.now).map(row => row.createdAt), [NOW]);
  // An edit long after the retention period finds an empty engine, and is still no news.
  world.clock.now += 30 * DAY;
  world.edit("author-1", id, "synthetic late edit");
  const late = world.posts().at(-1)!;
  assert.equal(socialNotificationEvent(late, audience(late.id, "user-a"), world.journal.all()), null);
});

test("a private post shared by an edit gives one notice, on the version that shared it", () => {
  const world = community("author-1");
  const id = world.post("author-1", "private");
  for (const visibility of ["private", "friends", "followers", "private", "public"] as const) {
    world.clock.now += 3600;
    world.edit("author-1", id, `synthetic ${visibility} edit`, visibility);
  }
  const records = world.posts(), journal = world.journal.all();
  const events = (order: readonly SocialRecord[]) => order.map(record => socialNotificationEvent(record, audience(record.id, "user-a"), journal));
  const news = events(records);
  assert.deepEqual(news.map(event => event?.observedAt ?? null), [null, null, NOW + 7200, null, null, null]);
  // Reversed delivery picks the same version with the same identity.
  assert.deepEqual(events([...records].reverse()).reverse(), news);
  const engine = new NotificationEngine(config(100, share(50)));
  optIn(engine, ["user-a"], "social");
  for (const event of [...news].reverse()) if (event) engine.ingest(event, world.clock.now);
  assert.deepEqual(subjects(engine, "user-a", world.clock.now), ["social:author-1"]);
});

test("a shared edit whose history is not proven is refused aloud, never dropped", () => {
  const INCOMPLETE = { message: "A shared post edit needs all earlier versions of the post" };
  const held = { abuse: { synthetic, reasons: ["mass-mention"], retryAfterSeconds: null } };
  const clean = { abuse: { synthetic, reasons: [], retryAfterSeconds: null } };
  const of = (record: SocialRecord, journal?: unknown) => socialNotificationEvent(record, audience(record.id, "user-a"), journal as SocialRecord[]);
  const edit = version(3, "public");
  const hidden = [version(1, "private"), version(2, "private")];
  assert.deepEqual(of(edit, hidden)?.recipientIds, ["user-a"]);
  const foreign = { ...version(1, "public"), post: { ...version(1, "public").post, id: "post-2" } };
  // Other posts, other kinds and later versions change nothing.
  assert.deepEqual(of(edit, [follow("follow-1", "author-1", "user-a"), foreign, version(2, "public", { kind: "draft" }), version(4, "public"), edit, null, ...hidden]), of(edit, hidden));
  for (const [index, journal] of [undefined, [], null, {}, [hidden[0]], [hidden[1]], [hidden[0], hidden[0]], [foreign, hidden[1]],
    [hidden[0], version(2, "everyone")], [hidden[0], version(2, undefined)], [hidden[0], version(2, "private", { abuse: { reasons: [] } })],
    [hidden[0], version(2, "private", { abuse: undefined })], [hidden[0], version(2.5, "private")], new Array(2)].entries()) {
    assert.throws(() => of(edit, journal), INCOMPLETE, `case ${index}`);
  }
  // One earlier shared version settles it, even with gaps elsewhere.
  for (const visibility of ["public", "followers", "friends"]) {
    assert.equal(of(edit, [version(1, visibility)]), null, visibility);
    assert.equal(of(edit, [hidden[0], version(2, visibility, clean)]), null, visibility);
  }
  // Nobody could see a version that was held for review.
  assert.notEqual(of(edit, [hidden[0], version(2, "public", held)]), null);
  assert.equal(of(version(3, "public", held), hidden), null);
  // A version that is not shared needs no proof. A malformed revision or post ID is no notice.
  assert.equal(of(version(3, "private")), null);
  for (const revision of [0, -1, 1.5, NaN, "1", undefined, null]) assert.equal(of(version(revision as number, "public"), hidden), null, String(revision));
  for (const id of [undefined, "", 7]) assert.equal(of({ ...edit, post: { ...edit.post, id: id as string, revision: 1 } }), null, String(id));
});

test("each field of a post is read once, so a changing record cannot pass as another", () => {
  const reads = new Map<string, number>();
  const counted = <T extends object>(value: T, name: string): T => new Proxy(value, { get: (target, field) => {
    const label = `${name}.${String(field)}`;
    reads.set(label, (reads.get(label) ?? 0) + 1);
    return Reflect.get(target, field) as unknown;
  } });
  const plain = version(1, "public");
  const record = counted({ ...plain, post: counted(plain.post, "post") }, "record");
  const bound = counted(audience(plain.id, "user-a", "author-1"), "audience");
  assert.deepEqual(socialNotificationEvent(record, bound), socialNotificationEvent(plain, audience(plain.id, "user-a", "author-1")));
  for (const label of ["record.id", "record.at", "record.post", "post.id", "post.authorId", "post.revision", "post.visibility",
    "audience.sourceEventId", "audience.recipientIds"]) assert.equal(reads.get(label), 1, label);
});

// ---- bad recipients ----

test("one bad id does not stop the other recipients, and it is counted", () => {
  const engine = new NotificationEngine(config(100, share(50)));
  optIn(engine, ["user-a", "user-b"], "social");
  const record = version(1, "public");
  const holes = ["user-a", "bad/id", "", "user-b", "user-a", 7, "x".repeat(201)] as string[];
  holes.length = 8;
  const event = socialNotificationEvent(record, audience(record.id, ...holes))!;
  assert.deepEqual([event.recipientIds, event.skippedRecipients], [["user-a", "user-b"], 5]);
  assert.deepEqual(engine.ingest(event, NOW + 1), intake({ noticed: 2, skipped: 5 }));
  for (const user of ["user-a", "user-b"]) assert.deepEqual(subjects(engine, user, NOW + 1), ["social:author-1"]);
  // The engine does the same for an audience that no adapter has cleaned.
  assert.deepEqual(engine.ingest(social("raw-1", "actor-1", ["bad id", "user-a", "user-c"]), NOW + 1), intake({ noticed: 1, unnoticed: 1, skipped: 1 }));
  assert.deepEqual(engine.ingest(social("raw-1", "actor-1", ["bad id", "user-a", "user-c"]), NOW + 1), intake({ repeated: 2, skipped: 1 }));
  // With nobody left the count still reaches the report.
  const nobody = socialNotificationEvent(record, audience(record.id, "", "bad/id"))!;
  assert.deepEqual(engine.ingest(nobody, NOW + 1), intake({ skipped: 2 }));
  assert.equal(socialNotificationEvent(record, audience(record.id)), null);
  assert.equal(socialNotificationEvent(version(1, "private"), audience("entry-1", "bad/id")), null);
  // A clean audience carries no count.
  assert.equal(Object.hasOwn(socialNotificationEvent(record, audience(record.id, "user-a"))!, "skippedRecipients"), false);
});

test("a bad id voids every other audience, and a bad count voids the event", () => {
  const engine = new NotificationEngine(config(100, share(50)));
  const INVALID = /^Error: Invalid synthetic notification event$/;
  for (const kind of ["launch", "lifecycle", "claims", "support", "moderation"] as const) {
    for (const bad of [["user-a", "bad/id"], ["user-a", undefined], new Array(1)]) {
      assert.throws(() => engine.ingest(notice(kind, "event-1", "subject-1", bad as string[]), NOW), INVALID, kind);
    }
    assert.throws(() => engine.ingest({ ...notice(kind, "event-1", "subject-1", ["user-a"]), skippedRecipients: 1 }, NOW), INVALID, kind);
  }
  const bound = { ...audience("receipt-1", "user-a", "bad/id"), projectId: "project-1", beneficiaryId: "beneficiary-1" };
  assert.equal(claimNotificationEvent(claimReceipt("beneficiary-1"), bound), null);
  for (const skippedRecipients of [-1, 0.5, NaN, Infinity, "1", null, 1n] as number[]) {
    assert.throws(() => engine.ingest({ ...social("post-1", "actor-1", ["user-a"]), skippedRecipients }, NOW), INVALID, String(skippedRecipients));
  }
  assert.throws(() => engine.ingest(social("post-1", "actor-1", people(101)), NOW), INVALID);
  // An audience is read by position. Its own iterator and methods have no say.
  const hostile = Object.assign(["user-a"], { [Symbol.iterator]: () => people(3).values(), filter: () => people(3), every: () => true });
  assert.deepEqual(engine.ingest(social("post-1", "actor-1", hostile), NOW), intake({ unnoticed: 1 }));
  // A getter could answer differently each time, so it is never a valid ID.
  const getter = Object.defineProperty(["user-b", "user-c"], 0, { get: () => "user-b" });
  assert.deepEqual(engine.ingest(social("post-2", "actor-1", getter), NOW), intake({ unnoticed: 1, skipped: 1 }));
});

test("the intake report puts each recipient in exactly one count", () => {
  const engine = new NotificationEngine(config(100, share(50), 300), { synthetic, enabled: true, allows: userId => userId === "user-a" });
  optIn(engine, ["user-a", "user-b"], "social", "wallet-activity");
  assert.deepEqual(engine.ingest(social("post-1", "actor-1", ["user-a", "user-b", "user-c", "user-a"]), NOW), intake({ noticed: 2, unnoticed: 1 }));
  // The window of post-1 is still open for the two readers.
  assert.deepEqual(engine.ingest(social("post-2", "actor-1", ["user-a", "user-b"]), NOW + 1), intake({ unnoticed: 2 }));
  assert.deepEqual(engine.ingest(social("post-1", "actor-1", ["user-a", "user-d"]), NOW + 1), intake({ unnoticed: 1, repeated: 1 }));
  assert.deepEqual(engine.ingest(notice("wallet-activity", "wallet-1", "tracking-1", ["user-a", "user-b"]), NOW + 1), intake({ noticed: 1, refused: 1 }));
  assert.deepEqual(engine.ingest(social("old-1", "actor-2", ["user-a", "bad/id"], NOW - 7 * DAY), NOW + 1), intake({ refused: 1, skipped: 1 }));
  assert(Object.isFrozen(engine.ingest(social("post-1", "actor-1", ["user-a"]), NOW + 1)));
});

// ---- blocked actors ----

test("after a block that actor's notice is not listed", () => {
  const world = community("user-a", "user-b", "actor-1", "actor-2");
  const hasBlocked: SocialBlockLookup = (userId, actorId) => world.service.ownRelations(identity(userId)).blocked.includes(actorId);
  const engine = new NotificationEngine(config(100, share(50)), undefined, undefined, undefined, hasBlocked);
  optIn(engine, ["user-a", "user-b"], "social", "claims");
  for (const actor of ["actor-1", "actor-2"]) engine.ingest(social(`post-${actor}`, actor, ["user-a", "user-b"]), NOW);
  engine.ingest(claims("claim-1", ["user-a"]), NOW);
  assert.deepEqual(engine.loadNotifications("user-a", { status: "current", saved: null }, NOW).coverage, "complete");
  const all = ["claims:project-1", "social:actor-1", "social:actor-2"];
  assert.deepEqual(subjects(engine, "user-a"), all);
  const hidden = engine.listInbox("user-a", NOW).find(row => row.href.endsWith("actor-1"))!;

  world.service.preference(identity("user-a"), "actor-1", "block", true);
  assert.deepEqual(subjects(engine, "user-a"), ["claims:project-1", "social:actor-2"]);
  const view = engine.readNotifications("user-a", NOW);
  assert.deepEqual([view.coverage, view.unread, view.items.length], ["complete", 2, 2]);
  assert.equal(engine.ackInbox("user-a", hidden.id, NOW), undefined);
  // The block is the reader's own. A muted actor is not a blocked one.
  assert.deepEqual(subjects(engine, "user-b"), ["social:actor-1", "social:actor-2"]);
  world.service.preference(identity("user-b"), "actor-1", "mute", true);
  assert.deepEqual(subjects(engine, "user-b"), ["social:actor-1", "social:actor-2"]);

  // The block also holds after a restart, on the notices of the saved copy.
  const saved = JSON.parse(JSON.stringify(engine.saveNotifications("user-a", NOW))) as SavedNotifications;
  const restarted = new NotificationEngine(config(100, share(50)), undefined, undefined, undefined, hasBlocked);
  assert.equal(restarted.loadNotifications("user-a", { status: "current", saved }, NOW).loaded, 3);
  assert.deepEqual(subjects(restarted, "user-a"), ["claims:project-1", "social:actor-2"]);

  world.service.preference(identity("user-a"), "actor-1", "block", false);
  for (const reader of [engine, restarted]) assert.deepEqual(subjects(reader, "user-a"), all);
  assert.equal(engine.ackInbox("user-a", hidden.id, NOW)?.acknowledgedAt, NOW);
});

test("without a block answer the actor is not listed and there is no all-clear", () => {
  let answer: () => unknown = () => false;
  const asked: string[] = [];
  const engine = new NotificationEngine(config(100, share(50)), undefined, undefined, undefined,
    ((userId: string, actorId: string) => { asked.push(`${userId}:${actorId}`); return actorId === "actor-1" ? answer() : false; }) as SocialBlockLookup);
  optIn(engine, ["user-a"], "social", "claims");
  for (const [id, actor] of [["post-1", "actor-1"], ["post-2", "actor-1"], ["post-3", "actor-2"]] as const) engine.ingest(social(id, actor, ["user-a"]), NOW);
  engine.loadNotifications("user-a", { status: "current", saved: null }, NOW);
  assert.deepEqual([asked.length, engine.readNotifications("user-a", NOW).unread], [0, 3], "nobody is asked before a read");
  assert.deepEqual(asked.splice(0), ["user-a:actor-1", "user-a:actor-2"], "one question per actor");
  const id = engine.listInbox("user-a", NOW).find(row => row.href.endsWith("actor-1"))!.id;
  for (const broken of [() => { throw new Error("lookup down"); }, () => undefined, () => null, () => 0, () => Promise.resolve(false)]) {
    answer = broken;
    assert.deepEqual(subjects(engine, "user-a"), ["social:actor-2"]);
    const view = engine.readNotifications("user-a", NOW);
    assert.deepEqual([view.coverage, view.unread, view.items.length], ["partial", null, 1]);
    assert.equal(engine.ackInbox("user-a", id, NOW), undefined);
  }
  answer = () => false;
  assert.deepEqual([engine.readNotifications("user-a", NOW).coverage, engine.readNotifications("user-a", NOW).unread], ["complete", 3]);
  // Notices without an actor never wait for the lookup.
  optIn(engine, ["user-b"], "claims");
  engine.ingest(claims("claim-1", ["user-b"]), NOW);
  asked.length = 0;
  assert.deepEqual(subjects(engine, "user-b"), ["claims:project-1"]);
  assert.deepEqual(asked, []);
  for (const binding of [null, {}, "none", true]) {
    assert.throws(() => new NotificationEngine(config(100), undefined, undefined, undefined, binding as unknown as SocialBlockLookup),
      /^Error: Invalid notification block lookup$/);
  }
});

// ---- a restart ----

test("social notices that do not fit after a restart never cost the user the read state of a claim", () => {
  const wide = new NotificationEngine(config(100, share(50)));
  optIn(wide, ["user-a"], "social", "claims");
  wide.ingest(claims("claim-1", ["user-a"]), NOW);
  for (const id of people(3, "post")) wide.ingest(social(id, "actor-1", ["user-a"]), NOW);
  wide.ackInbox("user-a", wide.listInbox("user-a", NOW).find(row => row.category === "claims")!.id, NOW);
  wide.loadNotifications("user-a", { status: "current", saved: null }, NOW);
  const saved = wide.saveNotifications("user-a", NOW);
  const load = (limits: SocialShare) => {
    const engine = new NotificationEngine(config(100, limits));
    optIn(engine, ["user-a", "user-b"], "social", "claims");
    return { engine, report: engine.loadNotifications("user-a", { status: "current", saved }, NOW + 1) };
  };
  for (const limits of [share(2), share(5, 2)]) {
    const { engine, report } = load(limits);
    // The missing notices are counted and the history is only partial.
    assert.deepEqual(report, { synthetic, coverage: "partial", loaded: 1, withheld: 0, refused: 3 });
    const view = engine.readNotifications("user-a", NOW + 1);
    assert.deepEqual([view.unread, view.items.map(({ item, read }) => [item.category, read])], [null, [["claims", "read"]]]);
  }
  // An event without a notice takes an entry as well.
  const muted = new NotificationEngine(config(100, share(50)));
  for (const id of people(3, "post")) muted.ingest(social(id, "actor-1", ["user-a"]), NOW);
  const quiet = muted.saveNotifications("user-a", NOW);
  for (const [limits, refused] of [[share(2), 3], [share(3), 0]] as const) {
    const next = new NotificationEngine(config(100, limits));
    assert.equal(next.loadNotifications("user-a", { status: "current", saved: quiet }, NOW).refused, refused);
  }
  // A copy that fits is loaded whole, and its social notices count against the same limits.
  const { engine, report } = load(share(5, 3));
  assert.deepEqual(report, { synthetic, coverage: "complete", loaded: 4, withheld: 0, refused: 0 });
  assert.equal(refusedBy(() => engine.ingest(social("post-9", "actor-1", ["user-b"], NOW + 1), NOW + 1)), "actor");
  assert.equal(refusedBy(() => engine.ingest(social("post-9", "actor-2", people(3), NOW + 1), NOW + 1)), "share");
  assert.deepEqual(engine.ingest(social("post-9", "actor-2", ["user-a", "user-b"], NOW + 1), NOW + 1), intake({ noticed: 2 }));
});
