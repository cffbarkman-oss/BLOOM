import assert from "node:assert/strict";
import test from "node:test";
import {
  InMemoryCommunityRepository, SocialService, SocialModerationService,
  type CommunityIdentity, type SocialRecord, type SocialModerationRecord,
} from "@bark/community";
import { MessagingService, type MessagingRecord, type Eligibility } from "@bark/messaging";
import { ListingService, ListingWorkflow, type ListingRecord, type ListingRequest } from "@bark/market";
import { InMemoryRepository } from "@bark/project";
import { FixtureReplaySource, projectEvents, createVenueRegistry, type FixtureEvent, type Projection } from "@bark/projection";
import { SearchIndex } from "../src/search.js";
import { SearchSources, type DiscoveryPermission, type ProjectSearchMetadata, type SearchSubject } from "../src/sources.js";

const f = { synthetic: true, at: 1700000000, projectId: "synthetic-project", mint: "synthetic-address-X" } as const;
const actor = (principalId: string): CommunityIdentity => ({
  principalId, credential: { id: "credential-" + principalId, scopes: ["read"] }, chatProjects: [f.projectId],
  roles: principalId === "moderator" ? [{ role: "bark-moderator" }] : [],
});
const author = actor("author"), viewer = actor("viewer"), moderator = actor("moderator"), stranger = actor("stranger");
const identities = [author, viewer, moderator, stranger];
const evidence = { id: "synthetic-metadata-evidence", source: "synthetic-host", observedAt: new Date(f.at * 1000).toISOString() };
const metadata: ProjectSearchMetadata = {
  synthetic: true, project: { id: f.projectId, creatorId: author.principalId, chain: "solana-localnet",
    identity: { name: "Synthetic Cedar", symbol: "CED", description: "Synthetic leaf" }, tokenId: { status: "unknown" } },
  origin: { status: "unknown" }, verification: { status: "unknown" },
};
const projectionEvent = (commitment: FixtureEvent["commitment"]): FixtureEvent => ({
  synthetic: true, id: "synthetic-launch:pumpfun:launch:0", kind: "launch", source: "pumpfun", slot: 1, index: 0,
  blockTime: f.at, signature: "synthetic-launch", projectId: f.projectId, chain: "solana-localnet", mint: f.mint,
  programId: "synthetic-program", commitment, observedAt: evidence.observedAt, payload: { type: "launch", creatorAddress: "synthetic-creator-address" },
});
const registry = createVenueRegistry([{ programId: "synthetic-program", name: "Synthetic venue", role: "curve", accounts: {} }]);
const replay = (...events: FixtureEvent[]) => projectEvents(new FixtureReplaySource(events), registry);

function setup(workflow?: Pick<ListingWorkflow, "lookup">) {
  let now: number = f.at;
  const clock = () => now, iso = () => new Date(now * 1000).toISOString();
  const socialRepo = new InMemoryCommunityRepository<SocialRecord>(iso);
  const moderationRepo = new InMemoryCommunityRepository<SocialModerationRecord>(iso);
  const messagingRepo = new InMemoryCommunityRepository<MessagingRecord>(iso);
  const listingRemovals = new Set<string>();
  const social: SocialService = new SocialService(socialRepo, clock, { moderation: {
    isHidden: target => moderation.isHidden(target),
    isRemovedFromListings: target => listingRemovals.has(target.kind + ":" + target.id),
  } });
  const moderation: SocialModerationService = new SocialModerationService(moderationRepo, target => social.ownerOf(target), clock);
  let eligibility: Eligibility = { eligible: true, reason: "eligible" };
  const messaging = new MessagingService(messagingRepo, clock, {
    retentionSeconds: 60, windowSeconds: 60, accountMax: 10, roomMax: 10, requestMax: 2, inviteMax: 10,
    relationship: (identity, other) => {
      const relation = social.relationshipForMessaging(identity, other);
      return !relation.known ? "unknown" : relation.blocked ? "blocked" : relation.friends ? "friends" : "others";
    }, eligibility: () => eligibility,
  });
  const access = new Map<string, DiscoveryPermission | null>();
  const denied = new Set<string>();
  let currentProjection: Projection = replay(), currentMetadata: ProjectSearchMetadata | null = metadata;
  const index = new SearchIndex();
  const key = ({kind, id}: SearchSubject) => kind + ":" + id;
  const sources = new SearchSources(index, {
    synthetic: true, social, messaging, projection: () => currentProjection, project: () => currentMetadata,
    workflow,
    ownerIdentity: id => identities.find(identity => identity.principalId === id) ?? null,
    discovery: subject => access.has(key(subject)) ? access.get(key(subject))! : { state: "visible", visibility: "public" },
    canView: subject => !denied.has(key(subject)),
  });
  for (const identity of identities) social.upsertProfile(identity, {
    handle: identity.principalId, displayName: "Synthetic " + identity.principalId, bio: "Synthetic biography", privacy: { visibility: "public" },
  });
  const updateSocial = () => sources.socialEvent(socialRepo.all().at(-1)!);
  const updateModeration = (target?: Parameters<SearchSources["moderationEvent"]>[1]) => sources.moderationEvent(moderationRepo.all().at(-1)!, target);
  const query = (text: string, identity: CommunityIdentity | null = viewer) => index.search(text, sources.audience(identity));
  return { index, sources, social, moderation, messaging, access, denied, query, socialRepo, listingRemovals,
    updateSocial, updateModeration, updateMessaging: () => sources.messagingEvent(messagingRepo.all().at(-1)!),
    setProjection: (projection: Projection) => { currentProjection = projection; },
    setMetadata: (project: ProjectSearchMetadata | null) => { currentMetadata = project; },
    setEligibility: (value: Eligibility) => { eligibility = value; }, advance: () => { now++; },
  };
}

