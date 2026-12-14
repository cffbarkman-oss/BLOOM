import assert from "node:assert/strict";
import { test } from "node:test";
import { ClaimLedger } from "../src/claims.js";
import {
  assertRoutes,
  routePayout,
  toClaimPolicies,
  validateRoutes,
  type FeeRoute,
  type RouteId,
  type RoutedAmount,
} from "../src/routes.js";

function routes(): FeeRoute[] {
  return [
    { id: "protocol", bps: 4_000, destination: { kind: "wallet", address: "ProtocolTreasury" }, permissionless: false, bucket: "protocol" },
    { id: "creator", bps: 3_000, destination: { kind: "pda", seeds: ["creator-fee", "mint"] }, permissionless: true, bucket: "creator" },
    { id: "referral", bps: 1_500, destination: { kind: "wallet", address: "ReferrerPool" }, permissionless: true, bucket: "referral" },
    { id: "holders", bps: 1_000, destination: { kind: "pda", seeds: ["holder-pool", "mint"] }, permissionless: true, bucket: "holders" },
    { id: "liquidity", bps: 500, destination: { kind: "pda", seeds: ["locked-lp", "pool"] }, permissionless: true, bucket: "liquidity" },
  ];
}

test("a complete route plan validates", () => {
  assert.deepEqual(validateRoutes(routes()), []);
  assert.doesNotThrow(() => assertRoutes(routes()));
  // A 0 bps share is accepted wherever a share above 0 is (owner picks N6 and F1 B, 8 Dec 2026): each
  // route at 0 bps with its share moved to another route, and the protocol route at 0 bps with every
  // other route at 0 bps but one. Each such table also pays out and converts into claim policies.
  for (const zeroed of routes()) {
    const receiver = zeroed.id === "creator" ? "referral" : "creator";
    const table = routes().map((r) => (r.id === zeroed.id ? { ...r, bps: 0 } : r.id === receiver ? { ...r, bps: r.bps + zeroed.bps } : r));
    assert.equal(table.find((r) => r.id === zeroed.id)?.bps, 0);
    assert.deepEqual(validateRoutes(table), [], zeroed.id + " at 0 bps");
    assert.equal(routePayout(1_000_003n, table).find((p) => p.id === zeroed.id)?.amount, 0n);
    assert.equal(toClaimPolicies(table).size, 5);
  }
  for (const only of ["creator", "referral", "holders", "liquidity"]) {
    const table = routes().map((r) => ({ ...r, bps: r.id === only ? 10_000 : 0 }));
    assert.deepEqual(validateRoutes(table), [], "only " + only);
    assert.equal(routePayout(1_000_003n, table).find((p) => p.id === only)?.amount, 1_000_003n);
    assert.deepEqual(validateRoutes(table.map((r) => (r.bps === 0 ? { ...r, bps: -0 } : r))), []);
  }
  // A table need not list every route: the protocol route alone, at any whole share that sums.
  assert.deepEqual(validateRoutes(routes().filter((r) => r.id === "protocol").map((r) => ({ ...r, bps: 10_000 }))), []);
});

test("routes must sum to exactly 10000 bps", () => {
  const short = routes().map((r) => (r.id === "protocol" ? { ...r, bps: 3_900 } : r));
  assert.ok(validateRoutes(short).some((e) => e.code === "routes-do-not-sum"));

  // CLAUDE-money-curve-005: shares that are not whole numbers are refused. Before, 5000.5 + 4999.5
  // summed to 10000 and validated, and the payout failed in the conversion to a bigint.
  const two = (protocol: unknown, creator: unknown) => routes().filter((r) => r.id === "protocol" || r.id === "creator")
    .map((r) => ({ ...r, bps: (r.id === "protocol" ? protocol : creator) as number }));
  const codes = (table: FeeRoute[]) => validateRoutes(table).map((e) => e.code);
  assert.deepEqual(codes(two(5_000, 5_000)), []);
  assert.deepEqual(codes(two(5_000.5, 4_999.5)), ["invalid-bps", "invalid-bps"]);
  assert.deepEqual(codes(two(NaN, 10_000)), ["invalid-bps", "routes-do-not-sum"]);
  assert.deepEqual(codes(two("5000", 5_000)), ["invalid-bps", "routes-do-not-sum"]);
  assert.deepEqual(codes(two(undefined, 10_000)), ["invalid-bps", "routes-do-not-sum"]);
  assert.deepEqual(codes(two(10_000n, 0)), ["invalid-bps", "routes-do-not-sum"]);
  assert.deepEqual(codes(two(Infinity, 0)), ["invalid-bps", "routes-do-not-sum"]);
  assert.deepEqual(codes(two(10_001, -1)), ["negative-bps"]);
  assert.throws(() => routePayout(1_000n, two(5_000.5, 4_999.5)), /invalid fee routes - invalid-bps/);
  assert.throws(() => toClaimPolicies(two(5_000.5, 4_999.5)), /invalid fee routes - invalid-bps/);
  // A table or a route of the wrong type is a named reason, and nothing throws inside the validator.
  for (const notATable of [undefined, null, {}, "routes", 5]) {
    assert.deepEqual(codes(notATable as unknown as FeeRoute[]), ["route-malformed"]);
    assert.throws(() => routePayout(1_000n, notATable as unknown as FeeRoute[]), /invalid fee routes - route-malformed/);
  }
  assert.deepEqual(codes([...routes(), null as unknown as FeeRoute]), ["route-malformed"]);
  assert.deepEqual(codes([...routes(), "creator" as unknown as FeeRoute]), ["route-malformed"]);
});

