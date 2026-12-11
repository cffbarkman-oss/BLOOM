import type { LifecyclePolicyConfig } from "@bark/lifecycle";
import type { EvidenceReference } from "@bark/project";
import type { Quote, QuoteRequest, SyntheticQuoteRecord } from "@bark/quote";
import type { ScriptedProviderReceipt } from "../../src/mock-provider.js";

export const SYNTHETIC_PROVIDER = "SYNTHETIC-provider";
export const SYNTHETIC_LAUNCH = "SYNTHETIC-launch";

export const syntheticPolicy: LifecyclePolicyConfig = {
  synthetic: true,
  providerPolicies: { status: "unknown" },
};

const evidence: EvidenceReference = {
  id: "SYNTHETIC-evidence", source: "SYNTHETIC-script", observedAt: "2026-01-01T00:00:00.000Z",
};

export function scriptedReceipt(launchId = SYNTHETIC_LAUNCH): ScriptedProviderReceipt {
  return {
    synthetic: true,
    launchId,
    step: {
      status: "observed", evidence,
      value: {
        stepId: "SYNTHETIC-step",
        actualStage: { status: "observed", value: "funding", evidence },
        confirmation: { status: "observed", value: "confirmed", evidence },
        finality: { status: "unknown" },
        ownership: { status: "unknown" },
        amountsSpent: { status: "unknown" },
        unusedReserves: { status: "unavailable", reason: "SYNTHETIC missing observation" },
        receipts: {
          sourceDebit: {
            status: "observed", evidence,
            value: {
              receiptId: "SYNTHETIC-debit", accountId: "SYNTHETIC-source",
              amount: {
                asset: { kind: "chainAsset", chain: "simulation", assetId: "SYNTHETIC-asset", decimals: 0 },
                units: 9_007_199_254_740_993n,
              },
            },
          },
          inTransit: { status: "unknown" },
          destinationSpendability: { status: "unknown" },
        },
        permittedNextActions: { status: "observed", value: ["inspect-record"], evidence },
      },
    },
  };
}

export function scriptedQuote(): SyntheticQuoteRecord {
  const asset = { chain: "simulation", assetId: "SYNTHETIC-asset", decimals: 0 };
  const amount = { asset, units: 101n };
  const quote: Quote = {
    id: "SYNTHETIC-quote", action: "create", asset, recipient: "SYNTHETIC-recipient",
    route: { kind: "curve", id: "SYNTHETIC-route" },
    expiry: { expiresAt: 1_767_225_700, freshness: "unknown" },
    minimumReceipt: amount, totalPotentialDebit: [amount], idempotencyKey: "SYNTHETIC-idempotency",
    waterfall: {
      service: "unknown", creator: "unknown", restrictedSupport: "unknown", venueOrLp: "unknown",
      provider: "unknown", gas: "unknown", bridge: "unknown", spreadOrImpact: "unknown", financing: "unknown",
    },
    costs: { actualCost: "unknown", potentialCost: "unknown", recoverableReserve: "unknown" },
    cancellationConditions: "SYNTHETIC cancellation disclosure",
    recoveryConditions: "SYNTHETIC recovery disclosure",
    payer: "SYNTHETIC-payer", gas: "unknown",
    reserve: { recoverable: "unknown", graduationFunding: "buyers-over-time" },
    minimums: [amount], aggregateRetryBound: { maxAttempts: 1, totalPotentialDebit: [amount] },
  };
  return { synthetic: true, quote };
}

export function quoteRequest(quote = scriptedQuote().quote): QuoteRequest {
  return {
    action: quote.action, asset: quote.asset, recipient: quote.recipient, route: quote.route,
    requestedAmount: quote.minimumReceipt, idempotencyKey: quote.idempotencyKey,
  };
}