function none(result: ReturnType<ReturnType<typeof setup>["query"]>): void {
  assert.equal(result.total, 0);
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.suggestions, []);
}

const publicProfile = (displayName: string) => ({ handle: "author", displayName, bio: "Synthetic profile words", privacy: { visibility: "public" as const } });

test("projection trigger refreshes finalized identity only", () => {
  const t = setup();
  const confirmed = projectionEvent("confirmed"), finalized = projectionEvent("finalized");
  t.setProjection(replay(confirmed)); t.sources.projectionEvent(confirmed);
  none(t.query("CED"));
  t.setProjection(replay(confirmed, finalized)); t.sources.projectionEvent(finalized);
  const result = t.query("CED");
  assert.equal(result.total, 2);
  assert.deepEqual(new Set(result.items.map(item => item.kind)), new Set(["project", "token"]));
  assert.equal(t.query(f.mint).items.every(row => row.components.exactAddress), true);
  assert.equal(result.items.every(row => row.components.barkLaunched === null && row.components.verifiedMatch === false), true);
  assert.equal(result.items.every(row => row.components.recency === f.at), true);
  const updated: ProjectSearchMetadata = { ...metadata, project: { ...metadata.project, identity: { ...metadata.project.identity, name: "Synthetic Willow", symbol: "WIL" } },
    origin: { status: "observed", evidence, value: { projectId: f.projectId, origin: "bark-launched" } },
    verification: { status: "observed", evidence, value: { projectId: f.projectId, name: "Synthetic Willow", ticker: "WIL", state: "verified" } } };
  t.setMetadata(updated);
  // Missing update cannot expose the former identity.
  none(t.query("CED"));
  t.sources.projectionEvent(finalized);
  const renamed = t.query("WIL");
  assert.equal(renamed.items[0]?.kind, "project");
  assert.equal(renamed.items[0]?.components.verifiedMatch, true);
  assert.equal(renamed.items.every(row => row.components.barkLaunched === true), true);
  assert.equal(renamed.items.find(row => row.kind === "token")?.label, null);
  none(t.query("CED"));
  // Stale proof must not follow a rename or another project.
  t.setMetadata({ ...updated, project: { ...updated.project, identity: { ...updated.project.identity, name: "Synthetic Pine" } },
    origin: { status: "observed", evidence, value: { projectId: "other-project", origin: "bark-launched" } } });
  t.sources.refreshProject(f.projectId);
  assert.equal(t.query("WIL").total, 2);
  assert.equal(t.query("WIL").items.every(row => row.components.barkLaunched === null && !row.components.verifiedMatch), true);
  t.setMetadata({ ...updated, project: { ...updated.project, tokenId: { status: "observed", evidence,
    value: { chain: metadata.project.chain, address: "synthetic-mismatch" } } } });
  none(t.query("WIL"));
  t.sources.refreshProject(f.projectId);
  none(t.query(f.mint));
});

