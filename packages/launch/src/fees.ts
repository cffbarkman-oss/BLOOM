import { requireOwnerDecision } from "@bark/frontier";
import { assertLaunchConfig, type LaunchConfig } from "./config.js";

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

export interface NotionalFeeSplit extends Omit<FeeSplit, "dust"> {
  disclosedResidual: bigint;
  /** Absent on a trade-notional split. */
  dust?: never;
}

/** Price an explicit notional under Q03. Bare bigint retains the historical
 * test-only collected-fee contract until its pinned audit vector can migrate. */
export function splitFee(input: { readonly tradeNotional: bigint } | bigint, config: LaunchConfig): NotionalFeeSplit | FeeSplit {
  if (process.env.BARK_FRONTIER_PROFILE !== "test") requireOwnerDecision("Q03", "launch.splitFee");
  if (typeof input === "bigint") return legacyCollectedFee(input, config);
  assertLaunchConfig(config);
  const notional = input.tradeNotional;
  if (typeof notional !== "bigint" || notional < 0n) throw new RangeError("invalid trade notional");
  const share = (bps: number) => notional * BigInt(bps) / 10_000n;
  const protocolBase = share(config.protocolFeeBps);
  const creator = share(config.creatorFeeBps);
  const referral = share(config.referralFeeBps);
  // Only a positive protocol rate may take the rounding residual. With a 0% protocol fee the
  // residual is not charged: the gross is the sum of the floored legs, on every notional.
  const disclosedResidual = config.protocolFeeBps
    ? share(totalPlatformFeeBps(config)) - protocolBase - creator - referral : 0n;
  const protocol = protocolBase + disclosedResidual;
  return { gross: protocol + creator + referral, protocol, creator, referral, disclosedResidual };
}

function legacyCollectedFee(grossLamports: bigint, config: LaunchConfig): FeeSplit {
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
export function assertSplitBalances(split: Pick<FeeSplit, "gross" | "protocol" | "creator" | "referral">): void {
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
