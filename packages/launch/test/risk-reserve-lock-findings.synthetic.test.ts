/**
 * Synthetic checks of two economic findings: a reserve mostly out by its second round, and a lock
 * on only part of the liquidity. Every configuration here is made up. Offline.
 *
 * A stated share is read back out of the finding text and compared in whole basis points, so a
 * rounded figure fails. The reserve figure is also compared with releasedBpsAt, the schedule a buyer
 * reads. That function shares no code with the assessment.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { LAMPORTS_PER_SOL, validateLaunchConfig, type LaunchConfig } from "../src/config.js";
import { validateMigrationConfig, type MigrationConfig } from "../src/migration.js";
import { releasedBpsAt, type ReservedSupply } from "../src/reserved.js";
import { assessLaunchRisk, worstFinding, type FindingSeverity, type RiskFinding } from "../src/risk.js";

const RESERVE_ID = "reserve-released-by-second-round";
const LOCK_ID = "partial-liquidity-lock";

function config(overrides: Partial<LaunchConfig> = {}): LaunchConfig {
  return {
    totalSupply: 1_000_000_000n,
    onCurveBps: 6_500,
    targetLamports: 85n * LAMPORTS_PER_SOL,
    protocolFeeBps: 0,
    creatorFeeBps: 30,
    referralFeeBps: 0,
    feeSchedule: { mode: "linear", cliffBps: 500, floorBps: 100, periods: 10 },
    migration: "cpmm",
    ...overrides,
  };
}

function migration(overrides: Partial<MigrationConfig> = {}): MigrationConfig {
  return {
    venue: "cpmm",
    surplusCreatorBps: 10_000,
    surplusProtocolBps: 0,
    leftoverReceiver: "burn",
    lockBps: 10_000,
    feeKeyOwner: "creator",
    ...overrides,
  };
}

/** A reserve opening one round a day with the given shares. */
function reserve(...shares: number[]): ReservedSupply {
  return {
    reservedBps: 3_500,
    rounds: shares.map((shareBps, index) => ({ opensAt: 86_400 * (index + 1), shareBps })),
  };
}

/** Assesses a pair that both validators accept, so no expectation rests on a launch nobody can make. */
function assessValid(launch: LaunchConfig, handoff?: MigrationConfig): RiskFinding[] {
  assert.deepEqual(validateLaunchConfig(launch), []);
  if (handoff !== undefined) {
    assert.deepEqual(validateMigrationConfig(handoff), []);
  }
  return assessLaunchRisk(launch, handoff);
}

const ids = (findings: RiskFinding[]): string[] => findings.map((finding) => finding.id);

/** The one percentage a finding states, in whole basis points. */
function statedBps(finding: RiskFinding | undefined): number {
  const stated = [...(finding?.finding ?? "").matchAll(/(\d+)(?:\.(\d{1,2}))?%/g)];
  assert.equal(stated.length, 1, "a finding states exactly one share: " + finding?.finding);
  return Number(stated[0]![1]) * 100 + Number((stated[0]![2] ?? "").padEnd(2, "0"));
}

test("a reserve mostly out by its second round is flagged with its share", () => {
  assert.deepEqual(assessValid(config({ reserved: reserve(3_000, 3_000, 4_000) }), migration()), [
    {
      id: RESERVE_ID,
      severity: "medium",
      question: "is more than half the reserve out by the second unlock?",
      finding: "the first two rounds together release 60% of the reserve",
    },
  ]);
});

test("exactly half by the second round is quiet, one basis point more is flagged", () => {
  assert.deepEqual(assessValid(config({ reserved: reserve(2_500, 2_500, 5_000) }), migration()), []);
  assert.deepEqual(assessValid(config({ reserved: reserve(1, 4_999, 5_000) }), migration()), []);

  for (const shares of [[2_500, 2_501, 4_999], [1, 5_000, 4_999], [5_000, 1, 4_999]]) {
    const findings = assessValid(config({ reserved: reserve(...shares) }), migration());
    assert.deepEqual(ids(findings), [RESERVE_ID], shares.join("/"));
    // Rounded to one decimal, 5001 bps would read 50.0%: not more than half.
    assert.match(findings[0]!.finding, / 50\.01% /);
  }
});

test("a two-round reserve is all out by its second round", () => {
  for (const shares of [[5_000, 5_000], [4_999, 5_001], [1, 9_999]]) {
    const findings = assessValid(config({ reserved: reserve(...shares) }), migration());
    assert.deepEqual(ids(findings), [RESERVE_ID], shares.join("/"));
    assert.equal(statedBps(findings[0]), 10_000);
  }
});

