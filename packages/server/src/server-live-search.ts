/**
 * Live token search for trading clients: find, filter, sort and page the tokens of devnet or localnet.
 *
 * It is a second representation of GET /v1/search. A client asks for it with the Accept header:
 *
 *   Accept: application/vnd.bark.live-search+json
 *
 * So it passes the same key, scope, viewer binding and rate limit as the plain JSON. The host injects the
 * index and the feed behind it (LiveSearchSource). Nothing here asks a chain or a provider, or keeps anything
 * between two requests.
 *
 *   ?q=cedar                                       a name, symbol, mint or venue link; without it, every token
 *   &tradableOnly=true                             only tokens with an open market that holds liquidity
 *   &quoteMint=<mint>&minimumLiquidityUnits=5000   least liquidity, in base units of that payment asset
 *   &maximumRisk=medium                            low, medium, high or critical
 *   &sort=liquidity                                relevance (default), liquidity (needs quoteMint) or risk
 *   &limit=20&cursor=<nextCursor>                  1 to 50 tokens, and the next page of the same search
 *
 * An unknown name or value is a 400. Otherwise the results of a misspelled filter would look filtered.
 *
 * The answer has one of three kinds:
 * - "page": the tokens. `unknownExcluded` counts the matches that were left out only because a filtered fact is not
 *   known. Exact amounts are decimal text in the JSON.
 * - "reset": the tokens already shown no longer come first. Start again without a cursor.
 * - "unavailable": nothing can be said now. It is never an empty page. A cursor stays good for a later try.
 *
 * Every answer has a `status`. While it is "stale", no fact counts as known: no token is tradable and none passes a
 * filter. The values last seen stay visible next to that. The rules for filters, order and cursors are those of
 * `SearchIndex.searchLiveMarket` in @bark/search. A result is no safety verdict. Nothing here quotes or trades.
 */
import {
  LIVE_MARKET_SORTS, LIVE_RISK_LEVELS, MAX_LIVE_ASSET_LIMIT, MAX_LIVE_UNITS, MAX_PASTE_LENGTH, isMintAddress,
  type AssetQuery, type LiveAsset, type LiveMarketHit, type LiveMarketOptions, type LiveMarketRequest, type SearchIndex, type SearchSources,
} from "@bark/search";
import { LaunchpadInputError } from "./routes/launchpad/ports.js";
import { checkKeys } from "./routes/launchpad/read.js";
import type { LiveFeedReport, LiveNetwork, LiveStaleReason } from "./server-live-market-portfolio.js";

export const LIVE_SEARCH_TYPE = "application/vnd.bark.live-search+json";

const NETWORKS: readonly unknown[] = ["solana-devnet", "solana-localnet"] satisfies LiveNetwork[];
/** How far the feed's clock may be ahead of this one. Beyond it, the age of the answer is unknown. */
const CLOCK_TOLERANCE_SECONDS = 5;

export interface LiveSearchSource {
  readonly network: LiveNetwork;
  /** Host policy. After this many whole seconds without a newer reading, a fact is stale, and so is the whole answer. */
  readonly maxAgeSeconds: number;
  /** The index that the host fills with `observeLiveAssets`. */
  readonly index: Pick<SearchIndex, "searchLiveMarket">;
  /** What the feed that fills the index knows about itself. It is called for each read, so it must be cheap and local. */
  readonly feed: () => LiveFeedReport;
  /** The CURRENT decision for this viewer and token, with blocks and listing removals. Only `true` shows the token.
   * A fixture and a token of another network are hidden before this is asked. */
  readonly canView: (viewerId: string, asset: Readonly<LiveAsset>) => boolean;
  /** The listing workflow that `canView` reads. It must be the one of the plain search, or absent in both. */
  readonly listingWorkflow?: SearchSources["listingWorkflow"];
  /** The marketplace's sell listings. Without them every sale is unknown. They judge their own age, so a listing can be
   * for sale while the answer about the token is stale. */
  readonly listings?: LiveMarketOptions["listings"];
}

interface LiveSearchFacts {
  readonly synthetic: false;
  readonly network: LiveNetwork;
  readonly status: "live" | "stale";
  /** Empty exactly when the status is "live". */
  readonly staleReasons: readonly LiveStaleReason[];
  /** Unix second at which the feed last confirmed its view. Each token has its own times as well. */
  readonly observedAt: number;
  /** The server's clock for this answer, in Unix seconds. */
  readonly asOf: number;
}

export type LiveSearchBody =
  | LiveSearchFacts & {
      readonly kind: "page";
      /** How `q` was read, without its text. Null when every token was asked for. */
      readonly query: Exclude<AssetQuery, { kind: "text" }> | { readonly kind: "text" } | null;
      /** All results, on every page. */
      readonly total: number;
      readonly unknownExcluded: number;
      readonly items: readonly LiveMarketHit[];
      readonly nextCursor?: string;
    }
  | LiveSearchFacts & { readonly kind: "reset"; readonly reason: "results-changed" }
  | {
      readonly kind: "unavailable";
      readonly synthetic: false;
      readonly network: LiveNetwork;
      readonly status: "unavailable";
      /** `nothing-observed`: no token that this viewer may see has been read yet. That is no proof that there is none. */
      readonly reason: "feed-unavailable" | "read-failed" | "nothing-observed";
      readonly asOf: number;
    };

function badInput(): never {
  throw new LaunchpadInputError("bad_request", "invalid live search request");
}