test("project grant withdrawal also hides token metadata", () => {
  const t = setup(), finalized = projectionEvent("finalized");
  t.setProjection(replay(finalized)); t.sources.projectionEvent(finalized);
  assert.equal(t.query("CED").total, 2);
  t.denied.add("project:" + f.projectId);
  none(t.query("CED"));
  t.denied.clear();
  for (const [left, right] of [[viewer, author], [author, viewer]] as const) {
    t.social.preference(left, right.principalId, "block", true); t.updateSocial();
    none(t.query("CED"));
    t.social.preference(left, right.principalId, "block", false); t.updateSocial();
    assert.equal(t.query("CED").total, 2);
  }
  for (const permission of [{ state: "removed", visibility: "public" }, { state: "visible", visibility: "private" }, null] as const) {
    t.access.set("project:" + f.projectId, permission);
    none(t.query("CED"));
    t.sources.refreshProject(f.projectId);
    none(t.query(f.mint));
    t.access.clear(); t.sources.refreshProject(f.projectId);
    assert.equal(t.query("CED").total, 2);
  }
  t.setMetadata(null);
  none(t.query("CED"));
  t.sources.refreshProject(f.projectId);
  t.setMetadata(metadata);
  none(t.query("CED"));
});

test("social edit replay never resurrects old text", () => {
  const t = setup();
  t.social.upsertProfile(author, publicProfile("Synthetic Aspen")); t.updateSocial();
  const original = t.social.publish(author, { kind: "ruff", text: "Synthetic elm statement", visibility: "public", link: { kind: "asset", id: f.mint } });
  const originalEvent = t.socialRepo.all().at(-1)!;
  t.updateSocial();
  assert.equal(t.query("elm").items[0]?.kind, "post");
  t.advance();
  t.social.edit(author, original.id, { text: "Synthetic fir statement" });
  none(t.query("elm"));
  t.updateSocial();
  t.sources.socialEvent(originalEvent);
  none(t.query("elm"));
  assert.equal(t.query("fir").items[0]?.title, "Synthetic fir statement");
  t.social.upsertProfile(author, publicProfile("Synthetic Birch"));
  none(t.query("Aspen"));
  t.updateSocial();
  assert.equal(t.query("Birch").items[0]?.kind, "profile");
});

test("private profile hides authored posts even from owner", () => {
  const t = setup();
  t.social.upsertProfile(author, publicProfile("Synthetic Juniper")); t.updateSocial();
  t.social.publish(author, { kind: "thesis", text: "Synthetic oak thesis", visibility: "public", link: { kind: "asset", id: f.mint } }); t.updateSocial();
  assert.equal(t.query("oak", author).total, 1);
  t.social.upsertProfile(author, { ...publicProfile("Synthetic Juniper"), privacy: { visibility: "private" } });
  for (const who of [author, viewer, null]) { none(t.query("Juniper", who)); none(t.query("oak", who)); }
  t.updateSocial();
  t.social.upsertProfile(author, publicProfile("Synthetic Juniper")); t.updateSocial();
  assert.equal(t.query("oak").total, 1);
});

test("post privacy, social blocks and follower revocation precede ranking", () => {
  const t = setup();
  const post = t.social.publish(author, { kind: "ruff", text: "Synthetic spruce statement", link: { kind: "asset", id: f.mint }, visibility: "followers" });
  t.updateSocial(); none(t.query("spruce"));
  t.social.follow(viewer, author.principalId, true); t.updateSocial();
  assert.equal(t.query("spruce").total, 1);
  for (const [left, right] of [[viewer, author], [author, viewer]] as const) {
    t.social.preference(left, right.principalId, "block", true); t.updateSocial();
    none(t.query("spruce"));
    t.social.preference(left, right.principalId, "block", false); t.updateSocial();
    assert.equal(t.query("spruce").total, 1);
  }
  t.social.follow(viewer, author.principalId, false); t.updateSocial(); none(t.query("spruce"));
  t.social.edit(author, post.id, { text: "Synthetic spruce statement", visibility: "private" }); t.updateSocial();
  none(t.query("spruce", author));
});