test("a reserve gets one release finding, never two", () => {
  // The single-round and front-loaded findings are held to their exact text.
  assert.deepEqual(assessValid(config({ reserved: reserve(10_000) }), migration()), [
    {
      id: "reserve-single-round",
      severity: "high",
      question: "is the reserved supply released in stages?",
      finding: "the entire reserve unlocks in one round, " + "which is a dump schedule with a countdown",
    },
  ]);
  for (const [shares, share] of [
    [[7_000, 3_000], "70.0%"],
    [[5_001, 1, 4_998], "50.0%"],
    [[9_998, 1, 1], "100.0%"],
  ] as const) {
    assert.deepEqual(assessValid(config({ reserved: reserve(...shares) }), migration()), [
      {
        id: "reserve-front-loaded",
        severity: "medium",
        question: "does the first unlock hand over more than half the reserve?",
        finding: "the first round releases " + share + " of the reserve at once",
      },
    ]);
  }
});

test("only the first two rounds count, however large the third is", () => {
  assert.deepEqual(assessValid(config({ reserved: reserve(1, 1, 9_998) }), migration()), []);
  assert.deepEqual(assessValid(config({ reserved: reserve(2_500, 2_500, 2_500, 2_500) }), migration()), []);
  assert.deepEqual(assessValid(config(), migration()), [], "no reserve, no release finding");
});

test("the stated reserve share matches the release schedule at every total", () => {
  for (let total = 2; total <= 10_000; total++) {
    const first = Math.min(5_000, Math.floor(total / 2));
    const shares = total === 10_000 ? [first, total - first] : [first, total - first, 10_000 - total];
    const reserved = reserve(...shares);
    const released = releasedBpsAt(reserved, reserved.rounds[1]!.opensAt);
    const findings = assessLaunchRisk(config({ reserved }), migration());
    if (released > 5_000) {
      assert.deepEqual(ids(findings), [RESERVE_ID], shares.join("/"));
      assert.equal(statedBps(findings[0]), released, shares.join("/"));
    } else {
      assert.deepEqual(findings, [], shares.join("/"));
    }
  }
});

test("a partial lock gets one medium finding with the unlocked share", () => {
  assert.deepEqual(assessValid(config(), migration({ lockBps: 7_500 })), [
    {
      id: LOCK_ID,
      severity: "medium",
      question: "how much of the liquidity can still be withdrawn after graduation?",
      finding: "25% of the liquidity is not locked, so it can be withdrawn by whoever holds that LP",
    },
  ]);
});

test("no lock keeps its own high finding and a full lock raises nothing", () => {
  assert.deepEqual(assessValid(config(), migration({ lockBps: 0 })), [
    {
      id: "no-liquidity-lock",
      severity: "high",
      question: "can the creator withdraw the liquidity after graduation?",
      finding: "no liquidity is locked, " + "so the pool can be drained by whoever holds the LP",
    },
  ]);
  assert.deepEqual(assessValid(config(), migration({ lockBps: 10_000 })), []);
  assert.deepEqual(assessValid(config()), [], "no migration policy, no lock finding");
});

test("every partial lock states exactly what it leaves unlocked", () => {
  for (let lockBps = 1; lockBps < 10_000; lockBps++) {
    const findings = assessLaunchRisk(config(), migration({ lockBps }));
    assert.deepEqual(ids(findings), [LOCK_ID], "lock " + lockBps);
    assert.equal(statedBps(findings[0]), 10_000 - lockBps, "lock " + lockBps);
  }
  // The smallest gap is the one that rounding would report as nothing at all.
  assert.match(assessLaunchRisk(config(), migration({ lockBps: 9_999 }))[0]!.finding, /^0\.01% /);
  assert.match(assessLaunchRisk(config(), migration({ lockBps: 1 }))[0]!.finding, /^99\.99% /);
});

