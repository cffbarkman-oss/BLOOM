// Synthetic ledgers, accounts, accruals and payment evidence. No wallet, RPC or clock.
// The launch is a healthy one throughout. What happens when it is not is in claim-readiness-proof.synthetic.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ClaimLedger, toClaimPolicies, viewLaunchClaimReadiness,
  type ClaimPaymentEvidence, type FeeBucket, type FeeRoute, type LaunchClaimReadiness, type LaunchClaimRequest,
} from "../src/index.js";

const VAULT = "CreatorVault";
const OTHER = "StrangerVault";
const NOTICE = "Outcome unknown. Don't retry.";
const BEYOND_DOUBLE = 9_007_199_254_740_993n;
const LAUNCH = { network: "devnet", launchId: "synthetic-launch", mint: "SyntheticMint", synthetic: true } as const;
const READ_THROUGH = 400;
const ON_CURVE = {
  launch: { ...LAUNCH, phase: "on-curve" }, recorded: { ...LAUNCH, state: "curve-trading", createdSlot: 100, migration: null },
} as const;
const GRADUATED = {
  launch: { ...LAUNCH, phase: "graduated" },
  recorded: { ...LAUNCH, state: "graduated", createdSlot: 100, migration: { slot: 200 } },
} as const;

/** A stand-in with the shape of a signature. It is no real transaction. */
function signature(seed: number): string {
  return "123456789"[seed % 9] + "ABCDEFGH"[seed % 8] + "z".repeat(86);
}

/** Counts a new finalized event. Each has its own position in one synthetic transaction. */
let events = 0;
function accrue(ledger: ClaimLedger, bucket: FeeBucket, amount: bigint): void {
  assert.deepEqual(ledger.accrueObserved(bucket, {
    network: "devnet", mint: LAUNCH.mint, synthetic: true, slot: 300, commitment: "finalized", outcome: "succeeded",
    signature: signature(8), eventIndex: events++, amount,
  }), { ok: true, counted: true });
}
function read(ledger: ClaimLedger, bucket: FeeBucket): void {
  assert.deepEqual(ledger.markRead(bucket, {
    network: "devnet", mint: LAUNCH.mint, synthetic: true, slot: READ_THROUGH, commitment: "finalized",
  }), { ok: true });
}

function creatorLedger(accrued = 0n, permissionless = true): ClaimLedger {
  const ledger = new ClaimLedger(LAUNCH);
  ledger.setPolicy("creator", { claimer: "CreatorWallet", permissionless, canonicalDestination: VAULT });
  if (accrued > 0n) accrue(ledger, "creator", accrued);
  read(ledger, "creator");
  return ledger;
}

function release(ledger: ClaimLedger, amount?: bigint): number {
  const claim = ledger.openClaim("creator");
  assert.equal(ledger.claim("creator", "CreatorWallet", VAULT, amount).ok, true);
  assert.equal(ledger.openClaim("creator"), claim + 1);
  return claim;
}

function proof(amount: bigint, change: Partial<ClaimPaymentEvidence> = {}): ClaimPaymentEvidence {
  return {
    network: "devnet", signature: signature(0), slot: 420, commitment: "finalized", outcome: "succeeded",
    destination: VAULT, amount, synthetic: true, ...change,
  };
}

function view(ledger: ClaimLedger, claim: number, change: Partial<LaunchClaimRequest> = {}): LaunchClaimReadiness {
  return viewLaunchClaimReadiness(ledger, { network: "devnet", bucket: "creator", claim, ...ON_CURVE, ...change });
}

function terms(claim: number) {
  return { ok: true, ...LAUNCH, bucket: "creator", claim, destination: VAULT, barkFeeBps: 0 } as const;
}
const ready = (claim: number, amount: bigint) =>
  ({ ...terms(claim), status: "ready", amount, readThroughSlot: READ_THROUGH, triggerableBy: "anyone" }) as const;
const paid = (claim: number, amount: bigint, change: Partial<ClaimPaymentEvidence> = {}) => {
  const { network, signature: id, slot } = proof(amount, change);
  return { ...terms(claim), status: "paid", amount, payment: { network, signature: id, slot } } as const;
};
const unknown = (claim: number, amount: bigint | null, unresolvedClaim = claim) =>
  ({ ...terms(claim), status: "unknown", cause: "payment-not-proven", amount, unresolvedClaim, notice: NOTICE }) as const;
