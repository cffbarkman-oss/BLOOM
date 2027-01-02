/** Synthetic data only. A profile or asset feed walks its own list of posts. A publish or
 * edit asks one moderation view about the whole of its thread. These tests count what a call
 * looks up. They also compare the pages with a plain scan of the raw journal records. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { encodeCursor } from "@bark/api";
import { InMemoryCommunityRepository, type CommunityRepository, type JournalRecord } from "../src/repository.js";
import type { ModerationAuditEntry, WorkspaceAction } from "../src/moderation-workspace.js";
import { SocialBackend } from "../src/social-backend.js";
import { SocialDeniedError, SocialService, socialFeedScope } from "../src/social.js";
import type { SocialModerationRecord } from "../src/social-moderation.js";
import type { Post, SocialFeedKind, SocialLink, SocialRecord, SocialTarget, SocialVisibility, Visibility } from "../src/social-types.js";
import type { CommunityIdentity } from "../src/types.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const iso = () => new Date(f.now * 1000).toISOString();
const [author, second, viewer, busy] = ["author", "second", "viewer", "busy"].map(name => f.actor("synthetic-" + name)) as
  [CommunityIdentity, CommunityIdentity, CommunityIdentity, CommunityIdentity];
const people = [author, second, viewer, busy];
const moderator = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const reporter = f.actor("synthetic-reporter");
const reviewers = { isAssigned: () => true };
const slaSeconds = { low: 1000, medium: 100, high: 10 };
const why = "synthetic review", phrase = "synthetic repeated phrase";
const asset = (id: string): SocialLink => ({ kind: "asset", id });
const thread = asset("synthetic-thread");
/** Horizon of the abuse check: 60 synthetic seconds. */
const abuse = { synthetic: true, windowSeconds: 60, duplicateWindowSeconds: 60, massMentionMin: 3, addressEdgeLength: 5, shortenerHosts: ["short.example.test"],
  protectedHosts: ["trusted.example.test"], roomMax: 10, newAccountSeconds: 120, newAccountMax: 4, slowModeSeconds: 2 } as const;

function provision(service: SocialService, who: readonly CommunityIdentity[] = [...people, reporter]): void {
  for (const [i, person] of who.entries()) {
    service.upsertProfile(person, { handle: "synthetic_" + i, displayName: "Synthetic", bio: "", privacy: { visibility: "public" } });
  }
}
function publish(service: SocialService, by: CommunityIdentity, text: string, link: SocialLink = thread, visibility: Visibility = "public"): Post {
  return service.publish(by, { kind: "ruff", text, link, visibility });
}
function backend(clock: () => number = () => f.now): SocialBackend {
  const made = SocialBackend.memory(clock, { abuse, reviewers, workspace: { synthetic: true, slaSeconds, reviewers } });
  provision(made.service);
  return made;
}
/** The journal behind a service of the composition, for counting and for damage. */
function journal<T extends JournalRecord>(service: unknown): CommunityRepository<T> {
  return (service as { repository: CommunityRepository<T> }).repository;
}
const ids = (posts: readonly { readonly id: string }[]) => posts.map(post => post.id);
const postTarget = (id: string) => ({ kind: "post", id }) as const;
const profileTarget = (person: CommunityIdentity) => ({ kind: "profile", id: person.principalId }) as const;
const cursorOf = (who: CommunityIdentity, kind: SocialFeedKind, targetId: string | undefined, id: string) =>
  encodeCursor(id, socialFeedScope(who.principalId, kind, targetId));
const isHeld = (service: SocialService, by: CommunityIdentity, id: string) => service.ownAbuseHolds(by).some(hold => hold.postId === id);

/** Runs a call and notes the posts it looks up in any map, in order, and how often it lists
 * a map of posts from end to end. It asks nothing about how the service stores them. */
function watch<T>(posts: readonly string[], run: () => T): { readonly result: T; readonly opened: string[]; readonly listed: number } {
  const known = new Set<unknown>(posts), opened = new Set<string>(), methods = ["get", "keys", "values", "entries", "forEach", Symbol.iterator];
  const saved = methods.map(name => [name, Object.getOwnPropertyDescriptor(Map.prototype, name)!] as const);
  let listed = 0;
  for (const [name, descriptor] of saved) {
    const original = descriptor.value as (...args: unknown[]) => unknown;
    Object.defineProperty(Map.prototype, name, { ...descriptor, value(this: Map<unknown, unknown>, ...args: unknown[]) {
      if (name === "get") { if (known.has(args[0])) opened.add(args[0] as string); }
      else if (this.has(posts[0])) listed++;
      return Reflect.apply(original, this, args);
    } });
  }
  try { return { result: run(), opened: [...opened], listed }; }
  finally { for (const [name, descriptor] of saved) Object.defineProperty(Map.prototype, name, descriptor); }
}

