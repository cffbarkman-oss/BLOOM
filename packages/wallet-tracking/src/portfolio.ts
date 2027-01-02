import { isDeepStrictEqual } from "node:util";
import { requireReconCompliance } from "@bark/compliance";
import { isWalletAddress, WalletTrackingInputError, WalletTrackingStore } from "./store.js";
import type { TrackedWallet, TrackingChain, WalletFreshnessLevel } from "./types.js";

type Unknown = "unknown";

interface ObservationMetadata {
  readonly synthetic: true;
  readonly chain: TrackingChain;
  readonly mint: string;
  /** Source identifier, not a price oracle or an executable quote. */
  readonly source: string;
  /** Source fact timestamp in integer Unix seconds (not ingestion time). */
  readonly observedAt: number;
}
interface HoldingObservationMetadata extends ObservationMetadata {
  readonly address: string;
  readonly decimals: number | Unknown;
}

/** The host-observed aggregate balance for an address and mint, never a
 * ledger account or funding proof. "unknown" is an explicit unavailable fact. */
export interface PortfolioBalanceObservation extends HoldingObservationMetadata {
  readonly amountBaseUnits: bigint | Unknown;
}

/** Host-observed net movement over (from, observedAt]. A movement is not
 * a balance. Only an expressly complete interval adjoining a known anchor
 * can extend its observed amount; gaps and partial movement remain unknown. */
export interface PortfolioTransferObservation extends HoldingObservationMetadata {
  readonly from: number;
  readonly deltaBaseUnits: bigint;
  readonly complete: boolean;
}

type PortfolioPriceMark =
  | { readonly decimals: number; readonly numerator: bigint; readonly denominator: bigint }
  | { readonly decimals: number | Unknown; readonly numerator: Unknown; readonly denominator: Unknown };

/** An exact quote-base-units per whole token ratio, observed in one explicitly
 * declared denomination. A closed candle with no mark is explicitly unknown. */
export type PortfolioPriceObservation = ObservationMetadata & PortfolioPriceMark & {
  readonly quoteMint: string;
  readonly quoteDecimals: number;
  readonly candleClosed?: true;
};

/** A host-only reference to an accepted closed-candle observation. */
export interface PortfolioCandleClose {
  readonly synthetic: true;
  readonly chain: TrackingChain;
  readonly mint: string;
  readonly source: string;
  readonly quoteMint: string;
  readonly quoteDecimals: number;
  readonly closedAt: number;
}

export interface PortfolioPrice {
  readonly synthetic: true;
  readonly indicative: true;
  readonly source: string;
  readonly observedAt: number;
  readonly stale: boolean;
  readonly numerator: string;
  readonly denominator: string;
}
export interface PortfolioHolding {
  readonly synthetic: true;
  readonly indicative: true;
  readonly mint: string;
  readonly decimals: number | Unknown;
  readonly amountBaseUnits: string | Unknown;
  readonly observedAt: number;
  readonly source: string;
  readonly price: PortfolioPrice | Unknown;
  /** Truncated down to whole quote base units; never spendable value. Unknown unless both
   * the amount and the price are known and within the store's age limit. */
  readonly valueBaseUnits: string | Unknown;
}
export interface PortfolioSnapshot {
  readonly synthetic: true;
  readonly indicative: true;
  readonly trackingId: string;
  readonly address: string;
  readonly chain: TrackingChain;
  readonly asOf: number;
  /** Observed amounts can be incomplete even when all listed mints are priced. */
  readonly coverage: "partial" | Unknown;
  readonly holdings: readonly PortfolioHolding[];
  readonly quoteMint: string;
  readonly quoteDecimals: number;
  /** Sum of included, individually truncated, fresh observed valuations only.
   * No qualifying holding means unknown, not a zero-valued portfolio. */
  readonly totalValueBaseUnits: string | Unknown;
  /** Holdings without a value, so the total leaves them out. */
  readonly excludedCount: number;
}

/** Every reason why a portfolio is not current, with the level it gives. The first reason in this
 * order that applies decides the level: missing or withheld facts outrank old ones. */
