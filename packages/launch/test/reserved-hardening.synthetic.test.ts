// synthetic: hand-built reserve schedules and supplies only. Offline, deterministic, no chain data.
//
// w4-12b: reservedAmount, releasedBpsAt, releasedAmountAt, nextRound and reserveTable fail closed on a
// negative or non-bigint total supply, a NaN, infinite or non-number moment, and any schedule that
// validateReserved refuses. validateReserved names a hole in a sparse rounds array as a missing round and
// refuses more rounds than 10,000 bps can hold before it reads any of them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { validateLaunchConfig, type LaunchConfig } from "../src/config.js";
import {
  assertReserved,
  nextRound,
  releasedAmountAt,
  releasedBpsAt,
  reserveTable,
  reservedAmount,
  validateReserved,
  type ReleaseRound,
  type ReservedSupply,
} from "../src/reserved.js";

const SUPPLY = 1_000_000_000n * 1_000_000n;

// A 65% reserve, released in rounds of 10%, 30% and 60% at 1,000, 2,000 and 3,000 seconds.
function schedule(): ReservedSupply {
  return {
    reservedBps: 6_500,
    rounds: [
      { opensAt: 1_000, shareBps: 1_000 },
      { opensAt: 2_000, shareBps: 3_000 },
      { opensAt: 3_000, shareBps: 6_000 },
    ],
  };
}

const codes = (value: unknown) => validateReserved(value as ReservedSupply).map((e) => e.code);
// The assertReserved refusal that names this code first. It is a plain Error, not a RangeError.
const refused = (code: string) => ({ name: "Error", message: new RegExp("^invalid reserved supply - " + code + ": ") });

// The refusal of a hole, a null round or a round that is absent.
const MISSING = /^invalid reserved supply - round-share-invalid: every round must state when it opens/;
const missing = { name: "Error", message: MISSING };

test("a negative total supply is refused and never turned into a negative reserve amount", () => {
  // On origin/main reservedAmount(-1000n, schedule()) returned -650n and the release followed it below zero.
  for (const supply of [-1n, -1_000n, -SUPPLY, -(1n << 64n)]) {
    const label = supply.toString();
    const negative = { name: "RangeError", message: "total supply must not be negative, got " + label };
    assert.throws(() => reservedAmount(supply, schedule()), negative, label);
    assert.throws(() => releasedAmountAt(supply, schedule(), 999), negative, label);
    assert.throws(() => releasedAmountAt(supply, schedule(), 3_000), negative, label);
    assert.throws(() => reserveTable(supply, schedule()), negative, label);
  }
});

test("a total supply that is not a bigint is a TypeError", () => {
  const values: unknown[] = [1_000, 0, -1, Number.NaN, "1000", "1000n", null, undefined, true, {}, [1_000n], Symbol("supply")];
  for (const supply of values) {
    const type = { name: "TypeError", message: "total supply must be a bigint, a count of base units; got type " + typeof supply };
    const label = typeof supply === "symbol" ? "symbol" : String(supply);
    assert.throws(() => reservedAmount(supply as bigint, schedule()), type, label);
    assert.throws(() => releasedAmountAt(supply as bigint, schedule(), 3_000), type, label);
    assert.throws(() => reserveTable(supply as bigint, schedule()), type, label);
  }
});

test("a zero total supply reserves and releases nothing, at every moment", () => {
  assert.equal(reservedAmount(0n, schedule()), 0n);
  for (const now of [-1, 999, 1_000, 2_500, 3_000, Number.MAX_SAFE_INTEGER]) {
    assert.equal(releasedAmountAt(0n, schedule(), now), 0n, String(now));
  }
  assert.deepEqual(reserveTable(0n, schedule()).map((row) => [row.cumulativeBps, row.releasedAmount]),
    [[1_000, 0n], [4_000, 0n], [10_000, 0n]]);
});

test("a NaN or infinite moment is a RangeError, never a release of nothing or of everything", () => {
  // On origin/main a NaN moment released nothing and nextRound reported every round as opened, while
  // Infinity released the whole reserve, a release that no real time reaches.
  for (const now of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const label = String(now);
    const notFinite = { name: "RangeError", message: "now must be a finite number of Unix seconds, got " + label };
    assert.throws(() => releasedBpsAt(schedule(), now), notFinite, label);
    assert.throws(() => releasedAmountAt(SUPPLY, schedule(), now), notFinite, label);
    assert.throws(() => nextRound(schedule(), now), notFinite, label);
  }
});