test("social moderation removes results and suggestions before refresh", () => {
  const t = setup();
  const post = t.social.publish(author, { kind: "ruff", text: "Synthetic cypress statement", visibility: "public", link: { kind: "asset", id: f.mint } }); t.updateSocial();
  const target = { kind: "post", id: post.id } as const;
  assert.equal(t.query("cypr").total, 1);
  const action = t.moderation.moderate(moderator, { id: "synthetic-hide", target, action: "hide", ground: "spam", reason: "Synthetic moderation" });
  none(t.query("cypr"));
  t.updateModeration(); none(t.query("cypr", author));
  t.moderation.reverse(moderator, "synthetic-reversal", action.id, "Synthetic review"); t.updateModeration(target);
  assert.equal(t.query("cypr").total, 1);
  t.moderation.moderate(moderator, { id: "synthetic-remove", target, action: "remove", ground: "spam", reason: "Synthetic moderation" }); t.updateModeration();
  // An old post event cannot restore a removed result.
  t.updateSocial(); none(t.query("cypr"));
});

test("room titles need discovery, active membership and eligibility", () => {
  const t = setup();
  const room = t.messaging.createRoom(author, { kind: "group", title: "Synthetic room walnut" });
  t.access.set("room:" + room.id, null); t.updateMessaging();
  t.messaging.setMembership(author, room.id, viewer.principalId, true); t.updateMessaging();
  t.messaging.setMembership(viewer, room.id, viewer.principalId, true); t.updateMessaging();
  none(t.query("walnut"));
  t.access.clear(); t.sources.refreshRoom(room.id, author.principalId);
  assert.equal(t.query("walnut").items[0]?.kind, "room");
  none(t.query("walnut", stranger)); none(t.query("walnut", null));
  t.messaging.setMembership(author, room.id, stranger.principalId, true); t.updateMessaging();
  none(t.query("walnut", stranger)); // invitation is not membership
  t.setEligibility({ eligible: false, reason: "eligibility-unknown" }); none(t.query("walnut"));
  t.setEligibility({ eligible: true, reason: "eligible" });
  t.social.preference(author, viewer.principalId, "block", true); none(t.query("walnut"));
  t.social.preference(author, viewer.principalId, "block", false);
  assert.equal(t.query("walnut").total, 1);
  t.messaging.setMembership(viewer, room.id, viewer.principalId, false); t.updateMessaging();
  none(t.query("walnut"));
});

test.todo("TODO(frontier: F14) Q04/Q05 approved search discovery, identity, room publication and retention policy");

test("current listing suppression excludes stale search rows", () => {
  const t = setup();
  const post = t.social.publish(author, { kind: "ruff", text: "Synthetic elm report", link: { kind: "project", id: f.projectId }, visibility: "public" });
  t.updateSocial();
  assert.equal(t.query("elm report").total, 1);
  // Trusted current listing view intentionally narrower than direct access.
  // A retained stale search row must not be returned or counted.
  t.listingRemovals.add("post:" + post.id);
  assert.ok(t.social.post(viewer, post.id));
  none(t.query("elm report"));
  t.listingRemovals.clear();
  assert.equal(t.query("elm report").total, 1);
});

test("listing workflow removal hides both project and token hits before refresh", () => {
  const time = (offset: number) => new Date((f.at + offset) * 1000).toISOString();
  const asset = { chain: metadata.project.chain, address: f.mint };
  const workflow = new ListingWorkflow(new InMemoryRepository<ListingRequest>(() => evidence.observedAt), {
    synthetic: true, assetOf: id => id === f.projectId ? { asset, origin: { status: "observed", value: "bark-launched", evidence } } : null,
    legacyListing: () => null, independentReviewer: () => false,
  });
  const requestId = "synthetic-listing-request";
  workflow.submit({ id: requestId, projectId: f.projectId, asset, evidenceRefs: [evidence.id] }, "requester", time(1));
  const t = setup(workflow), finalized = projectionEvent("finalized");
  t.setProjection(replay(finalized));
  t.sources.projectionEvent(finalized);
  none(t.query("CED"));
  workflow.startReview(requestId, "reviewer", time(2));
  workflow.decide(requestId, "reviewer", time(3));
  t.sources.refreshProject(f.projectId);
  assert.equal(t.query("CE").total, 2);
  assert.equal(t.query(f.mint).total, 2);
  assert.equal(t.query("CE").suggestions.length > 0, true);
  // The route intersects a separately bound audience with this source
  // guard. Even an overly broad host audience must not bypass listing state.
  const listingAudience = { viewerId: viewer.principalId, canView: t.sources.listingAllows.bind(t.sources) };
  assert.equal(t.index.search(f.mint, listingAudience).total, 2);

  workflow.remove(requestId, "listing-policy", "remover", time(4));
  // No accepted listing/refresh event has been delivered. Both indexed rows
  // are filtered from hits, counts and suggestions with current listing state.
  for (const who of [author, viewer, null]) {
    none(t.query("CE", who));
    none(t.query("Synthetic Cedar", who));
    none(t.query(f.mint, who));
  }
  none(t.index.search(f.mint, listingAudience));
  none(t.index.search("CE", listingAudience));
  workflow.appeal(requestId, { evidenceRefs: [evidence.id] }, "requester", time(5));
  none(t.query("CE"));
  t.sources.projectionEvent(finalized); // Old event cannot relist.
  none(t.query(f.mint));

  const alias = "synthetic-other-project";
  const aliasedEvent = { ...finalized, projectId: alias };
  t.setProjection(replay(aliasedEvent));
  t.setMetadata({ ...metadata, project: { ...metadata.project, id: alias } });
  t.sources.projectionEvent(aliasedEvent);
  none(t.query(f.mint));
  none(t.query("CE"));
  none(t.index.search(f.mint, listingAudience));
});