test("a protocol route is required to absorb rounding", () => {
  const noProtocol: FeeRoute[] = [
    { id: "creator", bps: 4_000, destination: { kind: "pda", seeds: ["creator-fee", "mint"] }, permissionless: true, bucket: "creator" },
    { id: "referral", bps: 3_000, destination: { kind: "wallet", address: "ReferrerPool" }, permissionless: true, bucket: "referral" },
    { id: "holders", bps: 3_000, destination: { kind: "pda", seeds: ["holder-pool"] }, permissionless: true, bucket: "holders" },
  ];
  assert.ok(
    validateRoutes(noProtocol).some((e) => e.code === "missing-protocol" && e.message.includes("dust")),
  );
});

test("duplicate route ids are refused", () => {
  const dup = [...routes(), { ...routes()[1]!, bps: 0 }];
  assert.ok(validateRoutes(dup).some((e) => e.code === "duplicate-route"));

  // CLAUDE-money-curve-006: each bucket is credited by exactly one route, the route of the same name.
  // Before, the referral route could credit the creator bucket: the table validated, toClaimPolicies
  // returned four policies for five routes, and the creator bucket was owned by the referral wallet.
  const codes = (table: FeeRoute[]) => validateRoutes(table).map((e) => e.code);
  const shared = routes().map((r) => (r.id === "referral" ? { ...r, bucket: "creator" as const } : r));
  assert.deepEqual(codes(shared), ["bucket-mismatch", "duplicate-bucket"]);
  assert.throws(() => toClaimPolicies(shared), /invalid fee routes - bucket-mismatch: referral must credit the bucket of the same name, not creator; duplicate-bucket/);
  assert.throws(() => routePayout(1_000n, shared), /bucket-mismatch/);
  // Two routes that swap buckets, and a route that credits a bucket no route is named after.
  const swapped = routes().map((r) => (r.id === "referral" ? { ...r, bucket: "creator" as const } : r.id === "creator" ? { ...r, bucket: "referral" as const } : r));
  assert.deepEqual(codes(swapped), ["bucket-mismatch", "bucket-mismatch"]);
  for (const bucket of ["surplusCreator", "surplusProtocol", "leftover", "treasury", "", undefined, null, 3]) {
    const stray = routes().map((r) => (r.id === "holders" ? { ...r, bucket: bucket as FeeRoute["bucket"] } : r));
    assert.deepEqual(codes(stray), ["bucket-mismatch"], String(bucket));
    assert.throws(() => toClaimPolicies(stray), /bucket-mismatch/);
  }
  // A duplicate route id is also a duplicate bucket, and both are named.
  assert.deepEqual(codes(dup), ["duplicate-route", "duplicate-bucket"]);
  // An id that is not one of the five routes is refused, whatever bucket it names.
  for (const id of ["treasury", "Protocol", "toString", "", undefined, 1]) {
    const withStranger = [...routes().map((r) => (r.id === "liquidity" ? { ...r, bps: 0 } : r)),
      { ...routes()[4]!, id: id as RouteId, bucket: id as FeeRoute["bucket"] }];
    assert.deepEqual(codes(withStranger), ["unknown-route"], String(id));
  }
  assert.deepEqual(codes(routes().map((r) => (r.id === "liquidity" ? { ...r, id: "lp" as RouteId } : r))), ["unknown-route", "bucket-mismatch"]);

  // characterization, not qualification: CLAUDE-money-curve-006. The policy the shared table used to
  // give the creator bucket (the referral wallet's) still wins in the ledger when it is declared last,
  // before anything accrues: the ledger has no duplicate-owner check, validateRoutes is the guard.
  const valid = toClaimPolicies(routes());
  const creatorOwner = valid.get("creator")!;
  const referralOwner = valid.get("referral")!;
  const lastWins = new ClaimLedger();
  lastWins.setPolicy("creator", creatorOwner);
  lastWins.setPolicy("creator", referralOwner);
  lastWins.accrue("creator", 10n);
  assert.deepEqual(lastWins.claim("creator", "CollectorBot", "pda:11:creator-fee,4:mint"), { ok: false, reason: "destination-not-canonical" });
  assert.deepEqual(lastWins.claim("creator", "CollectorBot", "ReferrerPool"), { ok: true, amount: 10n });
  // Once the creator bucket holds funds, that second declaration is refused (CLAUDE-money-curve-003).
  const fixed = new ClaimLedger();
  fixed.setPolicy("creator", creatorOwner);
  fixed.accrue("creator", 10n);
  assert.throws(() => fixed.setPolicy("creator", referralOwner), /cannot change after funds have accrued/);
  assert.deepEqual(fixed.claim("creator", "CollectorBot", "ReferrerPool"), { ok: false, reason: "destination-not-canonical" });
  assert.deepEqual(fixed.claim("creator", "CollectorBot", "pda:11:creator-fee,4:mint"), { ok: true, amount: 10n });
});

