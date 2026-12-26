/** Synthetic data only. SocialService keeps one validated replay and adds new journal
 * records to a copy of it. These tests compare that with (1) services that have just
 * replayed the whole journal and (2) a naive scan of the raw records. */
import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryCommunityRepository, type CommunityRepository, type JournalRecord } from "../src/repository.js";
import { SocialConsentService, type PromotionalConsent } from "../src/social-consent.js";
import { SocialModerationService, type SocialModerationRecord } from "../src/social-moderation.js";
import { SocialService } from "../src/social.js";
import type { SocialRecord, SocialTarget, Visibility } from "../src/social-types.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const people = Array.from({ length: 6 }, (_, i) => f.actor("synthetic-person-" + i));
const moderator = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const reviewers = { isAssigned: () => true };
const assets = ["synthetic-asset-0", "synthetic-asset-1"];
const abuse = { synthetic: true, windowSeconds: 60, duplicateWindowSeconds: 60, massMentionMin: 3, addressEdgeLength: 5, shortenerHosts: ["short.example.test"],
  protectedHosts: ["trusted.example.test"], roomMax: 10, newAccountSeconds: 120, newAccountMax: 4, slowModeSeconds: 2 } as const;
const levels: readonly Visibility[] = ["public", "followers", "friends", "private"];

/** The same journal without `since`: every call replays every record. */
function plain<T extends JournalRecord>(repo: CommunityRepository<T>): CommunityRepository<T> {
  return { all: () => repo.all(), get: id => repo.get(id), append: record => repo.append(record) };
}
interface Journals { domain: CommunityRepository<SocialRecord>; moderation: CommunityRepository<SocialModerationRecord>; consent: CommunityRepository<PromotionalConsent> }
function open(journals: Journals, clock: () => number) {
  let moderation: SocialModerationService | undefined;
  const service: SocialService = new SocialService(journals.domain, clock, { moderation: { isHidden: target => moderation!.isHidden(target) } });
  moderation = new SocialModerationService(journals.moderation, target => service.ownerOf(target), clock, reviewers);
  const consent = new SocialConsentService(journals.consent, id => service.currentPost(id), clock);
  return { service, moderation, consent };
}
type Instance = ReturnType<typeof open>;

function outcome(run: () => unknown): unknown {
  try { return { value: run() }; }
  catch (error) { return { refused: (error as Error).name + ": " + (error as Error).message }; }
}
/** Every read surface for every viewer, refusals included. */
function reads({ service, moderation, consent }: Instance, posts: readonly string[]) {
  const hidden = [...people.map(p => ({ kind: "profile", id: p.principalId }) as const), ...posts.map(id => ({ kind: "post", id }) as const)];
  return [hidden.map(target => outcome(() => moderation.isHidden(target))), posts.map(id => outcome(() => service.currentPost(id))), ...people.map(viewer => [
    ...assets.map(id => outcome(() => service.feed(viewer, "asset", id))),
    outcome(() => service.feed(viewer, "home", undefined, { limit: 3 })),
    ...people.map(other => outcome(() => [service.profile(viewer, other.principalId), service.listedProfile(viewer, other.principalId)])),
    ...people.map(other => outcome(() => service.relationshipForMessaging(viewer, other.principalId))),
    ...posts.map(id => outcome(() => service.post(viewer, id))),
    ...posts.map(id => outcome(() => [service.ownHistory(viewer, id), consent.current(viewer, id)])),
    outcome(() => service.ownRelations(viewer)),
    outcome(() => [moderation.ownActions(viewer), moderation.ownAppeals(viewer)]),
  ])];
}

