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
  const wallets: TrackedWallet[] = [];
  let listed = tracking.list(userId, { limit: MAX_PAGE });
  wallets.push(...listed.items);
  while (listed.nextCursor !== undefined) {
    listed = tracking.list(userId, { limit: MAX_PAGE, cursor: listed.nextCursor });
    wallets.push(...listed.items);
  }
  return wallets;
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

/** Read-only buy/sell feed across the host-bound user's own private tracking
 * list. The host supplies the trusted principal and the accepted synthetic
 * snapshot the store was refreshed from; nothing is fetched, retained,
 * signed, sent or copied. Launch and migration activity is not a trade and
 * is left out. Ordering is slot descending, then occurrence identifier, so
 * the result does not depend on source or list order; one occurrence appears
 * once. Order inside one slot is not a chronological claim. A snapshot with
 * conflicting finalized duplicates is refused, as the store refuses it. */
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

  let coverage: Pick<WalletActivityFeedPage, "coverage" | "window" | "gaps" | "gapsTruncated" | "attributionCoverage"> =
    { coverage: "unknown", window: null, gaps: [], gapsTruncated: false, attributionCoverage: "unknown" };
  const observed: { readonly trackingId: string; readonly activity: WalletActivity }[] = [];
  const wanted: Record<string, true | undefined> = Object.create(null);
  for (const wallet of wallets) {
    let read = tracking.activity(userId, wallet.id, { limit: MAX_PAGE });
    if (read === null) continue;
    coverage = { coverage: read.coverage, window: read.window, gaps: read.gaps, gapsTruncated: read.gapsTruncated,
      attributionCoverage: read.attributionCoverage };
    for (;;) {
      for (const activity of read.items) {
        if (activity.category !== "trade" || activity.address !== wallet.address) continue;
        observed.push({ trackingId: wallet.id, activity });
        wanted[activity.provenance.eventId] = true;
      }
      if (read.nextCursor === undefined) break;
      read = tracking.activity(userId, wallet.id, { limit: MAX_PAGE, cursor: read.nextCursor });
      if (read === null) break;
    }
  }

  const evidenceById: Record<string, TradeEvidence | undefined> = Object.create(null);
  if (observed.length > 0) {
    // The same replay preparation as the store: canonical identifiers, one event per identifier.
    for (const event of prepareReplay(detached).events) {
      if (event.chain !== tracking.chain || event.commitment !== "finalized" || wanted[event.id] !== true ||
          (event.payload.type !== "trade" && event.payload.type !== "pump-trade")) continue;
      const evidence = tradeEvidence(event);
      if (evidence !== null) evidenceById[event.id] = evidence;
    }
  }

  const merged = observed.map(({ trackingId, activity }) =>
    feedItem(trackingId, activity, evidenceById[activity.provenance.eventId]))
    .sort((a, b) => b.provenance.slot - a.provenance.slot || byText(a.id, b.id) ||
      byText(a.provenance.eventId, b.provenance.eventId) || byText(a.trackingId, b.trackingId));
  // The store merges legacy and qualified retries; an occurrence is still listed once if repeated.
  const unique = merged.filter((item, i) => i === 0 || item.id !== merged[i - 1]!.id);

  const scope = createHash("sha256").update("wallet-activity-feed\u0000" + tracking.chain + "\u0000" + userId).digest("hex");
  let from = 0;
  if (cursor !== undefined) {
    const position = decodeCursor(cursor, scope);
    let found = -1;
    if (position !== null && /^[a-f0-9]{64}$/.test(position)) {
      for (let i = 0; i < unique.length; i++) {
        if (unique[i]!.id === position) {
          found = i;
          break;
        }
      }
    }
    if (found < 0) fail("invalid_cursor", "Invalid or unavailable cursor");
    from = found + 1;
  }
  const slice = unique.slice(from, from + limit);
  return {
    synthetic: true, ...coverage, items: slice,
    ...(slice.length && from + slice.length < unique.length ? { nextCursor: encodeCursor(slice.at(-1)!.id, scope) } : {}),
  };
}
