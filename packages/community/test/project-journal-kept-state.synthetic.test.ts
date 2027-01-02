/** Synthetic data only. The project services share one kept replay for each journal and add new
 * records to it. These tests hold every view against services that have just replayed the whole
 * journal, and they count what the journal really had to hand out. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  CommunityQueries, CreatorContent, FileCommunityRepository, InMemoryCommunityRepository, ModerationService,
  PostingService, PreferenceStore, SocialBackend, replayCommunity,
} from "../src/index.js";
import type {
  AnnouncementGate, ChatPolicy, CommunityIdentity, CommunityRecord, CommunityRepository, CommunityState, LaunchAnnouncementOptions,
  MarkupNode, ModerationAction,
} from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

type Journal = CommunityRepository<CommunityRecord>;
const projects = [f.project, f.otherProject, "synthetic-third-project"] as const;
const authors = ["synthetic-ann", "synthetic-ben", "synthetic-cat"].map(id => f.actor(id, [], projects));
const [ann, ben] = authors as [CommunityIdentity, CommunityIdentity];
const owner = f.actor("synthetic-owner", projects.map(projectId => ({ role: "creator" as const, projectId })), projects);
const bark = f.actor("synthetic-bark", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const policy: ChatPolicy = { status: "PREFERRED planning values, not final", maxChatLength: 80, maxAnnouncementLength: 200,
  maxLinks: 0, maxPostsPerWindow: 4, rateWindowSeconds: 60, duplicateWindowSeconds: 30, allowedHosts: [] };
const abusePolicy = { synthetic: true as const, windowSeconds: 60, duplicateWindowSeconds: 30, massMentionMin: 3, addressEdgeLength: 4,
  shortenerHosts: [], protectedHosts: [], roomMax: 6, newAccountSeconds: 60, newAccountMax: 5, slowModeSeconds: 2 };

const memory = (): Journal => new InMemoryCommunityRepository<CommunityRecord>(() => new Date(f.now * 1000).toISOString());
/** The same journal. It counts full reads, and the records that `since` hands out. */
function counted(journal: Journal) {
  const all = (): readonly CommunityRecord[] => {
    port.whole++;
    const rows = journal.all();
    port.handedOut.push(...rows);
    return rows;
  };
  const port = {
    whole: 0, named: 0, handedOut: [] as CommunityRecord[],
    append(record: CommunityRecord): void { journal.append(record); },
    get: (id: string) => journal.get(id),
    all,
    since(count: number, last: string, reader: () => readonly CommunityRecord[]): readonly CommunityRecord[] | undefined {
      const rows = reader === all ? journal.since!(count, last, journal.all) : undefined;
      port.named += rows?.length ?? 0;
      port.handedOut.push(...rows ?? []);
      return rows;
    },
  };
  return port;
}

/** One host: all services on one journal port, with a clock that a test can move. */
function world(journal = memory(), gate?: AnnouncementGate, withAbuse = true) {
  const port = counted(journal), time = { now: f.now }, clock = () => time.now;
  const preferences = PreferenceStore.memory(() => new Date(f.now * 1000).toISOString());
  const services = (on: Journal) => ({
    posting: new PostingService(on, clock, policy, undefined, withAbuse ? { policy: abusePolicy, preferences } : undefined, gate),
    moderation: new ModerationService(on, clock, { isAssigned: id => id === reviewer.principalId }),
    queries: new CommunityQueries(on, preferences),
  });
  return { journal, port, time, preferences, services, ...services(port) };
}
type World = ReturnType<typeof world>;
type Services = Pick<World, "moderation" | "queries">;

const chat = (idempotencyKey: string, text = "synthetic " + idempotencyKey, projectId: string = f.project) =>
  ({ projectId, kind: "chat", text, source: { origin: "bark" }, idempotencyKey }) as const;
const hide = (id: string, postId: string, projectId: string = f.project) =>
  ({ id, projectId, role: "bark-moderator", action: "hide", target: { kind: "post", postId }, ground: "spam", reason: "synthetic report" }) as const;
const restrict = (id: string, principalId: string, projectId: string = f.project) =>
  ({ ...hide(id, "", projectId), action: "restrict", target: { kind: "participant", principalId } }) as const;

