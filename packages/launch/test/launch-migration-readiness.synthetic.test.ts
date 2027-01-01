// Synthetic curve readings and configs. No wallet, RPC or clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LAUNCH_GRADUATION_STALE_AFTER_SLOTS, planBalances, planMigration, validateMigrationConfig, viewLaunchMigrationReadiness,
  type LaunchGraduationEvidence, type LaunchMigrationReadiness, type LaunchMigrationRequest, type LaunchMigrationView,
  type MigrationConfig, type MigrationInput,
} from "../src/index.js";

const MINT = "Mint" + "z".repeat(40);
const OTHER = "Next" + "z".repeat(40);
const SLOT = 5_000;
const U64_MAX = (1n << 64n) - 1n;
const BEYOND_DOUBLE = 9_007_199_254_740_993n;

const CONFIG: MigrationConfig = {
  venue: "damm-v2", surplusCreatorBps: 3_333, surplusProtocolBps: 6_667,
  leftoverReceiver: "treasury", lockBps: 7_501, feeKeyOwner: "split",
};
const AMOUNTS: MigrationInput = {
  thresholdLamports: BEYOND_DOUBLE, quoteReserveLamports: BEYOND_DOUBLE + 10_001n,
  leftoverBase: BEYOND_DOUBLE + 6n, poolBase: BEYOND_DOUBLE + 12n,
};
const COMPLETED: LaunchGraduationEvidence = {
  network: "devnet", mint: MINT, slot: SLOT, commitment: "finalized", status: "awaiting-migration", amounts: AMOUNTS,
};
/** What the view must state for CONFIG in every status. */
const FACTS = {
  ok: true, network: "devnet", mint: MINT, evidenceSlot: SLOT, policy: CONFIG, configErrors: [],
  venueFee: { status: "unknown" }, surplusSettlement: "unknown",
} as const;

function request(change: Partial<LaunchMigrationRequest> = {}): LaunchMigrationRequest {
  return { network: "devnet", mint: MINT, asOfSlot: SLOT, graduation: COMPLETED, config: CONFIG, ...change };
}
const view = (change: Partial<LaunchMigrationRequest> = {}) => viewLaunchMigrationReadiness(request(change));
/** Evidence with one or more fields replaced, also by values that the type forbids. */
const reading = (change: Record<string, unknown>) => ({ ...COMPLETED, ...change }) as unknown as LaunchGraduationEvidence;
const config = (change: Record<string, unknown>) => ({ ...CONFIG, ...change }) as unknown as MigrationConfig;

function accepted(result: LaunchMigrationReadiness): LaunchMigrationView {
  assert.ok(result.ok);
  return result;
}

function assertUnknown(result: LaunchMigrationReadiness, reason: string, evidenceSlot: number | null, graduation = "unknown") {
  assert.deepEqual({ ...result }, { ...FACTS, evidenceSlot, status: "unknown", graduation, plan: null, reason });
}

test("a verified graduation with a valid config is ready, on devnet and on localnet", () => {
  for (const network of ["devnet", "localnet"] as const) {
    const result = view({ network, graduation: reading({ network }) });
    assert.deepEqual({ ...result }, {
      ...FACTS, network, status: "ready", graduation: "verified", plan: planMigration(AMOUNTS, CONFIG),
    });
    assert.ok(Object.isFrozen(result));
  }
});

test("the observed venue fee leaves both pool deposits intact", () => {
  const thresholdLamports = BEYOND_DOUBLE * 500n + 499n;
  const poolBase = (BEYOND_DOUBLE + 2n) * 500n + 1n;
  const amounts = { ...AMOUNTS, thresholdLamports, quoteReserveLamports: thresholdLamports + 10_001n, poolBase };
  const venueFee = { quoteLamports: thresholdLamports / 500n, baseAmount: poolBase / 500n };
  const policy = config({ surplusCreatorBps: 10_000, surplusProtocolBps: 0 });
  const result = accepted(view({ config: policy, graduation: { ...COMPLETED, amounts, venueFee } }));
  assert.equal(result.status, "ready");
  assert.deepEqual(result.venueFee, { status: "observed", quoteLamports: BEYOND_DOUBLE, baseAmount: BEYOND_DOUBLE + 2n });
  assert.deepEqual(result.plan, planMigration(amounts, policy));
  assert.equal(result.plan.surplus.protocol, 0n);
  assert.ok(planBalances(result.plan, amounts));
});

