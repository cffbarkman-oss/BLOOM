/** Synthetic data only. While a hide of a post is in force, its author cannot show the same text in the
 * same thread again, in a new post or by an edit. Every test here also sees a repeat refused, so none of
 * them passes without the rule. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryCommunityRepository, type CommunityRepository, type JournalRecord } from "../src/repository.js";
import { SocialBackend, type SocialBackendOptions } from "../src/social-backend.js";
import { SocialService } from "../src/social.js";
import type { WorkspaceAction } from "../src/moderation-workspace.js";
import type { Post, SocialLink, SocialPostInput, SocialRecord, SocialTarget, SocialVisibility } from "../src/social-types.js";
import type { CommunityIdentity } from "../src/types.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const clock = () => f.now, iso = () => new Date(f.now * 1000).toISOString();
const author = f.actor("synthetic-author"), other = f.actor("synthetic-other"), reader = f.actor("synthetic-reader");
const moderator = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const reviewers = { isAssigned: () => true };
const options: SocialBackendOptions = { reviewers, workspace: { synthetic: true, slaSeconds: { low: 1000, medium: 100, high: 10 }, reviewers } };
const thread: SocialLink = { kind: "asset", id: "synthetic-thread" };
/** Another thread than the asset, although it has the same id. */
const projectThread: SocialLink = { kind: "project", id: thread.id };
const why = "Synthetic reason";
const hiddenText = { name: "SocialDeniedError", message: "Moderation hides a post with this text" };

const input = (text: string, more: Partial<SocialPostInput> = {}): SocialPostInput => ({ kind: "ruff", text, link: thread, visibility: "public", ...more });
function provision(service: SocialService): void {
  for (const [i, person] of [author, other, reader].entries()) {
    service.upsertProfile(person, { handle: "synthetic_" + i, displayName: "Synthetic", bio: "", privacy: { visibility: "public" } });
  }
}
function backend(more: SocialBackendOptions = {}): SocialBackend {
  const made = SocialBackend.memory(clock, { ...options, ...more });
  provision(made.service);
  return made;
}
/** The journal behind a service of the composition, for counting and for damage. */
function journal<T extends JournalRecord>(service: unknown): CommunityRepository<T> {
  return (service as { repository: CommunityRepository<T> }).repository;
}
const postTarget = ({ id }: Post): SocialTarget => ({ kind: "post", id });
function legacyHide(b: SocialBackend, id: string, target: SocialTarget, action: "hide" | "remove" = "hide"): void {
  b.moderation.moderate(moderator, { id, target, action, ground: "spam", reason: why });
}
function act(b: SocialBackend, id: string, target: SocialTarget, action: WorkspaceAction): void {
  b.workspace!.report(reader, { id, target, reasonCode: "spam", policyArea: "community", severity: "low", evidenceRefs: [] });
  b.workspace!.decide(moderator, { id: id + "-decision", reportId: id, action, reason: why });
}
/** Refuses, and leaves the journal as it was. */
function refused(service: SocialService, write: () => unknown): void {
  const before = journal(service).all();
  assert.throws(write, hiddenText);
  assert.deepEqual(journal(service).all(), before);
}
const shown = (b: SocialBackend) => b.service.feed(reader, "asset", thread.id).items.map(post => post.id);

/** The three actions that hide a post, in either journal. */
const hides = [
  ["a legacy hide", (b: SocialBackend, id: string, post: Post) => legacyHide(b, id, postTarget(post))],
  ["a legacy removal", (b: SocialBackend, id: string, post: Post) => legacyHide(b, id, postTarget(post), "remove")],
  ["a workspace hide", (b: SocialBackend, id: string, post: Post) => act(b, id, postTarget(post), "hide")],
] as const;

