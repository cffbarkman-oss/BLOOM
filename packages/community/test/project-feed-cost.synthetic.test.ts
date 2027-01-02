/** Synthetic data only. A project feed reads the kept changes of its own project. These tests hold every page
 * against the feed as it was before, which read all records of all projects, and count what a page opens. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import test from "node:test";
import { clampLimit, encodeCursor, paginate } from "@bark/api";
import { reconCompliance } from "@bark/compliance";
import {
  CommunityQueries, InMemoryCommunityRepository, ModerationService, PreferenceStore, admitRecord, currentCommunity, isVisible, projectFeed,
  requireRead,
} from "../src/index.js";
import type {
  CommunityEvent, CommunityIdentity, CommunityPost, CommunityRecord, CommunityRepository, CommunityState, ModerationAction, PageOptions,
} from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

type Journal = CommunityRepository<CommunityRecord>;
type Feed = (viewer: CommunityIdentity, projectId: string, options?: PageOptions) => ReturnType<CommunityQueries["feed"]>;

// ---- The reference: `CommunityQueries.feed` and its helpers as they were before the kept changes. ----

function projectOf(record: CommunityRecord, state: CommunityState): string | undefined {
  switch (record.kind) {
    case "post": return record.post.projectId;
    case "abuse-denied": return record.projectId;
    case "abuse-appeal": return state.posts.get(record.appeal.actionId)?.projectId;
    case "moderation": return record.action.projectId;
    case "reversal": return state.actions.get(record.actionId)?.action.projectId;
    case "appeal": return state.actions.get(record.appeal.actionId)?.action.projectId;
    case "appeal-decision": {
      const appeal = state.appeals.get(record.appealId)?.appeal;
      return appeal && state.actions.get(appeal.actionId)?.action.projectId;
    }
  }
}
function affectsPost(record: CommunityRecord, state: CommunityState): number | undefined {
  switch (record.kind) {
    case "moderation": return record.action.target.kind === "post" ? record.action.createdAt : undefined;
    case "reversal": return state.actions.get(record.actionId)?.action.target.kind === "post" ? record.reversal.createdAt : undefined;
    case "appeal-decision": {
      const appeal = state.appeals.get(record.appealId)?.appeal;
      return appeal && record.decision.outcome === "overturned" &&
        state.actions.get(appeal.actionId)?.action.target.kind === "post" ? record.decision.createdAt : undefined;
    }
    default: return undefined;
  }
}
function feedBefore(repository: Journal, preferences: PreferenceStore): Feed {
  const page = (items: CommunityEvent[], options: PageOptions) =>
    structuredClone(paginate(items.reverse(), clampLimit(options.limit), options.cursor));
  return (viewer, projectId, options = {}) => {
    requireRead(viewer);
    const { state, records } = currentCommunity(repository);
    if (reconCompliance("publication").state !== "allow") return page([], options);
    const { muted, blocked } = preferences.get(viewer), excluded = new Set([...muted, ...blocked]);
    const visible = new Map([...state.posts.values()].filter(post => post.projectId === projectId &&
      !excluded.has(post.authorId) && isVisible(state, post)).map(post => [post.id, post]));
    const events: CommunityEvent[] = [];
    let sequence = 0;
    for (const record of records) {
      if (projectOf(record, state) !== projectId || (record.kind === "post" && state.abuseHolds.has(record.post.id))) continue;
      const recordedAt = record.kind === "post" ? record.post.createdAt : affectsPost(record, state);
      if (recordedAt === undefined) continue;
      const base = {
        id: "community-event-" + crypto.createHash("sha256").update(JSON.stringify([projectId, record.id])).digest("hex"),
        source: "bark" as const, projectId, sequence: ++sequence, recordedAt,
      };
      if (record.kind === "post") {
        const post = visible.get(record.post.id);
        if (post) events.push({ ...base, kind: "community-post", payload: { post } });
      } else {
        events.push({ ...base, kind: "community-visibility-changed", payload: { refresh: "project-posts" } });
      }
    }
    return page(events, options);
  };
}

// ---- One journal, its viewers and its records. ----

const authors = ["synthetic-ann", "synthetic-ben", "synthetic-cat", "synthetic-dan"] as const;
/** A plain object would already have the last two names. */
const projects = [f.project, f.otherProject, "synthetic-third-project", "constructor", "__proto__"] as const;
const [plain, muting, blocking] = ["synthetic-plain", "synthetic-muting", "synthetic-blocking"].map(id => f.actor(id)) as
  [CommunityIdentity, CommunityIdentity, CommunityIdentity];
