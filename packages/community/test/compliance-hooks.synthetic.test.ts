import assert from "node:assert/strict";
import test from "node:test";
import { CommunityQueries, InMemoryCommunityRepository, PostingService, PreferenceStore,
  SocialBackend, SocialService, promotionalReuseStatus } from "../src/index.js";
import type { CommunityRecord, PostInput, SocialRecord } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const author = f.actor("synthetic-author");
const creator = f.actor("synthetic-creator", [{ role: "creator", projectId: f.project }]);
const viewer = f.actor("synthetic-viewer");
const clock = () => f.now;
const iso = () => new Date(f.now * 1000).toISOString();
const pending = { code: "compliance-pending" };
const profiles = ["localnet", "devnet", "production", ""] as const;
function eachNonTest(run: () => void): void {
  const previous = process.env.BARK_FRONTIER_PROFILE;
  try {
    for (const profile of profiles) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      run();
    }
  } finally {
    if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = previous;
  }
}
function localCommunity() {
  const repo = new InMemoryCommunityRepository<CommunityRecord>(iso);
  return { repo, posting: new PostingService(repo, clock),
    queries: new CommunityQueries(repo, PreferenceStore.memory(iso)) };
}
const chat = (idempotencyKey: string): PostInput => ({
  projectId: f.project, kind: "chat", text: "Synthetic community statement " + idempotencyKey, source: { origin: "bark" }, idempotencyKey,
});
const announcement = (idempotencyKey: string): PostInput => ({
  ...chat(idempotencyKey), kind: "announcement",
});

test("Q05 community chat and announcement publication deny new writes and replay in every non-test profile", () => {
  const { repo, posting } = localCommunity();
  posting.post(author, chat("prior-chat"));
  posting.post(creator, announcement("prior-announcement"));
  const before = repo.all();
  eachNonTest(() => {
    assert.throws(() => posting.post(author, chat("new-chat")), pending);
    assert.throws(() => posting.post(creator, announcement("new-announcement")), pending);
    assert.throws(() => posting.post(author, chat("prior-chat")), pending);
    assert.throws(() => posting.post(creator, announcement("prior-announcement")), pending);
    assert.deepEqual(repo.all(), before);
  });
});

test("Q05 community history is withheld from announcement, chat and feed views outside test", () => {
  const { repo, posting, queries } = localCommunity();
  posting.post(author, chat("one"));
  posting.post(creator, announcement("two"));
  assert.equal(queries.feed(viewer, f.project).items.length, 2);
  assert.equal(queries.chat(viewer, f.project).items.length, 1);
  assert.equal(queries.announcements(viewer, f.project).items.length, 1);
  const before = repo.all();
  eachNonTest(() => {
    assert.deepEqual(queries.feed(viewer, f.project).items, []);
    assert.deepEqual(queries.chat(viewer, f.project).items, []);
    assert.deepEqual(queries.announcements(viewer, f.project).items, []);
    assert.deepEqual(queries.ownAppeals(viewer, f.project).items, []);
    assert.deepEqual(repo.all(), before);
  });
});

function socialFixture() {
  const backend = SocialBackend.memory(clock);
  backend.service.upsertProfile(author, { handle: "synthetic_author", displayName: "Synthetic author",
    bio: "Synthetic profile", privacy: { visibility: "public" } });
  backend.service.upsertProfile(viewer, { handle: "synthetic_viewer", displayName: "Synthetic viewer", bio: "" });
  backend.service.follow(viewer, author.principalId, true);
  const input = { kind: "ruff", text: "Synthetic author statement", link: { kind: "asset", id: "synthetic-asset" },
    visibility: "public" } as const;
  const post = backend.service.publish(author, input);
  return { backend, input, post };
}

test("Q05 social authoring refuses public post publication and edit; owner history stays intact", () => {
  const { backend, input, post } = socialFixture();
  eachNonTest(() => {
    assert.throws(() => backend.service.publish(author, input), pending);
    assert.throws(() => backend.service.edit(author, post.id, { text: "Synthetic edit" }), pending);
    assert.deepEqual(backend.service.ownHistory(author, post.id), [post]);
  });
});

