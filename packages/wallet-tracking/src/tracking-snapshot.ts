import type { NotificationEvent, WalletActivityAccess } from "@bark/notify";
import type { EventSource } from "@bark/projection";
import { walletActivityFeed, type WalletActivityFeedItem, type WalletActivityFeedOptions,
  type WalletActivityFeedPage } from "./activity-feed.js";
import { walletActivityNotificationAccess, walletActivityNotificationEvent } from "./alerts.js";
import { readPortfolioCandleClose, type PortfolioCandleInterval, type PortfolioCandleSource } from "./portfolio-candles.js";
import type { PortfolioPriceObservation } from "./portfolio.js";
import { isWalletAddress, WalletTrackingInputError, type WalletTrackingStore } from "./store.js";
import type { TrackingChain } from "./types.js";

/** Host-observed precision for one traded mint. It is never inferred from a
 * trade, a feed item or another mint. */
export interface WalletTrackingCandleMarket {
  readonly mint: string;
  readonly decimals: number | "unknown";
  readonly quoteMint: string;
  readonly quoteDecimals: number;
}

/** Closed-candle context the host asks for. The candle port sees only the
 * traded mint and its bucket. */
export interface WalletTrackingCandleOptions {
  readonly source: PortfolioCandleSource;
  readonly interval: PortfolioCandleInterval;
  /** The host's accepted close watermark, in integer Unix seconds. */
  readonly watermark: number;
  readonly markets: readonly WalletTrackingCandleMarket[];
}

export interface WalletTrackingSnapshotOptions extends WalletActivityFeedOptions {
  /** Notices the host already holds for this user, such as one inbox page.
   * Each one is checked again against current membership and observation. */
  readonly notices?: readonly NotificationEvent[];
  readonly candles?: WalletTrackingCandleOptions;
}

/** The closed candle of the traded mint for the bucket that holds the
 * trade. None of these states is a value, a fill price or a signal.
 * - `not-requested`: the host asked for no candle context.
 * - `mint-unknown`: the feed could not bind the traded mint.
 * - `market-unconfigured`: the host gave no observed precision for the mint.
 * - `open`: the bucket had not closed at the host's watermark.
 * - `unavailable`: the source could not attest that close.
 * - `unpriced`: the close is attested, but it has no exact price.
 * - `priced`: an exact ratio in quote base units per whole token. */
export type WalletTrackingCandleClose =
  | { readonly status: "not-requested" | "mint-unknown" | "market-unconfigured" }
  | { readonly status: "open" | "unavailable"; readonly interval: PortfolioCandleInterval; readonly closedAt: number }
  | { readonly status: "priced" | "unpriced"; readonly interval: PortfolioCandleInterval; readonly closedAt: number;
      readonly price: PortfolioPriceObservation };

export interface WalletTrackingSnapshotItem {
  readonly activity: WalletActivityFeedItem;
  /** The private notice this occurrence may raise for the caller. Null for
   * prior history, a retired generation or an observation that is not new;
   * null never means nothing happened. */
  readonly notice: NotificationEvent | null;
  readonly close: WalletTrackingCandleClose;
}

/** One page of the caller's own private tracking view. Feed coverage, freshness and
 * conflicts are carried unchanged: an empty snapshot never proves inactivity. */
export interface WalletTrackingSnapshot
  extends Pick<WalletActivityFeedPage, "coverage" | "window" | "gaps" | "gapsTruncated" | "attributionCoverage" |
    "freshness" | "conflicts" | "conflictsTruncated" | "nextCursor"> {
  readonly synthetic: true;
  readonly chain: TrackingChain;
  /** The feed's own order: slot descending, then occurrence identifier. */
  readonly order: "slot-descending";
  /** Whether source block times agree with that order on this page. Order
   * inside one slot is not a chronological claim. */
  readonly blockTimes: "non-increasing" | "out-of-order";
  readonly items: readonly WalletTrackingSnapshotItem[];
  readonly sides: { readonly buy: number; readonly sell: number; readonly unknown: number };
  /** Held notices that still pass the access check, as rebuilt from the
   * store (never the caller's copy), newest first. `withheld` counts the
   * refused candidates only; it names none of them. */
  readonly notices: { readonly allowed: readonly NotificationEvent[]; readonly withheld: number };
}

/** Candle lengths in seconds, keyed by the adapter's own interval type: an
 * interval added there or dropped there no longer compiles here. The adapter
 * still checks every close against its own lengths. */