/** The value or the refusal of a call, to compare two hosts by. */
function outcome(call: () => unknown): unknown {
  try { return { value: call() }; } catch (error) { return { refused: String(error) }; }
}
/** Every item of a paged view, page by page. */
function every<T>(read: (options: { cursor?: string }) => { items: T[]; nextCursor?: string }): T[] {
  const found: T[] = [];
  for (let cursor: string | undefined; ;) {
    const page = read({ cursor });
    found.push(...page.items);
    if (page.nextCursor === undefined) return found;
    cursor = page.nextCursor;
  }
}
type View = readonly [name: string, read: (on: Services) => unknown];
/** All that anyone can read about one project. */
function projectViews(projectId: string): View[] {
  return [
    ...[ann, ben, owner].flatMap((who): View[] => [
      ["announcements", ({ queries }) => every(page => queries.announcements(who, projectId, page))],
      ["chat", ({ queries }) => every(page => queries.chat(who, projectId, page))],
      ["feed", ({ queries }) => every(page => queries.feed(who, projectId, page))],
      ["ownModeration", ({ queries }) => every(page => queries.ownModeration(who, projectId, page))],
      ["ownAppeals", ({ queries }) => every(page => queries.ownAppeals(who, projectId, page))],
      ["ownAbuseHolds", ({ queries }) => queries.ownAbuseHolds(who, projectId)],
      ["ownAbuseAppeals", ({ queries }) => queries.ownAbuseAppeals(who, projectId)],
    ]),
    ["audit", ({ queries }) => every(page => queries.audit(bark, projectId, page))],
  ];
}
const allViews: readonly View[] = [
  ...projects.flatMap(projectViews),
  ["abuseMetrics", ({ queries }) => queries.abuseMetrics(bark)],
  ["abuseReviewExport", ({ queries }) => queries.abuseReviewExport(bark)],
];
const look = (on: Services, views: readonly View[] = allViews) => views.map(([, read]) => outcome(() => read(on)));
/** The host shows what services on a new port show. Those first replay the whole journal. */
function assertFresh(w: World, message: string): void {
  const port = counted(w.journal), fresh = w.services(port);
  for (const [name, read] of allViews) {
    assert.deepEqual(outcome(() => read(w)), outcome(() => read(fresh)), message + ": " + name);
  }
  assert.ok(port.whole >= 1);
}
/** Overwrites all that can be reached in a value, as a careless caller could. Frozen parts stay. */
function scramble(value: unknown): void {
  if (value instanceof Map) {
    for (const item of value.values()) scramble(item);
    value.clear();
  } else if (typeof value === "object" && value !== null) {
    for (const key of Object.keys(value)) {
      scramble((value as Record<string, unknown>)[key]);
      Reflect.set(value, key, "changed");
    }
    if (Array.isArray(value)) Reflect.set(value, "length", 0);
  }
}
/** Whether any part of a value is frozen, and so not a copy of the caller's own. */
const sealed = (value: unknown): boolean => typeof value === "object" && value !== null &&
  (Object.isFrozen(value) || Object.values(value).some(sealed));
/** A project with something in every view: a removed, a held and a disputed post, and a restriction. */
function seeded(w: World, projectId: string = f.project): void {
  const { posting, moderation, time } = w, name = (id: string) => projectId + "-" + id;
  posting.post(owner, { ...chat("news", undefined, projectId), kind: "announcement" });
  const shown = posting.post(ann, chat("shown", undefined, projectId));
  time.now += 2;
  const removed = posting.post(ann, chat("removed", undefined, projectId));
  time.now += 2;
  const held = posting.post(ann, chat("held", "synthetic call to @one @two @three", projectId));
  moderation.moderate(bark, { ...hide(name("remove"), removed.id, projectId), action: "remove" });
  moderation.moderate(bark, hide(name("hide"), shown.id, projectId));
  moderation.reverse(bark, name("reverse"), name("hide"), "bark-moderator", "synthetic correction");
  moderation.moderate(bark, restrict(name("restrict"), ann.principalId, projectId));
  moderation.appeal(ann, name("appeal"), name("remove"), "synthetic dispute");
  moderation.appeal(ann, name("second-appeal"), name("restrict"), "synthetic dispute");
  moderation.decide(reviewer, name("decision"), name("second-appeal"), "upheld", "synthetic review");
  moderation.appealAbuse(ann, name("abuse-appeal"), held.id, "synthetic dispute");
}

