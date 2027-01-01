/** Synthetic data only. A feed call takes one view of moderation. It walks only as far
 * as its page needs, and builds the page from that view. These tests count the journal
 * reads and the posts asked about, and compare every page with a plain model kept by the
 * test and with listedPost, which asks moderation live. */
import assert from "node:assert/strict";
import test from "node:test";
import { encodeCursor } from "@bark/api";
import { InMemoryCommunityRepository, type CommunityRepository, type JournalRecord } from "../src/repository.js";
import { ModerationWorkspace, type ModerationAuditEntry, type WorkspaceAction } from "../src/moderation-workspace.js";
import { SocialBackend, type SocialBackendOptions } from "../src/social-backend.js";
import { SocialModerationService, type SocialModerationRecord } from "../src/social-moderation.js";
import { SocialInputError, SocialService, socialFeedScope } from "../src/social.js";
import type { Post, SocialFeedKind, SocialRecord, SocialTarget, SocialVisibility, Visibility } from "../src/social-types.js";
import type { CommunityIdentity, ModerationGround } from "../src/types.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const clock = () => f.now, iso = () => new Date(f.now * 1000).toISOString();
const [author, second, viewer, other] = ["author", "second", "viewer", "other"].map(name => f.actor("synthetic-" + name)) as
  [CommunityIdentity, CommunityIdentity, CommunityIdentity, CommunityIdentity];
const people = [author, second, viewer, other];
const moderator = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const reporter = f.actor("synthetic-reporter");
const reviewers = { isAssigned: () => true };
const assets = ["synthetic-asset-0", "synthetic-asset-1"] as const;
const slaSeconds = { low: 1000, medium: 100, high: 10 };
const why = "synthetic review";
const unavailable = { name: "ModerationWorkspaceError", code: "unavailable" };
const postTarget = (id: string) => ({ kind: "post", id }) as const;
const profileTarget = (person: CommunityIdentity) => ({ kind: "profile", id: person.principalId }) as const;

function provision(service: SocialService): void {
  for (const [i, person] of [...people, reporter].entries()) {
    service.upsertProfile(person, { handle: "synthetic_" + i, displayName: "Synthetic", bio: "", privacy: { visibility: "public" } });
  }
}
function publish(service: SocialService, by: CommunityIdentity, text: string, asset: string = assets[0], visibility: Visibility = "public"): Post {
  return service.publish(by, { kind: "ruff", text, link: { kind: "asset", id: asset }, visibility });
}
function backend(options: SocialBackendOptions = {}): SocialBackend {
  const made = SocialBackend.memory(clock, { reviewers, workspace: { synthetic: true, slaSeconds, reviewers }, ...options });
  provision(made.service);
  return made;
}
/** The journal behind a service of the composition, for counting and for damage. */
function journal<T extends JournalRecord>(service: unknown): CommunityRepository<T> {
  return (service as { repository: CommunityRepository<T> }).repository;
}
function hide(b: SocialBackend, id: string, target: SocialTarget): void {
  b.moderation.moderate(moderator, { id, target, action: "hide", ground: "spam", reason: why });
}
function act(workspace: ModerationWorkspace, id: string, target: SocialTarget, action: WorkspaceAction, reasonCode: ModerationGround = "spam"): void {
  workspace.report(reporter, { id, target, reasonCode, policyArea: "community", severity: "low", evidenceRefs: [] });
  workspace.decide(moderator, { id: id + "-decision", reportId: id, action, reason: why });
}
const ids = (posts: readonly { readonly id: string }[]) => posts.map(post => post.id);
const cursorOf = (who: CommunityIdentity, kind: SocialFeedKind, targetId: string | undefined, id: string) =>
  encodeCursor(id, socialFeedScope(who.principalId, kind, targetId));

