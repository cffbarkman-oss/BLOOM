/** Synthetic data only. While an account is restricted, its profile can show nothing new, and it can always
 * show less. Every test here also sees a refusal that the code before this rule did not make. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { CommunityRepository, JournalRecord } from "../src/repository.js";
import type { WorkspaceAction } from "../src/moderation-workspace.js";
import { SocialBackend, type SocialBackendOptions } from "../src/social-backend.js";
import { SocialService } from "../src/social.js";
import type { ProfileInput, SocialRecord, SocialVisibility, Visibility } from "../src/social-types.js";
import type { CommunityIdentity } from "../src/types.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const clock = () => f.now;
const author = f.actor("synthetic-author"), other = f.actor("synthetic-other"), stranger = f.actor("synthetic-stranger");
const follower = f.actor("synthetic-follower"), friend = f.actor("synthetic-friend");
const moderator = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const reviewers = { isAssigned: () => true };
const allowedHosts = ["synthetic.example"];
const options: SocialBackendOptions = { allowedHosts, workspace: { synthetic: true, slaSeconds: { low: 1000, medium: 100, high: 10 }, reviewers } };
const audiences: readonly Visibility[] = ["public", "followers", "friends", "private"];
const why = "Synthetic reason", firstLink = "https://synthetic.example/first", secondLink = "https://synthetic.example/second";

/** The author's profile when the restriction begins. */
const saved = {
  handle: "synthetic_author", displayName: "Synthetic author",
  bio: "Synthetic **first** bio, [more](https://synthetic.example/more)",
  links: [firstLink, secondLink], privacy: { visibility: "public" },
} as const satisfies ProfileInput;
const save = (service: SocialService, change: Partial<ProfileInput> = {}, who = author) => service.upsertProfile(who, { ...saved, ...change });
const audience = (visibility: Visibility): Partial<ProfileInput> => ({ privacy: { visibility } });

function provision(b: SocialBackend): SocialBackend {
  const { service } = b;
  save(service);
  for (const person of [other, stranger, follower, friend]) {
    service.upsertProfile(person, { handle: person.principalId.replace("-", "_"), displayName: "Synthetic", bio: "", privacy: { visibility: "public" } });
  }
  service.follow(follower, author.principalId, true);
  service.friendship(friend, author.principalId, "request");
  service.friendship(author, friend.principalId, "accept");
  return b;
}
const backend = () => provision(SocialBackend.memory(clock, options));

/** The journal behind a service of the composition, for counting and for damage. */
function journal<T extends JournalRecord = SocialRecord>(service: unknown): CommunityRepository<T> {
  return (service as { repository: CommunityRepository<T> }).repository;
}
/** Anyone who sees the profile can report it. The decision may come later, when they no longer do. */
function report(b: SocialBackend, id: string, who: CommunityIdentity = author): void {
  b.workspace!.report(stranger, { id, target: { kind: "profile", id: who.principalId }, reasonCode: "spam",
    policyArea: "community", severity: "low", evidenceRefs: [] });
}
function decide(b: SocialBackend, id: string, action: WorkspaceAction = "restrict-posting"): void {
  b.workspace!.decide(moderator, { id: id + "-decision", reportId: id, action, reason: why });
}
function restrict(b: SocialBackend, id = "synthetic-restriction"): void { report(b, id); decide(b, id); }
function appeal(b: SocialBackend, id = "synthetic-restriction"): void {
  b.workspace!.appeal(author, { id: id + "-appeal", reportId: id, reason: why });
}
function review(b: SocialBackend, outcome: "upheld" | "overturned", id = "synthetic-restriction"): void {
  b.workspace!.reviewAppeal(reviewer, { id: id + "-review", reportId: id, outcome, reason: why });
}

/** Throws the expected error, and leaves the journal as it was. */
function refused(service: SocialService, write: () => unknown, name: string, error: object = { name: "SocialDeniedError" }): void {
  const before = journal(service).all();
  assert.throws(write, error, name);
  assert.deepEqual(journal(service).all(), before, name);
}
const seenBy = (service: SocialService, viewer: CommunityIdentity) => service.profile(viewer, author.principalId);