test("explicit zero on both sides is an observed venue fee", () => {
  const venueFee = { quoteLamports: 0n, baseAmount: 0n };
  const result = accepted(view({ graduation: { ...COMPLETED, venueFee } }));
  assert.deepEqual(result.venueFee, { status: "observed", quoteLamports: 0n, baseAmount: 0n });
  assert.deepEqual(result.plan, planMigration(AMOUNTS, CONFIG));
});

test("an unread or malformed fee stays unknown without changing readiness", () => {
  const pair = { quoteLamports: 1n, baseAmount: 2n };
  const { proxy, revoke } = Proxy.revocable(pair, {});
  revoke();
  const unreadable = Object.defineProperty({ ...pair }, "baseAmount", { get() { throw new Error("unreadable"); } });
  const bad: unknown[] = [
    undefined, null, {}, { quoteLamports: 0n }, { baseAmount: 0n }, 0, Object.create(pair), proxy, unreadable,
  ];
  for (const field of ["quoteLamports", "baseAmount"]) {
    for (const value of [null, -1n, U64_MAX + 1n, 0, 1, "0", Object(0n)]) bad.push({ ...pair, [field]: value });
  }
  const inherited = Object.assign(Object.create({ venueFee: pair }), COMPLETED);
  const failed = Object.defineProperty({ ...COMPLETED }, "venueFee", { get() { throw new Error("failed"); } });
  for (const graduation of [COMPLETED, inherited, failed, ...bad.map(venueFee => reading({ venueFee }))]) {
    const result = accepted(view({ graduation }));
    assert.deepEqual(result.venueFee, { status: "unknown" });
    assert.equal(result.status, "ready");
    assert.deepEqual(result.plan, planMigration(AMOUNTS, CONFIG));
  }
});

test("pool inventory starts at one base unit, regardless of leftovers", () => {
  const empty = reading({ amounts: { ...AMOUNTS, poolBase: 0n }, venueFee: { quoteLamports: 1n, baseAmount: 0n } });
  assertUnknown(view({ graduation: empty }), "pool-inventory-empty", SLOT, "verified");
  assertUnknown(view({ graduation: empty, asOfSlot: SLOT + LAUNCH_GRADUATION_STALE_AFTER_SLOTS + 1 }),
    "stale-evidence", SLOT, "verified");
  const amounts = { ...AMOUNTS, poolBase: 1n, leftoverBase: 0n };
  const result = accepted(view({ graduation: reading({ amounts }) }));
  assert.equal(result.status, "ready");
  assert.equal(result.plan.poolBaseAmount, 1n);
  assert.ok(planBalances(result.plan, amounts));
});

test("only cpmm routes surplus to the pool", () => {
  for (const venue of ["cpmm", "damm-v2", "pumpswap"] as const) {
    const policy = config({ venue });
    const result = accepted(view({ config: policy }));
    assert.equal(result.status, "ready");
    assert.equal(result.surplusSettlement, venue === "cpmm" ? "pool" : "unknown");
    assert.deepEqual(result.plan, planMigration(AMOUNTS, policy));
  }
  assert.equal(accepted(view({ config: config({ venue: "CPMM" }) })).surplusSettlement, "unknown");
});