test("the same text after a hide is refused by post and by edit, however it is written", () => {
  const text = "Synthetic free tokens";
  const repeats = [
    ["as it was", text], ["other capitals", "SYNTHETIC Free tOkEnS"], ["other spaces", "  Synthetic\n\nfree   tokens "],
    ["no spaces", "Syntheticfreetokens"], ["markup", "**Synthetic** *free* `tokens`"], ["a joiner", "Synthetic fr\u200dee tokens"],
    ["fillers", "Synthetic\u3164free\u2800tokens\u3164"], ["wide letters", "\uff33ynthetic free \uff54okens"],
  ] as const;
  for (const [name, hide] of hides) {
    const b = backend(), { service } = b;
    const first = service.publish(author, input(text)), second = service.publish(author, input("Synthetic second post"));
    hide(b, "synthetic-hide", first);
    for (const [spelling, repeat] of repeats) {
      const where = `${name}: ${spelling}`;
      refused(service, () => service.publish(author, input(repeat)));
      refused(service, () => service.edit(author, second.id, { text: repeat }));
      // Neither another kind of post nor a smaller audience makes it another text.
      refused(service, () => service.publish(author, input(repeat, { kind: "thesis" })));
      refused(service, () => service.publish(author, { kind: "ruff", text: repeat, link: thread }));
      refused(service, () => service.edit(author, second.id, { text: repeat, visibility: "private" }));
      assert.deepEqual(shown(b), [second.id], where);
    }
    assert.deepEqual(service.ownHistory(author, second.id), [second], name);
    assert.equal(service.post(author, first.id), null, name);
    // Only that text is refused. The author may go on with any other.
    const next = service.publish(author, input("Synthetic free tokens tomorrow"));
    assert.equal(service.edit(author, second.id, { text: "Synthetic tokens free" }).revision, 2);
    assert.deepEqual(shown(b), [next.id, second.id], name);
  }
});

test("after a reversal the text is accepted, by post and by edit", () => {
  for (const way of ["post", "edit"] as const) {
    for (const [name, hide] of hides.slice(0, 2)) {
      const b = backend(), { service } = b;
      const first = service.publish(author, input("Synthetic text")), second = service.publish(author, input("Synthetic second post"));
      const repeat = () => way === "post" ? service.publish(author, input("Synthetic text")) : service.edit(author, second.id, { text: "Synthetic text" });
      hide(b, "synthetic-hide", first);
      refused(service, repeat);
      b.moderation.reverse(moderator, "synthetic-reversal", "synthetic-hide", why);
      const again = repeat();
      // The reversed hide hides nothing any more: the first post is back as well.
      assert.deepEqual(new Set(shown(b)), new Set([first.id, second.id, again.id]), `${name}, ${way}`);
      // A new hide of the first post counts again.
      hide(b, "synthetic-second-hide", first);
      refused(service, () => service.publish(author, input("Synthetic text")));
    }
  }
});

test("an appeal lifts the refusal only when it is overturned", () => {
  for (const journalName of ["legacy", "workspace"] as const) for (const outcome of ["upheld", "overturned"] as const) {
    const b = backend(), { service, moderation } = b, workspace = b.workspace!, legacy = journalName === "legacy";
    const first = service.publish(author, input("Synthetic text"));
    const repeat = () => service.publish(author, input("Synthetic text"));
    if (legacy) legacyHide(b, "synthetic-hide", postTarget(first)); else act(b, "synthetic-hide", postTarget(first), "hide");
    refused(service, repeat);
    if (legacy) moderation.appeal(author, "synthetic-appeal", "synthetic-hide", why);
    else workspace.appeal(author, { id: "synthetic-appeal", reportId: "synthetic-hide", reason: why });
    refused(service, repeat); // pending
    if (legacy) moderation.decide(reviewer, "synthetic-review", "synthetic-appeal", outcome, why);
    else workspace.reviewAppeal(reviewer, { id: "synthetic-review", reportId: "synthetic-hide", outcome, reason: why });
    if (outcome === "upheld") {
      refused(service, repeat);
      assert.deepEqual(shown(b), [], journalName);
    } else {
      const again = repeat();
      assert.deepEqual(shown(b), [again.id, first.id], journalName);
    }
  }
});

test("every hide of the text must be lifted, in both journals and on each post", () => {
  const b = backend(), { service, moderation } = b;
  const [first, second] = [service.publish(author, input("Synthetic text")), service.publish(author, input("synthetic TEXT"))];
  const repeat = () => service.publish(author, input("Synthetic text"));
  act(b, "synthetic-case", postTarget(first), "hide");
  legacyHide(b, "synthetic-hide", postTarget(first));
  legacyHide(b, "synthetic-removal", postTarget(second), "remove");
  refused(service, repeat);
  b.workspace!.appeal(author, { id: "synthetic-appeal", reportId: "synthetic-case", reason: why });
  b.workspace!.reviewAppeal(reviewer, { id: "synthetic-review", reportId: "synthetic-case", outcome: "overturned", reason: why });
  refused(service, repeat);
  moderation.reverse(moderator, "synthetic-reversal", "synthetic-hide", why);
  assert.deepEqual(shown(b), [first.id]);
  refused(service, repeat);
  moderation.reverse(moderator, "synthetic-second-reversal", "synthetic-removal", why);
  const again = repeat();
  assert.deepEqual(shown(b), [again.id, second.id, first.id]);
});

