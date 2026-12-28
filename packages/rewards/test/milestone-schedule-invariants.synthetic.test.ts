import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_CREATOR_FEE_BPS,
  creatorFeeBpsAt,
  milestoneTable,
  nextMilestone,
  validateCreatorFeeSchedule,
  type CreatorFeeSchedule,
  type MilestoneErrorCode,
} from "../src/milestones.js";

type Step = [volume: bigint, bps: number];

function schedule(maxCreatorFeeBps: number, steps: Step[]): CreatorFeeSchedule {
  return {
    maxCreatorFeeBps,
    milestones: steps.map(([minVolumeLamports, creatorFeeBps]) => ({ minVolumeLamports, creatorFeeBps })),
  };
}

function expectRefusal(input: CreatorFeeSchedule, ...codes: MilestoneErrorCode[]) {
  assert.deepEqual(validateCreatorFeeSchedule(input).map(error => error.code), codes);
  // Even an unearned, invalid step must block the opening fee.
  assert.throws(() => creatorFeeBpsAt(0n, input), /invalid creator fee schedule/);
}

test("a descending interior threshold invalidates the opening fee", () => {
  const input = schedule(40, [[0n, 10], [9n, 20], [8n, 30], [11n, 40]]);
  expectRefusal(input, "milestones-not-ascending");
});

test("duplicate thresholds fail even when their rates match", () => {
  const high = (1n << 64n) + 1n;
  const input = schedule(3, [[0n, 0], [0n, 0], [high, 3], [high, 3]]);
  expectRefusal(input, "milestones-not-ascending", "milestones-not-ascending");
});

test("a negative opening threshold violates both origin and ordering", () => {
  expectRefusal(schedule(4, [[-1n, 1], [0n, 4]]), "first-milestone-not-zero", "milestones-not-ascending");
});

test("a negative interior threshold cannot restart the schedule", () => {
  expectRefusal(schedule(4, [[0n, 1], [-1n, 2], [1n, 4]]), "milestones-not-ascending");
});

test("a fractional opening threshold cannot stand in for zero", () => {
  const input = schedule(4, [[0.5 as unknown as bigint, 1], [2n, 4]]);
  expectRefusal(input, "first-milestone-not-zero");
});

test("later thresholds must be whole lamports", () => {
  // The same steps with a bigint are valid, so only the threshold's type is refused below.
  assert.deepEqual(validateCreatorFeeSchedule(schedule(4, [[0n, 1], [5n, 4]])), []);
  assert.deepEqual(validateCreatorFeeSchedule(schedule(4, [[0n, 1], [1n, 2], [5n, 4]])), []);
  // Simulate JavaScript callers bypassing the bigint annotation.
  for (const value of [1.5, 5, "5", NaN, Infinity]) {
    const volume = value as unknown as bigint;
    expectRefusal(schedule(4, [[0n, 1], [volume, 4]]), "milestones-not-ascending");
    expectRefusal(schedule(4, [[0n, 1], [1n, 2], [volume, 4]]), "milestones-not-ascending");
  }
  // Nothing orders against NaN, so the next step must not restart at zero.
  expectRefusal(schedule(4, [[0n, 1], [NaN as unknown as bigint, 2], [0n, 4]]), "milestones-not-ascending");
});

test("a future step cannot exceed the global cap", () => {
  assert.equal(MAX_CREATOR_FEE_BPS, 1_000);
  for (const rate of [MAX_CREATOR_FEE_BPS + 1, 10_000, Number.MAX_SAFE_INTEGER]) {
    expectRefusal(schedule(MAX_CREATOR_FEE_BPS, [[0n, 0], [5n, rate]]), "rate-out-of-range");
  }
});

test("an inflated ceiling cannot authorize an excessive rate", () => {
  const excess = MAX_CREATOR_FEE_BPS + 1;
  expectRefusal(schedule(excess, [[0n, 0], [5n, excess]]), "ceiling-too-high");
  expectRefusal(schedule(excess, [[0n, 0], [5n, excess + 1]]), "ceiling-too-high", "rate-out-of-range");
});

test("a lower local ceiling binds even before the offending step", () => {
  expectRefusal(schedule(37, [[0n, 3], [1n, 37], [2n, 38]]), "rate-out-of-range");
});

test("a duplicate threshold cannot mask a rate cut", () => {
  const input = schedule(40, [[0n, 0], [8n, 40], [8n, 39]]);
  expectRefusal(input, "milestones-not-ascending", "rate-decreases");
});

function checkSteps(cap: number, steps: Step[], extraVolumes: bigint[] = []) {
  const input = schedule(cap, steps);
  assert.deepEqual(validateCreatorFeeSchedule(input), []);
  const table = milestoneTable(input);
  assert.deepEqual(table.map(row => [row.fromVolumeLamports, row.creatorFeeBps]), steps);

  const probes = new Set(extraVolumes);
  for (const [threshold] of steps) {
    probes.add(threshold - 1n);
    probes.add(threshold);
    probes.add(threshold + 1n);
  }
  for (const volume of probes) {
    const label = `volume ${volume}, cap ${cap}`;
    const earned = table.filter(row => row.fromVolumeLamports <= volume);
    // At -1n the opening rate applies and zero is next.
    const current = earned.at(-1) ?? table[0];
    const upcoming = table[earned.length];
    const rate = creatorFeeBpsAt(volume, input);
    assert.equal(rate, current.creatorFeeBps, label);
    assert.ok(rate >= 0 && rate <= cap && rate <= MAX_CREATOR_FEE_BPS, label);

    const next = nextMilestone(volume, input);
    assert.deepEqual(next, upcoming ? {
      minVolumeLamports: upcoming.fromVolumeLamports,
      creatorFeeBps: upcoming.creatorFeeBps,
    } : null, label);
    if (next !== null) {
      assert.equal(creatorFeeBpsAt(next.minVolumeLamports - 1n, input), rate, label);
      assert.equal(creatorFeeBpsAt(next.minVolumeLamports, input), next.creatorFeeBps, label);
    }
  }
}

test("a single rate below its ceiling stays final beyond u64", () => {
  checkSteps(200, [[0n, 37]], [1n << 128n]);
});

test("equal rates still expose each successive threshold", () => {
  checkSteps(125, [[0n, 0], [1n, 4], [12n, 4], [14n, 4], [49n, 125], [52n, 125]], [6n, 31n]);
});

test("zero ceiling schedules retain every milestone", () => {
  checkSteps(0, [[0n, 0], [1n, 0], [2n, 0], [17n, 0]], [10n]);
});

test("adjacent bigint steps remain distinct across precision boundaries", () => {
  for (const edge of [1n << 53n, 1n << 64n, 1n << 128n]) {
    checkSteps(1_000, [[0n, 1], [edge - 1n, 9], [edge, 10], [edge + 1n, 999], [edge + 2n, 1_000]]);
  }
});

test("every whole basis point starts at its displayed threshold", () => {
  const steps: Step[] = [];
  let threshold = 0n;
  for (let bps = 0; bps <= 1_000; bps++) {
    steps.push([threshold, bps]);
    threshold += 3n;
  }
  checkSteps(1_000, steps);
});
