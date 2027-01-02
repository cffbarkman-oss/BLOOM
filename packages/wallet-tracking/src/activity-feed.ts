import { createHash } from "node:crypto";
import { decodeCursor, encodeCursor } from "@bark/api";
import { assertFixtureEvent, prepareReplay, projectEvents, type EventSource, type FixtureEvent } from "@bark/projection";
import { conflictingCopies, isWalletAddress, WalletTrackingInputError, WalletTrackingStore } from "./store.js";
import type { TrackedWallet, TrackingChain, TrackingPageOptions, WalletActivity, WalletActivityConflict, WalletActivityPage,
  WalletFreshnessLevel } from "./types.js";

type Unknown = "unknown";

/** Source-recorded trade direction. Absent, unbound, unsupported or
 * undecodable evidence is unknown; it is never inferred from sizes or prices. */
export type WalletFeedSide = "buy" | "sell" | Unknown;

/** One finalized trade the tracking store attributes to a wallet on the
 * caller's own private list. An observation only: no signal, ranking,
 * recommendation, quantity, value or executable intent. */
export interface WalletActivityFeedItem {
  readonly synthetic: true;
  /** The tracking store's occurrence identifier; unique within one feed. */
  readonly id: string;
  /** The caller's own current tracking generation, never another user's. */
  readonly trackingId: string;
  readonly address: string;
  readonly side: WalletFeedSide;
  readonly projectId: string;
  /** Traded mint of the bound source event; unknown when unbound. */
  readonly mint: string | Unknown;
  /** Source block time, never feed read time. */
  readonly blockTime: number;
  readonly provenance: WalletActivity["provenance"];
  readonly coverage: "observed";
}

/** The reader's clock and age limit, both in integer seconds. */
export interface WalletFeedClock {
  readonly asOf: number;
  /** A newest trade of exactly this age is still fresh. */
  readonly maxAgeSeconds: number;
}
export interface WalletActivityFeedOptions extends TrackingPageOptions {
  /** Without a clock the feed cannot be called stale or current. */
  readonly freshness?: WalletFeedClock;
}

/** Observed trades against a clock. "future" wins over the others, since two clocks that disagree
 * cannot date anything. "unknown" means that no trade was observed. */
export type WalletFeedFreshness = "fresh" | "stale" | "future" | "unknown";

/** Every reason why a feed is not current, with the level it gives. The first reason in this
 * order that applies decides the level: withheld data outranks an old or missing clock. */
export const WALLET_FEED_FRESHNESS_REASONS = Object.freeze({
  /** The store reports no observation window. */
  "coverage-unknown": "unknown",
  /** A record that names a wallet on the list is contradicted and withheld. */
  "conflicting-activity": "partial",
  /** Slots inside the window were not observed. */
  "slot-gaps": "partial",
  /** No trade is listed, which is not evidence of inactivity. */
  "no-observed-trade": "unknown",
  "clock-missing": "unknown",
  /** The newest trade of some wallet is stamped, or was first observed, after `asOf`. */
  "future-trade": "unknown",
  "stale-feed": "stale",
} as const satisfies Record<string, WalletFreshnessLevel>);
export type WalletFeedFreshnessReason = keyof typeof WALLET_FEED_FRESHNESS_REASONS;

/** The whole feed against the clock, so every page of one snapshot carries the same report. */
export interface WalletFeedFreshnessReport {
  /** "current" when there is no reason against it. The window stays partial even then. */
  readonly level: WalletFreshnessLevel;
  /** In WALLET_FEED_FRESHNESS_REASONS order. */
  readonly reasons: readonly WalletFeedFreshnessReason[];
  readonly asOf: number | null;
  readonly maxAgeSeconds: number | null;
  /** Latest block time among each wallet's highest-slot trade. */
  readonly newestTradeAt: number | null;
  /** `asOf - newestTradeAt`, so negative for a trade stamped after `asOf`. */
  readonly ageSeconds: number | null;
}

/** A withheld trade of a wallet on the caller's own list. */
export interface WalletActivityFeedConflict extends WalletActivityConflict {
  readonly trackingId: string;
  readonly address: string;
}