test("a feed page reads each moderation journal once", t => {
  const b = backend();
  b.service.follow(viewer, author.principalId, true);
  const posts = Array.from({ length: 24 }, (_, i) => publish(b.service, author, "synthetic " + i));
  for (let i = 0; i < 24; i += 4) {
    hide(b, "synthetic-hide-" + i, postTarget(posts[i]!.id));
    act(b.workspace!, "synthetic-label-" + i, postTarget(posts[i + 1]!.id), "label");
    act(b.workspace!, "synthetic-removal-" + i, postTarget(posts[i + 2]!.id), "remove-from-listing");
  }
  const reads = [b.moderation, b.workspace].map(service => t.mock.method(journal(service), "all"));
  const expected = [23, 21, 19, 17, 15, 13, 11, 9, 7, 5, 3, 1].map(i => posts[i]!.id);
  for (const [kind, targetId] of [["asset", assets[0]], ["profile", author.principalId], ["home", undefined]] as const) {
    let cursor: string | undefined;
    const seen: string[] = [];
    for (let pages = 1; ; pages++) {
      for (const read of reads) read.mock.resetCalls();
      const page = b.service.feed(viewer, kind, targetId, { limit: 5, cursor });
      assert.deepEqual(reads.map(read => read.mock.callCount()), [1, 1], `${kind} page ${pages}`);
      for (const post of page.items) assert.equal(post.moderationLabels?.length ?? 0, posts.findIndex(p => p.id === post.id) % 4 === 1 ? 1 : 0);
      seen.push(...ids(page.items));
      cursor = page.nextCursor;
      if (cursor === undefined) { assert.equal(pages, 3); break; }
    }
    assert.deepEqual(seen, expected, kind);
  }
});

test("a page asks about no post past the first one that it leaves for the next page", () => {
  const domain = new InMemoryCommunityRepository<SocialRecord>(iso);
  const setup = new SocialService(domain, clock);
  provision(setup);
  // n[0] is the newest post. n[1] and n[3] are hidden, n[5] is removed from listings.
  const n = ids(Array.from({ length: 12 }, (_, i) => publish(setup, author, "synthetic " + i))).reverse();
  const hidden = new Set([n[1], n[3]]), removed = new Set([n[5]]);
  let asked: string[] = [];
  const answers: SocialVisibility = {
    isHidden: target => { if (target.kind === "post") asked.push(target.id); return hidden.has(target.id); },
    isRemovedFromListings: target => removed.has(target.id),
    labels: () => [],
  };
  const live = (): never => { throw new Error("synthetic live question during a feed call"); };
  let views = 0;
  const viewed: SocialVisibility = { isHidden: live, isRemovedFromListings: live, labels: live, view: () => { views++; return answers; } };
  const at = (i: number) => cursorOf(viewer, "asset", assets[0], n[i]!);
  const cases = [
    { name: "first page", limit: 5, cursor: undefined, shown: [0, 2, 4, 6, 7], asked: [0, 1, 2, 3, 4, 5, 6, 7, 8], next: 7 },
    { name: "from a cursor", limit: 2, cursor: at(7), shown: [8, 9], asked: [8, 9, 10], next: 9 },
    { name: "last page", limit: 2, cursor: at(9), shown: [10, 11], asked: [10, 11], next: undefined },
    { name: "behind the oldest post", limit: 2, cursor: at(11), shown: [], asked: [], next: undefined },
    // No question is asked about the cursor's post. So no answer about it can change a page.
    { name: "a hidden cursor resumes", limit: 1, cursor: at(3), shown: [4], asked: [4, 5, 6], next: 4 },
    { name: "a removed cursor resumes", limit: 1, cursor: at(5), shown: [6], asked: [6, 7], next: 6 },
    { name: "an unknown cursor restarts", limit: 1, cursor: cursorOf(viewer, "asset", assets[0], "synthetic-missing"), shown: [0], asked: [0, 1, 2], next: 0 },
    { name: "a limit below one", limit: 0, cursor: undefined, shown: [0], asked: [0, 1, 2], next: 0 },
  ];
  // The port without views answers live. Its pages are just as short.
  for (const [name, port] of [["view", viewed], ["live", answers]] as const) {
    const service = new SocialService(domain, clock, { moderation: port });
    for (const c of cases) {
      asked = []; views = 0;
      const page = service.feed(viewer, "asset", assets[0], { limit: c.limit, cursor: c.cursor });
      assert.deepEqual(ids(page.items), c.shown.map(i => n[i]), `${name}: ${c.name}`);
      assert.deepEqual(asked, c.asked.map(i => n[i]), `${name}: ${c.name}, posts asked about`);
      assert.equal(page.nextCursor, c.next === undefined ? undefined : at(c.next), `${name}: ${c.name}, next cursor`);
      assert.equal(views, name === "view" ? 1 : 0);
    }
    for (const cursor of ["", "!", cursorOf(other, "asset", assets[0], n[0]!), cursorOf(viewer, "home", undefined, n[0]!)]) {
      assert.throws(() => service.feed(viewer, "asset", assets[0], { cursor }), SocialInputError);
    }
  }
});

