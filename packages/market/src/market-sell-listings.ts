/**
 * Sell listings for the devnet marketplace. A seller prepares a listing, changes it or takes it down,
 * and sees all of their own. A buyer sees what is for sale now, next to each marketplace result.
 *
 * - Nothing here signs, sends or stores. `prepare` returns an unsigned draft. Listings come from the
 *   host's last read of the test network, so Bark keeps no second copy that could disagree with it.
 * - Between two reads, the host can pass on the network's confirmed events with `observe`. Buyers and sellers
 *   then see at once what is left of a listing. See market-live-listing-fills.ts.
 * - Bark takes no fee. An observed listing must state an exact zero, or it is never offered.
 * - Amounts are bigint base units. A partial sale sells whole lots, so nothing is rounded.
 * - MarketService alone decides which project and token the marketplace shows. Each answer to a buyer,
 *   and each draft that offers something, asks it again. Its compliance gate runs every time.
 */
import { isDeepStrictEqual } from "node:util";
import type { ProjectId } from "@bark/project";
import { PublicKey } from "@bark/solana";
import { plain } from "./data.js";
import { marketAge, withSales, type MarketAge } from "./discovery.js";
import type { ListingRows, LiveListingRows, SellListingNotice, SellListingObservation } from "./market-live-listing-fills.js";
import type { MarketSort } from "./search.js";
import type { MarketService } from "./service.js";

export type SellListingNetwork = "devnet" | "localnet";

/** How a listing sells. Every amount is in base units and fits the u64 of a token amount. */
export type SellListingTerms =
  /** The whole quantity at once, for one total price. */
  | { readonly kind: "fixed-price"; readonly quantityUnits: bigint; readonly priceUnits: bigint }
  /** Any whole number of lots, each for the same price. */
  | { readonly kind: "partial-sale"; readonly quantityUnits: bigint; readonly lotUnits: bigint; readonly lotPriceUnits: bigint };

/** One listing as the host observed it on the test network. */
export interface SellListing {
  readonly id: string;
  /** Public address of the seller. */
  readonly seller: string;
  readonly projectId: ProjectId;
  readonly tokenMint: string;
  /** The asset the seller is paid in. */
  readonly quoteMint: string;
  /** `quantityUnits` is everything ever offered, so it includes `soldUnits`. */
  readonly terms: SellListingTerms;
  readonly soldUnits: bigint;
  /** True once the seller took back what was left. */
  readonly removed: boolean;
  /** Unix second from which the listing no longer sells. */
  readonly expiresAt: number;
  /** Exactly zero. A missing or other value is never read as zero. */
  readonly barkFeeBps: 0 | 0n;
}

/** One complete read of the listings, sold and removed ones included. */
export interface SellListingSnapshot {
  readonly network: SellListingNetwork;
  /** The read includes all confirmed events of this slot and before. */
  readonly slot: number;
  /** Unix seconds of the read itself, not of when the host passed it on. */
  readonly observedAt: number;
  readonly listings: readonly SellListing[];
}

export interface SellListingOptions {
  readonly network: SellListingNetwork;
  /** `observe` needs `liveListings`. MarketService has both. */
  readonly market: Pick<MarketService, "search"> & Partial<Pick<MarketService, "liveListings">>;
  /** The host's last read, or null while it has none. Called once per operation. */
  readonly snapshot: () => SellListingSnapshot | null;
  /** The payment assets this marketplace accepts, in display order. A seller cannot add one, so
   * junk assets cannot crowd out real offers. */
  readonly quoteMints: readonly string[];
  /** Unix seconds. */
  readonly clock: () => number;
  /** Explicit host policy (Q09). Older listings are not offered. */
  readonly freshnessLimitSeconds: number;
}

/** What `units` cost. The buyer pays `totalUnits` and the seller receives all of it. Network fees and a
 * token's own transfer fee are not part of it. */
export interface SellListingPrice {
  readonly units: bigint;
  readonly lotUnits: bigint;
  readonly lotPriceUnits: bigint;
  readonly totalUnits: bigint;
  readonly barkFeeBps: 0;
  readonly barkFeeUnits: 0n;
  readonly sellerReceivesUnits: bigint;
}