const intervalSeconds: Readonly<Record<PortfolioCandleInterval, number>> = {
  "1s": 1, "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400,
};
/** Bound on host-supplied notice candidates and market rows. */
const MAX_HOST_ROWS = 1000;
const NOTICE_KIND = "wallet-activity";

interface CandleLookup {
  readonly source: PortfolioCandleSource;
  readonly interval: PortfolioCandleInterval;
  readonly watermark: number;
  readonly markets: Readonly<Record<string, WalletTrackingCandleMarket | undefined>>;
}

function refuse(message: string): never {
  throw new WalletTrackingInputError("bad_request", message);
}
function plainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function onlyKeys(value: object, allowed: readonly string[]): boolean {
  return Reflect.ownKeys(value).every(key => typeof key === "string" && allowed.includes(key));
}
function precision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 255;
}
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Host candle context, checked in full before any read, so a bad row is
 * refused even when this page never needs it. One mint has one precision. */
function candleLookup(value: unknown): CandleLookup | undefined {
  if (value === undefined) return undefined;
  if (!plainObject(value) || !onlyKeys(value, ["source", "interval", "watermark", "markets"])) {
    refuse("Invalid wallet tracking candle options");
  }
  const { source, interval, watermark, markets } = value;
  if (source === null || typeof source !== "object" || typeof (source as { candles?: unknown }).candles !== "function") {
    refuse("Invalid wallet tracking candle source");
  }
  if (typeof interval !== "string" || !Object.hasOwn(intervalSeconds, interval)) refuse("Invalid wallet tracking candle interval");
  if (typeof watermark !== "number" || !Number.isSafeInteger(watermark) || watermark < 0) {
    refuse("Invalid wallet tracking candle watermark");
  }
  if (!Array.isArray(markets) || markets.length > MAX_HOST_ROWS) refuse("Invalid wallet tracking candle markets");
  const byMint: Record<string, WalletTrackingCandleMarket | undefined> = Object.create(null);
  for (const market of markets as readonly unknown[]) {
    if (!plainObject(market) || !onlyKeys(market, ["mint", "decimals", "quoteMint", "quoteDecimals"]) ||
        !isWalletAddress(market.mint) || !isWalletAddress(market.quoteMint) || market.mint === market.quoteMint ||
        (market.decimals !== "unknown" && !precision(market.decimals)) || !precision(market.quoteDecimals)) {
      refuse("Invalid wallet tracking candle market");
    }
    if (byMint[market.mint] !== undefined) refuse("Duplicate wallet tracking candle market");
    byMint[market.mint] = Object.freeze({ mint: market.mint, decimals: market.decimals as number | "unknown",
      quoteMint: market.quoteMint, quoteDecimals: market.quoteDecimals });
  }
  return { source: source as PortfolioCandleSource, interval: interval as PortfolioCandleInterval, watermark,
    markets: byMint };
}

/** The close of the bucket that holds the trade. A bucket is read once per
 * snapshot, and only for an item the caller's own feed lists. */
function candleClose(lookup: CandleLookup | undefined, chain: TrackingChain, item: WalletActivityFeedItem,
  readings: Record<string, WalletTrackingCandleClose | undefined>): WalletTrackingCandleClose {
  if (lookup === undefined) return { status: "not-requested" };
  if (item.mint === "unknown") return { status: "mint-unknown" };
  const market = lookup.markets[item.mint];
  if (market === undefined) return { status: "market-unconfigured" };
  const { interval, watermark } = lookup;
  const size = intervalSeconds[interval];
  const closedAt = item.blockTime - (item.blockTime % size) + size;
  if (closedAt > watermark) return { status: "open", interval, closedAt };
  const key = market.mint + "\u0000" + closedAt;
  const known = readings[key];
  if (known !== undefined) return known;
  const reading = readPortfolioCandleClose(lookup.source, { synthetic: true, chain, mint: market.mint,
    decimals: market.decimals, quoteMint: market.quoteMint, quoteDecimals: market.quoteDecimals, interval, closedAt },
  watermark);
  // Items in one bucket share this reading, so it is frozen with its price.
  const close: WalletTrackingCandleClose = Object.freeze(reading === null ? { status: "unavailable", interval, closedAt }
    : { status: typeof reading.price.numerator === "bigint" ? "priced" : "unpriced", interval, closedAt,
        price: Object.freeze({ ...reading.price }) });
  readings[key] = close;
  return close;
}

/** A held notice passes only when it is a well-formed wallet-activity notice
 * addressed to the caller and the access binding still allows it. The result
 * is the store's own rebuild, so a caller copy with extra recipients or
 * fields is never echoed. A malformed or throwing candidate is refused. */
