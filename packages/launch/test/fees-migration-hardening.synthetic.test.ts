// Synthetic only. Wrong rates and amounts must be refused by the launch fee and migration maths.
// Rates above 0% exercise the rounding rules; they do not propose a Bark fee.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BOUNDS, type LaunchConfig } from "../src/config.js";
import { assertSplitBalances, candidateNotionalSplit, splitFee, totalPlatformFeeBps, type FeeSplit } from "../src/fees.js";
import {
  planBalances, planMigration, splitSurplus, validateMigrationConfig,
  type MigrationConfig, type MigrationInput, type MigrationPlan,
} from "../src/migration.js";

process.env.BARK_FRONTIER_PROFILE = "test";

const maxU64 = 18_446_744_073_709_551_615n;
const legs = ["protocol", "creator", "referral"] as const;
type Rates = readonly [protocol: unknown, creator: unknown, referral: unknown];

function launch([protocolFeeBps, creatorFeeBps, referralFeeBps]: Rates): LaunchConfig {
  return {
    totalSupply: 1_000_000n, onCurveBps: 5_000, targetLamports: 25_000_000_000n, migration: "cpmm",
    protocolFeeBps, creatorFeeBps, referralFeeBps,
    feeSchedule: { mode: "fixed", cliffBps: 0, floorBps: 0, periods: 0 },
  } as LaunchConfig;
}

const label = (value: unknown) => typeof value + " " + String(value);

// Not a whole number at all, whatever leg it is stated for.
const notWhole: readonly unknown[] = [NaN, Infinity, -Infinity, 0.5, -0.5, 9_999.5, "30", "", " ", "00", "0x0", "-1",
  true, false, null, undefined, [30], {}, Object(30), Object(30n)];
// Whole numbers that are not a share of anything.
const outside: readonly unknown[] = [-1, -10_000, 10_001, Number.MAX_SAFE_INTEGER, 1e21, -1n, 10_001n, maxU64];

test("splitFee refuses every wrong rate on every leg and fee, a fee of zero included", () => {
  let refused = 0;
  for (const base of [[0, 30, 10], [1, 30, 10], [95, 30, 10]] as const) {
    for (const [index, leg] of legs.entries()) {
      for (const [values, reason] of [[notWhole, " fee rate must be a whole number of basis points$"],
        [outside, " fee rate is -?\\d+ bps, outside 0\\.\\.10000: the fee shares do not fit in the fee$"]] as const) {
        for (const value of values) {
          const config = launch(base.map((rate, at) => at === index ? value : rate) as unknown as Rates);
          const expected = { name: "RangeError", message: new RegExp("^" + leg + reason) };
          for (const fee of [0n, 1n, 10_000n, maxU64]) {
            assert.throws(() => splitFee(fee, config), expected, leg + " " + label(value) + " on " + fee.toString());
            refused++;
          }
          assert.throws(() => totalPlatformFeeBps(config), expected, leg + " " + label(value));
        }
      }
    }
  }
  assert.equal(refused, 3 * 3 * (20 + 8) * 4);
});

test("a negative creator rate cannot move the creator's money into the protocol amount", () => {
  // Before, this split paid the protocol 1,500 and the creator -500 out of a fee of 1,000, and it balanced.
  assert.throws(() => splitFee(1_000n, launch([100, -5_000, 0])), /^RangeError: creator fee rate is -5000 bps/);
  // Two rates of opposite sign cancel in a plain sum, so neither may hide the other.
  assert.throws(() => totalPlatformFeeBps(launch([-95, 95, 0])), /^RangeError: protocol fee rate is -95 bps/);
  assert.throws(() => splitFee(1_000n, launch([95, -10, 10])), /^RangeError: creator fee rate is -10 bps/);
});