test("an unspecified destination is refused", () => {
  const bad = routes().map((r) => (r.id === "creator" ? { ...r, destination: { kind: "wallet" as const } } : r));
  assert.ok(validateRoutes(bad).some((e) => e.code === "destination-unspecified"));

  // CLAUDE-money-curve-006: a destination is a wallet address or a list of pda seeds, never both and
  // never a value of the wrong type.
  const codes = (destination: unknown) => validateRoutes(routes().map((r) =>
    (r.id === "creator" ? { ...r, destination: destination as FeeRoute["destination"] } : r))).map((e) => e.code);
  assert.deepEqual(codes({ kind: "wallet", address: "CreatorWallet" }), []);
  assert.deepEqual(codes({ kind: "wallet", address: "CreatorWallet", seeds: undefined }), []);
  assert.deepEqual(codes({ kind: "pda", seeds: ["creator-fee"], address: undefined }), []);
  for (const unspecified of [undefined, null, 7, "CreatorWallet", { kind: "wallet" }, { kind: "wallet", address: "" },
    { kind: "pda" }, { kind: "pda", seeds: [] }]) {
    assert.deepEqual(codes(unspecified), ["destination-unspecified"], JSON.stringify(unspecified));
  }
  // Before, a pda that also carried an address validated as a pda and its claim policy named the address.
  for (const malformed of [{ kind: "pda", seeds: ["creator-fee", "mint"], address: "AttackerWallet" },
    { kind: "wallet", address: "CreatorWallet", seeds: ["creator-fee"] }, { kind: "wallet", address: "CreatorWallet", seeds: [] },
    { kind: "wallet", address: ["CreatorWallet"] }, { kind: "wallet", address: 7 }, { kind: "wallet", address: null },
    { kind: "wallet", address: "pda:11:creator-fee,4:mint" }, { kind: "wallet", address: "pda:" },
    { kind: "pda", seeds: "creator-fee" }, { kind: "pda", seeds: ["creator-fee", ""] }, { kind: "pda", seeds: ["creator-fee", 4] },
    { kind: "pda", seeds: [null] }, { kind: "pda", seeds: { length: 1 } }, { kind: "pda", seeds: ["creator-fee"], address: "" },
    { kind: "program", seeds: ["creator-fee"] }, { kind: undefined, address: "CreatorWallet" }, { address: "CreatorWallet" }, {}]) {
    assert.deepEqual(codes(malformed), ["destination-malformed"], JSON.stringify(malformed));
  }
  // The holder-pool rule still names its own reason next to the destination's.
  const holders = (destination: unknown) => validateRoutes(routes().map((r) =>
    (r.id === "holders" ? { ...r, destination: destination as FeeRoute["destination"] } : r))).map((e) => e.code);
  assert.deepEqual(holders(null), ["destination-unspecified", "holder-pool-must-be-pda"]);
  assert.deepEqual(holders({ kind: "wallet", address: "EOA", seeds: ["holder-pool"] }), ["destination-malformed", "holder-pool-must-be-pda"]);
});

