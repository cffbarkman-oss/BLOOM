import assert from "node:assert/strict";
import { test } from "node:test";
import { FREE_WALLET_LIMIT, PREMIUM_WALLET_LIMIT, planCopyTrade, validateCopyTradeConfig } from "../src/copy-trade.js";

const base = {
  chain: "solana" as const,
  wallets: ["w1"],
  premium: false,
  frontrun: false,
  sizing: { mode: "fixed" as const, sol: 0.1 },
  maxPriorityFeeSol: 0.002,
};

test("the documented wallet limits hold, free and premium", () => {
  const five = Array.from({ length: FREE_WALLET_LIMIT }, (_, i) => "w" + i);
  assert.deepEqual(validateCopyTradeConfig({ ...base, wallets: five }), []);
  assert.equal(validateCopyTradeConfig({ ...base, wallets: [...five, "w5"] }).some((p) => p.includes("exceeds")), true);
  const twelve = Array.from({ length: PREMIUM_WALLET_LIMIT }, (_, i) => "p" + i);
  assert.deepEqual(validateCopyTradeConfig({ ...base, wallets: twelve, premium: true }), []);
});

test("frontrun is refused on Solana with the reason, not silently ignored", () => {
  const problems = validateCopyTradeConfig({ ...base, frontrun: true });
  assert.equal(problems.some((p) => p.includes("no public mempool")), true);
});

test("fixed and proportional sizing compute, clamp and refuse with reasons", () => {
  assert.deepEqual(planCopyTrade(1, 1, base, 0.001), { follow: true, amountSol: 0.1, reason: "copy 0.1 SOL" });
  const proportional = { ...base, sizing: { mode: "proportional" as const, shareBps: 1_000 } };
  assert.equal(planCopyTrade(2, 1, proportional, 0).amountSol, 0.2);
  assert.equal(planCopyTrade(2, 0.05, proportional, 0).follow, false);
  assert.equal(planCopyTrade(2, 1, proportional, 0.01).reason.includes("exceeds the ceiling"), true);
});

test("bad sizing and duplicate wallets are reported", () => {
  assert.equal(validateCopyTradeConfig({ ...base, wallets: ["a", "a"] }).some((p) => p.includes("twice")), true);
  assert.equal(validateCopyTradeConfig({ ...base, sizing: { mode: "proportional", shareBps: 20_000 } }).length, 1);
});
