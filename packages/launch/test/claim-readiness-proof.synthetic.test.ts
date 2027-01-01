// A claim is ready only for a known launch and from finalized accruals of that launch.
// Everything is synthetic: no wallet, RPC or clock. The launch fixtures have the shape of @bark/lifecycle's answers.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ClaimLedger, viewLaunchClaimReadiness,
  type ClaimAccrualEvidence, type ClaimBinding, type ClaimBucketReading, type ClaimLaunchPhase, type ClaimLaunchStatus,
  type ClaimPaymentEvidence, type FeeBucket, type LaunchClaimReadiness, type LaunchClaimRequest,
} from "../src/index.js";

const LAUNCH = { network: "devnet", launchId: "synthetic-launch", mint: "SyntheticMint", synthetic: true } as const;
const CREATED = 100, COMPLETED = 200, MIGRATED = 210;
const VAULT = "CreatorVault";
const U64_MAX = 18_446_744_073_709_551_615n;
const NOTICE = "Outcome unknown. Don't retry.";
const MIGRATION_BUCKETS = ["surplusCreator", "surplusProtocol", "leftover"] as const;
const EVERY_BUCKET: readonly FeeBucket[] = ["creator", "protocol", "referral", "holders", "liquidity", ...MIGRATION_BUCKETS];

/** A stand-in with the shape of a signature. It is no real transaction. */
function signature(seed: number): string {
  const digits = "123456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  return digits[seed % 33]! + digits[Math.floor(seed / 33) % 33]! + "z".repeat(86);
}

interface Launch { readonly launch: ClaimLaunchPhase | null; readonly recorded: ClaimLaunchStatus | null }
/** A followed launch: the phase view and the status that it was made from. */
function launchAt(state: string, phase: string, change: Partial<ClaimLaunchStatus> = {}): Launch {
  const recorded = { ...LAUNCH, state, createdSlot: CREATED, migration: null, ...change };
  return { launch: { ...LAUNCH, mint: recorded.mint, phase }, recorded };
}
/** What the lifecycle answers once it follows a launch no longer: the name stays, the chain facts are gone. */
const withoutFacts = (state: string, phase: string) => launchAt(state, phase, { mint: null, createdSlot: null });
const MIDWAY = launchAt("curve-trading", "on-curve");
const MIGRATING = launchAt("migrating", "migrating", { migration: { slot: MIGRATED } });
const GRADUATED = launchAt("graduated", "graduated", { migration: { slot: MIGRATED } });
const REVIEWED = ["incomplete", "awaiting-reconciliation", "failed", "abandoned"].map(state => withoutFacts(state, "review"));

function bound(binding: ClaimBinding | undefined = LAUNCH): ClaimLedger {
  const ledger = new ClaimLedger(binding);
  for (const bucket of EVERY_BUCKET) {
    ledger.setPolicy(bucket, { claimer: "CreatorWallet", permissionless: true, canonicalDestination: VAULT });
  }
  return ledger;
}
function event(seed: number, amount: bigint, change: Partial<ClaimAccrualEvidence> = {}): ClaimAccrualEvidence {
  return {
    network: "devnet", mint: LAUNCH.mint, synthetic: true, slot: 150, commitment: "finalized", outcome: "succeeded",
    signature: signature(seed), eventIndex: 0, amount, ...change,
  };
}
function reading(slot: number, change: Partial<ClaimBucketReading> = {}): ClaimBucketReading {
  return { network: "devnet", mint: LAUNCH.mint, synthetic: true, slot, commitment: "finalized", ...change };
}
function payment(amount: bigint, change: Partial<ClaimPaymentEvidence> = {}): ClaimPaymentEvidence {
  return {
    network: "devnet", synthetic: true, signature: signature(900), slot: 400, commitment: "finalized", outcome: "succeeded",
    destination: VAULT, amount, ...change,
  };
}
/** A ledger whose bucket holds one counted event. */
function funded(bucket: FeeBucket, amount = 7n, slot = 150): ClaimLedger {
  const ledger = bound();
  assert.deepEqual(ledger.accrueObserved(bucket, event(1, amount, { slot })), { ok: true, counted: true });
  return ledger;
}
function view(ledger: ClaimLedger, bucket: FeeBucket, launch: Launch, claim = ledger.openClaim(bucket), change: Partial<LaunchClaimRequest> = {}) {
  return viewLaunchClaimReadiness(ledger, { network: "devnet", bucket, claim, ...launch, ...change });
}
/** What a page decides on. */
function brief(shown: LaunchClaimReadiness): string {
  if (!shown.ok) return "refused: " + shown.reason;
  return shown.status + (shown.status === "unknown" ? " (" + shown.cause + ")" : "") + " " + shown.amount;
}
const books = (ledger: ClaimLedger) => EVERY_BUCKET.map(bucket =>
  [bucket, ledger.balance(bucket), ledger.openClaim(bucket), ledger.accruals(bucket)] as const);
