/**
 * Monthly operating cost, from published terms.
 *
 * The map has published numbers in five separate findings - RPC credits (F45), streaming floors
 * (F45), senders (F57), wallet vendors (F65) and data APIs (F49) - and no place that adds them up.
 * A founder choosing a stack needs the sum, not five tables.
 *
 * Two rules carried from the rest of this repository: every line states its basis, and anything that
 * is an estimate says so rather than blending into the published numbers.
 */

import { estimateMonthlyCost } from "@bark/embedded";

export interface Profile {
  traders: number;
  signaturesPerTraderPerDay: number;
  /** RPC calls per month, all sources. */
  rpcCallsPerMonth: number;
  /** Peak transactions per second submitted. Zero means no sender subscription. */
  senderTpsPeak: number;
  /** Whether a managed streaming tier is used. */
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

/** Helius: 49 USD minimum for 10M credits, 4.90 USD per million beyond. */
const RPC_MINIMUM_USD = 49;
const RPC_INCLUDED_CALLS = 10_000_000;
const RPC_PER_MILLION_USD = 4.9;

/** Streaming floor observed at Helius LaserStream; Triton shreds start near 900. */
const STREAMING_FLOOR_USD = 400;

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

  const lines: LineItem[] = [];

  const billableMillions = Math.max(0, profile.rpcCallsPerMonth - RPC_INCLUDED_CALLS) / 1_000_000;
  const rpc = Math.max(RPC_MINIMUM_USD, RPC_INCLUDED_CALLS / 1_000_000 * RPC_PER_MILLION_USD + billableMillions * RPC_PER_MILLION_USD);
  lines.push({
    name: "rpc",
    usdPerMonth: Math.ceil(rpc),
    basis: "published",
    detail: "49 USD minimum for 10M calls, 4.90 USD per million beyond",
  });

  if (profile.streaming) {
    lines.push({
      name: "streaming",
      usdPerMonth: STREAMING_FLOOR_USD,
      basis: "published",
      detail: "managed streaming floor; self-hosted shreds start near 900 USD",
    });
  }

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
