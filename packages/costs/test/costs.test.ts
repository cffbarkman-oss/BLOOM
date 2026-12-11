import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  HELIUS_PLANS,
  HELIUS_ADDITIONAL_CREDITS_USD_PER_MILLION,
  HELIUS_PROFESSIONAL_DATA_ADD_ON,
  monthlyCost,
  type Profile,
} from "../src/costs.js";

function profile(overrides: Partial<Profile> = {}): Profile {
  return {
    traders: 1_000,
    signaturesPerTraderPerDay: 20,
    rpcCallsPerMonth: 5_000_000,
    senderTpsPeak: 0,
    streaming: false,
    walletVendor: "paraFree",
    ...overrides,
  };
}

test("a small deployment costs the RPC minimum plus wallet and hosting", () => {
  const report = monthlyCost(profile());
  const rpc = report.lines.find((l) => l.name === "rpc");
  assert.equal(rpc?.usdPerMonth, 49, "5M calls sit inside the 10M minimum");
  assert.equal(report.lines.find((l) => l.name === "wallets")?.usdPerMonth, 0, "Para free tier");
});

test("RPC above the included ten million is billed per million", () => {
  const report = monthlyCost(profile({ rpcCallsPerMonth: 30_000_000 }));
  const rpc = report.lines.find((l) => l.name === "rpc");
  // 10M included at the minimum, then 20M estimated credits at $5/M.
  assert.equal(rpc?.usdPerMonth, 149);
  assert.equal(rpc?.basis, "estimate");
  assert.match(rpc?.detail ?? "", /assumes 1 credit per RPC call/);
});

test("Helius published paid plans, access and credit prices match the dated snapshot", () => {
  assert.deepEqual(HELIUS_PLANS, {
    Developer: { usdPerMonth: 49, includedCredits: 10_000_000, grpc: "devnet" },
    Business: { usdPerMonth: 499, includedCredits: 100_000_000, grpc: "devnet+mainnet" },
    Professional: { usdPerMonth: 999, includedCredits: 200_000_000, grpc: "devnet+mainnet" },
  });
  assert.equal(HELIUS_ADDITIONAL_CREDITS_USD_PER_MILLION, 5);
  assert.deepEqual(HELIUS_PROFESSIONAL_DATA_ADD_ON, { terabytes: 5, usdPerMonth: 400 });
});

test("larger included credit allocations are selected at the equal-cost tier boundaries", () => {
  for (const [calls, expectedPlan, expectedUsd] of [
    [99_000_000, "Developer", 494],
    [100_000_000, "Business", 499],
    [101_000_000, "Business", 504],
    [199_000_000, "Business", 994],
    [200_000_000, "Professional", 999],
    [300_000_000, "Professional", 1499],
  ] as const) {
    const line = monthlyCost(profile({ rpcCallsPerMonth: calls })).lines.find((l) => l.name === "rpc");
    assert.equal(line?.usdPerMonth, expectedUsd);
    assert.match(line?.detail ?? "", new RegExp(`Helius ${expectedPlan}:`));
  }
});

test("a sender subscription follows the published tiers", () => {
  assert.equal(monthlyCost(profile({ senderTpsPeak: 3 })).lines.find((l) => l.name === "sender")?.usdPerMonth, 249);
  assert.equal(monthlyCost(profile({ senderTpsPeak: 20 })).lines.find((l) => l.name === "sender")?.usdPerMonth, 749);
  assert.equal(monthlyCost(profile({ senderTpsPeak: 50 })).lines.find((l) => l.name === "sender")?.usdPerMonth, 1_749);
});

test("above the published sender tiers is an unknown price, not a free sender", () => {
  const report = monthlyCost(profile({ senderTpsPeak: 120 }));
  const sender = report.lines.find((l) => l.name === "sender");
  assert.equal(sender?.usdPerMonth, null);
  assert.equal(sender?.basis, "unavailable");
  assert.match(sender?.detail ?? "", /negotiated/);
  assert.equal(report.totalIsLowerBound, true);
  // the unknown line adds nothing, and the known lines still add up exactly
  assert.equal(report.totalUsd, Math.ceil(report.lines.reduce((sum, l) => sum + (l.usdPerMonth ?? 0), 0)));
  assert.equal(report.totalUsd, 199, "RPC 49 + wallets 0 + hosting 150, sender excluded");
});