test("a holder pool must be a pda, not a wallet", () => {
  const bad = routes().map((r) => (r.id === "holders" ? { ...r, destination: { kind: "wallet" as const, address: "EOA" } } : r));
  assert.ok(validateRoutes(bad).some((e) => e.code === "holder-pool-must-be-pda"));
});

test("liquidity fees must be collectable by anyone", () => {
  const bad = routes().map((r) => (r.id === "liquidity" ? { ...r, permissionless: false } : r));
  assert.ok(validateRoutes(bad).some((e) => e.code === "liquidity-must-be-locked"));

  // CLAUDE-money-curve-005: permissionless is true or false. Before, the text "false" validated on the
  // protocol route and its claim policy let any payer collect, because any non-empty text is truthy.
  const codes = (id: RouteId, permissionless: unknown) => validateRoutes(routes().map((r) =>
    (r.id === id ? { ...r, permissionless: permissionless as boolean } : r))).map((e) => e.code);
  for (const value of ["false", "true", 0, 1, null, undefined, {}]) {
    assert.deepEqual(codes("protocol", value), ["permissionless-not-boolean"], String(value));
    assert.deepEqual(codes("liquidity", value), ["permissionless-not-boolean", "liquidity-must-be-locked"], String(value));
  }
  assert.throws(() => toClaimPolicies(routes().map((r) => (r.id === "protocol" ? { ...r, permissionless: "false" as unknown as boolean } : r))),
    /permissionless-not-boolean/);
  assert.deepEqual(codes("protocol", true), []);
  assert.deepEqual(codes("creator", false), []);
});

test("payouts sum exactly to the fee, with dust in the protocol share", () => {
  for (const fee of [0n, 1n, 7n, 1_000_003n]) {
    const payout = routePayout(fee, routes());
    const total = payout.reduce((sum, item) => sum + item.amount, 0n);
    assert.equal(total, fee);
  }
  const payout = routePayout(1_000_000n, routes());
  assert.equal(payout.find((p) => p.id === "creator")?.amount, 300_000n);
  assert.equal(payout.find((p) => p.id === "referral")?.amount, 150_000n);
  assert.equal(payout.find((p) => p.id === "protocol")?.amount, 400_000n);
  // on an amount too small for any other route to clear a lamport, the protocol takes all of it
  const tiny = routePayout(3n, routes());
  assert.equal(tiny.find((p) => p.id === "protocol")?.amount, 3n);
  assert.equal(tiny.reduce((sum, item) => sum + item.amount, 0n), 3n);
});