test("a page opens no post past the first one that it leaves for the next page, in any feed", () => {
  const domain = new InMemoryCommunityRepository<SocialRecord>(iso);
  const service = new SocialService(domain, clock);
  provision(service);
  service.follow(viewer, author.principalId, true);
  // n[0] is the newest post. Every third one, from n[1] on, belongs to none of the three feeds.
  const foreign = (i: number) => i % 3 === 1;
  const n = ids(Array.from({ length: 60 }, (_, i) => i % 3 === 1 ? publish(service, second, "synthetic " + i, assets[1]) :
    publish(service, author, "synthetic " + i))).reverse();
  service.feed(viewer, "home");
  // The kept replay is what every feed reads now. From here on each opened history is noted.
  const { posts } = (service as unknown as { kept: { posts: Map<string, { readonly revisions: readonly Post[] }> } }).kept;
  assert.deepEqual([...posts.keys()].reverse(), n);
  const opened = new Set<string>();
  for (const [id, entry] of posts) {
    posts.set(id, { ...entry, revisions: new Proxy(entry.revisions, { get: (target, key) => { opened.add(id); return Reflect.get(target, key) as unknown; } }) });
  }
  const span = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const cases = [
    { name: "first page", limit: 5, after: undefined, shown: [0, 2, 3, 5, 6], opened: span(0, 8), next: 6 },
    { name: "from a cursor", limit: 5, after: 30, shown: [32, 33, 35, 36, 38], opened: span(30, 39), next: 38 },
    { name: "last page", limit: 5, after: 56, shown: [57, 59], opened: span(56, 59), next: undefined },
    { name: "a cursor of another feed restarts", limit: 1, after: 31, shown: [0], opened: [31, 0, 1, 2], next: 0 },
    { name: "an unknown cursor restarts", limit: 1, after: -1, shown: [0], opened: [0, 1, 2], next: 0 },
  ];
  for (const [kind, targetId] of [["asset", assets[0]], ["profile", author.principalId], ["home", undefined]] as const) {
    const at = (i: number) => cursorOf(viewer, kind, targetId, n[i] ?? "synthetic-missing");
    for (const c of cases) {
      opened.clear();
      const page = service.feed(viewer, kind, targetId, { limit: c.limit, ...(c.after === undefined ? {} : { cursor: at(c.after) }) });
      // Only the home feed looks through the posts of others. An asset or profile feed
      // walks its own list, and opens a foreign post only when that is the cursor.
      const expected = kind === "home" ? c.opened : c.opened.filter(i => !foreign(i) || i === c.after);
      assert.deepEqual([...opened], expected.map(i => n[i]), `${kind}: ${c.name}, posts opened`);
      assert.deepEqual(ids(page.items), c.shown.map(i => n[i]), `${kind}: ${c.name}`);
      assert.equal(page.nextCursor, c.next === undefined ? undefined : at(c.next), `${kind}: ${c.name}, next cursor`);
    }
  }
});

