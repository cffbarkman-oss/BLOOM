import assert from "node:assert/strict";
import test from "node:test";
import type { CommunityIdentity } from "@bark/community";
import {
  evaluateGate, requireRoomCompliance, validateGateConfig,
  type GateConfig, type GatePorts, type RoomGate,
} from "../src/gates.js";

const now = 1700000100;
const config: GateConfig = { holderFreshnessSeconds: 30, subscriptionFreshnessSeconds: 60 };
const actor: CommunityIdentity = {
  credential: { id: "synthetic-credential", scopes: ["read"] },
  principalId: "synthetic-member", chatProjects: ["synthetic-project"], roles: [],
};
const group: RoomGate = { kind: "group" };
const project: RoomGate = { kind: "project", projectId: "synthetic-project" };
const holder: RoomGate = { kind: "holder-gated", projectId: "synthetic-project", assetId: "synthetic-asset" };
const tier: RoomGate = { kind: "tier-gated", projectId: "synthetic-project" };

const nonObjects: readonly unknown[] = [null, undefined, 0, 1n, "", "config", true, Symbol("synthetic"), [], () => undefined];
const badIds: readonly unknown[] = [undefined, null, 7, {}, ["synthetic-project"], "", " ", "   ", "\t\n", "\u00a0",
  " synthetic-project", "synthetic-project ", "synthetic-project\n"];

const failure = (message: RegExp) => ({ name: "TypeError", message });
/** Ports that record every lookup, so a refusal is proven to precede any source read. */
function spyPorts() {
  const calls: string[] = [];
  const ports: GatePorts = {
    holders: () => { calls.push("holders"); return null; },
    subscription: () => { calls.push("subscription"); return null; },
  };
  return { calls, ports };
}

test("a null or non-object config is refused with an explicit error", () => {
  for (const value of nonObjects) {
    assert.throws(() => validateGateConfig(value as GateConfig), failure(/^Invalid gate config: expected an object$/));
    assert.throws(() => evaluateGate(group, actor, now, value as GateConfig, {}), failure(/^Invalid gate config/));
  }
  validateGateConfig(config);
  validateGateConfig({ holderFreshnessSeconds: 0, subscriptionFreshnessSeconds: Number.MAX_SAFE_INTEGER });
  assert.throws(() => validateGateConfig({} as GateConfig), /Invalid gate freshness limit/);
});

test("a null or non-object room is refused by both entry points", () => {
  for (const value of nonObjects) {
    const refused = failure(/^Invalid gate room: expected an object$/);
    assert.throws(() => requireRoomCompliance(value as RoomGate), refused);
    assert.throws(() => evaluateGate(value as RoomGate, actor, now, config, {}), refused);
  }
});

test("null or non-object ports are refused for every room kind", () => {
  for (const value of nonObjects) for (const gate of [group, project, holder, tier]) {
    assert.throws(() => evaluateGate(gate, actor, now, config, value as GatePorts),
      failure(/^Invalid gate ports: expected an object$/));
  }
});

test("an unknown room kind is an error rather than an ordinary ungated room", () => {
  const { calls, ports } = spyPorts();
  for (const kind of [undefined, null, "", "Group", "holder-gated ", "future-gated", 1]) {
    const gate = { kind, projectId: "synthetic-project" } as unknown as RoomGate;
    const refused = failure(/^Unknown gate room kind$/);
    assert.throws(() => requireRoomCompliance(gate), refused);
    assert.throws(() => evaluateGate(gate, actor, now, config, ports), refused);
  }
  assert.deepEqual(calls, []);
});

test("blank, padded or non-string projectId is refused before any source lookup", () => {
  const { calls, ports } = spyPorts();
  for (const projectId of badIds) for (const gate of [project, holder, tier]) {
    const bad = { ...gate, projectId } as RoomGate;
    // Even a matching chat grant cannot admit a malformed room.
    const granted = { ...actor, chatProjects: [projectId as string] };
    assert.throws(() => evaluateGate(bad, granted, now, config, ports),
      failure(/^Invalid gate projectId: expected a non-empty trimmed string$/));
  }
  assert.deepEqual(calls, []);
});

test("blank, padded or non-string assetId is refused before the holder lookup", () => {
  const { calls, ports } = spyPorts();
  for (const assetId of badIds) {
    assert.throws(() => evaluateGate({ ...holder, assetId } as RoomGate, actor, now, config, ports),
      failure(/^Invalid gate assetId: expected a non-empty trimmed string$/));
  }
  assert.deepEqual(calls, []);
});

test("well formed rooms keep their decisions and reach their own source", () => {
  const { calls, ports } = spyPorts();
  for (const gate of [group, project, holder, tier]) requireRoomCompliance(gate);
  assert.deepEqual(evaluateGate(group, actor, now, config, {}), { eligible: true, reason: "eligible" });
  assert.deepEqual(evaluateGate(project, actor, now, config, {}), { eligible: true, reason: "eligible" });
  assert.deepEqual(evaluateGate(holder, actor, now, config, ports), { eligible: false, reason: "eligibility-unknown" });
  assert.deepEqual(evaluateGate(tier, actor, now, config, ports), { eligible: false, reason: "eligibility-unknown" });
  assert.deepEqual(calls, ["holders", "subscription"]);
});

test("a source callback that corrupts the room kind fails closed", () => {
  const gate = { ...tier } as { kind: string; projectId: string };
  const decision = evaluateGate(gate as RoomGate, actor, now, config, {
    subscription: () => { gate.kind = "future-gated"; return null; },
  });
  assert.deepEqual(decision, { eligible: false, reason: "unavailable" });
});