const refused = (reason: string) => ({ ok: false, reason });

// ---------------------------------------------------------------------------------------------------------
// The launch

test("migration surplus is never ready before a recorded migration", () => {
  for (const bucket of MIGRATION_BUCKETS) {
    const ledger = funded(bucket, 7n, COMPLETED);
    for (const [name, launch, expected] of [
      ["half raised", MIDWAY, "not-yet-claimable 7"],
      ["created", launchAt("published", "on-curve"), "not-yet-claimable 7"],
      ["complete", launchAt("graduation-pending", "curve-complete"), "not-yet-claimable 7"],
      // The evidence of a half-written migration is there. The recorded state is not yet.
      ["half written", launchAt("graduation-pending", "migrating", { migration: { slot: MIGRATED } }), "not-yet-claimable 7"],
      // A phase from a newer moment than the status does not open the bucket.
      ["phase ahead", launchAt("curve-trading", "graduated"), "not-yet-claimable 7"],
      ["migrating", MIGRATING, "ready 7"],
      ["graduated", GRADUATED, "ready 7"],
      ["migrated without facts", launchAt("migrating", "migrating"), "unknown (launch-not-verified) null"],
      ["migrated before its creation", launchAt("graduated", "graduated", { migration: { slot: CREATED - 1 } }), "unknown (launch-not-verified) null"],
    ] as const) assert.equal(brief(view(ledger, bucket, launch)), expected, bucket + ", " + name);
    // A migration that has to be reconciled takes the surplus back out of reach.
    for (const launch of REVIEWED) assert.equal(brief(view(ledger, bucket, launch)), "unknown (launch-not-verified) null");
  }
});

test("creator fees are ready mid-curve and stay ready while the feed is stale", () => {
  const ledger = funded("creator");
  ledger.markRead("creator", reading(300));
  const ready = {
    ok: true, ...LAUNCH, bucket: "creator", claim: 1, destination: VAULT, barkFeeBps: 0,
    status: "ready", amount: 7n, readThroughSlot: 300, triggerableBy: "anyone",
  };
  assert.deepEqual(view(ledger, "creator", MIDWAY), ready);
  // The phase view answers this when its curve reading is old, absent or paused. The recorded state is still there.
  const quiet = {
    launch: { ...LAUNCH, phase: "unknown", market: null, slot: null, readings: { curve: "stale", pool: "absent" } },
    recorded: MIDWAY.recorded,
  };
  assert.deepEqual(view(ledger, "creator", quiet), ready);
  for (const launch of [launchAt("published", "on-curve"), launchAt("graduation-pending", "curve-complete"), MIGRATING, GRADUATED]) {
    assert.deepEqual(view(ledger, "creator", launch), ready);
  }
});

test("an unknown launch or one under review has no ready claim", () => {
  const { launch, recorded } = MIDWAY;
  const unknownLaunches: readonly (readonly [string, Launch])[] = [
    ["nothing", { launch: null, recorded: null }], ["no status", { launch, recorded: null }], ["no phase", { launch: null, recorded }],
    ["no record", withoutFacts("unknown", "unknown")],
    // A disputed log still names the launch. Its facts are not used.
    ["disputed", { launch: { ...LAUNCH, mint: null, phase: "unknown" }, recorded }],
    ["malformed status", { launch: { launchId: null, network: null, mint: null, phase: "unknown" }, recorded }],
    ...REVIEWED.map(reviewed => [reviewed.recorded!.state, reviewed] as const),
    // Either of the two is enough, for example when the review began between them.
    ["review in the status", launchAt("awaiting-reconciliation", "on-curve")], ["review in the phase", launchAt("curve-trading", "review")],
    ["a draft", launchAt("draft", "unknown")], ["a direct pool", launchAt("direct-pool-created", "unknown")], ["a new state", launchAt("paused", "on-curve")],
    ["no creation slot", launchAt("curve-trading", "on-curve", { createdSlot: null })],
    ["a bad creation slot", launchAt("curve-trading", "on-curve", { createdSlot: "100" as unknown as number })],
    ["inherited facts", { launch, recorded: Object.create(recorded) as ClaimLaunchStatus }],
  ];
  for (const [name, state] of unknownLaunches) {
    for (const bucket of EVERY_BUCKET) {
      const ledger = funded(bucket);
      ledger.markRead(bucket, reading(300));
      assert.deepEqual(view(ledger, bucket, state), {
        ok: true, ...LAUNCH, bucket, claim: 1, destination: VAULT, barkFeeBps: 0,
        status: "unknown", cause: "launch-not-verified", amount: null, unresolvedClaim: null, notice: null,
      }, name + ", " + bucket);
    }
  }
});