const viewers = [plain, muting, blocking];
const bark = f.actor("synthetic-bark", [{ role: "bark-moderator" }]);
const iso = (): string => new Date(f.now * 1000).toISOString();

function world() {
  const journal: Journal = new InMemoryCommunityRepository<CommunityRecord>(iso), preferences = PreferenceStore.memory(iso);
  preferences.set(muting, authors[0], "mute", true);
  preferences.set(blocking, authors[1], "block", true);
  preferences.set(blocking, authors[2], "mute", true);
  const queries = new CommunityQueries(journal, preferences);
  return {
    journal, preferences, feed: ((...of) => queries.feed(...of)) as Feed, before: feedBefore(journal, preferences),
    moderation: new ModerationService(journal, () => f.now),
    add: (record: CommunityRecord) => admitRecord(journal, record)(),
  };
}
type World = ReturnType<typeof world>;

const post = (id: string, projectId: string = f.project, authorId: string = authors[0], createdAt = f.now, text = "synthetic " + id): CommunityRecord =>
  ({ id, kind: "post", original: text, post: { id, kind: "chat", projectId, authorId, createdAt, content: [{ kind: "text", text }],
    attribution: { origin: "bark", verification: { state: "unknown" }, statement: "user-statement", endorsement: "not-implied" } } });
const hide = (id: string, postId: string, projectId: string = f.project, createdAt = f.now): CommunityRecord =>
  ({ id, kind: "moderation", action: { id, projectId, actorId: bark.principalId, role: "bark-moderator", action: "hide",
    target: { kind: "post", postId }, ground: "spam", reason: "synthetic report", createdAt } });
const reverse = (id: string, actionId: string, createdAt = f.now): CommunityRecord => ({ id, kind: "reversal", actionId,
  reversal: { actorId: bark.principalId, role: "bark-moderator", reason: "synthetic correction", createdAt } });

/** mulberry32: the same numbers for the same seed. */
function dice(seed: number): (sides: number) => number {
  return sides => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % sides;
  };
}
/** Proposes random records until the journal has taken `length`. The journal's own rules refuse the rest. */
function grow(w: World, seed: number, length: number, every: (taken: number) => void): Record<string, number> {
  const roll = dice(seed), pick = <T>(items: readonly T[]): T | undefined => items[roll(items.length || 1)];
  const posts: CommunityPost[] = [], held: string[] = [], actions: ModerationAction[] = [], appeals: string[] = [], count: Record<string, number> = {};
  const evidence = (id: string, at: number, retryAfterSeconds: number | null) => ({ synthetic: true, id, at, appeal: "unfiled",
    assessment: { synthetic: true, reasons: [retryAfterSeconds === null ? "mass-mention" : "room-raid"], retryAfterSeconds } }) as const;
  let taken = 0;
  for (let step = 0; taken < length; step++) {
    assert.ok(step < length * 20, "the journal must take enough of the proposed records");
    const id = "step-" + step, at = f.now + step, name = pick(["post", "post", "post", "post", "held", "denied", "hide", "hide", "hide", "remove",
      "restrict", "reversal", "appeal", "appeal", "appeal", "upheld", "overturned", "overturned", "abuse-appeal"] as const)!;
    const target = pick(posts), action = pick(actions), projectId = pick(projects)!, reason = "synthetic reason";
    let record: CommunityRecord;
    if (name === "post" || name === "held") {
      const base = post(id, projectId, pick(authors)!, at) as Extract<CommunityRecord, { kind: "post" }>;
      record = { ...base, abuseAccount: { synthetic: true, createdAt: null }, ...(name === "held" ? { abuse: evidence(id, at, null) } : {}) };
    } else if (name === "denied") record = { id, kind: "abuse-denied", projectId, actorId: pick(authors)!, abuse: evidence(id, at, 60) };
    else if (name === "hide" || name === "remove" || name === "restrict") {
      // One time in ten the project is a random one, and the journal refuses an action on a post of another project.
      const common = { id, projectId: roll(10) ? target?.projectId ?? projectId : projectId, actorId: bark.principalId, role: "bark-moderator",
        ground: "spam", reason, createdAt: at } as const;
      record = { id, kind: "moderation", action: name === "restrict"
        ? { ...common, action: name, target: { kind: "participant", principalId: pick(authors)! } }
        : { ...common, action: name, target: { kind: "post", postId: target?.id ?? "none" } } };
    } else if (name === "reversal") record = reverse(id, action?.id ?? "none", at);
    else if (name === "appeal") {
      const of = action?.target, appellantId = of?.kind === "participant" ? of.principalId : posts.find(item => item.id === of?.postId)?.authorId;
      record = { id, kind: "appeal", appeal: { id, actionId: action?.id ?? "none", appellantId: appellantId ?? "none", reason, createdAt: at } };
    } else if (name === "abuse-appeal") {
      const actionId = pick(held) ?? "none", appellantId = posts.find(item => item.id === actionId)?.authorId ?? "none";
      record = { id, kind: "abuse-appeal", synthetic: true, appeal: { id, actionId, appellantId, reason, createdAt: at } };
    } else record = { id, kind: "appeal-decision", appealId: pick(appeals) ?? "none",
      decision: { reviewerId: "synthetic-reviewer", outcome: name, reason, createdAt: at } };
    try { w.add(record); } catch { count.refused = (count.refused ?? 0) + 1; continue; }
    if (record.kind === "post") { posts.push(record.post); if (record.abuse) held.push(id); }
    if (record.kind === "moderation") actions.push(record.action);
    if (record.kind === "appeal") appeals.push(id);
    count[name] = (count[name] ?? 0) + 1;
    every(++taken);
  }
  return count;
}