test("random pages show exactly what a plain model and listedPost show", () => {
  const count = { pages: 0, shown: 0, withheld: 0, labelled: 0, resumed: 0, left: 0, restarted: 0 };
  for (const seed of [1, 2]) {
    let x = seed * 7919;
    const random = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 12) % n; };
    const pick = <T>(rows: readonly T[]): T => rows[random(rows.length)]!;
    const b = backend(), { service, moderation } = b, workspace = b.workspace!;
    // The model: plain rows, newest post last. Nothing here is read back from the services.
    const posts: { id: string; by: string; asset: string; visibility: Visibility; past: Visibility[] }[] = [];
    const legacy: { id: string; target: SocialTarget; active: boolean }[] = [];
    const cases: { id: string; target: SocialTarget; owner: CommunityIdentity; action: WorkspaceAction; ground: ModerationGround; active: boolean; appealed: boolean }[] = [];
    const relations = new Set<string>(), everFollowed = new Set<string>();
    const relation = (kind: string, from: string, to: string) => relations.has([kind, from, to].join(" "));
    const same = (a: SocialTarget, target: SocialTarget) => a.kind === target.kind && a.id === target.id;
    const inForce = (action: WorkspaceAction, target: SocialTarget) => cases.filter(c => c.active && c.action === action && same(c.target, target));
    const targets = (post: typeof posts[number]) => [postTarget(post.id), { kind: "profile", id: post.by } as const];
    const listed = (post: typeof posts[number], who: string): boolean => {
      if (["block", "mute"].some(kind => relation(kind, who, post.by)) || relation("block", post.by, who)) return false;
      if (post.by !== who && post.visibility !== "public" && !(post.visibility === "followers" && relation("follow", who, post.by))) return false;
      return !targets(post).some(target => legacy.some(row => row.active && same(row.target, target)) ||
        inForce("hide", target).length > 0 || inForce("remove-from-listing", target).length > 0);
    };
    /** Could a page for this person ever have ended at this post, by its author's choices? */
    const wasOpen = (post: typeof posts[number], who: string) => post.by === who || post.past.includes("public") ||
      (post.past.includes("followers") && everFollowed.has([who, post.by].join(" ")));
    const feeds = [["home", undefined], ...people.map(p => ["profile", p.principalId] as const), ...assets.map(id => ["asset", id] as const)] as const;

    function check(step: string, cursors: readonly (string | undefined)[], limits: readonly number[]): void {
      const newest = [...posts].reverse();
      for (const viewing of people) {
        const who = viewing.principalId;
        const asked = new Map<string, Post | null>();
        const direct = (id: string) => {
          if (!asked.has(id)) asked.set(id, service.listedPost(viewing, id));
          return asked.get(id);
        };
        if (cursors.length > 1) for (const post of newest) {
          assert.equal(direct(post.id) !== null, listed(post, who), `${step}: ${who} reads ${post.id}`);
          count[direct(post.id) === null ? "withheld" : "shown"]++;
        }
        for (const [kind, targetId] of feeds) {
          const inFeed = (post: typeof posts[number]) => kind === "home" || (kind === "profile" ? post.by === targetId : post.asset === targetId);
          const shown = newest.filter(post => listed(post, who) && inFeed(post) && (kind !== "home" || relation("follow", who, post.by)));
          for (const after of cursors) for (const limit of limits) {
            // A page goes on behind its cursor's post, shown or not. If this feed cannot have shown that post, it starts at the top again.
            const end = posts.find(post => post.id === after && inFeed(post) && wasOpen(post, who) &&
              (kind !== "home" || everFollowed.has([who, post.by].join(" "))));
            const all = ids(end ? shown.filter(post => posts.indexOf(post) < posts.indexOf(end)) : shown);
            const size = Number.isNaN(limit) ? 50 : Math.min(200, Math.max(1, Math.floor(limit)));
            const expected = all.slice(0, size);
            const page = service.feed(viewing, kind, targetId, { limit, ...(after === undefined ? {} : { cursor: cursorOf(viewing, kind, targetId, after) }) });
            const where = `${step}: ${who} ${kind} ${targetId} limit ${limit} after ${after}`;
            assert.deepEqual(page.items, expected.map(direct), where);
            assert.equal(page.nextCursor, size < all.length ? cursorOf(viewing, kind, targetId, expected.at(-1)!) : undefined, where);
            for (const post of page.items) {
              const grounds = [...new Set(inForce("label", postTarget(post.id)).map(c => c.ground))];
              assert.deepEqual(post.moderationLabels?.map(label => label.ground) ?? [], grounds, where);
              if (grounds.length) count.labelled++;
            }
            count.pages++;
            if (after !== undefined) count[!end ? "restarted" : shown.includes(end) ? "resumed" : "left"]++;
          }
        }
      }
    }

    for (let step = 0, before = ""; step < 44; step++) {
      const me = pick(people), them = pick(people.filter(p => p !== me)), id = `synthetic-step-${step}`;
      const post = posts.length ? pick(posts) : undefined;
      const owner = post && people.find(p => p.principalId === post.by)!;
      const target: SocialTarget | undefined = post && (random(4) ? postTarget(post.id) : profileTarget(owner!));
      const set = (kind: "follow" | "block" | "mute", on: boolean) => {
        const key = [kind, me.principalId, them.principalId].join(" ");
        if (kind === "follow") service.follow(me, them.principalId, on); else service.preference(me, them.principalId, kind, on);
        if (on) relations.add(key); else relations.delete(key);
        if (on && kind === "follow") everFollowed.add([me.principalId, them.principalId].join(" "));
      };
      const move = step < 8 ? 0 : random(11);
      if (move <= 2) {
        const made = { by: me.principalId, asset: pick(assets), visibility: pick(["public", "public", "public", "followers", "private"] as const) };
        posts.push({ id: publish(service, me, "synthetic " + step, made.asset, made.visibility).id, ...made, past: [made.visibility] });
      } else if (move === 3 && post) {
        post.visibility = pick(["public", "followers"] as const);
        post.past.push(post.visibility);
        service.edit(owner!, post.id, { text: "synthetic edit " + step, visibility: post.visibility });
      } else if (move === 4 && target) {
        hide(b, id, target);
        legacy.push({ id, target, active: true });
      } else if (move === 5 && legacy.length) {
        const row = pick(legacy);
        if (row.active) { moderation.reverse(moderator, id, row.id, why); row.active = false; }
      } else if (move === 6 && target) {
        // A reporter must be able to read the target. So a hidden one gets no new case.
        const readable = target.kind === "post" ? service.post(reporter, target.id) : service.profile(reporter, target.id);
        const action = pick(["hide", "remove-from-listing"] as const);
        if (readable) { act(workspace, id, target, action); cases.push({ id, target, owner: owner!, action, ground: "spam", active: true, appealed: false }); }
      } else if (move === 7 && post) {
        const ground = pick(["spam", "harassment", "scam-report"] as const);
        if (service.post(reporter, post.id)) {
          act(workspace, id, postTarget(post.id), "label", ground);
          cases.push({ id, target: postTarget(post.id), owner: owner!, action: "label", ground, active: true, appealed: false });
        }
      } else if (move === 8 && cases.length) {
        const row = pick(cases);
        if (!row.appealed) {
          row.appealed = true;
          const outcome = pick(["overturned", "overturned", "upheld"] as const);
          workspace.appeal(row.owner, { id: id + "-appeal", reportId: row.id, reason: why });
          workspace.reviewAppeal(reviewer, { id: id + "-review", reportId: row.id, outcome, reason: why });
          if (outcome === "overturned") row.active = false;
        }
      } else if (move === 9) {
        if (relation("block", me.principalId, them.principalId) || relation("block", them.principalId, me.principalId)) set("block", false);
        else set("follow", random(4) > 0);
      } else if (move === 10) set(pick(["block", "mute"] as const), random(2) > 0);
      // A move that left the model as it was needs no second look.
      const now = JSON.stringify([posts, legacy, cases, [...relations].sort()]);
      if (now !== before) check(`seed ${seed} step ${step}`, [pick([undefined, ...ids(posts)])], [pick([1, 2, 3, 50])]);
      before = now;
    }
    // Now every post is the cursor once, shown to this viewer or not.
    check(`seed ${seed} end`, [undefined, "synthetic-missing", ...ids(posts)], [2]);
    check(`seed ${seed} limits`, [undefined], [0, 2.9, Number.NaN, 1000]);
  }
  assert.ok(count.pages > 2000 && count.shown > 50 && count.withheld > 50 && count.labelled > 100 &&
    count.resumed > 200 && count.left > 50 && count.restarted > 200, JSON.stringify(count));
});