const MESSAGES = Object.freeze({
  "source-unavailable": "Bark cannot read the listings right now.",
  "not-found": "There is no such listing.",
  unreadable: "Bark cannot read this listing, so it is not offered.",
  sold: "This listing is sold out.",
  removed: "The seller removed this listing.",
  expired: "This listing has expired.",
  stale: "Bark's data about this listing is too old.",
  "freshness-unknown": "Bark cannot tell how old its data about this listing is.",
  "quote-not-accepted": "This marketplace does not accept that payment asset.",
  "not-in-marketplace": "The marketplace does not list this token for this project.",
  "invalid-request": "A field is missing, unknown or malformed.",
  "not-positive-units": "Enter a positive whole number of base units.",
  "too-large": "This is more than a token amount can hold.",
  "lot-above-quantity": "A lot cannot be larger than the unsold quantity.",
  "quantity-not-in-lots": "The unsold quantity must be a whole number of lots.",
  "below-sold": "The quantity must be larger than what is already sold.",
  "invalid-expiry": "Choose an expiry after now and within one year.",
  "not-your-listing": "You have no listing with this id.",
  "kind-changed": "To change how it sells, remove this listing and create a new one.",
  "nothing-changed": "The new terms equal the current ones.",
});
type MessageCode = keyof typeof MESSAGES;

/** Why a buyer cannot take a listing. */
export type SellListingUnavailableReason = "source-unavailable" | "not-found" | "unreadable" | "sold" | "removed" |
  "expired" | "stale" | "freshness-unknown" | "quote-not-accepted" | "not-in-marketplace";
export type SellListingProblemCode = Exclude<MessageCode, "not-found" | "expired">;
export type SellListingField = "request" | "listing" | "project" | "quote" | "terms" | "quantity" | "lot" | "price" | "total" | "expiry";
export interface SellListingProblem {
  readonly code: SellListingProblemCode;
  /** The input to correct. */
  readonly field: SellListingField;
  readonly message: string;
}

/** The seller is not a field. It is the identity that the host bound, so a request that names one is refused. */
export type SellListingRequest =
  | { readonly action: "create"; readonly projectId: ProjectId; readonly tokenMint: string; readonly quoteMint: string;
      readonly terms: SellListingTerms; readonly expiresAt: number }
  /** Replaces the terms and the expiry. It can also renew an expired listing. */
  | { readonly action: "update"; readonly listingId: string; readonly terms: SellListingTerms; readonly expiresAt: number }
  | { readonly action: "remove"; readonly listingId: string };

export interface SellListingOffer {
  readonly terms: SellListingTerms;
  readonly expiresAt: number;
  /** For everything that is still unsold. */
  readonly price: SellListingPrice;
}
/** The observation a change was prepared from. If more has been sold since, prepare the change again. */
export interface SellListingBasis {
  readonly slot: number;
  readonly observedAt: number;
  readonly soldUnits: bigint;
}
export const SELL_LISTING_NOTICE =
  "Unsigned draft for a test network. Nothing is changed, signed or sent. Bark adds no fee. Network fees still apply.";
/** What a draft does not vouch for. */
export const SELL_LISTING_NOT_CHECKED = Object.freeze(["seller-balance", "network-fee", "token-transfer-fee"] as const);

/** Deeply frozen, so what the seller was shown is what a wallet is asked to sign later. */
export type SellListingDraft = {
  readonly kind: "unsigned-sell-listing-draft";
  readonly signed: false;
  readonly network: SellListingNetwork;
  readonly seller: string;
  readonly projectId: ProjectId;
  readonly tokenMint: string;
  readonly quoteMint: string;
  readonly preparedAt: number;
  readonly notice: typeof SELL_LISTING_NOTICE;
  readonly notChecked: typeof SELL_LISTING_NOT_CHECKED;
} & (
  | { readonly action: "create"; readonly listingId: null; readonly basis: null; readonly offer: SellListingOffer }
  | { readonly action: "update"; readonly listingId: string; readonly basis: SellListingBasis; readonly offer: SellListingOffer }
  /** `returnedUnits` is the unsold quantity that goes back to the seller. */
  | { readonly action: "remove"; readonly listingId: string; readonly basis: SellListingBasis; readonly offer: null; readonly returnedUnits: bigint }
);
export type SellListingPreparation =
  | { readonly state: "ready"; readonly draft: SellListingDraft }
  /** Every problem found, not only the first. */
  | { readonly state: "refused"; readonly problems: readonly SellListingProblem[] };

