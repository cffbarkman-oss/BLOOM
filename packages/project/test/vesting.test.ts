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

test("all integer allocations within either preferred pilot fit at the combined inventory boundary, but not one bps over", () => {
  for (const pilot of policy.pilots) {
    for (let allocationBps = 1; allocationBps <= pilot.maxAllocationBps; allocationBps++) {
      const config = input({ kind: "linear", allocationBps, cliffMonths: pilot.cliffMonths, linearMonths: pilot.linearMonths });
      const exact = { ...config, supply: { ...config.supply, ecosystemBps: 10000 - allocationBps } };
      assert.deepEqual(validateProjectConfig(exact, policy), [], `exact fit at ${allocationBps} bps`);
      const over = { ...exact, supply: { ...exact.supply, ecosystemBps: exact.supply.ecosystemBps + 1 } };
      assert.deepEqual(validateProjectConfig(over, policy).map(issue => issue.path), ["supply"]);
    }
  }
  const noTeam = input({ kind: "none", allocationBps: 0 });
  assert.deepEqual(validateProjectConfig({ ...noTeam, supply: { ...noTeam.supply, ecosystemBps: 10000 } }), []);
});

test("an explicitly supplied valid pilot does not mask malformed allocation or duration fields", () => {
  const valid = input({ kind: "linear", allocationBps: 500, cliffMonths: 3, linearMonths: 12 });
  assert.deepEqual(validateProjectConfig(valid, policy), []);
  for (const [field, values] of [
    ["allocationBps", [0, -1, 0.5, 10001, NaN, Infinity, "500", 500n]],
    ["cliffMonths", [-1, 0.5, NaN, "3", 3n]],
    ["linearMonths", [0, 1.5, Infinity, "12", 12n]],
  ] as const) {
    for (const value of values) {
      const config = { ...valid, supply: { ...valid.supply, team: { ...valid.supply.team, [field]: value } } };
      assert.ok(validateProjectConfig(config, policy).some(issue => issue.path === `supply.team.${field}`),
        `must reject malformed ${field}: ${String(value)}`);
    }
  }
});

test("a preferred pilot must be explicitly present in the fixed-supply policy", () => {
  const first = input({ kind: "linear", allocationBps: 100, cliffMonths: 3, linearMonths: 12 });
  const second = input({ kind: "linear", allocationBps: 100, cliffMonths: 6, linearMonths: 24 });
  const selected = { ...policy, pilots: [policy.pilots[0]] };
  assert.deepEqual(validateProjectConfig(first, selected), []);
  assert.deepEqual(validateProjectConfig(second, selected).map(issue => issue.path), ["supply.team"]);
  for (const malformed of [
    null,
    { ...policy, status: "final" },
    { ...policy, inventorySource: "additionalSupply" },
    { ...policy, pilots: [] },
    { ...policy, pilots: null },
    { ...policy, pilots: [{ maxAllocationBps: "500", cliffMonths: 3, linearMonths: 12 }] },
    { status: "preferred", inventorySource: "fixedSupply" },
  ]) {
    assert.deepEqual(validateProjectConfig(first, malformed as unknown as TeamVestingPolicy).map(issue => issue.path), ["supply.team"]);
  }
});

test("fixed supply validation preserves exact positive bigint base units without coercion or rounding", () => {
  const valid = quickPreset(fixture);
  for (const units of [1n, 9007199254740991n, 9007199254740992n, 9007199254740993n, (1n << 256n) - 1n]) {
    const config = { ...valid, supply: { ...valid.supply, fixedSupply: { ...valid.supply.fixedSupply, units } } };
    const snapshot = structuredClone(config);
    assert.deepEqual(validateProjectConfig(config), []);
    assert.deepEqual(config, snapshot);
    const wrongType = { ...config, supply: { ...config.supply, fixedSupply: { ...config.supply.fixedSupply, units: Number(units) } } };
    assert.deepEqual(validateProjectConfig(wrongType).map(issue => issue.path), ["supply.fixedSupply.units"]);
  }
});

test("both asset identities require the matching nonempty id, chain and safe integer decimals", () => {
  const valid = quickPreset(fixture);
  for (const [kind, idKey] of [["projectToken", "projectId"], ["chainAsset", "assetId"]] as const) {
    const asset = { kind, [idKey]: "synthetic-asset", chain: "synthetic-localnet", decimals: 0 };
    const config = { ...valid, supply: { ...valid.supply, fixedSupply: { ...valid.supply.fixedSupply, asset } } };
    assert.deepEqual(validateProjectConfig(config), []);
    for (const [field, value] of [[idKey, ""], ["chain", " "], ["decimals", Number.MAX_SAFE_INTEGER + 1]] as const) {
      const malformed = { ...config, supply: { ...config.supply, fixedSupply: {
        ...config.supply.fixedSupply, asset: { ...asset, [field]: value },
      } } };
      assert.deepEqual(validateProjectConfig(malformed).map(issue => issue.path), [`supply.fixedSupply.asset.${field}`]);
    }
    const { [idKey]: omitted, ...missingId } = asset;
    const missing = { ...config, supply: { ...config.supply, fixedSupply: { ...config.supply.fixedSupply, asset: missingId } } };
    assert.ok(validateProjectConfig(missing).some(issue => issue.path === `supply.fixedSupply.asset.${idKey}`));
  }
});

test("missing supply fields are not defaulted to zero or a manufactured asset", () => {
  const valid = quickPreset(fixture);
  for (const field of ["fixedSupply", "team", "ecosystemBps"] as const) {
    const { [field]: omitted, ...supply } = valid.supply;
    assert.ok(validateProjectConfig({ ...valid, supply }).some(issue => issue.path === `supply.${field}`));
  }
});

test("supply validation requires canonical zero rather than negative zero rejected by repository storage", () => {
  const valid = quickPreset(fixture);
  const supply = {
    ...valid.supply, fixedSupply: { ...valid.supply.fixedSupply, asset: { ...valid.supply.fixedSupply.asset, decimals: 0 } },
  };
  assert.deepEqual(validateProjectConfig({ ...valid, supply }), []);
  assert.deepEqual(validateProjectConfig({ ...valid, supply: { ...supply, ecosystemBps: -0 } }).map(issue => issue.path), ["supply.ecosystemBps"]);
  assert.deepEqual(validateProjectConfig({ ...valid, supply: { ...supply, team: { kind: "none", allocationBps: -0 } } }).map(issue => issue.path), ["supply.team.allocationBps"]);
  assert.deepEqual(validateProjectConfig({ ...valid, supply: { ...supply, fixedSupply: {
    ...supply.fixedSupply, asset: { ...supply.fixedSupply.asset, decimals: -0 },
  } } }).map(issue => issue.path), ["supply.fixedSupply.asset.decimals"]);
});
