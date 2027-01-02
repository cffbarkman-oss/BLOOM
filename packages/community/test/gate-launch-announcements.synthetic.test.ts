import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AnnouncementScheduler, announcementModerationTargetId, CommunityQueries, communityPostId, CreatorContent,
  FileCommunityRepository, InMemoryCommunityRepository, ModerationService, PostingService, PreferenceStore,
  SocialBackend } from "../src/index.js";
import type { AbusePolicy, CommunityIdentity, CommunityRecord, CommunityRepository, ContentPolicy, LaunchAnnouncementOptions,
  ModerationAction, ModerationWorkspaceTarget, SocialJournalPaths, WorkspaceAction } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

type Evidence = ReturnType<LaunchAnnouncementOptions["tokenOf"]>;
const project = f.project;
const creator = f.actor("synthetic-creator", [{ role: "creator", projectId: project }]);
// A role grant like this one outlives a transfer. It must not be enough to publish.
const successor = f.actor("synthetic-successor", [{ role: "creator", projectId: project }]);
const reader = f.actor("synthetic-reader");
const moderator = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const text = "Synthetic launch update";
const denied = { name: "CreatorContentError", code: "denied" };
const unavailable = { name: "CreatorContentError", code: "unavailable" };
const conflict = { name: "CreatorContentError", code: "conflict" };
const token: Evidence = { status: "observed", value: { chain: "synthetic-chain", address: "synthetic-mint" },
  evidence: { id: "synthetic-evidence", source: "synthetic", observedAt: "2026-01-01T00:00:00Z" } };
const publicId = (announcementId: string, principalId = creator.principalId, projectId = project) =>
  communityPostId(principalId, projectId, announcementModerationTargetId(projectId, announcementId));
const direct = (idempotencyKey: string, body = text) =>
  ({ projectId: project, kind: "announcement", text: body, source: { origin: "bark" }, idempotencyKey }) as const;

interface Setup {
  readonly journal?: CommunityRepository<CommunityRecord>;
  readonly paths?: SocialJournalPaths;
  readonly contentPolicy?: ContentPolicy;
  readonly abuse?: AbusePolicy;
  readonly at?: number;
  /** False when the social journals already hold the profiles. */
  readonly profiles?: boolean;
}

/** One host. Its catalogue, clock and token observations can change at any time. */
function setup(given: Setup = {}) {
  const host = {
    at: given.at ?? f.now,
    owner: (_projectId: string): string | null => creator.principalId,
    token: (_projectId: string): Evidence => token,
  };
  const clock = () => host.at, iso = () => new Date(host.at * 1000).toISOString();
  const journal = given.journal ?? new InMemoryCommunityRepository<CommunityRecord>(iso);
  const preferences = PreferenceStore.memory(iso);
  const content = new CreatorContent({ synthetic: true, clock, ownerOf: id => host.owner(id), existingTickers: () => [] });
  const options = {
    workspace: { synthetic: true, slaSeconds: { low: 1000, medium: 100, high: 10 },
      reviewers: { isAssigned: (actor: string) => actor === reviewer.principalId } },
    announcements: { synthetic: true, content, tokenOf: (id: string) => host.token(id), journal, preferences,
      contentPolicy: given.contentPolicy, ...(given.abuse ? { abuse: { policy: given.abuse } } : {}) },
  } as const;
  const backend = given.paths ? SocialBackend.file(given.paths, clock, options) : SocialBackend.memory(clock, options);
  if (given.profiles !== false) {
    for (const [actor, handle] of [[creator, "creator"], [successor, "successor"], [reader, "reader"]] as const) {
      backend.service.upsertProfile(actor, { handle, displayName: "Synthetic " + handle, bio: "", privacy: { visibility: "public" } });
    }
  }
  const { scheduler, posting, queries, profile } = backend.announcements!;
  let cases = 0;
  return {
    host, journal, preferences, content, backend, scheduler, posting, queries, profile, clock,
    save: (id: string, body = text, publishAt: number | null = host.at) =>
      scheduler.save(creator.principalId, project, id, "save-" + id, { expectedVersion: 0, text: body, publishAt }),
    publish: (id: string, retryKey = "publish-" + id) =>
      scheduler.publish(creator.principalId, project, id, retryKey, { expectedVersion: 1 }),
    read: (id: string) => scheduler.read(creator.principalId, project, id),
    /** Files a report and decides it. Returns the report id. */
    act(target: ModerationWorkspaceTarget, action: WorkspaceAction): string {
      const reportId = "synthetic-report-" + ++cases;
      backend.workspace!.report(reader, { id: reportId, target, reasonCode: "scam-report", policyArea: "community",
        severity: "low", evidenceRefs: [] });
      backend.workspace!.decide(moderator, { reportId, id: reportId + "-decision", action, reason: "Synthetic review" });
      return reportId;
    },
    overturn(reportId: string): void {
      backend.workspace!.appeal(creator, { reportId, id: reportId + "-appeal", reason: "Synthetic appeal" });
      backend.workspace!.reviewAppeal(reviewer, { reportId, id: reportId + "-review", outcome: "overturned", reason: "Synthetic review" });
    },
    /** Ids in every place where the public can meet an announcement. */
    shown(viewer: CommunityIdentity = reader) {
      return {
        announcements: queries.announcements(viewer, project).items.map(post => post.id),
        feed: queries.feed(viewer, project).items.flatMap(event => event.kind === "community-post" ? [event.payload.post.id] : []),
        profile: profile(viewer, creator.principalId).items.map(post => post.id),
        social: backend.service.feed(viewer, "profile", creator.principalId).items.map(post => post.id),
      };
    },
  };
}
const everywhere = (...ids: string[]) => ({ announcements: ids, feed: ids, profile: ids, social: [] });
const posts = (journal: CommunityRepository<CommunityRecord>) => journal.all().filter(record => record.kind === "post").length;

