import assert from "node:assert/strict";
import { test } from "node:test";
import { ClaimLedger, type ClaimPolicy } from "../src/claims.js";
import { routePayout, toClaimPolicies, type FeeRoute } from "../src/routes.js";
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

  // CLAUDE-money-curve-005 and -010: shares that are not whole numbers and unknown venues, receivers and
  // fee-key owners are each refused with a named reason. Before, 5000.5 + 4999.5 validated.
  const codes = (overrides: Record<string, unknown>) =>
    validateMigrationConfig(config(overrides as Partial<MigrationConfig>)).map((e) => e.code);
  assert.deepEqual(codes({}), []);
  assert.deepEqual(codes({ surplusCreatorBps: 5_000.5, surplusProtocolBps: 4_999.5 }), ["surplus-bps-out-of-range"]);
  assert.deepEqual(codes({ surplusCreatorBps: NaN }), ["surplus-split-not-whole", "surplus-bps-out-of-range"]);
  assert.deepEqual(codes({ surplusCreatorBps: "5000" }), ["surplus-split-not-whole", "surplus-bps-out-of-range"]);
  assert.deepEqual(codes({ surplusCreatorBps: 5_000n }), ["surplus-split-not-whole", "surplus-bps-out-of-range"]);
  assert.deepEqual(codes({ surplusCreatorBps: 5_000n, surplusProtocolBps: 5_000n }), ["surplus-split-not-whole", "surplus-bps-out-of-range"]);
  assert.deepEqual(codes({ surplusProtocolBps: undefined }), ["surplus-split-not-whole", "surplus-bps-out-of-range"]);
  assert.deepEqual(codes({ surplusCreatorBps: 10_001, surplusProtocolBps: -1 }), ["surplus-bps-out-of-range"]);
  for (const name of ["evil", "CPMM", "toString", "", undefined, null, 1]) {
    assert.deepEqual(codes({ venue: name }), ["venue-unknown"], String(name));
    assert.deepEqual(codes({ leftoverReceiver: name }), ["leftover-receiver-unknown"], String(name));
    assert.deepEqual(codes({ feeKeyOwner: name }), ["fee-key-owner-unknown"], String(name));
  }
  // Every known venue, receiver and owner is still accepted, at a 0% protocol share as well.
  for (const venue of ["cpmm", "damm-v2", "pumpswap"] as const) {
    for (const leftoverReceiver of ["creator", "treasury", "burn"] as const) {
      for (const feeKeyOwner of ["creator", "platform", "split"] as const) {
        assert.deepEqual(codes({ venue, leftoverReceiver, feeKeyOwner }), []);
        assert.deepEqual(codes({ venue, leftoverReceiver, feeKeyOwner, surplusCreatorBps: 10_000, surplusProtocolBps: 0 }), []);
      }
    }
  }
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

  // CLAUDE-money-curve-010: a negative reserve or threshold is refused. Before, a reserve of -5 over a
  // threshold of -10 split a surplus of 5 (creator 1, protocol 4 at 3333/6667 bps).
  const uneven = config({ surplusCreatorBps: 3_333, surplusProtocolBps: 6_667 });
  assert.throws(() => splitSurplus({ quoteReserveLamports: -5n, thresholdLamports: -10n, leftoverBase: 0n }, uneven),
    /threshold must be a non-negative bigint|quote reserve must be a non-negative bigint/);
  assert.throws(() => splitSurplus({ quoteReserveLamports: 5n, thresholdLamports: -10n, leftoverBase: 0n }, uneven),
    /threshold must be a non-negative bigint/);
  assert.throws(() => splitSurplus({ quoteReserveLamports: -1n, thresholdLamports: -1n, leftoverBase: 0n }, uneven),
    /quote reserve must be a non-negative bigint/);
  // An amount that is not a bigint is refused before any arithmetic.
  for (const amount of [5, "5", 5.5, NaN, undefined, null]) {
    const asBigint = amount as unknown as bigint;
    assert.throws(() => splitSurplus({ quoteReserveLamports: asBigint, thresholdLamports: 0n, leftoverBase: 0n }, uneven),
      /quote reserve must be a non-negative bigint/);
    assert.throws(() => splitSurplus({ quoteReserveLamports: 10n, thresholdLamports: asBigint, leftoverBase: 0n }, uneven),
      /threshold must be a non-negative bigint/);
  }
  // A share that is not a whole number of basis points is refused where it is used. Before, a negative
  // creator share paid the creator a negative amount and the protocol more than the surplus.
  const seven = { quoteReserveLamports: 1_000_007n, thresholdLamports: 1_000_000n, leftoverBase: 0n };
  for (const [surplusCreatorBps, surplusProtocolBps] of [[-5_000, 15_000], [3_333.5, 6_666.5], [NaN, 10_000], [10_001, -1], ["3333", 6_667], [3_333n, 6_667]]) {
    assert.throws(() => splitSurplus(seven, config({ surplusCreatorBps, surplusProtocolBps } as unknown as Partial<MigrationConfig>)),
      /surplus shares must be whole numbers of basis points within 0\.\.10000/);
  }
  // Zero is not negative: a threshold of 0 and a reserve of 0 are amounts, and the split is unchanged.
  assert.deepEqual(splitSurplus({ quoteReserveLamports: 7n, thresholdLamports: 0n, leftoverBase: 0n }, uneven),
    { surplus: 7n, creator: 2n, protocol: 5n, dust: 1n, creatorCarry: 3_331n });
  assert.deepEqual(splitSurplus({ quoteReserveLamports: 0n, thresholdLamports: 0n, leftoverBase: 0n }, uneven),
    { surplus: 0n, creator: 0n, protocol: 0n, dust: 0n, creatorCarry: 0n });
  assert.deepEqual(splitSurplus(seven, uneven), { surplus: 7n, creator: 2n, protocol: 5n, dust: 1n, creatorCarry: 3_331n });
});

