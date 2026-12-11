import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SocialBackend, type CommunityIdentity, type SubscriptionStatus } from "@bark/community";
import { holderDistribution, type ProjectionObservation, type HolderDistributionSnapshot } from "@bark/evidence";
import { MessagingBackend, messagingReleaseStatus, type MessagingBackendOptions } from "../src/backend.js";

const f = {
  synthetic: true,
  at: 1700000000,
  projectId: "synthetic-project",
  assetId: "synthetic-mint",
  ownerId: "synthetic-owner",
} as const;
const user = (principalId: string, project = false): CommunityIdentity => ({
  principalId, credential: { id: "synthetic-credential-" + principalId, scopes: ["read"] },
  roles: project ? [{ role: "creator", projectId: f.projectId }] : [],
  chatProjects: project ? [f.projectId] : [],
});
const alice = user("alice", true);
const bob = user("bob");
const moderator: CommunityIdentity = { ...user("moderator"), roles: [{ role: "bark-moderator" }] };
const config: MessagingBackendOptions = {
  retentionSeconds: 120, windowSeconds: 60, accountMax: 20, roomMax: 20, requestMax: 2,
  holderFreshnessSeconds: 10, subscriptionFreshnessSeconds: 20,
};

function setup(clock: () => number) {
  const social = SocialBackend.memory(clock);
  for (const actor of [alice, bob, moderator]) {
    social.service.upsertProfile(actor, { handle: actor.principalId, displayName: actor.principalId, bio: "synthetic profile" });
  }
  return social;
}

test("composed holder room rechecks snapshot freshness and never uses self-declared wallet associations", () => {
  let now: number = f.at;
  const social = setup(() => now);
  const base = { source: "synthetic-source", commitment: "finalized" as const, observedAt: new Date(f.at * 1000).toISOString() };
  const supply: ProjectionObservation<bigint> = { ...base, status: "observed", value: 1n };
  const value: HolderDistributionSnapshot = {
    snapshotReference: "synthetic-holder-snapshot", truncated: false, coveredAccounts: 1,
    accounts: [{ address: "synthetic-account", owner: f.ownerId, amount: 1n }],
    observedSupply: 1n, totalSupply: supply,
  };
  const snapshot = holderDistribution({ ...base, status: "observed", value }, { totalAccounts: 1 });
  let provideBinding = false;
  const backend = MessagingBackend.memory(social, () => now, { ...config, ports: {
    holders: (projectId, assetId, principalId) => provideBinding && principalId === bob.principalId ?
      { projectId, assetId, principalId, ownerIds: [f.ownerId], snapshot } : null,
  } });
  const { service } = backend;
  social.service.setWallet(bob, f.ownerId, true);
  const room = service.createRoom(alice, { kind: "holder-gated", title: "synthetic holders", projectId: f.projectId, assetId: f.assetId });
  service.setMembership(alice, room.id, bob.principalId, true);
  assert.deepEqual(service.eligibility(bob, room.id), { eligible: false, reason: "eligibility-unknown" });
  assert.throws(() => service.setMembership(bob, room.id, bob.principalId, true));
  provideBinding = true;
  assert.deepEqual(service.eligibility(bob, room.id), { eligible: true, reason: "eligible" });
  service.setMembership(bob, room.id, bob.principalId, true);
  const scope = { kind: "room", id: room.id } as const;
  service.send(bob, scope, "synthetic holder message");
  assert.equal(service.messages(bob, scope).items.length, 1);
  provideBinding = false;
  assert.deepEqual(service.eligibility(bob, room.id), { eligible: false, reason: "eligibility-unknown" });
  assert.throws(() => service.messages(bob, scope));
  assert.throws(() => service.events(bob, scope));
  assert.throws(() => service.send(bob, scope, "No current evidence"));
  provideBinding = true;
  now += 11;
  assert.deepEqual(service.eligibility(bob, room.id), { eligible: false, reason: "eligibility-unknown" });
  assert.throws(() => service.messages(bob, scope));
  assert.throws(() => service.events(bob, scope));
  assert.throws(() => service.send(bob, scope, "stale access"));
});

