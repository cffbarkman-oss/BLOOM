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
 *
 * One exception, by owner decision (Charlie, 10 Dec 2026): at a 0% protocol rate the protocol
 * receives nothing, not the remainder. The remainder is then not charged at all: the fee is the
 * sum of the floored creator and referral shares. The parts still sum to the fee that is charged,
 * and nothing is collected that has no recipient. Above 0% nothing changes.
 *
 * Because the remainder goes to the protocol, a wrong rate does not unbalance a split: a negative
 * creator rate would only move the creator's money into the protocol amount. So every rate and every
 * amount is checked on its own, and a wrong one is refused, never rounded or clamped.
 */

import { requireOwnerDecision } from "@bark/frontier";
import { assertLaunchConfig, type LaunchConfig } from "./config.js";

const BPS = 10_000n;

export interface FeeSplit {
  /**
   * Total fee charged on the trade, in lamports. Above a 0% protocol rate this is the amount
   * passed in. At a 0% protocol rate it is the sum of the creator and referral shares, which can
   * be less than the amount passed in: the difference is not charged.
   */
  gross: bigint;
  protocol: bigint;
  creator: bigint;
  referral: bigint;
  /**
   * Rounding dust that could not be assigned to a share. It is part of the protocol amount, so
   * it exists only above a 0% protocol rate; at a 0% protocol rate it is 0.
   */
  dust: bigint;
}

/** One fee rate as a bigint. Throws unless it is a whole number of basis points from 0 to 10000. */
function feeRate(value: unknown, leg: string): bigint {
  if (typeof value !== "bigint" && (typeof value !== "number" || !Number.isInteger(value))) {
    throw new RangeError(leg + " fee rate must be a whole number of basis points");
  }
  const rate = BigInt(value);
  if (rate < 0n || rate > BPS) {
    throw new RangeError(leg + " fee rate is " + rate.toString() + " bps, outside 0..10000: the fee shares do not fit in the fee");
  }
  return rate;
}

/**
 * The three fee rates of a configuration, each read once. Together they are at most 10000 bps, so
 * floored shares taken at these rates always fit inside the amount they are taken from.
 *
 * This is not the launch policy: validateLaunchConfig holds the lower ceilings a launch must meet.
 */
function feeRates(config: LaunchConfig): { protocol: bigint; creator: bigint; referral: bigint; total: bigint } {
  // The text "0" is a 0% protocol rate, as it was before. No other text is read as a rate.
  const protocolFeeBps: unknown = config.protocolFeeBps;
  const protocol = feeRate(protocolFeeBps === "0" ? 0n : protocolFeeBps, "protocol");
  const creator = feeRate(config.creatorFeeBps, "creator");
  const referral = feeRate(config.referralFeeBps, "referral");
  const total = protocol + creator + referral;
  if (total > BPS) {
    throw new RangeError("fee rates total " + total.toString() + " bps, above 10000: the fee shares do not fit in the fee");
  }
  return { protocol, creator, referral, total };
}

/**
 * Splits a gross fee according to the launch configuration.
 *
 * Every share is floored. Above a 0% protocol rate the protocol takes its floored share plus the
 * remainder, and the fee charged is the amount passed in. At a 0% protocol rate the protocol
 * takes nothing and the fee charged is the returned `gross`, the sum of the two other shares.
 *
 * Throws, on a fee of 0 too, when the fee is not a bigint of zero or more, when a rate is not a
 * whole number within 0..10000 bps, or when the three rates total more than 10000 bps.
 */
export function splitFee(grossLamports: bigint, config: LaunchConfig): FeeSplit {
  if (process.env.BARK_FRONTIER_PROFILE !== "test") requireOwnerDecision("Q03", "launch.splitFee");
  if (typeof grossLamports !== "bigint") {
    throw new TypeError("fee must be a bigint in lamports");
  }
  if (grossLamports < 0n) {
    throw new Error("fee cannot be negative");
  }
  const rates = feeRates(config);
  const share = (rate: bigint): bigint => (grossLamports * rate) / BPS;

  const creator = share(rates.creator);
  const referral = share(rates.referral);
  const protocolBase = share(rates.protocol);
  if (rates.protocol === 0n) {
    // Owner decision (Charlie, 10 Dec 2026): a 0% protocol rate pays the protocol nothing. The
    // remainder is not charged, so it is not paid to the protocol and it is not collected. The two
    // shares fit inside the amount passed in, because feeRates refuses rates that total over 100%.
    return { gross: creator + referral, protocol: 0n, creator, referral, dust: 0n };
  }
  const dust = grossLamports - creator - referral - protocolBase;

  return {
    gross: grossLamports,
    protocol: protocolBase + dust,
    creator,
    referral,
    dust,
  };
}

export interface NotionalFeeSplit extends Omit<FeeSplit, "dust"> {
  disclosedResidual: bigint;
  /** Absent on a trade-notional split. */
  dust?: never;
}

/**
 * Candidate rule, not approved (owner pick A2, 8 Dec 2026). Nothing selects it: splitFee above is
 * the live rule. A66 proposed it for Q03: each share is a floored rate of the trade notional, and
 * only a positive protocol rate takes the rounding residual. With a 0% protocol fee the residual is
 * not charged: the gross is the sum of the floored shares, on every notional. The rule is chosen
 * with the zero-fee work (F1-F10). Since the owner decision of 10 Dec 2026 splitFee does the same at
 * a 0% protocol rate, on the amount it is given; above 0% the two rules still differ and this one
 * stays unselected.
 */
export function candidateNotionalSplit(input: { readonly tradeNotional: bigint }, config: LaunchConfig): NotionalFeeSplit {
  if (process.env.BARK_FRONTIER_PROFILE !== "test") requireOwnerDecision("Q03", "launch.candidateNotionalSplit");
  assertLaunchConfig(config);
  const notional = input.tradeNotional;
  if (typeof notional !== "bigint" || notional < 0n) throw new RangeError("invalid trade notional");
  const share = (bps: number) => notional * BigInt(bps) / 10_000n;
  const protocolBase = share(config.protocolFeeBps);
  const creator = share(config.creatorFeeBps);
  const referral = share(config.referralFeeBps);
  const disclosedResidual = config.protocolFeeBps
    ? share(totalPlatformFeeBps(config)) - protocolBase - creator - referral : 0n;
  const protocol = protocolBase + disclosedResidual;
  return { gross: protocol + creator + referral, protocol, creator, referral, disclosedResidual };
}

/**
 * Throws unless every amount is a bigint of zero or more and the shares sum exactly to the gross
 * amount. The sum alone is not enough: a protocol share of 20 and a creator share of -10 sum to 10.
 */
export function assertSplitBalances(split: Pick<FeeSplit, "gross" | "protocol" | "creator" | "referral">): void {
  for (const field of ["gross", "protocol", "creator", "referral"] as const) {
    const amount: unknown = split[field];
    if (typeof amount !== "bigint" || amount < 0n) {
      throw new RangeError("fee split " + field + " must be a non-negative bigint");
    }
  }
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
 *
 * It reads the rates as splitFee does and refuses the same ones, so a cost is never shown for a
 * fee that could not be split. Throws a RangeError instead of returning NaN or a netted total.
 */
export function totalPlatformFeeBps(config: LaunchConfig): number {
  return Number(feeRates(config).total);
}
