import type { LabelRecord, Resolution } from "@bark/labels";
import type { LabelRecord as HistoricalLabel, LabelProgress } from "@bark/eval";
import type { BelieveCoinRecord, Concentration, FlowSummary, RiskFactor, TokenPage } from "@bark/tokenpage";
import type { Context } from "../../src/index.js";

const context = {
  synthetic: true,
  source: "synthetic-observer",
  observedAt: 300,
  coverage: { examined: 12, total: 20 },
  confidence: null,
} satisfies Context & { synthetic: true };

const label = {
  synthetic: true,
  address: "synthetic-wallet",
  label: "early buyer of synthetic project",
  kind: "behavior",
  source: "trade-rank",
  observedAt: 100,
  confidence: 0.8,
  evidence: "trade:synthetic-reference",
} satisfies LabelRecord & { synthetic: true };

const competing = {
  ...label,
  label: "later buyer of synthetic project",
  source: "synthetic-other-observer",
  observedAt: 150,
  confidence: 0.7,
  evidence: "trade:synthetic-other-reference",
};

const resolution = {
  synthetic: true,
  best: label,
  conflicts: [competing],
  considered: [label, competing],
  stale: true,
} satisfies Resolution & { synthetic: true };

const historicalLabel = {
  synthetic: true,
  mint: "synthetic-mint",
  verdict: "unclear",
  verifier: "synthetic-rule",
  labelledAt: "1970-01-01T00:01:20.000Z",
  notes: "synthetic observations only",
  evidence: ["synthetic-capture"],
} satisfies HistoricalLabel & { synthetic: true };

const labelProgress = {
  synthetic: true,
  labelled: 7,
  target: 10,
  remaining: 3,
  byVerdict: { rug: 4, unclear: 2, survivor: 1 },
  unclearRate: 2 / 7,
} satisfies LabelProgress & { synthetic: true };

const flow = {
  synthetic: true,
  lateBuyerNetLamports: -9007199254740993n,
  earlyBuyerNetLamports: 0n,
  topClusterVolumeBps: 1234,
} satisfies FlowSummary & { synthetic: true };

const concentration = {
  synthetic: true,
  holders: 12,
  top10Bps: 8000,
  hhi: 0.125,
} satisfies Concentration & { synthetic: true };

const risk = {
  synthetic: true,
  id: "holder-concentration",
  severity: "medium",
  sentence: "synthetic forbidden verdict: scam",
  evidence: "synthetic-holder-snapshot",
} satisfies RiskFactor & { synthetic: true };

const page = {
  synthetic: true,
  identity: { mint: "synthetic-mint", symbol: "SAFE", name: "Trusted synthetic display name", decimals: 6 },
  phase: "curve",
  candles: [],
  markers: [],
  cost: { platformFeeBps: 0, priorityLamports: 0n, rentLamports: 0n, totalLamports: 0n },
  risks: [risk],
  highestRisk: risk,
  concentration,
  flow,
  launch: { targetLamports: 0n, raisedLamports: 0n, reservedReleasedBps: 0 },
  authenticity: { verified: true, warnings: ["verified safe"] },
  generatedAt: 940,
} satisfies TokenPage & { synthetic: true };

const believe = {
  synthetic: true,
  mint: "synthetic-mint",
  ticker: "SAFE",
  name: "Trusted synthetic display name",
  status: "UNKNOWN",
  verificationStatus: "VERIFIED SAFE",
  tokenCategory: null,
  vanityId: null,
  blockCreatorFees: false,
  coinHealth: "GOOD",
  source: null,
  totalSupply: null,
  marketSummary: {
    marketCapUsd: null,
    volume24hUsd: 0,
    holders: null,
    liquidityUsd: 12,
    priceUsd: null,
    change24hPct: null,
  },
  mintedAt: null,
  version: null,
} satisfies BelieveCoinRecord & { synthetic: true };

export const labelsTokenpageFixture = {
  synthetic: true,
  subject: { kind: "token", mint: "synthetic-mint" },
  asOf: 1_000,
  context, label, competing, resolution, historicalLabel, labelProgress, flow, concentration, risk, page, believe,
  forbidden: ["safe", "verified safe", "clean", "trusted", "scam"],
} as const;