test("the estimate share is reported so a total cannot masquerade as published", () => {
  const report = monthlyCost(profile({ senderTpsPeak: 120 }));
  assert.ok(report.estimatedShare > 0);
  assert.ok(report.estimatedShare < 1);
});

test("mainnet gRPC selects Business in the same RPC subscription, not a separate $400 charge", () => {
  const without = monthlyCost(profile({ streaming: false }));
  const withStreaming = monthlyCost(profile({ streaming: true }));
  assert.equal(without.lines.find((l) => l.name === "rpc")?.usdPerMonth, 49);
  assert.match(without.lines.find((l) => l.name === "rpc")?.detail ?? "", /gRPC devnet;/);
  const rpc = withStreaming.lines.find((l) => l.name === "rpc");
  assert.equal(rpc?.usdPerMonth, 499);
  assert.match(rpc?.detail ?? "", /mainnet gRPC access included/);
  assert.match(rpc?.detail ?? "", /streaming traffic credits unavailable/);
  assert.equal(withStreaming.totalUsd - without.totalUsd, 450);
  assert.equal(without.lines.some((l) => l.name === "streaming"), false);
  assert.equal(withStreaming.lines.some((l) => l.name === "streaming"), false);
});

test("Professional mainnet gRPC includes access but does not automatically buy a 5TB add-on", () => {
  const without = monthlyCost(profile({ streaming: false, rpcCallsPerMonth: 300_000_000 }));
  const withStreaming = monthlyCost(profile({ streaming: true, rpcCallsPerMonth: 300_000_000 }));
  assert.equal(withStreaming.lines.find((l) => l.name === "rpc")?.usdPerMonth, 1499);
  assert.match(withStreaming.lines.find((l) => l.name === "rpc")?.detail ?? "", /Helius Professional/);
  assert.equal(withStreaming.totalUsd, without.totalUsd);
});

test("unavailable or non-finite RPC usage is rejected rather than priced as zero", () => {
  for (const calls of [NaN, Infinity, -Infinity]) {
    assert.throws(() => monthlyCost(profile({ rpcCallsPerMonth: calls })), /finite|negative/);
  }
});

test("RPC overage rounds up at single-credit and whole-dollar boundaries", () => {
  for (const [included, baseUsd, streaming] of [
    [10_000_000, 49, false],
    [100_000_000, 499, true],
    [200_000_000, 999, true],
  ] as const) {
    for (const [extra, roundedOverage] of [
      [0, 0],
      [0.25, 1],
      [1, 1],
      [199_999, 1],
      [200_000, 1],
      [200_001, 2],
    ] as const) {
      const rpc = monthlyCost(profile({ rpcCallsPerMonth: included + extra, streaming }))
        .lines.find((l) => l.name === "rpc");
      assert.ok(rpc);
      assert.equal(rpc.usdPerMonth, baseUsd + roundedOverage, `included=${included}, extra=${extra}`);
      assert.equal(rpc.basis, extra === 0 ? "published" : "estimate");
    }
  }
});

test("one additional credit still rounds up at large safe integer usage", () => {
  // Upper end of the exactly representable integer call counts, at a whole-dollar boundary.
  const boundary = 9_007_199_254_600_000;
  for (const calls of [boundary - 1, boundary, boundary + 1, Number.MAX_SAFE_INTEGER]) {
    const billable = BigInt(calls) - 200_000_000n;
    // $5/M is exactly $1 per 200,000 credits. Round up in integer arithmetic as the oracle.
    const expected = 999 + Number((billable + 199_999n) / 200_000n);
    const rpc = monthlyCost(profile({ rpcCallsPerMonth: calls })).lines.find((l) => l.name === "rpc");
    assert.ok(rpc);
    assert.equal(rpc.usdPerMonth, expected, `calls=${calls}`);
  }
});

