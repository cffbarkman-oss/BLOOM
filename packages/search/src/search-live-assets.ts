/**
 * Live asset search: the published types and the pure rules.
 *
 * `SearchIndex.observeLiveAssets` and `SearchIndex.searchLiveAssets` (search.ts)
 * keep the state and apply visibility. This module reads one observation
 * and builds one result. It has no network, clock or kept state.
 *
 * Rules:
 * - An asset is its chain and its mint. Names and symbols are free text that
 *   anyone can copy, so they never identify or merge assets.
 * - Only finalized devnet and localnet observations are accepted.
 * - Every result says how old it is. A trading state that is not fresh reads as
 *   `unknown`; the last observed value stays visible next to it.
 * - A result is not a safety, authenticity or ownership verdict.
 *
 * Liquidity and risk are kept here too. Buyers filter by them in
 * `SearchIndex.searchLiveMarket`.
 */
import { marketAge, type LaunchOrigin, type MarketAge } from "@bark/market";
import { isObservationTime, type VenueDefinition } from "@bark/projection";
import { isMintAddress, type AssetQuery } from "./paste-resolve.js";
import { MAX_ID_LENGTH, MAX_TICKER_LENGTH, MAX_TITLE_LENGTH, confusableSkeleton, foldTitle, tokenize, wellFormed } from "./tokenizer.js";
import type { SearchDocument, SearchHit, SearchState, SearchVisibility } from "./types.js";

/** Assets one index holds, withdrawn ones included. A new asset beyond it is refused as `full`. */
export const MAX_LIVE_ASSETS = 50_000;
/** Observations one call accepts. */
export const MAX_LIVE_ASSET_BATCH = 5_000;
export const DEFAULT_LIVE_ASSET_LIMIT = 20;
export const MAX_LIVE_ASSET_LIMIT = 50;
export const LIVE_ASSET_CHAINS = ["solana-devnet", "solana-localnet"] as const;

/** Result order, first key first. Age is left out on purpose: rows with
 * the same symbol must not swap places when a poll arrives. */
export const LIVE_ASSET_ORDER = Object.freeze(["exactMint", "textMatch", "barkLaunched", "id"] as const);

/** Risk levels, lowest first: the `RiskLevel` values of @bark/market-intel. */
export const LIVE_RISK_LEVELS = ["low", "medium", "high", "critical"] as const;
/** The most base units a token account can hold (u64). */
export const MAX_LIVE_UNITS = 18_446_744_073_709_551_615n;

const TRADING_VALUES = ["open", "paused", "closed"] as const;
const VISIBILITIES: readonly unknown[] = ["public", "followers", "friends", "private", "unknown"] satisfies SearchVisibility[];
const STATES: readonly unknown[] = ["visible", "hidden", "removed", "unknown"] satisfies SearchState[];
const ORIGINS: readonly unknown[] = ["bark-launched", "external", "unknown"] satisfies (LaunchOrigin | "unknown")[];

export type LiveAssetChain = typeof LIVE_ASSET_CHAINS[number];
/** `open`: the venue accepted trades. `paused`: the venue suspended them.
 * `closed`: this market has ended, for example a completed curve. */
export type LiveTradingValue = typeof TRADING_VALUES[number];

/** `unknown`: nobody looked. `unavailable`: the read failed. Neither means closed. */
export type LiveTradingObservation =
  | { readonly state: "observed"; readonly value: LiveTradingValue; readonly venue: string; readonly observedAt: string }
  | { readonly state: "unknown" }
  | { readonly state: "unavailable" };

export type LiveRiskLevel = typeof LIVE_RISK_LEVELS[number];

/** What one market of the asset holds of the asset it trades against, for
 * example wrapped SOL. The amount is exact, in base units. It says nothing about
 * other markets of the same asset. */
export type LiveLiquidityObservation =
  | {
    readonly state: "observed"; readonly venue: string; readonly quoteMint: string; readonly quoteUnits: bigint; readonly observedAt: string;
    /** `curve`: a bonding curve, which sells its own tokens, also before anything
     * is raised. `pool`: a pool, which fills nothing when it is empty. Absent means unknown. */
    readonly role?: VenueDefinition["role"];
  }
  | { readonly state: "unknown" }
  | { readonly state: "unavailable" };