let round = 0;
/** Which of the three kinds of write does the account get through now? Each one brings a new text. */
function accepted(service: SocialService, postId: string, who = author): { post: boolean; edit: boolean; profile: boolean } {
  const text = "Synthetic text " + ++round;
  const works = (write: () => unknown): boolean => {
    try { write(); return true; }
    catch (error) { assert.equal((error as Error).name, "SocialDeniedError"); return false; }
  };
  return {
    post: works(() => service.publish(who, { kind: "ruff", text, link: { kind: "asset", id: "synthetic-asset" } })),
    edit: works(() => service.edit(who, postId, { text })),
    profile: works(() => service.upsertProfile(who, { ...saved, handle: who.principalId.replace("-", "_"), bio: text })),
  };
}
const all = { post: true, edit: true, profile: true }, none = { post: false, edit: false, profile: false };
const draft = (service: SocialService, who = author) =>
  service.publish(who, { kind: "ruff", text: "Synthetic draft", link: { kind: "asset", id: "synthetic-asset" } }).id;

test("a restricted account cannot change its handle, display name or bio", () => {
  const b = backend(), { service } = b;
  restrict(b);
  const before = seenBy(service, stranger);
  const changes: readonly (readonly [string, Partial<ProfileInput>])[] = [
    ["another handle", { handle: "synthetic_news" }], ["a handle in use", { handle: "synthetic_other" }],
    ["another name", { displayName: "Synthetic news" }], ["other capitals in the name", { displayName: "SYNTHETIC author" }],
    ["another bio", { bio: "Synthetic news" }], ["a longer bio", { bio: saved.bio + " and news" }],
    ["a part of the bio", { bio: "Synthetic **first** bio" }], ["other markup", { bio: saved.bio.replaceAll("**", "*") }],
    ["another address behind the same words", { bio: saved.bio.replace("/more", "/news") }], ["a blank bio", { bio: " " }],
  ];
  for (const [name, change] of changes) {
    for (const visibility of audiences) refused(service, () => save(service, { ...change, ...audience(visibility) }), `${name}, ${visibility}`);
    assert.deepEqual(seenBy(service, stranger), before, name);
  }
  // A refused handle is not taken. The same handle in other capitals is no new handle.
  service.upsertProfile(other, { ...saved, handle: "synthetic_news" });
  const records = journal(service).all().length;
  assert.deepEqual(save(service, { handle: "Synthetic_AUTHOR" }).handle, saved.handle);
  assert.equal(journal(service).all().length, records);
});

test("a bio that reads as empty once cannot bring other words into the journal", () => {
  const b = backend(), { service } = b;
  restrict(b);
  const flipping = (...bios: string[]) => new Proxy({ ...saved }, {
    get: (target, key) => key === "bio" ? bios.length > 1 ? bios.shift() : bios[0] : Reflect.get(target, key),
  });
  refused(service, () => service.upsertProfile(author, flipping("Synthetic news", "")), "new words first");
  refused(service, () => service.upsertProfile(author, flipping("", "Synthetic news")), "new words second", { name: "SocialInputError" });
});

test("a restricted account can empty its bio and go private, and can undo neither", () => {
  const empty = { bio: "" }, hidden = audience("private");
  const ways: readonly (readonly [string, readonly Partial<ProfileInput>[]])[] = [
    ["both at once", [{ ...empty, ...hidden }]],
    ["the bio first", [empty, { ...empty, ...hidden }]],
    ["private first", [hidden, { ...empty, ...hidden }]],
  ];
  for (const [name, steps] of ways) {
    const b = backend(), { service } = b;
    restrict(b);
    for (const step of steps) {
      save(service, step);
      const shown = seenBy(service, stranger);
      if (step.privacy) assert.equal(shown, null, name);
      else assert.deepEqual(shown?.bio, [], name);
    }
    const own = seenBy(service, author)!;
    assert.deepEqual([own.bio, own.privacy.visibility, own.handle, own.displayName], [[], "private", saved.handle, saved.displayName], name);
    refused(service, () => save(service, hidden), `${name}: the old bio again`);
    for (const visibility of audiences.slice(0, 3)) {
      refused(service, () => save(service, { ...empty, ...audience(visibility) }), `${name}: ${visibility} again`);
    }
    for (const viewer of [stranger, follower, friend]) assert.equal(seenBy(service, viewer), null, name);
  }
});

test("a restricted account can change its audience only if that lets nobody new in", () => {
  const viewers = [stranger, follower, friend];
  const readers = (service: SocialService) => viewers.filter(viewer => seenBy(service, viewer) !== null);
  const allowed: string[] = [];
  for (const was of audiences) for (const now of audiences) {
    const b = backend(), { service } = b, free = backend().service, move = `${was} to ${now}`;
    report(b, "synthetic-restriction");
    for (const each of [service, free]) save(each, audience(was));
    decide(b, "synthetic-restriction");
    // The same move by an account without a restriction shows who would read the profile then.
    const before = readers(free);
    save(free, audience(now));
    const after = readers(free);
    if (after.every(viewer => before.includes(viewer))) {
      assert.equal(save(service, audience(now)).privacy.visibility, now, move);
      assert.deepEqual(readers(service), after, move);
      allowed.push(move);
    } else {
      refused(service, () => save(service, audience(now)), move);
      assert.deepEqual(readers(service), before, move);
    }
  }
  assert.deepEqual(allowed, ["public to public", "public to followers", "public to friends", "public to private",
    "followers to followers", "followers to private", "friends to friends", "friends to private", "private to private"]);
});