/** Store coverage is carried unchanged: a partial window with unknown gaps
 * and unknown attribution. An empty feed is never proof of inactivity. */
export interface WalletActivityFeedPage
  extends Pick<WalletActivityPage, "coverage" | "window" | "gaps" | "gapsTruncated" | "attributionCoverage"> {
  readonly synthetic: true;
  readonly items: readonly WalletActivityFeedItem[];
  readonly nextCursor?: string;
  readonly freshness: WalletFeedFreshnessReport;
  /** Trades that no page lists because their records are contradicted, in event identifier order.
   * The same on every page. */
  readonly conflicts: readonly WalletActivityFeedConflict[];
  readonly conflictsTruncated: boolean;
}

/** What one source event states about its trade. The marketplace view shares it. The package does not export it. */
export interface TradeEvidence {
  readonly event: FixtureEvent;
  readonly side: WalletFeedSide;
  readonly trader: string | undefined;
  /** Exact token amount in base units. The feed never shows it. */
  readonly baseSize: bigint;
  readonly quoteSize: bigint;
  /** Undefined when the event does not name it. It is not taken for SOL then. */
  readonly quoteMint: string | undefined;
}

/** A trade the store attributes to one wallet on the caller's list. */
interface Observed {
  readonly trackingId: string;
  readonly activity: WalletActivity;
}

/** One tracked wallet's place in the merge. It holds a single store page at
 * most; `at` names the wallet's next trade in that page, and `next` is the
 * store's own cursor for the page after it. */
interface WalletLane {
  readonly trackingId: string;
  readonly address: string;
  page: readonly WalletActivity[];
  at: number;
  next: string | undefined;
}

const MAX_PAGE = 200;
const DEFAULT_PAGE = 50;
/** The tracking store's own maximum snapshot size. */
const MAX_SOURCE_EVENTS = 100000;
const MAX_TIME = 253402041599;
const FRESHNESS_REASONS = Object.keys(WALLET_FEED_FRESHNESS_REASONS) as readonly WalletFeedFreshnessReason[];

function fail(code: WalletTrackingInputError["code"], message: string): never {
  throw new WalletTrackingInputError(code, message);
}
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function plainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
export function seconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_TIME;
}

/** A clock that cannot be read is refused, never taken as a missing one. */
function feedClock(value: unknown): WalletFeedClock | null {
  if (value === undefined) return null;
  if (!plainObject(value) || !Reflect.ownKeys(value).every(key => key === "asOf" || key === "maxAgeSeconds")) {
    fail("bad_request", "Invalid wallet activity feed clock");
  }
  const { asOf, maxAgeSeconds } = value;
  if (!seconds(asOf) || !seconds(maxAgeSeconds)) fail("bad_request", "Invalid wallet activity feed clock");
  return { asOf, maxAgeSeconds };
}
export function pageRequest(options: WalletActivityFeedOptions): {
  readonly limit: number; readonly cursor: string | undefined; readonly clock: WalletFeedClock | null;
} {
  if (!plainObject(options as unknown) ||
      !Reflect.ownKeys(options).every(key => key === "limit" || key === "cursor" || key === "freshness")) {
    // No user, address or visibility selector: the host binds the principal.
    fail("bad_request", "Invalid wallet activity feed request");
  }
  const limit = options.limit ?? DEFAULT_PAGE;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE) fail("bad_request", "Invalid page limit");
  if (options.cursor !== undefined && typeof options.cursor !== "string") {
    fail("invalid_cursor", "Invalid or unavailable cursor");
  }
  return { limit, cursor: options.cursor, clock: feedClock(options.freshness) };
}

/** One trade is dated by its block. A first observation after `asOf` still makes it a future
 * trade, because one of the two clocks is wrong. */
