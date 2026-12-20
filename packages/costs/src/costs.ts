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

import { COST_TERMS, estimateMonthlyCost } from "@bark/embedded";

export interface Profile {
  /** Monthly active traders: a whole, nonnegative count within the safe integer range. */
  traders: number;
  /** Average signatures per trader per day: finite and nonnegative; fractions are averages. */
  signaturesPerTraderPerDay: number;
  /** RPC calls per month, all sources; finite estimate within the safe numeric range.
   * For Helius budgeting, assume one credit per call. */
  rpcCallsPerMonth: number;
  /** Peak transactions per second submitted, finite and nonnegative. Zero means no sender subscription. */
  senderTpsPeak: number;
  /** Whether mainnet LaserStream gRPC access is required (traffic volume is not modelled). */
  streaming: boolean;
  /** Wallet vendor key from @bark/embedded's published terms, exactly as listed there (no padding). */
  walletVendor: string;
}

export interface LineItem {
  name: string;
  /** Monthly price in USD, or null when no price is known for this line at all. */
  usdPerMonth: number | null;
  /** published or estimate; unavailable when there is no price to estimate. */
  basis: "published" | "estimate" | "unavailable";
  detail: string;
}

export interface CostReport {
  lines: LineItem[];
  /** The lines with a known price, added up and rounded up. */
  totalUsd: number;
  /** True when at least one line has no known price, so totalUsd is a lower bound, not a bill. */
  totalIsLowerBound: boolean;
  /** The share of the known total that rests on estimates rather than published terms. */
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

// A malformed profile is refused by name rather than priced. A "< 0" check alone lets it through:
// NaN < 0 is false, so a NaN peak rate used to read as "no sender", and 1.5 traders passed as a head count.
// Strings are not coerced either: "5" compares as 5 and would quietly buy a sender tier.

function requireCount(value: unknown, field: string): number {
  if (typeof value !== "number") throw new TypeError(field + " must be a number, got " + typeof value);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(field + " must be a nonnegative safe integer, got " + value);
  }
  return value;
}

function requireRate(value: unknown, field: string): number {
  if (typeof value !== "number") throw new TypeError(field + " must be a number, got " + typeof value);
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(field + " must be a finite nonnegative number, got " + value);
  }
  return value;
}

function requireWalletVendor(value: unknown): string {
  if (typeof value !== "string") throw new TypeError("wallet vendor must be a string key, got " + typeof value);
  if (value.length === 0 || value.trim() !== value) {
    throw new RangeError("wallet vendor must be a non-empty key without surrounding whitespace");
  }
  // An own key only: an inherited name such as "toString" would index a function and price as NaN.
  if (!Object.hasOwn(COST_TERMS, value)) throw new RangeError("no published wallet terms for " + value);
  return value;
}

export function monthlyCost(profile: Profile): CostReport {
  // Read each field once, then price only the validated copies, so a getter or proxy cannot
  // pass validation with one value and be priced with another.
  const { traders: rawTraders, signaturesPerTraderPerDay: rawSignatures, rpcCallsPerMonth, senderTpsPeak: rawSenderTps,
    streaming, walletVendor: rawWalletVendor } = profile;
  const traders = requireCount(rawTraders, "trader count");
  const signaturesPerTraderPerDay = requireRate(rawSignatures, "signatures per trader per day");
  const senderTpsPeak = requireRate(rawSenderTps, "peak sender TPS");
  if (rpcCallsPerMonth < 0) throw new Error("usage cannot be negative");
  if (!Number.isFinite(rpcCallsPerMonth) || rpcCallsPerMonth > Number.MAX_SAFE_INTEGER) {
    throw new Error("RPC call estimate must be finite and within the safe numeric range");
  }
  if (typeof streaming !== "boolean") throw new Error("mainnet streaming requirement must be a boolean");
  const walletVendor = requireWalletVendor(rawWalletVendor);

  const lines: LineItem[] = [];

  // The profile supplies calls, not metered credits. Model one credit per call;
  // actual credit consumption depends on the RPC methods and streaming traffic.
  const credits = rpcCallsPerMonth;
  const planName = heliusPlan(credits, streaming);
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
      (streaming ? "; mainnet gRPC access included, streaming traffic credits unavailable (not included in estimate)" : ""),
  });

  if (senderTpsPeak > 0) {
    const tier = SENDER_TIERS.find((candidate) => senderTpsPeak <= candidate.tps);
    if (tier === undefined) {
      lines.push({
        name: "sender",
        usdPerMonth: null,
        basis: "unavailable",
        detail: "above the published 50 TPS tier; enterprise pricing is negotiated, so no price is known and this line is excluded from the total",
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

  const wallet = estimateMonthlyCost(walletVendor, {
    maus: traders,
    signaturesPerUserPerDay: signaturesPerTraderPerDay,
  });
  lines.push({
    name: "wallets",
    usdPerMonth: wallet.usdPerMonth,
    basis: "published",
    detail: walletVendor + " at " + wallet.signatures + " signatures/month",
  });

  lines.push({
    name: "hosting",
    usdPerMonth: HOSTING_ESTIMATE_USD,
    basis: "estimate",
    detail: "Postgres, ClickHouse and an app tier; no host was priced in the map",
  });

  // A line with no known price contributes nothing and marks the total as a lower bound:
  // an unknown sender price is not a free sender.
  const known = lines.filter((line): line is LineItem & { usdPerMonth: number } => line.usdPerMonth !== null);
  const totalUsd = Math.ceil(known.reduce((sum, line) => sum + line.usdPerMonth, 0));
  const estimatedUsd = known.filter((line) => line.basis === "estimate").reduce((sum, line) => sum + line.usdPerMonth, 0);
  return {
    lines,
    totalUsd,
    totalIsLowerBound: known.length !== lines.length,
    estimatedShare: totalUsd === 0 ? 0 : estimatedUsd / totalUsd,
  };
}