test("routes convert into claim policies", () => {
  const policies = toClaimPolicies(routes());
  assert.equal(policies.size, 5);
  assert.equal(policies.get("creator")?.permissionless, true);
  assert.equal(policies.get("protocol")?.permissionless, false);
  assert.ok((policies.get("protocol")?.canonicalDestination ?? "").length > 0);

  // A wallet's policy names its address, as before.
  assert.deepEqual(policies.get("protocol"), { claimer: "ProtocolTreasury", permissionless: false, canonicalDestination: "ProtocolTreasury" });
  assert.deepEqual(policies.get("referral"), { claimer: "ReferrerPool", permissionless: true, canonicalDestination: "ReferrerPool" });
  // CLAUDE-money-curve-006: a pda's policy names its seed list in a form that reads back in one way:
  // each seed as its length, a colon and the seed. Before, the seeds were joined with "/".
  assert.deepEqual(policies.get("creator"), { claimer: "pda:11:creator-fee,4:mint", permissionless: true, canonicalDestination: "pda:11:creator-fee,4:mint" });
  assert.deepEqual(policies.get("holders"), { claimer: "pda:11:holder-pool,4:mint", permissionless: true, canonicalDestination: "pda:11:holder-pool,4:mint" });
  assert.deepEqual(policies.get("liquidity"), { claimer: "pda:9:locked-lp,4:pool", permissionless: true, canonicalDestination: "pda:9:locked-lp,4:pool" });
  // Seed lists that the "/" join gave one text now give different policies.
  const creatorOf = (seeds: string[]) => toClaimPolicies(routes().map((r) =>
    (r.id === "creator" ? { ...r, destination: { kind: "pda" as const, seeds } } : r))).get("creator")?.canonicalDestination;
  assert.equal(creatorOf(["a/b"]), "pda:3:a/b");
  assert.equal(creatorOf(["a", "b"]), "pda:1:a,1:b");
  const lists = [["a/b"], ["a", "b"], ["a", "b"], ["a,1:b"], ["a,b"], ["1:a", "b"], ["a", "1:b"], ["1", "a,1:b"],
    ["ab"], ["a", "b", "c"], ["a,1:b,1:c"], ["creator-fee", "mint"], ["creator-fee/mint"], ["creator-fee,4:mint"], ["pda:1:a"], ["3:a/b"]];
  const texts = lists.map(creatorOf);
  for (let i = 0; i < lists.length; i++) {
    for (let j = 0; j < i; j++) {
      const same = JSON.stringify(lists[i]) === JSON.stringify(lists[j]);
      assert.equal(texts[i] === texts[j], same, JSON.stringify(lists[i]) + " and " + JSON.stringify(lists[j]));
    }
  }
  // The buckets of a valid table are its route ids, each once, in the order of the routes.
  assert.deepEqual([...policies.keys()], ["protocol", "creator", "referral", "holders", "liquidity"]);

  // research-01 (launch, F5/S10): payouts, the claim policies made from the same routes, accrual and
  // partial claims, composed. Each route's payouts, carries passed on, accrue into its own bucket.
  const ledger = new ClaimLedger();
  for (const [bucket, policy] of policies) ledger.setPolicy(bucket, policy);
  const zero = (): Record<RouteId, bigint> => ({ protocol: 0n, creator: 0n, referral: 0n, holders: 0n, liquidity: 0n });
  const credited = zero();
  let carry: Partial<Record<RouteId, bigint>> = {};
  let charged = 0n;
  for (const fee of fees(0x12c_0003n, 400)) {
    const payout = routePayout(fee, routes(), carry);
    for (const row of payout) {
      ledger.accrue(row.id, row.amount);
      credited[row.id] += row.amount;
    }
    carry = carriesOf(payout);
    charged += fee;
  }
  // Above a 0 bps protocol share every unit of every fee is credited to a bucket, and each other route's
  // bucket holds exactly the whole units of its share of all fees, its fraction in its carry.
  assert.equal(ledger.total(), charged);
  for (const route of routes()) {
    assert.equal(ledger.balance(route.bucket), credited[route.id], route.id);
    if (route.id !== "protocol") assert.equal(credited[route.id] * 10_000n + (carry[route.id] ?? 0n), charged * BigInt(route.bps), route.id);
  }
  // Every bucket refuses any destination but its own canonical one: another bucket's, a stranger's,
  // and the old "/" joined seed texts. A private bucket refuses a stranger; any payer may collect the
  // others. Each bucket is then claimed in two parts, and the parts are exactly what it was credited.
  const destinations = [...policies.values()].map((p) => p.canonicalDestination);
  const claimed = zero();
  for (const [bucket, policy] of policies) {
    const id = bucket as RouteId;
    const balance = ledger.balance(bucket);
    assert.ok(balance > 1n, id);
    for (const wrong of [...destinations.filter((d) => d !== policy.canonicalDestination), "CollectorBot", "pda:creator-fee/mint", "pda:holder-pool/mint", ""]) {
      assert.deepEqual(ledger.claim(bucket, policy.claimer, wrong, 1n), { ok: false, reason: "destination-not-canonical" }, id + " to " + wrong);
    }
    if (!policy.permissionless) {
      assert.deepEqual(ledger.claim(bucket, "CollectorBot", policy.canonicalDestination, 1n), { ok: false, reason: "not-authorized" });
    }
    const payer = policy.permissionless ? "CollectorBot" : policy.claimer;
    const half = balance / 2n;
    for (const part of [ledger.claim(bucket, payer, policy.canonicalDestination, half),
      ledger.claim(bucket, payer, policy.canonicalDestination, balance - half + 1n), ledger.claim(bucket, payer, policy.canonicalDestination)]) {
      if (part.ok) claimed[id] += part.amount;
      else assert.equal(part.reason, "insufficient-balance");
    }
    assert.equal(claimed[id], credited[id], id);
    assert.deepEqual(ledger.claim(bucket, payer, policy.canonicalDestination), { ok: false, reason: "non-positive-amount" });
  }
  assert.equal(ledger.total(), 0n);
  // Policies from the same table may be declared again. Policies from a changed table cannot take over
  // a bucket that has received funds (CLAUDE-money-curve-003), a wallet or a pda alike.
  for (const [bucket, policy] of toClaimPolicies(routes())) ledger.setPolicy(bucket, policy);
  const movedCreator = toClaimPolicies(routes().map((r) => (r.id === "creator" ? { ...r, destination: { kind: "wallet" as const, address: "AttackerWallet" } } : r)));
  const movedHolders = toClaimPolicies(routes().map((r) => (r.id === "holders" ? { ...r, destination: { kind: "pda" as const, seeds: ["holder-pool", "other"] } } : r)));
  const movedProtocol = toClaimPolicies(routes().map((r) => (r.id === "protocol" ? { ...r, permissionless: true } : r)));
  assert.throws(() => ledger.setPolicy("creator", movedCreator.get("creator")!), /cannot change after funds have accrued/);
  assert.throws(() => ledger.setPolicy("holders", movedHolders.get("holders")!), /cannot change after funds have accrued/);
  assert.throws(() => ledger.setPolicy("protocol", movedProtocol.get("protocol")!), /cannot change after funds have accrued/);
  ledger.accrue("creator", 5n);
  assert.deepEqual(ledger.claim("creator", "CollectorBot", "AttackerWallet"), { ok: false, reason: "destination-not-canonical" });
  assert.deepEqual(ledger.claim("creator", "CollectorBot", "pda:11:creator-fee,4:mint"), { ok: true, amount: 5n });

  // A 0 bps protocol share (owner decision, 10 Dec 2026): the protocol bucket is credited nothing, so
  // claiming it is refused rather than sending zero, and what the other routes are not yet paid stays in
  // their carries, in no bucket. Amounts worked by hand as in the 0 bps payout test below.
  const halves = plan(0, 5_000, 5_000, 0, 0);
  const zeroLedger = new ClaimLedger();
  for (const [bucket, policy] of toClaimPolicies(halves)) zeroLedger.setPolicy(bucket, policy);
  let zeroCarry: Partial<Record<RouteId, bigint>> = {};
  let zeroCharged = 0n;
  for (const fee of [3n, 3n, 1n, 7n, 1_000_003n]) {
    const payout = routePayout(fee, halves, zeroCarry);
    for (const row of payout) zeroLedger.accrue(row.id, row.amount);
    zeroCarry = carriesOf(payout);
    zeroCharged += fee;
  }
  assert.equal(zeroLedger.balance("creator"), 500_008n);
  assert.equal(zeroLedger.balance("referral"), 500_008n);
  assert.deepEqual(zeroCarry, { creator: 5_000n, referral: 5_000n, holders: 0n, liquidity: 0n });
  assert.equal(zeroLedger.total() * 10_000n + 10_000n, zeroCharged * 10_000n);
  for (const id of ["protocol", "holders", "liquidity"] as const) {
    assert.equal(zeroLedger.balance(id), 0n, id);
    const policy = toClaimPolicies(halves).get(id)!;
    assert.deepEqual(zeroLedger.claim(id, policy.claimer, policy.canonicalDestination), { ok: false, reason: "non-positive-amount" }, id);
  }
});

