import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  LifecyclePolicyError, loadLifecyclePolicy, MockProviderAdapter, parseLifecyclePolicy, providerTimingPolicy,
} from "../src/index.js";
import type { LifecyclePolicyConfig, ProviderTimingPolicy } from "../src/index.js";
import { SYNTHETIC_EVIDENCE } from "./fixtures/event.synthetic.js";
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
    ...draft, kind: "metadata-only", unsigned: true, broadcastable: false, execution: "TODO(frontier: F6)",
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

test("policy loader rejects unavailable, truncated and malformed UTF-8 files", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-policy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "policy.synthetic.json");
  assert.throws(() => loadLifecyclePolicy(path), LifecyclePolicyError);
  writeFileSync(path, '{"synthetic":true,"providerPolicies":');
  assert.throws(() => loadLifecyclePolicy(path), LifecyclePolicyError);
  // Simulate a corrupted byte in an otherwise valid textual disclosure.
  const fixture = Buffer.concat([
    Buffer.from('{"synthetic":true,"providerPolicies":{"status":"unavailable","reason":"synthetic '),
    Buffer.from([0xc3]),
    Buffer.from('"}}'),
  ]);
  writeFileSync(path, fixture);
  assert.throws(() => loadLifecyclePolicy(path), LifecyclePolicyError);
  writeFileSync(path, '{"synthetic":true,"providerPolicies":{"status":"unavailable","reason":"synthetic café"}}');
  assert.deepEqual(loadLifecyclePolicy(path), {
    synthetic: true, providerPolicies: { status: "unavailable", reason: "synthetic café" },
  });
});

test("policy loader accepts exact safe millisecond literals, not fractions rounded to integers by JSON.parse", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-policy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "policy.synthetic.json");
  const evidence = JSON.stringify(SYNTHETIC_EVIDENCE);
  const observed = (literal: string) => `{"status":"observed","value":${literal},"evidence":${evidence}}`;
  const config = (timeout: string, window: string) => JSON.stringify({
    synthetic: true,
    providerPolicies: {
      status: "observed",
      evidence: SYNTHETIC_EVIDENCE,
      value: [{
        providerId: "synthetic-provider",
        policyVersion: 'synthetic-"1e-400"\\1.5',
        timeouts: { status: "observed", evidence: SYNTHETIC_EVIDENCE, value: [{ step: "funding", durationMs: "TIMEOUT" }] },
        migrationWindowMs: "WINDOW",
      }],
    },
  }).replace('"TIMEOUT"', observed(timeout)).replace('"WINDOW"', observed(window));

  for (const [literal, expected] of [
    ["0", 0],
    ["1234.00", 1234],
    ["0.01e2", 1],
    ["9007199254740991", Number.MAX_SAFE_INTEGER],
    ["9.007199254740991e15", Number.MAX_SAFE_INTEGER],
  ] as const) {
    writeFileSync(path, config(literal, literal));
    const policy = providerTimingPolicy(loadLifecyclePolicy(path), "synthetic-provider");
    assert.equal(policy.status, "observed", literal);
    if (policy.status !== "observed") assert.fail("synthetic configured policy");
    assert.deepEqual(policy.value.timeouts, {
      status: "observed", evidence: SYNTHETIC_EVIDENCE, value: [{
        step: "funding", durationMs: { status: "observed", value: expected, evidence: SYNTHETIC_EVIDENCE },
      }],
    }, literal);
    assert.deepEqual(policy.value.migrationWindowMs, {
      status: "observed", value: expected, evidence: SYNTHETIC_EVIDENCE,
    }, literal);
  }
  for (const literal of [
    "-1", "0.1", "9007199254740992", "1e400", "9007199254740991.1", "1.00000000000000001", "1e-400", "-1e-400",
  ]) {
    // Test both duration fields separately so validating only one cannot pass.
    writeFileSync(path, config(literal, "1"));
    assert.throws(() => loadLifecyclePolicy(path), LifecyclePolicyError, "timeout " + literal);
    writeFileSync(path, config("1", literal));
    assert.throws(() => loadLifecyclePolicy(path), LifecyclePolicyError, "window " + literal);
  }
});

test("policy parsing refuses ambiguous timeout labels and incomplete nested evidence", () => {
  const fixture = syntheticPolicy();
  if (fixture.providerPolicies.status !== "observed") assert.fail("synthetic configured policy");
  const provider = fixture.providerPolicies.value[0];
  if (provider.timeouts.status !== "observed") assert.fail("synthetic configured timeouts");
  const timeout = provider.timeouts.value[0];
  const policies = fixture.providerPolicies;
  const timeouts = provider.timeouts;
  const withTimeouts = (value: unknown) => ({
    ...fixture, providerPolicies: { ...policies, value: [{ ...provider, timeouts: { ...timeouts, value } }] },
  });
  assert.deepEqual(parseLifecyclePolicy(withTimeouts(timeouts.value)), fixture);
  for (const value of [
    [timeout, { ...timeout, durationMs: { status: "unknown" } }],
    new Array(1), [null], [{ step: "funding" }], [{ ...timeout, step: "" }],
    [{ ...timeout, durationMs: { status: "observed", value: 1 } }],
    [{ ...timeout, durationMs: { status: "observed", evidence: SYNTHETIC_EVIDENCE } }],
    [{ ...timeout, durationMs: { status: "unavailable" } }],
    [{ ...timeout, durationMs: { status: "unknown", value: 0 } }],
    ...[NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, 1.5, -1, 1n].map(value => [
      { ...timeout, durationMs: { status: "observed", value, evidence: SYNTHETIC_EVIDENCE } },
    ]),
  ]) {
    assert.throws(() => parseLifecyclePolicy(withTimeouts(value)), LifecyclePolicyError);
  }
  for (const value of [false, "true", null]) {
    assert.throws(() => parseLifecyclePolicy({ ...fixture, synthetic: value }), LifecyclePolicyError);
  }
});

