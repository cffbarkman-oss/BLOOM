// Synthetic validation only. Nothing is launched, signed, sent or charged.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import {
  BOUNDS, LAMPORTS_PER_SOL, assertLaunchConfig, validateLaunchConfig,
  type ConfigError, type LaunchConfig,
} from "../src/config.js";

const LARGEST = 18_446_744_073_709_551_615n;

const SUPPLY_TOO_LARGE: ConfigError = { code: "supply-invalid", message: "total supply must fit in a u64" };
const TARGET_TOO_LARGE: ConfigError = { code: "target-invalid", message: "target must fit in a u64" };
const SUPPLY_NOT_BIGINT: ConfigError = { code: "supply-invalid", message: "total supply must be a bigint in base units" };
const TARGET_NOT_BIGINT: ConfigError = { code: "target-invalid", message: "target must be a bigint in lamports" };
const SUPPLY_NOT_POSITIVE: ConfigError = { code: "supply-zero", message: "total supply must be positive" };
const TARGET_TOO_SMALL: ConfigError = { code: "target-too-small", message: "target must be at least 24000000000 lamports" };

const FIELDS = [["totalSupply", SUPPLY_TOO_LARGE], ["targetLamports", TARGET_TOO_LARGE]] as const;

function launch(overrides: Record<string, unknown> = {}): LaunchConfig {
  return {
    totalSupply: 1_000_000_000_000_000n, onCurveBps: 8_000, targetLamports: 85n * LAMPORTS_PER_SOL,
    protocolFeeBps: 0, creatorFeeBps: 0, referralFeeBps: 0,
    feeSchedule: { mode: "fixed", cliffBps: 0, floorBps: 0, periods: 0 },
    migration: "cpmm", ...overrides,
  } as LaunchConfig;
}

/** The list and the thrown text must both carry exactly these reasons in order. */
function check(overrides: Record<string, unknown>, ...expected: readonly ConfigError[]): void {
  const config = launch(overrides);
  const label = inspect(overrides);
  assert.deepEqual(validateLaunchConfig(config), expected, label);
  if (expected.length === 0) {
    assert.doesNotThrow(() => assertLaunchConfig(config), label);
    return;
  }
  const message = "invalid launch config - " + expected.map((e) => e.code + ": " + e.message).join("; ");
  assert.throws(() => assertLaunchConfig(config), { name: "Error", message }, label);
}

test("the largest u64 is accepted for supply, for target and for both together", () => {
  assert.equal(LARGEST, 2n ** 64n - 1n);
  for (const [field] of FIELDS) {
    check({ [field]: LARGEST - 1n });
    check({ [field]: LARGEST });
  }
  check({ totalSupply: LARGEST, targetLamports: LARGEST });
});

test("the first amounts above the largest u64 are each refused with one error", () => {
  for (const [field, tooLarge] of FIELDS) {
    for (const amount of [2n ** 64n, 2n ** 64n + 1n, 2n ** 128n]) check({ [field]: amount }, tooLarge);
  }
});

test("an amount that would wrap to a plausible one is refused, not truncated", () => {
  // Written into 8 bytes without a check, each of these reads back as an ordinary launch.
  for (const [field, tooLarge] of FIELDS) {
    const ordinary = launch()[field];
    for (const lap of [2n ** 64n, 2n ** 65n, 2n ** 128n]) {
      assert.equal(BigInt.asUintN(64, lap + ordinary), ordinary);
      check({ [field]: ordinary });
      check({ [field]: lap + ordinary }, tooLarge);
    }
  }
});

test("both amounts too large are both named, supply before target", () => {
  check({ totalSupply: 2n ** 64n, targetLamports: 2n ** 64n }, SUPPLY_TOO_LARGE, TARGET_TOO_LARGE);
  check({ totalSupply: 2n ** 128n, targetLamports: 2n ** 64n + 1n }, SUPPLY_TOO_LARGE, TARGET_TOO_LARGE);
});

