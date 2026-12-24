import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { decodeCursor, encodeCursor } from "@bark/api";
import { assertFixtureEvent, prepareReplay, projectEvents, type EventSource, type FixtureEvent } from "@bark/projection";
import { isWalletAddress, WalletTrackingInputError, WalletTrackingStore } from "./store.js";
import type { TrackedWallet, TrackingPageOptions, WalletActivity, WalletActivityPage } from "./types.js";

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

/** Store coverage is carried unchanged: a partial window with unknown gaps
 * and unknown attribution. An empty feed is never proof of inactivity. */
export interface WalletActivityFeedPage
  extends Pick<WalletActivityPage, "coverage" | "window" | "gaps" | "gapsTruncated" | "attributionCoverage"> {
  readonly synthetic: true;
  readonly items: readonly WalletActivityFeedItem[];
  readonly nextCursor?: string;
}

interface TradeEvidence {
  readonly event: FixtureEvent;
  readonly side: WalletFeedSide;
  readonly trader: string | undefined;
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

function fail(code: WalletTrackingInputError["code"], message: string): never {
  throw new WalletTrackingInputError(code, message);
}
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The store's occurrence identity within one chain: signature, source, kind and index. */
function compareOccurrence(a: FixtureEvent, b: FixtureEvent): number {
  return byText(a.signature, b.signature) || byText(a.source, b.source) || byText(a.kind, b.kind) || a.index - b.index;
}
function sameFinalizedFact(a: FixtureEvent, b: FixtureEvent): boolean {
  return a.slot === b.slot && a.blockTime === b.blockTime && a.projectId === b.projectId &&
    a.mint === b.mint && a.programId === b.programId && a.pool === b.pool &&
    (a.transactionIndex === undefined || b.transactionIndex === undefined || a.transactionIndex === b.transactionIndex) &&
    isDeepStrictEqual(a.payload, b.payload);
}

function pageRequest(options: TrackingPageOptions): { readonly limit: number; readonly cursor: string | undefined } {
  if (options === null || typeof options !== "object" || Array.isArray(options) ||
      (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null) ||
      !Reflect.ownKeys(options).every(key => key === "limit" || key === "cursor")) {
    // No user, address or visibility selector: the host binds the principal.
    fail("bad_request", "Invalid wallet activity feed request");
  }
  const limit = options.limit ?? DEFAULT_PAGE;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE) fail("bad_request", "Invalid page limit");
  if (options.cursor !== undefined && typeof options.cursor !== "string") {
    fail("invalid_cursor", "Invalid or unavailable cursor");
  }
  return { limit, cursor: options.cursor };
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
    for (const { finalized } of projectEvents({ synthetic: true, read: () => [event] }).projects.values()) {
      if (finalized.tradeHistory.status !== "observed") continue;
      for (const trade of finalized.tradeHistory.value) {
        if (trade.evidence.id !== event.id) continue;
        const side = trade.value.side.status === "observed" ? trade.value.side.value : "unknown";
        return { event, side, trader: trade.value.trader };
      }
    }
  } catch {
    // Unsupported or undecodable source evidence stays unknown.
  }
  return null;
}

/** The store's activity is the authority for existence and attribution. A
 * source event lends its side and mint only when it is the same finalized
 * occurrence with the same participant; otherwise both stay unknown. */