test("a ledger of another mint is refused, and so is any other mix-up", () => {
  const ledger = funded("creator");
  const { launch, recorded } = MIDWAY as { launch: ClaimLaunchPhase; recorded: ClaimLaunchStatus };
  for (const [change, reason] of [
    [{ mint: "OtherMint" }, "wrong-mint"], [{ launchId: "other-launch" }, "wrong-launch"], [{ network: "localnet" }, "wrong-network"],
  ] as const) {
    assert.deepEqual(view(bound({ ...LAUNCH, ...change }), "creator", MIDWAY), refused(reason));
    // One of the two inputs is enough. The other may not say anything.
    assert.deepEqual(view(ledger, "creator", { launch: { ...launch, ...change }, recorded }), refused(reason));
    assert.deepEqual(view(ledger, "creator", { launch: null, recorded: { ...recorded, ...change } }), refused(reason));
  }
  assert.equal(brief(view(ledger, "creator", MIDWAY)), "ready 7");
});

test("a devnet ledger answers nothing on localnet", () => {
  const ledger = funded("creator");
  const local = { launch: { ...MIDWAY.launch!, network: "localnet" }, recorded: { ...MIDWAY.recorded!, network: "localnet" } } as const;
  for (const launch of [MIDWAY, local, { launch: null, recorded: null }]) {
    for (const claim of [1, 2]) assert.deepEqual(view(ledger, "creator", launch, claim, { network: "localnet" }), refused("wrong-network"));
  }
  const before = books(ledger);
  assert.deepEqual(ledger.accrueObserved("creator", event(2, 5n, { network: "localnet" })), refused("wrong-network"));
  assert.deepEqual(ledger.markRead("creator", reading(300, { network: "localnet" })), refused("wrong-network"));
  assert.deepEqual(books(ledger), before);
  ledger.claim("creator", "AnyPayer", VAULT);
  assert.deepEqual(ledger.recordPayment("creator", 1, payment(7n, { network: "localnet" })), refused("wrong-network"));
  assert.equal(brief(view(ledger, "creator", MIDWAY, 1)), "unknown (payment-not-proven) 7");
});

// ---------------------------------------------------------------------------------------------------------
// The accruals

test("a confirmed-only accrual is refused and changes no balance", () => {
  const ledger = funded("creator");
  const before = books(ledger);
  const bad: readonly (readonly [Record<string, unknown>, string])[] = [
    [{ commitment: "confirmed" }, "not-finalized"], [{ commitment: "processed" }, "not-finalized"], [{ commitment: undefined }, "not-finalized"],
    [{ outcome: "failed" }, "not-succeeded"], [{ outcome: "unknown" }, "not-succeeded"], [{ outcome: true }, "not-succeeded"],
    [{ mint: "OtherMint" }, "wrong-mint"], [{ mint: undefined }, "wrong-mint"], [{ network: "mainnet-beta" }, "wrong-network"],
    [{ synthetic: undefined }, "wrong-origin"], [{ synthetic: false }, "wrong-origin"],
    ...[0, -1, 1.5, Number.NaN, 2 ** 53, "150", undefined].map(slot => [{ slot }, "malformed-evidence"] as const),
    ...["", "short", "1".repeat(64), [signature(2)], undefined].map(id => [{ signature: id }, "malformed-evidence"] as const),
    ...[-1, 0.5, 2 ** 53, "0", undefined].map(eventIndex => [{ eventIndex }, "malformed-evidence"] as const),
    ...[-1n, U64_MAX + 1n, 5, "5", null, undefined].map(amount => [{ amount }, "malformed-evidence"] as const),
  ];
  for (const [change, reason] of bad) {
    assert.deepEqual(ledger.accrueObserved("creator", { ...event(2, 5n), ...change } as ClaimAccrualEvidence), refused(reason), JSON.stringify(Object.keys(change)) + reason);
    assert.deepEqual(books(ledger), before);
  }
  for (const nothing of [null, undefined, {}, "finalized", 7]) {
    assert.equal(ledger.accrueObserved("creator", nothing as unknown as ClaimAccrualEvidence).ok, false);
  }
  assert.deepEqual(ledger.accrueObserved("constructor" as FeeBucket, event(2, 5n)), refused("unknown-bucket"));
  assert.deepEqual(new ClaimLedger().accrueObserved("creator", event(2, 5n)), refused("ledger-not-bound"));
  assert.deepEqual(books(ledger), before);
  // Nothing of it was remembered, so the same event counts once it is final.
  assert.deepEqual(ledger.accrueObserved("creator", event(2, U64_MAX)), { ok: true, counted: true });
  assert.equal(ledger.balance("creator"), 7n + U64_MAX);
});