test("another author or another thread is accepted", () => {
  const b = backend(), { service } = b;
  const text = "Synthetic text", first = service.publish(author, input(text));
  legacyHide(b, "synthetic-hide", postTarget(first));
  refused(service, () => service.publish(author, input(text)));
  const fromOther = service.publish(other, input(text));
  const rewritten = service.edit(other, service.publish(other, input("Synthetic reply")).id, { text });
  const links: SocialLink[] = [{ kind: "asset", id: "synthetic-other-thread" }, projectThread];
  const elsewhere = links.flatMap(link => [service.publish(author, input(text, { link })),
    service.edit(author, service.publish(author, input("Synthetic " + link.kind, { link })).id, { text })]);
  for (const post of [fromOther, rewritten, ...elsewhere]) assert.deepEqual(service.post(reader, post.id), post);
  refused(service, () => service.publish(author, input(text)));
  // The other author's post is hidden too. Each hide counts for its own author alone.
  legacyHide(b, "synthetic-other-hide", postTarget(fromOther));
  refused(service, () => service.publish(other, input(text)));
  b.moderation.reverse(moderator, "synthetic-reversal", "synthetic-hide", why);
  assert.ok(service.publish(author, input(text)));
  refused(service, () => service.publish(other, input(text)));
});

test("a hide covers every text that its post has had, and the post can still be edited", () => {
  const b = backend(), { service } = b;
  const first = service.publish(author, input("Synthetic one")), second = service.publish(author, input("Synthetic apart"));
  // The author swaps the text just before the hide, and once more behind it.
  service.edit(author, first.id, { text: "Synthetic two" });
  legacyHide(b, "synthetic-hide", postTarget(first));
  assert.equal(service.edit(author, first.id, { text: "Synthetic three" }).revision, 3);
  for (const text of ["Synthetic one", "Synthetic two", "Synthetic three"]) {
    refused(service, () => service.publish(author, input(text)));
    refused(service, () => service.edit(author, second.id, { text }));
  }
  // Its own texts are free to the hidden post, and no edit shows it again.
  for (const text of ["Synthetic one", "Synthetic one", "Synthetic four"]) {
    service.edit(author, first.id, { text });
    assert.deepEqual(shown(b), [second.id]);
  }
  // With two hidden posts, neither may take the other's text: one hide could be lifted alone.
  legacyHide(b, "synthetic-second-hide", postTarget(second));
  refused(service, () => service.edit(author, first.id, { text: "Synthetic apart" }));
  refused(service, () => service.edit(author, second.id, { text: "Synthetic two" }));
});

test("another link target does not make it another text", () => {
  const b = backend({ allowedHosts: ["synthetic.example.test"] }), { service } = b;
  const link = (words: string, path: string) => input(`[${words}](https://synthetic.example.test/${path})`);
  legacyHide(b, "synthetic-hide", postTarget(service.publish(author, link("Synthetic offer", "a"))));
  for (const repeat of [link("Synthetic offer", "a"), link("Synthetic offer", "b?c=1"), input("Synthetic offer")]) {
    refused(service, () => service.publish(author, repeat));
  }
  assert.ok(service.publish(author, link("Synthetic notes", "a")));
});

test("an author can take an earlier post with the hidden text back to private, and not out again", () => {
  const b = backend(), { service } = b;
  const text = "Synthetic text", first = service.publish(author, input(text)), copy = service.publish(author, input(text));
  legacyHide(b, "synthetic-hide", postTarget(first));
  // A hide covers one post. The copy that was there before stays until moderation hides it too.
  assert.deepEqual(shown(b), [copy.id]);
  refused(service, () => service.edit(author, copy.id, { text }));
  refused(service, () => service.edit(author, copy.id, { text, visibility: "followers" }));
  assert.equal(service.edit(author, copy.id, { text, visibility: "private" }).visibility, "private");
  assert.deepEqual(shown(b), []);
  refused(service, () => service.edit(author, copy.id, { text, visibility: "public" }));
  assert.ok(service.edit(author, copy.id, { text: "Synthetic words", visibility: "public" }));
  refused(service, () => service.edit(author, copy.id, { text, visibility: "private" }));
});

