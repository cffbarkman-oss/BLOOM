/**
 * The Believe coin record, reconstructed from one archived coin page.
 *
 * A live Believe page embedded this object in its React Server Component payload; the field set below is what
 * that record actually carried. It is a description of an observed shape, not a promise that the product still
 * emits it - the record self-identifies as version 4.
 */

export type BelieveCoinStatus =
  | "IN_PRESALE"
  | "PRESALE_COMPLETE"
  | "LIVE"
  | "UNKNOWN";

export interface BelieveMarketSummary {
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  holders: number | null;
  liquidityUsd: number | null;
  priceUsd: number | null;
  change24hPct: number | null;
}

export interface BelieveCoinRecord {
  mint: string;
  ticker: string;
  name: string;
  status: string;
  verificationStatus: string;
  /** "BELIEF" in the observed record; a category tag rather than a chain fact. */
  tokenCategory: string | null;
  /** Opaque identifier behind the mint suffix convention (for example BLV). */
  vanityId: string | null;
  /** Whether the creator had blocked their own fee share at capture time. */
  blockCreatorFees: boolean;
  /** TBD / GOOD / BAD-style label from the product, not an on-chain signal. */
  coinHealth: string | null;
  /** Where the launch came from, e.g. IOS, ANDROID or WEB. */
  source: string | null;
  /** Raw supply as recorded; fractional on some records, so not a bigint. */
  totalSupply: number | null;
  /** Backend-computed market numbers when the record carries them. */
  marketSummary: BelieveMarketSummary | null;
  mintedAt: string | null;
  /** Schema version of the record itself. */
  version: number | null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function finiteOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function parseMarketSummary(value: unknown): BelieveMarketSummary | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  return {
    marketCapUsd: finiteOrNull(row.marketCap),
    volume24hUsd: finiteOrNull(row.volume),
    holders: finiteOrNull(row.holder),
    liquidityUsd: finiteOrNull(row.liquidity),
    priceUsd: finiteOrNull(row.price),
    change24hPct: finiteOrNull(row.percentageChange24h),
  };
}

export function parseBelieveCoinRecord(value: unknown): BelieveCoinRecord {
  if (typeof value !== "object" || value === null) throw new Error("believe record: not an object");
  const row = value as Record<string, unknown>;
  const mint = stringOrNull(row.mintAddress) ?? stringOrNull(row.address);
  if (mint === null) throw new Error("believe record: no mint address");
  const flags = typeof row.flags === "object" && row.flags !== null ? (row.flags as Record<string, unknown>) : {};
  return {
    mint,
    ticker: stringOrNull(row.ticker) ?? "",
    name: stringOrNull(row.name) ?? "",
    status: stringOrNull(row.status) ?? "UNKNOWN",
    verificationStatus: stringOrNull(row.verificationStatus) ?? "UNKNOWN",
    tokenCategory: stringOrNull(row.tokenCategory),
    vanityId: stringOrNull(row.vanityId),
    blockCreatorFees: row.blockCreatorFees === true,
    coinHealth: stringOrNull(flags.coinHealth),
    source: stringOrNull(flags.source),
    totalSupply: finiteOrNull(row.totalSupply),
    marketSummary: parseMarketSummary(row.marketSummary),
    mintedAt: stringOrNull(row.dateMinted),
    version: typeof row.version === "number" && Number.isInteger(row.version) ? row.version : null,
  };
}