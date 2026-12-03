import assert from "node:assert/strict";
import { test } from "node:test";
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

test("above the published sender tiers is flagged as an estimate, not a price", () => {
  const report = monthlyCost(profile({ senderTpsPeak: 120 }));
  const sender = report.lines.find((l) => l.name === "sender");
  assert.equal(sender?.usdPerMonth, 0);
  assert.equal(sender?.basis, "estimate");
  assert.match(sender?.detail ?? "", /negotiated/);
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
  const sum = report.lines.reduce((acc, l) => acc + l.usdPerMonth, 0);
  assert.equal(report.totalUsd, Math.ceil(sum));
});