/** Naive reference: which posts of an asset may this viewer see? Raw records only. */
function expectedFeed(domain: readonly SocialRecord[], moderation: readonly SocialModerationRecord[], viewer: string, asset: string): string[] {
  const last = <R>(rows: readonly R[]): R | undefined => rows[rows.length - 1];
  const set = (kind: "block" | "mute", owner: string, target: string) => last(domain.flatMap(r =>
    r.kind === "preference" && r.preference === kind && r.ownerId === owner && r.targetId === target ? [r.enabled] : [])) === true;
  const follows = (owner: string) => last(domain.flatMap(r =>
    r.kind === "follow" && r.follow.followerId === viewer && r.follow.targetId === owner ? [r.follow.enabled] : [])) === true;
  const friends = (owner: string) => last(domain.flatMap(r => r.kind === "friendship" &&
    [r.actorId, r.targetId].includes(viewer) && [r.actorId, r.targetId].includes(owner) ? [r.friendship.state] : [])) === "accepted";
  const overturned = moderation.flatMap(r => {
    if (r.kind === "reversal") return [r.actionId];
    if (r.kind !== "appeal-decision" || r.decision.outcome !== "overturned") return [];
    return moderation.flatMap(a => a.kind === "appeal" && a.id === r.appealId ? [a.appeal.actionId] : []);
  });
  const hidden = (kind: string, id: string) => moderation.some(r => r.kind === "moderation" &&
    r.action.target.kind === kind && r.action.target.id === id && !overturned.includes(r.id));
  const ids = [...new Set(domain.flatMap(r => r.kind === "post" ? [r.post.id] : []))].reverse();
  return ids.filter(id => {
    const post = last(domain.flatMap(r => r.kind === "post" && r.post.id === id ? [r.post] : []))!;
    const owner = post.authorId;
    if (post.link.id !== asset || hidden("post", id) || hidden("profile", owner)) return false;
    if (set("block", viewer, owner) || set("block", owner, viewer) || set("mute", viewer, owner)) return false;
    return owner === viewer || post.visibility === "public" || (post.visibility === "followers" && follows(owner)) ||
      (post.visibility === "friends" && friends(owner));
  });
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

test("random writes through two instances and the shared journal read exactly like a fresh open and a naive scan", () => {
  let accepted = 0, refused = 0, shown = 0, hides = 0;
  for (let seed = 1; seed <= 4; seed++) {
    let x = seed * 7919;
    const random = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 12) % n; };
    const pick = <T>(rows: readonly T[]): T => rows[random(rows.length)]!;
    let now = f.now;
    const clock = () => now, iso = () => new Date(now * 1000).toISOString();
    const journals = { domain: new InMemoryCommunityRepository<SocialRecord>(iso),
      moderation: new InMemoryCommunityRepository<SocialModerationRecord>(iso), consent: new InMemoryCommunityRepository<PromotionalConsent>(iso) };
    const instances = [open(journals, clock), open(journals, clock)];
    const posts: string[] = [], actions = ["synthetic-missing"], appeals = ["synthetic-missing"];
    for (let step = 0; step < 70; step++) {
      now += random(8) ? random(3) : -1;
      const { service, moderation, consent } = pick(instances);
      const me = pick(people), other = pick(people), id = "synthetic-step-" + step;
      const post = posts.length ? pick(posts) : "synthetic-missing";
      const write = (): unknown => {
        switch (random(14)) {
          case 0: case 1: return service.upsertProfile(me, { handle: "synthetic_" + random(8), displayName: "Synthetic", bio: "synthetic " + random(3),
            privacy: { visibility: pick(levels) } });
          case 2: return service.follow(me, other.principalId, random(3) > 0);
          case 3: return service.friendship(me, other.principalId, pick(["request", "accept", "revoke"] as const));
          case 4: return service.preference(me, other.principalId, pick(["mute", "block"] as const), random(2) > 0);
          case 5: case 6: case 7: {
            const made = service.publish(me, { kind: "ruff", text: "synthetic " + step, link: { kind: "asset", id: pick(assets) }, visibility: pick(levels) });
            posts.push(made.id);
            return made;
          }
          case 8: return service.edit(me, post, { text: "synthetic edit " + step, visibility: pick(levels) });
          case 9: {
            const target: SocialTarget = random(3) ? { kind: "post", id: post } : { kind: "profile", id: other.principalId };
            const made = moderation.moderate(moderator, { id, target, action: "hide", ground: "spam", reason: "synthetic" });
            actions.push(id); hides++;
            return made;
          }
          case 10: return moderation.reverse(moderator, id, pick(actions), "synthetic");
          case 11: {
            if (random(2)) return moderation.decide(reviewer, id, pick(appeals), pick(["upheld", "overturned"] as const), "synthetic");
            const made = moderation.appeal(me, id, pick(actions), "synthetic");
            appeals.push(id);
            return made;
          }
          case 12: return consent.set(me, post, random(2) > 0);
          default: { // straight to the shared journal, past every service
            const at = Math.max(now, journals.domain.all().at(-1)?.at ?? 0);
            if (!people.every(p => journals.domain.all().some(r => r.kind === "profile" && r.profile.id === p.principalId)) || me === other) return null;
            return journals.domain.append({ id, at, kind: "preference", ownerId: me.principalId, targetId: other.principalId, preference: "block", enabled: random(2) > 0 });
          }
        }
      };
      const result = outcome(write) as { value?: unknown };
      if ("value" in result) { accepted++; scramble(result.value); } else refused++;
      // Opened now, so it has replayed the whole journal once and added nothing.
      const expected = reads(open(journals, clock), posts);
      for (const [i, instance] of instances.entries()) {
        const actual = reads(instance, posts);
        assert.deepEqual(actual, expected, `seed ${seed} step ${step} instance ${i}`);
        scramble(actual);
      }
      const domain = journals.domain.all(), moderated = journals.moderation.all();
      for (const viewer of people) for (const asset of assets) {
        const ids = instances[0]!.service.feed(viewer, "asset", asset, { limit: 100 }).items.map(item => item.id);
        assert.deepEqual(ids, expectedFeed(domain, moderated, viewer.principalId, asset), `seed ${seed} step ${step} naive`);
        shown += ids.length;
      }
    }
  }
  assert.ok(accepted > 80 && refused > 60 && shown > 200 && hides > 5, JSON.stringify({ accepted, refused, shown, hides }));
});

