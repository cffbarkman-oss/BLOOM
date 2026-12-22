// Synthetic only. Positive weights exercise rounding rules without changing Bark's zero fee.
import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import type { LaunchConfig } from "../src/config.js";
import { assertSplitBalances, candidateNotionalSplit, splitFee, totalPlatformFeeBps } from "../src/fees.js";
import {
  planBalances, planMigration, splitSurplus, validateMigrationConfig, type MigrationConfig,
} from "../src/migration.js";
import { assertRoutes, routePayout, validateRoutes, type FeeRoute, type RouteErrorCode, type RouteId } from "../src/routes.js";

const scale = 10_000n;
const maxU64 = (1n << 64n) - 1n;
const amounts = [0n, 1n, 270n, 271n, 434n, 435n, 9_999n, scale, scale + 1n, maxU64];

function launch(protocolFeeBps: number, creatorFeeBps: number, referralFeeBps: number): LaunchConfig {
  const rate = protocolFeeBps + creatorFeeBps + referralFeeBps;
  return {
    totalSupply: 1_000_000n, onCurveBps: 5_000, targetLamports: 25_000_000_000n, migration: "cpmm",
    protocolFeeBps, creatorFeeBps, referralFeeBps,
    feeSchedule: { mode: "fixed", cliffBps: rate, floorBps: rate, periods: 0 },
  };
}

const feeChecks = {
  zeroProtocol() {
    for (const config of [launch(0, 0, 0), launch(0, 37, 23)]) {
      const free = config.creatorFeeBps === 0;
      assert.equal(totalPlatformFeeBps(config), free ? 0 : 60);
      for (const amount of amounts) {
        const creator = free ? 0n : amount * 37n / scale;
        const referral = free ? 0n : amount * 23n / scale;
        const charged = { gross: creator + referral, protocol: 0n, creator, referral };
        const fee = splitFee(amount, config);
        const candidate = candidateNotionalSplit({ tradeNotional: amount }, config);
        assert.deepEqual(fee, { ...charged, dust: 0n });
        assert.deepEqual(candidate, { ...charged, disclosedResidual: 0n });
        assertSplitBalances(fee);
        assertSplitBalances(candidate);
      }
    }
  },

  positiveWeights() {
    const config = launch(41, 37, 23);
    assert.equal(totalPlatformFeeBps(config), 101);
    for (const amount of amounts) {
      const fee = splitFee(amount, config);
      const candidate = candidateNotionalSplit({ tradeNotional: amount }, config);
      assert.equal(fee.gross, amount);
      assert.equal(candidate.gross, amount * 101n / scale);
      for (const split of [fee, candidate]) {
        assert.equal(split.creator, amount * 37n / scale);
        assert.equal(split.referral, amount * 23n / scale);
        assert.equal(split.protocol + split.creator + split.referral, split.gross);
        assert.ok(split.protocol >= 0n && split.creator >= 0n && split.referral >= 0n);
        assertSplitBalances(split);
      }
      const base = amount * 41n / scale;
      assert.equal(fee.dust, fee.protocol - base);
      assert.equal(candidate.disclosedResidual, candidate.protocol - base);
      assert.ok(candidate.disclosedResidual >= 0n && candidate.disclosedResidual <= 2n);
    }
    // Three separate floors lose two units against the combined floor.
    assert.deepEqual(candidateNotionalSplit({ tradeNotional: 9_999n }, config),
      { gross: 100n, protocol: 42n, creator: 36n, referral: 22n, disclosedResidual: 2n });
  },

  invalidInputs() {
    const config = launch(0, 37, 23);
    assert.throws(() => splitFee(-1n, config), /fee cannot be negative/);
    for (const tradeNotional of [-1n, 1 as unknown as bigint]) {
      assert.throws(() => candidateNotionalSplit({ tradeNotional }, config), /invalid trade notional/);
    }
    assert.throws(() => splitFee(scale, launch(0, -1, 23)), /shares do not fit/);
    assert.throws(() => splitFee(scale, launch(0, 9_999, 2)), /shares do not fit/);
    assert.throws(() => candidateNotionalSplit({ tradeNotional: scale }, launch(0, -1, 23)), /fee-bps-negative/);
    assert.throws(() => candidateNotionalSplit({ tradeNotional: scale }, launch(1, 500, 500)), /fee-bps-sum-too-high/);
  },
};

