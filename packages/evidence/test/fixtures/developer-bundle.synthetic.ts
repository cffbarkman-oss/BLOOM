import type { LaunchRecord } from "@bark/market-intel";
import type { Context, DeveloperHistoryScope, EvidenceSubject, WalletAttribution } from "../../src/index.js";

type Synthetic<T> = T & { readonly synthetic: true };

const launch = (mint: string, createdAt: number, values: Partial<LaunchRecord> = {}): Synthetic<LaunchRecord> => ({
  synthetic: true, mint, createdAt, peakMarketCap: 9_007_199_254_740_995n,
  currentMarketCap: 125n, ...values,
});

export const developerFixture = {
  synthetic: true,
  subject: { kind: "developer", wallet: "synthetic-wallet" } as const satisfies EvidenceSubject,
  scope: { currentMint: "synthetic-current", before: 1_000 } as const satisfies DeveloperHistoryScope,
  asOf: 2_000,
  historyContext: {
    source: "synthetic-launch-records", observedAt: 1_100,
    coverage: { examined: 5, total: 5 }, confidence: null,
  } as const satisfies Context,
  records: [
    launch("synthetic-older", 500_000),
    launch("synthetic-at-cutoff", 1_000_000),
    launch("synthetic-recent", 900_000),
    launch("synthetic-current", 950_000),
    launch("synthetic-third", 700_000, { graduated: true, liquidityUsd: 10 }),
    launch("synthetic-future", 2_100_000),
    launch("synthetic-second", 800_000, { graduated: false, liquidityUsd: 0, currentMarketCap: 0n }),
    launch("synthetic-fourth", 600_000),
  ],
  claim: {
    synthetic: true, wallet: "synthetic-wallet", personReference: "opaque-person-reference",
    reference: "synthetic-reference",
  } as const satisfies Synthetic<WalletAttribution>,
  attributionContext: {
    source: "synthetic-attribution", observedAt: 1_500,
    coverage: { examined: 1, total: 1 },
    confidence: { basis: "source-reported", score: 0.65 },
  } as const satisfies Context,
  forbidden: ["safe", "verified safe", "clean", "trusted", "scam"],
} as const;
