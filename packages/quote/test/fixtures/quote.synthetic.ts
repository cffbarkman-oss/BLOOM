import type { AssetAmount, AssetIdentity, FeeAmount, Quote } from "../../src/types.js";

function asset(assetId = "synthetic-token"): AssetIdentity {
  return { chain: "synthetic-chain", assetId, decimals: 6 };
}

function amount(units: bigint, assetId = "synthetic-token"): AssetAmount {
  return { asset: asset(assetId), units };
}

function fee(units: bigint): FeeAmount {
  return { amount: amount(units, "synthetic-quote"), exactUnits: { numerator: units * 3n + 1n, denominator: 3n } };
}

/** Scripted local test data, not an economically meaningful quote or fee calculation. */
export const syntheticQuoteRecord = {
  "synthetic": true,
  quote: {
    id: "synthetic-quote-id",
    action: "create",
    asset: asset(),
    recipient: "synthetic-recipient",
    route: { kind: "curve", id: "synthetic-route" },
    expiry: { expiresAt: 2_000, freshness: { quotedAt: 1_000, lastValidBlockHeight: 300n } },
    minimumReceipt: amount(101n),
    totalPotentialDebit: [amount(701n, "synthetic-quote"), amount(17n, "synthetic-gas")],
    idempotencyKey: "synthetic-idempotency-key",
    waterfall: {
      service: fee(1n), creator: fee(2n), restrictedSupport: fee(3n), venueOrLp: fee(4n),
      provider: fee(5n), gas: fee(6n), bridge: fee(7n), spreadOrImpact: fee(8n), financing: fee(9n),
    },
    costs: { actualCost: [amount(10n)], potentialCost: [amount(100n)], recoverableReserve: [amount(41n)] },
    cancellationConditions: "Synthetic cancellation conditions",
    recoveryConditions: "Synthetic recovery conditions",
    orderEntryPreview: {
      expectedOut: 102n, minOut: 101n, slippageBps: 12, totalLamports: 17n, sentence: "Synthetic preview",
    },
    payer: "synthetic-payer",
    gas: [amount(17n, "synthetic-gas")],
    reserve: { recoverable: [amount(41n)], graduationFunding: "buyers-over-time" },
    minimums: [amount(11n)],
    aggregateRetryBound: { maxAttempts: 2, totalPotentialDebit: [amount(901n, "synthetic-quote")] },
  },
} satisfies { synthetic: true; quote: Quote };

export function syntheticQuote(): Quote {
  return structuredClone(syntheticQuoteRecord.quote);
}