test("rates that total more than the whole fee are refused at any protocol rate", () => {
  // Before, [1, 9999, 10000] paid the protocol -999 out of a fee of 1,000.
  for (const [rates, total] of [
    [[1, 9_999, 10_000], 20_000], [[5_000, 5_000, 1], 10_001], [[1, 9_999, 1], 10_001], [[10_000, 1, 0], 10_001],
    [[0, 9_999, 2], 10_001], [[0, 5_001, 5_000], 10_001], [[10_000, 10_000, 10_000], 30_000],
  ] as const) {
    const expected = { name: "RangeError", message: "fee rates total " + total + " bps, above 10000: the fee shares do not fit in the fee" };
    for (const fee of [0n, 1n, 10_000n, maxU64]) assert.throws(() => splitFee(fee, launch(rates)), expected, rates.join("/"));
    assert.throws(() => totalPlatformFeeBps(launch(rates)), expected, rates.join("/"));
  }
});

test("a fee that is not a bigint of zero or more is refused", () => {
  for (const rates of [[0, 30, 10], [95, 30, 10]] as const) {
    for (const fee of [1_000, 0, NaN, Infinity, 0.5, "1000", "", true, null, undefined, [1_000n], Object(1_000n), { valueOf: () => 1_000n }]) {
      assert.throws(() => splitFee(fee as bigint, launch(rates)), { name: "TypeError", message: "fee must be a bigint in lamports" }, label(fee));
    }
    for (const fee of [-1n, -10_000n, -maxU64]) {
      assert.throws(() => splitFee(fee, launch(rates)), /^Error: fee cannot be negative$/);
    }
  }
  assert.throws(() => splitFee(1n, null as unknown as LaunchConfig), TypeError);
});

test("boundary fees and rates split to the lamport", () => {
  // [fee, rates, charged, protocol, creator, referral, dust]. Worked apart from splitFee.
  const cases: ReadonlyArray<readonly [bigint, Rates, bigint, bigint, bigint, bigint, bigint]> = [
    [0n, [95, 30, 10], 0n, 0n, 0n, 0n, 0n],
    [1n, [95, 30, 10], 1n, 1n, 0n, 0n, 1n],
    [1n, [0, 30, 10], 0n, 0n, 0n, 0n, 0n],
    // An odd lamport: the protocol takes it above 0%, and it is not charged at 0%.
    [7n, [1, 4_999, 5_000], 7n, 1n, 3n, 3n, 1n],
    [7n, [0, 5_000, 5_000], 6n, 0n, 3n, 3n, 0n],
    // One leg at the maximum of 10,000 bps takes everything and leaves no dust.
    [9_999n, [10_000, 0, 0], 9_999n, 9_999n, 0n, 0n, 0n],
    [9_999n, [0, 10_000, 0], 9_999n, 0n, 9_999n, 0n, 0n],
    [1n, [0, 0, 10_000], 1n, 0n, 0n, 1n, 0n],
    [10_001n, [3_334, 3_333, 3_333], 10_001n, 3_335n, 3_333n, 3_333n, 1n],
    [maxU64, [1, 4_999, 5_000], maxU64, 1_844_674_407_370_956n, 9_221_527_362_447_404_852n, 9_223_372_036_854_775_807n, 1n],
    [maxU64, [0, 4_999, 5_000], 18_444_899_399_302_180_659n, 0n, 9_221_527_362_447_404_852n, 9_223_372_036_854_775_807n, 0n],
    [maxU64, [0, 10_000, 0], maxU64, 0n, maxU64, 0n, 0n],
  ];
  for (const [fee, rates, gross, protocol, creator, referral, dust] of cases) {
    const split = splitFee(fee, launch(rates));
    assert.deepEqual(split, { gross, protocol, creator, referral, dust }, fee.toString() + " at " + rates.join("/"));
    assertSplitBalances(split);
  }
});

