/**
 * Buyer search over the live marketplace: filters, order, pages and what to open.
 *
 * `SearchIndex.searchLiveMarket` finds the assets and first checks visibility and
 * compliance. This module receives only what the viewer may see,
 * so no filter, count or cursor can reveal another asset. It keeps no state and
 * has no network or clock.
 *
 * Rules:
 * - A filter needs a known value. An unknown, failed, stale or partial fact never
 *   passes one. `unknownExcluded` says how many assets were left out for that.
 * - An asset is `tradable` only when its market is open and that same market is
 *   known to hold liquidity. A bonding curve sells its own tokens, so an open one
 *   is also `tradable` before anything is raised.
 * - Liquidity is an exact amount of one payment asset. Amounts in different
 *   payment assets are never compared or added up.
 * - A cursor stands for the assets already shown. While those still come first,
 *   the next page repeats none of them and skips no other match. Otherwise the
 *   answer is `reset`, and the search starts again without a cursor.
 * - A listing for sale is shown and opened. It never moves an asset up.
 * - A result is not a safety verdict. Nothing here quotes, signs or trades.
 */
import { createHash } from "node:crypto";
import { marketAge, type MarketAge, type SaleAvailability, type SellListingService } from "@bark/market";
import {
  LIVE_RISK_LEVELS, MAX_LIVE_UNITS, availability, liveAssetHit, liveAssetOptions, symbolKey,
  type LiveAsset, type LiveAssetHit, type LiveAssetMatch, type LiveRiskCoverage, type LiveRiskLevel, type LiveTradingAvailability,
} from "./search-live-assets.js";
import { MAX_PASTE_LENGTH, isMintAddress, type AssetQuery } from "./paste-resolve.js";

/** `relevance` is the order of `searchLiveAssets`. `liquidity` puts the most
 * first and `risk` the lowest level first. Both put assets without a known value
 * last. Equal assets stay in relevance order. */
export const LIVE_MARKET_SORTS = ["relevance", "liquidity", "risk"] as const;
export type LiveMarketSort = typeof LIVE_MARKET_SORTS[number];

/** What a buyer asks for. An unknown field is refused. Otherwise the
 * results of a misspelled filter would look filtered. */
export interface LiveMarketRequest {
  /** A name, symbol, mint or venue link. When absent or blank, the search browses every asset. */
  readonly query?: string;
  readonly tradableOnly?: boolean;
  /** The payment asset that liquidity is counted in. Needed for the minimum and for the liquidity sort. */
  readonly quoteMint?: string;
  /** Least liquidity, in base units of `quoteMint`. */
  readonly minimumLiquidityUnits?: bigint;
  /** Highest accepted risk level. `critical` accepts any known level. */
  readonly maximumRisk?: LiveRiskLevel;
  /** `relevance` when absent. */
  readonly sort?: LiveMarketSort;
  /** 1 to MAX_LIVE_ASSET_LIMIT, DEFAULT_LIVE_ASSET_LIMIT when absent. It may change between pages. */
  readonly limit?: number;
  /** `nextCursor` of the page before, with the same viewer, query, filters and sort. */
  readonly cursor?: string;
}

export interface LiveMarketOptions {
  /** Current time in whole Unix seconds. */
  readonly now: number;
  /** Host policy, as in `LiveAssetSearchOptions`. With null, freshness is
   * unknown and no asset passes a filter. */
  readonly freshnessLimitSeconds: number | null;
  /** The marketplace's sell listings. Without them every sale is unknown. */
  readonly listings?: Pick<SellListingService, "search">;
}

export interface LiveMarketAvailability {
  readonly state: "tradable" | "not-tradable" | "unknown";
  /** Null exactly when the state is `tradable`. */
  readonly reason: "paused" | "closed" | "no-liquidity" | "trading-unknown" | "liquidity-unknown" | null;
}

export interface LiveMarketLiquidity extends MarketAge {
  /** `known` needs a fresh observation. */
  readonly state: "known" | "unknown" | "unavailable";
  /** The amount last seen, also when it is too old to rely on. */
  readonly lastObserved: { readonly venue: string; readonly quoteMint: string; readonly quoteUnits: bigint } | null;
}

