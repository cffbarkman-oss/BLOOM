import assert from "node:assert/strict";
import { test } from "node:test";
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
});

test("routes must sum to exactly 10000 bps", () => {
  const short = routes().map((r) => (r.id === "protocol" ? { ...r, bps: 3_900 } : r));
  assert.ok(validateRoutes(short).some((e) => e.code === "routes-do-not-sum"));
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
});

test("an unspecified destination is refused", () => {
  const bad = routes().map((r) => (r.id === "creator" ? { ...r, destination: { kind: "wallet" as const } } : r));
  assert.ok(validateRoutes(bad).some((e) => e.code === "destination-unspecified"));
});

test("a holder pool must be a pda, not a wallet", () => {
  const bad = routes().map((r) => (r.id === "holders" ? { ...r, destination: { kind: "wallet" as const, address: "EOA" } } : r));
  assert.ok(validateRoutes(bad).some((e) => e.code === "holder-pool-must-be-pda"));
});

test("liquidity fees must be collectable by anyone", () => {
  const bad = routes().map((r) => (r.id === "liquidity" ? { ...r, permissionless: false } : r));
  assert.ok(validateRoutes(bad).some((e) => e.code === "liquidity-must-be-locked"));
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
