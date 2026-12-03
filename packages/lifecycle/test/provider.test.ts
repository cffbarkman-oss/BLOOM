import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  LifecyclePolicyError, loadLifecyclePolicy, MockProviderAdapter, parseLifecyclePolicy, providerTimingPolicy,
} from "../src/index.js";
import { syntheticPolicy } from "./fixtures/policy.synthetic.js";

test("default lifecycle config discloses unknown provider policies, without substituted timing values", () => {
  const config = loadLifecyclePolicy();
  assert.deepEqual(config.providerPolicies, { status: "unknown" });
  assert.deepEqual(providerTimingPolicy(config, "synthetic-provider"), { status: "unknown" });
});

test("provider timing is loaded from config as disclosed facts, not used to evaluate deadlines", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-policy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "policy.synthetic.json");
  const fixture = syntheticPolicy();
  writeFileSync(path, JSON.stringify(fixture));
  const config = loadLifecyclePolicy(path);
  assert.deepEqual(config, fixture);
  const policy = providerTimingPolicy(config, "synthetic-provider");
  assert.equal(policy.status, "observed");
  if (policy.status !== "observed") assert.fail("synthetic configured policy");
  assert.equal(policy.value.timeouts.status, "observed");
  assert.deepEqual(policy.value.migrationWindowMs, { status: "unavailable", reason: "synthetic missing window" });
  assert.deepEqual(providerTimingPolicy(config, "synthetic-unlisted-provider"), {
    status: "unavailable", reason: "no configured timing policy for this provider",
  });
  Object.assign(policy.value, { policyVersion: "changed" });
  assert.notDeepEqual(providerTimingPolicy(config, "synthetic-provider"), policy);
});

test("timing configuration rejects missing or malformed facts and ambiguous provider entries", () => {
  for (const value of [{}, { providerPolicies: false }, { providerPolicies: { status: "unknown", value: [] } }]) {
    assert.throws(() => parseLifecyclePolicy(value), LifecyclePolicyError);
  }
  const fixture = syntheticPolicy();
  if (fixture.providerPolicies.status !== "observed") assert.fail("synthetic configured policy");
  const policies = fixture.providerPolicies;
  const provider = policies.value[0];
  assert.throws(() => parseLifecyclePolicy({
    ...fixture, providerPolicies: { ...fixture.providerPolicies, value: [provider, provider] },
  }), LifecyclePolicyError);
  assert.throws(() => parseLifecyclePolicy({
    ...fixture, providerPolicies: { ...fixture.providerPolicies, value: new Array(1) },
  }), LifecyclePolicyError);
  for (const value of [-1, 0.5, "1200", null]) {
    assert.throws(() => parseLifecyclePolicy({
      ...fixture,
      providerPolicies: {
        ...fixture.providerPolicies,
        value: [{
          ...provider, migrationWindowMs: {
            status: "observed", value, evidence: policies.evidence,
          },
        }],
      },
    }), LifecyclePolicyError);
  }
});

test("mock drafts and plans contain only metadata and explicitly cannot be broadcast", async () => {
  const fixture = syntheticPolicy();
  const adapter = new MockProviderAdapter("synthetic-provider", fixture);
  const draft = await adapter.draft({ launchId: "synthetic-launch", path: "direct-pool" });
  assert.deepEqual(draft, {
    launchId: "synthetic-launch", path: "direct-pool", providerId: "synthetic-provider",
    synthetic: true, timingPolicy: providerTimingPolicy(fixture, "synthetic-provider"),
  });
  const plan = await adapter.plan({
    ...draft,
    // Deliberately malformed extra input must not be propagated into a mock plan.
    ...{ broadcastable: true, instructions: ["synthetic-disallowed-payload"] },
  });
  assert.deepEqual(plan, {
    ...draft, kind: "metadata-only", unsigned: true, broadcastable: false, execution: "TODO(frontier)",
  });
  await assert.rejects(() => adapter.plan({ ...draft, providerId: "synthetic-other-provider" }));
});

test("mock observation is explicitly unavailable, never a confirmation or finality assertion", async () => {
  const adapter = new MockProviderAdapter("synthetic-provider", loadLifecyclePolicy());
  const observation = await adapter.observe("synthetic-launch");
  assert.deepEqual(observation, {
    launchId: "synthetic-launch", providerId: "synthetic-provider", timingPolicy: { status: "unknown" },
    synthetic: true, step: { status: "unavailable", reason: "mock has no provider observations" },
  });
});