test("configured provider disclosure preserves exact evidence variants and never falls back to another provider", async () => {
  const providers: ProviderTimingPolicy[] = [
    {
      providerId: "synthetic-a", policyVersion: "synthetic-1",
      timeouts: { status: "unknown" },
      migrationWindowMs: { status: "observed", value: 0, evidence: SYNTHETIC_EVIDENCE },
    },
    {
      providerId: "synthetic-b", policyVersion: "synthetic-2",
      timeouts: { status: "observed", value: [], evidence: SYNTHETIC_EVIDENCE },
      migrationWindowMs: { status: "unavailable", reason: "synthetic no migration window" },
    },
    {
      providerId: "synthetic-c", policyVersion: "synthetic-3",
      timeouts: { status: "unavailable", reason: "synthetic no timeouts" },
      migrationWindowMs: { status: "unknown" },
    },
  ];
  const fixture: LifecyclePolicyConfig = {
    synthetic: true, providerPolicies: { status: "observed", value: providers, evidence: SYNTHETIC_EVIDENCE },
  };
  const unavailable = { status: "unavailable", reason: "no configured timing policy for this provider" };
  for (const providerId of [...providers.map(provider => provider.providerId), "synthetic-A", "synthetic-unlisted"]) {
    const provider = providers.find(provider => provider.providerId === providerId);
    const expected = provider === undefined ? unavailable : {
      status: "observed", value: provider, evidence: SYNTHETIC_EVIDENCE,
    };
    assert.deepEqual(providerTimingPolicy(parseLifecyclePolicy(fixture), providerId), expected);
    const adapter = new MockProviderAdapter(providerId, fixture);
    for (const path of ["curve", "direct-pool"] as const) {
      const draft = await adapter.draft({ launchId: "synthetic-launch", path });
      assert.deepEqual(draft, {
        launchId: "synthetic-launch", path, providerId, synthetic: true, timingPolicy: expected,
      });
      assert.deepEqual(await adapter.plan(draft), {
        ...draft, kind: "metadata-only", unsigned: true, broadcastable: false, execution: "TODO(frontier: F6)",
      });
    }
    assert.deepEqual(await adapter.observe("synthetic-launch"), {
      launchId: "synthetic-launch", providerId, synthetic: true, timingPolicy: expected,
      step: { status: "unavailable", reason: "mock has no provider observations" },
    });
  }
  for (const providerPolicies of [
    { status: "unknown" },
    { status: "unavailable", reason: "synthetic policies unavailable" },
  ] as const) {
    const config = parseLifecyclePolicy({ synthetic: true, providerPolicies });
    const adapter = new MockProviderAdapter("synthetic-b", config);
    const draft = await adapter.draft({ launchId: "synthetic-launch", path: "curve" });
    assert.deepEqual(draft.timingPolicy, providerPolicies);
    assert.deepEqual((await adapter.plan(draft)).timingPolicy, providerPolicies);
    assert.deepEqual((await adapter.observe("synthetic-launch")).timingPolicy, providerPolicies);
  }
});

test("mock keeps its own policy snapshot across caller mutations, interleaved calls and stale draft disclosures", async () => {
  const fixture = structuredClone(syntheticPolicy());
  const expected = providerTimingPolicy(fixture, "synthetic-provider");
  const adapter = new MockProviderAdapter("synthetic-provider", fixture);
  assert.equal(fixture.providerPolicies.status, "observed");
  if (fixture.providerPolicies.status !== "observed") assert.fail("synthetic configured policy");
  Object.assign(fixture.providerPolicies.value[0], { policyVersion: "synthetic-changed" });
  Object.assign(fixture.providerPolicies.evidence, { source: "synthetic-changed" });
  const [first, second] = await Promise.all([
    adapter.draft({ launchId: "synthetic-one", path: "direct-pool" }),
    adapter.draft({ launchId: "synthetic-two", path: "curve" }),
  ]);
  assert.deepEqual(first.timingPolicy, expected);
  assert.deepEqual(second.timingPolicy, expected);
  assert.notDeepEqual(first, second);
  if (first.timingPolicy.status !== "observed") assert.fail("synthetic configured policy");
  if (first.timingPolicy.value.timeouts.status !== "observed") assert.fail("synthetic configured timeouts");
  Object.assign(first.timingPolicy.value.timeouts.value[0], { step: "synthetic-changed" });
  Object.assign(first.timingPolicy.evidence, { source: "synthetic-changed-again" });
  assert.deepEqual(second.timingPolicy, expected);
  const plan = await adapter.plan(first);
  assert.deepEqual(plan, {
    ...first, timingPolicy: expected,
    kind: "metadata-only", unsigned: true, broadcastable: false, execution: "TODO(frontier: F6)",
  });
  assert.deepEqual((await adapter.observe("synthetic-one")).timingPolicy, expected);
  assert.deepEqual(await adapter.draft({ launchId: "synthetic-two", path: "curve" }), second);
});
