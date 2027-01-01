/**
 * Embedded wallet cost, as a function of trading intensity.
 *
 * F65 found the pricing unit decides the vendor: at consumer intensity a per-signature model is
 * cheap, and at trading intensity it is two orders of magnitude more expensive than a per-user one.
 * A wallet decision that ignores the signing rate is a bet on your own users' inactivity, so the
 * arithmetic belongs in code that can be re-run when the real rate is measured.
 *
 * Published terms, fetched 2026-11-19. These are pricing-page readings, not contracts.
 */

export interface CostTerms {
  /** Monthly fee floor in USD. */
  baseUsd: number;
  /** Free signatures per month. */
  freeSignatures: number;
  /** Free monthly active users. */
  freeMau: number;
  /** USD per signature after the free tier; null when the vendor does not meter signatures. */
  perSignatureUsd: number | null;
  /** USD per MAU after the free tier; null when the vendor does not meter users. */
  perMauUsd: number | null;
  /** MAUs included in the base fee, where the tier bundles them. */
  includedMau: number;
}

export const COST_TERMS: Record<string, CostTerms> = {
  // Core tier: $299/month up to 2,500 MAU; signature pricing "as low as $0.001" past 50K.
  privy: { baseUsd: 299, freeSignatures: 50_000, freeMau: 2_500, perSignatureUsd: 0.001, perMauUsd: null, includedMau: 2_500 },
  // Pay-as-you-go $0.10/signature; Pro $99/month minimum at $0.05/signature.
  turnkeyPayg: { baseUsd: 0, freeSignatures: 25, freeMau: 0, perSignatureUsd: 0.1, perMauUsd: null, includedMau: Infinity },
  turnkeyPro: { baseUsd: 99, freeSignatures: 25, freeMau: 0, perSignatureUsd: 0.05, perMauUsd: null, includedMau: Infinity },
  // Free tier: up to 1,200 MAU, metered by users rather than signatures.
  paraFree: { baseUsd: 0, freeSignatures: Infinity, freeMau: 1_200, perSignatureUsd: null, perMauUsd: 0.06, includedMau: 1_200 },
  // Starter: $200/month for 2,500 MAU; metered by users, not signatures.
  paraStarter: { baseUsd: 200, freeSignatures: Infinity, freeMau: 1_200, perSignatureUsd: null, perMauUsd: 0.06, includedMau: 2_500 },
};

export interface Usage {
  maus: number;
  /** Transactions per trader per day. */
  signaturesPerUserPerDay: number;
  days?: number;
}

export interface CostEstimate {
  vendor: string;
  usdPerMonth: number;
  signatures: number;
  /** True when the free tier covered the whole workload. */
  withinFreeTier: boolean;
}

/**
 * Estimates monthly cost.
 *
 * Returns a number of cents rounded up, because a price that quietly rounds down is a price that
 * undershoots on every invoice.
 *
 * Only an own key of COST_TERMS names a vendor: an inherited name such as "toString" would read a
 * function as terms and price as NaN. Each usage field is read once, so the value that passes the
 * checks is the value that is billed. Users and signatures both stop at the safe integer limit.
 */
export function estimateMonthlyCost(vendor: string, usage: Usage): CostEstimate {
  const terms = typeof vendor === "string" && Object.hasOwn(COST_TERMS, vendor) ? COST_TERMS[vendor] : undefined;
  if (terms === undefined) throw new Error("no published terms for " + String(vendor));
  const { maus, signaturesPerUserPerDay } = usage;
  if (maus < 0 || signaturesPerUserPerDay < 0) throw new Error("usage cannot be negative");

  const days = usage.days ?? 30;
  if (!Number.isFinite(days) || days <= 0 || !Number.isFinite(maus) || !Number.isFinite(signaturesPerUserPerDay)) {
    throw new RangeError("expected finite usage and positive observation duration");
  }
  const signatures = Math.ceil(maus * signaturesPerUserPerDay * days);

  if (!Number.isSafeInteger(signatures)) throw new RangeError("signature count exceeds supported range");
  if (maus > Number.MAX_SAFE_INTEGER) throw new RangeError("user count exceeds supported range");

  let usd = terms.baseUsd;
  if (terms.perSignatureUsd !== null) {
    const billable = Math.max(0, signatures - terms.freeSignatures);
    usd += billable * terms.perSignatureUsd;
  }
  const billableMau = Math.max(0, maus - terms.includedMau);
  if (terms.perMauUsd !== null) {
    usd += billableMau * terms.perMauUsd;
  }

  // only the meters a vendor actually uses count: Turnkey has no MAU allowance to test against
  const mauWithin = terms.perMauUsd === null || maus <= terms.freeMau;
  const signaturesWithin = terms.perSignatureUsd === null || signatures <= terms.freeSignatures;
  const withinFreeTier = mauWithin && signaturesWithin && terms.baseUsd === 0;

  return {
    vendor,
    usdPerMonth: Math.ceil(usd * 100) / 100,
    signatures,
    withinFreeTier,
  };
}

/**
 * Ranks vendors by monthly cost for one usage profile, cheapest first.
 *
 * The order is total. Equal prices fall to the vendor name by UTF-16 code unit, so neither the order
 * of the list nor the machine's locale can move a vendor. A vendor listed twice is refused: its two
 * entries would tie on price and on name. The usage is read once, so every vendor is priced on the
 * same numbers.
 */
export function rankByCost(usage: Usage, vendors: string[] = Object.keys(COST_TERMS)): CostEstimate[] {
  if (!Array.isArray(vendors)) throw new TypeError("expected a list of vendor names");
  const { maus, signaturesPerUserPerDay, days } = usage;
  const ranked: CostEstimate[] = [];
  const count = vendors.length;
  // By index, because map() skips a hole. Here a hole is refused as an unknown vendor.
  for (let at = 0; at < count; at += 1) {
    const estimate = estimateMonthlyCost(vendors[at]!, { maus, signaturesPerUserPerDay, days });
    if (ranked.some((listed) => listed.vendor === estimate.vendor)) {
      throw new RangeError("vendor listed twice: " + estimate.vendor);
    }
    ranked.push(estimate);
  }
  return ranked.sort((a, b) => a.usdPerMonth - b.usdPerMonth || (a.vendor < b.vendor ? -1 : 1));
}