/** One page as text, so that the order of the keys counts too. */
const written = (feed: Feed, ...of: Parameters<Feed>): string => JSON.stringify(feed(...of));
/** All pages from the first one to the last one. Each must equal the page of the reference. */
function follow(w: World, viewer: CommunityIdentity, projectId: string, limit?: number): ReturnType<Feed>[] {
  const pages: ReturnType<Feed>[] = [];
  for (let cursor: string | undefined; ;) {
    const page = w.feed(viewer, projectId, { limit, cursor });
    assert.deepEqual(page, w.before(viewer, projectId, { limit, cursor }));
    assert.equal(JSON.stringify(page), written(w.before, viewer, projectId, { limit, cursor }));
    pages.push(page);
    if (page.nextCursor === undefined) return pages;
    cursor = page.nextCursor;
  }
}
/** Runs a call, counts the hashes that it starts and names the posts that it looks up. */
function opened<T>(call: () => T): { readonly value: T; readonly hashes: number; readonly posts: string[] } {
  const { createHash } = crypto, { get } = Map.prototype, posts: string[] = [];
  let hashes = 0;
  crypto.createHash = ((...args: Parameters<typeof createHash>) => { hashes++; return createHash(...args); }) as typeof createHash;
  syncBuiltinESMExports();
  Map.prototype.get = function (this: Map<unknown, unknown>, key: unknown) {
    const value: unknown = get.call(this, key);
    if (typeof value === "object" && value !== null && Object.hasOwn(value, "authorId")) posts.push(String(key));
    return value;
  };
  try { return { value: call(), hashes, posts }; }
  finally {
    Map.prototype.get = get;
    crypto.createHash = createHash;
    syncBuiltinESMExports();
  }
}

