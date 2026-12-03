/**
 * Monthly operating cost, from published terms.
 *
 * The map has published numbers in separate findings - RPC credits and streaming plans (F45),
 * senders (F57), wallet vendors (F65) and data APIs (F49) - and no place that adds them up.
 * A founder choosing a stack needs the sum, not five tables.
 *
 * Two rules carried from the rest of this repository: every line states its basis, and anything that
 * is an estimate says so rather than blending into the published numbers.
 */

import { estimateMonthlyCost } from "@bark/embedded";

export interface Profile {
  traders: number;
  signaturesPerTraderPerDay: number;
  /** RPC calls per month, all sources; finite estimate within the safe numeric range.
   * For Helius budgeting, assume one credit per call. */
  rpcCallsPerMonth: number;
  /** Peak transactions per second submitted. Zero means no sender subscription. */
  senderTpsPeak: number;
  /** Whether mainnet LaserStream gRPC access is required (traffic volume is not modelled). */
  streaming: boolean;
  /** Wallet vendor key from @bark/embedded's published terms. */
  walletVendor: string;
}

export interface LineItem {
  name: string;
  usdPerMonth: number;
  /** published or estimate. */
  basis: "published" | "estimate";
  detail: string;
}

export interface CostReport {
  lines: LineItem[];
  totalUsd: number;
  /** The share of the total that rests on estimates rather than published terms. */
  estimatedShare: number;
}

/** Published paid-tier terms, snapshot checked 2026-11-23:
 * https://helius.dev/docs/billing/plans and https://helius.dev/docs/billing/additional-credits.
 */
export const HELIUS_PLANS = {
  Developer: { usdPerMonth: 49, includedCredits: 10_000_000, grpc: "devnet" },
  Business: { usdPerMonth: 499, includedCredits: 100_000_000, grpc: "devnet+mainnet" },
  Professional: { usdPerMonth: 999, includedCredits: 200_000_000, grpc: "devnet+mainnet" },
} as const;

export const HELIUS_ADDITIONAL_CREDITS_USD_PER_MILLION = 5;
/** Optional Professional-only allowance, not an access fee or an automatic charge. */
export const HELIUS_PROFESSIONAL_DATA_ADD_ON = { terabytes: 5, usdPerMonth: 400 } as const;

type HeliusPlan = keyof typeof HELIUS_PLANS;

function heliusPlan(credits: number, streaming: boolean): HeliusPlan {
  // At 100M and 200M credits, moving up a tier costs the same as buying the
  // equivalent extra credits. Prefer the larger included allocation at a tie.
  if (credits >= HELIUS_PLANS.Professional.includedCredits) return "Professional";
  if (streaming || credits >= HELIUS_PLANS.Business.includedCredits) return "Business";
  return "Developer";
}

/** NextBlock published tiers: free 1 TX/10s, 249 at 5 TPS, 749 at 20, 1749 at 50. */
const SENDER_TIERS: Array<{ tps: number; usd: number }> = [
  { tps: 5, usd: 249 },
  { tps: 20, usd: 749 },
  { tps: 50, usd: 1_749 },
];

/** Hosting for Postgres plus ClickHouse plus a small app tier. No provider was priced in the map. */
const HOSTING_ESTIMATE_USD = 150;

export function monthlyCost(profile: Profile): CostReport {
  if (profile.traders < 0 || profile.rpcCallsPerMonth < 0 || profile.senderTpsPeak < 0) {
    throw new Error("usage cannot be negative");
  }
  if (!Number.isFinite(profile.rpcCallsPerMonth) || profile.rpcCallsPerMonth > Number.MAX_SAFE_INTEGER) {
    throw new Error("RPC call estimate must be finite and within the safe numeric range");
  }
  if (typeof profile.streaming !== "boolean") throw new Error("mainnet streaming requirement must be a boolean");

  const lines: LineItem[] = [];

  // The profile supplies calls, not metered credits. Model one credit per call;
  // actual credit consumption depends on the RPC methods and streaming traffic.
  const credits = profile.rpcCallsPerMonth;
  const planName = heliusPlan(credits, profile.streaming);
  const plan = HELIUS_PLANS[planName];
  const billableCredits = Math.max(0, credits - plan.includedCredits);
  // At $5/M, each 200,000 extra credits costs one dollar. Divide once and round
  // the overage before adding the integer base fee, retaining single-credit precision.
  const creditsPerDollar = 1_000_000 / HELIUS_ADDITIONAL_CREDITS_USD_PER_MILLION;
  const rpc = plan.usdPerMonth + Math.ceil(billableCredits / creditsPerDollar);
  lines.push({
    name: "rpc",
    usdPerMonth: rpc,
    basis: billableCredits > 0 ? "estimate" : "published",
    detail: `Helius ${planName}: $${plan.usdPerMonth}/month, ${plan.includedCredits / 1_000_000}M credits; ` +
      `gRPC ${plan.grpc}; $5 per million additional credits; assumes 1 credit per RPC call` +
      (profile.streaming ? "; mainnet gRPC access included, streaming traffic credits unavailable (not included in estimate)" : ""),
  });

  if (profile.senderTpsPeak > 0) {
    const tier = SENDER_TIERS.find((candidate) => profile.senderTpsPeak <= candidate.tps);
    if (tier === undefined) {
      lines.push({
        name: "sender",
        usdPerMonth: 0,
        basis: "estimate",
        detail: "above the published 50 TPS tier; enterprise pricing is negotiated",
      });
    } else {
      lines.push({
        name: "sender",
        usdPerMonth: tier.usd,
        basis: "published",
        detail: "published tier covering " + tier.tps + " TPS",
      });
    }
  }

  const wallet = estimateMonthlyCost(profile.walletVendor, {
    maus: profile.traders,
    signaturesPerUserPerDay: profile.signaturesPerTraderPerDay,
  });
  lines.push({
    name: "wallets",
    usdPerMonth: wallet.usdPerMonth,
    basis: wallet.withinFreeTier ? "published" : "published",
    detail: profile.walletVendor + " at " + wallet.signatures + " signatures/month",
  });

  lines.push({
    name: "hosting",
    usdPerMonth: HOSTING_ESTIMATE_USD,
    basis: "estimate",
    detail: "Postgres, ClickHouse and an app tier; no host was priced in the map",
  });

  const totalUsd = Math.ceil(lines.reduce((sum, line) => sum + line.usdPerMonth, 0));
  const estimatedUsd = lines.filter((line) => line.basis === "estimate").reduce((sum, line) => sum + line.usdPerMonth, 0);
  return { lines, totalUsd, estimatedShare: totalUsd === 0 ? 0 : estimatedUsd / totalUsd };
}
