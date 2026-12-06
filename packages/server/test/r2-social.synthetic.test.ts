import assert from "node:assert/strict";
import { test } from "node:test";
import { matchRoute, type LaunchpadMode } from "@bark/api";
import {
  CommunityQueries, InMemoryCommunityRepository, ModerationService, PostingService, PreferenceStore, SocialBackend,
  type CommunityIdentity, type CommunityRecord,
} from "@bark/community";
import { readSocial, type R2SocialBinding } from "../src/routes/r2/social.js";

const time = 1796342400;
const project = "synthetic-project";
const viewerId = "synthetic-viewer";
const credential = "synthetic-credential";
const profileId = "synthetic-other";
const mode = "demo";
const clock = () => time;
const iso = () => new Date(time * 1000).toISOString();

function actor(id: string, roles: CommunityIdentity["roles"] = [], keyId = id): CommunityIdentity {
  return { principalId: id, credential: { id: keyId, scopes: ["read"] }, chatProjects: [project], roles };
}
function fixture() {
  const repository = new InMemoryCommunityRepository<CommunityRecord>(iso);
  const preferences = PreferenceStore.memory(iso);
  const posting = new PostingService(repository, clock);
  const moderation = new ModerationService(repository, clock);
  const community = new CommunityQueries(repository, preferences);
  const social = SocialBackend.memory(clock, { allowedHosts: ["example.test"] });
  const viewer = actor(viewerId, [], credential);
  const creator = actor("synthetic-creator", [{ role: "creator", projectId: project }]);
  const other = actor(profileId);
  const muted = actor("synthetic-muted");
  const staff = actor("synthetic-staff", [{ role: "bark-moderator" }]);
  const binding: R2SocialBinding = {
    synthetic: true, credentialId: credential, mode, viewer, projectIds: [project], profileIds: [profileId],
    observedAt: time, community, preferences, social,
  };
  return { binding, community, preferences, posting, moderation, social, viewer, creator, other, muted, staff };
}
async function read(binding: R2SocialBinding | null, path: string, selectedMode: LaunchpadMode = mode) {
  const url = new URL(path, "http://synthetic.invalid");
  const match = matchRoute("GET", url.pathname);
  assert.ok(match);
  return readSocial({ bind: () => binding }, url, match, time + 60, selectedMode, credential);
}
const hubPath = `/v1/views/r2/community/${project}?mode=demo`;
const ownPath = `/v1/views/r2/profile/${viewerId}?mode=demo`;
const otherPath = `/v1/views/r2/profile/${profileId}?mode=demo`;
const modPath = `/v1/views/r2/moderation?mode=demo&projectId=${project}`;

test("R2 community uses existing viewer-specific queries", async () => {
  const { binding, creator, viewer, other, muted, preferences, posting, moderation } = fixture();
  const post = (author: CommunityIdentity, kind: "announcement" | "chat", body: string, key: string) =>
    posting.post(author, { kind, projectId: project, text: body, source: { origin: "bark" }, idempotencyKey: key });
  post(creator, "announcement", "Creator statement", "synthetic-announcement");
  post(viewer, "chat", "Visible discussion", "synthetic-visible");
  post(muted, "chat", "Muted discussion", "synthetic-muted");
  const hidden = post(other, "chat", "Hidden discussion", "synthetic-hidden");
  preferences.set(viewer, muted.principalId, "mute", true);
  moderation.moderate(creator, { id: "synthetic-hidden-action", projectId: project, role: "creator", action: "hide",
    target: { kind: "post", postId: hidden.id }, ground: "spam", reason: "Private moderation reason" });
  const result = await read(binding, hubPath);
  if (result.screen !== "R2-05") assert.fail("wrong view");
  const data = result.data!;
  assert.equal(data.announcements.value?.length, 1);
  assert.equal(data.discussion.value?.length, 1);
  assert.equal(data.feed.value?.some(event => event.kind === "community-visibility-changed"), true);
  assert.equal(data.discussion.observedAt, String(time));
  assert.equal(data.announcements.value?.[0]?.attribution.statement, "creator-statement");
  assert.equal(data.discussion.value?.[0]?.attribution.statement, "user-statement");
  const wire = JSON.stringify(result);
  for (const forbidden of ["Muted discussion", "Hidden discussion", "Private moderation reason",
    "synthetic-hidden-action", viewerId, creator.principalId, other.principalId, muted.principalId, "authorId", "actorId", "payload"])
    assert.ok(!wire.includes(forbidden), forbidden);
});

