import type { FetchLike } from "@bark/solana";
import { ReadJsonHttpClient } from "./http.js";
import { VenueUnavailableError } from "./types.js";

/**
 * Backpack Exchange public market data.
 *
 * Verified on 2026-11-19: GET /api/v1/markets answers unauthenticated with 192 markets.
 * Fields that matter for a trading system survive a parse: marketType, fundingInterval,
 * fundingRateLowerBound/UpperBound, imfFunction and price filters. Documentation lives at
 * docs.backpack.exchange.
 *
 * The endpoint is public, so unlike Birdeye there is no credential gate - but the exchange
 * runs on its own ledger, not on Solana AMMs, so a price from here is a venue price and not a
 * chain price. Mixing the two without labelling them is how a PnL number becomes fiction.
 */

export const BACKPACK_BASE_URL = "https://api.backpack.exchange";

export interface BackpackMarket {
  symbol: string;
  baseSymbol: string;
  quoteSymbol: string;
  marketType: string;
  createdAt: string | null;
  fundingInterval: number | null;
  fundingRateLowerBound: string | null;
  fundingRateUpperBound: string | null;
  imfFunction: unknown;
  priceFilter: unknown;
}

export interface BackpackParse {
  markets: BackpackMarket[];
  /** Entries that did not carry the fields a market needs; counted, never invented. */
  skipped: number;
}

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
const numberOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** Parses the markets payload, keeping only entries that can be used and counting the rest. */
export function parseBackpackMarkets(payload: unknown): BackpackParse {
  if (!Array.isArray(payload)) {
    throw new VenueUnavailableError("backpack", "markets: expected an array");
  }
  const markets: BackpackMarket[] = [];
  let skipped = 0;
  for (const entry of payload) {
    if (typeof entry !== "object" || entry === null) {
      skipped += 1;
      continue;
    }
    const record = entry as Record<string, unknown>;
    const symbol = stringOrNull(record.symbol);
    const baseSymbol = stringOrNull(record.baseSymbol);
    if (symbol === null || baseSymbol === null) {
      skipped += 1;
      continue;
    }
    markets.push({
      symbol,
      baseSymbol,
      quoteSymbol: stringOrNull(record.quoteSymbol) ?? symbol.split("_")[1] ?? "",
      marketType: stringOrNull(record.marketType) ?? "unknown",
      createdAt: stringOrNull(record.createdAt),
      fundingInterval: numberOrNull(record.fundingInterval),
      fundingRateLowerBound: stringOrNull(record.fundingRateLowerBound),
      fundingRateUpperBound: stringOrNull(record.fundingRateUpperBound),
      imfFunction: record.imfFunction ?? null,
      priceFilter: (record.filters as Record<string, unknown> | undefined)?.price ?? null,
    });
  }
  return { markets, skipped };
}

/**
 * A public market-data source, not a token-identity venue: it knows symbols, not mints, so it
 * deliberately does not implement VenueAdapter (search/getToken would have to be invented).
 */
export class BackpackVenue {
  public readonly id = "backpack";
  public readonly capabilities = { markets: true, holders: false, trading: false, requiresCredentials: false };

  private readonly client: ReadJsonHttpClient;

  constructor(options: { baseUrl?: string; fetch?: FetchLike } = {}) {
    this.client = new ReadJsonHttpClient({ baseUrl: options.baseUrl ?? BACKPACK_BASE_URL, fetch: options.fetch });
  }

  /** All public markets, with the parse counting anything it had to reject. */
  async markets(): Promise<BackpackParse> {
    return parseBackpackMarkets(await this.client.get("/api/v1/markets"));
  }

  /** The cross-chain asset registry: 7,403 assets across 30 chains, each with per-chain contracts. */
  async assets(): Promise<AssetParse> {
    return parseBackpackAssets(await this.client.get("/api/v1/assets"));
  }

  /** One symbol's last trade ticker. Public, no credential. */
  async ticker(symbol: string): Promise<BackpackTicker> {
    const ticker = parseBackpackTicker(await this.client.get("/api/v1/ticker?symbol=" + encodeURIComponent(symbol)));
    requireTickerSymbol(symbol, ticker);
    return ticker;
  }