test("a hide, removal or label and its reversal count on the very next page", () => {
  const b = backend(), workspace = b.workspace!;
  const [older, newer] = [publish(b.service, author, "synthetic older"), publish(b.service, second, "synthetic newer")];
  const page = () => b.service.feed(viewer, "asset", assets[0]).items.map(post => [post.id, post.moderationLabels?.map(label => label.ground)]);
  const both = [[newer.id, undefined], [older.id, undefined]], first = [[newer.id, undefined]];
  assert.deepEqual(page(), both);
  for (const target of [postTarget(older.id), profileTarget(author)]) {
    hide(b, "synthetic-hide-" + target.kind, target);
    assert.deepEqual(page(), first);
    b.moderation.reverse(moderator, "synthetic-reversal-" + target.kind, "synthetic-hide-" + target.kind, why);
    assert.deepEqual(page(), both);
    for (const action of ["hide", "remove-from-listing"] as const) {
      const id = ["synthetic", action, target.kind].join("-");
      act(workspace, id, target, action);
      assert.deepEqual(page(), first, id);
      workspace.appeal(author, { id: id + "-appeal", reportId: id, reason: why });
      assert.deepEqual(page(), first, "a pending appeal lifts nothing");
      workspace.reviewAppeal(reviewer, { id: id + "-review", reportId: id, outcome: "overturned", reason: why });
      assert.deepEqual(page(), both, id);
    }
  }
  act(workspace, "synthetic-label", postTarget(older.id), "label", "harassment");
  assert.deepEqual(page(), [[newer.id, undefined], [older.id, ["harassment"]]]);
});