export interface AvailableSellListing {
  readonly state: "available";
  readonly id: string;
  readonly network: SellListingNetwork;
  readonly seller: string;
  readonly projectId: ProjectId;
  readonly tokenMint: string;
  readonly quoteMint: string;
  readonly kind: SellListingTerms["kind"];
  /** The least a buyer can take. A purchase is any whole multiple of it, up to `price.units` in total. */
  readonly minimumUnits: bigint;
  /** For everything that is still unsold. */
  readonly price: SellListingPrice;
  readonly expiresAt: number;
  /** The last slot whose events the amounts include. */
  readonly slot: number;
  readonly observedAt: number;
}
/** Holds no price or amount, so it cannot be shown as an offer. */
export interface UnavailableSellListing {
  readonly state: "unavailable";
  readonly id: string;
  readonly reason: SellListingUnavailableReason;
  readonly message: string;
}

/** What is for sale in one marketplace result. */
export interface SaleAvailability {
  /** "none" is said only from a fresh reading. "unknown" means that Bark has none, and something may still be for sale. */
  readonly state: "available" | "none" | "unknown";
  /** Set exactly when the state is unknown. */
  readonly reason: "source-unavailable" | "stale" | "freshness-unknown" | null;
  readonly message: string | null;
  /** All available listings, also those beyond `offers`. Null while unknown. */
  readonly available: number | null;
  /** The cheapest per payment asset, in the host's asset order. Prices in different assets are never compared. */
  readonly offers: readonly AvailableSellListing[];
  /** How many listings are not available, by reason. */
  readonly unavailable: Readonly<Partial<Record<SellListingUnavailableReason, number>>>;
}

export const SELL_LISTING_STATUSES = Object.freeze(["active", "expired", "sold", "removed"] as const);
export type SellListingStatus = typeof SELL_LISTING_STATUSES[number];
export interface SellerListing extends Omit<SellListing, "removed" | "barkFeeBps"> {
  readonly status: SellListingStatus;
  /** The last slot whose events the amounts include. */
  readonly slot: number;
  /** For everything still unsold, or null once the listing is sold or removed. */
  readonly price: SellListingPrice | null;
  /** What a buyer is told about this listing now. An active listing can still be out of a buyer's reach. */
  readonly buyers: { readonly available: true } |
    { readonly available: false; readonly reason: SellListingUnavailableReason; readonly message: string };
}
export interface SellerListingQuery {
  readonly status?: SellListingStatus;
  /** 1 to 100, 50 when absent. */
  readonly limit?: number;
  /** `nextAfter` of the page before. */
  readonly after?: string;
}
export type SellerListingPage =
  | { readonly state: "unavailable"; readonly reason: "source-unavailable"; readonly message: string }
  | {
    readonly state: "observed";
    readonly network: SellListingNetwork;
    readonly slot: number;
    readonly age: MarketAge;
    /** Over all of the seller's readable listings, whatever the query. */
    readonly counts: Readonly<Record<SellListingStatus, number>>;
    /** Listings under this seller that failed a check. They are never offered. */
    readonly unreadable: number;
    /** In id order. */
    readonly listings: readonly SellerListing[];
    readonly nextAfter: string | null;
  };
export interface SellerListings {
  readonly seller: string;
  listings(query?: SellerListingQuery): SellerListingPage;
  prepare(request: SellListingRequest): SellListingPreparation;
}

/** A larger snapshot is refused as a whole. A silently shortened one would pass for complete. */
export const MAX_SELL_LISTINGS = 10_000;
/** The offers shown per result and payment asset. */
export const MAX_SHOWN_OFFERS = 20;
/** The furthest expiry a seller can choose. Buyers are not offered an observed listing beyond it either. An
 * expiry in milliseconds, which would never arrive, is caught too. */
export const MAX_SELL_LISTING_SECONDS = 365 * 86_400;
/** How far the clock that allowed an observed expiry may have been ahead of this one. */
const CLOCK_SKEW_SECONDS = 60;
const MAX_QUOTE_MINTS = 8;
const MAX_SEARCH_RESULTS = 200;
const U64_MAX = 18_446_744_073_709_551_615n;

const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

/** An own data property of plain data. An accessor or inherited value reads as undefined and never runs. */
export function ownValue(record: unknown, key: PropertyKey): unknown {
  if (typeof record !== "object" || record === null || !plain(record)) return undefined;
  const property = Object.getOwnPropertyDescriptor(record, key);
  return property !== undefined && Object.hasOwn(property, "value") ? property.value : undefined;
}

