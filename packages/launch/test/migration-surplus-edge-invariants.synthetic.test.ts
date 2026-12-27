import assert from "node:assert/strict";
import { test } from "node:test";
import {
  planBalances, planMigration, splitSurplus, validateMigrationConfig,
  type MigrationConfig, type MigrationErrorCode, type MigrationInput,
} from "../src/migration.js";

const scale = 10_000n;
const policy: MigrationConfig = {
  venue: "cpmm", leftoverReceiver: "treasury", feeKeyOwner: "creator",
  surplusCreatorBps: 3_333, surplusProtocolBps: 6_667, lockBps: 7_501,
};

function inventory(excess: bigint): MigrationInput {
  // Keep single-unit differences above the safe integer limit.
  const thresholdLamports = (1n << 53n) + 1n;
  return {
    thresholdLamports, quoteReserveLamports: thresholdLamports + excess,
    poolBase: (1n << 60n) + 13n, leftoverBase: 29n,
  };
}

function assertInvalid(config: MigrationConfig, ...expected: MigrationErrorCode[]) {
  assert.deepEqual(validateMigrationConfig(config).map(error => error.code), expected);
  assert.throws(() => planMigration(inventory(0n), config), new RegExp("invalid migration config - " + expected[0] + ":"));
}

test("migration rejects inherited names and coerced receiver, owner and venue values", () => {
  for (const [field, code] of [
    ["leftoverReceiver", "leftover-receiver-unknown"],
    ["feeKeyOwner", "fee-key-owner-unknown"],
    ["venue", "venue-unknown"],
  ] as const) {
    const name = policy[field];
    for (const value of ["__proto__", "constructor", name.toUpperCase(), name + " ", [name], null, undefined]) {
      assertInvalid({ ...policy, [field]: value }, code);
    }
  }
});

test("lock limits and split ownership apply even at exact completion", () => {
  for (const lockBps of [-1, 0.5, 10_001, NaN, Infinity]) {
    assertInvalid({ ...policy, lockBps }, "lock-bps-out-of-range");
  }
  // Despite the error name, only the creator share must be positive.
  const split = { ...policy, feeKeyOwner: "split", surplusCreatorBps: 0, surplusProtocolBps: 10_000 } as const;
  assertInvalid(split, "fee-key-split-without-platform-share");
  assertInvalid({ ...split, lockBps: -1, surplusProtocolBps: 9_999 },
    "surplus-split-not-whole", "lock-bps-out-of-range", "fee-key-split-without-platform-share");
  assert.deepEqual(validateMigrationConfig({ ...split, surplusCreatorBps: 1, surplusProtocolBps: 9_999 }), []);
  for (const feeKeyOwner of ["creator", "platform"] as const) {
    assert.deepEqual(validateMigrationConfig({ ...split, feeKeyOwner }), []);
  }
});

test("surplus shares require whole in-range values and exactly 10000 bps", () => {
  for (const [surplusCreatorBps, surplusProtocolBps] of [[-1, 10_001], [10_001, -1], [0.5, 9_999.5]]) {
    const config = { ...policy, surplusCreatorBps, surplusProtocolBps };
    assertInvalid(config, "surplus-bps-out-of-range");
    assert.throws(() => splitSurplus(inventory(1n), config), /surplus shares must be whole/);
  }
  for (const field of ["surplusCreatorBps", "surplusProtocolBps"] as const) {
    for (const value of [-1, 10_001, NaN, String(policy[field]), BigInt(policy[field])]) {
      const config = { ...policy, [field]: value };
      assertInvalid(config, "surplus-split-not-whole", "surplus-bps-out-of-range");
      assert.throws(() => splitSurplus(inventory(1n), config), /surplus shares must be whole/);
    }
  }
  for (const surplusProtocolBps of [6_666, 6_668]) {
    const config = { ...policy, surplusProtocolBps };
    assertInvalid(config, "surplus-split-not-whole");
    assert.throws(() => splitSurplus(inventory(1n), config), /surplus split .*must be exactly 10000/);
  }
});

test("splitSurplus rejects malformed amounts, negative carry and short reserves", () => {
  const input = inventory(1n);
  for (const value of [-1n, 1, "1", null, NaN, Object(1n)]) {
    const amount = value as bigint;
    assert.throws(() => splitSurplus({ ...input, quoteReserveLamports: amount }, policy), /quote reserve must be/);
    assert.throws(() => splitSurplus({ ...input, thresholdLamports: amount }, policy), /threshold must be/);
    assert.throws(() => splitSurplus(input, policy, amount), /carry must be/);
  }
  assert.throws(() => splitSurplus(inventory(-1n), policy), /below the threshold/);
});