test("a bucket nobody read is unknown, not zero", () => {
  const ledger = bound();
  const unread = {
    ok: true, ...LAUNCH, bucket: "creator", claim: 1, destination: VAULT, barkFeeBps: 0,
    status: "unknown", cause: "accrual-not-read", amount: null, unresolvedClaim: null, notice: null,
  };
  assert.deepEqual(view(ledger, "creator", MIDWAY), unread);
  // A failed, foreign or malformed reading reads nothing, and nor does one that ends before the launch.
  for (const [change, reason] of [
    [{ commitment: "confirmed" }, "not-finalized"], [{ mint: "OtherMint" }, "wrong-mint"], [{ synthetic: undefined }, "wrong-origin"],
    [{ slot: 0 }, "malformed-evidence"], [{ slot: Number.NaN }, "malformed-evidence"],
  ] as const) assert.deepEqual(ledger.markRead("creator", reading(300, change)), refused(reason));
  assert.deepEqual(ledger.markRead("creator", null as unknown as ClaimBucketReading), refused("wrong-network"));
  assert.deepEqual(new ClaimLedger().markRead("creator", reading(300)), refused("ledger-not-bound"));
  assert.deepEqual(new ClaimLedger(LAUNCH).markRead("creator", reading(300)), refused("unknown-bucket"));
  assert.deepEqual(ledger.markRead("creator", reading(CREATED - 1)), { ok: true });
  assert.deepEqual(view(ledger, "creator", MIDWAY), unread);

  assert.deepEqual(ledger.markRead("creator", reading(300)), { ok: true });
  const { cause, unresolvedClaim, notice, ...terms } = unread;
  const empty = { ...terms, status: "not-yet-claimable", amount: 0n, readThroughSlot: 300 };
  assert.deepEqual(view(ledger, "creator", MIDWAY), empty);
  // A late, older reading does not take the mark back.
  assert.deepEqual(ledger.markRead("creator", reading(CREATED - 1)), { ok: true });
  assert.deepEqual(view(ledger, "creator", MIDWAY), empty);
  // One bucket says nothing about the next.
  assert.equal(brief(view(ledger, "holders", MIDWAY)), "unknown (accrual-not-read) null");
  assert.equal(brief(view(ledger, "surplusCreator", GRADUATED)), "unknown (accrual-not-read) null");
});

test("a bucket last read before its migration is unknown after it", () => {
  const halfWritten = launchAt("graduation-pending", "migrating", { migration: { slot: MIGRATED } });
  for (const bucket of MIGRATION_BUCKETS) {
    const ledger = bound();
    ledger.markRead(bucket, reading(MIGRATED - 1));
    // Nothing is left over yet. The empty bucket only waits.
    assert.equal(brief(view(ledger, bucket, MIDWAY)), "not-yet-claimable 0");
    for (const launch of [halfWritten, MIGRATING, GRADUATED]) {
      assert.equal(brief(view(ledger, bucket, launch)), "unknown (accrual-not-read) null", bucket + ", " + launch.recorded!.state);
    }
    ledger.markRead(bucket, reading(MIGRATED));
    for (const launch of [halfWritten, MIGRATING, GRADUATED]) {
      assert.equal(brief(view(ledger, bucket, launch)), "not-yet-claimable 0", bucket + ", " + launch.recorded!.state);
    }
    // Without the slot of the migration, no reading is known to be late enough.
    for (const state of ["migrating", "graduated"]) {
      for (const migration of [null, { slot: CREATED - 1 }]) {
        assert.equal(brief(view(ledger, bucket, launchAt(state, state, { migration }))), "unknown (launch-not-verified) null", bucket + ", " + state);
      }
    }
  }
  // The other buckets fill on the curve. For them a reading from before the migration still counts.
  const ledger = bound();
  ledger.markRead("creator", reading(MIGRATED - 1));
  assert.equal(brief(view(ledger, "creator", GRADUATED)), "not-yet-claimable 0");
});