test("the plan accounts for every lamport and base unit", () => {
  const input = { quoteReserveLamports: 85_500_000_000n, thresholdLamports: 85_000_000_000n, leftoverBase: 123_456n, poolBase: 0n };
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
  // CLAUDE-money-curve-005: a lock share that is not a whole number is refused. Before, NaN validated.
  for (const lockBps of [NaN, 5_000.5, "10000", 10_000n, undefined, null, Infinity]) {
    assert.deepEqual(validateMigrationConfig(config({ lockBps: lockBps as unknown as number })).map((e) => e.code),
      ["lock-bps-out-of-range"], String(lockBps));
  }
  for (const lockBps of [0, -0, 1, 5_000, 10_000]) assert.deepEqual(validateMigrationConfig(config({ lockBps })), []);
});

test("a split fee key requires both owners to have a share", () => {
  const bad = config({ feeKeyOwner: "split", surplusCreatorBps: 0, surplusProtocolBps: 10_000 });
  assert.ok(validateMigrationConfig(bad).some((e) => e.code === "fee-key-split-without-platform-share"));

  // The rule checks the creator's share only, exactly as it did before. The other half of
  // CLAUDE-money-curve-010 (refuse a split key with a 0 bps protocol share) is not applied, because
  // it would refuse the zero-fee split under a split key (owner pick N6 of 8 Dec 2026; zero-fee spec
  // row Z09). It waits for the owner's decision.
  const codes = (overrides: Partial<MigrationConfig>) => validateMigrationConfig(config(overrides)).map((e) => e.code);
  assert.deepEqual(codes({ feeKeyOwner: "split", surplusCreatorBps: 0, surplusProtocolBps: 10_000 }), ["fee-key-split-without-platform-share"]);
  assert.deepEqual(codes({ feeKeyOwner: "split", surplusCreatorBps: -0, surplusProtocolBps: 10_000 }), ["fee-key-split-without-platform-share"]);
  assert.throws(() => planMigration({ quoteReserveLamports: 2n, thresholdLamports: 1n, leftoverBase: 0n, poolBase: 0n },
    config({ feeKeyOwner: "split", surplusCreatorBps: 0, surplusProtocolBps: 10_000 })), /fee-key-split-without-platform-share/);
  // A split key with a creator share above 0 is valid, down to 1 bps on either side.
  for (const [surplusCreatorBps, surplusProtocolBps] of [[5_000, 5_000], [1, 9_999], [9_999, 1]]) {
    assert.deepEqual(codes({ feeKeyOwner: "split", surplusCreatorBps, surplusProtocolBps }), []);
  }
  // A 0% protocol share is valid under every fee-key owner, the split key included, and its plan
  // pays the creator the whole surplus and balances.
  const input = { quoteReserveLamports: 85_000_000_007n, thresholdLamports: 85_000_000_000n, leftoverBase: 123_456n, poolBase: 0n };
  for (const feeKeyOwner of ["creator", "platform", "split"] as const) {
    for (const surplusProtocolBps of [0, -0]) {
      const zeroProtocol = config({ feeKeyOwner, surplusCreatorBps: 10_000, surplusProtocolBps });
      assert.deepEqual(validateMigrationConfig(zeroProtocol), [], feeKeyOwner);
      const plan = planMigration(input, zeroProtocol);
      assert.deepEqual(plan.surplus, { surplus: 7n, creator: 7n, protocol: 0n, dust: 0n, creatorCarry: 0n }, feeKeyOwner);
      assert.equal(plan.lock.feeKeyOwner, feeKeyOwner);
      assert.equal(planBalances(plan, input), true, feeKeyOwner);
    }
  }
  assert.deepEqual(codes({ feeKeyOwner: "creator", surplusCreatorBps: 0, surplusProtocolBps: 10_000 }), []);
  assert.deepEqual(codes({ feeKeyOwner: "platform", surplusCreatorBps: 0, surplusProtocolBps: 10_000 }), []);

  // Both zero-share sides of a split key next to each other (research-01, launch F5/S10): creator 0 is
  // refused, protocol 0 is valid (N6, Z09). Both shares at 0 is refused for the unowned surplus and for
  // the split key, and the plan names both reasons.
  assert.deepEqual(codes({ feeKeyOwner: "split", surplusCreatorBps: 0, surplusProtocolBps: 10_000 }), ["fee-key-split-without-platform-share"]);
  assert.deepEqual(codes({ feeKeyOwner: "split", surplusCreatorBps: 10_000, surplusProtocolBps: 0 }), []);
  assert.deepEqual(codes({ feeKeyOwner: "split", surplusCreatorBps: 0, surplusProtocolBps: 0 }), ["surplus-split-not-whole", "fee-key-split-without-platform-share"]);
  assert.throws(() => planMigration({ quoteReserveLamports: 2n, thresholdLamports: 1n, leftoverBase: 0n, poolBase: 0n },
    config({ feeKeyOwner: "split", surplusCreatorBps: 0, surplusProtocolBps: 0 })), /surplus-split-not-whole: .*; fee-key-split-without-platform-share: /);
  for (const feeKeyOwner of ["creator", "platform"] as const) {
    assert.deepEqual(codes({ feeKeyOwner, surplusCreatorBps: 0, surplusProtocolBps: 0 }), ["surplus-split-not-whole"], feeKeyOwner);
  }

  // Migration-to-claim ownership fixture (research-01, launch F5/S10). Synthetic and test-side only.
  // characterization, not qualification: research-01 launch F5 (no package function carries a migration
  // plan, or plan.lock.feeKeyOwner, into claim policies). The fixture declares, before launch, the
  // surplus buckets with the policies of the matching routes, and the locked position's fee stream in
  // the liquidity bucket with the policy of the fee-key owner: the creator's for a creator key, the
  // protocol's for a platform key. A split key names two owners and a ClaimPolicy holds one claimer, so
  // the fixture has no policy for it. What it shows: the creator's pre-graduation fees stay bound to the
  // creator's account whoever owns the fee key, the surplus is paid only where the plan says, and no
  // declaration at migration moves an accrued bucket (the Raydium 2026-08-17 lesson in migration.ts).
  const CREATOR = "CreatorWallet";
  const TREASURY = "ProtocolTreasury";
  const table: FeeRoute[] = [
    { id: "protocol", bps: 5_000, destination: { kind: "wallet", address: TREASURY }, permissionless: false, bucket: "protocol" },
    { id: "creator", bps: 5_000, destination: { kind: "wallet", address: CREATOR }, permissionless: true, bucket: "creator" },
  ];
  const owners = toClaimPolicies(table);
  const creatorPolicy = owners.get("creator")!;
  const platformPolicy = owners.get("protocol")!;
  const graduation = { quoteReserveLamports: 85_000_001_001n, thresholdLamports: 85_000_000_000n, leftoverBase: 123_456n, poolBase: 0n };
  const shares = [
    { surplusCreatorBps: 5_000, surplusProtocolBps: 5_000, surplus: { surplus: 1_001n, creator: 500n, protocol: 501n, dust: 1n, creatorCarry: 5_000n } },
    { surplusCreatorBps: 10_000, surplusProtocolBps: 0, surplus: { surplus: 1_001n, creator: 1_001n, protocol: 0n, dust: 0n, creatorCarry: 0n } },
  ];
  for (const feeKeyOwner of ["creator", "platform", "split"] as const) {
    for (const share of shares) {
      const label = feeKeyOwner + " " + share.surplusCreatorBps;
      const keyPolicy: ClaimPolicy | undefined = feeKeyOwner === "creator" ? creatorPolicy : feeKeyOwner === "platform" ? platformPolicy : undefined;
      const ledger = new ClaimLedger();
      for (const [bucket, policy] of owners) ledger.setPolicy(bucket, policy);
      ledger.setPolicy("surplusCreator", creatorPolicy);
      ledger.setPolicy("surplusProtocol", platformPolicy);
      if (keyPolicy !== undefined) ledger.setPolicy("liquidity", keyPolicy);
      // Curve trading before graduation: 1,001 + 7 + 250,000 split 50/50, each payout's creator carry
      // passed into the next. The creator's half unit from the 1,001 fee sits in that payout's protocol
      // amount and is paid to the creator with the 7 fee, so each side accrues the 125,504 it earned.
      let carry: { creator?: bigint } = {};
      for (const fee of [1_001n, 7n, 250_000n]) {
        const payout = routePayout(fee, table, carry);
        for (const row of payout) ledger.accrue(row.id, row.amount);
        carry = { creator: payout.find((row) => row.id === "creator")!.carry };
      }
      assert.deepEqual(carry, { creator: 0n }, label);
      assert.equal(ledger.balance("creator"), 125_504n, label);
      assert.equal(ledger.balance("protocol"), 125_504n, label);
      assert.deepEqual(ledger.claim("creator", CREATOR, CREATOR, 100_000n), { ok: true, amount: 100_000n }, label);
      // Graduation.
      const migration = planMigration(graduation, config({ feeKeyOwner, surplusCreatorBps: share.surplusCreatorBps, surplusProtocolBps: share.surplusProtocolBps }));
      assert.equal(planBalances(migration, graduation), true, label);
      assert.equal(migration.lock.feeKeyOwner, feeKeyOwner, label);
      assert.deepEqual(migration.surplus, share.surplus, label);
      ledger.accrue("surplusCreator", migration.surplus.creator);
      ledger.accrue("surplusProtocol", migration.surplus.protocol);
      // Whoever owns the fee key, the platform cannot be declared owner of the creator's accrued buckets,
      // nor collect them into the treasury; the creator cannot collect the protocol's.
      for (const bucket of ["creator", "surplusCreator"] as const) {
        assert.throws(() => ledger.setPolicy(bucket, platformPolicy), /cannot change after funds have accrued/, label + " " + bucket);
        assert.deepEqual(ledger.claim(bucket, TREASURY, TREASURY), { ok: false, reason: "destination-not-canonical" }, label + " " + bucket);
      }
      assert.throws(() => ledger.setPolicy("protocol", creatorPolicy), /cannot change after funds have accrued/, label);
      for (const bucket of ["protocol", "surplusProtocol"] as const) {
        assert.deepEqual(ledger.claim(bucket, CREATOR, TREASURY), { ok: false, reason: "not-authorized" }, label + " " + bucket);
        assert.deepEqual(ledger.claim(bucket, CREATOR, CREATOR), { ok: false, reason: "not-authorized" }, label + " " + bucket);
      }
      // The fee stream after graduation goes to the fee-key owner's account and to no one else's.
      if (keyPolicy !== undefined) {
        const otherPolicy = keyPolicy === creatorPolicy ? platformPolicy : creatorPolicy;
        ledger.accrue("liquidity", 42n);
        assert.throws(() => ledger.setPolicy("liquidity", otherPolicy), /cannot change after funds have accrued/, label);
        assert.deepEqual(ledger.claim("liquidity", otherPolicy.claimer, otherPolicy.canonicalDestination),
          { ok: false, reason: keyPolicy.permissionless ? "destination-not-canonical" : "not-authorized" }, label);
        assert.deepEqual(ledger.claim("liquidity", keyPolicy.claimer, keyPolicy.canonicalDestination), { ok: true, amount: 42n }, label);
      } else {
        assert.deepEqual(ledger.claim("liquidity", CREATOR, CREATOR), { ok: false, reason: "unknown-bucket" }, label);
      }
      // Each side is then paid what it earned before graduation, and the whole lamports the plan pays it
      // at graduation, into its own account.
      // characterization, not qualification: research-01 launch F5. With the 50/50 surplus the plan's
      // protocol 501 still holds the creator's creatorCarry of 5,000 (half a lamport). migration.ts says
      // that fraction is owed to the creator and is not protocol revenue, but planMigration takes no
      // carry and the ledger holds whole lamports, so the treasury claims all 501 here. That pins today's
      // behaviour; it does not make the half lamport the treasury's.
      assert.deepEqual(ledger.claim("creator", "AnyPayer", CREATOR), { ok: true, amount: 25_504n }, label);
      assert.deepEqual(ledger.claim("surplusCreator", "AnyPayer", CREATOR), { ok: true, amount: share.surplus.creator }, label);
      assert.deepEqual(ledger.claim("protocol", TREASURY, TREASURY), { ok: true, amount: 125_504n }, label);
      assert.deepEqual(ledger.claim("surplusProtocol", TREASURY, TREASURY), share.surplus.protocol > 0n
        ? { ok: true, amount: share.surplus.protocol }
        : { ok: false, reason: "non-positive-amount" }, label);
      assert.equal(ledger.total(), 0n, label);
    }
  }
});