test("every whole-rate combination conserves the fee, floors each share and never charges more", () => {
  const steps = [0, 1, 4_999, 5_000, 9_999, 10_000];
  const scale = 10_000n;
  // A share is the floor of fee * rate / 10,000 exactly when this holds.
  const isFloor = (share: bigint, fee: bigint, rate: number) =>
    share * scale <= fee * BigInt(rate) && fee * BigInt(rate) < (share + 1n) * scale;
  const seen = { paid: 0, zero: 0 };
  for (const protocol of steps) for (const creator of steps) for (const referral of steps) {
    const total = protocol + creator + referral;
    if (total > 10_000) continue;
    const config = launch([protocol, creator, referral]);
    assert.equal(totalPlatformFeeBps(config), total);
    for (const fee of [0n, 1n, 2n, 3n, 9_999n, 10_000n, 10_001n, 1_000_000_007n, maxU64 - 1n, maxU64]) {
      const split = splitFee(fee, config);
      const at = fee.toString() + " at " + [protocol, creator, referral].join("/");
      assert.ok(isFloor(split.creator, fee, creator) && isFloor(split.referral, fee, referral), at);
      assert.equal(split.gross, split.protocol + split.creator + split.referral, at);
      assert.ok(split.dust >= 0n && split.dust <= split.protocol, at);
      if (protocol === 0) {
        assert.deepEqual([split.protocol, split.dust], [0n, 0n], at);
        assert.ok(split.gross <= fee, at);
        seen.zero++;
      } else {
        assert.equal(split.gross, fee, at);
        assert.ok(isFloor(split.protocol - split.dust, fee, protocol), at);
        seen.paid++;
      }
      assertSplitBalances(split);
    }
  }
  // 22 of the 65 allowed combinations have a 0% protocol rate; each is split on ten fees.
  assert.deepEqual(seen, { paid: 430, zero: 220 });
});

test("exact rates in the other accepted forms give the same split", () => {
  const plain = splitFee(1_000n, launch([95, 30, 10]));
  assert.deepEqual(plain, { gross: 1_000n, protocol: 996n, creator: 3n, referral: 1n, dust: 987n });
  assert.deepEqual(splitFee(1_000n, launch([95n, 30n, 10n])), plain);
  // The displayed cost reads the same forms, as one number: no bigint, joined text or negative zero.
  assert.equal(totalPlatformFeeBps(launch([95n, 30n, 10n])), 135);
  assert.equal(totalPlatformFeeBps(launch([-0, -0, -0])), 0);
  for (const zero of [0, -0, 0n, "0"]) {
    assert.deepEqual(splitFee(1_000n, launch([zero, 30, 10])), { gross: 4n, protocol: 0n, creator: 3n, referral: 1n, dust: 0n }, label(zero));
    assert.equal(totalPlatformFeeBps(launch([zero, 30, 10])), 40, label(zero));
  }
  // The text form stands for a 0% protocol rate only.
  assert.throws(() => splitFee(1_000n, launch([95, "0", 10])), /creator fee rate must be a whole number/);
  assert.throws(() => splitFee(1_000n, launch([95, 30, "0"])), /referral fee rate must be a whole number/);
});

test("each rate is read once, so the checked rate is the charged rate", () => {
  const reads: string[] = [];
  const changing = (name: string, first: number) => ({
    enumerable: true,
    get: () => { reads.push(name); return reads.filter(read => read === name).length === 1 ? first : -5_000; },
  });
  const config = Object.defineProperties({}, {
    protocolFeeBps: changing("protocol", 95), creatorFeeBps: changing("creator", 30), referralFeeBps: changing("referral", 10),
  }) as LaunchConfig;
  assert.deepEqual(splitFee(1_000n, config), { gross: 1_000n, protocol: 996n, creator: 3n, referral: 1n, dust: 987n });
  assert.deepEqual(reads, ["protocol", "creator", "referral"]);
});