test("unavailable listing authority excludes cached project and token rows", () => {
  let unavailable = false;
  const t = setup({ lookup() {
    if (unavailable) throw new Error("Synthetic listing store unavailable");
    return { managed: false, listing: null, visible: true };
  } });
  const finalized = projectionEvent("finalized");
  t.setProjection(replay(finalized)); t.sources.projectionEvent(finalized);
  assert.equal(t.query("CE").total, 2);
  unavailable = true;
  none(t.query("CE"));
  none(t.query(f.mint));
});

test("terminal legacy delisting also excludes cross-entity search", () => {
  const asset = { chain: metadata.project.chain, address: f.mint };
  const origin = { status: "observed", value: "bark-launched", evidence } as const;
  const legacy = new ListingService(new InMemoryRepository<ListingRecord>(() => evidence.observedAt));
  legacy.review({ projectId: f.projectId, origin }, "legacy-admin", evidence.observedAt);
  const workflow = new ListingWorkflow(new InMemoryRepository<ListingRequest>(() => evidence.observedAt), {
    synthetic: true, assetOf: id => id === f.projectId ? { asset, origin } : null,
    legacyListing: id => legacy.get(id), independentReviewer: () => false,
  });
  const t = setup(workflow), finalized = projectionEvent("finalized");
  t.setProjection(replay(finalized)); t.sources.projectionEvent(finalized);
  assert.equal(t.query(f.mint).total, 2);
  legacy.delist(f.projectId, "owner-request", "legacy-admin", evidence.observedAt);
  none(t.query(f.mint)); none(t.query("CE"));
});

test("non-test source refresh and stale audience reads suppress Bark and unknown promotion, retain explicit external facts", () => {
  const prior = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "test";
    const t = setup(), finalized = projectionEvent("finalized");
    t.setProjection(replay(finalized));
    t.setMetadata({ ...metadata, origin: { status: "observed", evidence, value: { projectId: f.projectId, origin: "bark-launched" } } });
    t.sources.projectionEvent(finalized);
    const post = t.social.publish(author, { kind: "ruff", text: "Synthetic promotional spruce", link: { kind: "asset", id: f.mint }, visibility: "public" });
    t.updateSocial();
    assert.equal(t.query("CED").total, 2);
    assert.equal(t.query("spruce").total, 1);
    for (const profile of ["devnet", "localnet", "production", "unknown"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      none(t.query("CED"));
      none(t.query("spruce"));
      t.sources.refreshProject(f.projectId);
      t.sources.refreshSocial({ kind: "post", id: post.id });
      none(t.index.search("CED", { viewerId: viewer.principalId, canView: () => true }));
      none(t.index.search("spruce", { viewerId: viewer.principalId, canView: () => true }));
      t.setMetadata(metadata); // Unknown is not external or unrestricted.
      t.sources.refreshProject(f.projectId);
      none(t.query("CED"));
      t.setMetadata({ ...metadata, origin: { status: "observed", evidence, value: { projectId: f.projectId, origin: "external" } } });
      t.sources.refreshProject(f.projectId);
      assert.equal(t.query("CED").total, 2);
      t.setMetadata({ ...metadata, origin: { status: "observed", evidence, value: { projectId: f.projectId, origin: "bark-launched" } } });
      none(t.query("CED"));
    }
  } finally {
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prior;
  }
});
