/**
 * Live market chart: one market on devnet, loaded from history and then kept up to date by a stream.
 *
 * `createLiveMarketChartSession` joins two sources that the host injects. `history` lists past trades,
 * newest first. `subscribe` opens the live stream. Its messages include the reads of `createLiveTape` in
 * `@bark/stream`, so a host can pass those on as they are. That package depends on this one, so these types
 * are structural. The bars come from `buildCandles` and the picture from `renderCandlesSvg`.
 *
 * One rule decides what the chart may claim: a second counts as read only after a source said so.
 *
 *   - The stream says so with a clock message, and a history page with `since` and `through`. A trade alone
 *     proves nothing about the seconds around it.
 *   - A gap, a lost message, a rollback or an eviction takes that claim back. Only the history can restore
 *     it, so the session reads those seconds again.
 *   - The stream can know the block of a trade before it has read the trade itself. Each second that can hold that
 *     block then stays unread, also when a clock message comes later, until the history lists it.
 *   - Every bucket of the window has a slot. A slot that is not fully read is "gap", or "pending" while the
 *     live stream is about to reach it. A slot without a trade has no price. Nothing is carried forward.
 *
 * Which copy of a trade counts:
 *
 *   - The id decides. The history and the stream must give one trade the same id, its canonical event id.
 *   - A copy at a stronger commitment replaces a weaker one, never the reverse. At the same commitment, the
 *     copy that was sent last wins. So a history read cannot undo what the stream said after it began.
 *   - A listing is the truth for the seconds it covers. An unfinalized trade that it lacks leaves. Only a finalized
 *     listing can judge a trade that came while it was read.
 *   - A listing of several pages counts at the level of its weakest page.
 *   - A finalized trade never leaves for a rollback. The contradiction makes its second unread.
 *   - A trade that the stream calls abandoned does not count. It takes out an equal or weaker copy. It comes in once
 *     the stream sends it without that mark. That proof can get lost, so its second is unread until the history has covered it.
 *
 * Prices are the exact ratio of the two traded amounts, rounded once for drawing. `priceRatios` keeps them
 * exact. Raw quote units per raw base unit, as everywhere in this whole package.
 *
 * Bounds. The window has `maxBars` buckets and the session holds at most `maxTrades` trades. When there are
 * more, the oldest leave with their whole second, and those buckets turn into gaps. One history request runs
 * at a time, never sooner than `retryBaseMs` after the last read, and each retry waits longer. After a change
 * of market or interval, answers to the earlier selection are dropped.
 *
 * Time passes without a message too, so call `view()` again about every second.
 *
 * Process memory only. It keeps public trade facts and no wallet address. Nothing here signs or sends.
 */

import { barClosureAt, type BarClosure } from "./bar-closure.js";
import { MAX_BAR_SLOTS } from "./bar-identity.js";
import {
  assertCandles, bucketStart, buildCandles, INTERVAL_SECONDS, isInterval, type Candle, type Interval, type Trade,
} from "./candles.js";
import { ratioToNearestNumber, type ObservedCandleLike, type ObservedPriceRatio } from "./observed-samples.js";
import { renderCandlesSvg, type RenderOptions } from "./svg.js";

/** Where the trades happened. Mainnet is refused. */
export type LiveChartNetwork = "devnet" | "localnet" | "synthetic";
export type LiveChartCommitment = "processed" | "confirmed" | "finalized";

/** One pair. Trades of the mint against another quote token are another market. */
export interface LiveChartMarket {
  readonly mint: string;
  readonly quoteMint: string;
  /** When known. A trade that states another precision is refused. */
  readonly quoteDecimals?: number;
  /** Only trades of this pool. Without it, all pools of the pair share the chart. */
  readonly pool?: string;
}

/** One trade. `LiveTapeTradeRow` of `@bark/stream` satisfies it. */
export interface LiveChartTrade {
  /** The canonical event id. */
  readonly id: string;
  readonly signature: string;
  readonly slot: number;
  /** Position in the block. Absent means unknown. */
  readonly transactionIndex?: number;
  /** Position among the trades of the transaction. */
  readonly index: number;
  /** Unix seconds from the block. */
  readonly blockTime: number;
  readonly commitment: LiveChartCommitment;
  /** Two observations of this trade disagree. Its bar then stays provisional. */
  readonly disputed?: boolean;
  /** Its block was rolled back, and nothing has proven it since. The chart does not count it. */
  readonly abandoned?: boolean;
  readonly mint?: string;
  readonly pool?: string;
  /** Null when the quote token is unknown. The chart computes its price from the amounts. */
  readonly price: number | null;
  /** Raw units. */
  readonly baseSize: bigint;
  readonly quoteSize?: bigint;
  readonly quoteMint?: string;
  readonly quoteDecimals?: number | null;
}

/** A transaction that reverted. It moved no tokens, so the chart skips it. */
export interface LiveChartFailedTrade {
  readonly id: string;
  readonly outcome: "failed";
  /** Both are needed to settle an awaited transaction. */
  readonly signature?: string;
  readonly slot?: number;
}

/** A transaction that landed in another block than the one the stream had read. `LiveTapeAwaited` satisfies it. */
export interface LiveChartAwaited {
  readonly signature: string;
  /** The block that holds it. The stream has not read it yet. */
  readonly slot: number;
  readonly oldSlot: number;
  /** Unix seconds. Null when unknown. */
  readonly oldBlockTime: number | null;
  /** The tokens it traded in the old block. Null when one of them is unknown: it can then be any. */
  readonly mints: readonly string[] | null;
}

export type LiveChartChange =
  | { readonly type: "set"; readonly row: LiveChartTrade | LiveChartFailedTrade }
  /**
   * evicted: the stream no longer follows the trade, so it stays in the chart. With another `slot` than the trade has,
   * the trade is really in that block, and the stream does not follow it there. Then this one leaves.
   * Any other reason takes the trade out. After "moved", each second from its own one on may lack the trade.
   */
  | {
    readonly type: "remove"; readonly id: string; readonly reason: "evicted" | "rolled-back" | "moved" | "not-finalized";
    readonly slot?: number;
  };

/** What the stream sends. The first four are `LiveTapeRead`. */
export type LiveChartMessage =
  /**
   * Everything the stream holds. resync: messages were lost, so unfinalized trades that it lacks leave. Without
   * resync, on a connection that has a revision already, it is from another tape and counts as a resync.
   */
  | {
    readonly status: "snapshot"; readonly resync: boolean;
    readonly snapshot: {
      readonly network: LiveChartNetwork; readonly revision: number;
      readonly rows: readonly (LiveChartTrade | LiveChartFailedTrade)[];
      /** As in updates. */
      readonly awaiting?: readonly LiveChartAwaited[];
    };
  }
  /**
   * Each revision is one more than the last. A connection starts with a snapshot or with revision 1. Any other
   * revision means that messages were lost. `awaiting` is everything that the stream awaits after the update.
   */
  | {
    readonly status: "updates";
    readonly updates: readonly {
      readonly revision: number; readonly changes: readonly LiveChartChange[]; readonly awaiting?: readonly LiveChartAwaited[];
    }[];
  }
  | { readonly status: "idle" }
  /** The connection is over. The session opens a new one. */
  | { readonly status: "ended" }
  /** Every trade up to this block time was delivered. Send it often: only this makes a second count as read. */
  | { readonly status: "clock"; readonly blockTime: number }
  /**
   * Trades between these block times may be missing, both ends included. A null start is open. After a null end,
   * the claim starts again behind the next clock message. The spans of `gapTimeSpans` in
   * `packages/stream/src/bar-coverage.ts` fit.
   */
  | { readonly status: "gap"; readonly from: number | null; readonly to: number | null }
  /** The cluster left the fork above this slot. */
  | { readonly status: "rollback"; readonly slot: number };