function pairOfPeople(journals: Partial<Journals> = {}) {
  let now = f.now;
  const clock = () => now, iso = () => new Date(now * 1000).toISOString();
  const all: Journals = { domain: new InMemoryCommunityRepository<SocialRecord>(iso),
    moderation: new InMemoryCommunityRepository<SocialModerationRecord>(iso), consent: new InMemoryCommunityRepository<PromotionalConsent>(iso), ...journals };
  const [author, viewer] = people as [typeof people[0], typeof people[0]];
  const first = open(all, clock);
  for (const [i, person] of [author, viewer].entries()) {
    first.service.upsertProfile(person, { handle: "synthetic_" + i, displayName: "Synthetic", bio: "", privacy: { visibility: "public" } });
  }
  const post = first.service.publish(author, { kind: "ruff", text: "synthetic", link: { kind: "asset", id: assets[0]! }, visibility: "public" });
  return { ...all, author, viewer, first, post, clock, open: () => open(all, clock), tick: (by = 1) => { now += by; } };
}

test("a hide, unhide, block, audience change and consent withdrawal by another holder count on the very next read", () => {
  const h = pairOfPeople();
  const second = h.open();
  const seen = () => [h.first.service.post(h.viewer, h.post.id) !== null, h.first.service.feed(h.viewer, "asset", assets[0]!).items.length === 1];
  assert.deepEqual(seen(), [true, true]);
  second.moderation.moderate(moderator, { id: "synthetic-hide", target: { kind: "post", id: h.post.id }, action: "hide", ground: "spam", reason: "synthetic" });
  assert.deepEqual(seen(), [false, false]);
  second.moderation.reverse(moderator, "synthetic-unhide", "synthetic-hide", "synthetic");
  assert.deepEqual(seen(), [true, true]);
  second.service.preference(h.author, h.viewer.principalId, "block", true);
  assert.deepEqual(seen(), [false, false]);
  second.service.preference(h.author, h.viewer.principalId, "block", false);
  assert.deepEqual(seen(), [true, true]);
  h.first.consent.set(h.author, h.post.id, true);
  second.consent.set(h.author, h.post.id, false);
  assert.equal(h.first.consent.current(h.author, h.post.id)?.granted, false);
  second.service.edit(h.author, h.post.id, { text: "synthetic", visibility: "private" });
  assert.deepEqual(seen(), [false, false]);
  assert.equal(h.first.consent.current(h.author, h.post.id), null);
});