test("a change during a feed call waits for the next one", t => {
  const b = backend();
  const [older, newer] = [publish(b.service, author, "synthetic older"), publish(b.service, author, "synthetic newer")];
  const take = b.moderation.view.bind(b.moderation);
  let wrote = false;
  // The first question of the walk triggers the writes, before any post is answered.
  t.mock.method(b.moderation, "view", (): SocialVisibility => {
    const view = take();
    return { isHidden: target => {
      if (!wrote) {
        wrote = true;
        act(b.workspace!, "synthetic-label", postTarget(newer.id), "label");
        hide(b, "synthetic-hide", postTarget(older.id));
      }
      return view.isHidden(target);
    } };
  });
  const during = b.service.feed(viewer, "asset", assets[0]);
  assert.equal(wrote, true);
  assert.deepEqual(during.items, [newer, older]);
  const after = b.service.feed(viewer, "asset", assets[0]);
  assert.deepEqual(after.items, [{ ...newer, moderationLabels: [{ ground: "spam", status: "reported-not-verified" }] }]);
});

test("an unreadable journal refuses every feed, even an empty one", t => {
  const abuse = { synthetic: true, windowSeconds: 60, duplicateWindowSeconds: 60, massMentionMin: 3, addressEdgeLength: 5, shortenerHosts: ["short.example.test"],
    protectedHosts: ["trusted.example.test"], roomMax: 10, newAccountSeconds: 120, newAccountMax: 4, slowModeSeconds: 2 } as const;
  const b = backend({ abuse });
  // Asset 0 has one shown post. Asset 1 has a held repeat and a post by someone the viewer blocks.
  const shown = publish(b.service, author, "synthetic shown");
  publish(b.service, second, "synthetic phrase", assets[1]);
  const held = publish(b.service, author, "synthetic phrase", assets[1]);
  assert.deepEqual(b.service.ownAbuseHolds(author).map(hold => hold.postId), [held.id]);
  b.service.preference(viewer, second.principalId, "block", true);
  const feeds = [["asset", assets[0]], ["asset", assets[1]], ["asset", "synthetic-unused"], ["profile", second.principalId], ["home", undefined]] as const;
  const read = () => feeds.map(([kind, targetId]) => ids(b.service.feed(viewer, kind, targetId).items));
  const readable = [[shown.id], [], [], [], []];
  assert.deepEqual(read(), readable);
  for (const [service, refusal] of [[b.moderation, /synthetic read failure/], [b.workspace, unavailable]] as const) {
    const all = t.mock.method(journal(service), "all", () => { throw new Error("synthetic read failure"); });
    for (const [kind, targetId] of feeds) assert.throws(() => b.service.feed(viewer, kind, targetId), refusal);
    all.mock.restore();
    // No answer was kept from before or from the failure.
    assert.deepEqual(read(), readable);
  }

  // A record that no replay accepts, and a write whose outcome is unknown.
  journal<SocialModerationRecord>(b.moderation).append({ id: "synthetic-corrupt", kind: "reversal", actionId: "synthetic-unknown",
    reversal: { actorId: moderator.principalId, role: "bark-moderator", reason: why, createdAt: f.now } });
  for (const [kind, targetId] of feeds) assert.throws(() => b.service.feed(viewer, kind, targetId), /Active moderation action required/);
  const c = backend(), post = publish(c.service, author, "synthetic shown");
  const append = t.mock.method(journal(c.moderation), "append", () => { throw new Error("synthetic acknowledgment lost"); });
  assert.throws(() => hide(c, "synthetic-hide", postTarget(post.id)), /acknowledgment lost/);
  append.mock.restore();
  assert.throws(() => c.service.feed(viewer, "asset", assets[0]), /reopen and validate the journal/);
});