function directory(t: { after: (fn: () => void) => void }): SocialJournalPaths & { readonly community: string } {
  const dir = mkdtempSync(join(tmpdir(), "bark-launch-announcements-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (name: string) => join(dir, name + ".synthetic.jsonl");
  return { domain: path("domain"), moderation: path("moderation"), consent: path("consent"), workspace: path("workspace"),
    community: path("community") };
}
const fileJournal = (path: string) => new FileCommunityRepository<CommunityRecord>(path, () => new Date(f.now * 1000).toISOString());

test("a scheduled announcement is private until its creator publishes it, then public everywhere", () => {
  const s = setup();
  assert.equal(s.save("draft", "Synthetic draft", null).status, "draft");
  assert.equal(s.save("first", text, f.now + 10).status, "scheduled");
  assert.deepEqual(s.shown(), everywhere());
  assert.throws(() => s.publish("first", "early"), conflict);
  s.host.at += 10;
  assert.equal(s.read("first").status, "due");
  assert.deepEqual(s.shown(), everywhere());
  assert.equal(s.journal.all().length, 0);

  const published = s.publish("first");
  assert.equal(published.status, "published-local");
  assert.equal(published.admission, "allow");
  assert.deepEqual(published.publication, { version: 1, publishedAt: f.now + 10 });
  assert.equal(published.moderationTargetId, publicId("first"));
  assert.deepEqual(s.shown(), everywhere(publicId("first")));
  const [post] = s.queries.announcements(reader, project).items;
  assert.equal(post!.authorId, creator.principalId);
  assert.equal(post!.authorRole, "creator");
  assert.equal(post!.createdAt, f.now + 10);
  assert.deepEqual(post!.content, [{ kind: "text", text }]);
  // An exact retry and a second publish add nothing. The draft stays private.
  assert.deepEqual(s.publish("first"), published);
  assert.throws(() => s.publish("first", "again"), conflict);
  assert.equal(s.journal.all().length, 1);
});

test("only the current creator can schedule or publish, whatever role grant is presented", () => {
  const s = setup();
  s.save("first");
  const steal = (principalId: string) => s.scheduler.publish(principalId, project, "first", "steal", { expectedVersion: 1 });
  assert.throws(() => steal(successor.principalId), denied);
  assert.throws(() => s.scheduler.save(successor.principalId, project, "other", "save", { expectedVersion: 0, text, publishAt: f.now }), denied);
  assert.throws(() => s.posting.post(successor, direct("one")), { name: "PostingDenied", code: "denied", reasons: ["Current creator required"] });

  // The project moves. The former creator keeps the grant and a due announcement, and can use neither.
  s.host.owner = () => successor.principalId;
  assert.throws(() => s.publish("first"), denied);
  assert.throws(() => s.posting.post(creator, direct("one")), { name: "PostingDenied", code: "denied" });
  s.host.owner = () => null;
  assert.throws(() => s.publish("first"), denied);
  assert.throws(() => s.posting.post(creator, direct("one")), { name: "PostingDenied", code: "denied" });
  assert.equal(s.journal.all().length, 0);

  // The new creator can publish although the former one's private history stays pinned.
  s.host.owner = () => successor.principalId;
  assert.throws(() => s.scheduler.read(successor.principalId, project, "first"), denied);
  const post = s.posting.post(successor, direct("one"));
  assert.deepEqual(s.shown().announcements, [post.id]);
  // Chat needs no creator and is not gated.
  assert.equal(s.posting.post(reader, { ...direct("chat"), kind: "chat" }).kind, "chat");
});

test("a former creator's announcement stays readable, and a replay of it needs current permission", () => {
  const s = setup();
  const post = s.posting.post(creator, direct("one"));
  assert.deepEqual(s.posting.post(creator, direct("one")), post);
  s.host.owner = () => successor.principalId;
  assert.throws(() => s.posting.post(creator, direct("one")), { name: "PostingDenied", code: "denied" });
  assert.deepEqual(s.shown(), everywhere(post.id));
  // The author stays the affected person. A later decision still works.
  s.act({ kind: "post", id: post.id }, "hide");
  assert.deepEqual(s.shown(), everywhere());
});

test("every account restriction by Bark moderation refuses scheduled and direct announcements", () => {
  const account = { kind: "profile", id: creator.principalId } as const;
  for (const action of ["restrict-posting", "hide", "remove-from-listing"] as const) {
    const s = setup();
    s.save("first");
    const report = s.act(account, action);
    assert.equal(s.read("first").status, "held", action);
    assert.equal(s.read("first").admission, "deny", action);
    assert.throws(() => s.publish("first"), denied, action);
    assert.throws(() => s.posting.post(creator, direct("one")), { name: "PostingDenied", code: "denied",
      reasons: ["Account restricted by moderation"] }, action);
    assert.equal(s.journal.all().length, 0, action);
    s.overturn(report);
    assert.equal(s.publish("first").status, "published-local", action);
  }
});

test("a chat restriction stops announcements only if a Bark moderator placed it, not a project moderator", () => {
  const s = setup();
  const service = new ModerationService(s.journal, s.clock);
  const restrict = (actor: CommunityIdentity, role: ModerationAction["role"]) => service.moderate(actor, { id: "restrict-" + role,
    projectId: project, role, action: "restrict", target: { kind: "participant", principalId: creator.principalId },
    ground: "spam", reason: "Synthetic review" });
  // Project moderators hold no permission over announcements and must not gain one this way.
  restrict(f.actor("synthetic-project-moderator", [{ role: "project-moderator", projectId: project }]), "project-moderator");
  s.save("first");
  assert.equal(s.publish("first").status, "published-local");
  restrict(moderator, "bark-moderator");
  s.save("second", "Second synthetic update");
  assert.equal(s.read("second").status, "held");
  assert.throws(() => s.publish("second"), denied);
  // The restriction is about new posts. The published one stays public and says so.
  assert.equal(s.read("first").status, "published-local");
  assert.deepEqual(s.shown(), everywhere(publicId("first")));
  service.reverse(moderator, "synthetic-reversal", "restrict-bark-moderator", "bark-moderator", "Synthetic reversal");
  assert.equal(s.publish("second").status, "published-local");
});

test("an unknown creator, token or moderation state is a labelled refusal, never a publication", () => {
  const observed = token as Extract<Evidence, { status: "observed" }>;
  const unknown: [string, (host: ReturnType<typeof setup>["host"]) => void][] = [
    ["token unknown", host => { host.token = () => ({ status: "unknown" }); }],
    ["token unavailable", host => { host.token = () => ({ status: "unavailable", reason: "synthetic" }); }],
    ["token read fails", host => { host.token = () => { throw new Error("synthetic"); }; }],
    ["token no longer observed", host => { host.token = () => ({ ...observed, status: "unavailable", reason: "synthetic" }) as never; }],
    ["token missing", host => { host.token = () => undefined as never; }],
    ["token without address", host => { host.token = () => ({ ...observed, value: { chain: "synthetic-chain", address: " " } }); }],
    ["token without chain", host => { host.token = () => ({ ...observed, value: { chain: 1 as never, address: "synthetic-mint" } }); }],
  ];
  for (const [label, change] of unknown) {
    const s = setup();
    s.save("first");
    change(s.host);
    assert.equal(s.read("first").status, "held", label);
    assert.equal(s.read("first").admission, "unavailable", label);
    assert.throws(() => s.publish("first"), unavailable, label);
    assert.throws(() => s.posting.post(creator, direct("one")), { name: "PostingDenied", code: "unavailable",
      reasons: ["Launched token unknown"] }, label);
    assert.equal(s.journal.all().length, 0, label);
    s.host.token = () => token;
    assert.equal(s.publish("first").status, "published-local", label);
  }
  for (const owner of [() => { throw new Error("synthetic"); }, () => undefined as never, () => "not a principal", () => 7 as never]) {
    const s = setup();
    s.save("first");
    s.host.owner = owner;
    assert.throws(() => s.publish("first"), { name: "CreatorContentError" });
    assert.throws(() => s.posting.post(creator, direct("one")), { name: "PostingDenied", code: "unavailable",
      reasons: ["Current creator unknown"] });
    assert.equal(s.journal.all().length, 0);
  }
});

test("unreadable moderation refuses publication, and then public reads fail instead of looking empty", () => {
  const s = setup();
  s.save("first");
  s.publish("first");
  s.save("second", "Second synthetic update");
  const { workspace } = s.backend;
  workspace!.view = () => { throw new Error("synthetic journal failure"); };
  assert.equal(s.read("first").admission, "unavailable");
  assert.equal(s.read("second").admission, "unavailable");
  assert.throws(() => s.publish("second"), unavailable);
  assert.throws(() => s.posting.post(creator, direct("one")), { name: "PostingDenied", code: "unavailable" });
  assert.throws(() => s.queries.announcements(reader, project));
  assert.throws(() => s.queries.feed(reader, project));
  assert.throws(() => s.profile(reader, creator.principalId));
  assert.equal(s.journal.all().length, 1);
});

test("the creator and moderation are asked again just before the write", () => {
  // The content policy callback runs after the first check and before the write.
  const during = (change: (s: ReturnType<typeof setup>) => void) => {
    let armed = false;
    const s: ReturnType<typeof setup> = setup({ contentPolicy: { decide: () => {
      if (armed) { armed = false; change(s); }
      return { decision: "allow", reasons: ["synthetic policy fixture"] };
    } } });
    s.save("first");
    armed = true;
    return s;
  };
  const moved = during(s => { s.host.owner = () => successor.principalId; });
  assert.throws(() => moved.publish("first"), denied);
  const lost = during(s => { s.host.token = () => ({ status: "unknown" }); });
  assert.throws(() => lost.publish("first"), unavailable);
  const restricted = during(s => { s.act({ kind: "profile", id: creator.principalId }, "restrict-posting"); });
  assert.throws(() => restricted.publish("first"), denied);
  for (const s of [moved, lost, restricted]) assert.equal(posts(s.journal), 0);
  moved.host.owner = () => creator.principalId;
  // No refusal left a marker or used the retry key.
  assert.equal(moved.read("first").publication, null);
  assert.equal(moved.publish("first").status, "published-local");

  // A copy that is published and removed while the call runs is seen too.
  const copied = during(s => {
    const copy = s.posting.post(creator, direct("copy"));
    s.act({ kind: "post", id: copy.id }, "hide");
  });
  assert.throws(() => copied.publish("first"), denied);
  assert.equal(posts(copied.journal), 1);
  assert.deepEqual(copied.shown(), everywhere());
});

test("removal takes an announcement out of every public read, and no retry or copy brings it back", () => {
  const removals: [string, (s: ReturnType<typeof setup>, id: string) => () => void][] = [
    ...(["hide", "remove-from-listing"] as const).map(action =>
      ["workspace " + action, (s: ReturnType<typeof setup>, id: string) => {
        const report = s.act({ kind: "post", id }, action);
        return () => s.overturn(report);
      }] as [string, (s: ReturnType<typeof setup>, id: string) => () => void]),
    ...(["hide", "remove"] as const).map(action =>
      ["community " + action, (s: ReturnType<typeof setup>, id: string) => {
        const service = new ModerationService(s.journal, s.clock);
        service.moderate(moderator, { id: "synthetic-action", projectId: project, role: "bark-moderator", action,
          target: { kind: "post", postId: id }, ground: "scam-report", reason: "Synthetic review" });
        return () => service.reverse(moderator, "synthetic-reversal", "synthetic-action", "bark-moderator", "Synthetic reversal");
      }] as [string, (s: ReturnType<typeof setup>, id: string) => () => void]),
  ];
  for (const [label, remove] of removals) {
    const s = setup();
    s.save("first");
    s.save("copy", "Synthetic   launch **update**", f.now + 1000);
    s.save("other", "Another synthetic update");
    s.publish("first");
    s.publish("other");
    assert.deepEqual(s.shown(), everywhere(publicId("other"), publicId("first")), label);
    const restore = remove(s, publicId("first"));
    assert.deepEqual(s.shown(), everywhere(publicId("other")), label);
    assert.deepEqual(s.shown(creator), everywhere(publicId("other")), label);
    const count = posts(s.journal);

    // The exact retry reports the present state and restores nothing.
    const retried = s.publish("first");
    assert.equal(retried.status, "held", label);
    assert.equal(retried.admission, "deny", label);
    assert.deepEqual(retried.publication, { version: 1, publishedAt: f.now }, label);
    // Past the duplicate window, neither a scheduled copy nor a direct one gets through.
    s.host.at += 1000;
    assert.equal(s.read("copy").status, "held", label);
    assert.throws(() => s.publish("copy"), denied, label);
    const removed = { name: "PostingDenied", code: "denied", reasons: ["Announcement removed by moderation"] };
    assert.throws(() => s.posting.post(creator, direct("again")), removed, label);
    assert.throws(() => s.posting.post(creator, { ...direct("from-x"),
      source: { origin: "x", post: { postId: "123", claimedHandle: "synthetic" } } }), removed, label);
    const replay = announcementModerationTargetId(project, "first");
    assert.throws(() => s.posting.post(creator, direct(replay)), removed, label);
    assert.equal(posts(s.journal), count, label);
    assert.deepEqual(s.shown(), everywhere(publicId("other")), label);

    // Only moderation itself gives it back.
    restore();
    assert.deepEqual(s.shown(), everywhere(publicId("other"), publicId("first")), label);
    assert.equal(s.read("first").status, "published-local", label);
    assert.equal(s.publish("copy").status, "published-local", label);
  }
});

test("a removed profile takes its announcements out of public reads, but a posting restriction does not", () => {
  for (const [action, visible] of [["hide", false], ["remove-from-listing", false], ["restrict-posting", true]] as const) {
    const s = setup();
    s.save("first");
    s.publish("first");
    s.act({ kind: "profile", id: creator.principalId }, action);
    assert.deepEqual(s.shown(), visible ? everywhere(publicId("first")) : everywhere(), action);
    assert.equal(s.read("first").status, visible ? "published-local" : "held", action);
  }
});

test("a reader's mute and block and the creator's privacy apply to the profile feed", () => {
  const s = setup();
  s.save("first");
  s.publish("first");
  s.preferences.set(reader, creator.principalId, "mute", true);
  assert.deepEqual(s.shown(), everywhere());
  s.preferences.set(reader, creator.principalId, "mute", false);
  s.preferences.set(reader, creator.principalId, "block", true);
  assert.deepEqual(s.shown(), everywhere());
  s.preferences.set(reader, creator.principalId, "block", false);
  s.backend.service.preference(creator, reader.principalId, "block", true);
  assert.deepEqual(s.profile(reader, creator.principalId).items, []);
  s.backend.service.preference(creator, reader.principalId, "block", false);
  assert.equal(s.profile(reader, creator.principalId).items.length, 1);
  // A private profile must not list which projects the person runs. The project page still shows it.
  s.backend.service.upsertProfile(creator, { handle: "creator", displayName: "Synthetic creator", bio: "", privacy: { visibility: "private" } });
  assert.deepEqual(s.profile(reader, creator.principalId).items, []);
  assert.equal(s.queries.announcements(reader, project).items.length, 1);
});

test("a profile feed holds that creator's announcements from every project and nothing else", () => {
  const s = setup();
  s.save("first");
  s.publish("first");
  s.posting.post({ ...creator, chatProjects: [project] }, { ...direct("chat", "Synthetic chat"), kind: "chat" });
  const elsewhere = s.posting.post(f.actor(creator.principalId, [{ role: "creator", projectId: f.otherProject }]),
    { ...direct("elsewhere"), projectId: f.otherProject });
  s.host.owner = () => successor.principalId;
  const theirs = s.posting.post(successor, direct("theirs", "Synthetic successor update"));
  assert.deepEqual(s.profile(reader, creator.principalId).items.map(post => post.id), [elsewhere.id, publicId("first")]);
  assert.deepEqual(s.profile(reader, successor.principalId).items, [theirs]);
});

test("private announcements cannot be reported or probed, nor can removed ones be reported", () => {
  const s = setup();
  s.save("first", text, f.now + 10);
  const report = (id: string, target: string) => s.backend.workspace!.report(reader, { id, target: { kind: "post", id: target },
    reasonCode: "spam", policyArea: "community", severity: "low", evidenceRefs: [] });
  for (const target of [publicId("first"), announcementModerationTargetId(project, "first")]) {
    assert.throws(() => report("synthetic-probe", target), { code: "denied" });
  }
  s.host.at += 10;
  s.publish("first");
  s.act({ kind: "post", id: publicId("first") }, "hide");
  assert.throws(() => report("synthetic-again", publicId("first")), { code: "denied" });
  const chat = s.posting.post(reader, { ...direct("chat"), kind: "chat" });
  assert.throws(() => report("synthetic-chat", chat.id), { code: "denied" });
  // A social post is still found through the same workspace.
  const social = s.backend.service.publish(creator, { kind: "ruff", text: "Synthetic post", link: { kind: "asset", id: "synthetic-mint" }, visibility: "public" });
  assert.equal(report("synthetic-social", social.id).id, "synthetic-social");
});

test("removals leave no gap in a page, and a cursor survives the removal of its item", () => {
  const s = setup();
  const ids = [0, 1, 2, 3, 4].map(index => s.posting.post(creator, direct("key-" + index, "Synthetic update " + index)).id).reverse();
  s.act({ kind: "post", id: ids[1]! }, "hide");
  s.act({ kind: "post", id: ids[4]! }, "remove-from-listing");
  const reads = {
    announcements: (options: { limit: number; cursor?: string }) => s.queries.announcements(reader, project, options),
    profile: (options: { limit: number; cursor?: string }) => s.profile(reader, creator.principalId, options),
  };
  for (const [label, read] of Object.entries(reads)) {
    const first = read({ limit: 2 });
    assert.deepEqual(first.items.map(post => post.id), [ids[0], ids[2]], label);
    const rest = read({ limit: 2, cursor: first.nextCursor });
    assert.deepEqual(rest.items.map(post => post.id), [ids[3]], label);
    // The last post is removed, so there is no promise of another page.
    assert.equal(rest.nextCursor, undefined, label);
    assert.equal(read({ limit: 3 }).nextCursor, undefined, label);
  }
  const { nextCursor } = s.queries.announcements(reader, project, { limit: 2 });
  s.act({ kind: "post", id: ids[2]! }, "hide");
  assert.deepEqual(s.queries.announcements(reader, project, { limit: 2, cursor: nextCursor }).items.map(post => post.id), [ids[3]]);
  assert.deepEqual(s.queries.feed(reader, project, { limit: 1 }).items.map(event => event.sequence), [5]);
});

test("a page reads on past more removed announcements than one inner page can hold", () => {
  const s = setup();
  // One more than the largest inner page. Reads are newest first.
  const ids = Array.from({ length: 201 }, (_, index) => "synthetic-post-" + index);
  for (const id of ids) s.journal.append(f.post("announcement", id));
  const workspace = s.backend.workspace!, view = workspace.view.bind(workspace);
  workspace.view = () => ({ ...view(), isHidden: target => target.kind === "post" && target.id !== ids[0] });
  assert.deepEqual(s.queries.announcements(reader, project, { limit: 1 }).items.map(post => post.id), [ids[0]]);
  assert.equal(s.queries.announcements(reader, project, { limit: 1 }).nextCursor, undefined);
  assert.equal(s.queries.feed(reader, project, { limit: 1 }).items.length, 1);
  workspace.view = () => ({ ...view(), isHidden: target => target.kind === "post" });
  assert.deepEqual(s.queries.announcements(reader, project, { limit: 1 }), { items: [] });
});

test("after a restart a removed announcement stays removed, and a published one is not posted twice", t => {
  const paths = directory(t);
  const { community, ...social } = paths;
  const before = setup({ paths: social, journal: fileJournal(community) });
  before.save("first");
  before.publish("first");
  before.save("second", "Second synthetic update");
  before.publish("second");
  before.act({ kind: "post", id: publicId("first") }, "hide");
  const stored = before.journal.all();

  // The scheduler forgets its private history. The creator schedules the same announcements again.
  const after = setup({ paths: social, journal: fileJournal(community), at: f.now + 5000, profiles: false });
  assert.deepEqual(after.shown(), everywhere(publicId("second")));
  assert.equal(after.save("first").status, "held");
  assert.throws(() => after.publish("first"), denied);
  after.save("second", "Second synthetic update");
  const again = after.publish("second");
  assert.equal(again.status, "published-local");
  assert.deepEqual(again.publication, { version: 1, publishedAt: f.now });
  assert.deepEqual(after.journal.all(), stored);
  assert.deepEqual(after.shown(), everywhere(publicId("second")));

  // A published announcement cannot be rewritten through a second schedule.
  const rewrite = setup({ paths: social, journal: fileJournal(community), at: f.now + 5000, profiles: false });
  rewrite.save("second", "Rewritten synthetic update");
  assert.throws(() => rewrite.publish("second"), conflict);
  assert.deepEqual(rewrite.journal.all(), stored);
});

test("a write with an unknown outcome claims no publication and is found by id after a reopen", () => {
  for (const landed of [true, false]) {
    const journal = new InMemoryCommunityRepository<CommunityRecord>(() => new Date(f.now * 1000).toISOString());
    const flaky: CommunityRepository<CommunityRecord> = {
      append(record) { if (landed) journal.append(record); throw new Error("synthetic disk failure"); },
      get: id => journal.get(id), all: () => journal.all(),
    };
    const broken = setup({ journal: flaky });
    broken.save("first");
    assert.throws(() => broken.publish("first"), unavailable);
    assert.equal(broken.read("first").publication, null);
    // No blind second write from this instance.
    assert.throws(() => broken.publish("first"), unavailable);
    assert.equal(broken.read("first").admission, "unavailable");
    assert.equal(journal.all().length, landed ? 1 : 0);

    const reopened = setup({ journal, at: f.now + 500 });
    reopened.save("first");
    assert.deepEqual(reopened.publish("first").publication, { version: 1, publishedAt: landed ? f.now : f.now + 500 });
    assert.equal(journal.all().length, 1);
    assert.deepEqual(reopened.shown(), everywhere(publicId("first")));
  }
});

test("an announcement that the abuse check holds is stored, labelled held and shown to no one", () => {
  const s = setup({ abuse: { synthetic: true, windowSeconds: 60, duplicateWindowSeconds: 60, massMentionMin: 3, addressEdgeLength: 4,
    shortenerHosts: [], protectedHosts: [], roomMax: 100, newAccountSeconds: 60, newAccountMax: 100, slowModeSeconds: 1 } });
  s.save("spam", "Synthetic call to @one @two @three");
  const held = s.publish("spam");
  assert.equal(held.status, "held");
  assert.equal(held.admission, "hold");
  assert.deepEqual(held.publication, { version: 1, publishedAt: f.now });
  assert.equal(posts(s.journal), 1);
  assert.deepEqual(s.shown(), everywhere());
  assert.deepEqual(s.shown(creator), everywhere());
  s.save("plain");
  assert.equal(s.publish("plain").status, "published-local");
  assert.deepEqual(s.shown(), everywhere(publicId("plain")));
});

test("announcements stored before the gate stay as they are, readable and open to moderation", () => {
  const journal = new InMemoryCommunityRepository<CommunityRecord>(() => new Date(f.now * 1000).toISOString());
  const plain = new PostingService(journal, () => f.now);
  const old = plain.post(creator, direct("old"));
  const chat = plain.post(reader, { ...direct("chat", "Synthetic chat"), kind: "chat" });
  const stored = structuredClone(journal.all());
  const s = setup({ journal });
  assert.deepEqual(s.shown(), { ...everywhere(old.id), feed: [chat.id, old.id] });
  assert.deepEqual(s.queries.chat(reader, project).items, [chat]);
  const untouched = new CommunityQueries(journal, s.preferences);
  assert.deepEqual(s.queries.announcements(reader, project), untouched.announcements(reader, project));
  assert.deepEqual(s.queries.feed(reader, project), untouched.feed(reader, project));
  s.act({ kind: "post", id: old.id }, "hide");
  assert.deepEqual(s.shown(), { ...everywhere(), feed: [chat.id] });
  assert.deepEqual(journal.all(), stored);
});

test("without the gate, a new key still cannot repost an announcement that moderation removed", () => {
  let at: number = f.now;
  const journal = new InMemoryCommunityRepository<CommunityRecord>(() => new Date(at * 1000).toISOString());
  const plain = new PostingService(journal, () => at), service = new ModerationService(journal, () => at);
  const first = plain.post(creator, direct("one"));
  service.moderate(moderator, { id: "synthetic-remove", projectId: project, role: "bark-moderator", action: "remove",
    target: { kind: "post", postId: first.id }, ground: "scam-report", reason: "Synthetic review" });
  at += 100_000;
  assert.throws(() => plain.post(creator, direct("two")), /removed by moderation/);
  assert.equal(posts(journal), 1);
  // Not affected: other words, another project, chat, the words of a hidden chat, and a reversal.
  plain.post(creator, direct("three", "Different synthetic update"));
  plain.post(creator, { ...direct("four"), kind: "chat" });
  const chat = plain.post(creator, { ...direct("chat", "Synthetic hidden words"), kind: "chat" });
  service.moderate(moderator, { id: "synthetic-hide-chat", projectId: project, role: "bark-moderator", action: "hide",
    target: { kind: "post", postId: chat.id }, ground: "spam", reason: "Synthetic review" });
  assert.equal(plain.post(creator, direct("six", "Synthetic hidden words")).kind, "announcement");
  const elsewhere = f.actor(creator.principalId, [{ role: "creator", projectId: f.otherProject }]);
  plain.post(elsewhere, { ...direct("five"), projectId: f.otherProject });
  service.reverse(moderator, "synthetic-reversal", "synthetic-remove", "bark-moderator", "Synthetic reversal");
  assert.equal(plain.post(creator, direct("two")).kind, "announcement");
});

test("a configuration without a moderation workspace or a real content service is refused", () => {
  const s = setup();
  const announcements: LaunchAnnouncementOptions = { synthetic: true, content: s.content, tokenOf: () => token,
    journal: s.journal, preferences: s.preferences };
  assert.throws(() => SocialBackend.memory(s.clock, { announcements }), /require a moderation workspace/);
  const workspace = { synthetic: true, slaSeconds: { low: 3, medium: 2, high: 1 } } as const;
  for (const broken of [{ synthetic: false }, { content: {} }, { tokenOf: null }, { preferences: {} }]) {
    assert.throws(() => SocialBackend.memory(s.clock, { workspace, announcements: { ...announcements, ...broken } as never }), unavailable);
  }
  assert.equal(SocialBackend.memory(s.clock, { workspace }).announcements, undefined);
  // The creator routes need this: one content service and one workspace.
  assert.ok(s.scheduler instanceof AnnouncementScheduler);
  assert.equal(s.scheduler.content, s.content);
  assert.equal(s.scheduler.moderation, s.backend.workspace);
});

test("outside the test profile nothing is published and every stored announcement is withheld", t => {
  const paths = directory(t);
  const { community, ...social } = paths;
  const before = setup({ paths: social, journal: fileJournal(community) });
  before.save("first");
  before.publish("first");
  assert.equal(before.shown().announcements.length, 1);
  const script = `
    import { CreatorContent, FileCommunityRepository, InMemoryCommunityRepository, PreferenceStore, SocialBackend } from ${JSON.stringify(new URL("../src/index.js", import.meta.url).href)};
    const { paths, creator, reader, project, now, token } = JSON.parse(process.argv[1]);
    const { community, ...social } = paths, clock = () => now, iso = () => new Date(now * 1000).toISOString();
    const content = new CreatorContent({ synthetic: true, clock, ownerOf: () => creator.principalId, existingTickers: () => [] });
    const journal = new FileCommunityRepository(community, iso);
    const { announcements } = SocialBackend.file(social, clock, {
      workspace: { synthetic: true, slaSeconds: { low: 3, medium: 2, high: 1 } },
      announcements: { synthetic: true, content, tokenOf: () => token, journal, preferences: PreferenceStore.memory(iso) } });
    const { scheduler, posting, queries, profile } = announcements;
    // The approval can end while a publication runs. The scheduler must report that, not a plain failure.
    const late = SocialBackend.memory(clock, {
      workspace: { synthetic: true, slaSeconds: { low: 3, medium: 2, high: 1 } },
      announcements: { synthetic: true, content, tokenOf: () => token, preferences: PreferenceStore.memory(iso),
        journal: new InMemoryCommunityRepository(iso), contentPolicy: { decide() {
          Object.assign(process.env, { BARK_FRONTIER_PROFILE: "devnet" });
          return { decision: "allow", reasons: ["synthetic policy fixture"] }; } } } }).announcements.scheduler;
    const code = run => { try { run(); return "published"; } catch (error) { return error.code; } };
    scheduler.save(creator.principalId, project, "second", "save", { expectedVersion: 0, text: "Second synthetic update", publishAt: now });
    console.log(JSON.stringify({
      announcements: queries.announcements(reader, project).items, feed: queries.feed(reader, project).items,
      profile: profile(reader, creator.principalId).items,
      publish: code(() => scheduler.publish(creator.principalId, project, "second", "publish", { expectedVersion: 1 })),
      post: code(() => posting.post(creator, { projectId: project, kind: "announcement", text: "Synthetic", source: { origin: "bark" }, idempotencyKey: "one" })),
      stored: journal.all().length,
      late: (late.save(creator.principalId, project, "late", "save", { expectedVersion: 0, text: "Late synthetic update", publishAt: now }),
        code(() => late.publish(creator.principalId, project, "late", "publish", { expectedVersion: 1 }))) }));`;
  const input = JSON.stringify({ paths, creator, reader, project, now: f.now, token });
  for (const [profile, expected] of [
    ["devnet", { announcements: [], feed: [], profile: [], publish: "compliance-pending", post: "compliance-pending", stored: 1, late: "compliance-pending" }],
    ["test", null],
  ] as const) {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script, input],
      { encoding: "utf8", env: { BARK_FRONTIER_PROFILE: profile } });
    assert.equal(child.status, 0, child.stderr);
    const result = JSON.parse(child.stdout);
    if (expected) assert.deepEqual(result, expected);
    // The same script under the test profile does see and publish, so the refusals above come from the profile.
    else assert.deepEqual([result.announcements.length, result.publish, result.post, result.late], [1, "published", "published", "compliance-pending"]);
  }
});