test("live views equal a fresh replay after 1,200 random operations", () => {
  const w = world(), count: Record<string, number> = {};
  let { posting } = w, seed = 0x5eed, fails = 0;
  // mulberry32: the same run every time.
  const roll = (sides: number): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % sides;
  };
  const pick = <T>(items: readonly T[]): T | undefined => items[roll(items.length || 1)];
  const outside = w.services(w.journal), people = [...authors, owner];
  const postIds: string[] = [], actionIds: string[] = [], appealIds: string[] = [];
  const texts = ["synthetic hello", "synthetic **hello**", "synthetic call to @one @two @three", "synthetic update"];
  const operations: Record<string, (id: string) => unknown> = {
    chat: id => posting.post(pick(authors)!, chat(roll(4) ? id : "key-" + roll(30), roll(2) ? texts[roll(4)] : "synthetic " + id, pick(projects)!)).id,
    announce: id => posting.post(pick(people)!, { ...chat(id, undefined, pick(projects)!), kind: "announcement" }).id,
    hide: id => (roll(4) ? w : outside).moderation.moderate(pick([bark, owner])!, { ...hide(id, pick(postIds) ?? "none", pick(projects)!),
      action: pick(["hide", "remove"] as const)!, role: pick(["bark-moderator", "creator"] as const)! }).id,
    restrict: id => w.moderation.moderate(bark, restrict(id, pick(authors)!.principalId, pick(projects)!)).id,
    reverse: id => w.moderation.reverse(bark, id, pick(actionIds) ?? "none", "bark-moderator", "synthetic correction"),
    appeal: id => w.moderation.appeal(pick(authors)!, id, pick(actionIds) ?? "none", "synthetic dispute").id,
    decide: id => w.moderation.decide(reviewer, id, pick(appealIds) ?? "none", pick(["upheld", "overturned"] as const)!, "synthetic review"),
    appealAbuse: id => w.moderation.appealAbuse(pick(authors)!, id, pick(postIds.filter(post => w.journal.get(post)?.kind === "post" &&
      "abuse" in w.journal.get(post)!)) ?? "none", "synthetic dispute").id,
    prefer: () => w.preferences.set(pick(people)!, pick(authors)!.principalId, pick(["mute", "block"] as const)!, roll(3) === 0),
    failedWrite: id => {
      const landed = roll(2) === 0, append = w.port.append;
      w.port.append = record => { if (landed) append(record); throw new Error("synthetic disk failure"); };
      try { posting.post(owner, { ...chat(id, undefined, pick(projects)!), kind: "announcement" }); }
      catch (error) { if (/disk failure/.test(String(error))) { fails++; return "failed"; } throw error; }
      finally { w.port.append = append; ({ posting } = w.services(w.port)); }
      return undefined;
    },
  };
  const names = ["chat", "chat", "chat", "chat", "announce", "hide", "hide", "restrict", "reverse", "reverse", "appeal", "appeal", "appeal",
    "decide", "decide", "appealAbuse", "appealAbuse", "prefer", "failedWrite"];
  for (let step = 0; step < 1200; step++) {
    const name = pick(names)!, before = w.journal.all().length;
    w.time.now += roll(12);
    try {
      const id = operations[name]!("step-" + step);
      if (name === "chat" || name === "announce") postIds.push(String(id));
      if (name === "hide" || name === "restrict") actionIds.push(String(id));
      if (name === "appeal") appealIds.push(String(id));
      count[name] = (count[name] ?? 0) + 1;
    } catch {
      count.refused = (count.refused ?? 0) + 1;
      assert.ok(w.journal.all().length - before <= 1, "a refusal adds at most its own abuse evidence");
    }
    const at = "step " + step + " " + name;
    outcome(() => allViews[roll(allViews.length)]![1](w));
    if (step % 20 === 19) assertFresh(w, at);
    assert.equal(w.port.whole, 1 + fails, at + ": a full read happens only at the start and after a failed write");
  }
  // Every kind of step really happened, and every view has something to show.
  for (const name of names) assert.ok(count[name]! >= 15, name + " happened " + count[name] + " times");
  assert.ok(count.refused! >= 200);
  assert.ok(replayCommunity(w.journal.all()).abuseAppeals.size >= 10);
  assert.ok([...replayCommunity(w.journal.all()).appeals.values()].some(entry => entry.state === "decided"));
});