test("only a hide of the post counts, not a label, a listing removal, a hidden profile or a heuristic hold", () => {
  const b = backend(), { service } = b;
  const repeat = (text: string) => () => service.publish(author, input(text));
  act(b, "synthetic-label", postTarget(repeat("Synthetic labelled")()), "label");
  act(b, "synthetic-removal", postTarget(repeat("Synthetic unlisted")()), "remove-from-listing");
  const plain = repeat("Synthetic plain")(), hidden = repeat("Synthetic hidden")();
  legacyHide(b, "synthetic-hide", postTarget(hidden));
  legacyHide(b, "synthetic-profile", { kind: "profile", id: author.principalId });
  refused(service, repeat("Synthetic hidden"));
  const accepted = ["Synthetic labelled", "Synthetic unlisted", "Synthetic plain"].map(text => repeat(text)().id);
  assert.deepEqual(shown(b), [], "a hidden profile still hides all of them");
  b.moderation.reverse(moderator, "synthetic-reversal", "synthetic-profile", why);
  assert.deepEqual(accepted.filter(id => shown(b).includes(id)), accepted);
  assert.ok(shown(b).includes(plain.id) && !shown(b).includes(hidden.id));

  // The guard holds a repeat inside its window. It is no hide, so the text is free again after it.
  let now = f.now;
  const guarded = SocialBackend.memory(() => now, { ...options, abuse: { synthetic: true, windowSeconds: 60, duplicateWindowSeconds: 60,
    massMentionMin: 3, addressEdgeLength: 5, shortenerHosts: [], protectedHosts: [], roomMax: 10, newAccountSeconds: 120, newAccountMax: 4, slowModeSeconds: 2 } });
  provision(guarded.service);
  const again = () => guarded.service.publish(author, input("Synthetic text")).id;
  const [first, held] = [again(), again()];
  assert.deepEqual(guarded.service.ownAbuseHolds(author).map(hold => hold.postId), [held]);
  now += 60;
  const later = again();
  assert.deepEqual(shown(guarded), [later, first]);
  // A moderator's hide of a held post is a hide like any other.
  legacyHide(guarded, "synthetic-held-hide", { kind: "post", id: held });
  now += 60;
  refused(guarded.service, again);
});

test("the refusal survives a restart, and so does the reversal", t => {
  const dir = mkdtempSync(join(tmpdir(), "hidden-repeat.synthetic."));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [domain, moderation, consent, workspace] = ["domain", "moderation", "consent", "workspace"].map(name => join(dir, name + ".jsonl")) as [string, string, string, string];
  const open = () => SocialBackend.file({ domain, moderation, consent, workspace }, clock, options);
  provision(open().service);
  const first = open().service.publish(author, input("Synthetic text"));
  legacyHide(open(), "synthetic-hide", postTarget(first));
  const reopened = open().service;
  refused(reopened, () => reopened.publish(author, input("Synthetic text")));
  open().moderation.reverse(moderator, "synthetic-reversal", "synthetic-hide", why);
  const last = open(), again = last.service.publish(author, input("Synthetic text"));
  assert.deepEqual(shown(last), [again.id, first.id]);
});