test("a sparse profile or token feed opens only its own posts, and no feed lists all posts", () => {
  const service = SocialService.memory(() => f.now);
  provision(service);
  service.follow(viewer, busy.principalId, true);
  const quiet = asset("synthetic-quiet"), all: string[] = [], own: string[] = [];
  for (let i = 0; i < 90; i++) {
    const sparse = i % 40 === 5; // posts 5, 45 and 85
    all.push(publish(service, sparse ? author : busy, "synthetic " + i, sparse ? quiet : thread).id);
    if (sparse) own.push(all.at(-1)!);
  }
  service.feed(viewer, "home"); // takes in the last record, so the counted calls only read
  const newest = [...own].reverse(), last = newest.at(-1)!;
  const read = (kind: SocialFeedKind, targetId?: string, options = {}) => watch(all, () => service.feed(viewer, kind, targetId, options));
  for (const [kind, targetId] of [["profile", author.principalId], ["asset", quiet.id]] as const) {
    const whole = read(kind, targetId);
    assert.deepEqual(ids(whole.result.items), newest, kind);
    assert.deepEqual([whole.opened, whole.listed], [newest, 0], kind);
    const first = read(kind, targetId, { limit: 1 });
    assert.deepEqual([ids(first.result.items), first.opened, first.listed], [[newest[0]], newest.slice(0, 2), 0], kind);
    const rest = read(kind, targetId, { cursor: first.result.nextCursor });
    assert.deepEqual([ids(rest.result.items), rest.opened, rest.listed], [newest.slice(1), newest, 0], kind);
    const end = read(kind, targetId, { cursor: cursorOf(viewer, kind, targetId, last) });
    assert.deepEqual([end.result, end.opened, end.listed], [{ items: [] }, [last], 0], kind);
  }
  // An empty list is known without opening any post.
  for (const [kind, targetId] of [["profile", second.principalId], ["profile", "synthetic-nobody"], ["asset", "synthetic-unused"]] as const) {
    assert.deepEqual(read(kind, targetId), { result: { items: [] }, opened: [], listed: 0 });
  }
  // A page deep in the home feed starts at its cursor and stops one post behind the page.
  const from = 30, home = read("home", undefined, { limit: 4, cursor: cursorOf(viewer, "home", undefined, all[from]!) });
  assert.deepEqual([home.opened, home.listed], [all.slice(from - 5, from + 1).reverse(), 0]);
  assert.deepEqual(ids(home.result.items), all.slice(from - 4, from).reverse());
});

test("a publish opens only the posts of its own thread for the abuse check", () => {
  const service = SocialService.memory(() => f.now, { abuse });
  provision(service);
  const all: string[] = [], own: string[] = [];
  for (let i = 0; i < 40; i++) {
    all.push(publish(service, busy, "synthetic " + i, i % 13 === 0 ? thread : asset("synthetic-busy")).id);
    if (i % 13 === 0) own.push(all.at(-1)!);
  }
  const { opened } = watch(all, () => publish(service, author, "synthetic other"));
  assert.deepEqual(opened, [...own].reverse());
});

