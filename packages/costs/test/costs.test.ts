import assert from "node:assert/strict";
import { test } from "node:test";
import { monthlyCost, type Profile } from "../src/costs.js";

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
  // 10M included at the minimum, then 20M at 4.90
  assert.equal(rpc?.usdPerMonth, Math.ceil(49 + 20 * 4.9));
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

test("streaming adds its floor only when enabled", () => {
  assert.equal(monthlyCost(profile({ streaming: false })).lines.some((l) => l.name === "streaming"), false);
  assert.equal(monthlyCost(profile({ streaming: true })).lines.find((l) => l.name === "streaming")?.usdPerMonth, 400);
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
