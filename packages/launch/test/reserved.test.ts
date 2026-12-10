import assert from "node:assert/strict";
import { test } from "node:test";
import { LAMPORTS_PER_SOL, validateLaunchConfig, type LaunchConfig } from "../src/config.js";
import {
  assertReserved,
  nextRound,
  releasedAmountAt,
  releasedBpsAt,
  reserveTable,
  reservedAmount,
  validateReserved,
  type ReservedSupply,
} from "../src/reserved.js";

const SUPPLY = 1_000_000_000n * 1_000_000n;

function reserved(overrides: Partial<ReservedSupply> = {}): ReservedSupply {
  return {
    reservedBps: 6_500,
    rounds: [
      { opensAt: 1_000, shareBps: 1_000 },
      { opensAt: 2_000, shareBps: 3_000 },
      { opensAt: 3_000, shareBps: 6_000 },
    ],
    ...overrides,
  };
}

test("nothing is released before the first round", () => {
  assert.equal(releasedBpsAt(reserved(), 999), 0);
  assert.equal(releasedAmountAt(SUPPLY, reserved(), 999), 0n);
});

test("release accumulates round by round", () => {
  assert.equal(releasedBpsAt(reserved(), 1_000), 1_000);
  assert.equal(releasedBpsAt(reserved(), 2_500), 4_000);
  assert.equal(releasedBpsAt(reserved(), 9_999), 10_000);
});

test("the final round releases exactly the reserved amount", () => {
  const amount = reservedAmount(SUPPLY, reserved());
  assert.equal(releasedAmountAt(SUPPLY, reserved(), 3_000), amount);
  assert.equal(releasedAmountAt(SUPPLY, reserved(), 10_000_000), amount);
});

test("released amounts never exceed the reserve", () => {
  const amount = reservedAmount(SUPPLY, reserved());
  for (const t of [0, 1_000, 1_500, 2_000, 2_999, 3_000]) {
    assert.ok(releasedAmountAt(SUPPLY, reserved(), t) <= amount);
  }
});

test("nextRound points at the first round that has not opened", () => {
  assert.equal(nextRound(reserved(), 500)?.opensAt, 1_000);
  assert.equal(nextRound(reserved(), 1_500)?.opensAt, 2_000);
  assert.equal(nextRound(reserved(), 5_000), null);
});

test("the table is cumulative and ordered", () => {
  const rows = reserveTable(SUPPLY, reserved());
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.cumulativeBps), [1_000, 4_000, 10_000]);
  assert.equal(rows[2]?.releasedAmount, reservedAmount(SUPPLY, reserved()));
});

test("validation rejects unordered, incomplete or oversized reserves", () => {
  assert.ok(validateReserved(reserved({ reservedBps: 9_500 })).some((e) => e.code === "reserved-bps-out-of-range"));
  assert.ok(validateReserved(reserved({ rounds: [] })).some((e) => e.code === "rounds-empty"));
  assert.ok(
    validateReserved(
      reserved({ rounds: [{ opensAt: 2_000, shareBps: 5_000 }, { opensAt: 1_000, shareBps: 5_000 }] }),
    ).some((e) => e.code === "rounds-not-ordered"),
  );
  assert.ok(
    validateReserved(reserved({ rounds: [{ opensAt: 1_000, shareBps: 5_000 }] })).some(
      (e) => e.code === "rounds-do-not-sum",
    ),
  );
  assert.throws(() => assertReserved(reserved({ rounds: [] })), /invalid reserved supply/);
});

test("a launch config refuses a reserve that does not fit beside the curve", () => {
  const config: LaunchConfig = {
    totalSupply: SUPPLY,
    onCurveBps: 6_500,
    targetLamports: 85n * LAMPORTS_PER_SOL,
    protocolFeeBps: 95,
    creatorFeeBps: 30,
    referralFeeBps: 10,
    feeSchedule: { mode: "linear", cliffBps: 500, floorBps: 100, periods: 10 },
    migration: "cpmm",
    reserved: reserved({ reservedBps: 3_500 }),
  };
  assert.deepEqual(validateLaunchConfig(config), []);
  const overflowing = { ...config, reserved: reserved({ reservedBps: 5_000 }) };
  assert.ok(validateLaunchConfig(overflowing).some((e) => e.code === "reserved-overflows-supply"));
});