test("a moment that is not a number is a TypeError, even a bigint of whole seconds", () => {
  const values: unknown[] = [3_000n, "3000", null, undefined, true, {}, [3_000], new Date(3_000_000)];
  for (const [index, now] of values.entries()) {
    const type = { name: "TypeError", message: "now must be a number of Unix seconds, got type " + typeof now };
    const label = "value " + String(index);
    assert.throws(() => releasedBpsAt(schedule(), now as number), type, label);
    assert.throws(() => releasedAmountAt(SUPPLY, schedule(), now as number), type, label);
    assert.throws(() => nextRound(schedule(), now as number), type, label);
  }
});

test("every finite moment is accepted, including fractions, negative zero and the largest doubles", async (t) => {
  const reserve = reservedAmount(SUPPLY, schedule());
  assert.equal(reserve, 650_000_000_000_000n);
  // [moment, released bps, released amount, opening time of the next round or null]
  const cases: ReadonlyArray<readonly [number, number, bigint, number | null]> = [
    [-Number.MAX_VALUE, 0, 0n, 1_000],
    [Number.MIN_SAFE_INTEGER, 0, 0n, 1_000],
    [-0, 0, 0n, 1_000],
    [999.999, 0, 0n, 1_000],
    [1_000, 1_000, 65_000_000_000_000n, 2_000],
    [1_000.5, 1_000, 65_000_000_000_000n, 2_000],
    [1_999.999, 1_000, 65_000_000_000_000n, 2_000],
    [2_000, 4_000, 260_000_000_000_000n, 3_000],
    [2_999.5, 4_000, 260_000_000_000_000n, 3_000],
    [3_000, 10_000, reserve, null],
    [Number.MAX_SAFE_INTEGER, 10_000, reserve, null],
    [Number.MAX_VALUE, 10_000, reserve, null],
  ];
  for (const [now, bps, amount, opening] of cases) {
    const label = String(now);
    assert.equal(releasedBpsAt(schedule(), now), bps, label);
    assert.equal(releasedAmountAt(SUPPLY, schedule(), now), amount, label);
    assert.equal(nextRound(schedule(), now)?.opensAt ?? null, opening, label);
  }

  await t.test("a round that opens at zero has opened at negative zero", () => {
    const early: ReservedSupply = { reservedBps: 1, rounds: [{ opensAt: -5, shareBps: 1 }, { opensAt: 0, shareBps: 9_999 }] };
    assert.equal(releasedBpsAt(early, -0), 10_000);
    assert.equal(releasedAmountAt(10_000n, early, -0), 1n);
    assert.equal(nextRound(early, -0), null);
    assert.equal(releasedBpsAt(early, -0.5), 1);
  });
});

test("the release functions refuse an invalid reserve share before they compute any amount", () => {
  // On origin/main these returned amounts, among them a 95% reserve beside the curve and a zero reserve
  // that released nothing.
  for (const reservedBps of [9_001, 9_500, 10_000, 0, -1]) {
    const label = String(reservedBps) + " bps";
    const invalid = { ...schedule(), reservedBps };
    assert.deepEqual(codes(invalid), ["reserved-bps-out-of-range"], label);
    const pattern = refused("reserved-bps-out-of-range");
    assert.throws(() => reservedAmount(SUPPLY, invalid), pattern, label);
    assert.throws(() => releasedBpsAt(invalid, 3_000), pattern, label);
    assert.throws(() => releasedAmountAt(SUPPLY, invalid, 3_000), pattern, label);
    assert.throws(() => nextRound(invalid, 0), pattern, label);
    assert.throws(() => reserveTable(SUPPLY, invalid), pattern, label);
  }
});

test("the release functions refuse rounds that do not add up or that do not move forward", () => {
  const cases: ReadonlyArray<readonly [string, ReleaseRound[]]> = [
    // Only 50% of the reserve would ever release: on origin/main the "final" round left half stranded.
    ["rounds-do-not-sum", [{ opensAt: 1_000, shareBps: 5_000 }]],
    // 150%: on origin/main the release passed the reserve itself.
    ["rounds-do-not-sum", [{ opensAt: 1_000, shareBps: 5_000 }, { opensAt: 2_000, shareBps: 10_000 }]],
    ["rounds-not-ordered", [{ opensAt: 2_000, shareBps: 5_000 }, { opensAt: 1_000, shareBps: 5_000 }]],
    ["rounds-not-ordered", [{ opensAt: 1_000, shareBps: 5_000 }, { opensAt: 1_000, shareBps: 5_000 }]],
    ["round-share-invalid", [{ opensAt: 1_000, shareBps: 0 }, { opensAt: 2_000, shareBps: 10_000 }]],
    ["rounds-empty", []],
  ];
  for (const [code, rounds] of cases) {
    const invalid: ReservedSupply = { reservedBps: 6_500, rounds };
    const label = code + " " + JSON.stringify(rounds);
    assert.equal(codes(invalid)[0], code, label);
    const pattern = refused(code);
    assert.throws(() => reservedAmount(SUPPLY, invalid), pattern, label);
    assert.throws(() => releasedBpsAt(invalid, 10_000), pattern, label);
    assert.throws(() => releasedAmountAt(SUPPLY, invalid, 10_000), pattern, label);
    assert.throws(() => nextRound(invalid, 0), pattern, label);
    assert.throws(() => reserveTable(SUPPLY, invalid), pattern, label);
  }
});

