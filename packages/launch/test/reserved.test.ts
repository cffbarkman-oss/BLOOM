import assert from "node:assert/strict";
import { test } from "node:test";
import { LAMPORTS_PER_SOL, validateLaunchConfig, type LaunchConfig } from "../src/config.js";
import {
  RESERVED_BOUNDS,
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

test("the final round releases exactly the reserved amount", async (t) => {
  const amount = reservedAmount(SUPPLY, reserved());
  assert.equal(releasedAmountAt(SUPPLY, reserved(), 3_000), amount);
  assert.equal(releasedAmountAt(SUPPLY, reserved(), 10_000_000), amount);

  // research-01 launch F6/S8: small and awkward supplies, worked by hand. The reserve is
  // floor(supply * reservedBps / 10,000) and the release after each round is
  // floor(reserve * cumulative share / 10,000), floored once and never per round, so the last round
  // releases exactly the reserve even where earlier rounds release nothing.
  await t.test("small and awkward supplies, worked by hand, release exactly the whole reserve at the last round", () => {
    // [supply, reserved bps, round shares, reserve, released after each round]
    const cases: ReadonlyArray<readonly [bigint, number, readonly number[], bigint, readonly bigint[]]> = [
      // 1 * 0.9 floors to 0: there is nothing to release.
      [1n, 9_000, [1_000, 3_000, 6_000], 0n, [0n, 0n, 0n]],
      // 7 * 0.0001 floors to 0.
      [7n, 1, [10_000], 0n, [0n]],
      // 3 * 0.6667 = 2.0001: 2 * 0.3333 = 0.6666, 2 * 0.6666 = 1.3332, then all of 2.
      [3n, 6_667, [3_333, 3_333, 3_334], 2n, [0n, 1n, 2n]],
      // A reserve of 1: the 99.99% round releases nothing, the last 0.01% round releases it.
      [10_000n, 1, [9_999, 1], 1n, [0n, 1n]],
      // 10,001 * 0.9 = 9,000.9: 0.9, then 8,999.1, then all 9,000; the last 1 bps round releases 1.
      [10_001n, 9_000, [1, 9_998, 1], 9_000n, [0n, 8_999n, 9_000n]],
      // A prime supply: 9,973 * 0.65 = 6,482.45; then 648.2, 2,592.8 and all 6,482.
      [9_973n, 6_500, [1_000, 3_000, 6_000], 6_482n, [648n, 2_592n, 6_482n]],
      // 99,991 * 0.4999 = 49,985.5009: quarters of 12,496.25 floor to 12,496, 24,992 and 37,488; the last
      // quarter releases 12,497.
      [99_991n, 4_999, [2_500, 2_500, 2_500, 2_500], 49_985n, [12_496n, 24_992n, 37_488n, 49_985n]],
      // 2^53 + 1 is not a safe integer as a number; the reserve maths stays exact in bigints.
      [(1n << 53n) + 1n, 3_333, [1, 1, 9_998], 3_002_099_511_605_172n, [300_209_951_160n, 600_419_902_321n, 3_002_099_511_605_172n]],
      [(1n << 64n) - 1n, 6_500, [1_000, 3_000, 6_000], 11_990_383_647_911_208_549n,
        [1_199_038_364_791_120_854n, 4_796_153_459_164_483_419n, 11_990_383_647_911_208_549n]],
    ];
    for (const [supply, reservedBps, shares, expectedReserve, expectedReleases] of cases) {
      const label = supply.toString() + " at " + String(reservedBps) + " bps";
      const schedule = reserved({ reservedBps, rounds: shares.map((shareBps, i) => ({ opensAt: 1_000 * (i + 1), shareBps })) });
      assert.deepEqual(validateReserved(schedule), [], label);
      assert.equal(reservedAmount(supply, schedule), expectedReserve, label);
      assert.deepEqual(reserveTable(supply, schedule).map((row) => row.releasedAmount), expectedReleases, label);
      assert.deepEqual(shares.map((_, i) => releasedAmountAt(supply, schedule, 1_000 * (i + 1))), expectedReleases, label);
      assert.equal(releasedAmountAt(supply, schedule, 999), 0n, label);
      assert.equal(releasedAmountAt(supply, schedule, 1_000 * shares.length + 1), expectedReserve, label);
      assert.equal(releasedAmountAt(supply, schedule, Number.MAX_SAFE_INTEGER), expectedReserve, label);
    }
  });
});

test("released amounts never exceed the reserve", async (context) => {
  const amount = reservedAmount(SUPPLY, reserved());
  for (const t of [0, 1_000, 1_500, 2_000, 2_999, 3_000]) {
    assert.ok(releasedAmountAt(SUPPLY, reserved(), t) <= amount);
  }

  // research-01 launch F6/S8: generated valid schedules (1 to 12 rounds, generated shares that sum to
  // 10,000, opening times before and after 1970) on small, awkward and generated supplies. Each expected
  // value is an inequality on the inputs, not the expressions reserved.ts uses: a release r of the share c
  // that has opened, out of a reserve a, satisfies r * 10,000 <= a * c < (r + 1) * 10,000.
  await context.test("generated reserves on small and awkward supplies release monotonically, never early, and in full", () => {
    const BPS = 10_000n;
    const draw = seededDraw(0x1a_0c_04n);
    const supplies = [1n, 2n, 3n, 7n, 9n, 10n, 11n, 99n, 101n, 9_973n, 9_999n, 10_000n, 10_001n, 99_991n, 1_000_003n,
      (1n << 53n) - 1n, (1n << 53n) + 1n, (1n << 64n) - 1n, SUPPLY];
    let schedules = 0;
    let multiRound = 0;
    for (let n = 0; n < 300; n++) {
      const edgeBps = [1, RESERVED_BOUNDS.maxReservedBps, 3_333, 6_667, 6_500];
      const reservedBps = n < edgeBps.length ? edgeBps[n]! : 1 + Number(draw(BigInt(RESERVED_BOUNDS.maxReservedBps)));
      const count = n < edgeBps.length ? 12 : 1 + Number(draw(12n));
      // count - 1 distinct cut points in 1..9,999 make count positive shares that sum to 10,000.
      const cuts: number[] = [];
      while (cuts.length < count - 1) {
        const cut = 1 + Number(draw(9_999n));
        if (!cuts.includes(cut)) cuts.push(cut);
      }
      const edges = [0, ...cuts.sort((a, b) => a - b), 10_000];
      let opensAt = Number(draw(2_000_000n)) - 1_000_000;
      const rounds = edges.slice(1).map((end, i) => {
        const round = { opensAt, shareBps: end - edges[i]! };
        opensAt += 1 + Number(draw(1_000_000n));
        return round;
      });
      const schedule: ReservedSupply = { reservedBps, rounds };
      const label = JSON.stringify(schedule);
      // The generator makes only schedules the validator accepts.
      assert.deepEqual(validateReserved(schedule), [], label);
      const first = rounds[0]!.opensAt;
      const last = rounds[rounds.length - 1]!.opensAt;
      const times = [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER];
      for (const round of rounds) times.push(round.opensAt - 1, round.opensAt, round.opensAt + 1);
      times.sort((a, b) => a - b);
      for (const supply of [supplies[n % supplies.length]!, 1n + draw(100_000n), 1n + draw(1n << 64n)]) {
        const at = label + " supply " + supply.toString();
        const reserve = reservedAmount(supply, schedule);
        const product = supply * BigInt(reservedBps);
        assert.ok(reserve * BPS <= product && product < (reserve + 1n) * BPS, at);
        assert.ok(reserve <= supply, at);
        let previous = 0n;
        for (const now of times) {
          const opened = rounds.reduce((sum, round) => sum + (round.opensAt <= now ? round.shareBps : 0), 0);
          const released = releasedAmountAt(supply, schedule, now);
          assert.equal(releasedBpsAt(schedule, now), opened, at + " at " + String(now));
          // Never more than the opened share of the reserve, and short of it by less than one unit.
          assert.ok(released * BPS <= reserve * BigInt(opened) && reserve * BigInt(opened) < (released + 1n) * BPS, at + " at " + String(now));
          // Cumulative release never goes down as time moves on.
          assert.ok(released >= previous, at + " at " + String(now));
          previous = released;
          if (now < first) assert.equal(released, 0n, at);
          if (now >= last) {
            assert.equal(released, reserve, at);
            assert.equal(nextRound(schedule, now), null, at);
          } else {
            assert.equal(nextRound(schedule, now), rounds.find((round) => round.opensAt > now), at);
          }
        }
        // Per round: the table matches the release at each opening, nothing more is released until the next
        // round opens, each round releases its own share of the reserve to within one unit, and the
        // per-round releases add up to exactly the reserve.
        const rows = reserveTable(supply, schedule);
        assert.equal(rows.length, rounds.length, at);
        let before = 0n;
        let added = 0n;
        let cumulativeBps = 0;
        rows.forEach((row, i) => {
          const round = rounds[i]!;
          cumulativeBps += round.shareBps;
          assert.equal(row.round, i, at);
          assert.equal(row.cumulativeBps, cumulativeBps, at);
          assert.equal(row.releasedAmount, releasedAmountAt(supply, schedule, round.opensAt), at);
          const nextOpening = rounds[i + 1]?.opensAt;
          if (nextOpening !== undefined) assert.equal(releasedAmountAt(supply, schedule, nextOpening - 1), row.releasedAmount, at);
          const delta = row.releasedAmount - before;
          const share = reserve * BigInt(round.shareBps);
          assert.ok(delta >= 0n && delta * BPS > share - BPS && delta * BPS < share + BPS, at + " round " + String(i));
          added += delta;
          before = row.releasedAmount;
        });
        assert.equal(cumulativeBps, 10_000, at);
        assert.equal(added, reserve, at);
      }
      schedules++;
      if (rounds.length > 1) multiRound++;
    }
    assert.equal(schedules, 300);
    assert.ok(multiRound >= 250, String(multiRound));
  });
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

test("validation rejects unordered, incomplete or oversized reserves", async (t) => {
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

  // research-01 launch F6/S8, then w4-12b: the release functions check their schedule with assertReserved
  // and fail closed. Before, a non-integral share or reserve that skipped validateReserved failed with an
  // unrelated RangeError where a bigint was made. Others returned a partial release. A round that opened at NaN
  // or Infinity never opened, so half of the reserve stayed unreleased beside a table that showed a
  // cumulative 10,000 bps. Now each schedule below is refused with the validator's own named reasons, at
  // every moment, before any amount is computed.
  await t.test("fail-closed: the release functions refuse an unvalidated non-integral schedule", () => {
    const supply = 1_000_000n; // a valid reserve of 650,000 at 6,500 bps
    // The refusal is a plain Error that names exactly these codes, in this order.
    const refused = (...expected: string[]) => ({
      name: "Error",
      message: new RegExp("^invalid reserved supply - " + expected.map((code) => code + ": [^;]+").join("; ") + "$"),
    });
    const everyFunctionRefuses = (schedule: ReservedSupply, pattern: ReturnType<typeof refused>, label: string) => {
      assert.throws(() => reservedAmount(supply, schedule), pattern, label);
      assert.throws(() => reserveTable(supply, schedule), pattern, label);
      // Before the first round, inside the schedule and after the last round alike.
      for (const now of [Number.MIN_SAFE_INTEGER, 999, 1_000, 1_999, 2_000, Number.MAX_SAFE_INTEGER]) {
        assert.throws(() => releasedBpsAt(schedule, now), pattern, label + " at " + String(now));
        assert.throws(() => releasedAmountAt(supply, schedule, now), pattern, label + " at " + String(now));
        assert.throws(() => nextRound(schedule, now), pattern, label + " at " + String(now));
      }
    };

    const fractionalReserve = reserved({ reservedBps: 6_500.5 });
    assert.deepEqual(codes(fractionalReserve), ["reserved-bps-out-of-range"]);
    everyFunctionRefuses(fractionalReserve, refused("reserved-bps-out-of-range"), "6500.5 bps reserve");

    // Fractional round shares that add up to exactly 10,000: no partial and no final release either.
    const halves = { reservedBps: 6_500, rounds: rounds(2_500.5, 7_499.5) } as unknown as ReservedSupply;
    assert.deepEqual(codes(halves), ["round-share-invalid", "round-share-invalid"]);
    everyFunctionRefuses(halves, refused("round-share-invalid", "round-share-invalid"), "halves");

    // An infinite share.
    const infinite = { reservedBps: 6_500, rounds: rounds(Infinity) } as unknown as ReservedSupply;
    assert.deepEqual(codes(infinite), ["round-share-invalid", "rounds-do-not-sum"]);
    everyFunctionRefuses(infinite, refused("round-share-invalid", "rounds-do-not-sum"), "infinite share");

    // A round at NaN or Infinity: no partial release, no table with half the reserve beside a cumulative
    // 10,000 bps, and no nextRound that reads as everything released or points at a round no time reaches.
    const never = [
      { reservedBps: 6_500, rounds: [{ opensAt: NaN, shareBps: 5_000 }, { opensAt: 2_000, shareBps: 5_000 }] },
      { reservedBps: 6_500, rounds: [{ opensAt: 1_000, shareBps: 5_000 }, { opensAt: Infinity, shareBps: 5_000 }] },
    ];
    for (const schedule of never) {
      const label = String(schedule.rounds[0]!.opensAt) + ", " + String(schedule.rounds[1]!.opensAt);
      assert.deepEqual(codes(schedule), ["rounds-not-ordered"], label);
      everyFunctionRefuses(schedule, refused("rounds-not-ordered"), label);
    }

    // The same reserve with whole shares and whole opening times is accepted and released in full.
    const whole = reserved({ rounds: [{ opensAt: 1_000, shareBps: 2_500 }, { opensAt: 2_000, shareBps: 7_500 }] });
    assert.deepEqual(codes(whole), []);
    assert.equal(reservedAmount(supply, whole), 650_000n);
    assert.equal(releasedAmountAt(supply, whole, 1_999), 162_500n);
    assert.equal(releasedAmountAt(supply, whole, 2_000), 650_000n);
  });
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
    { reservedBps: 3_500, rounds: [{ opensAt: 1_000, shareBps: 2_500.5 }, { opensAt: 2_000, shareBps: 7_499.5 }] },
    // research-01 launch F6/S8: rounds that never open, characterized at release time in the validation test.
    { reservedBps: 3_500, rounds: [{ opensAt: NaN, shareBps: 5_000 }, { opensAt: 2_000, shareBps: 5_000 }] },
    { reservedBps: 3_500, rounds: [{ opensAt: 1_000, shareBps: 5_000 }, { opensAt: Infinity, shareBps: 5_000 }] }]) {
    const errors = validateLaunchConfig({ ...config, reserved: malformed as ReservedSupply });
    assert.deepEqual(errors.map((e) => e.code), ["reserved-invalid"], JSON.stringify(malformed));
  }

  // research-01 launch F6/S8: the curve and the reserve may fill the whole supply and not one basis point
  // more, and non-integral shares are named even where they add up to exactly 10,000.
  const codes = (overrides: Record<string, unknown>) => validateLaunchConfig({ ...config, ...overrides } as LaunchConfig).map((e) => e.code);
  assert.deepEqual(codes({ reserved: reserved({ reservedBps: 3_500 }) }), []);
  assert.deepEqual(codes({ reserved: reserved({ reservedBps: 3_501 }) }), ["reserved-overflows-supply"]);
  assert.deepEqual(codes({ onCurveBps: 1_000, reserved: reserved({ reservedBps: RESERVED_BOUNDS.maxReservedBps }) }), []);
  assert.deepEqual(codes({ onCurveBps: 1_001, reserved: reserved({ reservedBps: RESERVED_BOUNDS.maxReservedBps }) }), ["reserved-overflows-supply"]);
  assert.deepEqual(codes({ onCurveBps: 6_500.5, reserved: reserved({ reservedBps: 3_499.5 }) }), ["on-curve-out-of-range", "reserved-invalid"]);
  assert.deepEqual(codes({ reserved: reserved({ reservedBps: 3_500.5 }) }), ["reserved-overflows-supply", "reserved-invalid"]);
  assert.deepEqual(codes({ onCurveBps: 6_499.5, reserved: reserved({ reservedBps: 3_500.5 }) }), ["on-curve-out-of-range", "reserved-invalid"]);
});

// A seeded 64-bit linear congruential generator, so every generated case is the same on every run. One
// draw joins the high 32 bits of two steps, so draws below 2^64 reach the whole range.
function seededDraw(start: bigint): (bound: bigint) => bigint {
  let seed = start;
  const step = () => {
    seed = (seed * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) & ((1n << 64n) - 1n);
    return seed >> 32n;
  };
  return (bound) => ((step() << 32n) | step()) % bound;
}
