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

import { isProxy } from "node:util/types";
import { FrontierPendingError, requireOwnerDecision } from "@bark/frontier";
import { applyBps, decodeBase58, isBase58, PUBLIC_KEY_LENGTH } from "@bark/solana";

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
  return inspectConfig(config).problems;
}

// Missing, inherited and unreadable values cannot authorize a hypothetical match.
function field(record: unknown, key: string | number): unknown {
  if (record === null || typeof record !== "object" || isProxy(record)) return undefined;
  if (Array.isArray(record) !== (typeof key === "number") || !Object.hasOwn(record, key)) return undefined;
  try {
    return Reflect.get(record, key);
  } catch {
    return undefined;
  }
}

// Both chains use SOL units in this research schema.
// Scale decimal digits directly so even 1e-9 SOL stays exact.
function lamports(value: unknown): bigint | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  const [decimal, exponent = "0"] = value.toString().split("e");
  const [whole, fraction = ""] = decimal.split(".");
  const shift = 9 + Number(exponent) - fraction.length;
  if (shift < 0) return undefined;
  const units = BigInt(whole + fraction) * 10n ** BigInt(shift);
  return units <= BigInt(Number.MAX_SAFE_INTEGER) ? units : undefined;
}

function walletIdentity(chain: unknown, wallet: unknown): string | undefined {
  if (typeof wallet !== "string") return undefined;
  if (chain === "evm" && /^0x[0-9a-fA-F]{40}$/.test(wallet)) return wallet.toLowerCase();
  if (chain === "solana" && wallet.length >= 32 && wallet.length <= 44 &&
      isBase58(wallet) && decodeBase58(wallet).length === PUBLIC_KEY_LENGTH) return wallet;
  return undefined;
}

function checkWallets(wallets: unknown, chain: unknown, limit: number, problems: string[]): void {
  if (isProxy(wallets) || !Array.isArray(wallets)) {
    problems.push("wallets must be an array");
    return;
  }
  const count = wallets.length;
  if (count === 0) problems.push("no wallets to follow");
  if (count > limit) {
    problems.push(count + " wallets exceeds the limit of " + limit);
    return;
  }
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    const identity = walletIdentity(chain, field(wallets, i));
    if (identity === undefined) problems.push("invalid wallet address at index " + i);
    else if (seen.has(identity)) problems.push("a wallet is followed twice");
    else seen.add(identity);
  }
}

type ResearchSizing = { mode: "fixed"; fixedLamports: bigint } | { mode: "proportional"; shareBps: number };

function inspectConfig(config: CopyTradeConfig) {
  const problems: string[] = [];
  const chain = field(config, "chain");
  const premium = field(config, "premium");
  const frontrun = field(config, "frontrun");
  if (chain !== "solana" && chain !== "evm") problems.push("unsupported chain");
  if (typeof premium !== "boolean") problems.push("premium must be a boolean");
  if (typeof frontrun !== "boolean") problems.push("frontrun must be a boolean");
  if (chain === "solana" && frontrun === true) problems.push("Solana has no public mempool: frontrun is not available, the follower lands in a later slot");
  checkWallets(field(config, "wallets"), chain, premium === true ? PREMIUM_WALLET_LIMIT : FREE_WALLET_LIMIT, problems);

  const input = field(config, "sizing");
  const mode = field(input, "mode");
  let sizing: ResearchSizing | undefined;
  if (mode === "fixed") {
    const fixedLamports = lamports(field(input, "sol"));
    if (fixedLamports === undefined || fixedLamports === 0n) {
      problems.push("fixed sizing requires a positive safe integer in lamports");
    } else sizing = { mode, fixedLamports };
  } else if (mode === "proportional") {
    const shareBps = field(input, "shareBps");
    if (typeof shareBps !== "number" || !Number.isInteger(shareBps) || shareBps < 0 || shareBps > 10_000) {
      problems.push("proportional share must be 0..10000 bps");
    } else sizing = { mode, shareBps };
  } else problems.push("unknown sizing mode");

  const ceiling = lamports(field(config, "maxPriorityFeeSol"));
  if (ceiling === undefined) problems.push("maxPriorityFeeSol must represent a non-negative, safe integer in lamports");
  return { problems, sizing, ceiling };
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

/**
 * Count hypothetical matches only. Invalid configs and sparse histories yield zero.
 * Skip malformed rows individually. The fee ceiling and size limit apply independently.
 */
export function backtestCopyTrade(config: CopyTradeConfig, observations: readonly {
  leaderAmountSol: number; balanceSol: number; observedPriorityFeeSol: number;
}[]): number {
  const { problems, sizing, ceiling } = inspectConfig(config);
  if (problems.length || !sizing || ceiling === undefined) return 0;
  if (isProxy(observations) || !Array.isArray(observations)) return 0;
  const count = observations.length;
  let matches = 0;
  for (let i = 0; i < count; i++) {
    if (!Object.hasOwn(observations, i)) return 0;
    const row = field(observations, i);
    const leader = lamports(field(row, "leaderAmountSol"));
    const balance = lamports(field(row, "balanceSol"));
    const fee = lamports(field(row, "observedPriorityFeeSol"));
    if (!leader || !balance || fee === undefined || fee > ceiling) continue;
    const wanted = sizing.mode === "fixed" ? sizing.fixedLamports : applyBps(leader, sizing.shareBps);
    if (wanted > 0n && wanted <= balance) matches++;
  }
  return matches;
}
