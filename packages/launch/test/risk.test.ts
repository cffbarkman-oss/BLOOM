import assert from "node:assert/strict";
import { test } from "node:test";
import { assessLaunchRisk, worstFinding } from "../src/risk.js";
import { LAMPORTS_PER_SOL, type LaunchConfig } from "../src/config.js";
import type { MigrationConfig } from "../src/migration.js";

function config(overrides: Partial<LaunchConfig> = {}): LaunchConfig {
  return {
    totalSupply: 1_000_000_000n,
    onCurveBps: 6_500,
    targetLamports: 85n * LAMPORTS_PER_SOL,
    protocolFeeBps: 95,
    creatorFeeBps: 30,
    referralFeeBps: 10,
    feeSchedule: { mode: "linear", cliffBps: 500, floorBps: 100, periods: 10 },
    migration: "cpmm",
    ...overrides,
  };
}

function migration(overrides: Partial<MigrationConfig> = {}): MigrationConfig {
  return {
    venue: "cpmm",
    surplusCreatorBps: 5_000,
    surplusProtocolBps: 5_000,
    leftoverReceiver: "treasury",
    lockBps: 10_000,
    feeKeyOwner: "creator",
    ...overrides,
  };
}

test("a well-formed launch raises nothing", () => {
  assert.deepEqual(assessLaunchRisk(config(), migration()), []);
  assert.equal(worstFinding([]), null);
});

test("a flat fee is flagged, because it makes sniping pay", () => {
  const findings = assessLaunchRisk(
    config({ feeSchedule: { mode: "fixed", cliffBps: 300, floorBps: 300, periods: 0 } }),
    migration(),
  );
  assert.equal(findings[0]?.id, "fee-does-not-decay");
  assert.equal(findings[0]?.severity, "medium");
  assert.match(findings[0]?.question ?? "", /first block/);
});

test("a single-round reserve is the highest severity", () => {
  const findings = assessLaunchRisk(
    config({ reserved: { reservedBps: 3_500, rounds: [{ opensAt: 1_000, shareBps: 10_000 }] } }),
    migration(),
  );
  assert.equal(findings[0]?.id, "reserve-single-round");
  assert.equal(worstFinding(findings), "high");
});

test("a front-loaded first unlock is flagged but not fatal", () => {
  const findings = assessLaunchRisk(
    config({
      reserved: {
        reservedBps: 3_500,
        rounds: [
          { opensAt: 1_000, shareBps: 7_000 },
          { opensAt: 2_000, shareBps: 3_000 },
        ],
      },
    }),
    migration(),
  );
  assert.ok(findings.some((f) => f.id === "reserve-front-loaded" && f.severity === "medium"));
});

test("an unlocked pool and a platform-owned fee stream are both flagged", () => {
  const findings = assessLaunchRisk(config(), migration({ lockBps: 0, feeKeyOwner: "platform" }));
  const ids = findings.map((f) => f.id);
  assert.ok(ids.includes("no-liquidity-lock"));
  assert.ok(ids.includes("platform-owned-fee-key"));
  assert.equal(findings[0]?.id, "no-liquidity-lock");
});

test("a creator fee at the ceiling is flagged", () => {
  const findings = assessLaunchRisk(config({ creatorFeeBps: 500 }), migration());
  assert.ok(findings.some((f) => f.id === "creator-fee-at-ceiling"));
});

test("findings are ordered by severity", () => {
  const findings = assessLaunchRisk(
    config({ creatorFeeBps: 500, feeSchedule: { mode: "fixed", cliffBps: 100, floorBps: 100, periods: 0 } }),
    migration({ lockBps: 0 }),
  );
  assert.deepEqual(findings.map((f) => f.severity), ["high", "medium", "medium"]);
});