test("an unknown answer refuses the repeat, and no other text needs an answer", t => {
  const unreadable = backend(), lost = backend();
  const first = unreadable.service.publish(author, input("Synthetic text"));
  t.mock.method(journal(unreadable.moderation), "all", () => { throw new Error("synthetic read failure"); });
  const second = lost.service.publish(author, input("Synthetic text"));
  t.mock.method(journal(lost.moderation), "append", () => { throw new Error("synthetic acknowledgment lost"); });
  assert.throws(() => legacyHide(lost, "synthetic-hide", postTarget(second)), /acknowledgment lost/);
  for (const [{ service }, post, unknown] of [[unreadable, first, /synthetic read failure/], [lost, second, /reopen and validate the journal/]] as const) {
    const apart = service.publish(author, input("Synthetic apart")), before = journal(service).all();
    assert.throws(() => service.publish(author, input("Synthetic text")), unknown);
    assert.throws(() => service.edit(author, apart.id, { text: "Synthetic text" }), unknown);
    assert.deepEqual(journal(service).all(), before);
    assert.equal(service.currentPost(post.id)?.revision, 1);
  }

  // Ports of a host: one that gives no proper answer, and one that leaves an answer out of its view.
  const domain = new InMemoryCommunityRepository<SocialRecord>(iso), setup = new SocialService(domain, clock);
  provision(setup);
  const posts = ["Synthetic text", "Synthetic apart", "Synthetic text"].map(text => setup.publish(author, input(text)));
  const ask = (moderation: SocialVisibility, text: string) => new SocialService(domain, clock, { moderation }).publish(author, input(text));
  assert.throws(() => ask({ isHidden: () => undefined as unknown as boolean }, "Synthetic text"), hiddenText);
  assert.throws(() => ask({ isHidden: () => false, labels: () => [], view: () => ({ isHidden: () => false }) }, "Synthetic text"), /view is incomplete/);

  // One view for the whole call, and questions only about the posts that show this text.
  const asked: string[] = [];
  let views = 0;
  const port: SocialVisibility = { isHidden: () => { throw new Error("synthetic live question"); },
    view: () => { views++; return { isHidden: ({ id }) => { asked.push(id); return id === posts[0]!.id; } }; } };
  assert.throws(() => ask(port, "synthetic TEXT"), hiddenText);
  assert.deepEqual([views, asked], [1, [posts[2]!.id, posts[0]!.id]]);
  assert.ok(ask(port, "Synthetic new text"));
  assert.equal(views, 1);
});

test("random posts, edits, hides and reversals are refused exactly as a plain model says", () => {
  const count = { accepted: 0, refused: 0, withdrawn: 0 };
  for (const seed of [1, 2, 3]) {
    let x = seed * 7919;
    const random = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 12) % n; };
    const pick = <T>(rows: readonly T[]): T => rows[random(rows.length)]!;
    const b = backend(), { service } = b;
    const words = ["synthetic one", "synthetic two", "synthetic three"], spell = [(w: string) => w, (w: string) => w.toUpperCase(), (w: string) => w.replace(" ", " \u3164 ")];
    // The model: plain rows with the plain words of each revision. Nothing in it is read back.
    const rows: { post: Post; by: CommunityIdentity; link: SocialLink; words: string[]; hides: Set<string> }[] = [];
    const active: { id: string; row: typeof rows[number]; legacy: boolean }[] = [];
    for (let step = 0; step < 220; step++) {
      const id = "synthetic-step-" + step, move = random(10), row = rows.length && (move < 2 || random(4)) ? pick(rows) : undefined;
      if (move < 2 && row) {
        // A reporter must see a post to report it. So a hidden one gets a legacy hide.
        const legacy = row.hides.size > 0 || random(2) === 0;
        if (legacy) legacyHide(b, id, postTarget(row.post));
        else if (service.post(reader, row.post.id)) act(b, id, postTarget(row.post), "hide");
        else continue;
        row.hides.add(id); active.push({ id, row, legacy });
      } else if (move === 2 && active.length) {
        const [hide] = active.splice(random(active.length), 1) as [typeof active[number]];
        if (hide.legacy) b.moderation.reverse(moderator, id, hide.id, why);
        else {
          b.workspace!.appeal(hide.row.by, { id: id + "-appeal", reportId: hide.id, reason: why });
          b.workspace!.reviewAppeal(reviewer, { id, reportId: hide.id, outcome: "overturned", reason: why });
        }
        hide.row.hides.delete(hide.id);
      } else {
        const word = pick(words), text = pick(spell)(word), visibility = pick(["public", "public", "private"] as const);
        const by = row?.by ?? pick([author, other]), link = row?.link ?? pick([thread, projectThread]);
        const withdrawn = row !== undefined && visibility === "private" && row.words.at(-1) === word;
        const taken = rows.some(r => r !== row && r.by === by && r.link === link && r.hides.size > 0 && r.words.includes(word));
        const write = () => row ? service.edit(by, row.post.id, { text, visibility }) : service.publish(by, input(text, { link, visibility }));
        if (taken && !withdrawn) { refused(service, write); count.refused++; continue; }
        const post = write();
        if (row) row.words.push(word); else rows.push({ post, by, link, words: [word], hides: new Set() });
        count[taken ? "withdrawn" : "accepted"]++;
      }
      for (const { post, hides: inForce } of rows) if (inForce.size) assert.equal(service.post(author, post.id), null, `seed ${seed} step ${step}`);
    }
  }
  assert.ok(count.accepted > 40 && count.refused > 100 && count.withdrawn > 3, JSON.stringify(count));
});