export function walletTradeFreshness(trade: { readonly blockTime: number; readonly provenance: { readonly observedAt: string } },
  { asOf, maxAgeSeconds }: WalletFeedClock): Exclude<WalletFeedFreshness, "unknown"> {
  if (trade.blockTime > asOf || Math.floor(Date.parse(trade.provenance.observedAt) / 1000) > asOf) return "future";
  return asOf - trade.blockTime > maxAgeSeconds ? "stale" : "fresh";
}
/** Several trades together: a single future trade spoils the clock, and one fresh trade is enough. */
export function walletTradesFreshness(trades: readonly Pick<WalletActivity, "blockTime" | "provenance">[],
  clock: WalletFeedClock): WalletFeedFreshness {
  const ages = trades.map(trade => walletTradeFreshness(trade, clock));
  return ages.includes("future") ? "future" : ages.includes("fresh") ? "fresh" : ages.length > 0 ? "stale" : "unknown";
}

function feedFreshness(newest: readonly WalletActivity[], clock: WalletFeedClock | null,
  known: Partial<Record<WalletFeedFreshnessReason, boolean>>): WalletFeedFreshnessReport {
  const age = clock === null ? "unknown" : walletTradesFreshness(newest, clock);
  const held: Partial<Record<WalletFeedFreshnessReason, boolean>> = {
    ...known, "no-observed-trade": newest.length === 0, "clock-missing": clock === null,
    "future-trade": age === "future", "stale-feed": age === "stale",
  };
  const reasons = Object.freeze(FRESHNESS_REASONS.filter(reason => held[reason] === true));
  const newestTradeAt = newest.reduce<number | null>((at, { blockTime }) => at === null || blockTime > at ? blockTime : at, null);
  return Object.freeze({
    level: reasons[0] === undefined ? "current" : WALLET_FEED_FRESHNESS_REASONS[reasons[0]], reasons,
    asOf: clock?.asOf ?? null, maxAgeSeconds: clock?.maxAgeSeconds ?? null, newestTradeAt,
    ageSeconds: clock === null || newestTradeAt === null ? null : clock.asOf - newestTradeAt,
  });
}

/** Every current generation on the caller's own list, through the store's
 * owner-scoped listing. There is no reverse lookup from an address. */
function ownWallets(tracking: WalletTrackingStore, userId: string): readonly TrackedWallet[] {
  return tracking.owned(userId);
}

/** Project one admitted event alone, as the store does for attribution, so
 * a malformed neighbour cannot change it. Failure is unknown evidence. */
function tradeEvidence(event: FixtureEvent): TradeEvidence | null {
  try {
    for (const project of projectEvents({ synthetic: true, read: () => [event] }).projects.values()) {
      const { tradeHistory } = project[event.commitment];
      if (tradeHistory.status !== "observed") continue;
      for (const trade of tradeHistory.value) {
        if (trade.evidence.id !== event.id) continue;
        const side = trade.value.side.status === "observed" ? trade.value.side.value : "unknown";
        const { trader, baseSize, quoteSize, quoteMint } = trade.value;
        return { event, side, trader, baseSize, quoteSize, quoteMint };
      }
    }
  } catch {
    // Unsupported or undecodable source evidence stays unknown.
  }
  return null;
}

/** The identifier that replay gives an event, whichever identifier format its source used. */
export function replayedId(event: FixtureEvent): string {
  return event.signature + ":" + event.source + ":" + event.kind + ":" + event.index;
}

/** One chain's events at both commitments, from a single checked and detached read of the source. */
export function chainEvents(chain: TrackingChain, source: EventSource): readonly FixtureEvent[] {
  if (!source || source.synthetic !== true || typeof source.read !== "function") {
    throw new Error("Expected synthetic wallet tracking source");
  }
  const snapshot = source.read();
  if (!Array.isArray(snapshot)) throw new Error("Expected synthetic projection events");
  if (snapshot.length > MAX_SOURCE_EVENTS) fail("conflict", "Synthetic wallet tracking capacity reached");
  const detached: FixtureEvent[] = structuredClone(snapshot);
  for (const event of detached) assertFixtureEvent(event);
  return detached.filter(event => event.chain === chain);
}

/** What each trade states, by replayed identifier. The first observation of an occurrence wins, so leave out
 * copies that disagree. A trade without a readable statement has no entry. */
export function replayedTrades(events: readonly FixtureEvent[]): Readonly<Record<string, TradeEvidence | undefined>> {
  const evidenceById: Record<string, TradeEvidence | undefined> = Object.create(null);
  for (const event of prepareReplay(events).events) {
    if (event.payload.type !== "trade" && event.payload.type !== "pump-trade") continue;
    const evidence = tradeEvidence(event);
    if (evidence !== null) evidenceById[event.id] = evidence;
  }
  return evidenceById;
}

