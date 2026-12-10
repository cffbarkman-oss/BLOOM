import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryCommunityRepository, SocialBackend, SocialInputError, SocialService, type Post, type SocialRecord } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const author = f.actor("synthetic-privacy-author");
const viewer = f.actor("synthetic-privacy-viewer");
const moderator = f.actor("synthetic-privacy-moderator", [{ role: "bark-moderator" }]);
const asset = { kind: "asset", id: "synthetic-privacy-asset" } as const;
const profile = (handle: string) => ({ handle, displayName: "Synthetic person", bio: "Synthetic profile" });

test("private profiles and absent profiles have the same normal read projection", () => {
  const social = SocialService.memory(() => f.now);
  social.upsertProfile(author, profile("synthetic_author"));
  social.upsertProfile(viewer, profile("synthetic_viewer"));
  social.setWallet(author, "synthetic-wallet", true);
  social.publish(author, { kind: "ruff", text: "Synthetic private statement", link: asset });
  for (const subject of [author.principalId, "synthetic-absent-principal"]) {
    assert.equal(social.profile(viewer, subject), null);
    assert.deepEqual(social.feed(viewer, "profile", subject, { limit: 1 }), { items: [] });
  }
  assert.deepEqual(social.feed(viewer, "asset", asset.id, { limit: 1 }), { items: [] });
  assert.deepEqual(social.ownRelations(viewer), { following: [], friendships: [], muted: [], blocked: [] });
});