test("an invalid config refuses to produce a plan at all", () => {
  assert.throws(
    () => planMigration({ quoteReserveLamports: 2n, thresholdLamports: 1n, leftoverBase: 0n, poolBase: 0n }, config({ lockBps: 20_000 })),
    /invalid migration config/,
  );
  for (const overrides of [{ venue: "evil" }, { lockBps: NaN }, { leftoverReceiver: "nobody" }, { feeKeyOwner: "everyone" },
    { surplusCreatorBps: 5_000.5, surplusProtocolBps: 4_999.5 }]) {
    assert.throws(() => planMigration({ quoteReserveLamports: 2n, thresholdLamports: 1n, leftoverBase: 0n, poolBase: 0n },
      config(overrides as Partial<MigrationConfig>)), /invalid migration config/);
  }

  // CLAUDE-money-curve-010: with a valid config, a plan is refused when an amount is negative or is not
  // a bigint. Before, a negative threshold became the pool's quote amount.
  const amounts = { quoteReserveLamports: 5n, thresholdLamports: 5n, leftoverBase: 2n, poolBase: 8n };
  assert.doesNotThrow(() => planMigration(amounts, config()));
  for (const field of ["quoteReserveLamports", "thresholdLamports", "leftoverBase", "poolBase"] as const) {
    for (const value of [-1n, 5, "5", 5.5, NaN, null, undefined]) {
      assert.throws(() => planMigration({ ...amounts, [field]: value as unknown as bigint }, config()),
        /must be a non-negative bigint/, field + " = " + String(value));
    }
  }
  assert.throws(() => planMigration({ ...amounts, quoteReserveLamports: -5n, thresholdLamports: -10n }, config()), /quote reserve must be a non-negative bigint/);
  assert.throws(() => planMigration({ ...amounts, thresholdLamports: -10n }, config()), /threshold must be a non-negative bigint/);
  assert.throws(() => planMigration({ ...amounts, leftoverBase: -1n }, config()), /leftover must be a non-negative bigint/);
  assert.throws(() => planMigration({ ...amounts, poolBase: -1n }, config()), /pool inventory must be a non-negative bigint/);
});