test("pages match a plain scan of the raw records when an author, an asset and a project share an id", () => {
  const names = ["synthetic-same-0", "synthetic-same-1", "synthetic-same-2"], actors = names.map(name => f.actor(name));
  const count = { pages: 0, shown: 0, resumed: 0, left: 0, restarted: 0, edits: 0 };
  for (const seed of [1, 2]) {
    let x = seed * 7919;
    const random = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 12) % n; };
    const pick = <T>(rows: readonly T[]): T => rows[random(rows.length)]!;
    const repo = new InMemoryCommunityRepository<SocialRecord>(iso);
    const plain: CommunityRepository<SocialRecord> = { all: () => repo.all(), get: id => repo.get(id), append: record => repo.append(record) };
    const hidden = new Set<string>(), moderation = { isHidden: (target: SocialTarget) => target.kind === "post" && hidden.has(target.id) };
    // Two services share the journal and add each other's records. The third replays it on every call.
    const services = [repo, repo, plain].map(port => new SocialService(port, () => f.now, { moderation }));
    provision(services[0]!, actors);
    const posts: string[] = [];
    const open = (post: Post, who: string) => post.visibility === "public" || post.authorId === who;
    /** The journal order: a post stands where it was first published. It shows its last revision.
     * A page goes on behind the post of its cursor if one revision of it was open to this reader. */
    const scan = (who: string, kind: SocialFeedKind, targetId: string, after?: string) => {
      const revisions = repo.all().flatMap(record => record.kind === "post" ? [record.post] : []);
      const list = [...new Map(revisions.map(post => [post.id, post])).values()].reverse()
        .filter(post => kind === "profile" ? post.authorId === targetId : post.link.kind === "asset" && post.link.id === targetId);
      const resumes = list.some(post => post.id === after) && revisions.some(post => post.id === after && open(post, who));
      return { resumes, rest: list.slice(resumes ? list.findIndex(post => post.id === after) + 1 : 0)
        .filter(post => !hidden.has(post.id) && open(post, who)) };
    };
    for (let step = 0; step < 40; step++) {
      const service = pick(services), move = step < 6 ? 0 : random(8);
      if (move < 5) posts.push(publish(service, pick(actors), "synthetic " + step, { kind: pick(["asset", "project"]), id: pick(names) }, pick(["public", "public", "private"])).id);
      else if (move < 7) {
        const id = pick(posts), owner = actors.find(actor => actor.principalId === service.ownerOf(postTarget(id)))!;
        service.edit(owner, id, { text: "synthetic edit " + step, visibility: pick(["public", "private"]) });
        count.edits++;
      } else { const id = pick(posts); if (!hidden.delete(id)) hidden.add(id); }
      for (const who of actors) for (const kind of ["profile", "asset"] as const) for (const targetId of names) {
        const all = scan(who.principalId, kind, targetId).rest, limit = pick([1, 2, 3, 50]);
        for (const after of [undefined, pick(posts), ...(all.length ? [pick(all).id] : [])]) {
          const cursor = after === undefined ? undefined : cursorOf(who, kind, targetId, after);
          const { resumes, rest } = scan(who.principalId, kind, targetId, after), items = rest.slice(0, limit);
          const expected = rest.length > limit ? { items, nextCursor: cursorOf(who, kind, targetId, items.at(-1)!.id) } : { items };
          for (const [i, reader] of services.entries()) {
            if (reader === services[2] && step % 8 !== 7) continue; // a full replay for each page is slow
            const options = Object.freeze({ limit, ...(cursor === undefined ? {} : { cursor }) });
            assert.deepEqual(reader.feed(who, kind, targetId, options), expected, `seed ${seed} step ${step} service ${i}: ${kind} ${targetId} after ${after}`);
          }
          count.pages++; count.shown += expected.items.length;
          if (after !== undefined) count[!resumes ? "restarted" : all.some(post => post.id === after) ? "resumed" : "left"]++;
        }
      }
    }
  }
  assert.ok(count.pages > 3000 && count.shown > 2000 && count.resumed > 1000 && count.left > 20 && count.restarted > 1000 && count.edits > 10,
    JSON.stringify(count));
});

test("posts, edits and hides between two pages neither repeat nor skip a post", () => {
  const hidden = new Set<string>();
  const service = SocialService.memory(() => f.now, { moderation: { isHidden: target => hidden.has(target.id) } });
  provision(service);
  const posts = ids(Array.from({ length: 7 }, (_, i) => publish(service, author, "synthetic " + i))).reverse();
  for (const [kind, targetId] of [["asset", thread.id], ["profile", author.principalId]] as const) {
    const first = service.feed(viewer, kind, targetId, { limit: 2 });
    publish(service, author, "synthetic newer");
    publish(service, busy, "synthetic elsewhere", asset("synthetic-other"));
    service.edit(author, posts[4]!, { text: "synthetic edit" });
    hidden.add(posts[3]!);
    const next = service.feed(viewer, kind, targetId, { limit: 3, cursor: first.nextCursor });
    const from = posts.indexOf(first.items.at(-1)!.id);
    assert.ok(from >= 0);
    assert.deepEqual(ids(next.items), posts.slice(from + 1).filter(id => !hidden.has(id)).slice(0, 3), kind);
    assert.equal(next.items.find(post => post.id === posts[4])?.revision, service.currentPost(posts[4]!)?.revision);
    hidden.clear();
  }
});