export const PORTFOLIO_FRESHNESS_REASONS = Object.freeze({
  /** No holding was observed, which is not an empty portfolio. */
  "coverage-unknown": "unknown",
  /** Observations of one time contradict each other, so the fact they state is withheld. */
  "conflicting-observations": "partial",
  /** The tracking store withholds a contradicted record that names this wallet. */
  "conflicting-activity": "partial",
  "amount-unknown": "partial",
  "price-unknown": "partial",
  /** An amount or a price is older than the age limit. */
  "stale-amount": "stale",
  "stale-price": "stale",
} as const satisfies Record<string, WalletFreshnessLevel>);
export type PortfolioFreshnessReason = keyof typeof PORTFOLIO_FRESHNESS_REASONS;

export interface PortfolioFreshness {
  /** "current" when there is no reason against it. The coverage stays partial even then. */
  readonly level: WalletFreshnessLevel;
  /** In PORTFOLIO_FRESHNESS_REASONS order. */
  readonly reasons: readonly PortfolioFreshnessReason[];
  readonly asOf: number;
  /** A fact of exactly this age is still fresh. */
  readonly maxAgeSeconds: number;
}

/** One fact that the view withholds, because observations of it contradict each other. It
 * names neither claim. */
export interface PortfolioConflict {
  readonly synthetic: true;
  readonly mint: string;
  readonly fact: "amount" | "decimals" | "price";
}

/** The live view. Recorded closes keep the plain snapshot, in which a withheld fact is unknown. */
export interface PortfolioView extends PortfolioSnapshot {
  readonly freshness: PortfolioFreshness;
  /** By mint, then amount, decimals, price. */
  readonly conflicts: readonly PortfolioConflict[];
}
export interface PortfolioStoreOptions {
  readonly tracking: WalletTrackingStore;
  readonly quoteMint: string;
  readonly quoteDecimals: number;
  readonly staleSeconds: number;
  readonly maxEntries?: number;
}

type PositionObservation =
  | (PortfolioBalanceObservation & { readonly kind: "balance" })
  | (PortfolioTransferObservation & { readonly kind: "transfer" });

const MAX_TIME = 253402041599;
const MAX_MAGNITUDE = 10n ** 128n - 1n;
const MAX_PRICE_NUMERATOR = 10n ** 384n - 1n;
const MAX_POSITIONS = 200;
const MAX_HISTORY_PER_TRACKING = 200;
const MAX_ENTRIES = 100000;
const MAX_SNAPSHOTS = 5000;
const labels = { synthetic: true, indicative: true } as const;
const FRESHNESS_REASONS = Object.keys(PORTFOLIO_FRESHNESS_REASONS) as readonly PortfolioFreshnessReason[];

function fail(message: string): never {
  throw new WalletTrackingInputError("bad_request", message);
}
function capacity(): never {
  throw new WalletTrackingInputError("conflict", "Synthetic portfolio capacity reached");
}
function validTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_TIME;
}
function precision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 255;
}
function sourceId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(value) &&
    !/[\s\u0000-\u001f]/u.test(value);
}
function principal(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value) ||
      /[\s\u0000-\u001f]/u.test(value)) fail("Invalid portfolio principal");
}
function magnitude(value: unknown, min = 0n, max = MAX_MAGNITUDE): value is bigint {
  return typeof value === "bigint" && value >= min && value <= max;
}
function plain(value: unknown): boolean {
  return value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
}
/** The first place in an ordered history whose time is at or after `time`.
 * Times are whole seconds. Search for `time + 1` to go past `time`. */
function lowerBound(history: readonly { readonly observedAt: number }[], time: number): number {
  let low = 0;
  let high = history.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (history[middle]!.observedAt < time) low = middle + 1;
    else high = middle;
  }
  return low;
}
function allowedKeys(value: object, allowed: readonly string[]): boolean {
  return Reflect.ownKeys(value).every(key => typeof key === "string" && allowed.includes(key));
}
/** Where a contested time belongs: a wallet's position in one mint, or a mint's price. */
function positionKey(address: string, mint: string): string {
  return address + ":" + mint;
}
/** What an observation claims at its time. The source is not part of the claim, so
 * two sources that agree are never a contradiction. */