export interface LiveChartHistoryRequest {
  readonly network: LiveChartNetwork;
  readonly market: LiveChartMarket;
  /** Block times to list, unix seconds, both ends included. */
  readonly from: number;
  readonly to: number;
  /** Most trades in the answer. */
  readonly limit: number;
  /** `next` of the page before. */
  readonly cursor?: string;
}

export interface LiveChartHistoryPage {
  readonly network: LiveChartNetwork;
  /** The level this page was read at. No trade in it is weaker. */
  readonly commitment: "confirmed" | "finalized";
  /** Newest first. The order inside one second is free. */
  readonly trades: readonly LiveChartTrade[];
  /** The source knows every trade from this block time on. 0 when it knows the whole history. */
  readonly since: number;
  /**
   * The source knows every trade up to this second, itself included. Never a guess: use an earlier time then.
   * Each page states its own: an older page may come from a source that lags more.
   */
  readonly through: number;
  /** Absent on the last page. */
  readonly next?: string;
}

/** Both calls only read. Each must stop when `signal` aborts. */
export interface LiveChartSource {
  history(request: LiveChartHistoryRequest, signal: AbortSignal): Promise<LiveChartHistoryPage>;
  /**
   * Resolves once the stream is open. `since` is the first block time from which it delivers every trade, or
   * null when nobody knows. Messages may come before that, and when one of them was lost, `since` does not count.
   * More than 60 seconds ahead of the clock, it is a failure, and the connection is opened anew.
   * An abort after that closes the stream. It must not reconnect by itself.
   */
  subscribe(
    request: { readonly network: LiveChartNetwork; readonly market: LiveChartMarket },
    onMessage: (message: LiveChartMessage) => void,
    signal: AbortSignal,
  ): Promise<{ readonly since: number | null }>;
}

/** Every number is a positive safe integer. */
export interface LiveChartLimits {
  /** Buckets in the window, the forming one included. At most MAX_BAR_SLOTS. */
  readonly maxBars: number;
  readonly maxTrades: number;
  /** Trades per history page. */
  readonly pageSize: number;
  /** Pages per history read. Together with `pageSize` this is the longest history that it loads. */
  readonly maxPages: number;
  /** The stream is stale when its clock is further behind. After as long without any message it is reopened. */
  readonly staleAfterSeconds: number;
  readonly requestTimeoutMs: number;
  /** The first wait before a retry. It doubles each time, up to `retryMaxMs`. */
  readonly retryBaseMs: number;
  readonly retryMaxMs: number;
}

export const LIVE_CHART_LIMITS: LiveChartLimits = Object.freeze({
  maxBars: 240,
  maxTrades: 10_000,
  pageSize: 500,
  maxPages: 20,
  staleAfterSeconds: 30,
  requestTimeoutMs: 15_000,
  retryBaseMs: 1_000,
  retryMaxMs: 30_000,
});

export interface LiveChartOptions {
  readonly network: LiveChartNetwork;
  readonly source: LiveChartSource;
  /** The time in Unix seconds, for example `() => Date.now() / 1000`. A clock that is minutes off hides live trades. */
  readonly now: () => number;
  readonly limits?: Partial<LiveChartLimits>;
  /** Called after each change. Read `view()` then. What it throws is ignored. */
  readonly onChange?: () => void;
  /** Hears of every failure, also of those that a retry repairs. The cause can name a URL: redact it before logging. */
  readonly onFailure?: (failure: { readonly source: "history" | "stream"; readonly cause: unknown }) => void;
  /** Resolves after `ms`, or as soon as `signal` aborts. Never rejects. The default uses setTimeout. */
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/**
 * read: a source said that it delivered every trade of the bucket, so far for the forming one.
 * pending: only the newest seconds are missing, and the stream is live.
 * gap: trades may be missing.
 */
export type LiveChartCoverage = "read" | "pending" | "gap";

/**
 * One bucket of the window. It is an `ObservedCandleLike`, so `observedStudySamples` takes the slots unchanged.
 * "no-observations" with coverage "read" means that no trade was reported. With any other coverage,
 * nobody knows. `finality` is "finalized" only for a closed bucket that is fully read, with every trade final.
 */
export interface LiveChartSlot extends ObservedCandleLike {
  readonly bar: BarClosure;
  readonly coverage: LiveChartCoverage;
  /** The bar that `buildCandles` makes, or null when no trade here has a price. */
  readonly candle: Readonly<Candle> | null;
  /** Trades without a price. They are missing from `candle`, but `volumeBase` counts them. */
  readonly unpricedTrades: number;
}

export interface LiveChartView {
  readonly network: LiveChartNetwork;
  readonly market: LiveChartMarket;
  readonly interval: Interval;
  /** Unix seconds. The last slot is the bucket that holds this time. */
  readonly asOf: number;
  /** loading: something is still to be read. failed: the last read failed, and a retry follows. */
  readonly history: "loading" | "ready" | "failed";
  /**
   * live: open, with a recent clock message. Nothing else may be shown as live.
   * connecting: not open, or open without a clock message since it opened or lost something.
   */
  readonly stream: "connecting" | "live" | "stale" | "closed";
  /** One per bucket, oldest first. */
  readonly slots: readonly LiveChartSlot[];
}

export interface LiveMarketChartSession {
  /**
   * Shows a market at an interval, and drops every answer to the selection before. A new interval keeps the
   * trades and the stream. The same selection again reads what is missing at once.
   */
  select(market: LiveChartMarket, interval: Interval): void;
  /** Null before the first selection and after `close`. Frozen. */
  view(): LiveChartView | null;
  /** Ends every request and the stream. */
  close(): void;
}

const NETWORKS: readonly unknown[] = ["devnet", "localnet", "synthetic"];
const RANK: Readonly<Record<LiveChartCommitment, number>> = Object.freeze({ processed: 0, confirmed: 1, finalized: 2 });
/** SPL token amounts are unsigned 64-bit integers. */
const MAX_AMOUNT = 2n ** 64n - 1n;
/** Longer than any event id. A signature has at most 88 characters. */
const MAX_TEXT_LENGTH = 256;
/** How far a block time may be ahead of the clock. */
const MAX_AHEAD_SECONDS = 60;
/** Later than the year 5000. A larger "now" is in milliseconds. */
const MAX_SECOND = 100_000_000_000;
/** Most rows or changes in one message. */
const MAX_MESSAGE_ITEMS = 10_000;
/** Most separate time spans to remember. */
const MAX_SPANS = 256;
/** setTimeout fires at once above this. */
const MAX_WAIT_MS = 2 ** 31 - 1;

/** Block times in seconds, both ends included. */
interface Span {
  readonly from: number;
  readonly to: number;
}

/** A trade of the market, copied out of the caller's object. */
interface HeldTrade {
  readonly id: string;
  readonly signature: string;
  readonly slot: number;
  readonly transactionIndex: number | undefined;
  readonly index: number;
  readonly timestamp: number;
  readonly commitment: LiveChartCommitment;
  readonly disputed: boolean;
  readonly baseSize: bigint;
  /** Undefined when the trade has no price. `unpriced` then says why. */
  readonly quoteSize: bigint | undefined;
  readonly price: number | undefined;
  readonly unpriced: "unknown-denomination" | "invalid-amount" | undefined;
  /** The feed's version when this copy arrived. */
  version: number;
}

/** What a source says about one id: a trade of this market, or that it belongs elsewhere: in another one, or in a dead block. */
type Reading = HeldTrade | {
  readonly id: string; readonly commitment: LiveChartCommitment; readonly timestamp: number; readonly elsewhere: true;
  readonly signature: unknown; readonly slot: unknown; readonly abandoned: boolean;
  /** Abandoned, but a trade of this market if its block is proven after all. */
  readonly unproven: boolean;
};

/** A row of the stream. A failed transaction traded nothing, but it can be the one that was awaited. */
type RowReading = Reading | { readonly failed: true; readonly signature: unknown; readonly slot: unknown };

/** The seconds that an awaited transaction can be in. Both ends are included. */
interface Awaited {
  readonly slot: number;
  readonly from: number;
  /** -1 once a row or a listing has told what the transaction did in its block. */
  to: number;
}

/** One connection of the stream. */
interface Link {
  /** Reports the end of the connection. */
  readonly end: () => void;
  ended: boolean;
  open: boolean;
  /** Whether a clock message came, so the source works. */
  proven: boolean;
  /** Messages so far. */
  heard: number;
  revision: number | undefined;
  /** The first second claimed by a clock message since the last revision came. A missing revision takes the claim back. */
  claimed: number | undefined;
  /** Whether messages were lost. The start that the source states on opening then proves nothing. */
  lost: boolean;
  /** What the stream awaits, as its last message says, by signature. A null-prototype record. */
  awaited: Record<string, Awaited>;
}

/** What is known about one market. */
interface Feed {
  readonly market: LiveChartMarket;
  readonly controller: AbortController;
  /** By id. A null-prototype record, so no id can reach Object.prototype. */
  readonly held: Record<string, HeldTrade>;
  count: number;
  /** The held trades in chart order, or undefined after a change. */
  ordered: readonly HeldTrade[] | undefined;
  version: number;
  /** Seconds that a source delivered in full, without the doubtful ones. */
  read: readonly Span[];
  /** Seconds whose trades came into doubt. Only the history can settle them. */
  doubtful: readonly Span[];
  /** Nothing at or before this second is held or taken. */
  floor: number;
  /** Seconds that a finalized listing covered, so no rollback reaches them. */
  settled: readonly Span[];
  link: Link | undefined;
  /** The first second that the stream has still to account for. Null: unknown until the next clock message. */
  next: number | null;
}

/** One selection. A later selection replaces it, and then nothing that belongs to it is used. */
interface Run {
  readonly feed: Feed;
  readonly interval: Interval;
  readonly controller: AbortController;
  /** Waits so far. 0 before the first read, which starts at once. */
  attempt: number;
  filling: boolean;
  failed: boolean;
  /** The history cannot give anything before this second. */
  reach: number;
  nap: AbortController | undefined;
  /** What the stream took back while a history read runs. The read may be older than that. */
  during: During | undefined;
}

interface During {
  /** The feed's version when the read began. */
  readonly version: number;
  readonly removed: Record<string, true>;
  removals: number;
  doubtful: readonly Span[];
  /** The lowest slot that the cluster went back to. */
  slot: number;
}

function isOrdinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function ordinal(value: unknown, what: string): number {
  if (!isOrdinal(value)) throw new RangeError(what + " must be a nonnegative safe integer");
  return value;
}

function name(value: unknown, what: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_TEXT_LENGTH) {
    throw new RangeError(what + " must be a string of 1 to " + MAX_TEXT_LENGTH + " characters");
  }
  return value;
}