test("removed posts stay absent after replay", () => {
  const dir = mkdtempSync(join(tmpdir(), "social-privacy.synthetic."));
  try {
    const paths = { domain: join(dir, "domain.synthetic.jsonl"), moderation: join(dir, "moderation.synthetic.jsonl"),
      consent: join(dir, "consent.synthetic.jsonl") };
    const backend = SocialBackend.file(paths, () => f.now);
    const { service } = backend;
    service.upsertProfile(author, { ...profile("synthetic_author"), privacy: { visibility: "public" } });
    service.upsertProfile(viewer, profile("synthetic_viewer"));
    service.follow(viewer, author.principalId, true);
    const surviving = service.publish(author, { kind: "ruff", text: "Synthetic visible statement", link: asset, visibility: "public" });
    const removed = service.publish(author, { kind: "ruff", text: "Synthetic removed statement", link: asset, visibility: "public" });
    const views = [["home", undefined], ["profile", author.principalId], ["asset", asset.id]] as const;
    const positions = views.map(([kind, target]) => {
      const page = service.feed(viewer, kind, target, { limit: 1 });
      assert.deepEqual(page.items, [removed]);
      assert.ok(page.nextCursor);
      return page.nextCursor;
    });
    backend.moderation.moderate(moderator, { id: "synthetic-privacy-removal", target: { kind: "post", id: removed.id },
      action: "remove", ground: "spam", reason: "Synthetic moderation" });
    for (const projection of [service, SocialBackend.file(paths, () => f.now).service]) {
      assert.equal(projection.post(viewer, removed.id), null);
      assert.equal(projection.post(author, removed.id), null);
      for (const [index, [kind, target]] of views.entries()) {
        // A previous position names only a position, not an access grant.
        const page = projection.feed(viewer, kind, target, { limit: 1, cursor: positions[index] });
        assert.deepEqual(page, { items: [surviving] });
        assert.deepEqual(projection.feed(viewer, kind, target, { limit: 1 }), page);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("display names are conservative presentation text, never a unique authenticated identity", () => {
  const social = SocialService.memory(() => f.now);
  const alice = social.upsertProfile(author, profile("synthetic_author"));
  const bob = social.upsertProfile(viewer, profile("synthetic_viewer"));
  assert.equal(alice.displayName, bob.displayName);
  assert.notEqual(alice.id, bob.id);
  assert.notEqual(alice.handle, bob.handle);
  // Until Q04 defines Unicode identity presentation, use conservative ASCII
  // display names rather than attempting a partial confusable classifier.
  assert.throws(() => social.upsertProfile(author, { ...profile("synthetic_author"), displayName: "René" }), SocialInputError);
  assert.deepEqual(social.profile(author, author.principalId), alice);
});

test("default social content policy holds links and media references pending Q04", () => {
  const social = SocialService.memory(() => f.now);
  const initial = social.upsertProfile(author, profile("synthetic_author"));
  assert.throws(() => social.upsertProfile(author, { ...profile("synthetic_author"), bio: "See https://example.test/" }), SocialInputError);
  assert.throws(() => social.upsertProfile(author, { ...profile("synthetic_author"), links: ["https://example.test/"] }), SocialInputError);
  const input = { kind: "ruff", link: asset, text: "Synthetic statement" } as const;
  const saved = social.publish(author, input);
  assert.throws(() => social.publish(author, { ...input, text: "See https://example.test/" }), SocialInputError);
  assert.throws(() => social.edit(author, saved.id, { text: "[media](https://example.test/)" }), SocialInputError);
  assert.deepEqual(social.ownHistory(author, saved.id), [saved]);
  assert.deepEqual(social.profile(author, author.principalId), initial);

  // A trusted local host can allowlist a fixture URL for structural
  // admission. This does not authorize fetching or rendering media.
  const configured = SocialService.memory(() => f.now, { allowedHosts: ["example.test"] });
  configured.upsertProfile(author, profile("synthetic_author"));
  const post = configured.publish(author, { ...input, text: "![synthetic image](https://example.test/)" });
  assert.deepEqual(post.content, [{ kind: "text", text: "!" }, { kind: "link", text: "synthetic image", href: "https://example.test/" }]);
  assert.deepEqual(post.verification, { state: "unknown" });
  assert.equal(post.endorsement, "not-implied");
  assert.throws(() => configured.publish(author, { ...input, text: "See https://example.test/" }), SocialInputError);
});

test("previously admitted presentation text survives structural replay but is held in normal views", () => {
  const repo = new InMemoryCommunityRepository<SocialRecord>(() => new Date(f.now * 1000).toISOString());
  // A structurally valid legacy fixture from before the local admission
  // policy change. Keep private history intact; don't infer current approval.
  const legacy = { id: author.principalId, handle: "synthetic_author", displayName: "René",
    bio: [{ kind: "text" as const, text: "Synthetic profile" }], links: [],
    privacy: { visibility: "public" as const, allowTranslation: false, allowTranscription: false } };
  repo.append({ id: "synthetic-profile-event", kind: "profile", at: f.now, profile: legacy, originalBio: "Synthetic profile" });
  const previous: Post = { id: "synthetic-legacy-post", authorId: author.principalId, kind: "ruff", link: asset,
    createdAt: f.now, updatedAt: f.now, revision: 1, visibility: "public", evidenceReferences: [],
    content: [{ kind: "text", text: "See https://example.test/" }], statement: "user-statement",
    verification: { state: "unknown" }, endorsement: "not-implied" };
  repo.append({ id: "synthetic-post-event", kind: "post", at: f.now, post: previous, original: "See https://example.test/" });
  const social = new SocialService(repo, () => f.now);
  assert.equal(social.profile(viewer, author.principalId), null);
  assert.equal(social.post(viewer, previous.id), null);
  assert.deepEqual(social.feed(viewer, "asset", asset.id), { items: [] });
  assert.deepEqual(social.ownHistory(author, previous.id), [previous]);
  assert.equal(social.ownerOf({ kind: "profile", id: author.principalId }), author.principalId);
  assert.deepEqual(social.currentPost(previous.id), previous);

  social.upsertProfile(author, { ...profile("synthetic_author"), privacy: { visibility: "public" } });
  const corrected = social.edit(author, previous.id, { text: "Synthetic correction" });
  assert.equal(social.profile(viewer, author.principalId)?.displayName, "Synthetic person");
  assert.deepEqual(social.post(viewer, previous.id), corrected);
  assert.deepEqual(social.ownHistory(author, previous.id), [previous, corrected]);
});

test("removing a synthetic allowlist host preserves journal replay without extending admission to old links", () => {
  const repo = new InMemoryCommunityRepository<SocialRecord>(() => new Date(f.now * 1000).toISOString());
  const configured = new SocialService(repo, () => f.now, { allowedHosts: ["example.test"] });
  configured.upsertProfile(author, { ...profile("synthetic_author"), links: ["https://example.test/"],
    privacy: { visibility: "public" } });
  const post = configured.publish(author, { kind: "ruff", link: asset, text: "[reference](https://example.test/)", visibility: "public" });

  const conservative = new SocialService(repo, () => f.now);
  assert.equal(conservative.profile(viewer, author.principalId), null);
  assert.equal(conservative.post(viewer, post.id), null);
  assert.deepEqual(conservative.feed(viewer, "asset", asset.id), { items: [] });
  assert.deepEqual(conservative.ownHistory(author, post.id), [post]);
  assert.throws(() => conservative.upsertProfile(author, profile("synthetic_author")), SocialInputError);
  conservative.upsertProfile(author, { ...profile("synthetic_author"), links: [] });
  assert.deepEqual(conservative.profile(viewer, author.principalId)?.links, []);
});