/** How many of the checks behind a risk level had evidence. */
export interface LiveRiskCoverage {
  readonly observed: number;
  readonly total: number;
}

/** One risk assessment. `level` and `coverage` take those of a `RiskExplanation`
 * from @bark/market-intel as they are. */
export type LiveRiskObservation =
  | {
    readonly state: "observed"; readonly level: LiveRiskLevel | "unknown"; readonly coverage: LiveRiskCoverage;
    /** The level includes a transfer check of the mint. Without that check
     * nobody knows if the token can be sold at all. */
    readonly transfersChecked: boolean;
    readonly observedAt: string;
  }
  | { readonly state: "unknown" }
  | { readonly state: "unavailable" };

/** What a trusted host read about one asset. The metadata fields carry the names
 * and meaning of an `RpcEvent` in @bark/projection. Name and symbol are raw chain
 * text. Visibility, state, owner and origin are host decisions, never chain text. */
export interface LiveAssetObservation {
  /** True for a fixture or a mock. It is shown on every result. */
  readonly synthetic: boolean;
  readonly source: string;
  readonly chain: LiveAssetChain;
  readonly commitment: "confirmed" | "finalized";
  readonly slot: number;
  /** ISO time of the read. */
  readonly observedAt: string;
  readonly mint: string;
  readonly name: string | null;
  readonly symbol: string | null;
  /** Unknown origin is not evidence of an external asset. */
  readonly origin: LaunchOrigin | "unknown";
  /** The Bark subject behind the asset, null when none is known. An index with a
   * privacy sidecar shows only assets of an active owner, so it withholds null. */
  readonly ownerId: string | null;
  readonly visibility: SearchVisibility;
  readonly state: SearchState;
  readonly trading: LiveTradingObservation;
  /** Absent means unknown. */
  readonly liquidity?: LiveLiquidityObservation;
  /** Absent means unknown. */
  readonly risk?: LiveRiskObservation;
}

/** `withheld`: text was observed but is not shown. It is too long, malformed,
 * invisible or an address, or it has characters that reorder the text around it. */
export type LiveLabel =
  | { readonly state: "observed"; readonly value: string }
  | { readonly state: "unknown" | "withheld"; readonly value: null };

/** A checked, frozen observation. This is what `LiveAssetAudience.canView` receives. */
export interface LiveAsset {
  /** Chain and mint. The one identity of the asset. */
  readonly id: string;
  readonly synthetic: boolean;
  readonly source: string;
  readonly chain: LiveAssetChain;
  readonly slot: number;
  /** Whole Unix seconds. */
  readonly observedAt: number;
  readonly mint: string;
  readonly name: LiveLabel;
  readonly symbol: LiveLabel;
  readonly origin: LaunchOrigin | "unknown";
  readonly ownerId: string | null;
  readonly visibility: SearchVisibility;
  readonly state: SearchState;
  readonly trading:
    | { readonly state: "observed"; readonly value: LiveTradingValue; readonly venue: string; readonly observedAt: number }
    | { readonly state: "unknown" | "unavailable" };
  readonly liquidity:
    | {
      readonly state: "observed"; readonly venue: string; readonly quoteMint: string; readonly quoteUnits: bigint;
      readonly role: VenueDefinition["role"] | null; readonly observedAt: number;
    }
    | { readonly state: "unknown" | "unavailable" };
  readonly risk:
    | {
      readonly state: "observed"; readonly level: LiveRiskLevel; readonly coverage: LiveRiskCoverage;
      readonly transfersChecked: boolean; readonly observedAt: number;
    }
    | { readonly state: "unknown" | "unavailable" };
}

/** An asset that a viewer may see, with how it matched. */
export interface LiveAssetMatch {
  readonly asset: LiveAsset;
  readonly components: SearchHit["components"];
}

/** Host-only policy, as `SearchAudience`: the CURRENT access of this viewer.
 * Exceptions and any answer but `true` deny. */
export interface LiveAssetAudience {
  readonly viewerId: string | null;
  readonly canView: (asset: Readonly<LiveAsset>) => boolean;
}