test("a corrupt record appended behind the services refuses every later read and write", () => {
  const h = pairOfPeople();
  const second = h.open();
  assert.notEqual(h.first.service.post(h.viewer, h.post.id), null);
  h.domain.append({ id: "synthetic-corrupt", at: f.now, kind: "follow",
    follow: { followerId: h.viewer.principalId, targetId: "synthetic-nobody", enabled: true, updatedAt: f.now } });
  for (const { service } of [h.first, second]) for (let i = 0; i < 3; i++) {
    assert.throws(() => service.post(h.viewer, h.post.id), /Invalid social journal/);
    assert.throws(() => service.feed(h.viewer, "asset", assets[0]!), /Invalid social journal/);
    assert.throws(() => service.follow(h.viewer, h.author.principalId, true), /Invalid social journal/);
  }

  const m = pairOfPeople();
  const target = { kind: "post", id: m.post.id } as const;
  m.first.moderation.moderate(moderator, { id: "synthetic-hide", target, action: "hide", ground: "spam", reason: "synthetic" });
  assert.equal(m.first.moderation.isHidden(target), true);
  m.moderation.append({ id: "synthetic-corrupt", kind: "reversal", actionId: "synthetic-unknown",
    reversal: { actorId: moderator.principalId, role: "bark-moderator", reason: "synthetic", createdAt: f.now } });
  for (let i = 0; i < 3; i++) {
    assert.throws(() => m.first.moderation.isHidden(target), /Active moderation action required/);
    assert.throws(() => m.first.service.post(m.viewer, m.post.id), /Active moderation action required/);
  }
});

test("a refused write leaves the next read unchanged; an uncertain one still blocks reads, including moderation", () => {
  const h = pairOfPeople();
  const target = { kind: "post", id: h.post.id } as const;
  h.first.moderation.moderate(moderator, { id: "synthetic-hide", target, action: "hide", ground: "spam", reason: "synthetic" });
  const reference = open({ domain: plain(h.domain), moderation: plain(h.moderation), consent: plain(h.consent) }, h.clock);
  const refusals = [
    () => h.first.service.upsertProfile(h.viewer, { handle: "synthetic_0", displayName: "Synthetic", bio: "" }),
    () => h.first.service.follow(h.viewer, "synthetic-nobody", true),
    () => h.first.service.appealAbuse(h.viewer, "synthetic-appeal", "synthetic-unknown", "synthetic"),
    () => h.first.moderation.moderate(moderator, { id: "synthetic-hide", target, action: "hide", ground: "spam", reason: "synthetic" }),
    () => h.first.moderation.reverse(moderator, "synthetic-reversal", "synthetic-unknown", "synthetic"),
    () => { h.tick(-1); try { h.first.service.follow(h.viewer, h.author.principalId, true); } finally { h.tick(); } },
    () => { h.tick(-1); try { h.first.moderation.reverse(moderator, "synthetic-reversal", "synthetic-hide", "synthetic"); } finally { h.tick(); } },
  ];
  for (const refusal of refusals) {
    assert.throws(refusal);
    assert.deepEqual(reads(h.first, [h.post.id]), reads(reference, [h.post.id]));
  }
  const append = h.domain.append.bind(h.domain);
  h.domain.append = record => { append(record); throw new Error("synthetic acknowledgment lost"); };
  assert.throws(() => h.first.service.preference(h.author, h.viewer.principalId, "block", true), /acknowledgment lost/);
  h.domain.append = append;
  assert.throws(() => h.first.service.post(h.viewer, h.post.id), /reopen and validate/);
  // The owner lookup is unavailable, so a retained moderation replay must not answer either.
  assert.throws(() => h.first.moderation.isHidden(target), /reopen and validate/);
  assert.throws(() => h.first.moderation.ownActions(h.author), /reopen and validate/);
  assert.equal(h.open().service.post(h.viewer, h.post.id), null);
});