test("at nine decimals 18 billion tokens fit but 100 billion tokens do not", () => {
  const token = 10n ** 9n;
  check({ totalSupply: 18_000_000_000n * token });
  check({ totalSupply: 100_000_000_000n * token }, SUPPLY_TOO_LARGE);
  // The last whole token that fits, then the first that does not fit.
  check({ totalSupply: 18_446_744_073n * token });
  check({ totalSupply: 18_446_744_074n * token }, SUPPLY_TOO_LARGE);
  // The limit is on base units, not on tokens: at six decimals 100 billion fit.
  check({ totalSupply: 100_000_000_000n * 10n ** 6n });
});

test("zero and negative amounts keep their own reasons at every size", () => {
  for (const amount of [0n, -1n, -LARGEST, -(2n ** 64n), -(2n ** 128n)]) {
    check({ totalSupply: amount }, SUPPLY_NOT_POSITIVE);
    check({ targetLamports: amount }, TARGET_TOO_SMALL);
  }
  check({ targetLamports: BOUNDS.minTargetLamports - 1n }, TARGET_TOO_SMALL);
  check({ targetLamports: BOUNDS.minTargetLamports });
});

test("a value that is not a bigint is named by its type, however large it is", () => {
  const values = [2 ** 64, 2 ** 65, Number.MAX_VALUE, Infinity, NaN, 0, -1, "18446744073709551616", "1", true, null, undefined,
    {}, [2n ** 64n], Object(2n ** 64n)];
  for (const value of values) {
    check({ totalSupply: value }, SUPPLY_NOT_BIGINT);
    check({ targetLamports: value }, TARGET_NOT_BIGINT);
  }
});

test("an oversized amount neither hides another reason nor is hidden by one of them", () => {
  check({ totalSupply: 2n ** 64n, targetLamports: 0n }, SUPPLY_TOO_LARGE, TARGET_TOO_SMALL);
  check({ totalSupply: 0n, targetLamports: 2n ** 64n }, SUPPLY_NOT_POSITIVE, TARGET_TOO_LARGE);
  check({ totalSupply: "1", targetLamports: 2n ** 64n }, SUPPLY_NOT_BIGINT, TARGET_TOO_LARGE);
  const everything = launch({
    totalSupply: 2n ** 64n, onCurveBps: 9_001, targetLamports: 2n ** 64n, protocolFeeBps: 501,
    feeSchedule: { mode: "linear", cliffBps: 1, floorBps: 2, periods: 0 }, migration: "elsewhere",
    reserved: { reservedBps: 1_000, rounds: [{ opensAt: 1, shareBps: 10_000 }] },
  });
  assert.deepEqual(validateLaunchConfig(everything).map((e) => e.code), [
    "supply-invalid", "on-curve-out-of-range", "target-invalid", "fee-bps-sum-too-high",
    "schedule-floor-above-cliff", "schedule-periods-invalid", "migration-venue-unknown", "reserved-overflows-supply",
  ]);
});

test("the published bounds and the fee checks are the same for a launch at the limit", () => {
  assert.deepEqual(BOUNDS, {
    minOnCurveBps: 1_000, maxOnCurveBps: 9_000, minTargetLamports: 24_000_000_000n, maxTotalFeeBps: 1_000, maxFeeBps: 500,
  });
  const limit = { totalSupply: LARGEST, targetLamports: LARGEST };
  const rates = (protocolFeeBps: number, creatorFeeBps: number, referralFeeBps: number) =>
    ({ protocolFeeBps, creatorFeeBps, referralFeeBps });
  // A launch at 0% and a launch at the full 1,000 bps ceiling are both valid. One basis point more is not.
  check({ ...limit, ...rates(0, 0, 0) });
  check({ ...limit, ...rates(0, 500, 500) });
  for (const refused of [rates(1, 500, 500), rates(0, 501, 0), rates(-1, 0, 0), rates(0.5, 0, 0)]) {
    const reasons = validateLaunchConfig(launch(refused));
    assert.equal(reasons.length, 1, inspect(refused));
    assert.match(reasons[0]!.code, /^fee-bps-/, inspect(refused));
    check({ ...limit, ...refused }, ...reasons);
  }
});