export interface LiveMarketRisk extends MarketAge {
  /** `known` needs a fresh level with evidence for each of its checks, also the
   * one for transfers. `partial` is a fresh level that lacks some of it. */
  readonly state: "known" | "partial" | "unknown" | "unavailable";
  /** The level last seen, with what it was based on. */
  readonly lastObserved: { readonly level: LiveRiskLevel; readonly coverage: LiveRiskCoverage; readonly transfersChecked: boolean } | null;
}

/** `none` means that the marketplace answered and offers no listing of this
 * asset. The offers are the cheapest per payment asset, as the marketplace orders them. */
export type LiveMarketSale = Pick<SaleAvailability, "state" | "available" | "offers">;

/** What a click opens: the listing for sale now, or else the asset itself.
 * `id` names the one it opens. */
export interface LiveMarketTarget {
  readonly kind: "listing" | "asset";
  readonly id: string;
}

export interface LiveMarketHit extends Omit<LiveAssetHit, "match" | "sharedSymbol"> {
  readonly match: LiveAssetHit["match"] | "browse";
  /** Another asset that matches the query has the same symbol, or one that looks
   * the same. The filters do not hide that one from this check. */
  readonly sharedSymbol: boolean;
  readonly availability: LiveMarketAvailability;
  readonly liquidity: LiveMarketLiquidity;
  readonly risk: LiveMarketRisk;
  readonly sale: LiveMarketSale;
  readonly open: LiveMarketTarget;
}

export type LiveMarketResponse =
  | {
    readonly state: "page";
    /** How the input was read. Null when browsing. */
    readonly query: AssetQuery | null;
    /** False until an observation was accepted. An empty page then means unknown, not absent. */
    readonly loaded: boolean;
    /** All results at this moment, on every page. */
    readonly total: number;
    /** Matches that were left out only because a filtered fact is not known. */
    readonly unknownExcluded: number;
    readonly items: readonly LiveMarketHit[];
    readonly nextCursor: string | null;
  }
  /** The assets already shown no longer come first. Start again without a cursor. */
  | { readonly state: "reset"; readonly reason: "results-changed" };

const FIELDS: readonly string[] = ["query", "tradableOnly", "quoteMint", "minimumLiquidityUnits", "maximumRisk", "sort", "limit",
  "cursor"] satisfies (keyof LiveMarketRequest)[];
const CURSOR = /^lm1\.([1-9][0-9]{0,4})\.([0-9a-f]{32})\.([0-9a-f]{32})$/;
/** The most results MarketService gives. Exact addresses come first in them. */
const MAX_MARKET_RESULTS = 200;

type Checked = Pick<LiveMarketRequest, "quoteMint" | "minimumLiquidityUnits" | "maximumRisk"> &
  Required<Pick<LiveMarketRequest, "query" | "tradableOnly" | "sort" | "limit">> &
  Pick<LiveMarketOptions, "now" | "freshnessLimitSeconds" | "listings"> & {
    readonly browse: boolean;
    readonly cursor: { readonly shown: number; readonly scope: string; readonly prefix: string } | null;
  };

/** Reads every field once. Refuses a bad request before any asset is looked up. */
export function liveMarketRequest(request: LiveMarketRequest, options: LiveMarketOptions): Checked {
  if (typeof request !== "object" || request === null || Object.keys(request).some(field => !FIELDS.includes(field)))
    throw new RangeError("invalid live market request");
  const { query = "", tradableOnly = false, quoteMint, minimumLiquidityUnits, maximumRisk, sort = "relevance", limit, cursor } = request;
  const { now, freshnessLimitSeconds, listings } = options;
  if (typeof query !== "string" || typeof tradableOnly !== "boolean" || !LIVE_MARKET_SORTS.includes(sort) ||
      !(quoteMint === undefined || (typeof quoteMint === "string" && isMintAddress(quoteMint))) ||
      !(minimumLiquidityUnits === undefined || (typeof minimumLiquidityUnits === "bigint" && minimumLiquidityUnits >= 0n &&
        minimumLiquidityUnits <= MAX_LIVE_UNITS)) ||
      !(maximumRisk === undefined || LIVE_RISK_LEVELS.includes(maximumRisk)) ||
      (quoteMint === undefined && (minimumLiquidityUnits !== undefined || sort === "liquidity")))
    throw new RangeError("invalid live market request");
  const position = cursor === undefined ? null : typeof cursor === "string" ? CURSOR.exec(cursor) : null;
  if (cursor !== undefined && position === null) throw new RangeError("invalid live market cursor");
  return {
    ...liveAssetOptions({ now, freshnessLimitSeconds, limit }), listings,
    query, browse: query.length <= MAX_PASTE_LENGTH && query.trim() === "",
    tradableOnly, quoteMint, minimumLiquidityUnits, maximumRisk, sort,
    cursor: position && { shown: Number(position[1]), scope: position[2]!, prefix: position[3]! },
  };
}

