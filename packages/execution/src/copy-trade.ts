/**
 * Copy trading, modelled from Maestro's documented behaviour.
 *
 * Maestro publishes two facts that shape any honest implementation: it tracks the wallet RECEIVING the
 * tokens rather than the one sending the transaction, and its "frontrun" path exists only where a
 * public mempool does (EVM). On Solana the documented path is detection after the transaction is
 * mined, so the follower lands at best in the next block - a latency floor, not a trick.
 *
 * This module validates a copy-trade configuration and computes the follower's amount. It signs
 * nothing and promises no speed.
 */

import { FrontierPendingError, requireOwnerDecision } from "@bark/frontier";

function deferExecution(site: string, checkDecision: () => void): never {
  try {
    checkDecision();
  } catch (error) {
    if (!(error instanceof FrontierPendingError)) throw error;
  }
  throw new FrontierPendingError(undefined, site, "Q14", "deferred (Q14)");
}


export type Chain = "solana" | "evm";

export type Sizing =
  | { mode: "fixed"; sol: number }
  | { mode: "proportional"; shareBps: number };

export interface CopyTradeConfig {
  chain: Chain;
  /** Wallets to follow. Maestro allows 5, or 12 with its premium tier. */
  wallets: string[];
  premium: boolean;
  /** Only meaningful on chains with a public mempool. */
  frontrun: boolean;
  sizing: Sizing;
  /** Ceiling on priority fee; above it, the copy is skipped rather than overpaid. */
  maxPriorityFeeSol: number;
}

export const FREE_WALLET_LIMIT = 5;
export const PREMIUM_WALLET_LIMIT = 12;

export function validateCopyTradeConfig(config: CopyTradeConfig): string[] {
  return deferExecution(validateCopyTradeConfig.name, () => requireOwnerDecision("Q14", "validateCopyTradeConfig"));
}

/** Offline configuration diagnostics for research. */
export function analyzeCopyTradeConfig(config: CopyTradeConfig): string[] {
  const problems: string[] = [];
  const limit = config.premium ? PREMIUM_WALLET_LIMIT : FREE_WALLET_LIMIT;
  if (config.wallets.length === 0) problems.push("no wallets to follow");
  if (config.wallets.length > limit) problems.push(config.wallets.length + " wallets exceeds the limit of " + limit);
  if (new Set(config.wallets).size !== config.wallets.length) problems.push("a wallet is followed twice");
  if (config.chain === "solana" && config.frontrun) problems.push("Solana has no public mempool: frontrun is not available, the follower lands in a later slot");
  if (config.sizing.mode === "fixed" && (!Number.isFinite(config.sizing.sol) || config.sizing.sol <= 0)) problems.push("fixed sizing needs a positive SOL amount");
  if (config.sizing.mode === "proportional" && (!Number.isInteger(config.sizing.shareBps) || config.sizing.shareBps < 0 || config.sizing.shareBps > 10_000)) problems.push("proportional share must be 0..10000 bps");
  if (!Number.isFinite(config.maxPriorityFeeSol) || config.maxPriorityFeeSol < 0) problems.push("maxPriorityFeeSol cannot be negative");
  return problems;
}

export interface CopyDecision {
  follow: boolean;
  amountSol: number;
  reason: string;
}

/**
 * The follower's amount for a leader trade, clamped to what the follower can afford. A blocked copy
 * returns a reason rather than a zero amount with no explanation.
 */
export function planCopyTrade(
  leaderAmountSol: number,
  balanceSol: number,
  config: CopyTradeConfig,
  observedPriorityFeeSol: number,
): CopyDecision {
  return deferExecution(planCopyTrade.name, () => requireOwnerDecision("Q14", "planCopyTrade"));
}

function modelCopyTrade(
  leaderAmountSol: number,
  balanceSol: number,
  config: CopyTradeConfig,
  observedPriorityFeeSol: number,
): CopyDecision {
  if (!(leaderAmountSol > 0)) return { follow: false, amountSol: 0, reason: "leader amount is not positive" };
  if (observedPriorityFeeSol > config.maxPriorityFeeSol) {
    return { follow: false, amountSol: 0, reason: "priority fee " + observedPriorityFeeSol + " SOL exceeds the ceiling " + config.maxPriorityFeeSol };
  }
  const wanted = config.sizing.mode === "fixed" ? config.sizing.sol : (leaderAmountSol * config.sizing.shareBps) / 10_000;
  if (!(wanted > 0)) return { follow: false, amountSol: 0, reason: "sized amount rounds to zero" };
  if (wanted > balanceSol) return { follow: false, amountSol: 0, reason: "balance " + balanceSol + " SOL cannot fund " + wanted + " SOL" };
  return { follow: true, amountSol: wanted, reason: "copy " + wanted + " SOL" };
}

/** Count hypothetical matches in historical observations without returning an order. */
export function backtestCopyTrade(config: CopyTradeConfig, observations: readonly {
  leaderAmountSol: number; balanceSol: number; observedPriorityFeeSol: number;
}[]): number {
  return observations.filter(row => modelCopyTrade(row.leaderAmountSol, row.balanceSol, config, row.observedPriorityFeeSol).follow).length;
}