test("the owner decision fence still comes before every new check", () => {
  const wrong = launch([NaN, -1, "30"]);
  try {
    for (const profile of ["devnet", "localnet", "production", ""]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.throws(() => splitFee("5" as unknown as bigint, wrong), { question: "Q03", site: "launch.splitFee" });
      assert.throws(() => candidateNotionalSplit({ tradeNotional: -1n }, wrong), { question: "Q03", site: "launch.candidateNotionalSplit" });
    }
  } finally {
    process.env.BARK_FRONTIER_PROFILE = "test";
  }
});

test("candidateNotionalSplit refuses wrong notionals and rates and conserves at its limits", () => {
  for (const tradeNotional of [-1n, -maxU64, 1_000, NaN, "1000", null, undefined, Object(1_000n)]) {
    assert.throws(() => candidateNotionalSplit({ tradeNotional: tradeNotional as bigint }, launch([0, 30, 10])),
      /^RangeError: invalid trade notional$/, label(tradeNotional));
  }
  for (const [index, leg] of legs.entries()) {
    // Text and bigint rates are refused here as well: this rule checks the whole launch policy first.
    for (const value of [...notWhole, ...outside, 30n, "0", BOUNDS.maxFeeBps + 1]) {
      const rates = [0, 0, 0].map((rate, at) => at === index ? value : rate) as unknown as Rates;
      assert.throws(() => candidateNotionalSplit({ tradeNotional: 0n }, launch(rates)), /invalid launch config - fee-bps-/, leg + " " + label(value));
    }
  }
  // [notional, rates, charged, protocol, creator, referral, residual]. Worked apart from the source.
  for (const [tradeNotional, rates, gross, protocol, creator, referral, disclosedResidual] of [
    [0n, [500, 250, 250], 0n, 0n, 0n, 0n, 0n],
    [1n, [500, 250, 250], 0n, 0n, 0n, 0n, 0n],
    // 39 * 10% = 3.9 charges 3: floors 1 (1.95), 0 (0.975) and 0 (0.975), and a residual of 2.
    [39n, [500, 250, 250], 3n, 3n, 0n, 0n, 2n],
    [39n, [0, 500, 500], 2n, 0n, 1n, 1n, 0n],
    [10_000n, [500, 500, 0], 1_000n, 500n, 500n, 0n, 0n],
  ] as const) {
    const split = candidateNotionalSplit({ tradeNotional }, launch(rates));
    assert.deepEqual(split, { gross, protocol, creator, referral, disclosedResidual }, tradeNotional.toString() + " at " + rates.join("/"));
    assertSplitBalances(split);
  }
});

test("assertSplitBalances refuses negative and wrong-typed amounts even when they sum to the gross", () => {
  for (const [split, field] of [
    [{ gross: 10n, protocol: 20n, creator: -10n, referral: 0n }, "creator"],
    [{ gross: 10n, protocol: -10n, creator: 20n, referral: 0n }, "protocol"],
    [{ gross: 10n, protocol: 5n, creator: 10n, referral: -5n }, "referral"],
    [{ gross: -10n, protocol: 0n, creator: 0n, referral: 0n }, "gross"],
    [{ gross: 3, protocol: 1, creator: 1, referral: 1 }, "gross"],
    [{ gross: 3n, protocol: 3, creator: 0n, referral: 0n }, "protocol"],
    [{ gross: 0n, protocol: 0n, creator: NaN, referral: 0n }, "creator"],
    [{ gross: 0n, protocol: 0n, creator: 0n }, "referral"],
    [{ gross: "123", protocol: "1", creator: "2", referral: "3" }, "gross"],
  ] as const) {
    assert.throws(() => assertSplitBalances(split as unknown as FeeSplit),
      { name: "RangeError", message: "fee split " + field + " must be a non-negative bigint" });
  }
  for (const split of [
    { gross: 0n, protocol: 0n, creator: 0n, referral: 0n }, { gross: 1n, protocol: 0n, creator: 0n, referral: 1n },
    { gross: maxU64, protocol: maxU64 - 3n, creator: 1n, referral: 2n },
  ]) {
    assertSplitBalances(split);
    assert.throws(() => assertSplitBalances({ ...split, gross: split.gross + 1n }), /^Error: fee split does not balance: /);
    assert.throws(() => assertSplitBalances({ ...split, creator: split.creator + 1n }), /^Error: fee split does not balance: /);
  }
});