test("an owner lookup that changes its answer refuses moderation reads until it agrees again", () => {
  const iso = () => new Date(f.now * 1000).toISOString();
  let second = people[1]!.principalId;
  const service = new SocialModerationService(new InMemoryCommunityRepository<SocialModerationRecord>(iso),
    target => target.id === "synthetic-post-1" ? second : people[0]!.principalId, () => f.now);
  for (const i of [0, 1]) service.moderate(moderator, { id: "synthetic-hide-" + i, target: { kind: "post", id: "synthetic-post-" + i },
    action: "hide", ground: "spam", reason: "synthetic" });
  assert.equal(service.isHidden({ kind: "post", id: "synthetic-post-0" }), true);
  second = people[2]!.principalId;
  assert.throws(() => service.isHidden({ kind: "post", id: "synthetic-post-0" }), /target owner/);
  second = people[1]!.principalId;
  assert.equal(service.isHidden({ kind: "post", id: "synthetic-post-0" }), true);
});

test("reads take only new records from the journal, and a replaced reader is always replayed in full", () => {
  const h = pairOfPeople();
  let full = 0, delivered = 0;
  const service = new SocialService({
    all: () => { full++; return h.domain.all(); }, get: id => h.domain.get(id), append: record => h.domain.append(record),
    since: (count, last) => { const rows = h.domain.since!(count, last, h.domain.all); delivered += rows?.length ?? 0; return rows; },
  }, h.clock);
  for (let i = 0; i < 20; i++) service.follow(h.viewer, h.author.principalId, i % 2 === 0);
  for (let i = 0; i < 50; i++) service.feed(h.viewer, "asset", assets[0]!);
  assert.deepEqual({ full, delivered }, { full: 1, delivered: 20 });

  const iso = () => new Date(f.now * 1000).toISOString();
  let withheld = 0;
  class Replaced extends InMemoryCommunityRepository<SocialRecord> {
    override all() { const rows = super.all(); return rows.slice(0, rows.length - withheld); }
  }
  const replaced = new Replaced(iso);
  for (const record of h.domain.all()) replaced.append(record);
  const over = new SocialService(replaced, h.clock);
  assert.equal(replaced.since(0, "", replaced.all), undefined);
  assert.equal(over.ownRelations(h.viewer).following.length, 0);
  withheld = 1; // the last follow record is an unfollow
  assert.equal(over.ownRelations(h.viewer).following.length, 1);
});

test("a host hook that writes to the same service during a read cannot show a viewer what they were never allowed to see", () => {
  const [author, viewer, other] = people as [typeof people[0], typeof people[0], typeof people[0]];
  const iso = () => new Date(f.now * 1000).toISOString();
  const profile = (handle: string, bio: string, visibility: Visibility) => ({ handle, displayName: "Synthetic", bio, privacy: { visibility } });
  const link = { kind: "asset", id: assets[0]! } as const;
  const start = new InMemoryCommunityRepository<SocialRecord>(iso);
  const setup = new SocialService(start, () => f.now);
  setup.upsertProfile(author, profile("synthetic_author", "SECRET", "followers"));
  setup.upsertProfile(viewer, profile("synthetic_viewer", "", "public"));
  setup.upsertProfile(other, profile("synthetic_other", "", "public"));
  const secret = setup.publish(author, { kind: "ruff", text: "SECRET", link, visibility: "followers" });
  // Newest, so the home feed reaches a hook before it looks at the secret post.
  setup.publish(other, { kind: "ruff", text: "synthetic other", link, visibility: "public" });
  setup.follow(viewer, other.principalId, true);
  const surfaces: Record<string, (s: SocialService) => unknown> = {
    post: s => s.post(viewer, secret.id), listedPost: s => s.listedPost(viewer, secret.id),
    profile: s => s.profile(viewer, author.principalId), listedProfile: s => s.listedProfile(viewer, author.principalId),
    assetFeed: s => s.feed(viewer, "asset", link.id), profileFeed: s => s.feed(viewer, "profile", author.principalId),
    homeFeed: s => s.feed(viewer, "home"), otherProfile: s => s.profile(viewer, other.principalId),
  };
  /** Reads once, with the write made inside the given host call, then again. */
  const run = (read: (s: SocialService) => unknown, at: number, incremental: boolean) => {
    const journal = new InMemoryCommunityRepository<SocialRecord>(iso);
    for (const record of start.all()) journal.append(record);
    let calls = 0, wrote = false;
    const host = () => {
      if (++calls !== at || wrote) return;
      wrote = true;
      service.edit(author, secret.id, { text: "clean", visibility: "public" });
      service.upsertProfile(author, profile("synthetic_author", "clean", "public"));
      service.follow(viewer, author.principalId, true);
      service.setWallet(other, "synthetic-wallet", true);
      service.ownerOf({ kind: "post", id: secret.id });
    };
    const service: SocialService = new SocialService(incremental ? journal : plain(journal), () => f.now, { moderation: {
      isHidden: () => { host(); return false; }, isRemovedFromListings: () => { host(); return false; }, labels: () => { host(); return []; },
    } });
    const during = outcome(() => read(service));
    return { wrote, during, after: outcome(() => read(service)) };
  };
  for (const [name, read] of Object.entries(surfaces)) {
    let at = 1;
    for (;; at++) {
      const kept = run(read, at, true), replayed = run(read, at, false);
      assert.doesNotMatch(JSON.stringify([kept, replayed]), /SECRET/, `${name}, write in host call ${at}`);
      // The plain journal is replayed in full on every call: the reference answer.
      assert.deepEqual(kept, replayed, `${name}, write in host call ${at}`);
      if (!kept.wrote) break;
      assert.match(JSON.stringify(kept.after), name === "otherProfile" ? /synthetic-wallet/ : /clean/);
    }
    assert.ok(at > 1, `${name} calls the host`);
  }
});