test("a publish and an edit each read every moderation journal once, however long the thread is", t => {
  const b = backend();
  const reads = [b.moderation, b.workspace].map(service => t.mock.method(journal(service), "all"));
  const counted = (run: () => unknown) => {
    for (const read of reads) read.mock.resetCalls();
    run();
    return reads.map(read => read.mock.callCount());
  };
  for (const length of [2, 12]) {
    while (journal<SocialRecord>(b.service).all().filter(record => record.kind === "post").length < length) {
      publish(b.service, [author, second, busy][journal<SocialRecord>(b.service).all().length % 3]!, "synthetic " + journal<SocialRecord>(b.service).all().length);
    }
    let post: Post | undefined;
    // The posting restriction is one more read of the workspace: a write still asks that live.
    assert.deepEqual(counted(() => { post = publish(b.service, viewer, "synthetic new " + length); }), [1, 2], `publish after ${length}`);
    assert.deepEqual(counted(() => b.service.edit(viewer, post!.id, { text: "synthetic edit " + length })), [1, 2], `edit after ${length}`);
  }
});

test("the view holds back a repeated post exactly when the live answers do", () => {
  const hide = (b: SocialBackend, target: SocialTarget) =>
    b.moderation.moderate(moderator, { id: "synthetic-hide", target, action: "hide", ground: "spam", reason: why });
  const act = (b: SocialBackend, target: SocialTarget, action: WorkspaceAction) => {
    b.workspace!.report(reporter, { id: "synthetic-case", target, reasonCode: "spam", policyArea: "community", severity: "low", evidenceRefs: [] });
    b.workspace!.decide(moderator, { id: "synthetic-decision", reportId: "synthetic-case", action, reason: why });
  };
  const cases: readonly { name: string; held: boolean; change(b: SocialBackend, first: Post, tick: (by: number) => void): unknown }[] = [
    { name: "visible", held: true, change: () => undefined },
    { name: "post hidden", held: false, change: (b, first) => hide(b, postTarget(first.id)) },
    { name: "author hidden", held: false, change: b => hide(b, profileTarget(author)) },
    { name: "hide reversed", held: true, change: (b, first) => { hide(b, postTarget(first.id)); b.moderation.reverse(moderator, "synthetic-reversal", "synthetic-hide", why); } },
    { name: "post hidden by the workspace", held: false, change: (b, first) => act(b, postTarget(first.id), "hide") },
    { name: "author hidden by the workspace", held: false, change: b => act(b, profileTarget(author), "hide") },
    { name: "removed from listings only", held: true, change: (b, first) => act(b, postTarget(first.id), "remove-from-listing") },
    { name: "labelled only", held: true, change: (b, first) => act(b, postTarget(first.id), "label") },
    { name: "withdrawn", held: false, change: (b, first) => b.service.edit(author, first.id, { text: phrase, visibility: "private" }) },
    { name: "edited away", held: false, change: (b, first) => b.service.edit(author, first.id, { text: "synthetic edit" }) },
    { name: "author blocked", held: false, change: b => b.service.preference(viewer, author.principalId, "block", true) },
    { name: "author muted", held: false, change: b => b.service.preference(viewer, author.principalId, "mute", true) },
    { name: "in the last second of the window", held: true, change: (_b, _first, tick) => tick(59) },
    { name: "past the window", held: false, change: (_b, _first, tick) => tick(60) },
    { name: "old, but edited lately", held: true, change: (b, first, tick) => { tick(60); b.service.edit(author, first.id, { text: phrase }); } },
  ];
  for (const c of cases) for (const live of [false, true]) {
    let now = f.now;
    const b = backend(() => now), first = publish(b.service, author, phrase);
    publish(b.service, second, "synthetic between");
    c.change(b, first, by => { now += by; });
    const port = (b.service as unknown as { moderation: SocialVisibility }).moderation;
    const service = live ? new SocialService(journal(b.service), () => now, { abuse, moderation: { isHidden: target => port.isHidden(target) } }) : b.service;
    const where = `${c.name}, ${live ? "live" : "view"}`;
    assert.equal(isHeld(service, viewer, publish(service, viewer, phrase).id), c.held, where);
    // An edit runs the same check, and never compares the post with its own earlier text.
    const own = publish(service, viewer, "synthetic own", asset("synthetic-elsewhere"));
    service.edit(viewer, own.id, { text: "synthetic own" });
    assert.equal(isHeld(service, viewer, own.id), false, where);
  }
});

