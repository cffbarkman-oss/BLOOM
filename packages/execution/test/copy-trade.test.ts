import assert from "node:assert/strict";
import { FrontierPendingError } from "@bark/frontier";
import { it, test } from "node:test";
import { FREE_WALLET_LIMIT, PREMIUM_WALLET_LIMIT, planCopyTrade, validateCopyTradeConfig } from "../src/copy-trade.js";

function refused(site: string, call: () => unknown): void {
  assert.throws(call, (error: unknown) =>
    error instanceof FrontierPendingError && error.question === "Q14" && error.site === site &&
    error.message.endsWith("deferred (Q14)"));
}

const base = {
  chain: "solana" as const,
  wallets: ["1".repeat(31) + "2"],
  premium: false,
  frontrun: false,
  sizing: { mode: "fixed" as const, sol: 0.1 },
  maxPriorityFeeSol: 0.002,
};

test("AUD-041: Q14 refuses free and premium wallet configurations", () => {
  const five = Array.from({ length: FREE_WALLET_LIMIT }, (_, i) => "w" + i);
  refused("validateCopyTradeConfig", () => validateCopyTradeConfig({ ...base, wallets: five }));
  refused("validateCopyTradeConfig", () => validateCopyTradeConfig({ ...base, wallets: [...five, "w5"] }));
  const twelve = Array.from({ length: PREMIUM_WALLET_LIMIT }, (_, i) => "p" + i);
  refused("validateCopyTradeConfig", () => validateCopyTradeConfig({ ...base, wallets: twelve, premium: true }));
});

test("AUD-041: Q14 refuses Solana frontrun configuration", () => {
  refused("validateCopyTradeConfig", () => validateCopyTradeConfig({ ...base, frontrun: true }));
});

test("AUD-041: Q14 refuses fixed and proportional copy plans", () => {
  refused("planCopyTrade", () => planCopyTrade(1, 1, base, 0.001));
  const proportional = { ...base, sizing: { mode: "proportional" as const, shareBps: 1_000 } };
  refused("planCopyTrade", () => planCopyTrade(2, 1, proportional, 0));
  refused("planCopyTrade", () => planCopyTrade(2, 0.05, proportional, 0));
  refused("planCopyTrade", () => planCopyTrade(2, 1, proportional, 0.01));
});

test("AUD-041: Q14 refuses duplicate wallets and invalid sizing", () => {
  refused("validateCopyTradeConfig", () => validateCopyTradeConfig({ ...base, wallets: ["a", "a"] }));
  refused("validateCopyTradeConfig", () => validateCopyTradeConfig({ ...base, sizing: { mode: "proportional", shareBps: 20_000 } }));
});

it("copy research returns diagnostics and a historical match count", async () => {
  const { analyzeCopyTradeConfig, backtestCopyTrade } = await import("../src/copy-trade.js");
  assert.deepEqual(analyzeCopyTradeConfig(base), []);
  assert.equal(backtestCopyTrade(base, [1, 0].map(balanceSol => ({
    balanceSol, leaderAmountSol: 1, observedPriorityFeeSol: 0,
  }))), 1);
});