/** The store's activity is the authority for existence and attribution. A source event may speak for
 * it only when it is the same finalized occurrence with the same participant. */
export function statesActivity({ event, trader }: TradeEvidence, activity: WalletActivity): boolean {
  return trader === activity.address && event.commitment === activity.provenance.commitment &&
    event.slot === activity.provenance.slot && event.blockTime === activity.blockTime &&
    event.programId === activity.provenance.programId && event.source === activity.provenance.source &&
    event.projectId === activity.projectId;
}

/** Side and mint come from evidence that states this activity; otherwise both stay unknown. */
function feedItem(trackingId: string, activity: WalletActivity, evidence: TradeEvidence | undefined): WalletActivityFeedItem {
  const bound = evidence !== undefined && statesActivity(evidence, activity);
  return Object.freeze({
    synthetic: true, id: activity.id, trackingId, address: activity.address,
    side: bound ? evidence.side : "unknown", projectId: activity.projectId,
    mint: bound && isWalletAddress(evidence.event.mint) ? evidence.event.mint : "unknown",
    blockTime: activity.blockTime, provenance: activity.provenance, coverage: "observed",
  });
}

/** Merge order, which is also the store's order inside one wallet: slot
 * descending, then occurrence identifier. Negative when `a` comes first. */
function mergeOrder(a: WalletActivity, b: WalletActivity): number {
  return b.provenance.slot - a.provenance.slot || byText(a.id, b.id);
}
function headOf(lane: WalletLane): WalletActivity {
  return lane.page[lane.at]!;
}

/** The merge is exact only while the store keeps to its own order. Every
 * page read is checked within itself and against the last item of the page
 * before, so a regression fails closed rather than misplacing items between
 * pages. */
function inMergeOrder(page: readonly WalletActivity[], before: WalletActivity | undefined): readonly WalletActivity[] {
  let previous = before;
  for (const activity of page) {
    if (previous !== undefined && mergeOrder(activity, previous) < 0) throw new Error("Wallet activity is out of order");
    previous = activity;
  }
  return page;
}

/** Move a lane to its wallet's next trade. The store's following page is read
 * only once the page in hand is used up; launch and migration activity is
 * passed over. False when the wallet has no further trade. */
function settle(tracking: WalletTrackingStore, userId: string, lane: WalletLane): boolean {
  for (;;) {
    for (; lane.at < lane.page.length; lane.at++) {
      const activity = lane.page[lane.at]!;
      if (activity.category === "trade" && activity.address === lane.address) return true;
    }
    if (lane.next === undefined) return false;
    const read = tracking.activity(userId, lane.trackingId, { limit: MAX_PAGE, cursor: lane.next });
    if (read === null) return false;
    lane.page = inMergeOrder(read.items, lane.page.at(-1));
    lane.at = 0;
    lane.next = read.nextCursor;
  }
}

/** Binary heap on each lane's next trade: no parent comes after its children. */
function siftDown(heap: WalletLane[], from: number): void {
  const lane = heap[from]!;
  const head = headOf(lane);
  let at = from;
  for (;;) {
    let child = 2 * at + 1;
    if (child >= heap.length) break;
    if (child + 1 < heap.length && mergeOrder(headOf(heap[child + 1]!), headOf(heap[child]!)) < 0) child += 1;
    if (mergeOrder(headOf(heap[child]!), head) >= 0) break;
    heap[at] = heap[child]!;
    at = child;
  }
  heap[at] = lane;
}
function dropTop(heap: WalletLane[]): void {
  const last = heap.pop()!;
  if (heap.length === 0) return;
  heap[0] = last;
  siftDown(heap, 0);
}

/** Take the next occurrence in merge order from every lane that holds it and
 * keep the copy a full sort would list first: lowest source event identifier,
 * then lowest tracking generation. The store lists an occurrence once, but
 * the choice stays exact if a copy ever repeats in one wallet or across two. */