const policy: MigrationConfig = {
  venue: "cpmm", surplusCreatorBps: 5_000, surplusProtocolBps: 5_000,
  leftoverReceiver: "treasury", lockBps: 10_000, feeKeyOwner: "creator",
};
const amounts: MigrationInput = { quoteReserveLamports: 110n, thresholdLamports: 10n, leftoverBase: 2n, poolBase: 3n };
const codes = (config: unknown) => validateMigrationConfig(config as MigrationConfig).map(error => error.code);
// Migration policies are stated in plain numbers only: a bigint or a text rate is refused as well.
const wrongShares = [...notWhole, ...outside, "0", 5_000n];

test("a migration policy with a wrong share is named and cannot be split or planned", () => {
  for (const value of wrongShares) {
    const lock = { ...policy, lockBps: value } as MigrationConfig;
    assert.deepEqual(codes(lock), ["lock-bps-out-of-range"], label(value));
    assert.throws(() => planMigration(amounts, lock), /^Error: invalid migration config - lock-bps-out-of-range: /, label(value));
    for (const field of ["surplusCreatorBps", "surplusProtocolBps"] as const) {
      const config = { ...policy, [field]: value } as MigrationConfig;
      assert.deepEqual(codes(config), ["surplus-split-not-whole", "surplus-bps-out-of-range"], field + " " + label(value));
      assert.throws(() => splitSurplus(amounts, config), /^Error: surplus shares must be whole numbers of basis points within 0\.\.10000$/, field + " " + label(value));
      assert.throws(() => planMigration(amounts, config), /surplus-bps-out-of-range/, field + " " + label(value));
    }
  }
  // These pairs sum to exactly 10,000, so the sum alone would accept them.
  for (const [surplusCreatorBps, surplusProtocolBps] of [[-1, 10_001], [10_001, -1], [0.5, 9_999.5]] as const) {
    const config = { ...policy, surplusCreatorBps, surplusProtocolBps };
    assert.deepEqual(codes(config), ["surplus-bps-out-of-range"]);
    assert.throws(() => splitSurplus(amounts, config), /surplus shares must be whole numbers/);
  }
});

test("a missing or empty migration policy is named field by field instead of crashing the validator", () => {
  const every = ["surplus-split-not-whole", "surplus-bps-out-of-range", "lock-bps-out-of-range", "venue-unknown",
    "leftover-receiver-unknown", "fee-key-owner-unknown"];
  for (const config of [null, undefined, {}, [], "cpmm", 0, NaN]) {
    assert.deepEqual(codes(config), every, label(config));
    assert.throws(() => planMigration(amounts, config as MigrationConfig), /^Error: invalid migration config - surplus-split-not-whole: /, label(config));
  }
  for (const config of [null, undefined]) {
    assert.throws(() => splitSurplus(amounts, config as unknown as MigrationConfig), TypeError);
  }
});

test("splitSurplus refuses shares that leave surplus unowned or pay it twice, on any surplus", () => {
  // Before, 5000 + 3000 gave the unowned 20% to the protocol and reported it as rounding dust.
  for (const [surplusCreatorBps, surplusProtocolBps] of [
    [5_000, 3_000], [0, 0], [10_000, 10_000], [4_999, 5_000], [5_001, 5_000], [0, 9_999], [10_000, 1],
  ] as const) {
    const config = { ...policy, surplusCreatorBps, surplusProtocolBps };
    const reason = "surplus split is " + (surplusCreatorBps + surplusProtocolBps) + " bps; it must be exactly 10000 so no surplus is unowned";
    assert.deepEqual(codes(config), ["surplus-split-not-whole"]);
    for (const quoteReserveLamports of [10n, 11n, 110n, maxU64]) {
      assert.throws(() => splitSurplus({ ...amounts, quoteReserveLamports }, config), { name: "Error", message: reason });
      assert.throws(() => planMigration({ ...amounts, quoteReserveLamports }, config), { message: "invalid migration config - surplus-split-not-whole: " + reason });
    }
  }
});