test("one view is asked about a thread oldest first, and only about recent posts by people who are not excluded", () => {
  let now = f.now, views = 0, asked: string[] = [];
  const repo = new InMemoryCommunityRepository<SocialRecord>(iso), setup = new SocialService(repo, () => now, { abuse });
  provision(setup);
  const [edited, old] = [publish(setup, author, "synthetic a"), publish(setup, author, "synthetic b")];
  now += 60;
  const [mine, excluded, newer] = [publish(setup, viewer, "synthetic c"), publish(setup, busy, "synthetic d"), publish(setup, second, "synthetic e")];
  publish(setup, second, "synthetic f", asset("synthetic-elsewhere"));
  publish(setup, second, "synthetic g", { kind: "project", id: thread.id });
  setup.edit(author, edited.id, { text: "synthetic h" });
  setup.preference(viewer, busy.principalId, "block", true);
  const held = publish(setup, second, "synthetic c");
  assert.ok(isHeld(setup, second, held.id));

  const answers: SocialVisibility = { isHidden: target => { asked.push(target.id); return false; } };
  const live = (): never => { throw new Error("synthetic live question"); };
  const viewed: SocialVisibility = { isHidden: live, view: () => { views++; return answers; } };
  const expected = [author.principalId, edited.id, viewer.principalId, mine.id, second.principalId, newer.id];
  for (const [name, moderation] of [["view", viewed], ["live", answers]] as const) {
    const service = new SocialService(repo, () => now, { abuse, moderation });
    asked = []; views = 0;
    const post = publish(service, viewer, "synthetic new " + name, asset("synthetic-quiet-" + name));
    assert.deepEqual([asked, views], [[], 0], `${name}: a thread without recent posts raises no question`);
    service.edit(viewer, mine.id, { text: "synthetic edit " + name });
    assert.deepEqual([asked, views], [expected.filter(id => id !== viewer.principalId && id !== mine.id), name === "view" ? 1 : 0], `${name}: edit`);
    asked = []; views = 0;
    service.edit(viewer, post.id, { text: "synthetic edit" });
    assert.deepEqual([asked, views], [[], 0], `${name}: its own post alone`);
  }
  asked = []; views = 0;
  publish(new SocialService(repo, () => now, { abuse, moderation: viewed }), viewer, "synthetic last");
  assert.deepEqual([asked, views], [expected, 1]);
  assert.equal(asked.includes(old.id) || asked.includes(excluded.id) || asked.includes(held.id), false);

  // Without the abuse check there is nothing to ask about a thread.
  const unguarded = SocialService.memory(() => now, { moderation: viewed });
  provision(unguarded);
  asked = []; views = 0;
  publish(unguarded, author, phrase); publish(unguarded, second, phrase);
  assert.deepEqual([asked, views], [[], 0]);
});

test("a moderation change during a publish waits for the next one", t => {
  const b = backend(), take = b.moderation.view.bind(b.moderation);
  const first = publish(b.service, author, phrase);
  let wrote = false;
  t.mock.method(b.moderation, "view", (): SocialVisibility => {
    const view = take();
    return { isHidden: target => {
      if (!wrote) {
        wrote = true;
        b.moderation.moderate(moderator, { id: "synthetic-hide", target: postTarget(first.id), action: "hide", ground: "spam", reason: why });
      }
      return view.isHidden(target);
    } };
  });
  assert.equal(isHeld(b.service, viewer, publish(b.service, viewer, phrase).id), true);
  assert.equal(wrote, true);
  assert.equal(isHeld(b.service, second, publish(b.service, second, phrase).id), false);
});