test("a case with another owner refuses the page that reaches its post, also behind a legacy hide", () => {
  for (const action of ["hide", "remove-from-listing", "label"] as const) {
    const b = backend();
    const [oldest, middle, newest] = [0, 1, 2].map(i => publish(b.service, author, "synthetic " + i)) as [Post, Post, Post];
    // The same case format, recorded by a host that knew a different owner of the oldest post.
    const foreign = new InMemoryCommunityRepository<ModerationAuditEntry>(iso);
    act(new ModerationWorkspace(foreign, { synthetic: true, slaSeconds, clock, canReport: () => true, ownerOf: () => other.principalId }),
      "synthetic-foreign", postTarget(oldest.id), action);
    for (const entry of foreign.all()) journal<ModerationAuditEntry>(b.workspace).append(entry);
    const page = (limit: number, cursor?: string) => b.service.feed(viewer, "asset", assets[0], { limit, cursor });
    // One post fits and one more is looked at. The walk has not reached the oldest post yet.
    const first = page(1);
    assert.deepEqual(first.items, [newest]);
    if (action === "label") {
      // Labels are read for the posts of the page only, so the oldest may still be the one more.
      assert.deepEqual(page(2).items, [newest, middle]);
    } else assert.throws(() => page(2), unavailable);
    assert.throws(() => page(3), unavailable);
    assert.throws(() => page(2, first.nextCursor), unavailable);
    if (action === "hide") {
      hide(b, "synthetic-legacy", postTarget(oldest.id));
      assert.throws(() => page(3), unavailable);
      assert.throws(() => b.service.post(viewer, oldest.id), unavailable);
    }
    assert.deepEqual(page(1).items, [newest]);
  }
});

