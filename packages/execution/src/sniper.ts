/**
 * Sniper configuration and multi-wallet buys, modelled from Nova Light's documented UI.
 *
 * Nova documents a trigger (symbol, mint or creator), buy settings (amount, fee, tip, slippage), task
 * lifecycle, and a Multi Buy that fans one order across wallets in one of three distributions: Equal
 * (same amount each), Split (total divided), Custom (per-wallet amounts). Each wallet sends its own
 * transaction, so partial failure is a real state, not an edge case.
 *
 * This is a clean-room planning layer: it validates a config and computes what each wallet would send.
 * It signs nothing.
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


export type TriggerKind = "symbol" | "mint" | "creator";

export interface SniperTrigger {
  kind: TriggerKind;
  value: string;
}

export interface SniperConfig {
  trigger: SniperTrigger;
  buyAmountSol: number;
  feeSol: number;
  tipSol: number;
  slippageBps: number;
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function validateSniperConfig(config: SniperConfig): string[] {
  return deferExecution(validateSniperConfig.name, () => requireOwnerDecision("Q14", "validateSniperConfig"));
}

/** Offline configuration diagnostics for research. */
export function analyzeSniperConfig(config: SniperConfig): string[] {
  const problems: string[] = [];
  if (!Number.isFinite(config.buyAmountSol) || config.buyAmountSol <= 0) problems.push("buyAmountSol must be positive");
  if (!Number.isFinite(config.feeSol) || config.feeSol < 0) problems.push("feeSol cannot be negative");
  if (!Number.isFinite(config.tipSol) || config.tipSol < 0) problems.push("tipSol cannot be negative");
  // Owner pick N7 (8 Dec 2026): slippage is capped at 10000 bps everywhere, the execution policy's ceiling.
  if (!Number.isInteger(config.slippageBps) || config.slippageBps < 0 || config.slippageBps > 10_000) problems.push("slippageBps must be an integer from 0 to 10000");
  const value = config.trigger.value.trim();
  if (value.length === 0) problems.push("trigger value is empty");
  if (config.trigger.kind === "mint" && !BASE58.test(value)) problems.push("a mint trigger needs a base58 address");
  if (config.trigger.kind === "creator" && !BASE58.test(value)) problems.push("a creator trigger needs a base58 address");
  if (config.trigger.kind === "symbol" && !/^[A-Za-z0-9]{1,16}$/.test(value)) problems.push("a symbol trigger is 1-16 alphanumerics");
  if (config.tipSol > 0 && config.feeSol === 0) problems.push("a tip without a fee is unusual: check both fields");
  return problems;
}

export type Distribution = "equal" | "split" | "custom";

export interface MultiBuyPlan {
  buys: Array<{ wallet: string; amountSol: number }>;
  totalSol: number;
  warnings: string[];
}

export interface MultiBuyRequest {
  distribution: Distribution;
  wallets: string[];
  /** Equal only: the amount every wallet buys. */
  perWalletSol?: number;
  /** Split only: the total divided across wallets. */
  totalSol?: number;
  /** Custom only: one amount per wallet, in the same order. */
  customSol?: number[];
}

export function planMultiBuy(request: MultiBuyRequest): MultiBuyPlan {
  return deferExecution(planMultiBuy.name, () => requireOwnerDecision("Q14", "planMultiBuy"));
}