/** The values under exactly these keys, or null. An unknown field is refused, never silently dropped. */
function exactFields<K extends string>(record: unknown, keys: readonly K[]): Readonly<Record<K, unknown>> | null {
  if (typeof record !== "object" || record === null || !plain(record) || Reflect.ownKeys(record).length !== keys.length ||
      !keys.every(key => Object.hasOwn(record, key))) return null;
  return Object.fromEntries(keys.map(key => [key, ownValue(record, key)])) as Record<K, unknown>;
}

/** The length comes first: decoding base58 costs far more than linear time, and a request can carry any text. */
function isAddress(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  try { new PublicKey(value); return true; } catch { return false; }
}

const problem = (code: SellListingProblemCode, field: SellListingField): SellListingProblem => ({ code, field, message: MESSAGES[code] });

/** One rule for a seller's input and for observed listings, so a draft that passes can also be offered.
 * `soldUnits` limits an update: the rest must be a whole number of new lots. */
function checkTerms(value: unknown, soldUnits: bigint):
  { readonly terms: SellListingTerms | null; readonly problems: readonly SellListingProblem[] } {
  const kind = ownValue(value, "kind");
  const given = kind === "fixed-price" ? exactFields(value, ["kind", "quantityUnits", "priceUnits"])
    : kind === "partial-sale" ? exactFields(value, ["kind", "quantityUnits", "lotUnits", "lotPriceUnits"]) : null;
  if (given === null) return { terms: null, problems: [problem("invalid-request", "terms")] };
  const problems: SellListingProblem[] = [];
  const units = (amount: unknown, field: SellListingField): bigint | null => {
    if (typeof amount !== "bigint" || amount <= 0n) problems.push(problem("not-positive-units", field));
    else if (amount > U64_MAX) problems.push(problem("too-large", field));
    else return amount;
    return null;
  };
  const quantityUnits = units(given.quantityUnits, "quantity");
  const lotUnits = "lotUnits" in given ? units(given.lotUnits, "lot") : quantityUnits;
  const lotPriceUnits = units("lotPriceUnits" in given ? given.lotPriceUnits : given.priceUnits, "price");
  const unsold = quantityUnits === null ? null : quantityUnits - soldUnits;
  if (unsold !== null && unsold < 0n) problems.push(problem("below-sold", "quantity"));
  if (unsold !== null && unsold > 0n && lotUnits !== null) {
    if (lotUnits > unsold) problems.push(problem("lot-above-quantity", "lot"));
    else if (unsold % lotUnits !== 0n) problems.push(problem("quantity-not-in-lots", "quantity"));
    else if (lotPriceUnits !== null && unsold / lotUnits * lotPriceUnits > U64_MAX) problems.push(problem("too-large", "total"));
  }
  if (problems.length > 0 || quantityUnits === null || lotUnits === null || lotPriceUnits === null) return { terms: null, problems };
  return { problems, terms: kind === "fixed-price" ? { kind, quantityUnits, priceUnits: lotPriceUnits }
    : { kind: "partial-sale", quantityUnits, lotUnits, lotPriceUnits } };
}

/** A checked copy, or null. One bad listing never hides the others. */
export function listingOf(row: unknown): SellListing | null {
  const [id, seller, projectId, tokenMint, quoteMint, soldUnits, removed, expiresAt, barkFeeBps] =
    ["id", "seller", "projectId", "tokenMint", "quoteMint", "soldUnits", "removed", "expiresAt", "barkFeeBps"].map(key => ownValue(row, key));
  if (typeof id !== "string" || !/^[\x21-\x7e]{1,128}$/.test(id) || typeof projectId !== "string" || !projectId.trim() ||
      !isAddress(seller) || !isAddress(tokenMint) || !isAddress(quoteMint) || tokenMint === quoteMint ||
      typeof soldUnits !== "bigint" || soldUnits < 0n || typeof removed !== "boolean" ||
      typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt) || expiresAt < 0 ||
      (barkFeeBps !== 0 && barkFeeBps !== 0n)) return null;
  const { terms } = checkTerms(ownValue(row, "terms"), soldUnits);
  return terms && { id, seller, projectId, tokenMint, quoteMint, terms, soldUnits, removed, expiresAt, barkFeeBps };
}