test("each function checks its arguments in their order, so the first bad one names the error", () => {
  const invalid = { ...schedule(), reservedBps: 9_500 };
  assert.throws(() => releasedAmountAt(-1n, invalid, Number.NaN), RangeError);
  assert.throws(() => releasedAmountAt(-1n, invalid, Number.NaN), /total supply must not be negative/);
  assert.throws(() => releasedAmountAt(1n, invalid, Number.NaN), refused("reserved-bps-out-of-range"));
  assert.throws(() => releasedAmountAt(1n, schedule(), Number.NaN), /now must be a finite number/);
  assert.throws(() => releasedBpsAt(invalid, Number.NaN), refused("reserved-bps-out-of-range"));
  assert.throws(() => nextRound(invalid, Number.NaN), refused("reserved-bps-out-of-range"));
  assert.throws(() => reservedAmount(-1n, invalid), /total supply must not be negative/);
  assert.throws(() => reserveTable(-1n, invalid), /total supply must not be negative/);
});

test("a hole in a sparse rounds array is a missing round, wherever it sits", () => {
  const whole = (opensAt: number, shareBps: number): ReleaseRound => ({ opensAt, shareBps });
  // A hole first, between two rounds and last. Each array is built index by index, so its holes are real holes.
  const holeFirst: ReleaseRound[] = [];
  holeFirst[1] = whole(1_000, 10_000);
  const holeBetween: ReleaseRound[] = [];
  holeBetween[0] = whole(1_000, 5_000);
  holeBetween[2] = whole(2_000, 5_000);
  const holeLast: ReleaseRound[] = [whole(1_000, 5_000), whole(2_000, 5_000)];
  holeLast.length = 3;
  const onlyHoles: ReleaseRound[] = [];
  onlyHoles.length = 2;
  const cases: ReadonlyArray<readonly [string, ReleaseRound[], string[]]> = [
    ["first", holeFirst, ["round-share-invalid"]],
    ["between", holeBetween, ["round-share-invalid"]],
    ["last", holeLast, ["round-share-invalid"]],
    ["only holes", onlyHoles, ["round-share-invalid", "round-share-invalid", "rounds-do-not-sum"]],
  ];
  for (const [label, rounds, expected] of cases) {
    const sparse: ReservedSupply = { reservedBps: 6_500, rounds };
    assert.equal(Object.keys(rounds).length < rounds.length, true, label + " is sparse");
    assert.deepEqual(codes(sparse), expected, label);
    assert.throws(() => assertReserved(sparse), missing, label);
    assert.throws(() => reservedAmount(SUPPLY, sparse), missing, label);
    assert.throws(() => releasedBpsAt(sparse, 5_000), missing, label);
    assert.throws(() => releasedAmountAt(SUPPLY, sparse, 5_000), missing, label);
    assert.throws(() => nextRound(sparse, 0), missing, label);
    assert.throws(() => reserveTable(SUPPLY, sparse), missing, label);
  }
  // The same rounds without the hole are a valid schedule.
  assert.deepEqual(codes({ reservedBps: 6_500, rounds: [whole(1_000, 5_000), whole(2_000, 5_000)] }), []);
});

test("a hole stays a missing round when Array.prototype supplies a value at its index", () => {
  // A plain read of a hole falls through to Array.prototype, and so does a for-of walk. On origin/main
  // this one-round schedule with nothing in it validated clean, then released the phantom round in full as well.
  const rounds: ReleaseRound[] = [];
  rounds.length = 1;
  const sparse: ReservedSupply = { reservedBps: 6_500, rounds };
  let validation: string[] = [];
  let release: unknown;
  Object.defineProperty(Array.prototype, 0, {
    value: { opensAt: 1_000, shareBps: 10_000 },
    configurable: true,
    enumerable: false,
    // Writable, so that a push onto any other empty array inside this window still creates an own element there.
    writable: true,
  });
  try {
    assert.equal(rounds[0]?.shareBps, 10_000, "the prototype answers for the hole");
    validation = codes(sparse);
    try {
      release = releasedAmountAt(SUPPLY, sparse, 5_000);
    } catch (error) {
      release = error;
    }
  } finally {
    delete (Array.prototype as unknown as Record<number, unknown>)[0];
  }
  assert.equal(Object.hasOwn(Array.prototype, 0), false, "the prototype is restored");
  assert.deepEqual(validation, ["round-share-invalid", "rounds-do-not-sum"]);
  assert.ok(release instanceof Error && MISSING.test(release.message), String(release));
});

