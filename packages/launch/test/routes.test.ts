import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertRoutes,
  routePayout,
  toClaimPolicies,
  validateRoutes,
  type FeeRoute,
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
