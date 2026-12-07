import assert from "node:assert/strict";
import { FrontierPendingError } from "@bark/frontier";
import { it, test } from "node:test";
import { planMultiBuy, validateSniperConfig } from "../src/sniper.js";

function refused(site: string, call: () => unknown): void {
  assert.throws(call, (error: unknown) =>
    error instanceof FrontierPendingError && error.question === "Q14" && error.site === site &&
    error.message.endsWith("deferred (Q14)"));
}

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

test("AUD-042: Q14 refuses symbol and mint configurations", () => {
  refused("validateSniperConfig", () => validateSniperConfig({ trigger: { kind: "symbol", value: "BONK" }, buyAmountSol: 0.1, feeSol: 0.001, tipSol: 0.001, slippageBps: 100 }));
  refused("validateSniperConfig", () => validateSniperConfig({ trigger: { kind: "mint", value: MINT }, buyAmountSol: 0.1, feeSol: 0, tipSol: 0, slippageBps: 0 }));
  refused("validateSniperConfig", () => validateSniperConfig({ trigger: { kind: "mint", value: "not-a-mint" }, buyAmountSol: 0.1, feeSol: 0, tipSol: 0, slippageBps: 0 }));
  refused("validateSniperConfig", () => validateSniperConfig({ trigger: { kind: "symbol", value: "TOOLONGSYMBOLNAME" }, buyAmountSol: 1, feeSol: 0, tipSol: 0, slippageBps: 0 }));
});

test("AUD-042: Q14 refuses invalid amounts and slippage", () => {
  refused("validateSniperConfig", () => validateSniperConfig({ trigger: { kind: "symbol", value: "X" }, buyAmountSol: 0, feeSol: 0, tipSol: 0, slippageBps: 0 }));
  refused("validateSniperConfig", () => validateSniperConfig({ trigger: { kind: "symbol", value: "X" }, buyAmountSol: 1, feeSol: 0, tipSol: 0, slippageBps: 100_001 }));
});

test("AUD-042: Q14 refuses equal distribution", () => {
  refused("planMultiBuy", () => planMultiBuy({ distribution: "equal", wallets: ["a", "b", "c"], perWalletSol: 0.25 }));
});

test("AUD-042: Q14 refuses split distribution", () => {
  refused("planMultiBuy", () => planMultiBuy({ distribution: "split", wallets: ["a", "b", "c"], totalSol: 1 }));
});

test("AUD-042: Q14 refuses custom and duplicate wallet distributions", () => {
  refused("planMultiBuy", () => planMultiBuy({ distribution: "custom", wallets: ["a", "b"], customSol: [1] }));
  refused("planMultiBuy", () => planMultiBuy({ distribution: "equal", wallets: ["a", "a"], perWalletSol: 1 }));
  refused("planMultiBuy", () => planMultiBuy({ distribution: "custom", wallets: ["a", "b"], customSol: [0.2, 0.3] }));
});
test("AUD-042: Q14 refuses eligible migration", async () => {
  const { planMigrationSnipe } = await import("../src/sniper.js");
  refused("planMigrationSnipe", () => planMigrationSnipe(
    { mint: "Mint111", venue: "pumpswap", at: 100, liquidityUsd: 42_000, holders: 120, devSold: false },
    { enabled: true, maxQuote: 1_000_000n, minLiquidityUsd: 20_000, maxHolders: 500, skipIfDevSold: true },
  ));
});

test("AUD-042: Q14 refuses filtered and disabled migrations", async () => {
  const { planMigrationSnipe } = await import("../src/sniper.js");
  const base = { mint: "Mint111", venue: "raydium-cpmm", at: 100, liquidityUsd: 42_000, holders: 120, devSold: false };
  const config = { enabled: true, maxQuote: 100n, minLiquidityUsd: 20_000, maxHolders: 500, skipIfDevSold: true };
  refused("planMigrationSnipe", () => planMigrationSnipe({ ...base, liquidityUsd: 1 }, config));
  refused("planMigrationSnipe", () => planMigrationSnipe({ ...base, holders: 9_000 }, config));
  refused("planMigrationSnipe", () => planMigrationSnipe({ ...base, devSold: true }, config));
  refused("planMigrationSnipe", () => planMigrationSnipe(base, { ...config, enabled: false }));
});

it("sniper research returns diagnostics and a historical match count", async () => {
  const { analyzeMultiBuy, analyzeSniperConfig, backtestMigrationSnipe } = await import("../src/sniper.js");
  assert.deepEqual(analyzeSniperConfig({ trigger: { kind: "symbol", value: "A" }, buyAmountSol: 1,
    feeSol: 0, tipSol: 0, slippageBps: 0 }), []);
  assert.deepEqual(analyzeMultiBuy({ distribution: "equal", wallets: ["a"], perWalletSol: 1 }), []);
  const events = [1, 0].map(liquidityUsd => ({ mint: "m", venue: "v", at: 1, liquidityUsd, holders: 0, devSold: false }));
  assert.equal(backtestMigrationSnipe(events, { enabled: true, minLiquidityUsd: 1, skipIfDevSold: true, maxQuote: 1n }), 1);
});