/** The exact price of everything unsold. The checks above leave only whole lots, so the division has no remainder. */
function priceOf(terms: SellListingTerms, soldUnits: bigint): SellListingPrice {
  const units = terms.quantityUnits - soldUnits;
  const [lotUnits, lotPriceUnits] = terms.kind === "fixed-price" ? [terms.quantityUnits, terms.priceUnits] : [terms.lotUnits, terms.lotPriceUnits];
  const totalUnits = units / lotUnits * lotPriceUnits;
  return { units, lotUnits, lotPriceUnits, totalUnits, barkFeeBps: 0, barkFeeUnits: 0n, sellerReceivesUnits: totalUnits };
}

/** By exact price per base unit, compared without a division. Ties go by id, whatever order the host used. */
function cheapestFirst(a: AvailableSellListing, b: AvailableSellListing): number {
  const left = a.price.lotPriceUnits * b.price.lotUnits, right = b.price.lotPriceUnits * a.price.lotUnits;
  return left < right ? -1 : left > right ? 1 : compareText(a.id, b.id);
}

function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(frozen);
  return value;
}

interface Reading extends ListingRows {
  readonly now: number;
  readonly age: MarketAge;
  /** The last slot whose events this listing includes. A live event can be later than the reading. */
  readonly slotOf: (listing: SellListing) => number;
  /** The checked listing, or null when a check fails or another claims its id. */
  readonly read: (row: unknown) => SellListing | null;
}

function statusOf(listing: SellListing, now: number): SellListingStatus {
  return listing.soldUnits === listing.terms.quantityUnits ? "sold" : listing.removed ? "removed" : now >= listing.expiresAt ? "expired" : "active";
}

export class SellListingService {
  constructor(private readonly options: SellListingOptions) {
    const { network, market, snapshot, clock, freshnessLimitSeconds } = options;
    const quoteMints = Array.isArray(options.quoteMints) ? [...options.quoteMints] : [];
    if ((network !== "devnet" && network !== "localnet") || typeof snapshot !== "function" || typeof clock !== "function" ||
        typeof market?.search !== "function" || !Number.isFinite(freshnessLimitSeconds) || freshnessLimitSeconds < 0 ||
        quoteMints.length < 1 || quoteMints.length > MAX_QUOTE_MINTS ||
        !quoteMints.every((mint, i) => isAddress(mint) && quoteMints.indexOf(mint) === i))
      throw new TypeError("Invalid sell listing options");
    this.options = { network, market, snapshot, clock, freshnessLimitSeconds, quoteMints };
  }

  /** The marketplace search with the sale in each result. Results, order and ranking stay the marketplace's
   * own, so a listing never moves a project up. */
  search(query: string, sort?: MarketSort, limit?: number) {
    const found = this.options.market.search(query, sort, limit);
    const reading = this.reading();
    const byProject: Record<ProjectId, unknown[] | undefined> = Object.create(null);
    for (const hit of found.results) byProject[hit.id] = [];
    for (const row of reading?.listings ?? []) {
      const projectId = ownValue(row, "projectId");
      if (typeof projectId === "string") byProject[projectId]?.push(row);
    }
    return withSales(found, hit => this.sale(byProject[hit.id] ?? [], this.listedMint(hit), reading));
  }

  /** `MarketService.discovery` with the sale in each result. */
  discovery(sort?: MarketSort, limit?: number) { return this.search("", sort, limit); }

  /** One listing as a buyer may see it. An unavailable one says why and carries no price. */
  listing(id: string): AvailableSellListing | UnavailableSellListing {
    const reading = this.reading();
    const rows = reading?.listings.filter(row => ownValue(row, "id") === id) ?? [];
    const listing = rows.length > 0 ? reading!.read(rows[0]) : null;
    // The marketplace is asked first. Its compliance gate then covers every answer, "not found" included.
    const inMarketplace = listing !== null && this.inMarketplace(listing.projectId, listing.tokenMint);
    if (listing === null) this.options.market.search("", undefined, 1);
    const unavailable = (reason: SellListingUnavailableReason): UnavailableSellListing =>
      ({ state: "unavailable", id, reason, message: MESSAGES[reason] });
    if (reading === null) return unavailable("source-unavailable");
    if (listing === null) return unavailable(rows.length > 0 ? "unreadable" : "not-found");
    const reason = this.obstacle(listing, reading, () => inMarketplace);
    return reason === null ? this.available(listing, reading) : unavailable(reason);
  }

  /** Pass on one notice of the network's event stream. Every service over the same MarketService and network
   * sees it. The answer says what became of it, and when a new snapshot is needed. */
  observe(notice: SellListingNotice): SellListingObservation {
    const live = this.live();
    if (live === undefined) throw new TypeError("This marketplace does not take live listing events");
    return live.observe(notice, this.hostRead());
  }