test("changing a returned item changes nothing", () => {
  const w = world();
  for (const projectId of projects) seeded(w, projectId);
  const expected = structuredClone(look(w));
  const pending = f.project + "-appeal", key = chat("shown");
  const reads: readonly View[] = [...allViews,
    ["reviewCase", ({ moderation }) => moderation.reviewCase(reviewer, pending)],
    ["post", () => w.posting.post(ann, key)]];
  for (const [name, read] of reads) {
    const item = read(w), copy = structuredClone(item);
    assert.ok(!sealed(item), name + " belongs to its caller");
    scramble(item);
    assert.deepEqual(read(w), copy, name);
  }
  assert.deepEqual(look(w), expected);

  // The same for the results of writes, and for all that the journal port handed out.
  scramble(w.posting.post(ben, chat("late")));
  scramble(w.moderation.moderate(bark, restrict("late-restrict", ben.principalId)));
  scramble(w.moderation.appeal(ben, "late-appeal", "late-restrict", "synthetic dispute"));
  scramble(w.moderation.decide(reviewer, "late-decision", "late-appeal", "upheld", "synthetic review"));
  look(w);
  assert.ok(w.port.handedOut.length >= w.journal.all().length);
  assert.ok(!w.port.handedOut.some(record => Object.isFrozen(record)), "the objects of the port stay its own");
  scramble(w.port.handedOut);
  assertFresh(w, "after a careless caller and a careless port");
  assert.equal(w.port.whole, 1);
});

test("the announcement gate gets its own copy of the state, without the stored originals", () => {
  const seen: CommunityState[] = [];
  const w = world(memory(), { require(state) {
    assert.deepEqual(state, replayCommunity(w.journal.all()), "the gate judges the journal as it is now");
    for (const map of Object.values(state) as ReadonlyMap<string, unknown>[]) map.forEach(scramble);
    assert.deepEqual(state, replayCommunity(w.journal.all()), "no value in it can be changed");
    seen.push(state);
  } });
  seeded(w);
  assert.ok(seen.length >= 2);
  assert.deepEqual(Object.keys(seen[0]!).sort(), ["abuseAppeals", "abuseEvidence", "abuseHolds", "actions", "appeals", "posts"]);
  const calls = seen.length;
  w.posting.checkAnnouncement(owner, { projectId: f.project, text: "synthetic next", idempotencyKey: "next" });
  assert.equal(seen.length, calls + 1);
  const at = structuredClone(seen);
  w.moderation.moderate(bark, restrict("later", ben.principalId));
  look(w);
  assert.deepEqual(seen, at, "a state that was handed out stays as it was");
  scramble(seen);
  assertFresh(w, "after a gate that changes what it gets");
  assert.equal(w.port.whole, 1);
});

test("a failed append is followed by a full replay", () => {
  for (const landed of [true, false]) {
    for (const service of ["posting", "moderation"] as const) {
      const w = world(), label = service + (landed ? " landed" : " lost");
      seeded(w);
      look(w);
      assert.equal(w.port.whole, 1, label + ": nothing is read twice before the failure");
      const { append } = w.port, before = w.journal.all().length, named = w.port.named;
      const write = () => service === "posting" ? w.posting.post(ben, chat("unsure")) :
        w.moderation.moderate(bark, restrict("unsure", ben.principalId));
      w.port.append = record => { if (landed) append(record); throw new Error("synthetic disk failure"); };
      assert.throws(write, /synthetic disk failure/, label);
      w.port.append = append;
      assert.equal(w.port.whole, 1, label);
      assert.equal(w.port.named, named, label + ": the record was not counted when its write failed");

      assertFresh(w, label);
      assert.equal(w.port.whole, 2, label + ": one full replay, and then the replay is kept again");
      assert.equal(w.journal.all().length, before + (landed ? 1 : 0));
      const shown = service === "posting" ? w.queries.chat(ben, f.project).items.some(post => post.authorId === ben.principalId) :
        w.queries.ownModeration(ben, f.project).items.some(item => item.id === "unsure");
      assert.equal(shown, landed, label + ": shown only if the journal has it");
      // The posting service writes nothing more until its host reopens it.
      if (service === "posting") assert.throws(write, { name: "PostingDenied", code: "unavailable" });
      else if (landed) assert.throws(write, /Duplicate journal record/);
      else write();
      assertFresh(w, label + " afterwards");
      assert.equal(w.port.whole, 2, label);
    }
  }
});