// Only the worker gets the Q03 test profile. Exit before registering the suite again.
if (!isMainThread && workerData?.feeCase) {
  feeChecks[workerData.feeCase as keyof typeof feeChecks]();
  parentPort!.postMessage(workerData.feeCase);
  process.exit(0);
}

async function checkFees(feeCase: keyof typeof feeChecks): Promise<void> {
  const worker = new Worker(new URL(import.meta.url), {
    env: { BARK_FRONTIER_PROFILE: "test" }, workerData: { feeCase },
  });
  // An uncaught assertion rejects once() through the worker's error event.
  const completed: unknown[] = [];
  worker.on("message", value => completed.push(value));
  const [code] = await once(worker, "exit");
  assert.equal(code, 0);
  assert.deepEqual(completed, [feeCase]);
}

test("zero protocol leaves both fee remainders uncharged", () => checkFees("zeroProtocol"));
test("gross fees and notional fees reconcile against distinct bases", () => checkFees("positiveWeights"));
test("invalid inputs cannot produce chargeable fee splits", () => checkFees("invalidInputs"));

test("a one-lamport error in any fee field breaks balance", () => {
  const split = { gross: 100n, protocol: 42n, creator: 36n, referral: 22n };
  assertSplitBalances(split);
  for (const field of ["gross", "protocol", "creator", "referral"] as const) {
    for (const delta of [-1n, 1n]) {
      assert.throws(() => assertSplitBalances({ ...split, [field]: split[field] + delta }), /does not balance/, field);
    }
  }
});

const migration: MigrationConfig = {
  venue: "cpmm", surplusCreatorBps: 3_750, surplusProtocolBps: 6_250,
  leftoverReceiver: "treasury", lockBps: 8_000, feeKeyOwner: "split",
};
const inventory = {
  quoteReserveLamports: 25_000_000_019n, thresholdLamports: 25_000_000_000n, poolBase: 41n, leftoverBase: 17n,
};

test("migration separates pool funding, unsold supply and surplus", () => {
  assert.deepEqual(validateMigrationConfig(migration), []);
  const plan = planMigration(inventory, migration);
  assert.deepEqual(plan, {
    venue: "cpmm", poolQuoteLamports: 25_000_000_000n, poolBaseAmount: 41n,
    leftover: { amount: 17n, receiver: "treasury" }, lock: { bps: 8_000, feeKeyOwner: "split" },
    surplus: { surplus: 19n, creator: 7n, protocol: 12n, dust: 1n, creatorCarry: 1_250n },
  });
  assert.equal(planBalances(plan, inventory), true);
});

test("migration conserves quote from exact completion through maximum reserve", () => {
  for (const surplusCreatorBps of [0, 1, 3_750, 9_999, 10_000]) {
    const policy: MigrationConfig = {
      ...migration, feeKeyOwner: "platform", surplusCreatorBps, surplusProtocolBps: 10_000 - surplusCreatorBps,
    };
    for (const excess of [0n, 1n, 9_999n, maxU64 - inventory.thresholdLamports]) {
      const input = { ...inventory, quoteReserveLamports: inventory.thresholdLamports + excess };
      const plan = planMigration(input, policy);
      const split = splitSurplus(input, policy);
      assert.deepEqual(plan.surplus, split);
      assert.equal(split.surplus, excess);
      assert.equal(split.creator, excess * BigInt(surplusCreatorBps) / scale);
      assert.equal(split.protocol, excess - split.creator);
      assert.equal(plan.poolQuoteLamports + split.creator + split.protocol, input.quoteReserveLamports);
      assert.equal(planBalances(plan, input), true);
    }
  }
});