export type LiveAssetRefusal = "invalid" | "chain" | "commitment" | "full";

export interface LiveAssetIntake {
  /** Rows that are searchable after this call, subject to the audience of each search. */
  readonly indexed: number;
  /** Hidden, removed, private, or not allowed by the current privacy or compliance state. */
  readonly withheld: number;
  /** Older than what the index already knows about the asset. */
  readonly superseded: number;
  /** `index` is the position in the batch. */
  readonly refused: readonly { readonly index: number; readonly reason: LiveAssetRefusal }[];
}

export interface LiveAssetSearchOptions {
  /** Current time in whole Unix seconds. */
  readonly now: number;
  /** Age after which a result is stale. This is host policy, so there is no
   * default; null means that freshness is unknown. */
  readonly freshnessLimitSeconds: number | null;
  /** 1 to MAX_LIVE_ASSET_LIMIT. */
  readonly limit?: number;
}

export interface LiveTradingAvailability extends MarketAge {
  /** Usable now: `open`, `paused` and `closed` need a fresh observation. */
  readonly state: LiveTradingValue | "unknown" | "unavailable";
  /** The value last seen, also when it is too old to rely on. */
  readonly lastObserved: LiveTradingValue | null;
  readonly venue: string | null;
}

export interface LiveAssetHit {
  readonly id: string;
  readonly synthetic: boolean;
  readonly source: string;
  readonly chain: LiveAssetChain;
  /** The full mint. Show all of it: attackers grind mints with the same first and last characters. */
  readonly mint: string;
  readonly name: LiveLabel;
  readonly symbol: LiveLabel;
  /** Another asset in this result set has the same symbol, or one that looks the same. */
  readonly sharedSymbol: boolean;
  readonly origin: LaunchOrigin | "unknown";
  readonly match: "exact-mint" | "exact-name" | "words" | "prefix";
  readonly slot: number;
  readonly age: MarketAge;
  readonly trading: LiveTradingAvailability;
}

export interface LiveAssetResponse {
  /** How the input was read. For `pair-or-mint` without a result, the address may be a pool. */
  readonly query: AssetQuery;
  /** False until an observation was accepted. An empty result then means unknown, not absent. */
  readonly loaded: boolean;
  /** All visible matches, also those beyond the limit. */
  readonly total: number;
  readonly items: readonly LiveAssetHit[];
}

/** One field at a time, so a refused label does not cost the asset its exact-mint lookup. */
function label(raw: unknown, maximum: number): LiveLabel {
  if (raw === null) return { state: "unknown", value: null };
  if (typeof raw !== "string") throw new TypeError("invalid live asset label");
  const withheld: LiveLabel = { state: "withheld", value: null };
  if (raw.length > maximum || !wellFormed(raw)) return withheld;
  // Chain metadata is padded with NUL characters.
  const value = raw.replace(/\0+$/u, "").trim();
  if (value === "") return { state: "unknown", value: null };
  // A label that is an address would read as a second mint next to the real one.
  if (/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value) || !/[^\p{Z}\p{Default_Ignorable_Code_Point}]/u.test(value) ||
      isMintAddress(value)) return withheld;
  try { tokenize(value); confusableSkeleton(value); } catch { return withheld; }
  return { state: "observed", value };
}

const tag = (value: unknown): value is string => typeof value === "string" && /^[\x21-\x7e]{1,64}$/.test(value);
const identity = (value: unknown): value is string => typeof value === "string" &&
  value.length <= MAX_ID_LENGTH && /^[A-Za-z0-9][A-Za-z0-9:._-]*$/.test(value);

function seconds(value: unknown): number {
  if (!isObservationTime(value)) throw new TypeError("invalid live asset time");
  const time = Math.floor(Date.parse(value) / 1000);
  if (time < 0) throw new TypeError("invalid live asset time");
  return time;
}