test("one accrual event counts once", () => {
  const ledger = funded("creator");
  for (let again = 0; again < 3; again++) {
    assert.deepEqual(ledger.accrueObserved("creator", event(1, 7n)), { ok: true, counted: false });
  }
  // The same event with other facts contradicts itself. What was counted first stays.
  assert.deepEqual(ledger.accrueObserved("creator", event(1, 8n)), refused("event-conflict"));
  assert.deepEqual(ledger.accrueObserved("creator", event(1, 7n, { slot: 120 })), refused("event-conflict"));
  assert.equal(ledger.balance("creator"), 7n);
  assert.deepEqual(ledger.accruals("creator"), { unproven: false, firstSlot: 150, readThroughSlot: null });

  // Another trade in the same transaction is another event, and one trade may pay several buckets.
  assert.deepEqual(ledger.accrueObserved("creator", event(1, 7n, { eventIndex: 1 })), { ok: true, counted: true });
  assert.deepEqual(ledger.accrueObserved("holders", event(1, 3n)), { ok: true, counted: true });
  assert.deepEqual([ledger.balance("creator"), ledger.balance("holders"), ledger.total()], [14n, 3n, 17n]);

  // Once claimed, the event still does not count again.
  assert.equal(ledger.claim("creator", "AnyPayer", VAULT).ok, true);
  assert.deepEqual(ledger.accrueObserved("creator", event(1, 7n)), { ok: true, counted: false });
  assert.equal(ledger.balance("creator"), 0n);

  // An event that added nothing is remembered as such. It leaves the owner open, like a plain zero.
  assert.deepEqual(ledger.accrueObserved("referral", event(5, 0n)), { ok: true, counted: true });
  assert.deepEqual(ledger.accrueObserved("referral", event(5, 1n)), refused("event-conflict"));
  ledger.setPolicy("referral", { claimer: "Partner", permissionless: false, canonicalDestination: "PartnerVault" });
  assert.equal(ledger.balance("referral"), 0n);
});

test("a plain accrual leaves its bucket unproven for good", () => {
  const ledger = funded("creator");
  ledger.markRead("creator", reading(300));
  ledger.accrue("creator", 0n);
  assert.equal(brief(view(ledger, "creator", MIDWAY)), "ready 7");
  assert.throws(() => ledger.accrue("creator", -1n), /negative/);
  assert.equal(brief(view(ledger, "creator", MIDWAY)), "ready 7");

  ledger.accrue("creator", 5n);
  const doubtful = "unknown (accrual-not-proven) null";
  assert.equal(brief(view(ledger, "creator", MIDWAY)), doubtful);
  assert.deepEqual(ledger.claim("creator", "AnyPayer", VAULT), { ok: true, amount: 12n });
  // The payment is proof of its own. The bucket stays unproven, even once it is empty and read.
  assert.deepEqual(ledger.recordPayment("creator", 1, payment(12n, { slot: 140 })), { ok: true });
  assert.equal(brief(view(ledger, "creator", MIDWAY, 1)), "paid 12");
  ledger.markRead("creator", reading(500));
  assert.equal(brief(view(ledger, "creator", MIDWAY)), doubtful);
  ledger.accrueObserved("creator", event(2, 9n));
  assert.equal(brief(view(ledger, "creator", MIDWAY)), doubtful);
  // The other buckets keep their proof.
  ledger.accrueObserved("holders", event(2, 3n));
  assert.equal(brief(view(ledger, "holders", MIDWAY)), "ready 3");
});

test("an accrual from before the launch existed proves nothing", () => {
  for (const [slot, expected] of [[CREATED, "ready 7"], [CREATED - 1, "unknown (accrual-not-proven) null"]] as const) {
    assert.equal(brief(view(funded("creator", 7n, slot), "creator", MIDWAY)), expected);
  }
  // One such event among good ones is enough, in any order.
  const ledger = funded("creator");
  ledger.accrueObserved("creator", event(2, 1n, { slot: CREATED - 1 }));
  ledger.accrueObserved("creator", event(3, 1n, { slot: 300 }));
  assert.equal(brief(view(ledger, "creator", MIDWAY)), "unknown (accrual-not-proven) null");
});

// ---------------------------------------------------------------------------------------------------------
// The payments