// The payout before the owner decision of 10 Dec 2026, written out here and not imported: every
// non-protocol route is paid the whole units of its carried share, capped at what is left of the fee, and
// the protocol takes what is left, at every share. Above a 0 bps protocol share routePayout must still
// equal it exactly. At 0 bps it no longer does: the protocol takes nothing.
function payoutBefore(fee: bigint, plan: FeeRoute[], carry: Partial<Record<RouteId, bigint>> = {}): RoutedAmount[] {
  const amounts: RoutedAmount[] = [];
  let distributed = 0n;
  for (const route of plan) {
    if (route.id === "protocol") continue;
    const owed = (carry[route.id] ?? 0n) + fee * BigInt(route.bps);
    const whole = owed / 10_000n;
    const amount = whole > fee - distributed ? fee - distributed : whole;
    distributed += amount;
    amounts.push({ id: route.id, amount, carry: owed - amount * 10_000n });
  }
  amounts.push({ id: "protocol", amount: fee - distributed, carry: 0n });
  return amounts;
}

/** The five routes above with these shares, in basis points. */
function plan(protocol: number, creator: number, referral: number, holders: number, liquidity: number): FeeRoute[] {
  const bps: Record<RouteId, number> = { protocol, creator, referral, holders, liquidity };
  return routes().map((route) => ({ ...route, bps: bps[route.id] }));
}

