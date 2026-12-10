import { array, bool, choices, literal, nonnegative, nullable, obj, pagination, positiveDecimal, ref, str, union, type WireRoute } from "./wire-schema.js";

/** Owner-scoped metadata about a public address, not ownership or identity evidence. */
export interface WalletTrackingRecord {
  readonly synthetic: true;
  readonly id: string;
  readonly address: string;
  readonly label: string;
  readonly visibility: "private";
  readonly createdAt: number;
}

export interface WalletTrackingInput {
  readonly address: string;
  readonly label: string;
  readonly visibility?: "private";
}

export interface WalletTrackingPage {
  readonly synthetic: true;
  readonly items: readonly WalletTrackingRecord[];
  readonly nextCursor?: string;
}
export interface WalletTrackingDeletion {
  readonly synthetic: true;
  readonly deleted: true;
}

export interface WalletActivityProvenance {
  readonly eventId: string;
  readonly source: string;
  readonly programId: string;
  readonly chain: "solana-localnet" | "solana-devnet";
  readonly commitment: "finalized";
  readonly slot: number;
  readonly observedAt: string;
}

export interface WalletActivityItem {
  readonly synthetic: true;
  readonly id: string;
  readonly category: "launch" | "trade" | "migration";
  readonly projectId: string;
  readonly address: string;
  readonly blockTime: number;
  readonly provenance: WalletActivityProvenance;
  readonly coverage: "observed";
}
export interface WalletActivityInterval { readonly from: number; readonly to: number }
export interface WalletActivityGap extends WalletActivityInterval { readonly status: "unknown" }

export interface WalletActivityPage {
  readonly synthetic: true;
  readonly items: readonly WalletActivityItem[];
  readonly nextCursor?: string;
  readonly coverage: "partial" | "unknown";
  readonly window: WalletActivityInterval | null;
  readonly gaps: readonly WalletActivityGap[];
  readonly gapsTruncated: boolean;
  readonly attributionCoverage: "unknown";
}

/** Reporting-only, synthetic amounts. Never a ledger or a spendable balance. */
export interface PortfolioPrice {
  readonly synthetic: true;
  readonly indicative: true;
  readonly source: string;
  readonly observedAt: number;
  readonly stale: boolean;
  /** Quote base units per whole token (exact rational). */
  readonly numerator: string;
  readonly denominator: string;
}
export interface PortfolioHolding {
  readonly synthetic: true;
  readonly indicative: true;
  readonly mint: string;
  readonly decimals: number | "unknown";
  readonly amountBaseUnits: string;
  readonly observedAt: number;
  readonly source: string;
  readonly price: "unknown" | PortfolioPrice;
  readonly valueBaseUnits: string;
}
export interface PortfolioSnapshot {
  readonly synthetic: true;
  readonly indicative: true;
  readonly trackingId: string;
  readonly address: string;
  readonly chain: "solana-localnet" | "solana-devnet";
  readonly asOf: number;
  readonly coverage: "partial" | "unknown";
  readonly holdings: readonly PortfolioHolding[];
  readonly quoteMint: string;
  readonly quoteDecimals: number;
  readonly totalValueBaseUnits: string;
  readonly excludedCount: number;
}
export interface PortfolioHistory {
  readonly synthetic: true;
  readonly indicative: true;
  readonly items: readonly PortfolioSnapshot[];
}

const id = { ...str, pattern: "^[0-9a-f]{64}$" };
const address = { ...str, pattern: "^[1-9A-HJ-NP-Za-km-z]{32,44}$",
  description: "Canonical base58 encoding of exactly 32 public address bytes; no identity or ownership claim." };
const label = { ...str, minLength: 1, maxLength: 100 };
const visibility = literal("private");
const interval = { from: nonnegative, to: nonnegative };
const unknownValue = literal("unknown");
const amount = { ...str, pattern: "^(0|[1-9][0-9]*)$",
  description: "Exact nonnegative observed base-unit amount, not a JSON number or an authoritative balance." };