test("the fee belongs only to the current launch reading", () => {
  const venueFee = { quoteLamports: 3n, baseAmount: 7n };
  const graduation = reading({ venueFee });
  const last = SLOT + LAUNCH_GRADUATION_STALE_AFTER_SLOTS;
  assert.deepEqual(accepted(view({ graduation, asOfSlot: last })).venueFee, { status: "observed", ...venueFee });
  assertUnknown(view({ graduation, asOfSlot: last + 1 }), "stale-evidence", SLOT, "verified");
  assertUnknown(view({ graduation, asOfSlot: SLOT - 1 }), "age-unknown", SLOT, "verified");
  assertUnknown(view({ graduation: reading({ venueFee, mint: OTHER }) }), "wrong-mint", null);
  assertUnknown(view({ graduation: reading({ venueFee, network: "localnet" }) }), "wrong-network", null);
  assertUnknown(view({ graduation: reading({ venueFee, commitment: "confirmed" }) }), "not-finalized", null);
  assertUnknown(view({ graduation: reading({ venueFee, amounts: null }) }), "malformed-evidence", SLOT);
  assert.deepEqual(accepted(view({ graduation, config: config({ venue: "bad" }) })).venueFee, { status: "unknown" });
  for (const status of ["funding", "migrated"]) {
    assert.deepEqual(accepted(view({ graduation: reading({ status, venueFee }) })).venueFee, { status: "unknown" });
  }
  assert.deepEqual(accepted(view()).venueFee, { status: "unknown" });
});

test("the surplus split, the leftovers and their receivers are reported exactly", () => {
  const result = accepted(view());
  assert.equal(result.status, "ready");
  // 10001 * 3333 / 10000 = 3333.3333. The creator is paid 3333, and the carry keeps the fraction.
  assert.deepEqual(result.plan, {
    venue: "damm-v2",
    poolQuoteLamports: 9_007_199_254_740_993n,
    poolBaseAmount: 9_007_199_254_741_005n,
    surplus: { surplus: 10_001n, creator: 3_333n, protocol: 6_668n, dust: 1n, creatorCarry: 3_333n },
    leftover: { amount: 9_007_199_254_740_999n, receiver: "treasury" },
    lock: { bps: 7_501, feeKeyOwner: "split" },
  });
  assert.equal(planBalances(result.plan!, AMOUNTS), true);

  // The zero-fee profile: the creator takes the whole surplus. A curve at its exact threshold has none.
  const zeroFee = config({ surplusCreatorBps: 10_000, surplusProtocolBps: 0 });
  for (const [excess, surplus] of [[0n, 0n], [1n, 1n], [U64_MAX - BEYOND_DOUBLE, U64_MAX - BEYOND_DOUBLE]] as const) {
    const amounts = { ...AMOUNTS, quoteReserveLamports: BEYOND_DOUBLE + excess, leftoverBase: 0n, poolBase: U64_MAX };
    const { plan } = accepted(view({ config: zeroFee, graduation: reading({ amounts }) }));
    assert.deepEqual(plan?.surplus, { surplus, creator: surplus, protocol: 0n, dust: 0n, creatorCarry: 0n });
    assert.deepEqual([plan?.leftover.amount, plan?.poolBaseAmount], [0n, U64_MAX]);
  }
});

test("every leftover receiver and fee key owner is named exactly as in the config", () => {
  for (const leftoverReceiver of ["creator", "treasury", "burn"] as const) {
    for (const feeKeyOwner of ["creator", "platform", "split"] as const) {
      const named = config({ leftoverReceiver, feeKeyOwner });
      const ready = accepted(view({ config: named }));
      assert.deepEqual([ready.policy.leftoverReceiver, ready.policy.feeKeyOwner], [leftoverReceiver, feeKeyOwner]);
      assert.deepEqual([ready.plan?.leftover.receiver, ready.plan?.lock.feeKeyOwner], [leftoverReceiver, feeKeyOwner]);
      // The policy is known before anything is known about the graduation.
      assert.deepEqual(accepted(view({ config: named, graduation: null })).policy, named);
    }
  }
  // A name that nobody knows is repeated as it stands. It is an error, never corrected or replaced.
  const wrong = accepted(view({ config: config({ leftoverReceiver: "Treasury ", feeKeyOwner: "__proto__" }) }));
  assert.deepEqual([wrong.policy.leftoverReceiver, wrong.policy.feeKeyOwner], ["Treasury ", "__proto__"]);
  assert.deepEqual(wrong.configErrors.map(error => error.code), ["leftover-receiver-unknown", "fee-key-owner-unknown"]);
  assert.equal(wrong.status, "not-ready");
});

