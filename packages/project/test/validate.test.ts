import assert from "node:assert/strict";
import test from "node:test";
import { quickPreset, validateProjectConfig, walletVisibility } from "../src/validate.js";
import type { CurvePath, ProjectConfiguration } from "../src/types.js";
import { fixture } from "./fixtures/project.synthetic.js";

function quick(): ProjectConfiguration {
  return quickPreset({ identity: fixture.identity, fixedSupply: fixture.fixedSupply });
}

function curve(): CurvePath {
  const path = quick().path;
  assert.equal(path.kind, "curve");
  return path;
}

function assertInvalid(input: unknown): void {
  const issues = validateProjectConfig(input);
  assert.ok(issues.length > 0, "configuration must be rejected");
  for (const issue of issues) {
    assert.equal(typeof issue.path, "string");
    assert.ok(issue.message.length > 0);
  }
}

test("quick preset is a structurally valid curve with explicit zero allocations and creator buy off", () => {
  const config = quick();
  assert.equal(fixture.synthetic, true);
  assert.equal(config.path.kind, "curve");
  assert.deepEqual(config.supply.fixedSupply, fixture.fixedSupply);
  assert.deepEqual(config.supply.team, { kind: "none", allocationBps: 0 });
  assert.equal(config.supply.ecosystemBps, 0);
  assert.equal(config.creatorBuy, false);
  assert.deepEqual(config.requiredDisclosures, { identity: true, warnings: true, authority: true, fees: true });
  assert.equal(config.authority.creatorMintAuthority, "none");
  assert.equal(config.authority.creatorFreezeAuthority, "none");
  assert.equal(config.fees.referralSource, "barkServiceContribution");
  assert.deepEqual(validateProjectConfig(config), []);
});

test("quick preset does not infer observations about risks, authorities, fees, curve or pool", () => {
  const config = quick();
  for (const observation of [config.warnings, config.authority.observedMintAuthority,
    config.authority.observedFreezeAuthority, config.fees.sheetReference, config.fees.description,
    config.path.quoteReference, config.path.poolId, config.path.lpControl,
    curve().curveStateReference, curve().migrationTime]) {
    assert.deepEqual(observation, { status: "unknown" });
  }
});

test("wallet associations default to private and require explicit public visibility", () => {
  const association = { chain: "synthetic-localnet", address: "synthetic-wallet" };
  assert.equal(walletVisibility(association), "private");
  assert.equal(walletVisibility({ ...association, visibility: "private" }), "private");
  assert.equal(walletVisibility({ ...association, visibility: "public" }), "public");
});

test("direct pool can be configured before pool facts are observed", () => {
  const config = quick();
  assert.deepEqual(validateProjectConfig({ ...config, path: {
    kind: "directPool", quoteReference: { status: "unknown" }, poolId: { status: "unknown" },
    lpControl: { status: "unknown" },
  } }), []);
});

test("curve accepts an explicitly observed reference and an unavailable migration time", () => {
  assert.deepEqual(validateProjectConfig({ ...quick(), path: {
    ...curve(),
    curveStateReference: { status: "observed", value: "synthetic-curve", evidence: fixture.evidence },
    migrationTime: { status: "unavailable", reason: "not yet recorded" },
  } }), []);
});

test("layout may hide only optional sections", () => {
  assert.deepEqual(validateProjectConfig({ ...quick(), layout: {
    sectionOrder: ["warnings", "identity", "fees", "authority", "content", "links"], hiddenSections: ["content", "links"],
  } }), []);
});

test("configuration rejects non-object input", () => {
  assertInvalid(null);
  assertInvalid([]);
  assertInvalid("curve");
});

test("configuration rejects an unrecognized launch path", () => {
  assertInvalid({ ...quick(), path: { ...curve(), kind: "other" } });
});

test("curve path requires a curve-state reference", () => {
  const { curveStateReference: omitted, ...path } = curve();
  assertInvalid({ ...quick(), path });
});

test("curve path requires a migration-time evidence field", () => {
  const { migrationTime: omitted, ...path } = curve();
  assertInvalid({ ...quick(), path });
});

test("direct pool path requires a pool-id evidence field", () => {
  assertInvalid({ ...quick(), path: { kind: "directPool", quoteReference: { status: "unknown" }, lpControl: { status: "unknown" } } });
});

test("direct pool path requires a quote-reference evidence field", () => {
  assertInvalid({ ...quick(), path: { kind: "directPool", poolId: { status: "unknown" }, lpControl: { status: "unknown" } } });
});

test("direct pool path requires an LP-control evidence field", () => {
  assertInvalid({ ...quick(), path: { kind: "directPool", quoteReference: { status: "unknown" }, poolId: { status: "unknown" } } });
});

test("direct pool path rejects curve-only fields", () => {
  assertInvalid({ ...quick(), path: { ...curve(), kind: "directPool" } });
});

test("observed evidence requires a value and its evidence reference", () => {
  assertInvalid({ ...quick(), path: { ...curve(), curveStateReference: { status: "observed", value: "synthetic-curve" } } });
  assertInvalid({ ...quick(), path: { ...curve(), curveStateReference: { status: "observed", evidence: fixture.evidence } } });
});

test("configuration rejects arbitrary creator mint authority", () => {
  const config = quick();
  assertInvalid({ ...config, authority: { ...config.authority, creatorMintAuthority: "synthetic-wallet" } });
});