function optionalName(value: unknown, what: string): string | undefined {
  return value === undefined ? undefined : name(value, what);
}

/** An unknown precision is undefined, whether the source said null or left it out. */
function precision(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isOrdinal(value) || value > 255) throw new RangeError("quote decimals must be an integer from 0 to 255");
  return value;
}

function fields(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) throw new TypeError(what + " must be an object");
  return value as Readonly<Record<string, unknown>>;
}

/** A copy of a list. Its length is read once and bounded, and its iterator is not used. */
function items(value: unknown, most: number, what: string): unknown[] {
  if (!Array.isArray(value)) throw new TypeError(what + " must be an array");
  const given = value as readonly unknown[];
  const count = given.length;
  if (count > most) throw new RangeError(what + " holds more than " + most + " entries");
  return Array.from({ length: count }, (_, at) => given[at]);
}

function amount(value: unknown, least: bigint, what: string): bigint {
  if (typeof value !== "bigint" || value < least || value > MAX_AMOUNT) {
    throw new RangeError(what + " must be a bigint from " + least + " to 2^64 - 1");
  }
  return value;
}

function commitmentOf(value: unknown): LiveChartCommitment {
  if (typeof value !== "string" || !Object.hasOwn(RANK, value)) throw new RangeError("unknown commitment");
  return value as LiveChartCommitment;
}

/** The awaited transactions that can be trades of this market. Reads each field once. */
function readAwaiting(value: unknown, market: LiveChartMarket, latest: number) {
  return (value === undefined ? [] : items(value, MAX_MESSAGE_ITEMS, "awaiting")).flatMap((entry) => {
    const { signature, slot, oldSlot, oldBlockTime, mints } = fields(entry, "awaited transaction");
    const reading = {
      signature: name(signature, "signature"), slot: ordinal(slot, "slot"), oldSlot: ordinal(oldSlot, "old slot"),
      oldTime: oldBlockTime === null ? undefined : ordinal(oldBlockTime, "old block time"),
    };
    if (reading.oldTime !== undefined && reading.oldTime > latest) throw new RangeError("an awaited trade is ahead of the clock");
    return mints === null || items(mints, MAX_MESSAGE_ITEMS, "mints").includes(market.mint) ? [reading] : [];
  });
}

/** The spans joined with [from, to]. They stay sorted and apart. */
function withSpan(spans: readonly Span[], from: number, to: number): readonly Span[] {
  if (from > to) return spans;
  const touching = spans.filter((span) => span.to >= from - 1 && span.from <= to + 1);
  return [
    ...spans.filter((span) => span.to < from - 1),
    { from: Math.min(from, touching[0]?.from ?? from), to: Math.max(to, touching.at(-1)?.to ?? to) },
    ...spans.filter((span) => span.from > to + 1),
  ];
}

/** The spans without [from, to]. */
function withoutSpan(spans: readonly Span[], from: number, to: number): readonly Span[] {
  if (from > to) return spans;
  return spans.flatMap((span) => span.to < from || span.from > to ? [span] : [
    ...(span.from < from ? [{ from: span.from, to: from - 1 }] : []),
    ...(span.to > to ? [{ from: to + 1, to: span.to }] : []),
  ]);
}

/** What the spans leave of [from, to]. */
function outside(spans: readonly Span[], from: number, to: number): readonly Span[] {
  return from > to ? [] : spans.reduce<readonly Span[]>((left, span) => withoutSpan(left, span.from, span.to), [{ from, to }]);
}

/** The newest spans that fit the bound. A read span that is forgotten counts as unread. */
function newest(read: readonly Span[]): readonly Span[] {
  return read.length > MAX_SPANS ? read.slice(-MAX_SPANS) : read;
}