function feedItem(trackingId: string, activity: WalletActivity, evidence: TradeEvidence | undefined): WalletActivityFeedItem {
  const event = evidence?.event;
  const bound = evidence !== undefined && event !== undefined && evidence.trader === activity.address &&
    event.slot === activity.provenance.slot && event.blockTime === activity.blockTime &&
    event.programId === activity.provenance.programId && event.source === activity.provenance.source &&
    event.projectId === activity.projectId;
  return Object.freeze({
    synthetic: true, id: activity.id, trackingId, address: activity.address,
    side: bound ? evidence.side : "unknown", projectId: activity.projectId,
    mint: bound && isWalletAddress(event.mint) ? event.mint : "unknown",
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

/** Read-only buy/sell feed across the host-bound user's own private tracking
 * list. The host supplies the trusted principal and the accepted synthetic
 * snapshot the store was refreshed from; nothing is fetched, retained,
 * signed, sent or copied. Launch and migration activity is not a trade and
 * is left out. Ordering is slot descending, then occurrence identifier, so
 * the result does not depend on source or list order; one occurrence appears
 * once. Order inside one slot is not a chronological claim. A snapshot with
 * conflicting finalized duplicates is refused, as the store refuses it.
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
  options: TrackingPageOptions = {}): WalletActivityFeedPage {
  if (!(tracking instanceof WalletTrackingStore)) throw new TypeError("Expected a wallet tracking store");
  // The store checks the enable flag and the principal before any read.
  const wallets = ownWallets(tracking, userId);
  const { limit, cursor } = pageRequest(options);
  if (!source || source.synthetic !== true || typeof source.read !== "function") {
    throw new Error("Expected synthetic wallet tracking source");
  }
  const snapshot = source.read();
  if (!Array.isArray(snapshot)) throw new Error("Expected synthetic projection events");
  if (snapshot.length > MAX_SOURCE_EVENTS) fail("conflict", "Synthetic wallet tracking capacity reached");
  const detached: FixtureEvent[] = structuredClone(snapshot);
  for (const event of detached) assertFixtureEvent(event);
  const scoped = detached.filter(event => event.chain === tracking.chain && event.commitment === "finalized")
    .sort(compareOccurrence);
  for (let start = 0, end = 1; start < scoped.length; start = end, end = start + 1) {
    while (end < scoped.length && compareOccurrence(scoped[start]!, scoped[end]!) === 0) end++;
    // Every pair, so the verdict cannot depend on which duplicate arrived first.
    for (let i = start; i < end; i++) {
      for (let j = i + 1; j < end; j++) {
        if (!sameFinalizedFact(scoped[i]!, scoped[j]!)) throw new Error("Conflicting finalized wallet trade occurrence");
      }
    }
  }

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
  for (const wallet of wallets) {
    const read = tracking.activity(userId, wallet.id, { limit: MAX_PAGE });
    if (read === null) continue;
    coverage = { coverage: read.coverage, window: read.window, gaps: read.gaps, gapsTruncated: read.gapsTruncated,
      attributionCoverage: read.attributionCoverage };
    const lane: WalletLane = { trackingId: wallet.id, address: wallet.address,
      page: inMergeOrder(read.items, undefined), at: 0, next: read.nextCursor };
    if (settle(tracking, userId, lane)) heap.push(lane);
  }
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
  const evidenceById: Record<string, TradeEvidence | undefined> = Object.create(null);
  if (shown.length > 0) {
    // The same replay preparation as the store: canonical identifiers, one event per identifier.
    // It sees only the events of listed items. The match is on the canonical identifier that the
    // replay assigns. Events with a legacy identifier are therefore kept. The first observation of
    // an occurrence still wins. The sort of `scoped` is stable. Duplicates of one occurrence
    // therefore keep their source order.
    const listedEvents = scoped.filter(event =>
      wanted[event.signature + ":" + event.source + ":" + event.kind + ":" + event.index] === true);
    for (const event of prepareReplay(listedEvents).events) {
      if (event.payload.type !== "trade" && event.payload.type !== "pump-trade") continue;
      const evidence = tradeEvidence(event);
      if (evidence !== null) evidenceById[event.id] = evidence;
    }
  }
  const listed = shown.map(({ trackingId, activity }) =>
    feedItem(trackingId, activity, evidenceById[activity.provenance.eventId]));
  return {
    synthetic: true, ...coverage, items: listed,
    ...(listed.length && collected.length > limit ? { nextCursor: encodeCursor(listed.at(-1)!.id, scope) } : {}),
  };
}
