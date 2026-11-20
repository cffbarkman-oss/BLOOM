import assert from "node:assert/strict";
import { test } from "node:test";
import { planMultiBuy, validateSniperConfig } from "../src/sniper.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

test("Nova-style triggers validate: symbol, mint and creator", () => {
  assert.deepEqual(validateSniperConfig({ trigger: { kind: "symbol", value: "BONK" }, buyAmountSol: 0.1, feeSol: 0.001, tipSol: 0.001, slippageBps: 100 }), []);
  assert.deepEqual(validateSniperConfig({ trigger: { kind: "mint", value: MINT }, buyAmountSol: 0.1, feeSol: 0, tipSol: 0, slippageBps: 0 }), []);
  assert.equal(validateSniperConfig({ trigger: { kind: "mint", value: "not-a-mint" }, buyAmountSol: 0.1, feeSol: 0, tipSol: 0, slippageBps: 0 }).length, 1);
  assert.equal(validateSniperConfig({ trigger: { kind: "symbol", value: "TOOLONGSYMBOLNAME" }, buyAmountSol: 1, feeSol: 0, tipSol: 0, slippageBps: 0 }).length, 1);
});

test("a non-positive buy or out-of-range slippage is refused", () => {
  assert.equal(validateSniperConfig({ trigger: { kind: "symbol", value: "X" }, buyAmountSol: 0, feeSol: 0, tipSol: 0, slippageBps: 0 }).length, 1);
  assert.equal(validateSniperConfig({ trigger: { kind: "symbol", value: "X" }, buyAmountSol: 1, feeSol: 0, tipSol: 0, slippageBps: 100_001 }).length, 1);
});

test("equal distribution buys the same amount per wallet", () => {
  const plan = planMultiBuy({ distribution: "equal", wallets: ["a", "b", "c"], perWalletSol: 0.25 });
  assert.deepEqual(plan.buys.map((buy) => buy.amountSol), [0.25, 0.25, 0.25]);
  assert.equal(plan.totalSol, 0.75);
});

test("split divides the total and warns when lamports are not exact", () => {
  const plan = planMultiBuy({ distribution: "split", wallets: ["a", "b", "c"], totalSol: 1 });
  assert.equal(plan.totalSol, 1);
  assert.equal(plan.warnings.some((warning) => warning.includes("lamport")), true);
});

test("custom needs one amount per wallet, and duplicates are refused", () => {
  assert.throws(() => planMultiBuy({ distribution: "custom", wallets: ["a", "b"], customSol: [1] }), /one amount per wallet/);
  assert.throws(() => planMultiBuy({ distribution: "equal", wallets: ["a", "a"], perWalletSol: 1 }), /unique/);
  const plan = planMultiBuy({ distribution: "custom", wallets: ["a", "b"], customSol: [0.2, 0.3] });
  assert.equal(plan.totalSol, 0.5);
});