test("more rounds than 10,000 bps can hold are refused before any round is read", () => {
  // Each round releases at least 1 bps of a 10,000 bps total, so 10,000 rounds is the most a valid schedule has.
  const rounds = (count: number): ReleaseRound[] =>
    Array.from({ length: count }, (_, i) => ({ opensAt: i + 1, shareBps: 1 }));

  const tooMany = { reservedBps: 6_500, rounds: rounds(10_001) };
  assert.deepEqual(codes(tooMany), ["rounds-too-many"]);
  assert.match(validateReserved(tooMany)[0]!.message, /^a reserve fits at most 10000 rounds of 1 bps or more, got 10001$/);
  assert.throws(() => reservedAmount(SUPPLY, tooMany), refused("rounds-too-many"));
  assert.throws(() => releasedAmountAt(SUPPLY, tooMany, 20_000), refused("rounds-too-many"));
  // An invalid reserve share is still named beside it.
  assert.deepEqual(codes({ reservedBps: 0, rounds: rounds(10_001) }), ["reserved-bps-out-of-range", "rounds-too-many"]);

  // The longest sparse array that a script can make is refused at once. On origin/main the walk visited every
  // one of its 2^32 - 1 holes and named each one.
  const empty = new Array<ReleaseRound>(2 ** 32 - 1);
  assert.equal(Object.keys(empty).length, 0);
  assert.deepEqual(codes({ reservedBps: 6_500, rounds: empty }), ["rounds-too-many"]);
  assert.throws(() => releasedAmountAt(SUPPLY, { reservedBps: 6_500, rounds: empty }, 0), refused("rounds-too-many"));

  // A launch config names the refusal as reserved-invalid.
  const config: LaunchConfig = {
    totalSupply: SUPPLY, onCurveBps: 3_000, targetLamports: 85_000_000_000n,
    protocolFeeBps: 0, creatorFeeBps: 0, referralFeeBps: 0,
    feeSchedule: { mode: "fixed", cliffBps: 0, floorBps: 0, periods: 0 },
    migration: "cpmm",
    reserved: tooMany,
  };
  assert.deepEqual(validateLaunchConfig(config).map((e) => [e.code, e.message]), [["reserved-invalid", "rounds-too-many"]]);
  assert.deepEqual(validateLaunchConfig({ ...config, reserved: { reservedBps: 6_500, rounds: rounds(10_000) } }), []);
});

test("exactly 10,000 rounds of 1 bps is valid and its table ends at exactly the reserve", () => {
  const most: ReservedSupply = {
    reservedBps: 6_667,
    rounds: Array.from({ length: 10_000 }, (_, i) => ({ opensAt: 1_000 * (i + 1), shareBps: 1 })),
  };
  assert.deepEqual(validateReserved(most), []);
  // A prime supply, so most rounds release a fraction of a unit and floor to the same cumulative amount.
  const supply = 1_000_003n;
  const reserve = reservedAmount(supply, most);
  assert.equal(reserve, 666_702n); // floor(1,000,003 * 6,667 / 10,000) = floor(666,702.0001)
  const rows = reserveTable(supply, most);
  assert.equal(rows.length, 10_000);
  assert.equal(rows[rows.length - 1]!.releasedAmount, reserve);
  assert.equal(rows[rows.length - 1]!.cumulativeBps, 10_000);
  // Each row is the floored release of its cumulative share, equal to releasedAmountAt at its opening.
  for (const i of [0, 1, 2, 999, 4_999, 7_776, 9_998, 9_999]) {
    const row = rows[i]!;
    assert.equal(row.round, i);
    assert.equal(row.cumulativeBps, i + 1);
    assert.equal(row.releasedAmount, (reserve * BigInt(i + 1)) / 10_000n, String(i));
    assert.equal(row.releasedAmount, releasedAmountAt(supply, most, row.opensAt), String(i));
    assert.equal(releasedAmountAt(supply, most, row.opensAt - 1), i === 0 ? 0n : rows[i - 1]!.releasedAmount, String(i));
  }
  // Cumulative release never goes down from row to row.
  assert.ok(rows.every((row, i) => i === 0 || row.releasedAmount >= rows[i - 1]!.releasedAmount));
  assert.equal(nextRound(most, 1_000 * 10_000 - 1)?.opensAt, 1_000 * 10_000);
  assert.equal(nextRound(most, 1_000 * 10_000), null);
});