const empty = (claim: number) =>
  ({ ...terms(claim), status: "not-yet-claimable", amount: 0n, readThroughSlot: READ_THROUGH }) as const;
const refused = (reason: string) => ({ ok: false, reason });

test("a ready claim names the policy destination", () => {
  const ledger = creatorLedger(BEYOND_DOUBLE);
  assert.deepEqual(view(ledger, 1), ready(1, BEYOND_DOUBLE));
  assert.deepEqual(view(ledger, 1, { destination: VAULT }), ready(1, BEYOND_DOUBLE));

  // Only the claimer may start this one. It still pays the vault, not the claimer's wallet.
  const closed = view(creatorLedger(5n, false), 1);
  assert.deepEqual(closed, { ...ready(1, 5n), triggerableBy: "claimer" });
  assert.doesNotMatch(JSON.stringify(closed, (_, value) => typeof value === "bigint" ? String(value) : value), /CreatorWallet/);

  // What the view names is what the ledger pays, for whoever triggers it.
  assert.deepEqual(ledger.claim("creator", "AnyPayer", VAULT), { ok: true, amount: BEYOND_DOUBLE });
});

test("a holder pool goes from ready through unknown to paid", () => {
  const routes: FeeRoute[] = [
    { id: "protocol", bps: 0, destination: { kind: "wallet", address: "Treasury" }, permissionless: false, bucket: "protocol" },
    { id: "holders", bps: 10_000, destination: { kind: "pda", seeds: ["holders", "mint"] }, permissionless: true, bucket: "holders" },
  ];
  const ledger = new ClaimLedger(LAUNCH);
  for (const [bucket, policy] of toClaimPolicies(routes)) ledger.setPolicy(bucket, policy);
  accrue(ledger, "holders", 77n);
  read(ledger, "holders");
  read(ledger, "protocol");
  const pool = "pda:7:holders,4:mint";
  const shared = { ...terms(1), bucket: "holders", destination: pool };
  assert.deepEqual(view(ledger, 1, { bucket: "holders" }), { ...ready(1, 77n), ...shared });
  assert.equal(ledger.claim("holders", "AnyPayer", pool).ok, true);
  assert.deepEqual(view(ledger, 1, { bucket: "holders" }), { ...unknown(1, 77n), ...shared });
  assert.deepEqual(ledger.recordPayment("holders", 1, proof(77n, { destination: pool })), { ok: true });
  assert.deepEqual(view(ledger, 1, { bucket: "holders" }), { ...paid(1, 77n), ...shared });
  // Bark's own share is zero, so its bucket never has anything to claim.
  assert.deepEqual(view(ledger, 1, { bucket: "protocol" }), { ...empty(1), bucket: "protocol", destination: "Treasury" });
});

test("a paid claim shows paid and is never ready again", () => {
  const ledger = creatorLedger(1_000n);
  assert.equal(release(ledger), 1);
  assert.deepEqual(ledger.recordPayment("creator", 1, proof(1_000n)), { ok: true });
  assert.deepEqual(view(ledger, 1), paid(1, 1_000n));
  assert.deepEqual(view(ledger, 2), empty(2));

  // The same evidence may arrive twice. Late, weaker or different evidence changes nothing.
  assert.deepEqual(ledger.recordPayment("creator", 1, proof(1_000n)), { ok: true });
  for (const [change, reason] of [
    [{ outcome: "unknown" }, "payment-not-proven"], [{ outcome: "failed" }, "payment-not-proven"],
    [{ commitment: "confirmed" }, "payment-not-proven"], [{ signature: signature(1) }, "already-paid"],
    [{ slot: 421 }, "already-paid"], [{ network: "localnet" }, "wrong-network"],
  ] as const) {
    assert.deepEqual(ledger.recordPayment("creator", 1, proof(1_000n, change)), refused(reason));
    assert.deepEqual(view(ledger, 1), paid(1, 1_000n));
  }

  // New fees belong to the next claim, even when the amount is the same.
  accrue(ledger, "creator", 1_000n);
  assert.deepEqual(view(ledger, 1), paid(1, 1_000n));
  assert.deepEqual(view(ledger, 2), ready(2, 1_000n));
  assert.equal(release(ledger, 1n), 2);
  assert.deepEqual(view(ledger, 1), paid(1, 1_000n));
  assert.deepEqual(view(ledger, 2), unknown(2, 1n));
});