test("a restricted account can take links and wallet references off, and cannot add one", () => {
  const b = backend(), { service } = b;
  service.setWallet(author, "synthetic-wallet", true);
  restrict(b);
  refused(service, () => save(service, { links: [firstLink, secondLink, "https://synthetic.example/news"] }), "one link more");
  refused(service, () => save(service, { links: ["https://synthetic.example/news"] }), "another link");
  refused(service, () => service.setWallet(author, "synthetic-news", true), "another wallet");
  // Saving or sharing what is already there writes nothing.
  const records = journal(service).all().length;
  save(service);
  service.setWallet(author, "synthetic-wallet", true);
  assert.equal(journal(service).all().length, records);
  assert.deepEqual(save(service, { links: [secondLink] }).links, [secondLink]);
  refused(service, () => save(service), "the first link again");
  assert.deepEqual(save(service, { links: [] }).links, []);
  service.setWallet(author, "synthetic-wallet", false);
  assert.deepEqual(seenBy(service, stranger)?.wallets, []);
  refused(service, () => service.setWallet(author, "synthetic-wallet", true), "the wallet again");
  // The processing settings are shown to nobody else, so they stay with the owner.
  for (const on of [true, false]) {
    const { privacy } = save(service, { links: [], privacy: { allowTranscription: on, allowTranslation: on } });
    assert.deepEqual(privacy, { visibility: "public", allowTranscription: on, allowTranslation: on });
  }
});

test("an account without a restriction can edit its profile, whatever holds for another one", () => {
  const b = backend(), { service } = b, [mine, theirs] = [draft(service), draft(service, other)];
  restrict(b);
  assert.deepEqual(accepted(service, mine), none);
  assert.deepEqual(accepted(service, theirs, other), all);
  const changed = { handle: "Synthetic_News", displayName: "Synthetic news", bio: "Synthetic news", links: [secondLink], ...audience("followers") };
  const after = save(service, changed, other);
  assert.deepEqual([after.handle, after.displayName, after.bio, after.links, after.privacy.visibility],
    ["synthetic_news", "Synthetic news", [{ kind: "text", text: "Synthetic news" }], [secondLink], "followers"]);
  assert.equal(save(service, { ...changed, ...audience("public") }, other).privacy.visibility, "public");
  // The other actions on a profile do not restrict its owner.
  for (const action of ["label", "remove-from-listing", "hide"] as const) {
    const each = backend(), id = draft(each.service);
    report(each, "synthetic-" + action);
    decide(each, "synthetic-" + action, action);
    assert.deepEqual(accepted(each.service, id), all, action);
  }
});

test("after the restriction ends the account can edit again, and not a step earlier", () => {
  for (const outcome of ["upheld", "overturned"] as const) {
    const b = backend(), { service } = b, postId = draft(service);
    const check = (restricted: boolean, step: string) => {
      assert.equal(b.workspace!.isPostingRestricted(author.principalId), restricted, step);
      assert.deepEqual(accepted(service, postId), restricted ? none : all, `${outcome}: ${step}`);
    };
    check(false, "before");
    report(b, "synthetic-restriction");
    check(false, "reported");
    decide(b, "synthetic-restriction");
    check(true, "decided");
    save(service, { bio: "", ...audience("private") });
    check(true, "gone private");
    appeal(b);
    check(true, "appealed");
    review(b, outcome);
    check(outcome === "upheld", "reviewed");
    if (outcome === "upheld") continue;
    assert.equal(save(service, { handle: "synthetic_back", displayName: "Synthetic return" }).handle, "synthetic_back");
    assert.equal(seenBy(service, stranger)?.displayName, "Synthetic return");
  }
});

test("with two restrictions, the account stays restricted until both have ended", () => {
  const b = backend(), { service } = b, postId = draft(service), ids = ["synthetic-first", "synthetic-second"];
  for (const id of ids) restrict(b, id);
  for (const id of ids) {
    assert.deepEqual(accepted(service, postId), none, id);
    appeal(b, id);
    review(b, "overturned", id);
  }
  assert.deepEqual(accepted(service, postId), all);
});