test("R2 community panel failure preserves independent observations", async () => {
  const { binding, community } = fixture();
  const result = await read({ ...binding, community: {
    announcements: () => { throw new Error("hidden-source-details"); },
    chat: community.chat.bind(community), feed: community.feed.bind(community),
    ownModeration: community.ownModeration.bind(community), ownAppeals: community.ownAppeals.bind(community),
  }}, hubPath);
  if (result.screen !== "R2-05") assert.fail("wrong view");
  assert.equal(result.state, "partial");
  assert.equal(result.data?.announcements.value, null);
  assert.deepEqual(result.data?.discussion.value, []);
  assert.ok(!JSON.stringify(result).includes("hidden-source-details"));
});

test("R2 social binding failure blocks reads", async () => {
  const { binding } = fixture();
  // Do not consult source methods with a missing/wrong binding.
  const deny = () => assert.fail("unbound read");
  const community = { announcements: deny, chat: deny, feed: deny, ownModeration: deny, ownAppeals: deny };
  for (const candidate of [
    null,
    { ...binding, credentialId: "synthetic-wrong" },
    { ...binding, viewer: actor(viewerId, [], "synthetic-wrong") },
    { ...binding, mode: "paper" as const },
    { ...binding, synthetic: undefined as unknown as true },
    { ...binding, observedAt: NaN },
  ]) await assert.rejects(() => read(candidate && { ...candidate, community }, hubPath), { code: "unauthorized" });
  const event = { ...binding, mode: "event" as const, community };
  await assert.rejects(() => read(event, hubPath.replace("demo", "event"), "event"), { code: "unauthorized" });
  await assert.rejects(() => read({ ...binding, projectIds: [], community }, hubPath), { code: "not_found" });
  await assert.rejects(() => read({ ...binding, profileIds: [] }, otherPath), { code: "not_found" });
});

test("R2 social query rejects caller authority and cursors", async () => {
  const { binding } = fixture();
  for (const path of [hubPath + "&cursor=synthetic-cursor", ownPath + "&actor=synthetic-other",
    modPath + "&projectId=synthetic-other", otherPath + "&mode=demo", modPath + "&limit=10"])
    await assert.rejects(() => read(binding, path), { code: "bad_request" });
  await assert.rejects(() => read(binding, hubPath.replace("demo", "paper")), { code: "mode-mismatch" });
});

test("R2 profile preserves distinct private preferences", async () => {
  const { binding, viewer, other, social, preferences } = fixture();
  social.service.upsertProfile(viewer, { handle: "syntheticviewer", displayName: "Synthetic Viewer", bio: "**Synthetic bio**",
    links: ["https://example.test/profile"], privacy: { visibility: "public" } });
  social.service.upsertProfile(other, { handle: "syntheticother", displayName: "Synthetic Other", bio: "", privacy: { visibility: "public" } });
  social.service.setWallet(viewer, "synthetic-wallet", true);
  social.service.preference(viewer, other.principalId, "mute", true);
  preferences.set(viewer, "synthetic-community-muted", "mute", true);
  const result = await read({ ...binding, observations: () => ({
    reputation: { kind: "reputation", principalId: viewer.principalId, meaning: "community-participation-only-not-safety",
      observation: { state: "observed", evidenceReference: "synthetic-evidence", participationReference: "synthetic-participation", observedAt: time - 5 } },
  }) }, ownPath);
  if (result.screen !== "R2-06") assert.fail("wrong view");
  assert.equal(result.data?.identity.value?.displayName, "Synthetic Viewer");
  assert.deepEqual(result.data?.communityPreferences.value, { muted: ["synthetic-community-muted"], blocked: [] });
  assert.deepEqual(result.data?.socialPreferences.value, { muted: [profileId], blocked: [] });
  assert.equal(result.data?.reputation.observedAt, String(time - 5));
  assert.equal(result.data?.subscription.state, "unknown");
  assert.equal(result.data?.performance.status, "unavailable");
  assert.equal(result.data?.authority.status, "unavailable");
  const wire = JSON.stringify(result);
  for (const forbidden of ["synthetic-wallet", "https://", "wallets", "href", "principalId", "credentialId"])
    assert.ok(!wire.includes(forbidden), forbidden);
});

test("R2 hidden profile cannot reveal private fields", async () => {
  const { binding, viewer, other, social } = fixture();
  social.service.upsertProfile(viewer, { handle: "syntheticviewer", displayName: "Synthetic Viewer", bio: "" });
  social.service.upsertProfile(other, { handle: "syntheticother", displayName: "Hidden Name", bio: "" });
  const view = await read({ ...binding, observations: () => assert.fail("hidden profile evidence read"),
    preferences: { get: () => assert.fail("foreign preference read") } }, otherPath);
  if (view.screen !== "R2-06") assert.fail("wrong view");
  assert.equal(view.data?.identity.value, null);
  assert.equal(view.data?.communityPreferences.value, null);
  assert.equal(view.data?.socialPreferences.value, null);
  assert.ok(!JSON.stringify(view).includes("Hidden Name"));
  const absent = await read({ ...binding, profileIds: ["synthetic-absent"] }, otherPath.replace(profileId, "synthetic-absent"));
  assert.deepEqual(view, absent);
});