function modelMultiBuy(request: MultiBuyRequest): MultiBuyPlan {
  if (request.wallets.length === 0) throw new Error("multi buy needs at least one wallet");
  if (new Set(request.wallets).size !== request.wallets.length) throw new Error("multi buy wallets must be unique");
  const warnings: string[] = [];
  let buys: Array<{ wallet: string; amountSol: number }>;
  if (request.distribution === "equal") {
    const per = request.perWalletSol;
    if (per === undefined || !Number.isFinite(per) || per <= 0) throw new Error("equal distribution needs a positive perWalletSol");
    buys = request.wallets.map((wallet) => ({ wallet, amountSol: per }));
  } else if (request.distribution === "split") {
    const total = request.totalSol;
    if (total === undefined || !Number.isFinite(total) || total <= 0) throw new Error("split distribution needs a positive totalSol");
    const per = total / request.wallets.length;
    buys = request.wallets.map((wallet) => ({ wallet, amountSol: per }));
    if (!Number.isInteger(per * 1_000_000_000)) warnings.push("split amount is not an exact lamport; round per wallet before signing");
  } else {
    const custom = request.customSol;
    if (custom === undefined || custom.length !== request.wallets.length) throw new Error("custom distribution needs one amount per wallet");
    buys = request.wallets.map((wallet, index) => ({ wallet, amountSol: custom[index] as number }));
    if (buys.some((buy) => !Number.isFinite(buy.amountSol) || buy.amountSol <= 0)) throw new Error("every custom amount must be positive");
    const zeros = buys.filter((buy) => buy.amountSol === 0).length;
    if (zeros > 0) warnings.push(zeros + " wallet(s) would buy nothing");
  }
  const totalSol = buys.reduce((sum, buy) => sum + buy.amountSol, 0);
  return { buys, totalSol, warnings };
}
export interface MigrationEvent {
  mint: string;
  /** Venue the token graduated to, as the indexer named it. */
  venue: string;
  /** Unix seconds. */
  at: number;
  liquidityUsd: number;
  holders: number;
  /** True when the launch creator is recorded as having sold before or at migration. */
  devSold: boolean;
}

export interface MigrationSnipeConfig {
  enabled: boolean;
  /** Largest quote amount this planner will propose, in quote units. */
  maxQuote: bigint;
  /** Below this liquidity the event is ignored. */
  minLiquidityUsd: number;
  /** Optional crowd filter: skip above this holder count. */
  maxHolders?: number;
  /** Skip when the creator is recorded as sold. */
  skipIfDevSold: boolean;
}

export interface MigrationSnipePlan {
  action: "buy" | "skip";
  reasons: string[];
  order?: { mint: string; venue: string; quote: bigint };
}

/**
 * Decides whether a graduation event becomes a buy intent.
 *
 * The thresholds are policy, not measured edge: this project has not backtested migration sniping, and the
 * function says which rule fired so a reader can disagree with the rule rather than with a verdict.
 */
export function planMigrationSnipe(event: MigrationEvent, config: MigrationSnipeConfig): MigrationSnipePlan {
  return deferExecution(planMigrationSnipe.name, () => requireOwnerDecision("Q14", "planMigrationSnipe"));
}

function modelMigrationSnipe(event: MigrationEvent, config: MigrationSnipeConfig): MigrationSnipePlan {
  const reasons: string[] = [];
  if (!config.enabled) return { action: "skip", reasons: ["planner disabled"] };
  if (config.maxQuote <= 0n) throw new Error("maxQuote must be positive");
  if (!Number.isFinite(event.liquidityUsd) || event.liquidityUsd < 0) throw new Error("liquidity must be non-negative");
  if (!Number.isInteger(event.holders) || event.holders < 0) throw new Error("holders must be a non-negative integer");
  if (event.liquidityUsd < config.minLiquidityUsd) reasons.push("liquidity " + event.liquidityUsd + " below floor " + config.minLiquidityUsd);
  if (config.maxHolders !== undefined && event.holders > config.maxHolders) reasons.push("holders " + event.holders + " above cap " + config.maxHolders);
  if (config.skipIfDevSold && event.devSold) reasons.push("creator recorded as sold");
  if (reasons.length > 0) return { action: "skip", reasons };
  return { action: "buy", reasons: ["liquidity and holder filters passed"], order: { mint: event.mint, venue: event.venue, quote: config.maxQuote } };
}

export function analyzeMultiBuy(request: MultiBuyRequest): readonly string[] {
  return modelMultiBuy(request).warnings;
}

export function backtestMigrationSnipe(events: readonly MigrationEvent[], config: MigrationSnipeConfig): number {
  return events.filter(event => modelMigrationSnipe(event, config).action === "buy").length;
}