/** The doubts joined with [from, to]. A doubt is never forgotten: over the bound, the two oldest become one. */
function withDoubt(doubtful: readonly Span[], from: number, to: number): readonly Span[] {
  const joined = withSpan(doubtful, from, to);
  return joined.length > MAX_SPANS ? [{ from: joined[0]!.from, to: joined[1]!.to }, ...joined.slice(2)] : joined;
}

/** The first second of [from, to] outside the spans, or undefined when they hold all of it. */
function firstOutside(spans: readonly Span[], from: number, to: number): number | undefined {
  let second = from;
  for (const span of spans) {
    if (span.from > second) break;
    if (span.to >= second) second = span.to + 1;
  }
  return second <= to ? second : undefined;
}

function holds(spans: readonly Span[], second: number): boolean {
  return firstOutside(spans, second, second) === undefined;
}

/** The last second of [from, to] outside the spans, or undefined when they hold all of it. */
function lastOutside(spans: readonly Span[], from: number, to: number): number | undefined {
  let second = to;
  for (const span of [...spans].reverse()) {
    if (span.to < second) break;
    if (span.from <= second) second = span.from - 1;
  }
  return second >= from ? second : undefined;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Block time, then the replay order of `@bark/stream`: an unknown position sorts last in its slot. */
function chartOrder(a: HeldTrade, b: HeldTrade): number {
  return a.timestamp - b.timestamp || a.slot - b.slot
    || (a.transactionIndex ?? Infinity) - (b.transactionIndex ?? Infinity) || 0
    || compareText(a.signature, b.signature) || a.index - b.index || compareText(a.id, b.id);
}

function checkedMarket(market: LiveChartMarket): LiveChartMarket {
  const given = fields(market, "market");
  const quoteDecimals = precision(given["quoteDecimals"]);
  const pool = optionalName(given["pool"], "market pool");
  const checked = { mint: name(given["mint"], "market mint"), quoteMint: name(given["quoteMint"], "market quote mint") };
  if (checked.mint === checked.quoteMint) throw new RangeError("a market needs two different mints");
  return Object.freeze({
    ...checked, ...(quoteDecimals === undefined ? {} : { quoteDecimals }), ...(pool === undefined ? {} : { pool }),
  });
}

function sameMarket(a: LiveChartMarket, b: LiveChartMarket): boolean {
  return a.mint === b.mint && a.quoteMint === b.quoteMint && a.quoteDecimals === b.quoteDecimals && a.pool === b.pool;
}

function checkedLimits(given: Partial<LiveChartLimits> = {}): LiveChartLimits {
  const limits = { ...LIVE_CHART_LIMITS, ...given };
  const most: Partial<Record<keyof LiveChartLimits, number>> = {
    maxBars: MAX_BAR_SLOTS, pageSize: MAX_MESSAGE_ITEMS, requestTimeoutMs: MAX_WAIT_MS, retryBaseMs: MAX_WAIT_MS,
    retryMaxMs: MAX_WAIT_MS, staleAfterSeconds: Math.floor(MAX_WAIT_MS / 1_000),
  };
  for (const key of Object.keys(LIVE_CHART_LIMITS) as (keyof LiveChartLimits)[]) {
    const value: unknown = limits[key];
    if (!isOrdinal(value) || value === 0 || value > (most[key] ?? Number.MAX_SAFE_INTEGER)) {
      throw new RangeError(key + " must be a positive integer" + (most[key] === undefined ? "" : " of at most " + most[key]));
    }
  }
  return limits;
}

/** Reads each field once. Throws when the row does not say what was traded where. */
function readTrade(row: unknown, market: LiveChartMarket, latest: number): Reading {
  const {
    id: givenId, signature, slot, transactionIndex, index, blockTime, commitment: level, disputed, abandoned, mint, pool,
    price, baseSize, quoteSize, quoteMint, quoteDecimals,
  } = fields(row, "trade");
  const id = name(givenId, "trade id");
  const commitment = commitmentOf(level);
  const [tradeMint, tradePool, tradeQuote] =
    [optionalName(mint, "trade mint"), optionalName(pool, "trade pool"), optionalName(quoteMint, "trade quote mint")];
  const timestamp = ordinal(blockTime, "block time");
  if (abandoned !== undefined && typeof abandoned !== "boolean") throw new TypeError("abandoned must be a boolean");
  const elsewhere = { id, commitment, timestamp, elsewhere: true, signature, slot, abandoned: abandoned === true, unproven: false } as const;
  if (elsewhere.abandoned) {
    // What the row leaves out can be this market's. No block is further ahead than `latest`.
    const foreign = (tradeMint ?? market.mint) !== market.mint
      || (market.pool !== undefined && (tradePool ?? market.pool) !== market.pool)
      || (price !== null && (tradeQuote ?? market.quoteMint) !== market.quoteMint);
    return { ...elsewhere, unproven: !foreign && timestamp <= latest };
  }
  if (tradeMint === undefined) throw new RangeError("a trade must name its mint");
  if (tradeMint !== market.mint) return elsewhere;
  if (market.pool !== undefined) {
    if (tradePool === undefined) throw new RangeError("a trade must name its pool when the market has one");
    if (tradePool !== market.pool) return elsewhere;
  }
  if (price !== null && !(typeof price === "number" && Number.isFinite(price) && price > 0)) {
    throw new RangeError("a trade price must be a positive number, or null when it is unknown");
  }
  const priced = price !== null && tradeQuote !== undefined;
  if (priced && tradeQuote !== market.quoteMint) return elsewhere;
  const decimals = precision(quoteDecimals);
  if (priced && decimals !== undefined && market.quoteDecimals !== undefined && decimals !== market.quoteDecimals) {
    throw new RangeError("a trade states another quote precision than its market");
  }
  if (disputed !== undefined && typeof disputed !== "boolean") throw new TypeError("disputed must be a boolean");
  if (timestamp > latest) throw new RangeError("a trade is ahead of the clock");
  const base = amount(baseSize, 1n, "base size");
  const quote = quoteSize === undefined ? undefined : amount(quoteSize, 0n, "quote size");
  if (priced && quote === undefined) throw new RangeError("a trade with a price needs its quote size");
  const exact = priced && quote !== undefined && quote > 0n;
  return {
    id, signature: name(signature, "signature"), slot: ordinal(slot, "slot"), index: ordinal(index, "trade index"),
    transactionIndex: transactionIndex === undefined ? undefined : ordinal(transactionIndex, "transaction index"),
    timestamp, commitment, disputed: disputed === true, baseSize: base,
    quoteSize: exact ? quote : undefined,
    price: exact ? ratioToNearestNumber(quote, base) : undefined,
    unpriced: exact ? undefined : priced ? "invalid-amount" : "unknown-denomination",
    version: 0,
  };
}

function readRow(row: unknown, market: LiveChartMarket, latest: number): RowReading {
  const given = fields(row, "row");
  if (given["outcome"] !== "failed") return readTrade(row, market, latest);
  return { failed: true, signature: given["signature"], slot: given["slot"] };
}

function ratioOf(trade: HeldTrade): ObservedPriceRatio {
  return Object.freeze({ numerator: String(trade.quoteSize), denominator: String(trade.baseSize) });
}

/** Whether another trade could really have come before or after it, at another price. */
function placeUncertain(trade: HeldTrade, others: readonly HeldTrade[]): boolean {
  return others.some((other) => other.slot === trade.slot && other.signature !== trade.signature
    && (other.transactionIndex === undefined || trade.transactionIndex === undefined
      || other.transactionIndex === trade.transactionIndex)
    && other.quoteSize! * trade.baseSize !== trade.quoteSize! * other.baseSize);
}

const NO_PRICES = Object.freeze({ open: null, high: null, low: null, close: null });

function slotOf(
  time: number, bar: BarClosure, coverage: LiveChartCoverage, trades: readonly HeldTrade[], candle: Candle | undefined,
): LiveChartSlot {
  const common = { time, bar, coverage };
  if (trades.length === 0) {
    return Object.freeze({
      ...common, status: "no-observations", finality: "unknown", orderingUncertain: false, priceStatus: "no-observations",
      volumeBase: null, priceRatios: NO_PRICES, candle: null, unpricedTrades: 0,
    });
  }
  const settled = bar === "closed" && coverage === "read"
    && trades.every((trade) => trade.commitment === "finalized" && !trade.disputed);
  const priced = trades.filter((trade) => trade.price !== undefined);
  const facts = {
    ...common, status: "observed", finality: settled ? "finalized" : "provisional",
    volumeBase: trades.reduce((sum, trade) => sum + trade.baseSize, 0n), unpricedTrades: trades.length - priced.length,
  } as const;
  const [first, last] = [priced[0], priced.at(-1)];
  if (first === undefined || last === undefined || candle === undefined) {
    const unknown = trades.some((trade) => trade.unpriced === "unknown-denomination");
    return Object.freeze({
      ...facts, orderingUncertain: false, priceStatus: unknown ? "unknown-denomination" : "invalid-amount",
      priceRatios: NO_PRICES, candle: null,
    });
  }
  // Exact comparison: two different ratios can round to the same float.
  const below = (a: HeldTrade, b: HeldTrade): boolean => a.quoteSize! * b.baseSize < b.quoteSize! * a.baseSize;
  const high = priced.reduce((best, trade) => (below(best, trade) ? trade : best));
  const low = priced.reduce((best, trade) => (below(trade, best) ? trade : best));
  return Object.freeze({
    ...facts, orderingUncertain: placeUncertain(first, priced) || placeUncertain(last, priced), priceStatus: "observed",
    priceRatios: Object.freeze({ open: ratioOf(first), high: ratioOf(high), low: ratioOf(low), close: ratioOf(last) }),
    candle: Object.freeze(candle),
  });
}

const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done) => {
  const end = (): void => { clearTimeout(timer); signal.removeEventListener("abort", end); done(); };
  const timer = setTimeout(end, ms);
  signal.addEventListener("abort", end, { once: true });
  if (signal.aborted) end();
});