const amountOrUnknown = union({ ...amount, maxLength: 128 }, unknownValue);
const valueOrUnknown = union({ ...amount, maxLength: 512 }, unknownValue);
const subtotalOrUnknown = union({ ...amount, maxLength: 515 }, unknownValue);
const timestamp = { ...nonnegative, maximum: 253402041599 };
const observationSource = { ...str, pattern: "^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$" };
const precision = { ...nonnegative, maximum: 255 };
const indicative = { synthetic: literal(true), indicative: literal(true) };

export const walletTrackingSchemas = {
  PortfolioPrice: obj({
    ...indicative, source: observationSource, observedAt: timestamp, stale: bool,
    numerator: { ...positiveDecimal, maxLength: 384 }, denominator: { ...positiveDecimal, maxLength: 128 },
  }),
  PortfolioHolding: obj({
    ...indicative, mint: address, decimals: union(precision, unknownValue), amountBaseUnits: amountOrUnknown,
    observedAt: timestamp, source: observationSource, price: union(unknownValue, ref("PortfolioPrice")), valueBaseUnits: valueOrUnknown,
  }),
  PortfolioSnapshot: obj({
    ...indicative, trackingId: id, address, chain: choices("solana-localnet", "solana-devnet"),
    asOf: timestamp, coverage: choices("partial", "unknown"), holdings: { ...array(ref("PortfolioHolding")), maxItems: 200 },
    quoteMint: address, quoteDecimals: precision, totalValueBaseUnits: subtotalOrUnknown,
    excludedCount: { ...nonnegative, maximum: 200 },
  }),
  PortfolioHistory: obj({ ...indicative, items: { ...array(ref("PortfolioSnapshot")), maxItems: 200 } }),
  WalletTrackingRecord: obj({
    synthetic: literal(true), id, address, label, visibility, createdAt: nonnegative,
  }),
  WalletTrackingInput: obj({ address, label, visibility }, ["visibility"]),
  WalletTrackingPage: obj({ synthetic: literal(true), items: array(ref("WalletTrackingRecord")), nextCursor: str }, ["nextCursor"]),
  WalletTrackingDeletion: obj({ synthetic: literal(true), deleted: literal(true) }),
  WalletActivityProvenance: obj({
    eventId: str, source: str, programId: str, chain: choices("solana-localnet", "solana-devnet"),
    commitment: literal("finalized"), slot: nonnegative, observedAt: str,
  }),
  WalletActivityItem: obj({
    synthetic: literal(true), id, category: choices("launch", "trade", "migration"), projectId: str,
    address, blockTime: nonnegative, provenance: ref("WalletActivityProvenance"), coverage: literal("observed"),
  }),
  WalletActivityInterval: obj(interval),
  WalletActivityGap: obj({ ...interval, status: literal("unknown") }),
  WalletActivityPage: obj({
    synthetic: literal(true), items: array(ref("WalletActivityItem")), nextCursor: str,
    coverage: choices("partial", "unknown"), window: nullable(ref("WalletActivityInterval")),
    gaps: array(ref("WalletActivityGap")), gapsTruncated: bool, attributionCoverage: literal("unknown"),
  }, ["nextCursor"]),
};

export const walletTrackingWire: Record<string, WireRoute> = {
  "/v1/wallet-tracking": { query: pagination, response: ref("WalletTrackingPage") },
  "/v1/wallet-tracking/track": { body: ref("WalletTrackingInput"), response: ref("WalletTrackingRecord") },
  "/v1/wallet-tracking/:trackingId/delete": { response: ref("WalletTrackingDeletion") },
  "/v1/wallet-tracking/:trackingId/activity": { query: pagination, response: ref("WalletActivityPage") },
  "/v1/wallet-tracking/:trackingId/portfolio": { response: ref("PortfolioSnapshot") },
  "/v1/wallet-tracking/:trackingId/portfolio/history": { response: ref("PortfolioHistory") },
};