function claimOf(observation: PositionObservation | PortfolioPriceObservation): readonly unknown[] {
  if (!("kind" in observation)) return [observation.decimals, observation.numerator, observation.denominator];
  return observation.kind === "balance" ? [observation.kind, observation.amountBaseUnits]
    : [observation.kind, observation.from, observation.deltaBaseUnits, observation.complete];
}

/** How far one snapshot can be relied on, judged from the snapshot alone. It also reads a recorded
 * close. The age limit is the store's own `staleSeconds`; `withheld` adds what the snapshot
 * cannot show, and the store's view passes it. */
export function portfolioFreshness(snapshot: PortfolioSnapshot, maxAgeSeconds: number,
  withheld: { readonly observations?: boolean; readonly activity?: boolean } = {}): PortfolioFreshness {
  if (!validTime(maxAgeSeconds)) fail("Invalid portfolio age limit");
  const { asOf, holdings } = snapshot;
  const held: Partial<Record<PortfolioFreshnessReason, boolean>> = {
    "coverage-unknown": snapshot.coverage === "unknown",
    "conflicting-observations": withheld.observations === true,
    "conflicting-activity": withheld.activity === true,
    "amount-unknown": holdings.some(holding => holding.amountBaseUnits === "unknown"),
    "price-unknown": holdings.some(holding => holding.price === "unknown"),
    "stale-amount": holdings.some(holding => asOf - holding.observedAt > maxAgeSeconds),
    "stale-price": holdings.some(({ price }) => price !== "unknown" && asOf - price.observedAt > maxAgeSeconds),
  };
  const reasons = Object.freeze(FRESHNESS_REASONS.filter(reason => held[reason] === true));
  return Object.freeze({ level: reasons[0] === undefined ? "current" : PORTFOLIO_FRESHNESS_REASONS[reasons[0]],
    reasons, asOf, maxAgeSeconds });
}
const observationKeys = ["synthetic", "chain", "mint", "source", "observedAt"] as const;
const positionKeys = [...observationKeys, "address", "decimals"] as const;
const priceKeys = [...observationKeys, "decimals", "numerator", "denominator", "quoteMint", "quoteDecimals", "candleClosed"] as const;
const closeKeys = ["synthetic", "chain", "mint", "source", "quoteMint", "quoteDecimals", "closedAt"] as const;

/** TODO(frontier: F14): Q05/Q14 approved scope and consent for privately
 * linked real wallet observations remain absent. Q08 durable retention and
 * replay require independent qualification. This bounded process-local model
 * is synthetic and reporting-only; it cannot establish funds or availability. */
export class PortfolioStore {
  readonly tracking: WalletTrackingStore;
  readonly #quoteMint: string;
  readonly #quoteDecimals: number;
  readonly #staleSeconds: number;
  readonly #maxEntries: number;
  readonly #maxSnapshots: number;
  readonly #positions = new Map<string, Map<string, readonly PositionObservation[]>>();
  readonly #prices = new Map<string, readonly PortfolioPriceObservation[]>();
  readonly #histories = new Map<string, Map<string, readonly PortfolioSnapshot[]>>();
  readonly #tombstones = new Set<string>();
  /** Times with contradictory claims, by position or mint. Each one is the time of a stored
   * observation, so the observation limit bounds them too. */
  readonly #contested = new Map<string, Set<number>>();
  /** The latest refused observation of another precision, by position. */
  readonly #contestedDecimals = new Map<string, number>();
  #observations = 0;
  #snapshotCount = 0;