test("a payment before the launch existed is not paid", () => {
  const paidAt = (bucket: FeeBucket, slot: number, accruedAt = CREATED) => {
    const ledger = funded(bucket, 7n, accruedAt);
    ledger.claim(bucket, "AnyPayer", VAULT);
    assert.deepEqual(ledger.recordPayment(bucket, 1, payment(7n, { slot })), { ok: true });
    return ledger;
  };
  const early = paidAt("creator", CREATED - 1);
  assert.deepEqual(view(early, "creator", MIDWAY, 1), {
    ok: true, ...LAUNCH, bucket: "creator", claim: 1, destination: VAULT, barkFeeBps: 0,
    status: "unknown", cause: "payment-not-proven", amount: 7n, unresolvedClaim: 1, notice: NOTICE,
  });
  // The next claim waits for it, with the same warning.
  early.accrueObserved("creator", event(2, 9n));
  assert.deepEqual(view(early, "creator", MIDWAY), {
    ok: true, ...LAUNCH, bucket: "creator", claim: 2, destination: VAULT, barkFeeBps: 0,
    status: "unknown", cause: "payment-not-proven", amount: null, unresolvedClaim: 1, notice: NOTICE,
  });
  assert.equal(brief(view(paidAt("creator", CREATED), "creator", MIDWAY, 1)), "paid 7");
  // Nor can a payment be older than every fee that it could have paid.
  assert.equal(brief(view(paidAt("creator", 149, 150), "creator", MIDWAY, 1)), "unknown (payment-not-proven) 7");
  assert.equal(brief(view(paidAt("creator", 150, 150), "creator", MIDWAY, 1)), "paid 7");

  // What the migration leaves over cannot have been paid before it, or while none is recorded.
  for (const bucket of MIGRATION_BUCKETS) {
    for (const launch of [MIGRATING, GRADUATED]) {
      assert.equal(brief(view(paidAt(bucket, MIGRATED - 1), bucket, launch, 1)), "unknown (payment-not-proven) 7");
      assert.equal(brief(view(paidAt(bucket, MIGRATED), bucket, launch, 1)), "paid 7");
    }
    assert.equal(brief(view(paidAt(bucket, 400), bucket, MIDWAY, 1)), "unknown (payment-not-proven) 7");
  }
});

test("a valid paid claim stays paid while the launch is reviewed", () => {
  const ledger = funded("creator");
  ledger.claim("creator", "AnyPayer", VAULT);
  ledger.recordPayment("creator", 1, payment(7n));
  ledger.accrueObserved("creator", event(2, 9n, { slot: 410 }));
  const paid = {
    ok: true, ...LAUNCH, bucket: "creator", claim: 1, destination: VAULT, barkFeeBps: 0,
    status: "paid", amount: 7n, payment: { network: "devnet", signature: signature(900), slot: 400 },
  };
  for (const launch of [MIDWAY, GRADUATED, ...REVIEWED, withoutFacts("unknown", "unknown"), { launch: null, recorded: null }]) {
    assert.deepEqual(view(ledger, "creator", launch, 1), paid);
  }
  assert.equal(brief(view(ledger, "creator", MIDWAY)), "ready 9");
  for (const launch of REVIEWED) assert.equal(brief(view(ledger, "creator", launch)), "unknown (launch-not-verified) null");

  // Losing the creation slot does not turn a payment that is too old into a good one.
  const early = funded("creator");
  early.claim("creator", "AnyPayer", VAULT);
  early.recordPayment("creator", 1, payment(7n, { slot: CREATED - 1 }));
  for (const launch of [MIDWAY, ...REVIEWED]) assert.equal(brief(view(early, "creator", launch, 1)), "unknown (payment-not-proven) 7");

  // Without the recorded migration nothing dates a surplus payment. Without any proven accrual nothing dates a creator's.
  const surplus = funded("surplusCreator");
  surplus.claim("surplusCreator", "AnyPayer", VAULT);
  surplus.recordPayment("surplusCreator", 1, payment(7n));
  assert.equal(brief(view(surplus, "surplusCreator", MIGRATING, 1)), "paid 7");
  const plain = bound();
  plain.accrue("creator", 7n);
  plain.claim("creator", "AnyPayer", VAULT);
  plain.recordPayment("creator", 1, payment(7n));
  assert.equal(brief(view(plain, "creator", MIDWAY, 1)), "paid 7");
  for (const [undated, bucket] of [[surplus, "surplusCreator"], [plain, "creator"]] as const) {
    const shown = view(undated, bucket, REVIEWED[0]!, 1);
    assert.equal(brief(shown), "unknown (launch-not-verified) 7");
    assert.ok(shown.ok && shown.status === "unknown" && shown.notice === NOTICE && shown.unresolvedClaim === 1);
  }
});

// ---------------------------------------------------------------------------------------------------------
// The binding and the origin