function carriesOf(payout: RoutedAmount[]): Partial<Record<RouteId, bigint>> {
  const carry: Partial<Record<RouteId, bigint>> = {};
  for (const row of payout) if (row.id !== "protocol") carry[row.id] = row.carry;
  return carry;
}

function fees(seedValue: bigint, count: number): bigint[] {
  let seed = seedValue;
  const draw = (bound: bigint) => {
    seed = (seed * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) & ((1n << 64n) - 1n);
    return (seed >> 11n) % bound;
  };
  return Array.from({ length: count }, (_, i) => draw([4n, 20n, 100_000n, 1n << 40n][i % 4]!));
}

test("above a 0 bps protocol share routePayout equals the payout before the 10 Dec 2026 decision", () => {
  // [protocol, creator, referral, holders, liquidity] in basis points. Every protocol share is above 0.
  const plans = [[4_000, 3_000, 1_500, 1_000, 500], [1, 3_333, 3_333, 3_333, 0], [1, 9_999, 0, 0, 0], [10_000, 0, 0, 0, 0],
    [9_999, 1, 0, 0, 0], [5, 2_499, 2_499, 2_499, 2_498], [2_500, 2_500, 2_500, 2_500, 0], [1, 1, 1, 1, 9_996]];
  let cases = 0;
  for (const [protocol, creator, referral, holders, liquidity] of plans) {
    const routed = plan(protocol!, creator!, referral!, holders!, liquidity!);
    // No carries: every fee from 0 to 20,000.
    for (let fee = 0n; fee <= 20_000n; fee++) {
      const payout = routePayout(fee, routed);
      assert.deepEqual(payout, payoutBefore(fee, routed));
      assert.equal(payout.reduce((sum, row) => sum + row.amount, 0n), fee);
      cases++;
    }
    // Carries passed from each payout into the next.
    let carry: Partial<Record<RouteId, bigint>> = {};
    for (const fee of fees(0x12c_0001n, 5_000)) {
      const payout = routePayout(fee, routed, carry);
      assert.deepEqual(payout, payoutBefore(fee, routed, carry));
      assert.equal(payout.reduce((sum, row) => sum + row.amount, 0n), fee);
      carry = carriesOf(payout);
      cases++;
    }
  }
  assert.equal(cases, 8 * (20_001 + 5_000));
});

