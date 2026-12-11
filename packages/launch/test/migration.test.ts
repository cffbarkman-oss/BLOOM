import assert from "node:assert/strict";
import { test } from "node:test";
import {
  planBalances,
  planMigration,
  splitSurplus,
  validateMigrationConfig,
  type MigrationConfig,
} from "../src/migration.js";

function config(overrides: Partial<MigrationConfig> = {}): MigrationConfig {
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

test("an exact-threshold completion has no surplus", () => {
  const split = splitSurplus({ quoteReserveLamports: 85_000_000_000n, thresholdLamports: 85_000_000_000n, leftoverBase: 0n }, config());
  assert.equal(split.surplus, 0n);
  assert.equal(split.creator, 0n);
  assert.equal(split.protocol, 0n);
});

test("an overshooting swap produces surplus that is fully split", () => {
  const split = splitSurplus(
    { quoteReserveLamports: 86_000_000_000n, thresholdLamports: 85_000_000_000n, leftoverBase: 0n },
    config(),
  );
  assert.equal(split.surplus, 1_000_000_000n);
  assert.equal(split.creator, 500_000_000n);
  assert.equal(split.protocol, 500_000_000n);
});

test("unowned surplus is refused at validation time, not at migration", () => {
  const bad = config({ surplusCreatorBps: 4_000, surplusProtocolBps: 5_000 });
  assert.ok(validateMigrationConfig(bad).some((e) => e.code === "surplus-split-not-whole"));
});

test("dust is assigned to the protocol so the split always balances", () => {
  const split = splitSurplus(
    { quoteReserveLamports: 1_000_000_007n, thresholdLamports: 1_000_000_000n, leftoverBase: 0n },
    config({ surplusCreatorBps: 3_333, surplusProtocolBps: 6_667 }),
  );
  assert.equal(split.creator + split.protocol, split.surplus);
  assert.equal(split.dust, split.surplus - split.creator - (split.surplus * 6_667n) / 10_000n);
});

test("a reserve below the threshold is a caller error, not a zero surplus", () => {
  assert.throws(
    () => splitSurplus({ quoteReserveLamports: 1n, thresholdLamports: 2n, leftoverBase: 0n }, config()),
    /below the threshold/,
  );
});

test("the plan accounts for every lamport and base unit", () => {
  const input = { quoteReserveLamports: 85_500_000_000n, thresholdLamports: 85_000_000_000n, leftoverBase: 123_456n };
  const plan = planMigration(input, config());
  assert.equal(planBalances(plan, input), true);
  assert.equal(plan.poolQuoteLamports, 85_000_000_000n);
  assert.equal(plan.leftover.amount, 123_456n);
  assert.equal(plan.leftover.receiver, "treasury");
  assert.equal(plan.lock.bps, 10_000);
});

test("a lock share outside 0..10000 is rejected", () => {
  assert.ok(validateMigrationConfig(config({ lockBps: 10_001 })).some((e) => e.code === "lock-bps-out-of-range"));
  assert.ok(validateMigrationConfig(config({ lockBps: -1 })).some((e) => e.code === "lock-bps-out-of-range"));
});

test("a split fee key requires both owners to have a share", () => {
  const bad = config({ feeKeyOwner: "split", surplusCreatorBps: 0, surplusProtocolBps: 10_000 });
  assert.ok(validateMigrationConfig(bad).some((e) => e.code === "fee-key-split-without-platform-share"));
});

test("an invalid config refuses to produce a plan at all", () => {
  assert.throws(
    () => planMigration({ quoteReserveLamports: 2n, thresholdLamports: 1n, leftoverBase: 0n }, config({ lockBps: 20_000 })),
    /invalid migration config/,
  );
});

test("AUD-099 counts pool inventory and receiver inventory independently", () => {
  const input = { quoteReserveLamports: 5n, thresholdLamports: 5n, poolBase: 8n, leftoverBase: 2n };
  const plan = planMigration(input, config());
  assert.equal(plan.poolBaseAmount, 8n);
  assert.equal(plan.leftover.amount, 2n);
  assert.equal(planBalances({ ...plan, leftover: { ...plan.leftover, amount: 3n } }, input), false);
});

// Owner decision (Charlie, 10 Dec 2026): at a 0% protocol rate the protocol receives nothing, the
// rounding remainder included. A valid configuration with a 0% protocol share of the surplus gives the
// creator the other 100%, so the surplus leaves no remainder and splitSurplus needed no change.
test("a 0% protocol share of the surplus pays the protocol nothing, with or without a carried fraction", () => {
  const cfg = config({ surplusCreatorBps: 10_000, surplusProtocolBps: 0 });
  assert.deepEqual(validateMigrationConfig(cfg), []);
  const threshold = 85_000_000_000n;
  for (const surplus of [0n, 1n, 7n, 9_999n, 10_000n, 1_000_000_007n, (1n << 64n) - 1n]) {
    for (const carry of [0n, 1n, 9_999n, 10_000n, 123_456n]) {
      const split = splitSurplus({ quoteReserveLamports: threshold + surplus, thresholdLamports: threshold, leftoverBase: 0n }, cfg, carry);
      // The creator is paid the whole surplus. The carried fraction is not paid out of it and is still owed.
      assert.deepEqual(split, { surplus, creator: surplus, protocol: 0n, dust: 0n, creatorCarry: carry });
    }
  }
  const input = { quoteReserveLamports: threshold + 500_000_007n, thresholdLamports: threshold, leftoverBase: 123_456n };
  const migration = planMigration(input, cfg);
  assert.deepEqual(migration.surplus, { surplus: 500_000_007n, creator: 500_000_007n, protocol: 0n, dust: 0n, creatorCarry: 0n });
  assert.equal(planBalances(migration, input), true);
});