test("wrong lamport and base amounts are refused before any of them is planned", () => {
  const wrong = [-1n, -maxU64, 0, 5, 5.5, NaN, Infinity, -Infinity, "5", "", true, null, undefined, Object(5n)];
  for (const [field, name] of [["quoteReserveLamports", "quote reserve"], ["thresholdLamports", "threshold"],
    ["leftoverBase", "leftover"], ["poolBase", "pool inventory"]] as const) {
    for (const value of wrong) {
      const input = { ...amounts, [field]: value } as MigrationInput;
      const expected = { name: "Error", message: name + " must be a non-negative bigint" };
      assert.throws(() => planMigration(input, policy), expected, field + " " + label(value));
      if (field === "quoteReserveLamports" || field === "thresholdLamports") {
        assert.throws(() => splitSurplus(input, policy), expected, field + " " + label(value));
      }
    }
  }
  // An undefined carry is an absent argument and means none; any other wrong value is refused.
  for (const carry of wrong.filter(value => value !== undefined)) {
    assert.throws(() => splitSurplus(amounts, policy, carry as bigint), /^Error: a carry must be a non-negative bigint$/, label(carry));
  }
  assert.throws(() => splitSurplus({ ...amounts, quoteReserveLamports: 9n }, policy), /quote reserve 9 is below the threshold 10/);
  assert.throws(() => planMigration({ ...amounts, quoteReserveLamports: 9n }, policy), /quote reserve 9 is below the threshold 10/);
});

test("boundary surpluses split to the lamport and keep the creator's fraction owed", () => {
  // [surplus, creator bps, carry in, creator, protocol, dust, carry out]. Worked apart from splitSurplus.
  for (const [surplus, surplusCreatorBps, carry, creator, protocol, dust, creatorCarry] of [
    [0n, 5_000, 0n, 0n, 0n, 0n, 0n],
    [1n, 5_000, 0n, 0n, 1n, 1n, 5_000n],
    [1n, 5_000, 5_000n, 1n, 0n, 0n, 0n],
    [3n, 3_333, 0n, 0n, 3n, 1n, 9_999n],
    [7n, 9_999, 0n, 6n, 1n, 1n, 9_993n],
    [1n, 10_000, 0n, 1n, 0n, 0n, 0n],
    [1n, 0, 0n, 0n, 1n, 0n, 0n],
    [maxU64, 3_333, 0n, 6_148_299_799_767_393_553n, 12_298_444_273_942_158_062n, 1n, 2_795n],
    [maxU64, 10_000, 0n, maxU64, 0n, 0n, 0n],
  ] as const) {
    const config = { ...policy, surplusCreatorBps, surplusProtocolBps: 10_000 - surplusCreatorBps };
    const at = surplus.toString() + " at " + String(surplusCreatorBps);
    const split = splitSurplus({ quoteReserveLamports: 10n + surplus, thresholdLamports: 10n }, config, carry);
    assert.deepEqual(split, { surplus, creator, protocol, dust, creatorCarry }, at);
    assert.equal(split.creator + split.protocol, surplus, at);
    if (carry === 0n) {
      const input = { ...amounts, quoteReserveLamports: 10n + surplus };
      const plan = planMigration(input, config);
      assert.deepEqual(plan.surplus, split, at);
      assert.equal(planBalances(plan, input), true, at);
    }
  }
});