test("what a temporarily replaced reader returned is not kept once the journal's own reader is back", () => {
  const h = pairOfPeople();
  h.first.service.preference(h.author, h.viewer.principalId, "block", true);
  const shown = () => h.first.service.post(h.viewer, h.post.id) !== null;
  assert.equal(shown(), false);
  h.domain.all = () => InMemoryCommunityRepository.prototype.all.call(h.domain).map(record =>
    record.kind === "preference" ? { ...record, enabled: false } : record);
  assert.equal(shown(), true);
  delete (h.domain as Partial<typeof h.domain>).all;
  assert.equal(shown(), false);

  // The same, by a reader that puts the journal's own back while it runs.
  h.domain.all = () => {
    delete (h.domain as Partial<typeof h.domain>).all;
    return h.domain.all().map(record => record.kind === "preference" ? { ...record, enabled: false } : record);
  };
  assert.deepEqual([shown(), shown(), shown()], [true, false, false]);

  const m = pairOfPeople();
  const target = { kind: "post", id: m.post.id } as const;
  m.first.moderation.moderate(moderator, { id: "synthetic-hide", target, action: "hide", ground: "spam", reason: "synthetic" });
  m.moderation.all = () => InMemoryCommunityRepository.prototype.all.call(m.moderation).map(record => record.kind === "moderation" ?
    { ...record, action: { ...record.action, target: { kind: "profile", id: m.author.principalId } } } : record);
  assert.equal(m.first.moderation.isHidden(target), false);
  delete (m.moderation as Partial<typeof m.moderation>).all;
  assert.equal(m.first.moderation.isHidden(target), true);
});