test("an unknown payment outcome shows unknown", () => {
  const ledger = creatorLedger(1_000n);
  release(ledger);
  // The balance is zero now, which proves no payment. The open claim is in doubt with it.
  assert.equal(ledger.balance("creator"), 0n);
  assert.deepEqual(view(ledger, 1), unknown(1, 1_000n));
  assert.deepEqual(view(ledger, 2), unknown(2, null, 1));
  accrue(ledger, "creator", 9n);

  const missing = [null, undefined, {}, [], "finalized", 7];
  const changes: Record<string, unknown>[] = [
    { outcome: "unknown" }, { outcome: "failed" }, { outcome: undefined }, { outcome: true },
    { commitment: "processed" }, { commitment: "confirmed" }, { commitment: undefined },
    { network: "mainnet-beta" }, { network: undefined },
    { signature: undefined }, { signature: "" }, { signature: "1".repeat(64) }, { signature: "z".repeat(63) },
    { signature: "z".repeat(89) }, { signature: "0" + "z".repeat(87) }, { signature: "z".repeat(87) + "\n" },
    { signature: [signature(0)] },
    { slot: 0 }, { slot: -1 }, { slot: 1.5 }, { slot: Number.NaN }, { slot: 2 ** 53 }, { slot: "420" }, { slot: 420n },
    { amount: 999n }, { amount: 1_001n }, { amount: 0n }, { amount: -1_000n }, { amount: 1_000 }, { amount: "1000" },
    { amount: undefined },
  ];
  for (const evidence of [...missing, ...changes.map(change => ({ ...proof(1_000n), ...change }))]) {
    assert.equal(ledger.recordPayment("creator", 1, evidence as ClaimPaymentEvidence).ok, false);
    assert.deepEqual(view(ledger, 1), unknown(1, 1_000n));
    assert.deepEqual(view(ledger, 2), unknown(2, null, 1));
  }

  // Proof settles both. Refused evidence did not use the signature up.
  assert.deepEqual(ledger.recordPayment("creator", 1, proof(1_000n)), { ok: true });
  assert.deepEqual(view(ledger, 1), paid(1, 1_000n));
  assert.deepEqual(view(ledger, 2), ready(2, 9n));
});

test("each refusal of payment evidence says why", () => {
  const ledger = creatorLedger(10n);
  release(ledger);
  for (const [change, reason] of [
    [{ network: "mainnet-beta" }, "network-not-allowed"], [{ network: "localnet" }, "wrong-network"],
    [{ synthetic: undefined }, "wrong-origin"], [{ outcome: "unknown" }, "payment-not-proven"],
    [{ commitment: "confirmed" }, "payment-not-proven"], [{ signature: "short" }, "malformed-evidence"],
    [{ slot: 0 }, "malformed-evidence"], [{ destination: OTHER }, "destination-not-canonical"],
    [{ amount: 9n }, "amount-mismatch"],
  ] as const) {
    assert.deepEqual(ledger.recordPayment("creator", 1, { ...proof(10n), ...change } as ClaimPaymentEvidence), refused(reason));
  }
  assert.deepEqual(ledger.recordPayment("leftover", 1, proof(10n)), refused("unknown-bucket"));
  for (const claim of [2, 0, -1, 0.5, Number.NaN, "1" as unknown as number]) {
    assert.deepEqual(ledger.recordPayment("creator", claim, proof(10n)), refused("unknown-claim"));
  }
});

test("a destination different from the policy's is refused", () => {
  const ledger = creatorLedger(40n);
  release(ledger, 10n);
  ledger.recordPayment("creator", 1, proof(10n));
  assert.equal(view(ledger, 1).ok && view(ledger, 2).ok, true);
  const strangers = [OTHER, "CreatorWallet", "", VAULT + " ", VAULT.toLowerCase(), null, [VAULT]];
  const refuses = (claim: number) => {
    for (const destination of strangers) {
      assert.deepEqual(view(ledger, claim, { destination: destination as string }), refused("destination-not-canonical"));
    }
  };
  refuses(1); // paid
  refuses(2); // ready
  release(ledger);
  refuses(2); // unknown
  // A payment that reached another account proves nothing for this claim.
  for (const destination of strangers) {
    assert.deepEqual(ledger.recordPayment("creator", 2, proof(30n, { signature: signature(1), destination: destination as string })),
      refused("destination-not-canonical"));
    assert.deepEqual(view(ledger, 2), unknown(2, 30n));
  }
  assert.deepEqual(ledger.recordPayment("creator", 2, proof(30n, { signature: signature(1) })), { ok: true });
  refuses(3); // not yet claimable
  assert.deepEqual(view(ledger, 3), empty(3));
});