test("creator fractions reconcile across migrations without overdrawing surplus", () => {
  let carry = 0n;
  let paid = 0n;
  let total = 0n;
  for (const surplus of [1n, 0n, 1n, 1n, 5n, 9_999n, maxU64]) {
    const split = splitSurplus({ quoteReserveLamports: surplus, thresholdLamports: 0n }, migration, carry);
    paid += split.creator;
    total += surplus;
    carry = split.creatorCarry;
    assert.equal(paid, total * 3n / 8n);
    assert.equal(paid * scale + carry, total * 3_750n);
    assert.equal(split.creator + split.protocol, surplus);
    assert.ok(split.creator >= 0n && split.protocol >= 0n);
    assert.equal(split.dust, split.protocol - surplus * 5n / 8n);
  }
  // Prior debt exceeds this surplus. Pay one unit and preserve the rest.
  const limited = splitSurplus({ quoteReserveLamports: 1n, thresholdLamports: 0n }, migration, 20_000n);
  assert.deepEqual(limited, { surplus: 1n, creator: 1n, protocol: 0n, dust: 0n, creatorCarry: 13_750n });
  // Repayment reduces protocol funds by one whole unit.
  assert.deepEqual(splitSurplus({ quoteReserveLamports: 8n, thresholdLamports: 0n }, migration, limited.creatorCarry),
    { surplus: 8n, creator: 4n, protocol: 4n, dust: -1n, creatorCarry: 3_750n });
  assert.throws(() => splitSurplus(inventory, migration, -1n), /carry must be/);
});

test("invalid surplus weights block planning even at exact completion", () => {
  for (const [creator, protocol, code] of [
    [3_749, 6_250, "surplus-split-not-whole"], [3_751, 6_250, "surplus-split-not-whole"],
    [-1, 10_001, "surplus-bps-out-of-range"], [0.5, 9_999.5, "surplus-bps-out-of-range"],
    [0, 10_000, "fee-key-split-without-platform-share"],
  ] as const) {
    const config = { ...migration, surplusCreatorBps: creator, surplusProtocolBps: protocol };
    assert.deepEqual(validateMigrationConfig(config).map(error => error.code), [code]);
    assert.throws(() => planMigration({ ...inventory, quoteReserveLamports: inventory.thresholdLamports }, config),
      new RegExp(code));
    if (code === "surplus-bps-out-of-range") {
      assert.throws(() => splitSurplus(inventory, config), /surplus shares must be whole/);
    }
  }
});

test("invalid thresholds and negative surplus fail before allocation", () => {
  for (const [input, reason] of [
    [{ ...inventory, thresholdLamports: -1n }, /threshold must be/],
    [{ ...inventory, thresholdLamports: 1 as unknown as bigint }, /threshold must be/],
    [{ ...inventory, quoteReserveLamports: -1n }, /quote reserve must be/],
    [{ ...inventory, thresholdLamports: inventory.quoteReserveLamports + 1n }, /below the threshold/],
  ] as const) {
    assert.throws(() => splitSurplus(input, migration), reason);
    assert.throws(() => planMigration(input, migration), reason);
  }
});

test("plan balance detects independent quote, recipient and inventory errors", () => {
  const plan = planMigration(inventory, migration);
  const { surplus, leftover } = plan;
  for (const broken of [
    { ...plan, poolQuoteLamports: plan.poolQuoteLamports - 1n },
    { ...plan, surplus: { ...surplus, creator: surplus.creator + 1n } },
    { ...plan, surplus: { ...surplus, protocol: surplus.protocol - 1n } },
    { ...plan, poolBaseAmount: plan.poolBaseAmount + 1n },
    { ...plan, leftover: { ...leftover, amount: leftover.amount - 1n } },
    { ...plan, poolBaseAmount: plan.poolBaseAmount + 1n, leftover: { ...leftover, amount: leftover.amount - 1n } },
  ]) {
    assert.equal(planBalances(broken, inventory), false);
  }
});

function route(id: RouteId, bps: number): FeeRoute {
  return { id, bps, bucket: id, permissionless: true, destination: { kind: "pda", seeds: ["synthetic", id] } };
}

test("all five routes conserve each fee including protocol rounding", () => {
  const routes = [
    route("creator", 3_333), route("protocol", 1), route("liquidity", 1_666),
    route("referral", 2_500), route("holders", 2_500),
  ];
  assert.deepEqual(validateRoutes(routes), []);
  assertRoutes(routes);
  for (const fee of amounts) {
    const payout = routePayout(fee, routes);
    assert.equal(payout.length, routes.length);
    let remaining = fee;
    for (const { id, bps } of routes) {
      if (id === "protocol") continue;
      const earned = fee * BigInt(bps);
      assert.deepEqual(payout.find(part => part.id === id), { id, amount: earned / scale, carry: earned % scale });
      remaining -= earned / scale;
    }
    assert.deepEqual(payout.find(part => part.id === "protocol"), { id: "protocol", amount: remaining, carry: 0n });
    assert.equal(payout.reduce((sum, part) => sum + part.amount, 0n), fee);
  }
});