function trading(raw: LiveTradingObservation): LiveAsset["trading"] {
  const { state } = raw;
  if (state === "unknown" || state === "unavailable") return Object.freeze({ state });
  if (state !== "observed") throw new TypeError("invalid live asset trading state");
  const { value, venue, observedAt } = raw;
  if (!TRADING_VALUES.includes(value) || !tag(venue)) throw new TypeError("invalid live asset trading state");
  return Object.freeze({ state, value, venue, observedAt: seconds(observedAt) });
}

function liquidity(raw: LiveLiquidityObservation | undefined, mint: string): LiveAsset["liquidity"] {
  if (raw === undefined) return Object.freeze({ state: "unknown" });
  const { state } = raw;
  if (state === "unknown" || state === "unavailable") return Object.freeze({ state });
  if (state !== "observed") throw new TypeError("invalid live asset liquidity");
  const { venue, quoteMint, quoteUnits, observedAt, role } = raw;
  if (!(role === undefined || role === "curve" || role === "pool") || !tag(venue) || typeof quoteMint !== "string" || !isMintAddress(quoteMint) || quoteMint === mint ||
      typeof quoteUnits !== "bigint" || quoteUnits < 0n || quoteUnits > MAX_LIVE_UNITS) throw new TypeError("invalid live asset liquidity");
  return Object.freeze({ state, venue, quoteMint, quoteUnits, role: role ?? null, observedAt: seconds(observedAt) });
}

function risk(raw: LiveRiskObservation | undefined): LiveAsset["risk"] {
  if (raw === undefined) return Object.freeze({ state: "unknown" });
  const { state } = raw;
  if (state === "unknown" || state === "unavailable") return Object.freeze({ state });
  if (state !== "observed") throw new TypeError("invalid live asset risk");
  const { level, coverage: { observed, total }, transfersChecked, observedAt } = raw;
  if (!(level === "unknown" || LIVE_RISK_LEVELS.includes(level)) || typeof transfersChecked !== "boolean" ||
      !Number.isSafeInteger(observed) || !Number.isSafeInteger(total) || observed < 0 || total < 1 || observed > total)
    throw new TypeError("invalid live asset risk");
  const at = seconds(observedAt);
  // With no evidence at all, a scorer still answers "low". That is no level.
  if (level === "unknown" || observed === 0) return Object.freeze({ state: "unknown" });
  return Object.freeze({ state, level, coverage: Object.freeze({ observed, total }), transfersChecked, observedAt: at });
}

/** Of two readings of one fact, the later one. A failed or missing read has no
 * time. It always replaces the old value, so nobody relies on that any more.
 * `readAt` is when the new row was read. An old value dated after that came from a
 * wrong clock. It is dropped, or it would block every correct reading until then. */
function later<Fact extends LiveAsset["trading"] | LiveAsset["liquidity"] | LiveAsset["risk"]>(prior: Fact, next: Fact, readAt: number): Fact {
  return prior.state === "observed" && next.state === "observed" && next.observedAt < prior.observedAt && prior.observedAt <= readAt ? prior : next;
}

/** `next` with the latest reading of each fact. A row with a newer slot can still
 * carry an older cached fact, and that must not reopen a market seen paused since. */
export function withLatestFacts(prior: LiveAsset, next: LiveAsset): LiveAsset {
  const readAt = next.observedAt;
  return Object.freeze({ ...next, trading: later(prior.trading, next.trading, readAt),
    liquidity: later(prior.liquidity, next.liquidity, readAt), risk: later(prior.risk, next.risk, readAt) });
}

export type LiveAssetReading =
  | { readonly id: string; readonly asset: LiveAsset; readonly finalized: boolean }
  /** `id` is set when the asset is known although the rest is not usable. */
  | { readonly id: string | null; readonly asset: null; readonly reason: "invalid" | "chain" };