test("an invalid config lists its errors and is not ready", () => {
  const cases: readonly (readonly [Record<string, unknown>, readonly string[]])[] = [
    [{ lockBps: 10_001 }, ["lock-bps-out-of-range"]],
    [{ surplusProtocolBps: 6_666 }, ["surplus-split-not-whole"]],
    [{ surplusCreatorBps: -1, surplusProtocolBps: 10_001 }, ["surplus-bps-out-of-range"]],
    [{ surplusCreatorBps: 0, surplusProtocolBps: 10_000 }, ["fee-key-split-without-platform-share"]],
    [{ venue: "raydium", lockBps: 0.5 }, ["lock-bps-out-of-range", "venue-unknown"]],
  ];
  for (const [change, codes] of cases) {
    const invalid = config(change);
    const result = accepted(view({ config: invalid }));
    assert.deepEqual({ ...result }, {
      ...FACTS, policy: invalid, configErrors: validateMigrationConfig(invalid),
      status: "not-ready", graduation: "verified", plan: null,
    });
    assert.deepEqual(result.configErrors.map(error => error.code), codes);
  }
});

test("a config with missing, coerced or unreadable values is never ready", () => {
  const all = [
    "surplus-split-not-whole", "surplus-bps-out-of-range", "lock-bps-out-of-range",
    "venue-unknown", "leftover-receiver-unknown", "fee-key-owner-unknown",
  ];
  const nothing = {
    venue: null, surplusCreatorBps: null, surplusProtocolBps: null, leftoverReceiver: null, lockBps: null, feeKeyOwner: null,
  };
  const { proxy, revoke } = Proxy.revocable({ ...CONFIG }, {});
  revoke();
  const coerced = {
    venue: [CONFIG.venue], surplusCreatorBps: "3333", surplusProtocolBps: 6_667n,
    leftoverReceiver: { toString: () => "treasury" }, lockBps: true, feeKeyOwner: new String("split"),
  };
  for (const bad of [undefined, null, "damm-v2", {}, Object.create(CONFIG), proxy, coerced]) {
    const result = accepted(view({ config: bad as MigrationConfig }));
    assert.deepEqual([result.status, result.plan], ["not-ready", null]);
    assert.deepEqual(result.policy, nothing);
    assert.deepEqual(result.configErrors.map(error => error.code), all);
  }
});

test("missing or unusable graduation evidence is unknown, never ready", () => {
  assertUnknown(view({ graduation: null }), "no-evidence", null);
  assertUnknown(view({ graduation: undefined as unknown as null }), "no-evidence", null);
  const cases: readonly (readonly [Record<string, unknown>, string, number | null])[] = [
    [{ network: "localnet" }, "wrong-network", null],
    [{ network: "mainnet-beta" }, "wrong-network", null],
    [{ mint: OTHER }, "wrong-mint", null],
    [{ mint: undefined }, "wrong-mint", null],
    [{ commitment: "processed" }, "not-finalized", null],
    [{ commitment: "confirmed" }, "not-finalized", null],
    [{ commitment: undefined }, "not-finalized", null],
    [{ slot: 0 }, "malformed-evidence", null],
    [{ slot: SLOT - 0.5 }, "malformed-evidence", null],
    [{ slot: String(SLOT) }, "malformed-evidence", null],
    [{ status: "unknown" }, "status-unknown", SLOT],
    [{ status: "graduated" }, "status-unknown", SLOT],
    [{ status: undefined }, "status-unknown", SLOT],
    [{ amounts: null }, "malformed-evidence", SLOT],
    [{ amounts: undefined }, "malformed-evidence", SLOT],
  ];
  for (const [change, reason, slot] of cases) assertUnknown(view({ graduation: reading(change) }), reason, slot);
  for (const evidence of [true, "finalized", {}, []]) {
    assertUnknown(view({ graduation: evidence as unknown as LaunchGraduationEvidence }), "wrong-network", null);
  }
});