test("the new findings are only added: the others keep their content and order", () => {
  const added = new Set([RESERVE_ID, LOCK_ID]);
  let compared = 0;
  for (const mode of ["linear", "fixed"] as const) {
    for (const creatorFeeBps of [0, 499, 500]) {
      for (const feeKeyOwner of ["creator", "platform", "split"] as const) {
        const launch = config({
          creatorFeeBps,
          feeSchedule: mode === "fixed" ? { mode, cliffBps: 300, floorBps: 300, periods: 0 } : config().feeSchedule,
        });
        // Neither the reserve nor the lock raises anything here, so these are the other findings alone.
        const others = assessValid({ ...launch, reserved: reserve(2_500, 2_500, 5_000) }, migration({ feeKeyOwner }));
        assert.equal(others.length, Number(mode === "fixed") + Number(creatorFeeBps === 500) + Number(feeKeyOwner === "platform"));

        const both = assessValid({ ...launch, reserved: reserve(4_000, 4_000, 2_000) }, migration({ feeKeyOwner, lockBps: 6_000 }));
        assert.deepEqual(ids(both).filter((id) => added.has(id)), [RESERVE_ID, LOCK_ID]);
        assert.deepEqual(both.filter((finding) => !added.has(finding.id)), others);
        compared++;
      }
    }
  }
  assert.equal(compared, 18);
});

test("a high finding comes first and equal severities keep their order", () => {
  const everything = config({
    creatorFeeBps: 500,
    feeSchedule: { mode: "fixed", cliffBps: 300, floorBps: 300, periods: 0 },
  });
  const unlocked = assessValid({ ...everything, reserved: reserve(4_000, 4_000, 2_000) }, migration({ lockBps: 0, feeKeyOwner: "platform" }));
  assert.deepEqual(ids(unlocked), [
    "no-liquidity-lock",
    "fee-does-not-decay",
    RESERVE_ID,
    "platform-owned-fee-key",
    "creator-fee-at-ceiling",
  ]);
  assert.equal(worstFinding(unlocked), "high");

  const oneRound = assessValid({ ...everything, reserved: reserve(10_000) }, migration({ lockBps: 5_000, feeKeyOwner: "platform" }));
  assert.deepEqual(ids(oneRound), [
    "reserve-single-round",
    "fee-does-not-decay",
    LOCK_ID,
    "platform-owned-fee-key",
    "creator-fee-at-ceiling",
  ]);
  assert.equal(worstFinding(oneRound), "high");
});

test("the worst finding is the highest severity present, wherever it stands", () => {
  const of = (...severities: FindingSeverity[]): RiskFinding[] =>
    severities.map((severity) => ({ id: "made-up", severity, question: "", finding: "" }));

  assert.equal(worstFinding([]), null);
  assert.equal(worstFinding(assessValid(config(), migration({ lockBps: 5_000 }))), "medium");
  assert.equal(worstFinding(of("low")), "low");
  assert.equal(worstFinding(of("low", "medium")), "medium");
  assert.equal(worstFinding(of("medium", "high", "low")), "high");
  assert.equal(worstFinding(of("high", "medium", "high")), "high");
});

test("a share that validation refuses never reads as a partial lock or a release", () => {
  for (const lockBps of [NaN, -1, -0.5, 10_001, Infinity, -Infinity]) {
    const handoff = migration({ lockBps });
    assert.ok(validateMigrationConfig(handoff).some((error) => error.code === "lock-bps-out-of-range"), String(lockBps));
    assert.deepEqual(assessLaunchRisk(config(), handoff), [], String(lockBps));
  }

  const missingSecond = reserve(4_000, 4_000, 2_000);
  delete missingSecond.rounds[1];
  for (const reserved of [reserve(), reserve(NaN, 6_000, 4_000), reserve(4_000, NaN, 6_000), missingSecond]) {
    const launch = config({ reserved });
    assert.ok(validateLaunchConfig(launch).some((error) => error.code === "reserved-invalid"));
    assert.deepEqual(assessLaunchRisk(launch, migration()), []);
  }
});

test("a finding is four fields of text, not a score, and the inputs are left alone", () => {
  const reserved = reserve(4_000, 4_000, 2_000);
  reserved.rounds.forEach((round) => Object.freeze(round));
  Object.freeze(reserved.rounds);
  const launch = Object.freeze(config({ reserved: Object.freeze(reserved) }));
  const handoff = Object.freeze(migration({ lockBps: 6_000 }));

  const findings = assessValid(launch, handoff);
  assert.deepEqual(ids(findings), [RESERVE_ID, LOCK_ID]);
  for (const finding of findings) {
    assert.deepEqual(Object.keys(finding).sort(), ["finding", "id", "question", "severity"]);
    assert.ok(Object.values(finding).every((value) => typeof value === "string"));
  }
  assert.deepEqual(assessLaunchRisk(launch, handoff), findings, "the same inputs give the same findings");
});