test("no call changes a state another call may still hold, whatever is written", () => {
  let now = f.now;
  const journal = new InMemoryCommunityRepository<SocialRecord>(() => new Date(now * 1000).toISOString());
  const service = new SocialService(journal, () => now, { abuse });
  const [author, viewer] = people as [typeof people[0], typeof people[0]];
  const profile = (handle: string) => ({ handle, displayName: "Synthetic", bio: "", privacy: { visibility: "public" as const } });
  const ruff = (text: string) => ({ kind: "ruff", text, link: { kind: "asset", id: assets[0]! }, visibility: "public" }) as const;
  let id = "";
  const holdOf = () => service.ownAbuseHolds(author)[0]!.evidence.id;
  const writes = [
    () => service.upsertProfile(author, profile("synthetic_a")), () => service.upsertProfile(viewer, profile("synthetic_v")),
    () => { id = service.publish(author, ruff("synthetic")).id; }, () => service.edit(author, id, { text: "synthetic edit" }),
    () => service.follow(viewer, author.principalId, true), () => service.friendship(viewer, author.principalId, "request"),
    () => service.preference(viewer, author.principalId, "mute", true), () => service.setWallet(author, "synthetic-wallet", true),
    () => { id = service.publish(author, ruff("synthetic edit")).id; }, () => service.appealAbuse(author, "synthetic-appeal", holdOf(), "synthetic"),
    () => service.follow(viewer, author.principalId, false), () => service.upsertProfile(author, profile("synthetic_b")),
  ];
  const held: { state: unknown; copy: unknown }[] = [];
  for (const write of writes) {
    service.ownRelations(author);
    const state = (service as unknown as { kept: object }).kept;
    held.push({ state, copy: structuredClone(state) });
    now++; write();
    assert.throws(() => service.follow(viewer, "synthetic-nobody", true));
    for (const { state: before, copy } of held) assert.deepEqual(before, copy);
  }
  assert.equal(journal.all().length, writes.length);
});

test("a write that changes other rows during a publish leaves its abuse check and profile check as a full replay has them", () => {
  const [author, other, late] = people as [typeof people[0], typeof people[0], typeof people[0]];
  const profile = (handle: string) => ({ handle, displayName: "Synthetic", bio: "", privacy: { visibility: "public" as const } });
  const input = { kind: "ruff", text: "synthetic same words", link: { kind: "asset", id: assets[0]! }, visibility: "public" } as const;
  const run = (incremental: boolean, publisher: typeof author) => {
    const journal = new InMemoryCommunityRepository<SocialRecord>(() => new Date(f.now * 1000).toISOString());
    let hook: (() => void) | undefined;
    const clock = () => { const once = hook; hook = undefined; once?.(); return f.now; };
    const service = new SocialService(incremental ? journal : plain(journal), clock, { abuse });
    service.upsertProfile(author, profile("synthetic_a")); service.upsertProfile(other, profile("synthetic_o"));
    hook = () => { service.publish(author, input); service.upsertProfile(late, profile("synthetic_l")); service.ownRelations(author); };
    const result = outcome(() => service.publish(publisher, input).revision);
    return { result, holds: service.ownAbuseHolds(publisher).length, posts: journal.all().filter(r => r.kind === "post").length };
  };
  assert.deepEqual(run(true, author), { result: { value: 1 }, holds: 0, posts: 2 });
  assert.deepEqual(run(true, author), run(false, author));
  assert.deepEqual(run(true, late), { result: { refused: "SocialDeniedError: Social operation not allowed" }, holds: 0, posts: 1 });
  assert.deepEqual(run(true, late), run(false, late));
});

test("a kept state is used only while the journal confirms it: a missed write, another reader or another last record replays in full", () => {
  const h = pairOfPeople();
  const shown = () => h.first.service.post(h.viewer, h.post.id) !== null;
  assert.equal(shown(), true);
  // A write that reaches the store but not the journal's own list of ids.
  const store = (h.domain as unknown as { records: { append(record: SocialRecord, version: 0): void } }).records;
  store.append({ id: "synthetic-missed", at: f.now, kind: "preference", ownerId: h.author.principalId, targetId: h.viewer.principalId, preference: "block", enabled: true }, 0);
  assert.equal(shown(), false);

  const p = pairOfPeople();
  let broken = false;
  const proxy = new Proxy(p.domain, { get: (target, key) => {
    if (key === "all" && broken) return () => { throw new Error("synthetic reader failure"); };
    const value: unknown = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) as unknown : value;
  } });
  const over = new SocialService(proxy, p.clock);
  assert.notEqual(over.post(p.viewer, p.post.id), null);
  broken = true;
  assert.throws(() => over.post(p.viewer, p.post.id), /Invalid social journal/);

  // The port's answer for a different last record: same count, other history.
  const q = pairOfPeople(), other = new InMemoryCommunityRepository<SocialRecord>(() => new Date(f.now * 1000).toISOString());
  for (const record of q.domain.all()) other.append(record.kind === "post" ? { ...record, id: "synthetic-other", post: { ...record.post, visibility: "private" } } : record);
  let current: CommunityRepository<SocialRecord> = q.domain;
  const swapped = new SocialService({ all: () => current.all(), get: id => current.get(id), append: record => current.append(record),
    since: (count, last) => current.since!(count, last, current.all) }, q.clock);
  assert.notEqual(swapped.post(q.viewer, q.post.id), null);
  current = other;
  assert.equal(swapped.post(q.viewer, q.post.id), null);
});