for (const seed of [0x5eed, 0xb79]) {
  test("every page equals the feed that read all records, for seed " + seed, () => {
    const w = world(), old: [CommunityIdentity, string, string][] = [];
    let compared = 0;
    const count = grow(w, seed, 600, taken => {
      if (taken % 60) return;
      // While the journal grows, and with the cursors of earlier pages. Their events may be gone by now.
      for (const viewer of viewers) {
        for (const projectId of projects) {
          const { nextCursor } = w.feed(viewer, projectId, { limit: 3 });
          assert.equal(written(w.feed, viewer, projectId, { limit: 3 }), written(w.before, viewer, projectId, { limit: 3 }));
          if (nextCursor) old.push([viewer, projectId, nextCursor]);
        }
      }
      for (const [viewer, projectId, cursor] of old) {
        assert.equal(written(w.feed, viewer, projectId, { limit: 7, cursor }), written(w.before, viewer, projectId, { limit: 7, cursor }));
        compared++;
      }
    });
    const kinds = { post: 100, held: 20, denied: 20, hide: 40, remove: 10, restrict: 15, reversal: 10, appeal: 25, upheld: 3, overturned: 6, "abuse-appeal": 8 };
    for (const [kind, least] of Object.entries(kinds)) assert.ok((count[kind] ?? 0) >= least, kind + " was taken " + count[kind] + " times");
    assert.ok(count.refused! >= 50 && compared >= 500, `${count.refused} refused, ${compared} compared`);
    // Without `since` nothing is kept, so this port gives what a replay of the whole journal gives.
    const { journal } = w, whole: Journal = { append: record => journal.append(record), get: id => journal.get(id), all: () => journal.all() };
    const fresh = new CommunityQueries(whole, w.preferences);
    const shown = viewers.map(() => 0);
    for (const projectId of projects) {
      for (const [n, viewer] of viewers.entries()) {
        const [one, seven, fifty] = [1, 7, 50].map(limit => follow(w, viewer, projectId, limit).flatMap(page => page.items));
        assert.deepEqual(one, seven);
        assert.deepEqual(one, fifty);
        assert.deepEqual(fresh.feed(viewer, projectId, { limit: 200 }).items, one!.slice(0, 200));
        assert.ok(one!.length > 20, projectId + " has enough events for several pages");
        shown[n]! += one!.length;
      }
    }
    assert.ok(shown[0]! > shown[1]! && shown[1]! > shown[2]!, "each viewer sees another feed: " + shown);
  });
}

test("a cursor whose event is gone starts at the newest event, and works again when the event is back", () => {
  const w = world();
  for (let n = 1; n <= 9; n++) w.add(post("post-" + n, f.project, authors[n % 2]));
  const first = w.feed(plain, f.project, { limit: 3 }), { nextCursor: cursor } = first;
  assert.deepEqual(first.items.map(event => event.sequence), [9, 8, 7]);
  const second = () => {
    const page = w.feed(plain, f.project, { limit: 3, cursor });
    assert.deepEqual(page, w.before(plain, f.project, { limit: 3, cursor }));
    return page.items.map(event => event.sequence);
  };
  assert.deepEqual(second(), [6, 5, 4]);
  w.add(hide("hide-7", "post-7"));
  assert.deepEqual(second(), [10, 9, 8], "the hide is the newest event, and post 7 still has its number");
  // Two actions hide the post now. Only the end of both brings it back.
  w.add(hide("hide-7-again", "post-7"));
  w.add(reverse("reverse-7", "hide-7"));
  assert.deepEqual(second(), [12, 11, 10]);
  w.add(reverse("reverse-7-again", "hide-7-again"));
  assert.deepEqual(second(), [6, 5, 4]);
  // A viewer who mutes the author loses the position in the same way, and only that viewer.
  w.preferences.set(plain, authors[1], "mute", true);
  assert.deepEqual(second(), [13, 12, 11]);
  w.preferences.set(plain, authors[1], "mute", false);
  assert.deepEqual(second(), [6, 5, 4]);
});

test("an unknown or malformed cursor and any limit get the answer they got before", () => {
  const w = world();
  for (let n = 0; n < 60; n++) w.add(post("post-" + n, n % 4 ? f.project : f.otherProject, authors[n % 4]));
  const own = w.feed(plain, f.project, { limit: 2 }), other = w.feed(plain, f.otherProject, { limit: 2 }), newest = own.items[0]!.sequence;
  const oldest = follow(w, plain, f.project).at(-1)!.items.at(-1)!;
  const cursors: readonly unknown[] = [undefined, null, 7, {}, [own.nextCursor], "", "not a cursor", "x".repeat(5_000), own.nextCursor + "=", other.nextCursor,
    encodeCursor("community-event-" + "0".repeat(64)), encodeCursor("post-1"), encodeCursor("__proto__"), encodeCursor(own.items[1]!.id, "other list")];
  for (const [n, cursor] of cursors.entries()) {
    const options = { limit: 2, cursor } as PageOptions, page = w.feed(plain, f.project, options);
    assert.deepEqual(page, w.before(plain, f.project, options), "cursor " + n);
    assert.equal(page.items[0]!.sequence, newest, "cursor " + n);
  }
  assert.deepEqual(w.feed(plain, f.project, { cursor: encodeCursor(oldest.id) }), { items: [] }, "nothing follows the oldest event");
  for (const limit of [undefined, null, "3", NaN, Infinity, -1, 0, 0.5, 2.9, 44, 45, 46, 200, 1e9]) {
    for (const cursor of [undefined, own.nextCursor]) {
      const options = { limit, cursor } as PageOptions;
      assert.equal(written(w.feed, plain, f.project, options), written(w.before, plain, f.project, options), "limit " + limit);
    }
  }
  assert.deepEqual(w.feed(plain, "synthetic-unknown-project"), { items: [] });
});