/** Opens nothing before the first `select`. Throws RangeError on another network or a bad limit. */
export function createLiveMarketChartSession(options: LiveChartOptions): LiveMarketChartSession {
  const { network, source, now, onChange, onFailure, wait = pause } = options;
  if (!NETWORKS.includes(network)) {
    throw new RangeError("a live chart is for devnet, localnet or synthetic trades, got " + String(network));
  }
  const limits = checkedLimits(options.limits);
  let current: Run | undefined;
  let closed = false;
  /** Never moves back. */
  let asOf = 0;
  let shown: LiveChartView | undefined;

  function changed(): void {
    shown = undefined;
    try { onChange?.(); } catch { /* A broken page must not break its data. */ }
  }

  function failed(from: "history" | "stream", cause: unknown): void {
    try { onFailure?.({ source: from, cause }); } catch { /* As above. */ }
  }

  /** The local time. */
  function clock(): number {
    const time = Math.floor(now());
    if (!isOrdinal(time) || time > MAX_SECOND) throw new RangeError("now must return the time in Unix seconds");
    asOf = Math.max(asOf, time);
    return time;
  }

  function windowStart(run: Run): number {
    return Math.max(0, bucketStart(asOf, run.interval) - (limits.maxBars - 1) * INTERVAL_SECONDS[run.interval]);
  }

  function ordered(feed: Feed): readonly HeldTrade[] {
    return feed.ordered ??= Object.values(feed.held).sort(chartOrder);
  }

  function drop(feed: Feed, trade: HeldTrade): void {
    delete feed.held[trade.id];
    feed.count -= 1;
    feed.ordered = undefined;
  }

  /** The last second that a source has claimed, or -1. A loss clears `next`, but earlier claims stay in `read`. */
  function lastClaimed(feed: Feed): number {
    return Math.max((feed.next ?? 0) - 1, feed.read.at(-1)?.to ?? -1);
  }

  /** Counts [from, to] as read, except what is in doubt. */
  function cover(feed: Feed, from: number, to: number): void {
    const read = feed.doubtful.reduce<readonly Span[]>(
      (spans, doubt) => withoutSpan(spans, doubt.from, doubt.to), withSpan(feed.read, from, to));
    feed.read = newest(withoutSpan(read, 0, feed.floor));
  }

  function doubt(run: Run, from: number, to: number): void {
    const { feed, during } = run;
    feed.doubtful = withDoubt(feed.doubtful, from, to);
    feed.read = newest(withoutSpan(feed.read, from, to));
    if (during !== undefined) during.doubtful = withDoubt(during.doubtful, from, to);
  }

  /** Lets go of every second up to and including this one. */
  function raiseFloor(feed: Feed, second: number): void {
    if (second <= feed.floor) return;
    feed.floor = second;
    for (const trade of Object.values(feed.held)) if (trade.timestamp <= second) drop(feed, trade);
    feed.read = withoutSpan(feed.read, 0, second);
    feed.doubtful = withoutSpan(feed.doubtful, 0, second);
    feed.settled = withoutSpan(feed.settled, 0, second);
  }

  /** The first second that a block above this slot can have. Blocks above a slot are no older than any at or below it. */
  function firstAbove(feed: Feed, slot: number): number {
    return Object.values(feed.held).reduce((from, trade) => (trade.slot <= slot ? Math.max(from, trade.timestamp) : from),
      (feed.settled.at(-1)?.to ?? -1) + 1);
  }

  /** Takes the list of what the stream awaits. A transaction that left it without a row can still be in any of its seconds. */
  function expect(run: Run, link: Link, list: ReturnType<typeof readAwaiting>): void {
    const { feed } = run;
    const before = link.awaited;
    link.awaited = Object.create(null) as Record<string, Awaited>;
    for (const { signature, slot, oldSlot, oldTime } of list) {
      const known = before[signature];
      if (known?.slot === slot) {
        link.awaited[signature] = known;
        delete before[signature];
        continue;
      }
      const from = oldTime !== undefined && slot >= oldSlot ? oldTime : Math.min(oldTime ?? Infinity, firstAbove(feed, slot));
      // Its block exists already, so its time is no further ahead than any block time can be.
      const to = asOf + MAX_AHEAD_SECONDS;
      link.awaited[signature] = { slot, from, to };
      doubt(run, from, Math.min(to, lastClaimed(feed)));
    }
    for (const { from, to } of Object.values(before)) doubt(run, from, to);
  }

  /** Takes one copy of a trade, unless a better one is held already. `known` is what its sender knew at most. */
  function put(run: Run, reading: RowReading, known: number): void {
    const { feed } = run;
    const { signature, slot } = reading;
    const awaited = typeof signature === "string" ? feed.link?.awaited[signature] : undefined;
    if (awaited !== undefined && awaited.slot === slot) awaited.to = -1;
    if ("failed" in reading) return;
    const held = feed.held[reading.id];
    if (held !== undefined) {
      const stronger = RANK[reading.commitment] - RANK[held.commitment];
      if (stronger < 0 || (stronger === 0 && held.version > known)) return;
      drop(feed, held);
      // Another source had reported it, so one of them is wrong.
      if ("elsewhere" in reading && reading.abandoned) doubt(run, held.timestamp, held.timestamp);
    }
    if (reading.timestamp <= feed.floor) return;
    // The finalized chain was read here, and it does not hold this trade: it is from a dead fork.
    if (reading.commitment !== "finalized" && holds(feed.settled, reading.timestamp)) return;
    if ("elsewhere" in reading) {
      // It can be on the new fork. The stream may never send the proof, so the history has to tell.
      if (reading.unproven) doubt(run, reading.timestamp, reading.timestamp);
      return;
    }
    feed.version += 1;
    reading.version = feed.version;
    feed.held[reading.id] = reading;
    feed.count += 1;
    feed.ordered = undefined;
    asOf = Math.max(asOf, reading.timestamp);
    if (feed.count > limits.maxTrades) {
      // A tenth leaves at once, so that a full chart does not sort for every trade.
      const trades = ordered(feed);
      const keep = Math.max(1, Math.floor(limits.maxTrades * 0.9));
      raiseFloor(feed, trades[trades.length - keep - 1]!.timestamp);
    }
  }

  /** The stream says that a trade is gone, or not followed any more. `slot` is as in the change type. */
  function remove(run: Run, id: string, reason: string, slot?: number): void {
    const { feed, during } = run;
    const trade = feed.held[id];
    const elsewhere = reason === "evicted" && slot !== undefined && trade?.slot !== slot;
    const evicted = reason === "evicted" && !elsewhere;
    if (!evicted && during !== undefined) {
      during.removals += 1;
      // Too many to list. The read then brings in finalized trades only.
      if (during.removals > limits.maxTrades) during.slot = -1;
      else during.removed[id] = true;
    }
    if (trade === undefined || (evicted && trade.commitment === "finalized")) return;
    if (!evicted && trade.commitment !== "finalized") drop(feed, trade);
    const { timestamp } = trade;
    // It is in another block, and only the history can tell in which second.
    if (elsewhere || reason === "moved") {
      doubt(run, Math.min(timestamp, elsewhere ? firstAbove(feed, slot) : timestamp), Math.max(timestamp, lastClaimed(feed)));
    } else doubt(run, timestamp, timestamp);
  }

  function rollback(run: Run, slot: number): void {
    const { feed, during } = run;
    if (during !== undefined) during.slot = Math.min(during.slot, slot);
    let to = lastClaimed(feed);
    for (const trade of Object.values(feed.held)) {
      if (trade.slot <= slot) continue;
      to = Math.max(to, trade.timestamp);
      if (trade.commitment !== "finalized") drop(feed, trade);
    }
    doubt(run, firstAbove(feed, slot), to);
  }

  /**
   * Messages were lost, so any unfinalized trade may have changed, and the stream's claim starts anew.
   * `claimed` is the first second that they could belong to, when the stream claimed one since.
   */
  function lose(run: Run, claimed = Infinity): void {
    const { feed } = run;
    const times = ordered(feed).filter(({ commitment }) => commitment !== "finalized").map(({ timestamp }) => timestamp);
    const from = Math.min(claimed, times[0] ?? Infinity);
    const to = Math.max(times.at(-1) ?? 0, lastClaimed(feed));
    if (from <= to) doubt(run, from, to);
    feed.next = null;
    if (feed.link !== undefined) feed.link.lost = true;
  }

  /** Reads a whole message before anything changes. The result applies it. */
  function readMessage(run: Run, link: Link, message: unknown): () => void {
    const { feed } = run;
    const latest = clock() + MAX_AHEAD_SECONDS;
    const given = fields(message, "stream message");
    const status = given["status"];
    switch (status) {
      case "idle":
        return () => undefined;
      case "ended":
        return () => { link.end(); };
      case "clock": {
        const blockTime = ordinal(given["blockTime"], "clock");
        if (blockTime > latest) throw new RangeError("the stream is ahead of the clock");
        return () => {
          link.proven = true;
          if (feed.next !== null && blockTime < feed.next) return;
          if (feed.next !== null) {
            // An awaited trade was not delivered. A second that the history read ahead of the stream is known anyway.
            for (const { from, to } of Object.values(link.awaited)) {
              const unread = outside(feed.read, Math.max(from, feed.next), Math.min(to, blockTime));
              for (const span of unread) doubt(run, span.from, span.to);
            }
            cover(feed, feed.next, blockTime);
            link.claimed ??= feed.next;
          }
          feed.next = blockTime + 1;
          asOf = Math.max(asOf, blockTime);
        };
      }
      case "gap": {
        const [start, end] = [given["from"], given["to"]];
        const from = start === null ? 0 : ordinal(start, "gap start");
        const to = end === null ? null : ordinal(end, "gap end");
        if (to !== null && to < from) throw new RangeError("a gap ends before it starts");
        if (Math.max(from, to ?? 0) > latest) throw new RangeError("a gap is ahead of the clock");
        return () => {
          doubt(run, from, to ?? Math.max(from, lastClaimed(feed)));
          if (to === null) link.lost = true;
          if (feed.next !== null) feed.next = to === null ? null : Math.max(feed.next, to + 1);
        };
      }
      case "rollback": {
        const slot = ordinal(given["slot"], "rollback slot");
        return () => { rollback(run, slot); };
      }
      case "snapshot": {
        const { resync, snapshot } = given;
        const { network: from, revision: count, rows, awaiting } = fields(snapshot, "snapshot");
        if (typeof resync !== "boolean") throw new TypeError("resync must be a boolean");
        if (from !== network) throw new RangeError("the stream is on another network");
        const revision = ordinal(count, "revision");
        const readings = items(rows, MAX_MESSAGE_ITEMS, "snapshot").map((row) => readRow(row, feed.market, latest));
        const expected = readAwaiting(awaiting, feed.market, latest);
        return () => {
          if (resync && link.revision !== undefined && revision < link.revision) return;
          // The first read of a tape is no resync. After another tape's revisions, it says nothing about what those lacked.
          if (resync || link.revision !== undefined) {
            lose(run, link.claimed);
            const listed: Record<string, true> = Object.create(null) as Record<string, true>;
            for (const reading of readings) {
              if (!("failed" in reading) && !("elsewhere" in reading && reading.abandoned)) listed[reading.id] = true;
            }
            for (const trade of ordered(feed)) {
              if (trade.commitment !== "finalized" && listed[trade.id] !== true) remove(run, trade.id, "rolled-back");
            }
          }
          link.revision = revision;
          link.claimed = undefined;
          for (const reading of readings) put(run, reading, feed.version);
          expect(run, link, expected);
        };
      }
      case "updates": {
        const steps = items(given["updates"], MAX_MESSAGE_ITEMS, "updates").map((update) => {
          const { revision, changes, awaiting } = fields(update, "update");
          return {
            revision: ordinal(revision, "revision"),
            changes: items(changes, MAX_MESSAGE_ITEMS, "changes").map((change) => {
              const { type, row, id, reason, slot } = fields(change, "change");
              if (type === "set") return readRow(row, feed.market, latest);
              if (type !== "remove") throw new RangeError("unknown change");
              return {
                gone: name(id, "trade id"), reason: name(reason, "reason"),
                landed: slot === undefined ? undefined : ordinal(slot, "slot"),
              };
            }),
            expected: readAwaiting(awaiting, feed.market, latest),
          };
        });
        return () => {
          for (const { revision, changes, expected } of steps) {
            // An earlier snapshot already contains it.
            if (link.revision !== undefined && revision <= link.revision) continue;
            if (revision > (link.revision ?? 0) + 1) lose(run, link.claimed);
            link.revision = revision;
            link.claimed = undefined;
            for (const change of changes) {
              if ("gone" in change) remove(run, change.gone, change.reason, change.landed);
              else put(run, change, feed.version);
            }
            expect(run, link, expected);
          }
        };
      }
      default:
        throw new RangeError("unknown stream message");
    }
  }

  function receive(feed: Feed, link: Link, message: LiveChartMessage): void {
    const run = current;
    if (run === undefined || run.feed !== feed || feed.link !== link) return;     // from an earlier market or connection
    link.heard += 1;
    let apply: () => void;
    try {
      apply = readMessage(run, link, message);
    } catch (cause) {
      // Nobody knows what it said, so it counts as lost.
      apply = () => { lose(run); failed("stream", cause); };
    }
    const behind = feed.next === null;
    apply();
    if (behind && feed.next !== null) hurry(run);
    changed();
    start(run);
  }

  /** Races an answer against the time limit. An abort of `signal` ends the wait at once. */
  async function inTime<T>(ask: () => Promise<T>, signal: AbortSignal): Promise<T> {
    const timer = new AbortController();
    const stop = (): void => { timer.abort(); };
    signal.addEventListener("abort", stop, { once: true });
    try {
      const answer = (async () => ask())();
      const late = wait(limits.requestTimeoutMs, timer.signal).then(() => { throw new Error("the source did not answer in time"); });
      return await Promise.race([answer, late]);
    } finally {
      signal.removeEventListener("abort", stop);
      stop();
    }
  }

  function delay(attempt: number): number {
    return Math.min(limits.retryMaxMs, limits.retryBaseMs * 2 ** Math.min(attempt - 1, 31));
  }

  /** Keeps the stream of one market open. */
  async function connect(feed: Feed): Promise<void> {
    const { market, controller: { signal } } = feed;
    for (let attempt = 0; !signal.aborted; attempt += 1) {
      if (attempt > 0) await wait(delay(attempt), signal);
      if (signal.aborted) return;
      const controller = new AbortController();
      let resolve = (): void => undefined;
      const over = new Promise<void>((done) => { resolve = done; });
      const link: Link = {
        end: () => { link.ended = true; resolve(); }, ended: false, open: false, proven: false, heard: 0, revision: undefined,
        claimed: undefined, lost: false, awaited: Object.create(null) as Record<string, Awaited>,
      };
      const stop = (): void => { controller.abort(); link.end(); };
      signal.addEventListener("abort", stop, { once: true });
      feed.link = link;
      changed();
      try {
        const { since } = await inTime(
          () => source.subscribe({ network, market }, (message) => { receive(feed, link, message); }, controller.signal),
          controller.signal);
        if (signal.aborted) return;
        if (since !== null && ordinal(since, "stream start") > clock() + MAX_AHEAD_SECONDS) {
          throw new RangeError("the stream starts ahead of the clock");
        }
        link.open = true;
        // After an early clock message, the claim starts behind that one. After an early loss, behind the next one.
        if (feed.next === null && !link.lost) feed.next = since;
        if (current !== undefined) { hurry(current); start(current); }
        changed();
        for (let heard = -1; !link.ended && heard !== link.heard;) {
          heard = link.heard;
          await Promise.race([over, wait(limits.staleAfterSeconds * 1_000, controller.signal)]);
          if (signal.aborted) return;
        }
        if (!link.ended) throw new Error("the stream was silent for too long");
      } catch (cause) {
        if (signal.aborted) return;
        failed("stream", cause);
      } finally {
        signal.removeEventListener("abort", stop);
        controller.abort();
      }
      if (link.proven) attempt = 0;
      feed.link = undefined;
      if (current?.feed === feed) { lose(current, link.claimed); expect(current, link, []); start(current); }
      changed();
    }
  }

  /** The unread seconds that the history can still give, from the oldest to the newest one. */
  function wanted(run: Run): Span | undefined {
    const { feed } = run;
    const oldest = Math.max(windowStart(run), run.reach, feed.floor + 1);
    // A live stream delivers the newest seconds itself.
    const last = streamStatus(feed) === "live" && feed.next !== null ? Math.min(asOf, feed.next - 1) : asOf;
    const from = firstOutside(feed.read, oldest, last);
    const to = lastOutside(feed.read, oldest, last);
    return from === undefined || to === undefined ? undefined : { from, to };
  }

  function readPage(answer: unknown, feed: Feed, before: number, latest: number) {
    const { network: from, commitment: level, trades, since, through, next } = fields(answer, "history page");
    if (from !== network) throw new RangeError("the history is on another network");
    const commitment = commitmentOf(level);
    if (commitment === "processed") throw new RangeError("a history listing must be confirmed or finalized");
    let oldest = before;
    const readings = items(trades, limits.pageSize, "history page").map((row) => {
      const reading = readTrade(row, feed.market, latest);
      if (RANK[reading.commitment] < RANK[commitment]) throw new RangeError("a trade is weaker than its listing");
      if (reading.timestamp > oldest) throw new RangeError("the history must be newest first");
      oldest = reading.timestamp;
      return reading;
    });
    return {
      commitment, readings, oldest, next: optionalName(next, "history cursor"),
      since: ordinal(since, "history start"), through: ordinal(through, "history end"),
    };
  }

  /** One listing over [span.from, span.to]. What each page proves counts at once. */
  async function load(run: Run, span: Span, controller: AbortController): Promise<void> {
    const { feed } = run;
    const during: During =
      { version: feed.version, removed: Object.create(null) as Record<string, true>, removals: 0, doubtful: [], slot: Infinity };
    run.during = during;
    let cursor: string | undefined;
    let top = span.to;
    let bottom = span.to + 1;
    let oldest = Infinity;
    // The seconds of all pages count together, so one confirmed page makes the whole listing confirmed.
    let final = true;
    for (let page = 0; page < limits.maxPages; page += 1) {
      const answer = await inTime(() => source.history({
        network, market: feed.market, from: span.from, to: span.to, limit: limits.pageSize,
        ...(cursor === undefined ? {} : { cursor }),
      }, controller.signal), controller.signal);
      if (run !== current) return;
      const { commitment, readings, next, ...bounds } = readPage(answer, feed, oldest, clock() + MAX_AHEAD_SECONDS);
      oldest = bounds.oldest;
      // A page that ends below the one before it leaves unread seconds between them. The claim goes on under those.
      if (bounds.through < bottom - 1) top = bounds.through;
      for (const reading of readings) {
        // The listing may be older than a removal by the stream. A finalized trade is certain.
        const outdated = reading.commitment !== "finalized"
          && (during.removed[reading.id] === true || (!("elsewhere" in reading) && reading.slot > during.slot));
        if (outdated) doubt(run, reading.timestamp, reading.timestamp);
        else put(run, reading, during.version);
      }
      const start = Math.max(span.from, bounds.since);
      const done = next === undefined || oldest < start;
      // The oldest second of a page can go on in the next one.
      bottom = done ? start : Math.max(start, Math.min(bottom, oldest + 1));
      final &&= commitment === "finalized";
      if (bottom <= top) {
        for (const trade of Object.values(feed.held)) {
          if (trade.commitment !== "finalized" && trade.timestamp >= bottom && trade.timestamp <= top
            && (final || trade.version <= during.version)) drop(feed, trade);
        }
        feed.doubtful = withoutSpan(feed.doubtful, bottom, top);
        if (final) feed.settled = newest(withSpan(feed.settled, bottom, top));
        else for (const { from, to } of during.doubtful) feed.doubtful = withDoubt(feed.doubtful, from, to);
        cover(feed, bottom, top);
      }
      changed();
      if (run !== current) return;
      if (done || bottom <= feed.floor) break;
      cursor = next;
    }
    run.reach = Math.max(run.reach, bottom > span.from ? bottom : 0);
  }

  /** Reads the history until nothing is wanted any more. */
  async function fill(run: Run): Promise<void> {
    while (run === current && wanted(run) !== undefined) {
      if (run.attempt > 0) {
        const nap = run.nap = new AbortController();
        await wait(delay(run.attempt), nap.signal);
        run.nap = undefined;
        // Hurried: the wait starts again, but it is a short one now.
        if (nap.signal.aborted) continue;
      }
      clock();
      const span = run === current ? wanted(run) : undefined;
      if (span === undefined) break;
      run.attempt += 1;
      const controller = new AbortController();
      const stop = (): void => { controller.abort(); };
      run.controller.signal.addEventListener("abort", stop, { once: true });
      try {
        await load(run, span, controller);
        run.failed = false;
      } catch (cause) {
        if (run !== current) return;
        run.failed = true;
        failed("history", cause);
      } finally {
        run.during = undefined;
        run.controller.signal.removeEventListener("abort", stop);
        controller.abort();
      }
      if (run === current) changed();
    }
    run.failed = false;
    // Without a live stream there is always more to read, so the waits go on growing.
    if (streamStatus(run.feed) === "live") run.attempt = 1;
  }

  function start(run: Run): void {
    if (run !== current || run.filling || wanted(run) === undefined) return;
    run.filling = true;
    fill(run).then(() => {
      run.filling = false;
      if (run !== current) return;
      changed();
      start(run);
    }, (cause: unknown) => {
      run.filling = false;
      run.failed = true;
      failed("history", cause);
    });
  }

  /** Cuts a long wait to the shortest one, because the chance is better now. */
  function hurry(run: Run): void {
    if (run.attempt <= 1) return;
    run.attempt = 1;
    run.nap?.abort();
  }

  function leave(run: Run): void {
    run.controller.abort();
    run.nap?.abort();
  }

  function streamStatus(feed: Feed): LiveChartView["stream"] {
    if (feed.link === undefined) return "closed";
    if (!feed.link.open || !feed.link.proven || feed.next === null) return "connecting";
    return asOf - (feed.next - 1) > limits.staleAfterSeconds ? "stale" : "live";
  }

  function draw(run: Run): LiveChartView {
    const { feed, interval } = run;
    const size = INTERVAL_SECONDS[interval];
    const stream = streamStatus(feed);
    const trades = ordered(feed);
    const { market: { quoteMint, quoteDecimals } } = feed;
    const priced = trades.flatMap(({ timestamp, price, baseSize, quoteSize }): Trade[] =>
      price === undefined || quoteSize === undefined ? [] : [{
        timestamp, price, baseSize, quoteSize, quoteMint, ...(quoteDecimals === undefined ? {} : { quoteDecimals }),
      }]);
    const candles = buildCandles(priced, interval);
    const slots: LiveChartSlot[] = [];
    let at = 0;
    let bar = 0;
    for (let time = windowStart(run); time <= asOf; time += size) {
      const first = at;
      while (at < trades.length && trades[at]!.timestamp < time + size) at += 1;
      const candle = candles[bar]?.time === time ? candles[bar++] : undefined;
      const unread = firstOutside(feed.read, time, Math.min(asOf, time + size - 1));
      const coverage = unread === undefined ? "read"
        : stream === "live" && feed.next !== null && unread >= feed.next ? "pending" : "gap";
      slots.push(slotOf(time, barClosureAt(time, interval, asOf), coverage, trades.slice(first, at), candle));
    }
    const history = run.failed ? "failed" : wanted(run) === undefined ? "ready" : "loading";
    return Object.freeze({ network, market: feed.market, interval, asOf, history, stream, slots: Object.freeze(slots) });
  }

  return {
    select(market, interval) {
      if (closed) throw new Error("the live chart is closed");
      const next = checkedMarket(market);
      if (!isInterval(interval)) throw new RangeError("unsupported candle interval");
      clock();
      const before = current;
      const kept = before !== undefined && sameMarket(before.feed.market, next) ? before.feed : undefined;
      if (before !== undefined) {
        leave(before);
        if (kept === undefined) before.feed.controller.abort();
      }
      const feed: Feed = kept ?? {
        market: next, controller: new AbortController(), held: Object.create(null) as Record<string, HeldTrade>, count: 0,
        ordered: undefined, version: 0, read: [], doubtful: [], floor: -1, settled: [], link: undefined, next: null,
      };
      // A wider window may need trades that were let go. They come from the history again.
      feed.floor = -1;
      const run: Run = {
        feed, interval, controller: new AbortController(), attempt: 0, filling: false, failed: false, reach: 0,
        nap: undefined, during: undefined,
      };
      current = run;
      raiseFloor(feed, windowStart(run) - 1);
      if (kept === undefined) void connect(feed).catch((cause: unknown) => { failed("stream", cause); });
      start(run);
      changed();
    },

    view() {
      if (current === undefined) return null;
      clock();
      if (shown === undefined || shown.asOf !== asOf) {
        raiseFloor(current.feed, windowStart(current) - 1);
        shown = draw(current);
        start(current);
      }
      return shown;
    },

    close() {
      if (current !== undefined) {
        leave(current);
        current.feed.controller.abort();
      }
      closed = true;
      current = undefined;
      shown = undefined;
    },
  };
}

