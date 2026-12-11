import type {
  RiskAssessment, HolderSnapshot, FullHolderSet, ConcentrationReport, BundleReport,
  WalletCluster, TokenMetrics, LookalikeMatch, SentimentSummary, BeliefSplit, OriginResult,
} from "@bark/market-intel";
import type { Context } from "../../src/index.js";

const amount = 9_007_199_254_740_993n;
const owner = "synthetic-owner";
const mint = "synthetic-mint";
const concentration = {
  synthetic: true,
  identity: "owner",
  holderCount: 1, snapshotSupply: amount, observedSupply: amount, totalSupply: amount * 2n,
  top: [{ owner, identity: "owner", amount, share: 0.5 }], topShares: { 10: 0.5 },
  hhi: 0.25, effectiveHolders: 4, gini: 0, whaleThreshold: 1n, whaleCount: 1,
} satisfies ConcentrationReport & { synthetic: true };

export const marketFixture = {
  synthetic: true,
  subject: { kind: "token", mint } as const,
  asOf: 2_000,
  context: {
    source: "synthetic-observations", observedAt: 1_500,
    coverage: { examined: 4, total: 10 },
    confidence: { basis: "heuristic", level: "medium" },
  } satisfies Context,
  risk: {
    synthetic: true, score: 20, level: "low",
    factors: [
      { id: "holder-concentration", label: "Top holders", weight: 0.25, severity: 0.5, detail: "Measured contribution" },
      { id: "creator-history", label: "Creator history", weight: 0.2, severity: 0, detail: "Aggregated history" },
    ],
  } satisfies RiskAssessment & { synthetic: true },
  emptyRisk: {
    synthetic: true, score: 0, level: "low", factors: [],
  } satisfies RiskAssessment & { synthetic: true },
  snapshot: {
    synthetic: true, balances: [{ owner, amount, identity: "owner" }], identity: "owner",
    observedSupply: amount, totalSupply: null, coveredAccounts: 20, truncated: true,
  } satisfies HolderSnapshot & { synthetic: true },
  fullHolders: {
    synthetic: true, holders: [{ owner, amount }], identity: "owner",
    observedSupply: amount, totalSupply: null, accountsScanned: 7, skipped: 2,
  } satisfies FullHolderSet & { synthetic: true },
  concentration,
  bundles: {
    synthetic: true,
    bundles: [{
      wallets: [owner, "synthetic-owner-two"], firstSlot: 4, lastSlot: 4,
      tokens: amount, sol: 5_000n, confidence: "medium", reasons: ["same slot"],
    }],
    bundledWallets: 2, bundledTokenShare: 0.5, largestBundle: 2, score: 50,
  } satisfies BundleReport & { synthetic: true },
  clusters: [{
    synthetic: true, id: owner, wallets: [owner, "synthetic-owner-two"], funders: ["synthetic-funder"],
    totalLamports: 0n, fundingSourceCount: 1,
  } satisfies WalletCluster & { synthetic: true }],
  metrics: {
    synthetic: true, mint, trades: 4, buys: 2, sells: 2, volumeQuote: amount,
    quoteDenomination: { mint: "synthetic-quote", decimals: null },
    quoteUnavailable: null, unknownQuoteTrades: 0,
    byQuote: [{ mint: "synthetic-quote", decimals: null, trades: 4,
      volume: { amount, mint: "synthetic-quote", decimals: null }, price: { open: 1, last: 2, high: 2, low: 1 } }],
    attributed: 3, unattributed: 1, amountIncomplete: 1, malformed: 0, uniqueTraders: 2, firstTradeAt: 1_400, lastTradeAt: 1_500,
    orderUnknown: true,
    price: { open: 1, last: 2, high: 2, low: 1 }, concentration,
  } satisfies TokenMetrics & { synthetic: true },
  lookalikes: [{
    synthetic: true, candidate: { mint: "synthetic-comparison", symbol: "X", name: "Example" },
    score: 0.95, reasons: ["identical symbol"],
  } satisfies LookalikeMatch & { synthetic: true }],
  sentiment: {
    synthetic: true, score: 0.3, posts: 3, authors: 3, confidence: 0.6, bullish: 2, bearish: 1,
  } satisfies SentimentSummary & { synthetic: true },
  emptySentiment: {
    synthetic: true, score: 0, posts: 0, authors: 0, confidence: 0, bullish: 0, bearish: 0,
  } satisfies SentimentSummary & { synthetic: true },
  belief: {
    synthetic: true, believers: 2, doubters: 3, total: 5, beliefPct: 40,
  } satisfies BeliefSplit & { synthetic: true },
  emptyBelief: {
    synthetic: true, believers: 0, doubters: 0, total: 0, beliefPct: null,
  } satisfies BeliefSplit & { synthetic: true },
  origin: {
    synthetic: true, address: mint, signaturesWalked: 4, pages: 1, reachedEnd: false,
    earliestSignature: "synthetic-signature", programs: ["synthetic-program"],
  } satisfies OriginResult & { synthetic: true },
};