test("a claim with nothing accrued is not yet claimable", () => {
  const ledger = creatorLedger();
  assert.deepEqual(view(ledger, 1), empty(1));
  // No fees have fixed the owner yet, so the view follows a corrected policy.
  ledger.setPolicy("creator", { claimer: "CreatorWallet", permissionless: true, canonicalDestination: OTHER });
  assert.deepEqual(view(ledger, 1), { ...empty(1), destination: OTHER });
  assert.deepEqual(view(ledger, 1, { destination: VAULT }), refused("destination-not-canonical"));
  accrue(ledger, "creator", 1n);
  assert.deepEqual(view(ledger, 1), { ...ready(1, 1n), destination: OTHER });
});

test("the open claim waits for every earlier claim, in any order of proof", () => {
  const ledger = creatorLedger(6n);
  for (const amount of [1n, 2n, 3n]) release(ledger, amount);
  accrue(ledger, "creator", 4n);
  assert.deepEqual(view(ledger, 4), unknown(4, null, 1));
  ledger.recordPayment("creator", 3, proof(3n, { signature: signature(3) }));
  ledger.recordPayment("creator", 1, proof(1n, { signature: signature(1) }));
  assert.deepEqual([1, 2, 3, 4].map(claim => view(ledger, claim)), [
    paid(1, 1n, { signature: signature(1) }), unknown(2, 2n), paid(3, 3n, { signature: signature(3) }), unknown(4, null, 2),
  ]);
  ledger.recordPayment("creator", 2, proof(2n, { signature: signature(2) }));
  assert.deepEqual(view(ledger, 4), ready(4, 4n));
});

test("one transaction proves one claim only, in any bucket", () => {
  const ledger = creatorLedger(20n);
  ledger.setPolicy("surplusCreator", { claimer: "CreatorWallet", permissionless: true, canonicalDestination: VAULT });
  accrue(ledger, "surplusCreator", 10n);
  release(ledger, 10n);
  release(ledger, 10n);
  assert.equal(ledger.claim("surplusCreator", "AnyPayer", VAULT).ok, true);
  assert.deepEqual(ledger.recordPayment("creator", 1, proof(10n)), { ok: true });
  assert.deepEqual(ledger.recordPayment("creator", 2, proof(10n)), refused("signature-already-used"));
  assert.deepEqual(ledger.recordPayment("surplusCreator", 1, proof(10n)), refused("signature-already-used"));
  assert.deepEqual(view(ledger, 2), unknown(2, 10n));
  assert.deepEqual(view(ledger, 1, { bucket: "surplusCreator" }), { ...unknown(1, 10n), bucket: "surplusCreator" });
});

test("mainnet is refused and a localnet payment proves nothing on devnet", () => {
  const ledger = creatorLedger(8n);
  for (const network of ["mainnet-beta", "mainnet", "testnet", "", undefined, null, ["devnet"]]) {
    assert.deepEqual(view(ledger, 1, { network: network as "devnet" }), refused("network-not-allowed"));
  }
  release(ledger, 5n);
  assert.deepEqual(ledger.recordPayment("creator", 1, proof(5n, { network: "localnet" })), refused("wrong-network"));
  assert.deepEqual(view(ledger, 1), unknown(1, 5n));
  assert.deepEqual(view(ledger, 2), unknown(2, null, 1));

  // A ledger without a binding still takes payments of both networks. It names no launch, so nothing is ready or paid.
  const unbound = new ClaimLedger();
  unbound.setPolicy("creator", { claimer: "CreatorWallet", permissionless: true, canonicalDestination: VAULT });
  unbound.accrue("creator", 8n);
  release(unbound, 5n);
  assert.deepEqual(unbound.recordPayment("creator", 1, proof(5n, { network: "localnet" })), { ok: true });
  const unnamed = { launchId: null, mint: null };
  assert.deepEqual(view(unbound, 1), { ...unknown(1, 5n), ...unnamed });
  const elsewhere = { network: "localnet", launch: null, recorded: null } as const;
  const { synthetic: _, ...unlabelled } = { ...unknown(1, 5n), ...unnamed, network: "localnet", cause: "launch-not-verified" };
  assert.deepEqual(view(unbound, 1, elsewhere), unlabelled);
  assert.deepEqual(view(unbound, 2, elsewhere), { ...unlabelled, claim: 2, amount: null });
});

