import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { quickPreset, validateProjectConfig } from "../src/index.js";
import type { TeamSchedule, TeamVestingPolicy } from "../src/index.js";
import { fixture } from "./fixtures/project.synthetic.js";

// The caller selects the checked-in preferred pilot data explicitly. Nothing is a final policy.
const policy = JSON.parse(readFileSync(new URL("../../../../config/team-vesting.json", import.meta.url), "utf8")) as TeamVestingPolicy;
function input(team: TeamSchedule) {
  const config = quickPreset(fixture);
  return { ...config, supply: { ...config.supply, team } };
}

test("team vesting config records both preferred pilots as percentages of fixed supply", () => {
  assert.deepEqual(policy, {
    status: "preferred", inventorySource: "fixedSupply", pilots: [
      { maxAllocationBps: 500, cliffMonths: 3, linearMonths: 12 },
      { maxAllocationBps: 1000, cliffMonths: 6, linearMonths: 24 },
    ],
  });
});
test("both preferred pilot percentage boundaries are valid with explicit policy", () => {
  for (const pilot of policy.pilots) {
    for (const allocationBps of [1, pilot.maxAllocationBps]) {
      const config = input({ kind: "linear", allocationBps, cliffMonths: pilot.cliffMonths, linearMonths: pilot.linearMonths });
      assert.deepEqual(validateProjectConfig(config, policy), []);
      assert.equal(config.supply.fixedSupply.units, fixture.fixedSupply.units);
    }
  }
});
test("each pilot rejects allocations above its cap", () => {
  for (const pilot of policy.pilots) {
    assert.ok(validateProjectConfig(input({
      kind: "linear", allocationBps: pilot.maxAllocationBps + 1,
      cliffMonths: pilot.cliffMonths, linearMonths: pilot.linearMonths,
    }), policy).some(issue => issue.path === "supply.team"));
  }
});
test("positive team allocation requires explicit preferred pilot selection, not a default final policy", () => {
  assert.ok(validateProjectConfig(input({ kind: "linear", allocationBps: 100, cliffMonths: 3, linearMonths: 12 })).length > 0);
});
test("an unsupported schedule is not a preferred pilot", () => {
  assert.ok(validateProjectConfig(input({ kind: "linear", allocationBps: 100, cliffMonths: 3, linearMonths: 24 }), policy).length > 0);
});
test("a supplied policy cannot silently widen a preferred pilot cap", () => {
  const wider = { ...policy, pilots: [{ maxAllocationBps: 2000, cliffMonths: 3, linearMonths: 12 }] };
  assert.ok(validateProjectConfig(input({ kind: "linear", allocationBps: 1500, cliffMonths: 3, linearMonths: 12 }), wider).length > 0);
});