test("a binding is checked, copied and frozen", () => {
  const given = { ...LAUNCH } as { -readonly [K in keyof ClaimBinding]: ClaimBinding[K] };
  const ledger = bound(given);
  given.mint = "OtherMint";
  given.network = "localnet";
  assert.deepEqual(ledger.binding, LAUNCH);
  assert.ok(Object.isFrozen(ledger.binding));
  assert.equal(new ClaimLedger().binding, null);
  for (const change of [
    { network: "mainnet-beta" }, { network: undefined }, { launchId: "" }, { launchId: 7 }, { mint: "" }, { mint: undefined }, { synthetic: false },
  ]) assert.throws(() => new ClaimLedger({ ...LAUNCH, ...change } as ClaimBinding), TypeError);
  assert.throws(() => new ClaimLedger(null as unknown as ClaimBinding), TypeError);
  assert.throws(() => new ClaimLedger(Object.create(LAUNCH) as ClaimBinding), TypeError);
});

test("synthetic and observed evidence never mix, and the view labels it", () => {
  const { synthetic: _, ...observedBinding } = LAUNCH;
  const observed = bound(observedBinding);
  const real = <T extends object>(evidence: T) => ({ ...evidence, synthetic: undefined });
  assert.deepEqual(observed.accrueObserved("creator", event(1, 7n)), refused("wrong-origin"));
  assert.deepEqual(observed.markRead("creator", reading(300)), refused("wrong-origin"));
  assert.deepEqual(observed.accrueObserved("creator", real(event(1, 7n))), { ok: true, counted: true });
  const plain = { launch: real(MIDWAY.launch!), recorded: real(MIDWAY.recorded!) };
  const shown = view(observed, "creator", plain);
  assert.equal(brief(shown), "ready 7");
  assert.equal("synthetic" in shown, false);
  // A synthetic launch does not vouch for observed fees. Nor does a synthetic ledger answer for an observed launch.
  for (const [ledger, launch] of [[observed, MIDWAY], [observed, { ...plain, launch: MIDWAY.launch }], [funded("creator"), plain]] as const) {
    const mixed = view(ledger, "creator", launch);
    assert.equal(brief(mixed), "unknown (launch-not-verified) null");
    assert.ok(mixed.ok && mixed.synthetic === true);
  }
  observed.claim("creator", "AnyPayer", VAULT);
  assert.deepEqual(observed.recordPayment("creator", 1, payment(7n)), refused("wrong-origin"));
  assert.deepEqual(observed.recordPayment("creator", 1, real(payment(7n))), { ok: true });
  assert.equal(brief(view(observed, "creator", plain, 1)), "paid 7");
});

test("each field of an accrual or a reading is read once and never inherited", () => {
  const flipping = (fields: object) => {
    const reads: string[] = [];
    const source = {};
    for (const [name, value] of Object.entries(fields)) {
      Object.defineProperty(source, name, { enumerable: true, get: () => { reads.push(name); return reads.indexOf(name) === reads.length - 1 ? value : "changed"; } });
    }
    return { source, reads };
  };
  const ledger = bound();
  const accrual = flipping(event(1, 7n)), read = flipping(reading(300));
  assert.deepEqual(ledger.accrueObserved("creator", accrual.source as ClaimAccrualEvidence), { ok: true, counted: true });
  assert.deepEqual(ledger.markRead("creator", read.source as ClaimBucketReading), { ok: true });
  assert.deepEqual([accrual.reads, read.reads], [Object.keys(event(1, 7n)), Object.keys(reading(300))]);
  const before = books(ledger);
  assert.deepEqual(ledger.accrueObserved("creator", Object.create(event(2, 7n)) as ClaimAccrualEvidence), refused("wrong-network"));
  assert.deepEqual(ledger.markRead("creator", Object.create(reading(900)) as ClaimBucketReading), refused("wrong-network"));
  assert.deepEqual(books(ledger), before);
});

// ---------------------------------------------------------------------------------------------------------
// Conservation

/** A fixed linear congruential sequence. */
function sequence(seed: number) {
  let state = seed;
  return (limit: number) => { state = (state * 48_271) % 2_147_483_647; return state % limit; };
}

test("the same evidence gives the same answers in any order, and after a restart", () => {
  const next = sequence(20_270_101);
  const delivered = Array.from({ length: 40 }, (_, at) => event(at, BigInt(next(1_000)), { slot: CREATED + next(300), eventIndex: next(3) }));
  const marks = [320, 500, 410].map(slot => reading(slot));
  const answers = Array.from({ length: 5 }, (_, round) => {
    const order: (ClaimAccrualEvidence | ClaimBucketReading)[] = [...delivered, ...marks, ...delivered.slice(0, round * 8)];
    for (let at = order.length - 1; round > 0 && at > 0; at--) {
      const other = next(at + 1);
      [order[at], order[other]] = [order[other]!, order[at]!];
    }
    const ledger = bound();
    for (const item of order) {
      assert.equal("amount" in item ? ledger.accrueObserved("creator", item).ok : ledger.markRead("creator", item).ok, true);
    }
    return [books(ledger), view(ledger, "creator", MIDWAY)];
  });
  const total = delivered.reduce((sum, { amount }) => sum + amount, 0n);
  for (const answer of answers) assert.deepEqual(answer, answers[0]);
  assert.equal(brief(answers[0]![1] as LaunchClaimReadiness), "ready " + total);
  assert.equal(bound().balance("creator"), 0n);
});