test("a record counts only when the journal has it", () => {
  const w = world(), { append } = w.port;
  seeded(w);
  const views = projectViews(f.project), before = look(w, views);
  // No view shows it while the write is under way.
  w.port.append = record => {
    assert.deepEqual(look(w, views), before);
    append(record);
  };
  const post = w.posting.post(ben, chat("slow"));
  assert.deepEqual(w.queries.chat(ben, f.project).items[0], post);
  // A port that accepts a record and loses it leaves no trace, and a second try works.
  w.port.append = () => {};
  const after = look(w, views);
  w.moderation.moderate(bark, hide("lost", post.id));
  assert.deepEqual(look(w, views), after);
  w.port.append = append;
  w.moderation.moderate(bark, hide("lost", post.id));
  assert.ok(!w.queries.chat(ben, f.project).items.some(item => item.id === post.id));
  assertFresh(w, "after a lost write");
  assert.equal(w.port.whole, 1);
});

test("100 refused writes cause no full replay", () => {
  const w = world();
  seeded(w);
  const expected = look(w), stored = w.journal.all();
  const remove = f.project + "-remove", appeal = f.project + "-appeal", shown = stored.find(record => record.kind === "post")!.id;
  let writes = 0;
  w.port.append = () => { writes++; };
  const refused: readonly (readonly [() => unknown, RegExp])[] = [
    [() => w.posting.post(ann, chat("new")), /Project chat restricted/],
    [() => w.posting.post(ann, chat("shown", "synthetic other text")), /Idempotency conflict/],
    [() => w.posting.post(ann, { ...chat("new"), kind: "announcement" }), /Posting grant required/],
    [() => w.posting.post(ben, chat("new", "x".repeat(81))), /Post length limit/],
    [() => w.moderation.moderate(bark, hide(remove, shown)), /Duplicate journal record/],
    [() => w.moderation.moderate(bark, hide("new", "missing")), /Post not found in project/],
    [() => w.moderation.moderate(bark, hide("new", shown, f.otherProject)), /Post not found in project/],
    [() => w.moderation.moderate(bark, { ...hide("new", shown), reason: " " }), /Moderation reason required/],
    [() => w.moderation.reverse(bark, "new", remove, "bark-moderator", "synthetic correction"), /Appeal pending/],
    [() => w.moderation.reverse(bark, "new", f.project + "-hide", "bark-moderator", "synthetic correction"), /Active moderation action required/],
    [() => w.moderation.appeal(ann, "new", remove, "synthetic dispute"), /Invalid or duplicate appeal/],
    [() => w.moderation.appeal(ben, "new", "missing", "synthetic dispute"), /Active moderation action required/],
    [() => w.moderation.decide(bark, "new", appeal, "overturned", "synthetic review"), /Assigned independent reviewer required/],
    [() => w.moderation.decide(reviewer, "new", appeal, "overturned", " "), /Moderation reason required/],
    [() => w.moderation.appealAbuse(ann, "new", shown, "synthetic dispute"), /Invalid abuse appeal/],
  ];
  for (let i = 0; i < 100; i++) {
    const [write, reason] = refused[i % refused.length]!;
    assert.throws(write, reason, "write " + i);
  }
  assert.equal(writes, 0, "no refused write reached the journal");
  assert.equal(w.port.whole, 1);
  assert.equal(w.port.named, stored.length, "each record was handed out once");
  assert.deepEqual(look(w), expected);
  assert.deepEqual(w.journal.all(), stored);
});

test("a busy project does not change another project's results", () => {
  const w = world(), quiet = projectViews(f.project), busy = f.otherProject;
  seeded(w);
  const expected = look(w, quiet), length = w.journal.all().length;
  for (let i = 0; i < 100; i++) {
    w.time.now += 20;
    const post = w.posting.post(i % 2 ? ann : ben, chat("busy-" + i, undefined, busy));
    if (i % 3 === 0) w.moderation.moderate(bark, hide("busy-hide-" + i, post.id, busy));
    if (i % 6 === 0) w.moderation.reverse(bark, "busy-reverse-" + i, "busy-hide-" + i, "bark-moderator", "synthetic correction");
    if (i % 10 === 0) assert.deepEqual(look(w, quiet), expected, "after busy step " + i);
  }
  w.moderation.moderate(bark, restrict("busy-restrict", ben.principalId, busy));
  assert.deepEqual(look(w, quiet), expected);
  assert.ok(w.journal.all().length > length + 100);
  assert.equal(every(page => w.queries.chat(owner, busy, page)).length, 100 - 34 + 17);
  // A restriction counts in its own project only, in both directions.
  assert.throws(() => w.posting.post(ben, chat("there", undefined, busy)), /Project chat restricted/);
  assert.equal(w.posting.post(ben, chat("here")).projectId, f.project);
  assert.throws(() => w.posting.post(ann, chat("here")), /Project chat restricted/);
  assertFresh(w, "at the end");
  assert.equal(w.port.whole, 1);
  assert.equal(w.port.named, w.journal.all().length, "each record was handed out once");
});