/** A short fingerprint. No part may hold a line break, except the last one. */
const digest = (parts: readonly string[]): string => createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 32);

interface Facts {
  readonly trading: LiveTradingAvailability;
  readonly liquidity: LiveMarketLiquidity;
  readonly risk: LiveMarketRisk;
  readonly availability: LiveMarketAvailability;
}

function liquidityOf({ liquidity }: LiveAsset, now: number, limitSeconds: number | null): LiveMarketLiquidity {
  if (liquidity.state !== "observed") return { state: liquidity.state, lastObserved: null, ...marketAge(null, now, limitSeconds) };
  const { venue, quoteMint, quoteUnits, observedAt } = liquidity;
  const age = marketAge(observedAt, now, limitSeconds);
  return { state: age.freshness === "fresh" ? "known" : "unknown", lastObserved: { venue, quoteMint, quoteUnits }, ...age };
}

function riskOf({ risk }: LiveAsset, now: number, limitSeconds: number | null): LiveMarketRisk {
  if (risk.state !== "observed") return { state: risk.state, lastObserved: null, ...marketAge(null, now, limitSeconds) };
  const { level, coverage, transfersChecked, observedAt } = risk;
  const age = marketAge(observedAt, now, limitSeconds);
  const complete = transfersChecked && coverage.observed === coverage.total;
  return { state: age.freshness !== "fresh" ? "unknown" : complete ? "known" : "partial",
    lastObserved: { level, coverage, transfersChecked }, ...age };
}

function availabilityOf(asset: LiveAsset, trading: LiveTradingAvailability, liquidity: LiveMarketLiquidity): LiveMarketAvailability {
  if (trading.state === "paused" || trading.state === "closed") return { state: "not-tradable", reason: trading.state };
  if (trading.state !== "open") return { state: "unknown", reason: "trading-unknown" };
  // Liquidity of another market does not show that this one can fill a trade.
  if (liquidity.state !== "known" || liquidity.lastObserved?.venue !== trading.venue) return { state: "unknown", reason: "liquidity-unknown" };
  const role = asset.liquidity.state === "observed" ? asset.liquidity.role : null;
  if (liquidity.lastObserved.quoteUnits > 0n || role === "curve") return { state: "tradable", reason: null };
  // Zero ends an empty pool. In a market of unknown kind it may be a new curve.
  return role === "pool" ? { state: "not-tradable", reason: "no-liquidity" } : { state: "unknown", reason: "liquidity-unknown" };
}

/** The usable amount in one payment asset, or null. */
const unitsIn = ({ liquidity: { state, lastObserved } }: Facts, quoteMint: string | undefined): bigint | null =>
  state === "known" && lastObserved?.quoteMint === quoteMint ? lastObserved!.quoteUnits : null;
/** The place of a usable level in `LIVE_RISK_LEVELS`, or null. */
const riskRank = ({ risk: { state, lastObserved } }: Facts): number | null =>
  state === "known" ? LIVE_RISK_LEVELS.indexOf(lastObserved!.level) : null;

/** Null when no filter fails, but the value that one of them needs is not known. */
function passes(facts: Facts, { tradableOnly, quoteMint, minimumLiquidityUnits: minimum, maximumRisk }: Checked): boolean | null {
  const answers: (boolean | null)[] = [];
  if (tradableOnly) answers.push(facts.availability.state === "unknown" ? null : facts.availability.state === "tradable");
  if (minimum !== undefined) {
    const units = unitsIn(facts, quoteMint);
    answers.push(units === null ? null : units >= minimum);
  }
  if (maximumRisk !== undefined) {
    const rank = riskRank(facts);
    answers.push(rank === null ? null : rank <= LIVE_RISK_LEVELS.indexOf(maximumRisk));
  }
  return answers.includes(false) ? false : answers.includes(null) ? null : true;
}

/** Smaller first, and null after every value. */
function ascending<T extends number | bigint>(a: T | null, b: T | null): number {
  return a === null || b === null ? Number(a === null) - Number(b === null) : a < b ? -1 : a > b ? 1 : 0;
}