test("a completed curve without every exact amount is unknown", () => {
  for (const field of ["quoteReserveLamports", "thresholdLamports", "leftoverBase", "poolBase"] as const) {
    for (const value of [undefined, null, -1n, U64_MAX + 1n, Number(AMOUNTS[field]), String(AMOUNTS[field])]) {
      assertUnknown(view({ graduation: reading({ amounts: { ...AMOUNTS, [field]: value } }) }), "malformed-evidence", SLOT);
    }
  }
  // An account that was never written has a threshold of 0, and any reserve would reach it.
  assertUnknown(view({ graduation: reading({ amounts: { ...AMOUNTS, thresholdLamports: 0n } }) }), "malformed-evidence", SLOT);
  assertUnknown(view({
    graduation: reading({ amounts: { ...AMOUNTS, quoteReserveLamports: AMOUNTS.thresholdLamports - 1n } }),
  }), "reserve-below-threshold", SLOT);
});

test("a curve that still takes trades is not ready, whatever its amounts say", () => {
  for (const amounts of [undefined, AMOUNTS]) {
    assert.deepEqual({ ...view({ graduation: reading({ status: "funding", amounts }) }) }, {
      ...FACTS, status: "not-ready", graduation: "not-graduated", plan: null,
    });
  }
});

test("an old reading of a completed curve verifies the graduation and is not ready", () => {
  const last = SLOT + LAUNCH_GRADUATION_STALE_AFTER_SLOTS;
  assert.equal(accepted(view({ asOfSlot: last })).status, "ready");
  assertUnknown(view({ asOfSlot: last + 1 }), "stale-evidence", SLOT, "verified");
  // An old reading of an open curve proves nothing about now. It may have graduated since.
  const open = reading({ status: "funding" });
  assert.equal(accepted(view({ asOfSlot: last, graduation: open })).status, "not-ready");
  assertUnknown(view({ asOfSlot: last + 1, graduation: open }), "stale-evidence", SLOT);
  for (const asOfSlot of [SLOT - 1, 0, NaN, Infinity, SLOT + 0.5, String(SLOT), undefined]) {
    assertUnknown(view({ asOfSlot: asOfSlot as number }), "age-unknown", SLOT, "verified");
    assertUnknown(view({ asOfSlot: asOfSlot as number, graduation: open }), "age-unknown", SLOT);
  }
});

test("a launch that has migrated is never ready again, however old the reading", () => {
  for (const asOfSlot of [SLOT, SLOT * 1_000, undefined]) {
    // The account may be drained by then, so its amounts are not judged.
    for (const amounts of [undefined, AMOUNTS, { ...AMOUNTS, quoteReserveLamports: 0n }]) {
      const graduation = reading({ status: "migrated", amounts });
      assert.deepEqual({ ...view({ asOfSlot: asOfSlot as number, graduation }) }, {
        ...FACTS, status: "migrated", graduation: "verified", plan: null,
      });
    }
  }
  assertUnknown(view({ graduation: reading({ status: "migrated", commitment: "confirmed" }) }), "not-finalized", null);
});

test("unknown evidence stays unknown beside an invalid config, and the errors are still listed", () => {
  const invalid = config({ lockBps: -1 });
  const stale = { config: invalid, asOfSlot: SLOT + LAUNCH_GRADUATION_STALE_AFTER_SLOTS + 1 };
  for (const change of [{ config: invalid, graduation: null }, stale]) {
    const result = accepted(view(change));
    assert.deepEqual([result.status, result.plan], ["unknown", null]);
    assert.deepEqual(result.configErrors.map(error => error.code), ["lock-bps-out-of-range"]);
  }
});