  constructor(options: PortfolioStoreOptions) {
    requireReconCompliance("privacy");
    if (!options || !(options.tracking instanceof WalletTrackingStore) || !options.tracking.enabled ||
        !isWalletAddress(options.quoteMint) || !precision(options.quoteDecimals) ||
        !Number.isSafeInteger(options.staleSeconds) || options.staleSeconds < 1 || options.staleSeconds > MAX_TIME ||
        !Number.isSafeInteger(options.maxEntries ?? MAX_ENTRIES) ||
        (options.maxEntries ?? MAX_ENTRIES) < 1 || (options.maxEntries ?? MAX_ENTRIES) > MAX_ENTRIES) {
      fail("Invalid synthetic portfolio configuration");
    }
    this.tracking = options.tracking;
    this.#quoteMint = options.quoteMint;
    this.#quoteDecimals = options.quoteDecimals;
    this.#staleSeconds = options.staleSeconds;
    this.#maxEntries = options.maxEntries ?? MAX_ENTRIES;
    this.#maxSnapshots = Math.min(this.#maxEntries, MAX_SNAPSHOTS);
    this.tracking.onRemove((userId, trackingId) => {
      requireReconCompliance("privacy");
      const owned = this.#histories.get(userId);
      const snapshots = owned?.get(trackingId);
      if (!owned || !snapshots) return;
      this.#snapshotCount -= snapshots.length;
      owned.delete(trackingId);
      if (owned.size === 0) this.#histories.delete(userId);
    });
  }