test("a bucket without an owner or a claim that does not exist is refused", () => {
  const ledger = creatorLedger(3n);
  for (const bucket of ["leftover", "constructor", undefined]) {
    assert.deepEqual(view(ledger, 1, { bucket: bucket as FeeBucket }), refused("unknown-bucket"));
  }
  release(ledger, 1n);
  for (const claim of [0, -0, -1, 3, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "1", "2", 2n, undefined, null]) {
    assert.deepEqual(view(ledger, claim as number), refused("unknown-claim"));
  }
  for (const request of [null, undefined, {}, "creator", []]) {
    assert.deepEqual(viewLaunchClaimReadiness(ledger, request as unknown as LaunchClaimRequest), refused("network-not-allowed"));
  }
});

test("caller fields are read once and never inherited", () => {
  /** Answers with the first value once, then with the second. */
  const flipping = (fields: Record<string, readonly [unknown, unknown]>) => {
    const reads: string[] = [];
    const source = {};
    for (const [name, answers] of Object.entries(fields)) {
      Object.defineProperty(source, name, {
        enumerable: true, get: () => { reads.push(name); return answers[reads.filter(read => read === name).length - 1]; },
      });
    }
    return { source, reads };
  };
  const ledger = creatorLedger(6n);
  release(ledger);
  const good = proof(6n);
  const evidence = flipping(Object.fromEntries(Object.entries(good).map(([name, value]) => [name, [value, OTHER]])));
  assert.deepEqual(ledger.recordPayment("creator", 1, evidence.source as ClaimPaymentEvidence), { ok: true });
  assert.deepEqual(evidence.reads, Object.keys(good));
  const launch = flipping({
    network: ["devnet", "localnet"], launchId: [LAUNCH.launchId, OTHER], mint: [LAUNCH.mint, OTHER], synthetic: [true, undefined],
    phase: ["on-curve", "review"],
  });
  const recorded = flipping({
    network: ["devnet", "localnet"], launchId: [LAUNCH.launchId, OTHER], mint: [LAUNCH.mint, OTHER], synthetic: [true, undefined],
    state: ["curve-trading", "failed"], createdSlot: [100, 999], migration: [null, { slot: 1 }],
  });
  const asked = flipping({
    network: ["devnet", "mainnet"], bucket: ["creator", "leftover"], claim: [1, 2], destination: [VAULT, OTHER],
    launch: [launch.source, null], recorded: [recorded.source, null],
  });
  assert.deepEqual(viewLaunchClaimReadiness(ledger, asked.source as LaunchClaimRequest), paid(1, 6n));
  assert.deepEqual(asked.reads, ["network", "bucket", "claim", "destination", "launch", "recorded"]);
  assert.deepEqual(launch.reads, ["network", "launchId", "mint", "synthetic", "phase"]);
  assert.deepEqual(recorded.reads, ["network", "launchId", "mint", "synthetic", "state", "createdSlot", "migration"]);

  accrue(ledger, "creator", 6n);
  release(ledger);
  const inherited = Object.create(proof(6n, { signature: signature(1) })) as ClaimPaymentEvidence;
  assert.deepEqual(ledger.recordPayment("creator", 2, inherited), refused("network-not-allowed"));
  assert.deepEqual(view(ledger, 2), unknown(2, 6n));
  const borrowed = Object.create({ network: "devnet", bucket: "creator", claim: 1 }) as LaunchClaimRequest;
  assert.deepEqual(viewLaunchClaimReadiness(ledger, borrowed), refused("network-not-allowed"));
});