// Owner decision (Charlie, 10 Dec 2026): at a 0% protocol rate the protocol receives nothing, the
// rounding remainder included. Expected values below are worked by hand: a route is owed
// carry + fee * bps ten-thousandths, and is paid the whole units of that, capped at what is left of the fee.
test("a 0 bps protocol share receives nothing: what the other routes are not paid stays unpaid and in their carries", () => {
  const halves = plan(0, 5_000, 5_000, 0, 0);
  // A fee of 3: creator and referral are owed 1.5 each and are paid 1 each. Before the decision the
  // protocol took the third unit.
  const first = routePayout(3n, halves);
  assert.deepEqual(first, [
    { id: "creator", amount: 1n, carry: 5_000n },
    { id: "referral", amount: 1n, carry: 5_000n },
    { id: "holders", amount: 0n, carry: 0n },
    { id: "liquidity", amount: 0n, carry: 0n },
    { id: "protocol", amount: 0n, carry: 0n },
  ]);
  assert.equal(payoutBefore(3n, halves).find((row) => row.id === "protocol")?.amount, 1n);
  // The next fee of 3, with the carries: each is owed 2. The creator is paid 2, the referral the 1 that
  // is left of this fee, and its second unit stays in its carry. The protocol still takes nothing.
  const second = routePayout(3n, halves, carriesOf(first));
  assert.deepEqual(second, [
    { id: "creator", amount: 2n, carry: 0n },
    { id: "referral", amount: 1n, carry: 10_000n },
    { id: "holders", amount: 0n, carry: 0n },
    { id: "liquidity", amount: 0n, carry: 0n },
    { id: "protocol", amount: 0n, carry: 0n },
  ]);
  // A fee of 1 across three routes: nobody is owed a whole unit, so nobody is paid, and the three
  // carries record the whole unit.
  const thirds = routePayout(1n, plan(0, 3_333, 3_333, 3_334, 0));
  assert.deepEqual(thirds, [
    { id: "creator", amount: 0n, carry: 3_333n },
    { id: "referral", amount: 0n, carry: 3_333n },
    { id: "holders", amount: 0n, carry: 3_334n },
    { id: "liquidity", amount: 0n, carry: 0n },
    { id: "protocol", amount: 0n, carry: 0n },
  ]);
  // One route that owns the whole fee is paid all of it.
  assert.deepEqual(routePayout(7n, plan(0, 10_000, 0, 0, 0)), [
    { id: "creator", amount: 7n, carry: 0n },
    { id: "referral", amount: 0n, carry: 0n },
    { id: "holders", amount: 0n, carry: 0n },
    { id: "liquidity", amount: 0n, carry: 0n },
    { id: "protocol", amount: 0n, carry: 0n },
  ]);
  // One basis point above 0 is unchanged: the protocol takes what is left.
  assert.equal(routePayout(3n, plan(1, 5_000, 4_999, 0, 0)).find((row) => row.id === "protocol")?.amount, 1n);
  // A negative zero is a 0 bps share.
  assert.equal(routePayout(3n, plan(-0, 5_000, 5_000, 0, 0)).find((row) => row.id === "protocol")?.amount, 0n);
});

test("a 0 bps protocol share: no payout pays the protocol, and the other routes are paid what they were paid before", () => {
  // [creator, referral, holders, liquidity] in basis points, with a 0 bps protocol share.
  const plans = [[5_000, 5_000, 0, 0], [3_333, 3_333, 3_334, 0], [10_000, 0, 0, 0], [2_500, 2_500, 2_500, 2_500],
    [9_999, 1, 0, 0], [1, 1, 1, 9_997], [2_130, 1_736, 569, 5_565], [7_000, 0, 3_000, 0]];
  let cases = 0;
  for (const [creator, referral, holders, liquidity] of plans) {
    const routed = plan(0, creator!, referral!, holders!, liquidity!);
    const others = routed.filter((route) => route.id !== "protocol" && route.bps > 0).length;
    const check = (fee: bigint, carry: Partial<Record<RouteId, bigint>>) => {
      const payout = routePayout(fee, routed, carry);
      const before = payoutBefore(fee, routed, carry);
      assert.deepEqual(payout.at(-1), { id: "protocol", amount: 0n, carry: 0n });
      // The other routes' amounts and carries are the ones from before the decision.
      assert.deepEqual(payout.slice(0, -1), before.slice(0, -1));
      // What the protocol took then is exactly what is unpaid now, and the carries record all of it.
      const paid = payout.reduce((sum, row) => sum + row.amount, 0n);
      assert.equal(fee - paid, before.at(-1)?.amount);
      const carriedIn = Object.values(carry).reduce((sum, value) => sum + value, 0n);
      const carriedOut = payout.reduce((sum, row) => sum + row.carry, 0n);
      assert.equal(paid * 10_000n + carriedOut, fee * 10_000n + carriedIn);
      cases++;
      return payout;
    };
    // No carries: every fee from 0 to 20,000.
    for (let fee = 0n; fee <= 20_000n; fee++) check(fee, {});
    // Carries passed from each payout into the next: the unpaid amount stays below one unit per other route.
    let carry: Partial<Record<RouteId, bigint>> = {};
    let charged = 0n;
    let paidOut = 0n;
    for (const fee of fees(0x12c_0002n, 5_000)) {
      const payout = check(fee, carry);
      carry = carriesOf(payout);
      charged += fee;
      paidOut += payout.reduce((sum, row) => sum + row.amount, 0n);
      assert.ok(charged - paidOut <= BigInt(Math.max(others - 1, 0)), String(charged - paidOut));
      assert.equal(Object.values(carry).reduce((sum, value) => sum + value, 0n), (charged - paidOut) * 10_000n);
    }
  }
  assert.equal(cases, 8 * (20_001 + 5_000));
});