test("a view that leaves out a question that its port answers is refused", () => {
  const domain = new InMemoryCommunityRepository<SocialRecord>(iso);
  const setup = new SocialService(domain, clock);
  provision(setup);
  const post = publish(setup, author, "synthetic removed");
  const isHidden = () => false, isRemovedFromListings = () => true, labels = () => [];
  const feed = (moderation: SocialVisibility) => new SocialService(domain, clock, { moderation }).feed(viewer, "asset", assets[0]).items;
  assert.throws(() => feed({ isHidden, isRemovedFromListings, view: () => ({ isHidden }) }), /view is incomplete/);
  assert.throws(() => feed({ isHidden, labels, view: () => ({ isHidden }) }), /view is incomplete/);
  assert.throws(() => feed({ isHidden, view: () => { throw new Error("synthetic view unavailable"); } }), /view unavailable/);
  assert.deepEqual(feed({ isHidden, isRemovedFromListings, labels, view: () => ({ isHidden, isRemovedFromListings, labels }) }), []);
  // Posting is never asked of a view, and a port may answer only the first question.
  assert.deepEqual(feed({ isHidden, isPostingRestricted: () => true, view: () => ({ isHidden }) }), [post]);
});

test("a view gives the live answers for every target, and never a later one", t => {
  // One id is used as a profile and as a post, and some ids look like keys or object members.
  const names = ["plain", "post:plain", "profile:plain", "constructor", "toString", "x:y"];
  const targets = names.flatMap(id => [{ kind: "profile", id }, { kind: "post", id }] as SocialTarget[]);
  const ownerOf = (target: { readonly kind: string; readonly id: string }) => target.kind === "profile" ? target.id : "synthetic-owner";
  const repo = new InMemoryCommunityRepository<SocialModerationRecord>(iso);
  const legacy = new SocialModerationService(repo, ownerOf, clock);
  const audit = new InMemoryCommunityRepository<ModerationAuditEntry>(iso);
  const workspace = new ModerationWorkspace(audit, { synthetic: true, slaSeconds, clock, canReport: () => true, ownerOf });
  const chosen = (every: number) => targets.filter((_, i) => i % every === 0);
  for (const [i, target] of chosen(3).entries()) legacy.moderate(moderator, { id: "synthetic-hide-" + i, target, action: "hide", ground: "spam", reason: why });
  for (const [action, every] of [["hide", 4], ["remove-from-listing", 5]] as const) {
    for (const [i, target] of chosen(every).entries()) act(workspace, [action, i].join("-"), target, action);
  }
  for (const [i, ground] of (["scam-report", "spam", "scam-report"] as const).entries()) act(workspace, "label-" + i, targets[1]!, "label", ground);

  const reads = [t.mock.method(repo, "all"), t.mock.method(audit, "all")];
  const legacyView = legacy.view(), view = workspace.view();
  const answers = () => targets.map((target, i) => {
    assert.equal(legacyView.isHidden(target), i % 3 === 0, target.kind + " " + target.id);
    assert.equal(view.isHidden(target), i % 4 === 0);
    assert.equal(view.isRemovedFromListings(target), i % 5 === 0);
    assert.deepEqual(view.labels(target), i === 1 ? ["scam-report", "spam"] : []);
  });
  answers();
  assert.deepEqual(reads.map(read => read.mock.callCount()), [1, 1]);
  for (const [i, target] of targets.entries()) {
    assert.equal(legacy.isHidden(target), i % 3 === 0);
    assert.equal(workspace.isHidden(target), i % 4 === 0);
    assert.equal(workspace.isRemovedFromListings(target), i % 5 === 0);
    assert.deepEqual(workspace.labels(target), i === 1 ? ["scam-report", "spam"] : []);
  }
  for (const target of [null, {}, { kind: "token", id: "plain" }, { kind: "post", id: "" }, { kind: "post", id: "plain", extra: 1 }] as unknown as SocialTarget[]) {
    assert.throws(() => legacyView.isHidden(target));
    assert.throws(() => legacy.isHidden(target));
  }

  legacy.reverse(moderator, "synthetic-reversal", "synthetic-hide-0", why);
  legacy.moderate(moderator, { id: "synthetic-late", target: targets[1]!, action: "hide", ground: "spam", reason: why });
  act(workspace, "late-hide", targets[1]!, "hide");
  answers();
  assert.deepEqual([0, 1].map(i => legacy.view().isHidden(targets[i]!)), [false, true]);
  assert.equal(workspace.view().isHidden(targets[1]!), true);
});