test("a hide, a restriction and a reversal written by another host apply on the very next call", () => {
  const w = world(), other = w.services(w.journal);
  const post = w.posting.post(ann, chat("first"));
  const shown = () => w.queries.chat(ben, f.project).items.map(item => item.id);
  assert.deepEqual(shown(), [post.id]);
  other.moderation.moderate(bark, hide("outside-hide", post.id));
  assert.deepEqual(shown(), []);
  assert.throws(() => w.moderation.moderate(bark, hide("outside-hide", post.id)), /Duplicate journal record/);
  other.moderation.moderate(bark, restrict("outside-restrict", ann.principalId));
  w.time.now += 2;
  assert.throws(() => w.posting.post(ann, chat("second")), /Project chat restricted/);
  other.moderation.reverse(bark, "outside-reverse", "outside-restrict", "bark-moderator", "synthetic correction");
  assert.equal(w.posting.post(ann, chat("second")).authorId, ann.principalId);
  other.moderation.reverse(bark, "outside-show", "outside-hide", "bark-moderator", "synthetic correction");
  assert.equal(shown().length, 2);
  assertFresh(w, "after outside writes");
  assert.equal(w.port.whole, 1);
});

test("a record written during the first full read applies to that very read", () => {
  const w = world(), other = w.services(w.journal);
  const first = other.posting.post(ann, chat("first"));
  other.posting.post(ben, chat("second"));
  const { all } = w.journal;
  let reads = 0;
  // The journal answers with what it had, and another host hides a post before the answer arrives.
  w.journal.all = () => {
    const rows = all.call(w.journal);
    if (reads++ === 0) other.moderation.moderate(bark, hide("meanwhile", first.id));
    return rows;
  };
  w.journal.since = (count, last) => InMemoryCommunityRepository.prototype.since.call(w.journal, count, last, all);
  assert.deepEqual(w.queries.chat(ben, f.project).items.map(post => post.authorId), [ben.principalId]);
  assert.equal(w.port.whole, 1);
  assertFresh(w, "after the write");
});

test("an invalid outside record refuses every later call, and nothing is written behind it", () => {
  const w = world();
  seeded(w);
  look(w);
  w.journal.append({ id: "outside-good", kind: "moderation", action: { ...restrict("outside-good", ben.principalId), actorId: bark.principalId, createdAt: w.time.now } });
  w.journal.append({ id: "outside-bad", kind: "reversal", actionId: "missing",
    reversal: { actorId: bark.principalId, role: "bark-moderator", reason: "synthetic correction", createdAt: w.time.now } });
  const length = w.journal.all().length, refusal = /Active moderation action required/;
  assert.throws(() => replayCommunity(w.journal.all()), refusal);
  for (let i = 0; i < 3; i++) {
    for (const result of look(w)) assert.match((result as { refused: string }).refused, refusal);
    assert.throws(() => w.posting.post(owner, chat("behind")), refusal);
    assert.throws(() => w.moderation.moderate(bark, hide("behind", "missing")), refusal);
    assert.throws(() => w.moderation.reviewCase(reviewer, f.project + "-appeal"), refusal);
  }
  assert.equal(w.journal.all().length, length);
  assert.equal(w.port.whole, 1);
});

test("a port that cannot vouch for a replay is read in full each time", () => {
  const w = world(), { all, since } = w.port;
  seeded(w);
  const calls = (expected: number, label: string) => {
    const before = w.port.whole;
    w.queries.chat(ann, f.project);
    w.queries.audit(bark, f.project);
    assert.equal(w.port.whole - before, expected, label);
  };
  calls(0, "vouched for");
  w.port.since = () => undefined;
  calls(2, "answers nothing");
  Reflect.deleteProperty(w.port, "since");
  calls(2, "has no since");
  assertFresh(w, "without since");
  w.port.since = since;
  // A replaced reader decides what the journal contains. Nothing that it said stays behind.
  const forged = w.journal.all().filter(record => record.kind === "post");
  w.port.all = () => forged;
  assert.equal(w.queries.audit(bark, f.project).items.length, forged.length);
  assert.equal(w.queries.ownModeration(ann, f.project).items.length, 0);
  w.port.all = all;
  assertFresh(w, "with its own reader again");
  // A failed read is an error, never an older answer. The next call reads again.
  Reflect.deleteProperty(w.port, "since");
  w.port.all = () => { throw new Error("synthetic read failure"); };
  assert.throws(() => w.queries.chat(ann, f.project), /synthetic read failure/);
  w.port.all = all;
  w.port.since = since;
  assertFresh(w, "after a failed read");
  calls(0, "kept again");
});