  /** One seller's listings, and the only way to prepare a change to them. A trusted host passes the
   * public address of the signed-in wallet, never one from a request body. */
  forSeller(seller: string): SellerListings {
    if (!isAddress(seller)) throw new TypeError("Invalid seller identity");
    return Object.freeze({
      seller,
      listings: (query: SellerListingQuery = {}) => this.sellerPage(seller, query),
      prepare: (request: SellListingRequest) => this.prepare(seller, request),
    });
  }

  private now(): number {
    const now = this.options.clock();
    if (!Number.isFinite(now) || now < 0) throw new TypeError("Invalid marketplace clock");
    return now;
  }

  private live() { return this.options.market.liveListings?.(this.options.network); }

  /** The host's last read. Null when there is none, or when it is malformed or for another network. */
  private hostRead(): ListingRows | null {
    let snapshot: unknown;
    try { snapshot = this.options.snapshot(); } catch { return null; } // The error may hold private details.
    const slot = ownValue(snapshot, "slot"), observedAt = ownValue(snapshot, "observedAt"), listings = ownValue(snapshot, "listings");
    if (ownValue(snapshot, "network") !== this.options.network || typeof slot !== "number" || !Number.isSafeInteger(slot) || slot < 0 ||
        typeof observedAt !== "number" || !Number.isFinite(observedAt) || observedAt < 0 ||
        !Array.isArray(listings) || listings.length > MAX_SELL_LISTINGS) return null;
    return { slot, observedAt, listings };
  }

  /** The host's last read with the later events on top. Null when there is none that can be trusted. */
  private reading(): Reading | null {
    const now = this.now();
    const host = this.hostRead(), live = this.live();
    const current: LiveListingRows | null = host && (live ? live.overlay(host) : { ...host, changedAt: Object.create(null) });
    if (current === null || current.listings.length > MAX_SELL_LISTINGS) return null;
    const { slot, observedAt, listings, changedAt } = current;
    const uses: Record<string, number | undefined> = Object.create(null);
    for (const row of listings) {
      const id = ownValue(row, "id");
      if (typeof id === "string") uses[id] = (uses[id] ?? 0) + 1;
    }
    return {
      now, slot, observedAt, listings, age: marketAge(observedAt, now, this.options.freshnessLimitSeconds),
      slotOf: ({ id }) => Math.max(slot, changedAt[id] ?? 0),
      read: row => {
        const listing = listingOf(row);
        return listing !== null && uses[listing.id] === 1 ? listing : null;
      },
    };
  }

  /** The token address that a marketplace result shows, if it is on this network. */
  private listedMint(hit: ReturnType<MarketService["search"]>["results"][number]): string | null {
    return hit.address.state === "observed" && hit.address.value.chain === "solana-" + this.options.network ? hit.address.value.address : null;
  }

  private inMarketplace(projectId: ProjectId, tokenMint: string): boolean {
    return this.options.market.search(tokenMint, undefined, MAX_SEARCH_RESULTS).results
      .some(hit => hit.id === projectId && this.listedMint(hit) === tokenMint);
  }

  /** Why a buyer cannot take the listing, or null. An ended listing says so, also from an old reading. */
  private obstacle(listing: SellListing, reading: Reading, inMarketplace: () => boolean): SellListingUnavailableReason | null {
    const status = statusOf(listing, reading.now);
    if (status !== "active") return status;
    // Not a check in `listingOf`. The seller still has to find the listing, to remove it or to correct the expiry.
    if (listing.expiresAt > reading.now + MAX_SELL_LISTING_SECONDS + CLOCK_SKEW_SECONDS) return "unreadable";
    if (reading.age.freshness !== "fresh") return reading.age.freshness === "stale" ? "stale" : "freshness-unknown";
    if (!this.options.quoteMints.includes(listing.quoteMint)) return "quote-not-accepted";
    return inMarketplace() ? null : "not-in-marketplace";
  }

  private available(listing: SellListing, { slotOf, observedAt }: Reading): AvailableSellListing {
    const { id, seller, projectId, tokenMint, quoteMint, terms, soldUnits, expiresAt } = listing;
    const price = priceOf(terms, soldUnits);
    return { state: "available", id, network: this.options.network, seller, projectId, tokenMint, quoteMint, kind: terms.kind,
      minimumUnits: price.lotUnits, price, expiresAt, slot: slotOf(listing), observedAt };
  }