test("R2 moderation reveals only affected case metadata", async () => {
  const { binding, viewer, creator, other, staff, social, posting, moderation } = fixture();
  const ownPost = posting.post(viewer, { kind: "chat", projectId: project, idempotencyKey: "synthetic-own-post",
    text: "Private original", source: { origin: "bark" } });
  const otherPost = posting.post(other, { kind: "chat", projectId: project, idempotencyKey: "synthetic-other-post",
    text: "Unrelated original", source: { origin: "bark" } });
  moderation.moderate(creator, { id: "synthetic-own-action", projectId: project, action: "hide",
    role: "creator", target: { kind: "post", postId: ownPost.id }, ground: "spam", reason: "Recorded own reason" });
  moderation.moderate(creator, { id: "synthetic-unrelated-action", projectId: project, action: "hide",
    role: "creator", target: { kind: "post", postId: otherPost.id }, ground: "spam", reason: "Unrelated reason" });
  moderation.appeal(viewer, "synthetic-own-appeal", "synthetic-own-action", "Review request");
  social.service.upsertProfile(viewer, { handle: "syntheticviewer", displayName: "Synthetic Viewer", bio: "" });
  social.moderation.moderate(staff, { id: "synthetic-social-action", action: "hide",
    target: { kind: "profile", id: viewerId }, ground: "spam", reason: "Recorded profile reason" });
  const view = await read(binding, modPath);
  if (view.screen !== "R2-07") assert.fail("wrong view");
  assert.equal(view.data?.community.value?.actions.length, 1);
  assert.equal(view.data?.community.value?.actions[0]?.action.targetClass, "post");
  assert.equal(view.data?.community.value?.appeals[0]?.state, "pending");
  assert.equal(view.data?.social.value?.actions[0]?.action.targetClass, "profile");
  assert.equal(view.data?.social.value?.actions[0]?.action.reason, "Recorded profile reason");
  assert.equal(view.data?.audit.status, "unavailable");
  const wire = JSON.stringify(view);
  for (const forbidden of ["Private original", "Unrelated original", "Unrelated reason", "synthetic-unrelated-action",
    ownPost.id, otherPost.id, viewerId, creator.principalId, staff.principalId, "actorId", "appellantId", "affectedId", "reviewerId"])
    assert.ok(!wire.includes(forbidden), forbidden);
});

test("R2 moderation preserves reversal without enabling decisions", async () => {
  const { binding, viewer, staff, social } = fixture();
  social.service.upsertProfile(viewer, { handle: "syntheticviewer", displayName: "Synthetic Viewer", bio: "" });
  social.moderation.moderate(staff, { id: "synthetic-reversed", action: "remove",
    target: { kind: "profile", id: viewerId }, ground: "spam", reason: "Recorded reason" });
  social.moderation.reverse(staff, "synthetic-reversal", "synthetic-reversed", "Recorded reversal");
  const view = await read(binding, modPath);
  if (view.screen !== "R2-07") assert.fail("wrong view");
  const entry = view.data?.social.value?.actions[0];
  assert.equal(entry?.state, "reversed");
  assert.equal(entry?.state === "reversed" && entry.reversal.reason, "Recorded reversal");
  assert.equal(view.data?.decisions.status, "unavailable");
  assert.equal(view.action, "blocked");
});

test("R2 community compliance refuses publication and foreign profile reads, not owner reads", async t => {
  const priorProfile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (priorProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = priorProfile; });
  process.env.BARK_FRONTIER_PROFILE = "test";
  const { binding, viewer, social } = fixture();
  social.service.upsertProfile(viewer, { handle: "syntheticviewer", displayName: "Synthetic Viewer", bio: "" });
  for (const profile of ["devnet", "localnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    const fail = () => assert.fail("restricted read reached an injected community publication source");
    const candidate = { ...binding, community: { announcements: fail, chat: fail, feed: fail, ownModeration: fail, ownAppeals: fail } };
    await assert.rejects(() => read(candidate, hubPath), { code: "compliance-pending" });
    await assert.rejects(() => read(binding, otherPath), { code: "compliance-pending" });
    assert.equal((await read(binding, ownPath)).screen, "R2-06");
    assert.equal((await read(binding, modPath)).screen, "R2-07");
  }
});
