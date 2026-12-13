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

  // CLAUDE-money-curve-005: a NaN, a fraction and a value of the wrong type are each refused with a
  // named reason. Before, a NaN reserve and the round shares 2500.5 + 7499.5 returned no error and
  // failed later, in the conversion to a bigint.
  const codes = (value: unknown) => validateReserved(value as ReservedSupply).map((e) => e.code);
  const rounds = (...shares: unknown[]) => shares.map((shareBps, index) => ({ opensAt: 1_000 * (index + 1), shareBps }));
  assert.deepEqual(codes(reserved({ reservedBps: NaN })), ["reserved-bps-out-of-range"]);
  assert.deepEqual(codes(reserved({ reservedBps: 6_500.5 })), ["reserved-bps-out-of-range"]);
  assert.deepEqual(codes({ ...reserved(), reservedBps: "6500" }), ["reserved-bps-out-of-range"]);
  assert.deepEqual(codes({ ...reserved(), reservedBps: undefined }), ["reserved-bps-out-of-range"]);
  assert.deepEqual(codes({ reservedBps: 6_500, rounds: rounds(2_500.5, 7_499.5) }), ["round-share-invalid", "round-share-invalid"]);
  assert.deepEqual(codes({ reservedBps: 6_500, rounds: rounds(NaN, 10_000) }), ["round-share-invalid", "rounds-do-not-sum"]);
  assert.deepEqual(codes({ reservedBps: 6_500, rounds: rounds("5000", 5_000) }), ["round-share-invalid", "rounds-do-not-sum"]);
  assert.deepEqual(codes({ reservedBps: 6_500, rounds: rounds(Infinity) }), ["round-share-invalid", "rounds-do-not-sum"]);
  assert.deepEqual(codes({ reservedBps: 6_500n, rounds: rounds(5_000n, 5_000) }),
    ["reserved-bps-out-of-range", "round-share-invalid", "rounds-do-not-sum"]);
  assert.deepEqual(codes({ reservedBps: 6_500, rounds: [{ opensAt: 1_000.5, shareBps: 10_000 }] }), ["rounds-not-ordered"]);
  assert.deepEqual(codes({ reservedBps: 6_500, rounds: [{ opensAt: NaN, shareBps: 10_000 }] }), ["rounds-not-ordered"]);
  assert.deepEqual(codes({ reservedBps: 6_500, rounds: [{ opensAt: "1000", shareBps: 10_000 }] }), ["rounds-not-ordered"]);
  assert.deepEqual(codes({ reservedBps: 6_500, rounds: [null, { opensAt: 1_000, shareBps: 10_000 }] }), ["round-share-invalid"]);
  for (const notRounds of [undefined, null, "rounds", { length: 1 }, 3]) {
    assert.deepEqual(codes({ reservedBps: 6_500, rounds: notRounds }), ["rounds-empty"]);
  }
  for (const notReserve of [null, undefined, 6_500, "reserve"]) {
    assert.deepEqual(codes(notReserve), ["reserved-empty"]);
    assert.throws(() => assertReserved(notReserve as unknown as ReservedSupply), /invalid reserved supply - reserved-empty/);
  }
  // The valid reserve is still valid, and whole opening times before 1970 or at 0 are still accepted.
  assert.deepEqual(validateReserved(reserved()), []);
  assert.deepEqual(validateReserved({ reservedBps: 1, rounds: [{ opensAt: -5, shareBps: 1 }, { opensAt: 0, shareBps: 9_999 }] }), []);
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
  // CLAUDE-money-curve-005: a malformed reserve is refused by the launch config and nothing throws.
  for (const malformed of [reserved({ reservedBps: NaN }), reserved({ reservedBps: 3_499.5 }), null, 3_500, "reserve",
    { reservedBps: 3_500, rounds: [{ opensAt: 1_000, shareBps: 2_500.5 }, { opensAt: 2_000, shareBps: 7_499.5 }] }]) {
    const errors = validateLaunchConfig({ ...config, reserved: malformed as ReservedSupply });
    assert.deepEqual(errors.map((e) => e.code), ["reserved-invalid"], JSON.stringify(malformed));
  }
});