test("ready plus released plus paid equals the exact sum of all finalized accruals", () => {
  const next = sequence(68_203);
  const buckets = ["creator", "holders", "surplusCreator", "leftover"] as const;
  const ledger = bound();
  // The model: what was finalized, by event, and the claims in order. It knows nothing of the ledger's own sums.
  const model = buckets.map(bucket => ({ bucket, events: new Map<number, bigint>(), claims: [] as { amount: bigint; paid: boolean }[] }));
  const seen = { ready: 0, paid: 0, "not-yet-claimable": 0, unknown: 0 };
  let payments = 0;
  for (const { bucket } of model) ledger.markRead(bucket, reading(300));
  const settle = (at: (typeof model)[number], claim: number) => {
    const entry = at.claims[claim - 1]!;
    assert.deepEqual(ledger.recordPayment(at.bucket, claim, payment(entry.amount, { signature: signature(payments++) })), { ok: true });
    entry.paid = true;
  };
  const check = (at: (typeof model)[number]) => {
    const accrued = [...at.events.values()].reduce((sum, amount) => sum + amount, 0n);
    const blocked = at.claims.some(({ paid }) => !paid);
    const sums = { ready: 0n, released: 0n, paid: 0n };
    at.claims.forEach((entry, position) => {
      const shown = view(ledger, at.bucket, GRADUATED, position + 1);
      assert.equal(brief(shown), (entry.paid ? "paid " : "unknown (payment-not-proven) ") + entry.amount);
      assert.ok(shown.ok);
      seen[shown.status]++;
      sums[entry.paid ? "paid" : "released"] += entry.amount;
    });
    const open = view(ledger, at.bucket, GRADUATED);
    assert.ok(open.ok);
    seen[open.status]++;
    // While a payment is in doubt the view names no open amount, so the ledger's balance stands in for it.
    assert.equal(open.status, blocked ? "unknown" : ledger.balance(at.bucket) > 0n ? "ready" : "not-yet-claimable");
    sums.ready = open.amount ?? ledger.balance(at.bucket);
    assert.equal(sums.ready + sums.released + sums.paid, accrued);
  };

  for (let step = 0; step < 800; step++) {
    const at = model[next(model.length)]!;
    const seed = next(300);
    const known = at.events.get(seed);
    const action = next(8);
    if (action < 2) {
      const amount = known ?? (next(5) === 0 ? 0n : 9_007_199_254_740_993n + BigInt(next(1_000)));
      assert.deepEqual(ledger.accrueObserved(at.bucket, event(seed, amount)), { ok: true, counted: known === undefined });
      at.events.set(seed, amount);
    } else if (action === 2) {
      const change = ([{ commitment: "confirmed" }, { outcome: "failed" }, { mint: "OtherMint" }, { network: "localnet" }] as const)[next(4)]!;
      assert.equal(ledger.accrueObserved(at.bucket, event(seed, 5n, change)).ok, false);
      if (known !== undefined) assert.deepEqual(ledger.accrueObserved(at.bucket, event(seed, known + 1n)), refused("event-conflict"));
    } else if (action < 5) {
      const balance = ledger.balance(at.bucket);
      const amount = next(2) === 0 ? balance : balance / 3n;
      if (ledger.claim(at.bucket, "AnyPayer", VAULT, amount).ok) at.claims.push({ amount, paid: false });
    } else {
      const waiting = at.claims.flatMap(({ paid }, position) => paid ? [] : [position + 1]);
      if (waiting.length > 0) settle(at, waiting[next(waiting.length)]!);
    }
    check(at);
  }
  // In the end everything is settled, and the views alone account for every unit.
  for (const at of model) {
    at.claims.forEach(({ paid }, position) => { if (!paid) settle(at, position + 1); });
    check(at);
    assert.notEqual(view(ledger, at.bucket, GRADUATED).ok && brief(view(ledger, at.bucket, GRADUATED)).startsWith("unknown"), true);
  }
  for (const count of Object.values(seen)) assert.ok(count > 10, JSON.stringify(seen));
});