  /** Spot and perpetual tickers for the same base, plus the basis between them. */
  async basis(base = "SOL", quote = "USDC"): Promise<BackpackBasis> {
    const spotSymbol = base + "_" + quote;
    const perpSymbol = spotSymbol + "_PERP";
    const [spot, perp] = await Promise.all([this.ticker(spotSymbol), this.ticker(perpSymbol)]);
    return perpBasis(spotSymbol, spot, perpSymbol, perp);
  }

  /** Not implemented on purpose: a symbol-level price is not a chain price. */
  async snapshot(): Promise<never> {
    throw new VenueUnavailableError(
      "backpack",
      "use markets() for the public surface; a snapshot needs a price source keyed by symbol, not mint",
    );
  }
}
export interface BackpackTicker {
  symbol: string;
  lastPrice: string;
  firstPrice: string | null;
  high: string | null;
  low: string | null;
  quoteVolume: string | null;
  trades: number | null;
}

export interface BackpackBasis {
  spotSymbol: string;
  perpSymbol: string;
  spotPrice: number;
  perpPrice: number;
  /** (perp - spot) / spot in basis points, rounded to one decimal. */
  basisBps: number;
  direction: "premium" | "discount" | "flat";
  /** Why a comparison could not be made, when it could not. */
  reason: string | null;
}