test("a restart keeps the restriction, what the account took off, and the end of the restriction", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-restricted-profile-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (name: string) => join(dir, name + ".synthetic.jsonl");
  const open = () => SocialBackend.file({ domain: path("domain"), moderation: path("moderation"), consent: path("consent"),
    workspace: path("workspace") }, clock, options);
  let b = provision(open());
  const postId = draft(b.service);
  save(b.service, { displayName: "Synthetic second name" });
  restrict(b);
  b = open();
  assert.deepEqual(accepted(b.service, postId), none);
  refused(b.service, () => save(b.service), "the name from before the last save");
  save(b.service, { displayName: "Synthetic second name", bio: "", ...audience("private") });
  b = open();
  assert.equal(seenBy(b.service, stranger), null);
  assert.deepEqual(seenBy(b.service, author)?.bio, []);
  assert.deepEqual(accepted(b.service, postId), none);
  appeal(b);
  review(b, "overturned");
  b = open();
  assert.deepEqual(accepted(b.service, postId), all);
});

test("a restricted account without a profile cannot make one, not even a private one", () => {
  const moderation: SocialVisibility = { isHidden: () => false, isPostingRestricted: id => id === author.principalId };
  const service = SocialService.memory(clock, { allowedHosts, moderation });
  for (const visibility of audiences) refused(service, () => save(service, audience(visibility)), visibility);
  refused(service, () => service.upsertProfile(author, { ...saved, bio: "", links: [], privacy: {} }), "no bio");
  assert.equal(seenBy(service, author), null);
  assert.equal(save(service, {}, other).handle, saved.handle);
});

test("an unclear answer from moderation restricts, and no answer is needed to show less", () => {
  const b = backend(), postId = draft(b.service), records = journal(b.service);
  const served = (moderation: SocialVisibility) => new SocialService(records, clock, { allowedHosts, moderation });
  for (const answer of [undefined, null, 0, "", "no", {}]) {
    const isPostingRestricted = (() => answer) as unknown as () => boolean;
    assert.deepEqual(accepted(served({ isHidden: () => false, isPostingRestricted }), postId), none, String(answer));
  }
  let asked = 0;
  const outage = served({ isHidden: () => false, isPostingRestricted() { asked++; throw new Error("Synthetic outage"); } });
  refused(outage, () => save(outage, { bio: "Synthetic news" }), "an outage", { message: "Synthetic outage" });
  refused(outage, () => outage.setWallet(author, "synthetic-wallet", true), "an outage", { message: "Synthetic outage" });
  assert.equal(asked, 2);
  save(outage, { bio: "", links: [], ...audience("private") });
  outage.setWallet(author, "synthetic-wallet", false);
  assert.equal(asked, 2);
  assert.equal(seenBy(outage, stranger), null);
  // A port that knows no restrictions restricts nobody.
  assert.deepEqual(accepted(served({ isHidden: () => false }), postId), all);
});

test("when the workspace journal fails, new text is not written and going private is", () => {
  const b = backend(), { service } = b;
  restrict(b);
  const workspace = journal<JournalRecord>(b.workspace);
  workspace.append = () => { throw new Error("Synthetic disk failure"); };
  assert.throws(() => report(b, "synthetic-lost"));
  assert.throws(() => b.workspace!.isPostingRestricted(author.principalId));
  const unavailable = (error: unknown) => error instanceof Error && error.name !== "SocialDeniedError";
  refused(service, () => save(service, { bio: "Synthetic news" }), "new text", unavailable);
  // The answer needs the labels from that journal, so the call still fails. The save itself is kept.
  assert.throws(() => save(service, audience("private")), unavailable);
  const last = journal(service).all().at(-1)!;
  assert.equal(last.kind === "profile" && last.profile.privacy.visibility, "private");
});

test("a restricted account can still go private after its links have left the allowlist", () => {
  const b = backend(), moderation: SocialVisibility = { isHidden: () => false, isPostingRestricted: () => true };
  const service = new SocialService(journal(b.service), clock, { allowedHosts: [], moderation });
  const invalid = { name: "SocialInputError" }, hidden = audience("private");
  refused(service, () => save(service, { ...hidden, links: [] }), "the old bio", invalid);
  refused(service, () => save(service, { ...hidden, bio: "" }), "the old links", invalid);
  refused(service, () => save(service, { ...hidden, bio: "Synthetic news", links: [] }), "a new bio");
  const own = save(service, { ...hidden, bio: "", links: [] });
  assert.deepEqual([own.bio, own.links, own.privacy.visibility], [[], [], "private"]);
});