/** A source that breaks its contract is a server fault: the caller gets a plain 500 and none of its data. */
function broken(what: string): never {
  throw new Error("live search source refused: " + what);
}

/** Reads the query before the source is asked. So a misspelled filter is refused during an outage as well. */
export function liveSearchRequest(url: URL): LiveMarketRequest {
  checkKeys(url, ["q", "tradableOnly", "quoteMint", "minimumLiquidityUnits", "maximumRisk", "sort", "limit", "cursor"]);
  const text = (name: string): string | undefined => url.searchParams.get(name) ?? undefined;
  const choice = <Value extends string>(name: string, values: readonly Value[]): Value | undefined => {
    const given = text(name);
    return given === undefined ? undefined : values.find(value => value === given) ?? badInput();
  };
  const query = text("q"), quoteMint = text("quoteMint"), units = text("minimumLiquidityUnits"), limit = text("limit");
  const tradableOnly = choice("tradableOnly", ["true", "false"]) === "true";
  const maximumRisk = choice("maximumRisk", LIVE_RISK_LEVELS);
  const sort = choice("sort", LIVE_MARKET_SORTS);
  if ((query !== undefined && query.length > MAX_PASTE_LENGTH) || (quoteMint !== undefined && !isMintAddress(quoteMint)) ||
      (units !== undefined && !/^(?:0|[1-9][0-9]{0,19})$/.test(units)) ||
      (limit !== undefined && (!/^[1-9][0-9]?$/.test(limit) || Number(limit) > MAX_LIVE_ASSET_LIMIT)) ||
      // An amount without its payment asset has no meaning.
      (quoteMint === undefined && (units !== undefined || sort === "liquidity"))) return badInput();
  const minimumLiquidityUnits = units === undefined ? undefined : BigInt(units);
  if (minimumLiquidityUnits !== undefined && minimumLiquidityUnits > MAX_LIVE_UNITS) return badInput();
  return { query, tradableOnly, quoteMint, minimumLiquidityUnits, maximumRisk, sort,
    limit: limit === undefined ? undefined : Number(limit), cursor: text("cursor") };
}

/** Answers live searches from one source. The caller has already checked who asks. */
export function createLiveSearch(source: LiveSearchSource) {
  const { network, maxAgeSeconds, index, listings } = source;
  if (!NETWORKS.includes(network)) return broken("only devnet and localnet are served");
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 1) return broken("an age limit in whole seconds is required");

  return (request: LiveMarketRequest, viewerId: string, now: number): LiveSearchBody => {
    const asOf = Math.floor(now);
    const unavailable = (reason: Extract<LiveSearchBody, { kind: "unavailable" }>["reason"]): LiveSearchBody =>
      ({ kind: "unavailable", synthetic: false, network, status: "unavailable", reason, asOf });
    let report: { readonly status: string; readonly synthetic?: boolean; readonly observedAt?: number };
    try { report = { ...source.feed() }; } catch { return unavailable("read-failed"); }
    const { status, synthetic, observedAt = NaN } = report;
    if (status === "unavailable") return unavailable("feed-unavailable");
    if (synthetic !== false || (status !== "live" && status !== "stale")) return broken("not a live feed");
    if (!Number.isSafeInteger(asOf) || !Number.isSafeInteger(observedAt) || observedAt < 0) return broken("invalid time");
    const age = asOf - observedAt;
    const staleReasons: readonly LiveStaleReason[] = [
      ...(status === "stale" ? ["feed-stale" as const] : []),
      ...(age > maxAgeSeconds ? ["expired" as const] : age < -CLOCK_TOLERANCE_SECONDS ? ["clock-mismatch" as const] : []),
    ];
    const live = staleReasons.length === 0;
    const facts: LiveSearchFacts = { synthetic: false, network, status: live ? "live" : "stale", staleReasons, observedAt, asOf };

    const allowed = (asset: Readonly<LiveAsset>): boolean =>
      asset.synthetic === false && asset.chain === network && source.canView(viewerId, asset) === true;
    const search = (wanted: LiveMarketRequest, canView: (asset: Readonly<LiveAsset>) => boolean) =>
      // Without a limit the index calls no fact fresh. So a stale answer cannot hold a token marked tradable.
      index.searchLiveMarket(wanted, { viewerId, canView }, { now: asOf, freshnessLimitSeconds: live ? maxAgeSeconds : null, listings });
    let found: ReturnType<typeof search>;
    try {
      found = search(request, allowed);
    } catch (cause) {
      // The filters are valid by now, and text that cannot be searched never got a cursor. So the cursor is wrong.
      if (cause instanceof RangeError && request.cursor !== undefined) throw new LaunchpadInputError("invalid_cursor", "invalid live cursor");
      throw cause;
    }
    if (found.state === "reset") return { kind: "reset", ...facts, reason: found.reason };
    const { query, total, unknownExcluded, items, nextCursor } = found;
    if (total === 0 && unknownExcluded === 0) {
      // Does this viewer see any token at all? An index with only hidden tokens must read like one that is empty.
      // After the first visible token the rest is skipped, so this costs less than listing every token.
      let seen = false;
      search({ limit: 1 }, asset => !seen && (seen = allowed(asset)));
      if (!seen) return unavailable("nothing-observed");
    }
    return { kind: "page", ...facts, query: query?.kind === "text" ? { kind: "text" } : query, total, unknownExcluded, items,
      ...(nextCursor === null ? {} : { nextCursor }) };
  };
}
