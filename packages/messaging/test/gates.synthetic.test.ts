import assert from "node:assert/strict";
import test from "node:test";
import { holderDistribution, type HolderDistributionSnapshot, type ProjectionObservation } from "@bark/evidence";
import type { CommunityIdentity, SubscriptionStatus } from "@bark/community";
import { evaluateGate, type GatePorts, type HolderSnapshotBinding } from "../src/gates.js";

const f = {
  synthetic: true,
  now: 1700000100,
  projectId: "synthetic-project",
  assetId: "synthetic-asset",
  owner: "synthetic-owner",
  person: "synthetic-member",
  config: { holderFreshnessSeconds: 30, subscriptionFreshnessSeconds: 60 },
} as const;
const actor: CommunityIdentity = {
  credential: { id: "synthetic-credential", scopes: ["read"] },
  principalId: f.person, chatProjects: [], roles: [],
};
const gate = { kind: "holder-gated", projectId: f.projectId, assetId: f.assetId } as const;
const time = (now: number) => new Date(now * 1000).toISOString();
const source = { source: "synthetic-holder-source", commitment: "finalized" } as const;
const totalSupply: ProjectionObservation<bigint> = { ...source, status: "observed", observedAt: time(f.now), value: 5n };

function snapshot(options: {at?: number; amount?: bigint; truncated?: boolean; owner?: string | null; state?: "unknown" | "unavailable"} = {}): HolderSnapshotBinding {
  const value: HolderDistributionSnapshot = {
    snapshotReference: "synthetic-holder-snapshot", truncated: options.truncated ?? false, coveredAccounts: 1,
    accounts: [{ address: "synthetic-account", ...(options.owner === null ? {} : { owner: options.owner ?? f.owner }), amount: options.amount ?? 5n }],
    observedSupply: options.amount ?? 5n, totalSupply,
  };
  const base = { ...source, observedAt: time(options.at ?? f.now) };
  return {
    projectId: f.projectId, assetId: f.assetId, principalId: f.person, ownerIds: [f.owner],
    snapshot: holderDistribution(options.state ? { ...base, status: options.state } : { ...base, status: "observed", value },
      { totalAccounts: options.truncated ? 2 : 1 }),
  };
}

const check = (binding: HolderSnapshotBinding | null, now = f.now) => evaluateGate(gate, actor, now, f.config, { holders: () => binding });

test("holder room requires an observed positive attributed account and explicit fresh evidence", () => {
  assert.deepEqual(check(snapshot()), { eligible: true, reason: "eligible" });
  assert.deepEqual(check(snapshot({ at: f.now - 30 })), { eligible: true, reason: "eligible" });
  assert.deepEqual(check(snapshot({ truncated: true })), { eligible: true, reason: "eligible" });
  assert.deepEqual(check(snapshot({ amount: 0n })), { eligible: false, reason: "not-holder" });
  assert.deepEqual(check(snapshot({ owner: "synthetic-unrelated-owner" })), { eligible: false, reason: "not-holder" });
  assert.deepEqual(check(snapshot({ owner: null })), { eligible: false, reason: "eligibility-unknown" });
  assert.deepEqual(check(snapshot({ truncated: true, owner: "synthetic-unrelated-owner" })), { eligible: false, reason: "eligibility-unknown" });
});

test("stale, future, missing and unavailable holder observations fail closed with explicit denial reasons", () => {
  assert.deepEqual(check(snapshot({ at: f.now - 31 })), { eligible: false, reason: "eligibility-unknown" });
  assert.deepEqual(check(snapshot({ at: f.now + 1 })), { eligible: false, reason: "eligibility-unknown" });
  assert.deepEqual(check(snapshot({ state: "unknown" })), { eligible: false, reason: "eligibility-unknown" });
  assert.deepEqual(check(snapshot({ state: "unavailable" })), { eligible: false, reason: "unavailable" });
  assert.deepEqual(check(null), { eligible: false, reason: "eligibility-unknown" });
  assert.deepEqual(evaluateGate(gate, actor, f.now, f.config, { holders: () => { throw new Error("synthetic source unavailable"); } }),
    { eligible: false, reason: "unavailable" });
});

test("holder evidence is bound to exact project, asset and principal, never social wallet declarations", () => {
  for (const binding of [
    { ...snapshot(), projectId: "other-project" },
    { ...snapshot(), assetId: "other-asset" },
    { ...snapshot(), principalId: "other-principal" },
    { ...snapshot(), ownerIds: [] },
    { ...snapshot(), snapshot: { ...snapshot().snapshot, kind: "interpretation" as const } },
    { ...snapshot(), snapshot: { ...snapshot().snapshot, source: null } },
  ]) assert.deepEqual(check(binding), { eligible: false, reason: "eligibility-unknown" });
  assert.deepEqual(evaluateGate(gate, actor, f.now, f.config, {}), { eligible: false, reason: "eligibility-unknown" });
});

test("contradictory holder evidence cannot establish a positive eligibility observation", () => {
  const binding = snapshot(), observation = binding.snapshot;
  assert.equal(observation.state, "observed");
  if (observation.state !== "observed") assert.fail("synthetic evidence must be observed");
  const inconsistent = { ...binding, snapshot: { ...observation, value: { ...observation.value, observedSupply: 0n } } };
  assert.deepEqual(check(inconsistent), { eligible: false, reason: "eligibility-unknown" });
});

test("tier channels consume only fresh bound SubscriptionStatus; it never grants project chat or roles", () => {
  const tier = { kind: "tier-gated", projectId: f.projectId } as const;
  const record: SubscriptionStatus = { kind: "subscription-status", principalId: f.person,
    observation: { state: "observed", evidenceReference: "synthetic-subscription", observedAt: f.now, status: "subscribed" } };
  const ports: GatePorts = { subscription: () => record };
  assert.deepEqual(evaluateGate(tier, actor, f.now, f.config, ports), { eligible: true, reason: "eligible" });
  assert.deepEqual(evaluateGate(tier, actor, f.now + 61, f.config, ports), { eligible: false, reason: "eligibility-unknown" });
  assert.deepEqual(evaluateGate(tier, actor, f.now, f.config, { subscription: () => ({ ...record, principalId: "other" }) }), { eligible: false, reason: "eligibility-unknown" });
  assert.deepEqual(evaluateGate(tier, actor, f.now, f.config, { subscription: () => ({ ...record, observation: { state: "unknown" } }) }), { eligible: false, reason: "eligibility-unknown" });
  assert.deepEqual(evaluateGate(tier, actor, f.now, f.config, { subscription: () => ({
    ...record, observation: { state: "observed", evidenceReference: "synthetic-ref", observedAt: f.now, status: "not-subscribed" },
  }) }), { eligible: false, reason: "not-subscribed" });
  const project = { kind: "project", projectId: f.projectId } as const;
  assert.deepEqual(evaluateGate(project, actor, f.now, f.config, ports), { eligible: false, reason: "project-grant-required" });
  assert.deepEqual(evaluateGate(project, { ...actor, chatProjects: [f.projectId] }, f.now, f.config, ports), { eligible: true, reason: "eligible" });
  assert.deepEqual(actor.roles, []);
  assert.deepEqual(actor.credential.scopes, ["read"]);
});

test("invalid freshness config and clock cannot admit gated or ordinary rooms", () => {
  assert.throws(() => evaluateGate(gate, actor, f.now, { ...f.config, holderFreshnessSeconds: -1 }, {}));
  assert.throws(() => evaluateGate({ kind: "group" }, actor, Number.NaN, f.config, {}));
});