test("Q05 direct social reads and cached feed projections cannot redisclose old content outside test", () => {
  const { backend, post } = socialFixture();
  const { service } = backend;
  assert.deepEqual(service.post(viewer, post.id), post);
  assert.equal(service.feed(viewer, "home").items.length, 1);
  assert.deepEqual(service.listedPost(viewer, post.id), post);
  const ownProfile = service.profile(author, author.principalId);
  const ownRelations = service.ownRelations(viewer);
  eachNonTest(() => {
    assert.throws(() => service.post(viewer, post.id), pending);
    assert.equal(service.post(viewer, "synthetic-missing"), null);
    assert.equal(service.listedPost(viewer, post.id), null);
    assert.equal(service.listedPost(author, post.id), null);
    assert.deepEqual(service.feed(viewer, "home").items, []);
    assert.deepEqual(service.feed(viewer, "asset", post.link.id).items, []);
    assert.deepEqual(service.feed(viewer, "profile", author.principalId).items, []);
    assert.deepEqual(service.feed(author, "profile", author.principalId).items, []);
    assert.throws(() => service.profile(viewer, author.principalId), pending);
    assert.equal(service.profile(viewer, "synthetic-missing"), null);
    assert.equal(service.listedProfile(viewer, author.principalId), null);
    assert.equal(service.listedProfile(author, author.principalId), null);
    assert.deepEqual(service.post(author, post.id), post);
    assert.deepEqual(service.profile(author, author.principalId), ownProfile);
    assert.deepEqual(service.ownRelations(viewer), ownRelations);
  });
});

test("Q05 new audience-facing profiles are denied but private updates and owner reads remain available", () => {
  const { backend } = socialFixture();
  const input = { handle: "synthetic_viewer", displayName: "Synthetic viewer", bio: "Synthetic private note" };
  eachNonTest(() => {
    assert.throws(() => backend.service.upsertProfile(viewer, { ...input, privacy: { visibility: "public" } }), pending);
    const own = backend.service.upsertProfile(viewer, input);
    assert.equal(own.privacy.visibility, "private");
    assert.deepEqual(backend.service.profile(viewer, viewer.principalId), own);
  });
});

test("Q05 public profile associations cannot be published but owner-only display and revocation remain available", () => {
  const { backend } = socialFixture();
  const { service } = backend;
  service.setWallet(author, "synthetic-prior-wallet", true);
  eachNonTest(() => {
    assert.throws(() => service.setWallet(author, "synthetic-new-wallet", true), pending);
    assert.doesNotThrow(() => service.setWallet(author, "synthetic-prior-wallet", false));
    assert.deepEqual(service.profile(author, author.principalId)?.wallets, []);
    // The same display association on a private profile discloses nothing to
    // a third-party reader; publication remains separately gated.
    service.setWallet(viewer, "synthetic-private-wallet", true);
    assert.equal(service.profile(viewer, viewer.principalId)?.wallets.length, 1);
    assert.equal(service.profile(author, viewer.principalId), null);
  });
});

test("Q05 journal callback cannot publish after current profile becomes non-test before append", () => {
  const repo = new InMemoryCommunityRepository<SocialRecord>(iso);
  const prior = process.env.BARK_FRONTIER_PROFILE;
  let reads = 0, refuseAt = Infinity;
  const service = new SocialService({
    all() {
      if (++reads === refuseAt) process.env.BARK_FRONTIER_PROFILE = "localnet";
      return repo.all();
    },
    append: row => repo.append(row),
    get: id => repo.get(id),
  }, clock);
  service.upsertProfile(author, { handle: "synthetic_author", displayName: "Synthetic author", bio: "" });
  const before = repo.all();
  const input = { kind: "ruff", text: "Synthetic publication", link: { kind: "project", id: f.project },
    visibility: "public" } as const;
  // First read is current state, second is prospective replay before append.
  refuseAt = reads + 2;
  try {
    assert.throws(() => service.publish(author, input), pending);
    assert.deepEqual(repo.all(), before);
  } finally {
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prior;
  }
});

test("Q05 promotional reuse refuses even a current consent, keeping owner's instruction and revocation available", () => {
  const { backend, post } = socialFixture();
  const grant = backend.consent.set(author, post.id, true);
  assert.deepEqual(promotionalReuseStatus(), { state: "unavailable", reason: "frontier-pending" });
  eachNonTest(() => {
    assert.throws(() => promotionalReuseStatus(), pending);
    const revoked = backend.consent.set(author, post.id, false);
    assert.equal(revoked.granted, false);
    assert.deepEqual(backend.consent.current(author, post.id), revoked);
    assert.deepEqual(backend.consent.history(author, post.id), [grant, revoked]);
    assert.throws(() => promotionalReuseStatus(), pending);
  });
});