test("after a failed write, the next feed equals the feed of a fresh service", () => {
  for (const landed of [true, false]) {
    for (const write of [post("unsure"), hide("unsure", "post-1"), reverse("unsure", "hide-2")]) {
      const w = world(), { append } = w.journal;
      for (let n = 0; n < 5; n++) w.add(post("post-" + n));
      w.add(hide("hide-2", "post-2"));
      const earlier = w.feed(plain, f.project).items;
      w.journal.append = record => { if (landed) append.call(w.journal, record); throw new Error("synthetic disk failure"); };
      assert.throws(() => w.add(write), /synthetic disk failure/);
      w.journal.append = append;
      const label = write.kind + (landed ? " landed" : " lost"), fresh = new InMemoryCommunityRepository<CommunityRecord>(iso);
      for (const record of w.journal.all()) fresh.append(record);
      const { items } = w.feed(plain, f.project);
      assert.deepEqual(items, new CommunityQueries(fresh, w.preferences).feed(plain, f.project).items, label);
      assert.deepEqual(items, w.before(plain, f.project).items, label);
      assert.equal(items[0]!.sequence, earlier[0]!.sequence + (landed ? 1 : 0), label + ": the journal decides, and nothing counts twice");
      if (!landed) { w.add(write); assert.equal(w.feed(plain, f.project).items[0]!.sequence, earlier[0]!.sequence + 1, label); }
      else assert.throws(() => w.add(write), /Duplicate journal record/, label);
    }
  }
});

test("while publication is not approved, the page is empty and no post is opened", () => {
  const w = world();
  for (let n = 0; n < 5; n++) w.add(post("post-" + n));
  const read = () => w.feed(plain, f.project, { limit: 2 }), allowed = opened(read), { env } = process;
  assert.equal(allowed.value.items.length, 2);
  assert.deepEqual(allowed.posts, ["post-4", "post-3", "post-2"], "the count sees what a page opens");
  try {
    // Without any settings there is no active profile, so publication is not approved.
    process.env = {};
    assert.equal(reconCompliance("publication").state, "deny");
    for (const options of [{}, { limit: 2, cursor: allowed.value.nextCursor }]) {
      const denied = opened(() => w.feed(plain, f.project, options));
      assert.deepEqual(denied, { value: { items: [] }, hashes: 0, posts: [] });
      assert.deepEqual(denied.value, w.before(plain, f.project, options));
    }
    assert.throws(() => w.feed({ ...plain, credential: { id: "synthetic-credential", scopes: [] } }, f.project), /read scope required/);
  } finally { process.env = env; }
  assert.deepEqual(read(), allowed.value);
});