const finitePrice = (value: unknown): number | null => {
  const parsed = typeof value === "string" ? Number(value) : typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

function requireTickerSymbol(requested: string, ticker: BackpackTicker): void {
  if (requested.trim().length === 0 || ticker.symbol !== requested) {
    throw new VenueUnavailableError("backpack", "ticker: symbol does not match requested market " + requested);
  }
}

/** Parses a ticker payload, refusing anything without a usable last price. */
export function parseBackpackTicker(payload: unknown): BackpackTicker {
  if (typeof payload !== "object" || payload === null) {
    throw new VenueUnavailableError("backpack", "ticker: expected an object");
  }
  const record = payload as Record<string, unknown>;
  const symbol = typeof record.symbol === "string" ? record.symbol : null;
  const lastPrice = finitePrice(record.lastPrice);
  if (symbol === null || lastPrice === null) {
    throw new VenueUnavailableError("backpack", "ticker: no symbol or usable lastPrice");
  }
  return {
    symbol,
    lastPrice: String(record.lastPrice),
    firstPrice: typeof record.firstPrice === "string" ? record.firstPrice : null,
    high: typeof record.high === "string" ? record.high : null,
    low: typeof record.low === "string" ? record.low : null,
    quoteVolume: typeof record.quoteVolume === "string" ? record.quoteVolume : null,
    trades: typeof record.trades === "number" ? record.trades : null,
  };
}

/**
 * Spot-to-perpetual basis, in basis points.
 *
 * This is the comparison that needs no chain price: both legs are the same venue's own marks, so
 * the number is a funding signal rather than a cross-venue arbitrage - which is exactly why it is
 * labelled 'premium'/'discount' and not 'opportunity'. A zero spot price is refused, because a
 * ratio against zero is not infinity, it is a bug.
 */
export function perpBasis(spotSymbol: string, spot: BackpackTicker, perpSymbol: string, perp: BackpackTicker): BackpackBasis {
  requireTickerSymbol(spotSymbol, spot);
  requireTickerSymbol(perpSymbol, perp);
  const spotPrice = finitePrice(spot.lastPrice);
  const perpPrice = finitePrice(perp.lastPrice);
  if (spotPrice === null || perpPrice === null) {
    return {
      spotSymbol, perpSymbol, spotPrice: spotPrice ?? 0, perpPrice: perpPrice ?? 0, basisBps: 0,
      direction: "flat", reason: "one leg has no usable price",
    };
  }
  const bps = Math.round(((perpPrice - spotPrice) / spotPrice) * 10_000 * 10) / 10;
  return {
    spotSymbol, perpSymbol, spotPrice, perpPrice, basisBps: bps,
    direction: bps > 0 ? "premium" : bps < 0 ? "discount" : "flat",
    reason: null,
  };
}


export interface BackpackAssetToken {
  blockchain: string;
  contractAddress: string;
}

export interface BackpackAsset {
  symbol: string;
  displayName: string;
  coingeckoId: string | null;
  tokens: BackpackAssetToken[];
}

export interface AssetParse {
  assets: BackpackAsset[];
  /** Rejected asset or contract entries. Assets without usable contracts can retain symbol metadata. */
  skipped: number;
}

/** Chain labels as Backpack writes them, mapped to the slugs Bark compares on. */
const CHAIN_ALIASES: Record<string, string> = {
  solana: "solana",
  ethereum: "ethereum",
  bsc: "bsc",
  binance: "bsc",
  base: "base",
  arbitrum: "arbitrum",
  optimism: "optimism",
  polygon: "polygon",
  bitcoin: "bitcoin",
  tron: "tron",
  avalanche: "avalanche",
  sui: "sui",
  aptos: "aptos",
  near: "near",
  cardano: "cardano",
  xrp: "xrp",
  zcash: "zcash",
  dogecoin: "dogecoin",
  litecoin: "litecoin",
  hyperevm: "hyperevm",
  monad: "monad",
  berachain: "berachain",
  sei: "sei",
  eclipse: "eclipse",
  plasma: "plasma",
  story: "story",
  tempo: "tempo",
  stable: "stable",
  fogo: "fogo",
  arc: "arc",
  robinhood: "robinhood",
  "0g": "0g",
};

/**
 * Normalise a chain label to a comparable slug.
 *
 * Backpack writes "Bsc", "Ethereum" and "0G" in the same column, so case folding is not enough and a
 * lookup table is the honest version: anything unknown becomes its own lowercased slug rather than
 * being merged into a neighbour.
 */
export function chainSlug(label: string): string {
  const key = label.trim().toLowerCase();
  return CHAIN_ALIASES[key] ?? key;
}

function isUsableContract(blockchain: unknown, contractAddress: unknown): boolean {
  return typeof blockchain === "string" && blockchain.trim().length > 0
    && typeof contractAddress === "string" && contractAddress.trim().length > 0
    && contractAddress === contractAddress.trim();
}

/** Parse the asset registry, counting entries that cannot be used rather than dropping them silently. */
export function parseBackpackAssets(payload: unknown): AssetParse {
  if (!Array.isArray(payload)) {
    throw new VenueUnavailableError("backpack", "assets: expected an array");
  }
  const assets: BackpackAsset[] = [];
  let skipped = 0;
  for (const entry of payload) {
    if (typeof entry !== "object" || entry === null) {
      skipped += 1;
      continue;
    }
    const record = entry as Record<string, unknown>;
    const symbol = typeof record["symbol"] === "string" ? record["symbol"] : null;
    if (symbol === null || symbol.length === 0) {
      skipped += 1;
      continue;
    }
    const rawTokens = Array.isArray(record["tokens"]) ? (record["tokens"] as unknown[]) : [];
    const tokens: BackpackAssetToken[] = [];
    for (const token of rawTokens) {
      if (typeof token !== "object" || token === null) { skipped += 1; continue; }
      const item = token as Record<string, unknown>;
      const blockchain = typeof item["blockchain"] === "string" ? item["blockchain"] : null;
      const contractAddress = typeof item["contractAddress"] === "string" ? item["contractAddress"] : null;
      if (blockchain === null || contractAddress === null || !isUsableContract(blockchain, contractAddress)) {
        skipped += 1;
        continue;
      }
      tokens.push({ blockchain, contractAddress });
    }
    assets.push({
      symbol,
      displayName: typeof record["displayName"] === "string" ? record["displayName"] : symbol,
      coingeckoId: typeof record["coingeckoId"] === "string" ? record["coingeckoId"] : null,
      tokens,
    });
  }
  return { assets, skipped };
}

export type TokenResolution =
  | { status: "found"; symbol: string; chain: string; contractAddress: string; coingeckoId: string | null }
  | { status: "ambiguous"; symbol: string; chain: string; candidates: string[] }
  | { status: "missing"; symbol: string; chain: string; reason: string };

type ContractCandidates = Map<string, Set<string>>;

/** Match exact contract identities within canonical chain labels.
 *
 * Addresses retain case, since not every chain's address alphabet is case
 * insensitive. Repeated registry rows contribute no additional identity.
 * Conflicting non-null CoinGecko IDs make that metadata unknown, not the
 * contract ambiguous; IDs from other contracts/chains never participate.
 */
function contractsByChain(assets: BackpackAsset[], wanted: string): Map<string, ContractCandidates> {
  const byChain = new Map<string, ContractCandidates>();
  for (const asset of assets) {
    if (asset.symbol.toUpperCase() !== wanted) continue;
    for (const token of asset.tokens) {
      if (!isUsableContract(token.blockchain, token.contractAddress)) continue;
      const slug = chainSlug(token.blockchain);
      const contracts = byChain.get(slug) ?? new Map<string, Set<string>>();
      const ids = contracts.get(token.contractAddress) ?? new Set<string>();
      if (asset.coingeckoId !== null) ids.add(asset.coingeckoId);
      contracts.set(token.contractAddress, ids);
      byChain.set(slug, contracts);
    }
  }
  return byChain;
}

function singleCoinGeckoId(ids: Set<string>): string | null {
  return ids.size === 1 ? ids.values().next().value ?? null : null;
}

/**
 * Resolve a symbol and chain to one contract address.
 *
 * Ambiguity is a result, not a failure: two assets with the same symbol on the same chain exist in
 * real registries, and picking the first would be a coin flip presented as a lookup.
 */
export function resolveToken(assets: BackpackAsset[], symbol: string, chain: string): TokenResolution {
  const wanted = symbol.trim().toUpperCase();
  const slug = chainSlug(chain);
  const matches = assets.filter((asset) => asset.symbol.toUpperCase() === wanted);
  if (matches.length === 0) {
    return { status: "missing", symbol: wanted, chain: slug, reason: "no asset with that symbol" };
  }
  const contracts = contractsByChain(matches, wanted).get(slug);
  if (contracts === undefined || contracts.size === 0) {
    return { status: "missing", symbol: wanted, chain: slug, reason: "symbol exists, but not on that chain" };
  }
  if (contracts.size > 1) {
    return { status: "ambiguous", symbol: wanted, chain: slug, candidates: [...contracts.keys()] };
  }
  const [contractAddress, ids] = contracts.entries().next().value!;
  return { status: "found", symbol: wanted, chain: slug, contractAddress, coingeckoId: singleCoinGeckoId(ids) };
}


/**
 * The order in which Bark prefers chains for a symbol.
 *
 * Solana first is a product decision, not a finding: Bark is Solana-first. The rest are ordered by
 * what this research observed about where the same token actually trades - Base and Ethereum next,
 * then the alternative EVM chains, then everything else. A symbol that only exists on an unlisted
 * chain still resolves; it just does not get to win a tie.
 */
export const DEFAULT_CHAIN_POLICY: readonly string[] = ["solana", "base", "ethereum", "bsc", "arbitrum", "optimism", "polygon"];

export type PreferredResolution =
  | { status: "found"; symbol: string; chain: string; contractAddress: string; coingeckoId: string | null; reason: string; alternatives: string[] }
  | { status: "ambiguous"; symbol: string; chain: string; candidates: string[] }
  | { status: "missing"; symbol: string; reason: string };

export function describePolicy(policy: readonly string[] = DEFAULT_CHAIN_POLICY): string {
  return "preference: " + policy.join(" > ") + " > any other chain";
}

/**
 * Resolve a symbol to one contract, choosing a chain by a stated policy.
 *
 * The reason string is returned with the answer because "USDC is 0x8335" without "because Base came
 * second in the policy and Solana had none" is a fact a reader cannot audit. When a chain has two
 * contracts the result is ambiguous even if the policy would otherwise choose that chain.
 */
export function resolvePreferred(
  assets: BackpackAsset[],
  symbol: string,
  policy: readonly string[] = DEFAULT_CHAIN_POLICY,
): PreferredResolution {
  if (policy.length === 0) {
    throw new Error("a chain policy needs at least one chain");
  }
  const wanted = symbol.trim().toUpperCase();
  const matches = assets.filter((asset) => asset.symbol.toUpperCase() === wanted);
  if (matches.length === 0) {
    return { status: "missing", symbol: wanted, reason: "no asset with that symbol" };
  }

  const byChain = contractsByChain(matches, wanted);
  if (byChain.size === 0) {
    return { status: "missing", symbol: wanted, reason: "asset has no contract addresses" };
  }

  const available = [...byChain.keys()];
  const ordered = [
    ...policy.filter((chain) => byChain.has(chain)),
    ...available.filter((chain) => !policy.includes(chain)).sort(),
  ];

  for (const chain of ordered) {
    const contracts = byChain.get(chain)!;
    if (contracts.size > 1) {
      return { status: "ambiguous", symbol: wanted, chain, candidates: [...contracts.keys()] };
    }
    const [contractAddress, ids] = contracts.entries().next().value!;
    const policyIndex = policy.indexOf(chain);
    const reason = policyIndex >= 0
      ? "chain " + chain + " is preferred at position " + (policyIndex + 1) + " of the policy"
      : "chain " + chain + " is the only chain outside the policy";
    return {
      status: "found",
      symbol: wanted,
      chain,
      contractAddress,
      coingeckoId: singleCoinGeckoId(ids),
      reason,
      alternatives: ordered.filter((candidate) => candidate !== chain),
    };
  }
  return { status: "missing", symbol: wanted, reason: "no chain produced a contract" };
}


/**
 * Symbols whose canonical chain is not what the preference order would pick.
 *
 * The live policy resolves ETH to Base, because Base is second in the order and the registry lists
 * ETH there. That is right for "where does it trade" and wrong for "where is it canonical". An
 * override is one line per symbol, visible in the same place as the policy, and the reason string
 * says when it fired.
 */
export const DEFAULT_CHAIN_OVERRIDES: Readonly<Record<string, string>> = {
  ETH: "ethereum",
};

export type OverrideDoc = Readonly<Record<string, string>>;

export function describeOverrides(overrides: OverrideDoc = DEFAULT_CHAIN_OVERRIDES): string {
  const entries = Object.entries(overrides).map(([symbol, chain]) => symbol + " > " + chain);
  return entries.length === 0 ? "overrides: none" : "overrides: " + entries.join(", ");
}

/**
 * Resolve with overrides in front of the policy.
 *
 * An override that cannot be honoured is not silently ignored: the reason string says the override
 * chain was absent and that the policy choice was used instead. A rule that fires invisibly is an
 * assumption.
 */
export function resolveWithOverrides(
  assets: BackpackAsset[],
  symbol: string,
  policy: readonly string[] = DEFAULT_CHAIN_POLICY,
  overrides: OverrideDoc = DEFAULT_CHAIN_OVERRIDES,
): PreferredResolution {
  const wanted = symbol.trim().toUpperCase();
  const overrideChain = overrides[wanted];
  const preferred = resolvePreferred(assets, symbol, policy);
  if (overrideChain === undefined) {
    return preferred;
  }

  const resolution = resolveToken(assets, wanted, overrideChain);
  if (resolution.status === "missing") {
    return preferred.status === "found"
      ? { ...preferred, reason: preferred.reason + "; override " + wanted + " > " + chainSlug(overrideChain) + " not present, so the policy chose " + preferred.chain }
      : preferred;
  }
  if (resolution.status === "ambiguous") return resolution;

  const policyChoice = preferred.status === "found" ? preferred.chain : null;
  const reason = "chain " + chainSlug(overrideChain) + " chosen by override" + (policyChoice !== null && policyChoice !== chainSlug(overrideChain) ? " (policy would have said " + policyChoice + ")" : "");
  return {
    status: "found",
    symbol: wanted,
    chain: chainSlug(overrideChain),
    contractAddress: resolution.contractAddress,
    coingeckoId: resolution.coingeckoId,
    reason,
    alternatives: policyChoice === null ? [] : [policyChoice, ...(preferred.status === "found" ? preferred.alternatives : [])],
  };
}