  private sale(rows: readonly unknown[], listedMint: string | null, reading: Reading | null): SaleAvailability {
    const unknown = (reason: NonNullable<SaleAvailability["reason"]>, unavailable: SaleAvailability["unavailable"]): SaleAvailability =>
      ({ state: "unknown", reason, message: MESSAGES[reason], available: null, offers: [], unavailable });
    if (reading === null) return unknown("source-unavailable", {});
    const unavailable: Partial<Record<SellListingUnavailableReason, number>> = {};
    const offers: AvailableSellListing[] = [];
    for (const row of rows) {
      const listing = reading.read(row);
      const reason = listing === null ? "unreadable" : this.obstacle(listing, reading, () => listing.tokenMint === listedMint);
      if (listing === null || reason !== null) unavailable[reason!] = (unavailable[reason!] ?? 0) + 1;
      else offers.push(this.available(listing, reading));
    }
    if (reading.age.freshness !== "fresh") return unknown(reading.age.freshness === "stale" ? "stale" : "freshness-unknown", unavailable);
    return { state: offers.length > 0 ? "available" : "none", reason: null, message: null, available: offers.length, unavailable,
      offers: this.options.quoteMints.flatMap(mint =>
        offers.filter(offer => offer.quoteMint === mint).sort(cheapestFirst).slice(0, MAX_SHOWN_OFFERS)) };
  }