test("after a corrupt record every read is refused again without reading the good records again", () => {
  const h = pairOfPeople();
  let full = 0;
  const all = h.domain.all.bind(h.domain);
  const service = new SocialService({ all: () => { full++; return all(); }, get: id => h.domain.get(id), append: record => h.domain.append(record),
    since: (count, last) => h.domain.since!(count, last, h.domain.all) }, h.clock);
  h.domain.append({ id: "synthetic-corrupt", at: f.now, kind: "follow",
    follow: { followerId: h.viewer.principalId, targetId: "synthetic-nobody", enabled: true, updatedAt: f.now } });
  const cause = (run: () => unknown) => { try { run(); } catch (error) { return [String(error), String((error as Error).cause)]; } return "answered"; };
  for (let i = 0; i < 5; i++) assert.deepEqual(cause(() => service.post(h.viewer, h.post.id)), cause(() => new SocialService(plain(h.domain), h.clock)));
  assert.equal(full, 1);
});

test("records read later are held to the time order, abuse guard and ids of the records before them", () => {
  const [author, viewer] = people as [typeof people[0], typeof people[0]];
  const profile = (handle: string) => ({ handle, displayName: "Synthetic", bio: "", privacy: { visibility: "public" as const } });
  const input = { kind: "ruff", text: "synthetic same words", link: { kind: "asset", id: assets[0]! }, visibility: "public" } as const;
  for (const incremental of [true, false]) {
    const own = new InMemoryCommunityRepository<SocialRecord>(() => new Date(f.now * 1000).toISOString());
    const journal = incremental ? own : plain(own);
    const guarded = new SocialService(journal, () => f.now, { abuse }), unguarded = new SocialService(journal, () => f.now);
    guarded.upsertProfile(author, profile("synthetic_a")); guarded.upsertProfile(viewer, profile("synthetic_v"));
    guarded.publish(author, input); guarded.publish(author, input);
    assert.equal(unguarded.ownAbuseHolds(author).length, 1);
    guarded.follow(viewer, author.principalId, true);
    assert.throws(() => unguarded.publish(viewer, { ...input, text: "synthetic other" }), /not allowed/);
    // An id already in the journal is refused before the write, so nothing is uncertain.
    const taken = journal.all()[0]!.id, hold = guarded.ownAbuseHolds(author)[0]!.evidence.id;
    assert.throws(() => guarded.appealAbuse(author, taken, hold, "synthetic"), /Invalid social input/);
    assert.equal(guarded.ownRelations(viewer).following.length, 1);
    journal.append({ id: "synthetic-early", at: f.now - 1, kind: "preference", ownerId: author.principalId, targetId: viewer.principalId, preference: "mute", enabled: true });
    assert.throws(() => guarded.ownRelations(viewer), /Invalid social journal/);
  }
});

test("journal since() names exactly the records after a count, detached and in append order", () => {
  const h = pairOfPeople();
  const all = h.domain.all();
  const since = (count: number, last = all[count - 1]?.id ?? "") => h.domain.since!(count, last, h.domain.all);
  for (let count = 0; count <= all.length; count++) assert.deepEqual(since(count), all.slice(count));
  assert.equal(since(all.length + 1, all.at(-1)!.id), undefined);
  assert.equal(since(1, all[1]!.id), undefined);
  assert.equal(h.domain.since!(0, "", () => []), undefined);
  scramble(since(0));
  assert.deepEqual(h.domain.all(), all);
  assert.throws(() => h.domain.append(all[0]!));
  assert.deepEqual(since(all.length), []);
});