test("the kept changes are handed out as functions and frozen values", () => {
  const w = world();
  w.add(post("shown"));
  w.add(post("elsewhere", f.otherProject));
  w.add(post("hidden"));
  w.add(hide("hide", "hidden"));
  w.add({ ...post("held"), abuseAccount: { synthetic: true, createdAt: null }, abuse: { synthetic: true, id: "held", at: f.now, appeal: "unfiled",
    assessment: { synthetic: true, reasons: ["mass-mention"], retryAfterSeconds: null } } } as CommunityRecord);
  const feed = projectFeed(w.journal, f.project);
  for (const [name, part] of Object.entries(feed)) assert.equal(typeof part, "function", name);
  assert.equal(feed.size(), 3);
  assert.deepEqual([1, 2, 3].map(n => feed.change(n)?.postId), ["shown", "hidden", null]);
  for (const n of [-1, 0, 0.5, 4, NaN]) assert.equal(feed.change(n), undefined);
  const change = feed.change(1)!, text = JSON.stringify(change);
  assert.equal(feed.find(change.id), change);
  assert.ok(Object.isFrozen(change) && Object.isFrozen(feed.visiblePost("shown")));
  assert.ok(!Reflect.set(change, "postId", "hidden") && JSON.stringify(change) === text);
  assert.ok(!JSON.stringify(feed.change(3)).includes("hidden"), "a change of visibility names no post");
  for (const id of ["hidden", "held", "elsewhere", "none"]) assert.equal(feed.visiblePost(id), undefined, id);
  const elsewhere = projectFeed(w.journal, f.otherProject).change(1)!;
  assert.equal(feed.find(elsewhere.id), undefined, "an id of another project is not found");
});

// 20,000 records over 20 projects, for the two tests of what a page costs. One post in ten is hidden.
const large = (() => {
  let made: World | undefined;
  return () => {
    if (made) return made;
    const w = made = world(), name = (n: number) => "synthetic-project-" + n % 20;
    for (let n = 0; n < 20_000; n++) {
      w.journal.append(n % 200 < 20 && n >= 200 ? hide("hide-" + n, "post-" + (n - 100), name(n)) : post("post-" + n, name(n), authors[n % 3]));
    }
    return w;
  };
})();

test("a page opens only its own posts and works out no id again", () => {
  const w = large(), project = "synthetic-project-7";
  w.feed(plain, project);
  let cursor: string | undefined;
  for (let n = 0; n < 5; n++) {
    const { value, hashes, posts } = opened(() => w.feed(plain, project, { limit: 50, cursor }));
    assert.deepEqual(value, w.before(plain, project, { limit: 50, cursor }));
    assert.equal(value.items.length, 50);
    assert.equal(hashes, 0, "an id is worked out only once, when its record is taken in");
    // The page, the event behind it, the event of the cursor, and the hidden posts in between.
    assert.ok(posts.length >= 40 && posts.length <= 60, "page " + n + " opened " + posts.length + " posts");
    cursor = value.nextCursor;
  }
  // One new record costs one id, whatever is already there.
  w.journal.append(post("newest", project));
  const { value, hashes } = opened(() => w.feed(plain, project, { limit: 1 }));
  assert.equal(hashes, 1);
  assert.equal(value.items[0]!.kind, "community-post");
  assert.deepEqual(value, w.before(plain, project, { limit: 1 }));
});

test("with 20,000 records in 20 projects, a page of one project takes less than 3 ms", t => {
  const w = large(), project = "synthetic-project-3", page = w.before(plain, project, { limit: 50 }), rounds: string[] = [];
  /** Another process can only add to the time on the clock, and another thread only to the CPU time. */
  const cost = (call: () => void): number => {
    const cpu = process.cpuUsage(), start = process.hrtime.bigint();
    call();
    const clock = Number(process.hrtime.bigint() - start) / 1e6, { user, system } = process.cpuUsage(cpu);
    return Math.min(clock, (user + system) / 1e3);
  };
  const p99 = (costs: readonly number[]): number => [...costs].sort((a, b) => a - b)[Math.ceil(costs.length * 0.99) - 1]!;
  assert.deepEqual(w.feed(plain, project, { limit: 50 }), page);
  // Something else on the machine can slow down one round. Work of the feed slows down all of them.
  let within = false;
  for (let round = 0; round < 4 && !within; round++) {
    const costs: number[] = [], copies: number[] = [];
    for (let n = 0; n < 300; n++) {
      costs.push(cost(() => w.feed(plain, project, { limit: 50 })));
      copies.push(cost(() => structuredClone(page)));
    }
    // A slow machine gets more time, but only as much as copies of the same page show that it needs.
    const spent = p99(costs), allowed = Math.max(3, 4 * p99(copies));
    within = spent < allowed;
    rounds.push(`${spent.toFixed(3)} of ${allowed.toFixed(3)}`);
  }
  t.diagnostic("p99 in ms per page: " + rounds.join(", "));
  assert.ok(within, "99 of 100 pages must stay within the budget: " + rounds.join(", "));
});