test("a reopened journal file gives the same views and goes on from there", () => {
  const dir = mkdtempSync(join(tmpdir(), "community-kept-"));
  try {
    const open = () => new FileCommunityRepository<CommunityRecord>(join(dir, "journal.synthetic.jsonl"), () => new Date(f.now * 1000).toISOString());
    const first = world(open());
    seeded(first);
    const expected = look(first);
    const second = world(open());
    second.time.now = first.time.now;
    assert.deepEqual(look(second), expected);
    second.moderation.decide(reviewer, "after-reopen", f.project + "-appeal", "overturned", "synthetic review");
    assert.equal(second.queries.chat(ben, f.project).items.length, 2);
    assertFresh(second, "after the reopen");
    assert.deepEqual([first.port.whole, second.port.whole], [1, 1]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("launch announcements keep their exact labels on one shared replay", () => {
  const port = counted(memory()), clock = () => f.now, iso = () => new Date(f.now * 1000).toISOString();
  const creator = f.actor("synthetic-creator", [{ role: "creator", projectId: f.project }]);
  const token = { status: "observed", value: { chain: "synthetic-chain", address: "synthetic-mint" },
    evidence: { id: "synthetic-evidence", source: "synthetic", observedAt: "2026-01-01T00:00:00Z" } } as const;
  const options = (journal: Journal): LaunchAnnouncementOptions => ({ synthetic: true, journal, preferences: PreferenceStore.memory(iso),
    tokenOf: () => token, content: new CreatorContent({ synthetic: true, clock, ownerOf: () => creator.principalId, existingTickers: () => [] }) });
  const workspace = { synthetic: true, slaSeconds: { low: 1000, medium: 100, high: 10 }, reviewers: { isAssigned: () => true } } as const;
  const backend = SocialBackend.memory(clock, { workspace, announcements: options(port) });
  backend.service.upsertProfile(creator, { handle: "creator", displayName: "Synthetic creator", bio: "", privacy: { visibility: "public" } });
  const { scheduler, queries, profile } = backend.announcements!;
  for (const id of ["first", "second"]) {
    scheduler.save(creator.principalId, f.project, id, "save-" + id, { expectedVersion: 0, text: "Synthetic update " + id, publishAt: f.now });
    scheduler.publish(creator.principalId, f.project, id, "publish-" + id, { expectedVersion: 1 });
  }
  const label = (id: string) => scheduler.read(creator.principalId, f.project, id).admission;
  const shown = () => ({ profile: profile(ben, creator.principalId).items.map((post: { content: readonly MarkupNode[] }) => post.content[0]!.text),
    announcements: queries.announcements(ben, f.project).items.map(post => post.content[0]!.text) });
  const both = ["Synthetic update second", "Synthetic update first"];
  assert.deepEqual([label("first"), label("second"), shown()], ["allow", "allow", { profile: both, announcements: both }]);

  const moderation = new ModerationService(port, clock);
  const target = queries.announcements(ben, f.project).items[1]!.id;
  const action: ModerationAction = moderation.moderate(bark, hide("hide-first", target));
  const second = both.slice(0, 1);
  assert.deepEqual([label("first"), label("second"), shown()], ["deny", "allow", { profile: second, announcements: second }]);
  const page = profile(ben, creator.principalId), copy = structuredClone(page);
  assert.ok(!sealed(page), "the page belongs to its caller");
  scramble(page);
  assert.deepEqual(profile(ben, creator.principalId), copy);
  moderation.reverse(bark, "show-first", action.id, "bark-moderator", "synthetic correction");
  assert.deepEqual([label("first"), label("second"), shown()], ["allow", "allow", { profile: both, announcements: both }]);
  assert.equal(port.whole, 1, "scheduler, posting, queries, profile and moderation share one replay");
});