/**
 * Draws a view with `renderCandlesSvg`, on a time axis. A bucket without a bar keeps its empty place, a gap is
 * shaded, and the caption says "live" only while the stream is. Without any bar, a text says
 * what is known: trades without a price, unknown trades, or none.
 */
export function renderLiveMarketChart(view: LiveChartView, options: Omit<RenderOptions, "window"> = {}): string {
  const { slots, interval, network, stream, history } = view;
  const candles = slots.flatMap(({ candle }): Candle[] => (candle === null ? [] : [{ ...candle }]));
  assertCandles(candles);
  const unknown = slots.filter(({ coverage }) => coverage === "gap").map(({ time }) => time);
  const unpricedTrades = slots.reduce((sum, slot) => sum + slot.unpricedTrades, 0);
  const caption = [
    network + " " + interval,
    stream === "live" ? "live" : "not live: stream " + stream,
    ...(history === "ready" ? [] : ["history " + history]),
    ...(unknown.length === 0 ? [] : [unknown.length + " of " + slots.length + " buckets have gaps"]),
  ].join(" - ");
  return renderCandlesSvg(candles, {
    ...options,
    window: { from: slots[0]!.time, step: INTERVAL_SECONDS[interval], count: slots.length, unknown, unpricedTrades, caption },
  });
}