test("configuration rejects arbitrary creator freeze authority", () => {
  const config = quick();
  assertInvalid({ ...config, authority: { ...config.authority, creatorFreezeAuthority: "synthetic-wallet" } });
});

test("each required disclosure is non-removable", () => {
  const config = quick();
  for (const section of ["identity", "warnings", "authority", "fees"] as const) {
    assertInvalid({ ...config, requiredDisclosures: { ...config.requiredDisclosures, [section]: false } });
    const { [section]: omitted, ...requiredDisclosures } = config.requiredDisclosures;
    assertInvalid({ ...config, requiredDisclosures });
  }
});

test("layout cannot hide any mandatory disclosure", () => {
  const config = quick();
  for (const section of ["identity", "warnings", "authority", "fees"]) {
    assertInvalid({ ...config, layout: { ...config.layout, hiddenSections: [section] } });
  }
});

test("layout cannot omit any mandatory disclosure from the section order", () => {
  const config = quick();
  for (const section of ["identity", "warnings", "authority", "fees"]) {
    assertInvalid({ ...config, layout: { ...config.layout, sectionOrder: config.layout.sectionOrder.filter((entry) => entry !== section) } });
  }
});

test("layout rejects unknown sections or custom script instructions", () => {
  const config = quick();
  assertInvalid({ ...config, layout: { ...config.layout, sectionOrder: [...config.layout.sectionOrder, "custom"] } });
  assertInvalid({ ...config, layout: { ...config.layout, hiddenSections: ["custom"] } });
  assertInvalid({ ...config, layout: { ...config.layout, script: "alert(1)" } });
});

test("content rejects script markup", () => {
  assertInvalid({ ...quick(), content: ["<script>alert(1)</script>"] });
  assertInvalid({ ...quick(), content: ["<ScRiPt>alert(1)</ScRiPt>"] });
});

test("content rejects markup containing active event handlers", () => {
  assertInvalid({ ...quick(), content: ["<img src=x onerror=alert(1)>"] });
});

test("content rejects an active script URI", () => {
  assertInvalid({ ...quick(), content: ["javascript:alert(1)"] });
});

test("identity description cannot bypass the content restriction", () => {
  const config = quick();
  assertInvalid({ ...config, identity: { ...config.identity, description: "<script>alert(1)</script>" } });
});

test("fixed supply must be positive and bigint in base units", () => {
  const config = quick();
  for (const units of [0n, -1n, 1, 1.25, "1000"]) {
    assertInvalid({ ...config, supply: { ...config.supply, fixedSupply: { ...config.supply.fixedSupply, units } } });
  }
});

test("asset decimals must be nonnegative integers", () => {
  const config = quick();
  for (const decimals of [-1, 0.5, Infinity, NaN, "6"]) {
    assertInvalid({ ...config, supply: { ...config.supply, fixedSupply: {
      ...config.supply.fixedSupply, asset: { ...config.supply.fixedSupply.asset, decimals },
    } } });
  }
});

test("team schedule rejects out-of-range and non-integer basis points", () => {
  const config = quick();
  for (const allocationBps of [-1, 0.5, 10001, NaN]) {
    assertInvalid({ ...config, supply: { ...config.supply, team: { kind: "linear", allocationBps, cliffMonths: 3, linearMonths: 12 } } });
  }
});

test("zero-team schedule cannot carry a positive allocation", () => {
  const config = quick();
  assertInvalid({ ...config, supply: { ...config.supply, team: { kind: "none", allocationBps: 1 } } });
});

test("linear team schedule requires integer month durations", () => {
  const config = quick();
  assertInvalid({ ...config, supply: { ...config.supply, team: { kind: "linear", allocationBps: 500, cliffMonths: -1, linearMonths: 12 } } });
  assertInvalid({ ...config, supply: { ...config.supply, team: { kind: "linear", allocationBps: 500, cliffMonths: 3, linearMonths: 1.5 } } });
});

test("ecosystem allocation rejects out-of-range and non-integer basis points", () => {
  const config = quick();
  for (const ecosystemBps of [-1, 0.5, 10001, NaN]) {
    assertInvalid({ ...config, supply: { ...config.supply, ecosystemBps } });
  }
});

test("team plus ecosystem inventory cannot exceed fixed supply", () => {
  const config = quick();
  assertInvalid({ ...config, supply: { ...config.supply,
    team: { kind: "linear", allocationBps: 500, cliffMonths: 3, linearMonths: 12 },
    ecosystemBps: 9501,
  } });
});

test("referral cannot be described as an extra trade take", () => {
  const config = quick();
  assertInvalid({ ...config, fees: { ...config.fees, referralSource: "extraTradeTake" } });
});

test("required disclosure contents cannot be deleted even if flags remain", () => {
  for (const section of ["identity", "warnings", "authority", "fees"] as const) {
    const { [section]: omitted, ...config } = quick();
    assertInvalid(config);
  }
});

test("layout rejects duplicate and sparse sections", () => {
  const config = quick();
  assertInvalid({ ...config, layout: { ...config.layout, sectionOrder: [...config.layout.sectionOrder, "identity"] } });
  const order = [...config.layout.sectionOrder];
  order.length++;
  assertInvalid({ ...config, layout: { ...config.layout, sectionOrder: order } });
});

test("unknown and unavailable evidence cannot masquerade as an observed value", () => {
  assertInvalid({ ...quick(), warnings: { status: "unknown", value: [] } });
  assertInvalid({ ...quick(), warnings: { status: "unavailable" } });
  assertInvalid({ ...quick(), warnings: [] });
});