test("the view changes nothing and every result is frozen", () => {
  const ledger = creatorLedger(12n);
  const evidence = proof(5n);
  release(ledger, 5n);
  const before = ledger.releasedClaim("creator", 1);
  ledger.recordPayment("creator", 1, evidence);
  evidence.signature = signature(4);
  assert.deepEqual(before, { amount: 5n, payment: null });
  release(ledger, 4n);
  const books = () => [ledger.balance("creator"), ledger.total(), ledger.openClaim("creator"),
    ledger.releasedClaim("creator", 1), ledger.releasedClaim("creator", 2), ledger.policy("creator"), ledger.accruals("creator")];
  const expected = books();
  const views = [1, 2, 3, 4].map(claim => view(ledger, claim));
  assert.deepEqual(views, [paid(1, 5n), unknown(2, 4n), unknown(3, null, 2), refused("unknown-claim")]);
  assert.deepEqual(books(), expected);
  const [first] = views;
  assert.ok(first.ok && first.status === "paid");
  for (const value of [...views, first.payment, ledger.policy("creator"), ledger.releasedClaim("creator", 1), before,
    ledger.binding, ledger.accruals("creator"), ledger.accruals("leftover")]) {
    assert.ok(Object.isFrozen(value));
  }
});

test("over long histories every unit is ready, paid or unknown and paid never changes", () => {
  // Separate books per bucket, driven by a fixed linear congruential sequence.
  const buckets: FeeBucket[] = ["creator", "holders", "leftover"];
  let state = 20_261_230;
  const next = (limit: number) => { state = (state * 48_271) % 2_147_483_647; return state % limit; };
  const ledger = new ClaimLedger(LAUNCH);
  const books = buckets.map(bucket => ({ bucket, open: 0n, accrued: 0n, claims: [] as { amount: bigint; slot: number }[] }));
  for (const { bucket } of books) {
    ledger.setPolicy(bucket, { claimer: bucket, permissionless: true, canonicalDestination: "vault-" + bucket });
    read(ledger, bucket);
  }
  const digits = "123456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const seen = { ready: 0, paid: 0, "not-yet-claimable": 0, unknown: 0 };
  for (let step = 1; step <= 600; step++) {
    const book = books[next(books.length)];
    const vault = "vault-" + book.bucket;
    const action = next(4);
    if (action === 0) {
      const amount = BEYOND_DOUBLE + BigInt(next(1_000));
      accrue(ledger, book.bucket, amount);
      book.open += amount;
      book.accrued += amount;
    } else if (action === 1 && book.open > 0n) {
      const amount = next(2) === 0 ? book.open : book.open / 3n;
      assert.deepEqual(ledger.claim(book.bucket, "AnyPayer", vault, amount), { ok: true, amount });
      book.open -= amount;
      book.claims.push({ amount, slot: 0 });
    } else if (action > 1 && book.claims.length > 0) {
      const index = next(book.claims.length);
      const claim = book.claims[index];
      const proven = next(3) > 0;
      const result = ledger.recordPayment(book.bucket, index + 1, proof(claim.amount, {
        destination: vault, slot: READ_THROUGH + step, outcome: proven ? "succeeded" : "unknown",
        signature: digits[step % 33] + digits[Math.floor(step / 33)] + "z".repeat(86),
      }));
      assert.equal(result.ok, proven && claim.slot === 0);
      if (result.ok) claim.slot = READ_THROUGH + step;
    }

    let sum = 0n;
    const waiting = book.claims.findIndex(claim => claim.slot === 0);
    for (let claim = 1; claim <= book.claims.length + 1; claim++) {
      const shown = view(ledger, claim, { bucket: book.bucket, ...GRADUATED });
      assert.ok(shown.ok);
      assert.equal(shown.destination, vault);
      seen[shown.status]++;
      const own = book.claims[claim - 1];
      if (own === undefined) {
        assert.equal(shown.status, waiting >= 0 ? "unknown" : book.open > 0n ? "ready" : "not-yet-claimable");
        assert.equal(shown.amount, waiting >= 0 ? null : book.open);
        sum += book.open;
      } else {
        assert.equal(shown.status, own.slot === 0 ? "unknown" : "paid");
        assert.equal(shown.amount, own.amount);
        if (shown.status === "paid") assert.equal(shown.payment.slot, own.slot);
        sum += own.amount;
      }
    }
    assert.equal(sum, book.accrued);
  }
  for (const count of Object.values(seen)) assert.ok(count > 10, JSON.stringify(seen));
});