test("one-lamport and prime surpluses reconcile both shares after every split", () => {
  // Each increment is coprime to 10,000 so every remainder occurs.
  for (const amount of [1n, 97n, 9_973n]) {
    const input = inventory(amount);
    let carry = 0n;
    let creator = 0n;
    let protocol = 0n;
    for (let count = 1n; count <= scale; count++) {
      const at = count + " splits of " + amount;
      const split = splitSurplus(input, policy, carry);
      assert.equal(split.surplus, amount, at);
      assert.equal(split.creator + split.protocol, amount, at);
      assert.ok(split.creator >= 0n && split.protocol >= 0n, at);
      assert.equal(split.dust, split.protocol - amount * 6_667n / scale, at);

      creator += split.creator;
      protocol += split.protocol;
      carry = split.creatorCarry;
      // The protocol holds the unpaid fraction in ten-thousandths of a lamport.
      assert.ok(carry >= 0n && carry < scale, at);
      assert.equal(creator * scale + carry, count * amount * 3_333n, at);
      assert.equal(protocol * scale - carry, count * amount * 6_667n, at);
    }
    assert.equal(carry, 0n);
  }
});

test("prior creator debt survives zero surplus and settles without overdrawing", () => {
  let carry = 20_001n;
  for (const [surplus, creatorCarry, dust] of [[0n, 20_001n, 0n], [1n, 13_334n, 0n], [2n, 0n, -1n]]) {
    const input = inventory(surplus);
    const split = splitSurplus(input, policy, carry);
    assert.deepEqual(split, { surplus, creator: surplus, protocol: 0n, creatorCarry, dust });
    assert.equal(planBalances({ ...planMigration(input, policy), surplus: split }, input), true);
    carry = split.creatorCarry;
  }
});

test("every receiver and fee key preserves base inventory and quote", () => {
  const large = (1n << 54n) + 1n;
  const cases = [
    { venue: "cpmm", lockBps: 0, creatorBps: 3_333,
      expected: { surplus: 0n, creator: 0n, protocol: 0n, dust: 0n, creatorCarry: 0n } },
    { venue: "damm-v2", lockBps: 1, creatorBps: 1,
      expected: { surplus: 1n, creator: 0n, protocol: 1n, dust: 1n, creatorCarry: 1n } },
    { venue: "pumpswap", lockBps: 7_501, creatorBps: 3_333,
      expected: { surplus: 97n, creator: 32n, protocol: 65n, dust: 1n, creatorCarry: 3_301n } },
    { venue: "cpmm", lockBps: 10_000, creatorBps: 10_000,
      expected: { surplus: large, creator: large, protocol: 0n, dust: 0n, creatorCarry: 0n } },
  ] as const;
  for (const leftoverReceiver of ["creator", "treasury", "burn"] as const) {
    for (const feeKeyOwner of ["creator", "platform", "split"] as const) {
      for (const { venue, lockBps, creatorBps, expected } of cases) {
        const config = {
          venue, lockBps, leftoverReceiver, feeKeyOwner,
          surplusCreatorBps: creatorBps, surplusProtocolBps: 10_000 - creatorBps,
        };
        const input = inventory(expected.surplus);
        const at = [leftoverReceiver, feeKeyOwner, venue, expected.surplus].join("/");
        assert.deepEqual(validateMigrationConfig(config), [], at);
        const plan = planMigration(input, config);
        assert.deepEqual(plan, {
          venue, lock: { bps: lockBps, feeKeyOwner },
          poolQuoteLamports: input.thresholdLamports, poolBaseAmount: input.poolBase,
          leftover: { receiver: leftoverReceiver, amount: input.leftoverBase },
          surplus: expected,
        }, at);
        assert.equal(plan.poolBaseAmount + plan.leftover.amount, input.poolBase + input.leftoverBase, at);
        assert.equal(plan.poolQuoteLamports + plan.surplus.creator + plan.surplus.protocol, input.quoteReserveLamports, at);
        assert.equal(planBalances(plan, input), true, at);
      }
    }
  }
});

test("planBalances detects lost dust and transfers that preserve totals", () => {
  const input = inventory(97n);
  const plan = planMigration(input, policy);
  const { surplus, leftover } = plan;
  assert.equal(surplus.dust, 1n);
  assert.equal(planBalances(plan, input), true);
  const short = { ...surplus, protocol: surplus.protocol - surplus.dust };
  assert.equal(planBalances({ ...plan, surplus: short }, input), false);
  assert.equal(planBalances({ ...plan, surplus: { ...short, surplus: surplus.surplus - 1n } }, input), false);
  assert.equal(planBalances({ ...plan, poolBaseAmount: plan.poolBaseAmount - 1n }, input), false);
  assert.equal(planBalances({ ...plan, leftover: { ...leftover, amount: leftover.amount - 1n } }, input), false);
  assert.equal(planBalances({
    ...plan, poolBaseAmount: plan.poolBaseAmount + 1n, leftover: { ...leftover, amount: leftover.amount - 1n },
  }, input), false);
  assert.equal(planBalances({
    ...plan, poolQuoteLamports: plan.poolQuoteLamports - 1n,
    surplus: { ...surplus, surplus: surplus.surplus + 1n, protocol: surplus.protocol + 1n },
  }, input), false);
  assert.equal(planBalances({ ...plan, surplus: { ...surplus, creatorCarry: -1n } }, input), false);
});