test("AUD-099 counts pool inventory and receiver inventory independently", () => {
  const input = { quoteReserveLamports: 5n, thresholdLamports: 5n, poolBase: 8n, leftoverBase: 2n };
  const plan = planMigration(input, config());
  assert.equal(plan.poolBaseAmount, 8n);
  assert.equal(plan.leftover.amount, 2n);
  assert.equal(planBalances({ ...plan, leftover: { ...plan.leftover, amount: 3n } }, input), false);

  // CLAUDE-money-curve-010 and R3-G11-005: the pool inventory must be stated. Before, a missing amount
  // was planned as 0 and the plan balanced against the input that did not state it.
  const unstated = { quoteReserveLamports: 5n, thresholdLamports: 5n, leftoverBase: 2n };
  assert.throws(() => planMigration(unstated as unknown as Parameters<typeof planMigration>[0], config()),
    /pool inventory must be a non-negative bigint/);
  // Stated as 0 it is planned as 0, and the plan is the one a missing amount used to give.
  const stated = planMigration({ ...unstated, poolBase: 0n }, config());
  assert.deepEqual(stated, {
    venue: "cpmm", poolQuoteLamports: 5n, poolBaseAmount: 0n,
    surplus: { surplus: 0n, creator: 0n, protocol: 0n, dust: 0n, creatorCarry: 0n },
    leftover: { amount: 2n, receiver: "treasury" }, lock: { bps: 10_000, feeKeyOwner: "creator" },
  });
  assert.equal(planBalances(stated, { ...unstated, poolBase: 0n }), true);
  assert.equal(planBalances(stated, unstated as unknown as Parameters<typeof planBalances>[1]), false);
  assert.equal(planBalances(plan, input), true);
  assert.equal(planBalances(plan, { ...input, poolBase: 7n }), false);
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
  const input = { quoteReserveLamports: threshold + 500_000_007n, thresholdLamports: threshold, leftoverBase: 123_456n, poolBase: 0n };
  const migration = planMigration(input, cfg);
  assert.deepEqual(migration.surplus, { surplus: 500_000_007n, creator: 500_000_007n, protocol: 0n, dust: 0n, creatorCarry: 0n });
  assert.equal(planBalances(migration, input), true);
});
