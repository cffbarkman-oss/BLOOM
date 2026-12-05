/**
 * Exact fee splitting.
 *
 * Every venue charges a slightly different combination (Appendix A), and every one of them
 * has to answer the same question: how do you divide a trade's fee between protocol, creator
 * and referrer without losing or inventing a lamport?
 *
 * The rule here is that integer division floors every share and the remainder goes to the
 * protocol. That makes the split exact by construction - the parts always sum to the whole -
 * and it makes the rounding direction explicit instead of accidental.
 */

import { requireOwnerDecision } from "@bark/frontier";
import type { LaunchConfig } from "./config.js";

const BPS = 10_000;

export interface FeeSplit {
  /** Total fee charged on the trade, in lamports. */
  gross: bigint;
  protocol: bigint;
  creator: bigint;
  referral: bigint;
  /** Rounding dust that could not be assigned to a share; always goes to the protocol. */
  dust: bigint;
}

/** Splits a gross fee according to the launch configuration. */
export function splitFee(grossLamports: bigint, config: LaunchConfig): FeeSplit {
  if (process.env.BARK_FRONTIER_PROFILE !== "test") requireOwnerDecision("Q03", "launch.splitFee");
  if (grossLamports < 0n) {
    throw new Error("fee cannot be negative");
  }
  const share = (bps: number): bigint => (grossLamports * BigInt(bps)) / BigInt(BPS);

  const creator = share(config.creatorFeeBps);
  const referral = share(config.referralFeeBps);
  const protocolBase = share(config.protocolFeeBps);
  const dust = grossLamports - creator - referral - protocolBase;

  return {
    gross: grossLamports,
    protocol: protocolBase + dust,
    creator,
    referral,
    dust,
  };
}

/** Throws if a split does not sum exactly to its gross amount. */
export function assertSplitBalances(split: FeeSplit): void {
  const sum = split.protocol + split.creator + split.referral;
  if (sum !== split.gross) {
    throw new Error("fee split does not balance: " + sum.toString() + " != " + split.gross.toString());
  }
}

/**
 * The total cost a trader pays on a buy, in basis points.
 *
 * Deliberately excludes priority fee, signature fee and rent: those are network and
 * account costs, not platform take, and conflating them is how UIs end up hiding the real
 * cost of a trade.
 */
export function totalPlatformFeeBps(config: LaunchConfig): number {
  return config.protocolFeeBps + config.creatorFeeBps + config.referralFeeBps;
}