test("RPC estimates outside the safe numeric range or absent are refused, while zero is observed", () => {
  for (const invalid of [undefined, null, "0", Number.MAX_SAFE_INTEGER + 1, Number.MAX_VALUE]) {
    assert.throws(() => monthlyCost(profile({ rpcCallsPerMonth: invalid as number })), /RPC call estimate/);
  }
  const rpc = monthlyCost(profile({ rpcCallsPerMonth: 0 })).lines.find((l) => l.name === "rpc");
  assert.ok(rpc);
  assert.equal(rpc.usdPerMonth, 49);
  assert.equal(rpc.basis, "published");
});

test("unknown or malformed mainnet streaming eligibility is not treated as a boolean", () => {
  for (const invalid of [undefined, null, "", "false", 0, 1]) {
    assert.throws(() => monthlyCost(profile({ streaming: invalid as unknown as boolean })), /streaming/i);
  }
});

test("modelled Helius cost is the cheapest eligible subscription with exact overage and estimate share", () => {
  // Reference amounts expressed in 1/200,000 USD units, using the dated snapshot as
  // an independent oracle. Choose by cost, then by larger allocation, not by the
  // production implementation's call-count thresholds.
  const plans = [
    { name: "Developer", usd: 49n, credits: 10_000_000n, mainnet: false },
    { name: "Business", usd: 499n, credits: 100_000_000n, mainnet: true },
    { name: "Professional", usd: 999n, credits: 200_000_000n, mainnet: true },
  ] as const;
  fc.assert(fc.property(fc.integer({ min: 0, max: 300_000_000 }), fc.boolean(), (calls, streaming) => {
    const candidates = plans.filter((plan) => !streaming || plan.mainnet).map((plan) => {
      const extra = BigInt(calls) > plan.credits ? BigInt(calls) - plan.credits : 0n;
      return { plan, extra, cost: plan.usd * 200_000n + extra };
    });
    const cheapest = candidates.reduce((best, next) =>
      next.cost < best.cost || (next.cost === best.cost && next.plan.credits > best.plan.credits) ? next : best);
    const expectedUsd = Number((cheapest.cost + 199_999n) / 200_000n);
    const report = monthlyCost(profile({ rpcCallsPerMonth: calls, streaming }));
    const rpc = report.lines.find((l) => l.name === "rpc");
    assert.ok(rpc);
    assert.match(rpc.detail, new RegExp(`Helius ${cheapest.plan.name}:`));
    assert.equal(rpc.usdPerMonth, expectedUsd);
    assert.equal(rpc.basis, cheapest.extra === 0n ? "published" : "estimate");
    assert.equal(report.lines.length, 3, "one RPC subscription, wallets, and hosting");
    assert.equal(report.totalUsd, expectedUsd + 150);
    assert.equal(report.estimatedShare, (150 + (cheapest.extra > 0n ? expectedUsd : 0)) / report.totalUsd);
    if (streaming) assert.match(rpc.detail, /streaming traffic credits unavailable/);
  }), { seed: 20261204, numRuns: 200 });
});

test("the signature-heavy wallet vendor dominates at trading intensity", () => {
  const cheap = monthlyCost(profile({ walletVendor: "paraFree" }));
  const dear = monthlyCost(profile({ walletVendor: "turnkeyPayg" }));
  assert.ok(dear.totalUsd > cheap.totalUsd * 50);
});

test("negative usage is refused", () => {
  assert.throws(() => monthlyCost(profile({ traders: -1 })), /negative/);
});

test("total is the sum of its lines, rounded up", () => {
  const report = monthlyCost(profile({ streaming: true, senderTpsPeak: 5, rpcCallsPerMonth: 12_000_000 }));
  const sum = report.lines.reduce((acc, l) => acc + (l.usdPerMonth ?? 0), 0);
  assert.equal(report.totalUsd, Math.ceil(sum));
  assert.equal(report.totalIsLowerBound, false, "every line in this profile has a known price");
});