test("tier channel eligibility is required on every content access, including existing membership", () => {
  let now: number = f.at;
  const social = setup(() => now);
  let current: SubscriptionStatus | null = null;
  const backend = MessagingBackend.memory(social, () => now, { ...config, ports: { subscription: () => current } });
  const { service } = backend;
  const room = service.createRoom(alice, {
    kind: "tier-gated", title: "Synthetic subscribers", projectId: f.projectId,
  });
  const scope = { kind: "room", id: room.id } as const;
  service.setMembership(alice, room.id, bob.principalId, true);
  assert.deepEqual(service.eligibility(bob, room.id), { eligible: false, reason: "eligibility-unknown" });
  assert.throws(() => service.setMembership(bob, room.id, bob.principalId, true));
  const observed: SubscriptionStatus = {
    kind: "subscription-status", principalId: bob.principalId,
    observation: { state: "observed", evidenceReference: "synthetic-tier-evidence", observedAt: f.at, status: "subscribed" },
  };
  current = observed;
  service.setMembership(bob, room.id, bob.principalId, true);
  assert.equal(service.eligibility(bob, room.id).eligible, true);
  const message = service.send(bob, scope, "Synthetic tier message");
  current = null;
  assert.deepEqual(service.eligibility(bob, room.id), { eligible: false, reason: "eligibility-unknown" });
  assert.throws(() => service.messages(bob, scope));
  assert.throws(() => service.events(bob, scope));
  assert.throws(() => service.edit(bob, scope, message.id, "No current evidence"));
  current = observed;
  now += config.subscriptionFreshnessSeconds + 1;
  assert.deepEqual(service.eligibility(bob, room.id), { eligible: false, reason: "eligibility-unknown" });
  assert.throws(() => service.messages(bob, scope));
  assert.throws(() => service.events(bob, scope));
  assert.throws(() => service.send(bob, scope, "Stale tier"));
  // Privacy withdrawal still works when access is lost.
  service.setDeleted(bob, scope, message.id, true);
  assert.throws(() => service.setDeleted(bob, scope, message.id, false));
});

test("composed DM uses live social friendship and bilateral blocks across file reopen", () => {
  let now: number = f.at;
  const clock = () => now;
  const social = setup(clock);
  const directory = mkdtempSync(join(tmpdir(), "bark-messaging-synthetic-"));
  try {
    const paths = { domain: join(directory, "domain.jsonl"), moderation: join(directory, "moderation.jsonl") };
    assert.throws(() => MessagingBackend.file({ domain: paths.domain, moderation: paths.domain }, social, clock, config));
    let backend = MessagingBackend.file(paths, social, clock, config);
    assert.throws(() => backend.service.openConversation(alice, bob.principalId));
    social.service.friendship(alice, bob.principalId, "request");
    assert.throws(() => backend.service.openConversation(alice, bob.principalId));
    social.service.friendship(bob, alice.principalId, "accept");
    const conversation = backend.service.openConversation(alice, bob.principalId);
    const scope = { kind: "dm", id: conversation.id } as const;
    backend.service.send(alice, scope, "synthetic private");
    assert.equal(backend.service.messages(bob, scope).items.length, 1);
    assert.throws(() => backend.service.messages(moderator, scope));
    const message = backend.service.messages(bob, scope).items[0]!;
    backend.moderation.report(bob, "synthetic-report", message.id, "harassment", "synthetic report");
    assert.equal(backend.moderation.reviewReport(moderator, "synthetic-report").message?.id, message.id);
    backend = MessagingBackend.file(paths, social, clock, config);
    assert.equal(backend.service.messages(bob, scope).items.length, 1);
    social.service.preference(bob, alice.principalId, "block", true);
    assert.throws(() => backend.service.send(alice, scope, "not delivered"));
    assert.throws(() => backend.service.messages(alice, scope));
    assert.throws(() => backend.service.events(bob, scope));
    social.service.preference(bob, alice.principalId, "block", false);
    now += config.retentionSeconds;
    backend.service.expire();
    backend = MessagingBackend.file(paths, social, clock, config);
    assert.equal(backend.service.messages(alice, scope).items[0]?.state, "expired");
    assert.equal(backend.service.messages(alice, scope).items[0]?.content, undefined);
    assert.equal(backend.moderation.reviewReport(moderator, "synthetic-report").message, null);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("legal retention and public deployment remain explicitly unavailable", () => {
  assert.deepEqual(messagingReleaseStatus(), { state: "unavailable", reason: "frontier-pending" });
});

test.todo("TODO(frontier: F14) Compliance-sensitive features: Q05 approved legal retention, erasure/hold, processing policy and public deployment gate");