  private sellerPage(seller: string, { status, limit = 50, after }: SellerListingQuery): SellerListingPage {
    if ((status !== undefined && !SELL_LISTING_STATUSES.includes(status)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
        (after !== undefined && typeof after !== "string")) throw new TypeError("Invalid listing query");
    const reading = this.reading();
    if (reading === null) return { state: "unavailable", reason: "source-unavailable", message: MESSAGES["source-unavailable"] };
    const counts = { active: 0, expired: 0, sold: 0, removed: 0 };
    let unreadable = 0;
    const own: SellListing[] = [];
    for (const row of reading.listings) {
      if (ownValue(row, "seller") !== seller) continue;
      const listing = reading.read(row);
      if (listing === null) { unreadable++; continue; }
      const current = statusOf(listing, reading.now);
      counts[current]++;
      if ((status === undefined || current === status) && (after === undefined || listing.id > after)) own.push(listing);
    }
    const page = own.sort((a, b) => compareText(a.id, b.id)).slice(0, limit);
    // Many listings share a token. Each token is asked about once.
    const asked: { readonly listing: SellListing; readonly answer: boolean }[] = [];
    const inMarketplace = (listing: SellListing): boolean => {
      const known = asked.find(entry => entry.listing.projectId === listing.projectId && entry.listing.tokenMint === listing.tokenMint);
      if (known) return known.answer;
      const answer = this.inMarketplace(listing.projectId, listing.tokenMint);
      asked.push({ listing, answer });
      return answer;
    };
    return {
      state: "observed", network: this.options.network, slot: reading.slot, age: reading.age, counts, unreadable,
      listings: page.map(listing => {
        const { removed: _removed, barkFeeBps: _fee, ...facts } = listing;
        const current = statusOf(listing, reading.now);
        const reason = this.obstacle(listing, reading, () => inMarketplace(listing));
        return { ...facts, status: current, slot: reading.slotOf(listing),
          price: current === "sold" || current === "removed" ? null : priceOf(listing.terms, listing.soldUnits),
          buyers: reason === null ? { available: true } : { available: false, reason, message: MESSAGES[reason] } };
      }),
      nextAfter: own.length > page.length ? page.at(-1)!.id : null,
    };
  }

  private prepare(seller: string, request: unknown): SellListingPreparation {
    const now = this.now();
    const refused = (...problems: readonly SellListingProblem[]): SellListingPreparation => ({ state: "refused", problems });
    const ready = (draft: Pick<SellListing, "projectId" | "tokenMint" | "quoteMint"> & (
      { action: "create"; listingId: null; basis: null; offer: SellListingOffer } |
      { action: "update"; listingId: string; basis: SellListingBasis; offer: SellListingOffer } |
      { action: "remove"; listingId: string; basis: SellListingBasis; offer: null; returnedUnits: bigint }
    )): SellListingPreparation => ({ state: "ready", draft: frozen({
      kind: "unsigned-sell-listing-draft", signed: false, network: this.options.network, seller, ...draft,
      preparedAt: Math.floor(now), notice: SELL_LISTING_NOTICE, notChecked: SELL_LISTING_NOT_CHECKED,
    }) });

    const action = ownValue(request, "action");
    if (action === "create") {
      const given = exactFields(request, ["action", "projectId", "tokenMint", "quoteMint", "terms", "expiresAt"]);
      if (given === null) return refused(problem("invalid-request", "request"));
      const { projectId, tokenMint, quoteMint } = given;
      const { offer, problems } = this.offer(given.terms, given.expiresAt, 0n, tokenMint, quoteMint, now);
      if (typeof projectId !== "string" || !isAddress(tokenMint) || !this.inMarketplace(projectId, tokenMint))
        return refused(problem("not-in-marketplace", "project"), ...problems);
      if (offer === null || typeof quoteMint !== "string") return refused(...problems);
      return ready({ action, listingId: null, basis: null, projectId, tokenMint, quoteMint, offer });
    }

    const change = action === "update" ? exactFields(request, ["action", "listingId", "terms", "expiresAt"]) : null;
    const given = change ?? (action === "remove" ? exactFields(request, ["action", "listingId"]) : null);
    if (given === null || typeof given.listingId !== "string") return refused(problem("invalid-request", "request"));
    const reading = this.reading();
    if (reading === null) return refused(problem("source-unavailable", "listing"));
    // Another seller's listing gets the same answer as one that does not exist.
    const row = reading.listings.find(entry => ownValue(entry, "id") === given.listingId && ownValue(entry, "seller") === seller);
    if (row === undefined) return refused(problem("not-your-listing", "listing"));
    const listing = reading.read(row);
    if (listing === null) return refused(problem("unreadable", "listing"));
    const status = statusOf(listing, reading.now);
    if (status === "sold" || status === "removed") return refused(problem(status, "listing"));
    const { id: listingId, projectId, tokenMint, quoteMint, terms, soldUnits, expiresAt } = listing;
    const basis = { slot: reading.slotOf(listing), observedAt: reading.observedAt, soldUnits };
    // A seller can always leave. A removal offers nothing, so it needs no fresh reading and no marketplace.
    if (change === null)
      return ready({ action: "remove", listingId, basis, projectId, tokenMint, quoteMint, offer: null,
        returnedUnits: terms.quantityUnits - soldUnits });

    const kind = ownValue(change.terms, "kind");
    const { offer, problems } = kind !== terms.kind && (kind === "fixed-price" || kind === "partial-sale")
      ? { offer: null, problems: [problem("kind-changed", "terms")] }
      : this.offer(change.terms, change.expiresAt, soldUnits, tokenMint, quoteMint, now);
    const found = [...problems];
    if (reading.age.freshness !== "fresh") found.unshift(problem(reading.age.freshness === "stale" ? "stale" : "freshness-unknown", "listing"));
    if (!this.inMarketplace(projectId, tokenMint)) found.unshift(problem("not-in-marketplace", "project"));
    if (isDeepStrictEqual([offer?.terms, offer?.expiresAt], [terms, expiresAt])) found.push(problem("nothing-changed", "terms"));
    if (offer === null || found.length > 0) return refused(...found);
    return ready({ action: "update", listingId, basis, projectId, tokenMint, quoteMint, offer });
  }

  /** The checked terms and expiry with their exact price, or every problem found. */
  private offer(rawTerms: unknown, expiresAt: unknown, soldUnits: bigint, tokenMint: unknown, quoteMint: unknown, now: number):
    { readonly offer: SellListingOffer | null; readonly problems: readonly SellListingProblem[] } {
    const { terms, problems: found } = checkTerms(rawTerms, soldUnits);
    const problems = [...found];
    if (terms?.quantityUnits === soldUnits) problems.push(problem("below-sold", "quantity"));
    if (typeof quoteMint !== "string" || quoteMint === tokenMint || !this.options.quoteMints.includes(quoteMint))
      problems.push(problem("quote-not-accepted", "quote"));
    const expiry = typeof expiresAt === "number" && Number.isSafeInteger(expiresAt) && expiresAt > now && expiresAt <= now + MAX_SELL_LISTING_SECONDS
      ? expiresAt : null;
    if (expiry === null) problems.push(problem("invalid-expiry", "expiry"));
    return { problems, offer: terms === null || expiry === null || problems.length > 0 ? null
      : { terms, expiresAt: expiry, price: priceOf(terms, soldUnits) } };
  }
}