/** Check one observation. Never throws: one bad row must not stop a feed. */
export function readLiveAsset(raw: LiveAssetObservation): LiveAssetReading {
  let id: string | null = null;
  try {
    const { chain, mint } = raw;
    if (typeof mint !== "string" || !isMintAddress(mint)) return { id, asset: null, reason: "invalid" };
    if (!LIVE_ASSET_CHAINS.includes(chain)) return { id, asset: null, reason: "chain" };
    id = chain + ":" + mint;
    const { synthetic, source, commitment, slot, observedAt, name, symbol, origin, ownerId, visibility, state } = raw;
    if (typeof synthetic !== "boolean" || !tag(source) || (commitment !== "confirmed" && commitment !== "finalized") ||
        !Number.isSafeInteger(slot) || slot < 0 || !ORIGINS.includes(origin) || !VISIBILITIES.includes(visibility) ||
        !STATES.includes(state) || !(ownerId === null || identity(ownerId))) return { id, asset: null, reason: "invalid" };
    const asset: LiveAsset = Object.freeze({
      id, synthetic, source, chain, slot, observedAt: seconds(observedAt), mint,
      name: Object.freeze(label(name, MAX_TITLE_LENGTH)), symbol: Object.freeze(label(symbol, MAX_TICKER_LENGTH)),
      origin, ownerId, visibility, state, trading: trading(raw.trading),
      liquidity: liquidity(raw.liquidity, mint), risk: risk(raw.risk),
    });
    return { id, asset, finalized: commitment === "finalized" };
  } catch {
    return { id, asset: null, reason: "invalid" };
  }
}

/** The text row that makes an asset searchable by the rules of `SearchIndex`.
 * It stays inside the index. Its `synthetic` marker is the fixed admission
 * marker of that type and says nothing about the asset; hosts and viewers get
 * the marker of the asset itself. The time is left out, so a poll that changes
 * no text costs no index work and moves no result. */
export function liveAssetDocument(asset: LiveAsset): SearchDocument {
  return {
    synthetic: true, kind: "token", id: asset.id, title: asset.name.value ?? asset.symbol.value ?? asset.mint,
    ticker: asset.symbol.value, text: "", address: asset.mint, ownerId: asset.ownerId,
    visibility: asset.visibility, state: asset.state, observedAt: null,
    barkLaunched: asset.origin === "unknown" ? null : asset.origin === "bark-launched", verifiedProject: null,
  };
}

/** Two symbols with one key look the same to a reader. Null when no symbol is shown. */
export function symbolKey(asset: LiveAsset): string | null {
  const { value } = asset.symbol;
  // A symbol of emoji only has no words, so its folded text is compared.
  return value === null ? null : confusableSkeleton(value) || foldTitle(value);
}

/** Refuse a bad clock, limit or page size before any lookup. */
export function liveAssetOptions(options: LiveAssetSearchOptions): Required<LiveAssetSearchOptions> {
  const { now, freshnessLimitSeconds, limit = DEFAULT_LIVE_ASSET_LIMIT } = options;
  if (!Number.isSafeInteger(now) || now < 0 ||
      !(freshnessLimitSeconds === null || (Number.isSafeInteger(freshnessLimitSeconds) && freshnessLimitSeconds >= 0)) ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIVE_ASSET_LIMIT)
    throw new RangeError("invalid live asset search options");
  return { now, freshnessLimitSeconds, limit };
}

export function availability(asset: LiveAsset, now: number, limitSeconds: number | null): LiveTradingAvailability {
  const seen = asset.trading;
  if (seen.state !== "observed")
    return { state: seen.state, lastObserved: null, venue: null, ...marketAge(null, now, limitSeconds) };
  const age = marketAge(seen.observedAt, now, limitSeconds);
  return { state: age.freshness === "fresh" ? seen.value : "unknown", lastObserved: seen.value, venue: seen.venue, ...age };
}

export function liveAssetHit(
  asset: LiveAsset, components: SearchHit["components"], sharedSymbol: boolean, options: LiveAssetSearchOptions,
): LiveAssetHit {
  const { now, freshnessLimitSeconds } = options;
  return {
    id: asset.id, synthetic: asset.synthetic, source: asset.source, chain: asset.chain, mint: asset.mint,
    name: asset.name, symbol: asset.symbol, sharedSymbol, origin: asset.origin,
    match: components.exactAddress ? "exact-mint" : components.textMatch === 3 ? "exact-name" :
      components.textMatch === 2 ? "words" : "prefix",
    slot: asset.slot, age: marketAge(asset.observedAt, now, freshnessLimitSeconds),
    trading: availability(asset, now, freshnessLimitSeconds),
  };
}