function heldNotice(tracking: WalletTrackingStore, access: WalletActivityAccess | undefined, userId: string,
  candidate: unknown): NotificationEvent | null {
  if (access === undefined) return null;
  try {
    if (candidate === null || typeof candidate !== "object") return null;
    const { synthetic, kind, eventId, subjectId, observedAt, recipientIds } = candidate as Partial<NotificationEvent>;
    if (synthetic !== true || kind !== NOTICE_KIND || typeof eventId !== "string" || typeof subjectId !== "string" ||
        typeof observedAt !== "number" || !Array.isArray(recipientIds) || !recipientIds.includes(userId) ||
        !access.allows(userId, subjectId, observedAt, eventId)) return null;
    const prefix = NOTICE_KIND + ":" + subjectId + ":";
    if (!eventId.startsWith(prefix)) return null;
    const rebuilt = walletActivityNotificationEvent(tracking, userId, subjectId, eventId.slice(prefix.length));
    return rebuilt !== null && rebuilt.eventId === eventId && rebuilt.observedAt === observedAt ? rebuilt : null;
  } catch {
    return null;
  }
}

/** Read-only summary of one page of the host-bound user's own private
 * tracking list: the activity feed in its own order, the private notice each
 * listed occurrence may raise, and the closed candle of each traded mint for
 * the bucket that holds the trade. Notices the host holds for the user are
 * checked again, and only those still allowed come back. Nothing is fetched,
 * kept, signed, sent or delivered. The candle port sees the chain, the mint
 * and the bucket, never a wallet, a tracking generation or the user.
 * Options are refused before any read; the feed, notice and candle adapters
 * keep their own checks, and their failures are not hidden. */
export function summarizeWalletTrackingSnapshot(tracking: WalletTrackingStore, userId: string, source: EventSource,
  options: WalletTrackingSnapshotOptions = {}): WalletTrackingSnapshot {
  // The feed checks limit, cursor and freshness itself; this checks the rest.
  if (!plainObject(options as unknown) || !onlyKeys(options, ["limit", "cursor", "freshness", "notices", "candles"])) {
    // No user, address or visibility selector: the host binds the principal.
    refuse("Invalid wallet tracking snapshot request");
  }
  const { limit, cursor, freshness, notices, candles } = options;
  if (notices !== undefined && (!Array.isArray(notices) || notices.length > MAX_HOST_ROWS)) {
    refuse("Invalid wallet tracking notices");
  }
  const lookup = candleLookup(candles);

  const page = walletActivityFeed(tracking, userId, source,
    { ...(limit === undefined ? {} : { limit }), ...(cursor === undefined ? {} : { cursor }),
      ...(freshness === undefined ? {} : { freshness }) });
  const chain = tracking.chain;
  const readings: Record<string, WalletTrackingCandleClose | undefined> = Object.create(null);
  const listed = page.items.map(activity => Object.freeze({
    activity,
    notice: walletActivityNotificationEvent(tracking, userId, activity.trackingId, activity.id),
    close: candleClose(lookup, chain, activity, readings),
  }));

  const sides = { buy: 0, sell: 0, unknown: 0 };
  let blockTimes: WalletTrackingSnapshot["blockTimes"] = "non-increasing";
  for (let at = 0; at < page.items.length; at++) {
    const item = page.items[at]!;
    sides[item.side] += 1;
    if (at > 0 && item.blockTime > page.items[at - 1]!.blockTime) blockTimes = "out-of-order";
  }

  const access = walletActivityNotificationAccess(tracking);
  const kept: Record<string, NotificationEvent | undefined> = Object.create(null);
  let withheld = 0;
  for (const candidate of notices ?? []) {
    const notice = heldNotice(tracking, access, userId, candidate);
    if (notice === null) withheld += 1;
    else kept[notice.eventId] = notice;
  }
  const allowed = Object.values(kept).filter(notice => notice !== undefined)
    .sort((a, b) => b.observedAt - a.observedAt || byText(a.eventId, b.eventId));

  return Object.freeze({
    synthetic: true, chain, order: "slot-descending", blockTimes,
    coverage: page.coverage, window: page.window, gaps: page.gaps, gapsTruncated: page.gapsTruncated,
    attributionCoverage: page.attributionCoverage,
    freshness: page.freshness, conflicts: page.conflicts, conflictsTruncated: page.conflictsTruncated,
    items: Object.freeze(listed), sides: Object.freeze(sides),
    notices: Object.freeze({ allowed: Object.freeze(allowed), withheld }),
    ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
  });
}