test("planBalances refuses a plan whose sums close over a negative, moved or wrong-typed amount", () => {
  const plan = planMigration(amounts, policy);
  assert.deepEqual(plan.surplus, { surplus: 100n, creator: 50n, protocol: 50n, dust: 0n, creatorCarry: 0n });
  assert.equal(planBalances(plan, amounts), true);
  const surplus = (overrides: object) => ({ ...plan, surplus: { ...plan.surplus, ...overrides } });
  const broken: Record<string, object> = {
    // Before, the first eight of these balanced.
    "pool funded above the reserve": { ...surplus({ surplus: -5n, creator: -5n, protocol: 0n }), poolQuoteLamports: 115n },
    "creator charged for the protocol": surplus({ creator: -50n, protocol: 150n }),
    "protocol charged for the creator": surplus({ creator: 150n, protocol: -50n }),
    "threshold paid out as surplus": { ...surplus({ surplus: 110n, creator: 60n, protocol: 50n }), poolQuoteLamports: 0n },
    "surplus kept in the pool": { ...surplus({ surplus: 99n, creator: 49n, protocol: 50n }), poolQuoteLamports: 11n },
    "negative creator debt": surplus({ creatorCarry: -1n }),
    "unstated creator debt": surplus({ creatorCarry: undefined }),
    "number creator debt": surplus({ creatorCarry: 0 }),
    "surplus share short by one": surplus({ creator: 49n }),
    "pool inventory over by one": { ...plan, poolBaseAmount: 4n },
    "leftover short by one": { ...plan, leftover: { ...plan.leftover, amount: 1n } },
  };
  for (const [name, wrong] of Object.entries(broken)) {
    assert.equal(planBalances(wrong as MigrationPlan, amounts), false, name);
  }
  // The same wrong amount in the plan and the input agrees with itself and still accounts for nothing.
  const planned = { quote: { ...plan, poolQuoteLamports: -10n }, leftover: { ...plan, leftover: { ...plan.leftover, amount: -2n } }, pool: { ...plan, poolBaseAmount: -3n } };
  assert.equal(planBalances(planned.quote, { ...amounts, thresholdLamports: -10n, quoteReserveLamports: 90n }), false);
  assert.equal(planBalances(planned.leftover, { ...amounts, leftoverBase: -2n }), false);
  assert.equal(planBalances(planned.pool, { ...amounts, poolBase: -3n }), false);
  // A plan and an input made only of plain numbers used to balance.
  const numbers = { ...plan, poolQuoteLamports: 10, poolBaseAmount: 3, leftover: { amount: 2, receiver: "treasury" },
    surplus: { surplus: 100, creator: 50, protocol: 50, dust: 0, creatorCarry: 0 } } as unknown as MigrationPlan;
  const numberInput = { quoteReserveLamports: 110, thresholdLamports: 10, leftoverBase: 2, poolBase: 3 } as unknown as MigrationInput;
  assert.equal(planBalances(numbers, numberInput), false);
  // Each input amount must match as a bigint too.
  for (const field of ["quoteReserveLamports", "thresholdLamports", "leftoverBase", "poolBase"] as const) {
    for (const value of [Number(amounts[field]), amounts[field] + 1n, NaN, undefined]) {
      assert.equal(planBalances(plan, { ...amounts, [field]: value } as MigrationInput), false, field + " " + label(value));
    }
  }
});

test("a plan that repays an earlier creator fraction still balances with a negative dust figure", () => {
  const config: MigrationConfig = { ...policy, surplusCreatorBps: 3_750, surplusProtocolBps: 6_250 };
  const input = { ...amounts, quoteReserveLamports: 18n };
  const surplus = splitSurplus(input, config, 13_750n);
  // 13,750 owed plus 8 * 3,750 is 43,750: the creator gets 4 and 3,750 stays owed.
  assert.deepEqual(surplus, { surplus: 8n, creator: 4n, protocol: 4n, dust: -1n, creatorCarry: 3_750n });
  assert.equal(planBalances({ ...planMigration(input, config), surplus }, input), true);
});