function nextOccurrence(tracking: WalletTrackingStore, userId: string, heap: WalletLane[]): Observed | undefined {
  const first = heap[0];
  if (first === undefined) return undefined;
  const occurrence = headOf(first);
  let kept: Observed | undefined;
  while (heap.length > 0 && mergeOrder(headOf(heap[0]!), occurrence) === 0) {
    const lane = heap[0]!;
    let more: boolean;
    do {
      const activity = headOf(lane);
      if (kept === undefined ||
          (byText(activity.provenance.eventId, kept.activity.provenance.eventId) || byText(lane.trackingId, kept.trackingId)) < 0) {
        kept = { trackingId: lane.trackingId, activity };
      }
      lane.at += 1;
      more = settle(tracking, userId, lane);
    } while (more && mergeOrder(headOf(lane), occurrence) === 0);
    if (more) siftDown(heap, 0);
    else dropTop(heap);
  }
  return kept;
}

/** Add what the supplied source contradicts and the store did not report, which happens when the
 * source is not the snapshot the store was refreshed from. A copy counts only when it
 * names a wallet on the caller's own list. What it says about any other wallet is dropped. */
function addSourceConflicts(conflicts: WalletActivityFeedConflict[], wallets: readonly TrackedWallet[],
  disputed: ReturnType<typeof conflictingCopies>): void {
  const own: Record<string, TrackedWallet | undefined> = Object.create(null);
  for (const wallet of wallets) own[wallet.address] = wallet;
  const reported: Record<string, true | undefined> = Object.create(null);
  for (const { eventId, trackingId } of conflicts) reported[trackingId + eventId] = true;
  for (const [eventId, { event, wallets: named }] of disputed) {
    if (event.kind !== "trade") continue;
    for (const address of named) {
      const wallet = own[address];
      if (wallet === undefined || reported[wallet.id + eventId] === true) continue;
      reported[wallet.id + eventId] = true;
      conflicts.push({ synthetic: true, eventId, kind: "trade", reason: "conflicting-copies",
        trackingId: wallet.id, address: wallet.address });
    }
  }
}

/** Read-only buy/sell feed across the host-bound user's own private tracking
 * list. The host supplies the trusted principal and the accepted synthetic
 * snapshot the store was refreshed from; nothing is fetched, retained,
 * signed, sent or copied. Launch and migration activity is not a trade and
 * is left out. Ordering is slot descending, then occurrence identifier, so
 * the result does not depend on source or list order; one occurrence appears
 * once. Order inside one slot is not a chronological claim.
 *
 * A contradicted record costs the feed that record only. The store withholds
 * it from every wallet it names. `conflicts` reports it once for each of those
 * wallets on the caller's list. If the supplied source contradicts itself about a trade
 * the store does list, that trade keeps its place, but its side and mint are
 * unknown and it is reported too. `freshness` is never "current" while either
 * kind is present.
 *
 * Reads are bounded by the page, not by history. The store lists each
 * wallet's activity in merge order, so a k-way merge holds at most one store
 * page per wallet and stops once `limit + 1` occurrences are ordered. A
 * first page takes at most `wallets + floor((limit + 1 + skipped) / 200)`
 * store reads, where `skipped` counts the launch and migration activity the
 * merge reads past. A cursor names one occurrence and no per-wallet
 * position, so a later page walks the merged order from the top again: its
 * reads grow with its depth and the memory bound stays the same. Side and
 * mint evidence is derived for listed items only. Every snapshot event is
 * checked, but only theirs are replayed. */