test("another network and a malformed mint are refused outright", () => {
  for (const network of ["mainnet-beta", "mainnet", "testnet", "Devnet", "", undefined, ["devnet"]]) {
    const evidence = reading({ network });
    assert.deepEqual({ ...view({ network: network as "devnet", graduation: evidence }) }, { ok: false, reason: "network-not-allowed" });
  }
  // Two missing mints are equal, and so are two empty addresses. Neither names a launch.
  for (const mint of [undefined, null, "", "1".repeat(32), MINT + "z", MINT.replace("z", "0"), " " + MINT, MINT + "\n", [MINT]]) {
    assert.deepEqual({ ...view({ mint: mint as string, graduation: reading({ mint }) }) }, { ok: false, reason: "mint-malformed" });
  }
  for (const nothing of [undefined, null, "devnet"]) {
    assert.deepEqual({ ...viewLaunchMigrationReadiness(nothing as unknown as LaunchMigrationRequest) },
      { ok: false, reason: "network-not-allowed" });
  }
});

/** An object whose fields are getters. The first read gives `first`, every later one gives `later`. */
function shifting(first: object, later: object, reads: Map<string, number>, prefix: string): object {
  const target = {};
  for (const name of Object.keys(first)) {
    Object.defineProperty(target, name, {
      enumerable: true,
      get() {
        const at = prefix + name;
        const count = (reads.get(at) ?? 0) + 1;
        reads.set(at, count);
        return (count === 1 ? first : later)[name as never];
      },
    });
  }
  return target;
}

test("each caller field is read once, so what was checked is what is shown and planned", () => {
  const reads = new Map<string, number>();
  const fee = { quoteLamports: 13n, baseAmount: 0n };
  const venueFee = shifting(fee, { quoteLamports: 0n, baseAmount: -1n }, reads, "fee.");
  const amounts = shifting(AMOUNTS, { ...AMOUNTS, leftoverBase: 1n, quoteReserveLamports: 0n }, reads, "amounts.");
  const graduation = shifting({ ...COMPLETED, amounts, venueFee },
    reading({ mint: OTHER, slot: 1, amounts: null }), reads, "graduation.");
  const named = shifting(CONFIG,
    config({ venue: "cpmm", leftoverReceiver: "creator", feeKeyOwner: "platform", lockBps: 0 }), reads, "config.");
  const asked = shifting(request({ graduation: graduation as LaunchGraduationEvidence, config: named as MigrationConfig }),
    request({ network: "localnet", mint: OTHER, asOfSlot: 1, graduation: null }), reads, "request.");
  const result = accepted(viewLaunchMigrationReadiness(asked as LaunchMigrationRequest));
  assert.deepEqual({ ...result }, {
    ...FACTS, venueFee: { status: "observed", ...fee },
    status: "ready", graduation: "verified", plan: planMigration(AMOUNTS, CONFIG),
  });
  assert.ok(Object.isFrozen(result.venueFee));
  assert.equal(reads.size, 5 + 7 + 4 + 6 + 2);
  assert.deepEqual([...reads].filter(([, count]) => count !== 1), []);
});

test("inherited, throwing and later changed input never makes a launch ready", () => {
  const inherited = Object.create(COMPLETED) as LaunchGraduationEvidence;
  assertUnknown(view({ graduation: inherited }), "wrong-network", null);
  assertUnknown(view({ graduation: reading({ amounts: Object.create(AMOUNTS) }) }), "malformed-evidence", SLOT);

  const throwing = Object.defineProperty({ ...COMPLETED }, "status", { get() { throw new Error("unreadable"); } });
  assertUnknown(view({ graduation: throwing }), "status-unknown", SLOT);

  // The view keeps its own copy, so a caller that edits its config afterwards changes nothing.
  const editable = { ...CONFIG };
  const result = accepted(view({ config: editable }));
  editable.leftoverReceiver = "creator";
  assert.equal(result.policy.leftoverReceiver, "treasury");
  assert.throws(() => { (result.policy as { leftoverReceiver: string }).leftoverReceiver = "creator"; }, TypeError);
});