test("zero protocol keeps unpaid lamports owed across route reordering", () => {
  const routes = [route("protocol", 0), route("creator", 6_001), route("referral", 3_999)];
  const carry = { creator: 0n, referral: 0n };
  const paid = { creator: 0n, referral: 0n };
  let total = 0n;
  for (const fee of [1n, 1n, 0n, 3n, 9_999n, maxU64]) {
    const payout = routePayout(fee, routes, carry);
    total += fee;
    assert.equal(payout.length, 3);
    assert.deepEqual(payout.find(part => part.id === "protocol"), { id: "protocol", amount: 0n, carry: 0n });
    let distributed = 0n;
    for (const id of ["creator", "referral"] as const) {
      const part = payout.find(entry => entry.id === id);
      assert.ok(part && part.amount >= 0n && part.carry >= 0n);
      distributed += part.amount;
      paid[id] += part.amount;
      carry[id] = part.carry;
      assert.equal(paid[id] * scale + carry[id], total * (id === "creator" ? 6_001n : 3_999n));
    }
    assert.ok(distributed <= fee);
    // One lamport stays held after the first payout.
    assert.equal(paid.creator + paid.referral, total - 1n);
    assert.equal((total - paid.creator - paid.referral) * scale, carry.creator + carry.referral);
    routes.reverse();
  }
});

test("competing whole claims cannot spend the same lamport twice", () => {
  const routes = [route("protocol", 0), route("creator", 5_000), route("referral", 5_000)];
  assert.deepEqual(routePayout(1n, routes, { creator: 5_000n, referral: 5_000n }), [
    { id: "creator", amount: 1n, carry: 0n },
    { id: "referral", amount: 0n, carry: 10_000n },
    { id: "protocol", amount: 0n, carry: 0n },
  ]);
});

function expectRejected(routes: FeeRoute[], code: RouteErrorCode): void {
  assert.ok(validateRoutes(routes).some(error => error.code === code), code);
  assert.throws(() => assertRoutes(routes), new RegExp(code));
  for (const fee of [0n, maxU64]) {
    assert.throws(() => routePayout(fee, routes), new RegExp(code));
  }
}

test("duplicate routes and redirected buckets fail with balanced weights", () => {
  const protocol = route("protocol", 0);
  const creator = route("creator", 5_000);
  expectRejected([protocol, creator, route("creator", 5_000)], "duplicate-route");
  expectRejected([protocol, creator, { ...route("referral", 5_000), bucket: "creator" }], "duplicate-bucket");
  expectRejected([protocol, { ...route("creator", 10_000), bucket: "holders" }], "bucket-mismatch");
});

test("a one-basis-point shortfall or excess blocks every payout", () => {
  for (const bps of [3_999, 4_001]) {
    expectRejected([route("protocol", 0), route("creator", 6_000), route("referral", bps)], "routes-do-not-sum");
  }
  expectRejected([route("protocol", 0), route("creator", 10_001)], "routes-do-not-sum");
});

test("invalid shares and unknown destinations cannot authorize payouts", () => {
  const protocol = route("protocol", 0);
  expectRejected([route("creator", 10_000)], "missing-protocol");
  expectRejected([protocol, route("creator", -1), route("referral", 10_001)], "negative-bps");
  expectRejected([protocol, route("creator", 0.5), route("referral", 9_999.5)], "invalid-bps");
  expectRejected([protocol, route("creator", NaN)], "invalid-bps");
  expectRejected([protocol, route("constructor" as RouteId, 10_000)], "unknown-route");
  expectRejected([protocol, { ...route("creator", 10_000), destination: { kind: "pda", seeds: [] } }],
    "destination-unspecified");
});

test("negative fees and malformed carries fail even on valid routes", () => {
  const routes = [route("protocol", 0), route("creator", 10_000)];
  assert.throws(() => routePayout(-1n, routes), /fee cannot be negative/);
  assert.throws(() => routePayout(1n, routes, { protocol: 1n }), /carries nothing/);
  for (const creator of [-1n, 1 as unknown as bigint]) {
    assert.throws(() => routePayout(1n, routes, { creator }), /carry must be/);
  }
});