export function walletActivityFeed(tracking: WalletTrackingStore, userId: string, source: EventSource,
  options: WalletActivityFeedOptions = {}): WalletActivityFeedPage {
  if (!(tracking instanceof WalletTrackingStore)) throw new TypeError("Expected a wallet tracking store");
  // The store checks the enable flag and the principal before any read.
  const wallets = ownWallets(tracking, userId);
  const { limit, cursor, clock } = pageRequest(options);
  const scoped = chainEvents(tracking.chain, source).filter(event => event.commitment === "finalized");
  const disputed = conflictingCopies(scoped);

  const scope = createHash("sha256").update("wallet-activity-feed\u0000" + tracking.chain + "\u0000" + userId).digest("hex");
  // A malformed or foreign cursor, or one naming no occurrence, is refused before any activity read.
  let position: string | undefined;
  if (cursor !== undefined) {
    const decoded = decodeCursor(cursor, scope);
    if (decoded === null || !/^[a-f0-9]{64}$/.test(decoded)) fail("invalid_cursor", "Invalid or unavailable cursor");
    position = decoded;
  }

  // One store page per wallet to start; a wallet's later pages only once the merge reaches them.
  let coverage: Pick<WalletActivityFeedPage, "coverage" | "window" | "gaps" | "gapsTruncated" | "attributionCoverage"> =
    { coverage: "unknown", window: null, gaps: [], gapsTruncated: false, attributionCoverage: "unknown" };
  const heap: WalletLane[] = [];
  const conflicts: WalletActivityFeedConflict[] = [];
  let conflictsTruncated = false;
  for (const wallet of wallets) {
    const read = tracking.activity(userId, wallet.id, { limit: MAX_PAGE });
    if (read === null) continue;
    coverage = { coverage: read.coverage, window: read.window, gaps: read.gaps, gapsTruncated: read.gapsTruncated,
      attributionCoverage: read.attributionCoverage };
    for (const conflict of read.conflicts) {
      if (conflict.kind === "trade") conflicts.push({ ...conflict, trackingId: wallet.id, address: wallet.address });
    }
    conflictsTruncated ||= read.conflictsTruncated;
    const lane: WalletLane = { trackingId: wallet.id, address: wallet.address,
      page: inMergeOrder(read.items, undefined), at: 0, next: read.nextCursor };
    if (settle(tracking, userId, lane)) heap.push(lane);
  }
  addSourceConflicts(conflicts, wallets, disputed);
  conflicts.sort((a, b) => byText(a.eventId, b.eventId) || byText(a.trackingId, b.trackingId));
  conflictsTruncated ||= conflicts.length > MAX_PAGE;
  const freshness = feedFreshness(heap.map(headOf), clock, {
    "coverage-unknown": coverage.coverage === "unknown", "slot-gaps": coverage.gaps.length > 0,
    "conflicting-activity": conflicts.length > 0 || conflictsTruncated,
  });
  for (let at = (heap.length >> 1) - 1; at >= 0; at--) siftDown(heap, at);

  // Walk the merged order past the cursor's occurrence, then take one item
  // more than the page to learn whether another page follows. The store
  // merges legacy and qualified retries; an occurrence listed straight after
  // itself is still listed once.
  const collected: Observed[] = [];
  let previous: string | undefined;
  let found = position === undefined;
  while (collected.length <= limit) {
    const next = nextOccurrence(tracking, userId, heap);
    if (next === undefined) break;
    const repeated = next.activity.id === previous;
    previous = next.activity.id;
    if (repeated) continue;
    if (found) collected.push(next);
    else found = next.activity.id === position;
  }
  if (!found) fail("invalid_cursor", "Invalid or unavailable cursor");
  const shown = collected.slice(0, limit);

  const wanted: Record<string, true | undefined> = Object.create(null);
  for (const { activity } of shown) wanted[activity.provenance.eventId] = true;
  // The same replay preparation as the store: canonical identifiers, one event per identifier.
  // It sees only the events of listed items. The match is on the canonical identifier that the
  // replay assigns. Events with a legacy identifier are therefore kept. The first observation of
  // an occurrence still wins. Copies that disagree lend no evidence at all.
  const evidenceById = replayedTrades(scoped.filter(event => {
    const eventId = replayedId(event);
    return wanted[eventId] === true && !disputed.has(eventId);
  }));
  const listed = shown.map(({ trackingId, activity }) =>
    feedItem(trackingId, activity, evidenceById[activity.provenance.eventId]));
  return {
    synthetic: true, ...coverage, items: listed, freshness,
    conflicts: Object.freeze(conflicts.slice(0, MAX_PAGE).map(conflict => Object.freeze(conflict))), conflictsTruncated,
    ...(listed.length && collected.length > limit ? { nextCursor: encodeCursor(listed.at(-1)!.id, scope) } : {}),
  };
}