  #metadata(observation: ObservationMetadata): void {
    if (!plain(observation) || observation.synthetic !== true || observation.chain !== this.tracking.chain ||
        !isWalletAddress(observation.mint) || !sourceId(observation.source) || !validTime(observation.observedAt))
      fail("Invalid synthetic portfolio observation");
  }
  #positionMetadata(observation: HoldingObservationMetadata): void {
    this.#metadata(observation);
    if (!isWalletAddress(observation.address) || (observation.decimals !== "unknown" && !precision(observation.decimals)))
      fail("Invalid synthetic portfolio position");
  }

  /** Commit only accepted, non-contradictory facts. Same timestamps cannot
   * be resolved by arrival order, lexical source order or hidden tie-breaks.
   * Returns false for an exact repeat and throws before any stored fact changes.
   * A refused contradiction still marks that time as contested. The first claim to
   * arrive need not be the true one, so a snapshot shows neither until a later fact.
   * Histories stay in time order and never leave this class.
   * Adding in place is therefore safe. */
  #insert<T extends PositionObservation | PortfolioPriceObservation>(key: string, history: readonly T[],
    observation: T): boolean {
    const place = lowerBound(history, observation.observedAt);
    const existing = history[place];
    if (existing?.observedAt === observation.observedAt) {
      if (isDeepStrictEqual(existing, observation)) return false;
      this.#contest(key, history, observation);
      fail("Conflicting synthetic portfolio observation");
    }
    if (this.#observations >= this.#maxEntries) capacity();
    // The only writer: everywhere else a history is read-only.
    const writable = history as T[];
    if (place === history.length) writable.push(Object.freeze(observation));
    else writable.splice(place, 0, Object.freeze(observation));
    return true;
  }

  /** Mark the time of a refused observation when a stored one claims something else for it. */
  #contest(key: string, history: readonly (PositionObservation | PortfolioPriceObservation)[],
    refused: PositionObservation | PortfolioPriceObservation): void {
    const stored = history[lowerBound(history, refused.observedAt)];
    if (stored?.observedAt !== refused.observedAt || isDeepStrictEqual(claimOf(stored), claimOf(refused))) return;
    this.#contested.set(key, (this.#contested.get(key) ?? new Set<number>()).add(refused.observedAt));
  }

  #position(observation: PositionObservation): void {
    const positions = this.#positions.get(observation.address) ?? new Map<string, readonly PositionObservation[]>();
    const history = positions.get(observation.mint) ?? [];
    const key = positionKey(observation.address, observation.mint);
    if (!positions.has(observation.mint) && positions.size >= MAX_POSITIONS) capacity();
    if (observation.decimals !== "unknown") {
      // Stored known precisions all agree, so the first one speaks for the rest.
      const known = history.find(entry => entry.decimals !== "unknown");
      if (known && known.decimals !== observation.decimals) {
        this.#contest(key, history, observation);
        this.#contestedDecimals.set(key, Math.max(observation.observedAt, this.#contestedDecimals.get(key) ?? 0));
        fail("Conflicting portfolio mint precision");
      }
    }
    if (!this.#insert(key, history, observation)) return;
    positions.set(observation.mint, history);
    this.#positions.set(observation.address, positions);
    this.#observations++;
  }

  observeBalance(observation: PortfolioBalanceObservation): void {
    requireReconCompliance("privacy");
    this.#positionMetadata(observation);
    if (!allowedKeys(observation, [...positionKeys, "amountBaseUnits"]) ||
        (observation.amountBaseUnits !== "unknown" && !magnitude(observation.amountBaseUnits)))
      fail("Invalid synthetic balance observation");
    this.#position({ synthetic: true, chain: observation.chain, address: observation.address, mint: observation.mint,
      source: observation.source, observedAt: observation.observedAt, decimals: observation.decimals,
      amountBaseUnits: observation.amountBaseUnits, kind: "balance" });
  }

  observeTransfer(observation: PortfolioTransferObservation): void {
    requireReconCompliance("privacy");
    this.#positionMetadata(observation);
    if (!allowedKeys(observation, [...positionKeys, "from", "deltaBaseUnits", "complete"]) ||
        !validTime(observation.from) || observation.from >= observation.observedAt ||
        !magnitude(observation.deltaBaseUnits, -MAX_MAGNITUDE) || typeof observation.complete !== "boolean")
      fail("Invalid synthetic transfer observation");
    this.#position({ synthetic: true, chain: observation.chain, address: observation.address, mint: observation.mint,
      source: observation.source, observedAt: observation.observedAt, decimals: observation.decimals,
      from: observation.from, deltaBaseUnits: observation.deltaBaseUnits, complete: observation.complete, kind: "transfer" });
  }

  observePrice(observation: PortfolioPriceObservation): void {
    requireReconCompliance("privacy");
    this.#metadata(observation);
    if (!allowedKeys(observation, priceKeys) || observation.quoteMint !== this.#quoteMint ||
        observation.quoteDecimals !== this.#quoteDecimals ||
        (observation.candleClosed !== undefined && observation.candleClosed !== true) ||
        (observation.decimals !== "unknown" && !precision(observation.decimals))) fail("Invalid synthetic price denomination");
    const meta = { synthetic: true as const, chain: observation.chain, mint: observation.mint, source: observation.source,
      observedAt: observation.observedAt, quoteMint: observation.quoteMint, quoteDecimals: observation.quoteDecimals,
      ...(observation.candleClosed === true ? { candleClosed: true as const } : {}) };
    let normalized: PortfolioPriceObservation;
    if (observation.numerator === "unknown" && observation.denominator === "unknown") {
      normalized = { ...meta, decimals: observation.decimals, numerator: "unknown", denominator: "unknown" };
    } else {
      if (!precision(observation.decimals) || !magnitude(observation.numerator, 1n, MAX_PRICE_NUMERATOR) ||
          !magnitude(observation.denominator, 1n)) fail("Invalid synthetic price ratio");
      normalized = { ...meta, decimals: observation.decimals, numerator: observation.numerator, denominator: observation.denominator };
    }
    const marks = this.#prices.get(observation.mint) ?? [];
    if (!this.#insert(observation.mint, marks, normalized)) return;
    this.#prices.set(observation.mint, marks);
    this.#observations++;
  }

  #membership(userId: string, trackingId: string): TrackedWallet | null {
    principal(userId);
    if (this.#tombstones.has(userId)) return null;
    return this.tracking.get(userId, trackingId);
  }

  #snapshot(tracked: TrackedWallet, now: number): Pick<PortfolioView, "conflicts"> & { readonly snapshot: PortfolioSnapshot } {
    const conflicts: PortfolioConflict[] = [];
    const holdings: PortfolioHolding[] = [];
    let total = 0n;
    let included = 0;
    for (const [mint, entries] of this.#positions.get(tracked.address) ?? []) {
      const end = lowerBound(entries, now + 1);
      const latest = entries[end - 1];
      if (!latest) continue;
      // A balance replaces everything before it. Start from the newest one.
      let start = end - 1;
      while (start > 0 && entries[start]!.kind !== "balance") start--;
      const anchor = entries[start]!;
      let amount: bigint | Unknown = anchor.kind === "balance" ? anchor.amountBaseUnits : "unknown";
      const key = positionKey(tracked.address, mint);
      const contested = this.#contested.get(key);
      if (contested !== undefined && [...contested].some(time => time >= anchor.observedAt && time <= now)) {
        amount = "unknown";
        conflicts.push({ synthetic: true, mint, fact: "amount" });
      }
      // A precision is timeless, so any refused one counts until a later observation states it again.
      const decimals = (this.#contestedDecimals.get(key) ?? -1) >= latest.observedAt ? "unknown" : latest.decimals;
      if (decimals !== latest.decimals) conflicts.push({ synthetic: true, mint, fact: "decimals" });
      // Only transfers follow. Once one breaks the chain, the amount stays unknown.
      for (let next = start + 1; next < end && amount !== "unknown"; next++) {
        const entry = entries[next]!;
        if (entry.kind === "transfer" && entry.complete && entry.from === entries[next - 1]!.observedAt) {
          const extended: bigint = amount + entry.deltaBaseUnits;
          amount = magnitude(extended) ? extended : "unknown";
        } else {
          amount = "unknown";
        }
      }
      // Missing precision or an unavailable/contradictory mark is unknown;
      // an explicit unknown later mark prevents silent carry-forward.
      let price: PortfolioPrice | Unknown = "unknown";
      let valueBaseUnits: string | Unknown = "unknown";
      const marks = this.#prices.get(mint) ?? [];
      const mark = marks[lowerBound(marks, now + 1) - 1];
      const priceContested = mark !== undefined && this.#contested.get(mint)?.has(mark.observedAt) === true;
      if (priceContested) conflicts.push({ synthetic: true, mint, fact: "price" });
      if (mark && !priceContested && decimals !== "unknown" && mark.decimals === decimals &&
          mark.numerator !== "unknown") {
        const stale = now - mark.observedAt > this.#staleSeconds;
        price = Object.freeze({ ...labels, source: mark.source, observedAt: mark.observedAt,
          stale, numerator: mark.numerator.toString(), denominator: mark.denominator.toString() });
        // A fresh price does not make an old amount current. This is the limit that gives "stale-amount".
        if (!stale && now - latest.observedAt <= this.#staleSeconds && amount !== "unknown") {
          const value = amount * mark.numerator / (mark.denominator * 10n ** BigInt(decimals));
          valueBaseUnits = value.toString();
          total += value;
          included++;
        }
      }
      holdings.push(Object.freeze({ ...labels, mint, decimals,
        amountBaseUnits: amount === "unknown" ? amount : amount.toString(), observedAt: latest.observedAt,
        source: latest.source, price, valueBaseUnits }));
    }
    holdings.sort((a, b) => a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0);
    // A stable sort, so one mint keeps the order in which its facts were read above.
    conflicts.sort((a, b) => a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0);
    const snapshot: PortfolioSnapshot = Object.freeze({ ...labels, trackingId: tracked.id, address: tracked.address,
      chain: this.tracking.chain,
      asOf: now, coverage: holdings.length === 0 ? "unknown" : "partial", holdings: Object.freeze(holdings),
      quoteMint: this.#quoteMint, quoteDecimals: this.#quoteDecimals,
      totalValueBaseUnits: included === 0 ? "unknown" : total.toString(), excludedCount: holdings.length - included });
    return { snapshot, conflicts: Object.freeze(conflicts.map(conflict => Object.freeze(conflict))) };
  }

  /** The current snapshot with its freshness and the facts it withholds. A contradiction, here
   * or in the tracking store, always lowers the level, so such a portfolio never reads as current. */
  view(userId: string, trackingId: string, now: number): PortfolioView | null {
    requireReconCompliance("privacy");
    const tracked = this.#membership(userId, trackingId);
    if (!tracked) return null;
    if (!validTime(now)) fail("Invalid portfolio timestamp");
    const { snapshot, conflicts } = this.#snapshot(tracked, now);
    const activity = this.tracking.activity(userId, trackingId, { limit: 1 });
    return Object.freeze({ ...snapshot, conflicts, freshness: portfolioFreshness(snapshot, this.#staleSeconds,
      { observations: conflicts.length > 0, activity: activity === null || activity.conflicts.length > 0 }) });
  }

  /** Record exactly once per accepted candle close, after the host stages
   * relevant closed-candle observations. No future facts, still-open buckets,
   * unbound source close, or pre-membership history is accepted.
   * Once a history is full, each new close replaces the oldest and takes no
   * extra global slot. Repeating a retained close returns its snapshot; a
   * close already dropped is refused as out of order. */
  recordClose(userId: string, trackingId: string, close: PortfolioCandleClose): PortfolioSnapshot | null {
    requireReconCompliance("privacy");
    const tracked = this.#membership(userId, trackingId);
    if (!tracked) return null;
    if (!plain(close) || !allowedKeys(close, closeKeys) || close.synthetic !== true ||
        close.chain !== this.tracking.chain || close.quoteMint !== this.#quoteMint ||
        close.quoteDecimals !== this.#quoteDecimals || !isWalletAddress(close.mint) || !sourceId(close.source) ||
        !validTime(close.closedAt) || close.closedAt <= tracked.createdAt)
      fail("Unbound synthetic portfolio candle close");
    const marks = this.#prices.get(close.mint) ?? [];
    const mark = marks[lowerBound(marks, close.closedAt)];
    if (mark?.observedAt !== close.closedAt || mark.candleClosed !== true || mark.source !== close.source)
      fail("Unbound synthetic portfolio candle close");
    const owned = this.#histories.get(userId) ?? new Map<string, readonly PortfolioSnapshot[]>();
    const old = owned.get(trackingId) ?? [];
    const existing = old.find(snapshot => snapshot.asOf === close.closedAt);
    if (existing) return existing;
    if (old.length && close.closedAt < old[old.length - 1]!.asOf) fail("Out-of-order portfolio candle close");
    const full = old.length >= MAX_HISTORY_PER_TRACKING;
    if (!full && this.#snapshotCount >= this.#maxSnapshots) capacity();
    const next = this.#snapshot(tracked, close.closedAt).snapshot;
    owned.set(trackingId, Object.freeze([...(full ? old.slice(1) : old), next]));
    this.#histories.set(userId, owned);
    if (!full) this.#snapshotCount++;
    return next;
  }

  history(userId: string, trackingId: string): readonly PortfolioSnapshot[] | null {
    requireReconCompliance("privacy");
    const tracked = this.#membership(userId, trackingId);
    if (!tracked) return null;
    return this.#histories.get(userId)?.get(tracked.id) ?? Object.freeze([]);
  }

  /** Subject-only export enumeration. The shared public observations and
   * other subjects' generations are never enumerated by this operation. */
  privacyTrackingIds(userId: string): readonly string[] {
    requireReconCompliance("privacy");
    principal(userId);
    if (this.#tombstones.has(userId)) return Object.freeze([]);
    return Object.freeze([...(this.#histories.get(userId)?.keys() ?? [])]
      .filter(trackingId => this.tracking.get(userId, trackingId) !== null).sort());
  }

  tombstoneSubject(userId: string): void {
    requireReconCompliance("privacy");
    principal(userId);
    if (this.#tombstones.has(userId)) return;
    if (this.#tombstones.size >= this.#maxEntries) capacity();
    this.#tombstones.add(userId);
  }

  purgeSubject(userId: string): void {
    requireReconCompliance("privacy");
    principal(userId);
    if (!this.#tombstones.has(userId)) fail("Portfolio purge requires tombstone");
    for (const snapshots of this.#histories.get(userId)?.values() ?? []) this.#snapshotCount -= snapshots.length;
    this.#histories.delete(userId);
    // Retain the bounded tombstone; old observations and retries cannot
    // reconstruct private snapshot history or revive a read for this subject.
  }
}