test("an unreadable or incomplete moderation answer refuses the publish and the edit before anything is written", t => {
  const b = backend();
  publish(b.service, author, phrase);
  const own = publish(b.service, viewer, "synthetic own");
  const length = () => journal<SocialRecord>(b.service).all().length, before = length();
  const writes = (service: SocialService) => [() => publish(service, viewer, phrase), () => service.edit(viewer, own.id, { text: phrase })];
  for (const [part, refusal] of [[b.moderation, /synthetic read failure/], [b.workspace, { name: "ModerationWorkspaceError", code: "unavailable" }]] as const) {
    const all = t.mock.method(journal(part), "all", () => { throw new Error("synthetic read failure"); });
    for (const write of writes(b.service)) assert.throws(write, refusal);
    all.mock.restore();
  }
  // A record that no replay accepts.
  const corrupt = backend();
  publish(corrupt.service, author, phrase);
  journal<SocialModerationRecord>(corrupt.moderation).append({ id: "synthetic-corrupt", kind: "reversal", actionId: "synthetic-unknown",
    reversal: { actorId: moderator.principalId, role: "bark-moderator", reason: why, createdAt: f.now } });
  assert.throws(() => publish(corrupt.service, viewer, phrase), /Active moderation action required/);

  const isHidden = () => false, isRemovedFromListings = () => false, labels = () => [];
  const ports: readonly (readonly [SocialVisibility, RegExp])[] = [
    [{ isHidden, isRemovedFromListings, view: () => ({ isHidden }) }, /view is incomplete/],
    [{ isHidden, labels, view: () => ({ isHidden }) }, /view is incomplete/],
    [{ isHidden, view: () => { throw new Error("synthetic view unavailable"); } }, /view unavailable/],
    [{ isHidden, view: () => ({ isHidden: () => { throw new Error("synthetic answer unavailable"); } }) }, /answer unavailable/],
  ];
  for (const [moderation, refusal] of ports) {
    for (const write of writes(new SocialService(journal(b.service), () => f.now, { abuse, moderation }))) assert.throws(write, refusal);
  }
  // A posting restriction is asked live, and refuses before the thread is looked at.
  let views = 0;
  const restricted = new SocialService(journal(b.service), () => f.now, { abuse, moderation: { isHidden, isPostingRestricted: id => id === viewer.principalId, view: () => { views++; return { isHidden }; } } });
  for (const write of writes(restricted)) assert.throws(write, SocialDeniedError);
  assert.equal(views, 0);
  // A refusal is not an uncertain write: the same service reads and writes again.
  assert.equal(length(), before);
  assert.equal(isHeld(b.service, viewer, publish(b.service, viewer, phrase).id), true);
  assert.equal(length(), before + 1);
});

test("the lists live in memory only: a file journal holds the same records, and a reopened one pages the same", () => {
  const dir = mkdtempSync(join(tmpdir(), "w40-feeds.synthetic."));
  try {
    const path = join(dir, "domain.synthetic.jsonl"), service = SocialService.file(path, () => f.now);
    provision(service);
    const posts = Array.from({ length: 9 }, (_, i) => publish(service, i % 3 ? busy : author, "synthetic " + i, i % 2 ? thread : asset("synthetic-other")));
    service.edit(author, posts[3]!.id, { text: "synthetic edit" });
    const bytes = readFileSync(path);
    const pages = (from: SocialService) => ([["profile", author.principalId], ["asset", thread.id]] as const).map(([kind, targetId]) => {
      const first = from.feed(viewer, kind, targetId, { limit: 2 });
      return [first, from.feed(viewer, kind, targetId, { limit: 2, cursor: first.nextCursor })];
    });
    const [profile, token] = pages(service);
    assert.deepEqual(profile!.flatMap(page => ids(page.items)), [6, 3, 0].map(i => posts[i]!.id));
    assert.deepEqual(token!.flatMap(page => ids(page.items)), [7, 5, 3, 1].map(i => posts[i]!.id));
    const reopened = SocialService.file(path, () => f.now);
    assert.deepEqual(pages(reopened), [profile, token]);
    for (const from of [service, reopened]) assert.deepEqual(from.ownHistory(author, posts[3]!.id).map(post => post.revision), [1, 2]);
    assert.deepEqual(readFileSync(path), bytes);
    const records = journal<SocialRecord>(service).all();
    assert.deepEqual([...new Set(records.map(record => record.kind))], ["profile", "post"]);
    for (const record of records) if (record.kind === "post") assert.deepEqual(Object.keys(record).sort(), ["at", "id", "kind", "original", "post"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