/** Finds the sale of the marketplace result with exactly this chain and mint. A
 * marketplace that fits in one answer is read once, so all rows show the same
 * reading. A larger one is asked per asset. A failed first read is not repeated. */
function saleReader(listings: LiveMarketOptions["listings"]): (asset: LiveAsset) => LiveMarketSale {
  const unknown: LiveMarketSale = { state: "unknown", available: null, offers: [] };
  const read = (query: string) => {
    // Compliance may not allow the marketplace, and an error may hold private details.
    try { return listings?.search(query, undefined, MAX_MARKET_RESULTS); } catch { return undefined; }
  };
  const all = read("");
  if (all === undefined) return () => unknown;
  return ({ mint, chain }) => {
    const found = all.total <= all.results.length ? all : read(mint);
    // A marketplace that has read nothing yet cannot say that nothing is for sale.
    if (found?.state !== "observed") return unknown;
    const sales = found.results.filter(({ address }) => address.state === "observed" && address.value.address === mint && address.value.chain === chain)
      .map(({ sale: { state, available, offers } }) => ({ state, available, offers }));
    return sales.find(sale => sale.state === "available") ?? sales.find(sale => sale.state === "unknown") ??
      { state: "none", available: 0, offers: [] };
  };
}

/** Filter, sort and page the matches. They come in relevance order. */
export function liveMarketPage(matches: readonly LiveAssetMatch[], request: Checked,
  context: { readonly query: AssetQuery | null; readonly viewerId: string | null; readonly loaded: boolean }): LiveMarketResponse {
  const { now, freshnessLimitSeconds, listings, quoteMint, sort, limit, cursor } = request;
  // The raw query comes last, because it alone can hold a line break.
  const scope = digest([context.viewerId ?? "", String(request.tradableOnly), quoteMint ?? "", String(request.minimumLiquidityUnits),
    request.maximumRisk ?? "", sort, request.query]);
  if (cursor !== null && cursor.scope !== scope) throw new RangeError("invalid live market cursor");

  const judged = matches.map(match => {
    const trading = availability(match.asset, now, freshnessLimitSeconds);
    const liquidity = liquidityOf(match.asset, now, freshnessLimitSeconds);
    const facts = { trading, liquidity, risk: riskOf(match.asset, now, freshnessLimitSeconds), availability: availabilityOf(match.asset, trading, liquidity) };
    return { ...match, facts, pass: passes(facts, request) };
  });
  const ranked = judged.filter(match => match.pass === true);
  if (sort === "liquidity") ranked.sort((a, b) => {
    const left = unitsIn(a.facts, quoteMint), right = unitsIn(b.facts, quoteMint);
    return left === null || right === null ? ascending(left, right) : ascending(right, left);
  });
  if (sort === "risk") ranked.sort((a, b) => ascending(riskRank(a.facts), riskRank(b.facts)));

  // The set of assets counts, not their order. Two assets that were both shown may swap places.
  const prefix = (end: number): string => digest(ranked.slice(0, end).map(match => match.asset.id).sort());
  const shown = cursor?.shown ?? 0;
  if (cursor !== null && prefix(shown) !== cursor.prefix) return { state: "reset", reason: "results-changed" };
  const page = ranked.slice(shown, shown + limit);
  const end = shown + page.length;
  const symbols = matches.map(match => symbolKey(match.asset));
  const saleFor = saleReader(page.length === 0 ? undefined : listings);
  return {
    state: "page", query: context.query, loaded: context.loaded, total: ranked.length,
    unknownExcluded: judged.filter(match => match.pass === null).length,
    items: page.map(({ asset, components, facts }) => {
      const symbol = symbolKey(asset);
      const sale = saleFor(asset);
      const offer = sale.offers.find(candidate => candidate.quoteMint === quoteMint) ?? sale.offers[0];
      const { match, ...hit } = liveAssetHit(asset, components, symbol !== null && symbols.indexOf(symbol) !== symbols.lastIndexOf(symbol),
        { now, freshnessLimitSeconds });
      return { ...hit, match: context.query === null ? "browse" : match,
        availability: facts.availability, liquidity: facts.liquidity, risk: facts.risk, sale,
        open: offer === undefined ? { kind: "asset", id: asset.id } : { kind: "listing", id: offer.id } };
    }),
    nextCursor: end < ranked.length ? ["lm1", end, scope, prefix(end)].join(".") : null,
  };
}
