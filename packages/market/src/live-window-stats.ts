/**
 * Recent volume, price change and ranking inputs of live tokens, from final trades only.
 *
 *   const read = readSoFar();        // From the host, before the model is read. See `LiveReadSpan`.
 *   const stats = liveWindowStats(feed.read(), { asOf: read.to.blockTime, windowSeconds: 3_600, read, firstSeenAt });
 *   rankTrending(stats.tokens.map(token => token.ranking), stats.asOf, policy);   // With the same `windowSeconds`.
 *
 * A figure is exact only if no trade of its window can be missing. In every other case it is unknown, and it says how
 * much was seen at least. Trades can be missing for four reasons, and `missing` names those that apply:
 *
 * - `not-read`: the host does not say that all was read.
 * - `gap`: the feed reports that it may have missed something there.
 * - `cut`: the model keeps only the newest trades of a token, and older ones of this window may be gone.
 * - `unreadable-trade`: a trade was seen there, but not what it did. No sum has its amounts.
 *
 * Gaps and cuts are known by slot, but a window by its time. Block times never fall from one slot to the next. So a trade of
 * any token shows on which side of a window the slots before or after it lie. What no trade places counts as inside.
 *
 * An unknown figure never becomes a ranking input. So a busy token whose oldest trades were cut is left out of a ranking
 * with a reason, and does not look as if its trading had slowed down. Nobody can pay for a better place: the ranking
 * inputs are only counts and sums of trades, plus the age of the token.
 *
 * Amounts are in raw units and cover every venue that the feed reads. Who may see a token is up to the caller, who
 * knows the listings and compliance rules. This module has no network, clock or kept state.
 */
import type { LiveProject, LiveReadModel, LiveTradeFact, Observed, ProjectId } from "@bark/projection";
import type { MarketPriceRatio } from "./candles.js";
import type { TrendingTokenStats, TrendingVolumeWindow } from "./trending.js";

/** A block. The time is in Unix seconds. */
export interface LiveBlock { readonly slot: number; readonly blockTime: number }

/**
 * All blocks from one to another that every source of the feed has read in full. The slowest source decides.
 *
 * Each final trade in them must be in the model, in one of its gaps, or cut by it. The model cannot promise that itself. A
 * trade of one program does not show how far another source got. And a transaction that the decoder could not read
 * is only a number in `LiveProjectionStatus`, so a span must not hold one.
 *
 * Take the span first and the model second. The other way round, the model could lack some of what the span promises.
 */
export interface LiveReadSpan {
  readonly from: LiveBlock;
  readonly to: LiveBlock;
}

export interface LiveWindowStatsOptions {
  /** The end of the current window, in Unix seconds. After `read.to.blockTime`, no figure there can be exact. */
  readonly asOf: number;
  /** The length of the current window and of the one before. */
  readonly windowSeconds: number;
  /** Null when the host does not know. Then no figure is exact at all. */
  readonly read: LiveReadSpan | null;
  /** When the token was created or first seen, in Unix seconds, from a record that is older than this feed. Null when
   * unknown. The model cannot answer that: an old token looks new to a feed that just started. */
  readonly firstSeenAt: (id: ProjectId) => number | null;
}

/** `atLeast` is a lower bound. It is null when nothing was seen, which is not the same as zero. */
export type LiveFigure<T extends number | bigint> =
  | { readonly status: "exact"; readonly value: T }
  | { readonly status: "unknown"; readonly atLeast: T | null };

export type LiveMissingReason = "not-read" | "gap" | "cut" | "unreadable-trade";

export interface LiveWindow {
  /** Unix seconds. The window holds `from` and not `to`. */
  readonly from: number;
  readonly to: number;
  /** Why trades may be missing. Empty when all are there. */
  readonly missing: readonly LiveMissingReason[];
  readonly trades: LiveFigure<number>;
  /** Raw units of the token. */
  readonly baseVolume: LiveFigure<bigint>;
  /** What all trades seen here were paid in. Null without a trade, when they differ, or when one of them says nothing. */
  readonly quoteMint: string | null;
  /** Raw units of `quoteMint`. */
  readonly quoteVolume: LiveFigure<bigint>;
  /** Wallets, not people. */
  readonly uniqueBuyers: LiveFigure<number>;
  /** The most that one wallet bought and sold here, in raw units of `quoteMint`. */
  readonly largestWalletQuote: LiveFigure<bigint>;
  readonly priceChange: LivePriceChange;
}

/** The price of one trade, in raw quote units for each raw unit of the token. */
export interface LivePricePoint extends LiveBlock { readonly price: MarketPriceRatio }

/**
 * From the first to the last trade inside the window. As in price-change.ts, no older price is carried in.
 *
 * `change` is (last - first) / first in lowest terms, with the sign in the numerator.
 * `one-trade` means that there is a price but nothing to compare it with, which is not a change of 0%.
 * `order-unknown` means that nothing proves which trade was the first or the last, and their prices differ.
 */
export type LivePriceChange =
  | { readonly status: "exact"; readonly change: MarketPriceRatio; readonly quoteMint: string; readonly first: LivePricePoint; readonly last: LivePricePoint }
  | { readonly status: "unknown"; readonly reason: "missing-trades" | "no-trades" | "one-trade" | "order-unknown" | "no-price" | "no-common-quote" };

export interface LiveTokenWindowStats {
  readonly id: ProjectId;
  readonly current: LiveWindow;
  readonly previous: LiveWindow;
  /** For `scoreTrendingToken`. Only exact figures get in. All others are null, which that function reads as unknown. */
  readonly ranking: TrendingTokenStats;
}

export interface LiveWindowStats {
  /** Of the model. */
  readonly revision: number;
  readonly asOf: number;
  readonly windowSeconds: number;
  /** Each token with a final trade, in the model's order. Nothing is known here about any other. */
  readonly tokens: readonly LiveTokenWindowStats[];
}

type Trade = Observed<LiveTradeFact>;
/** What the model holds of one token. */
interface FinalTrades {
  readonly id: ProjectId;
  readonly asset: TrendingTokenStats["asset"];
  /** In replay order. */
  readonly trades: readonly Trade[];
  /** The slots of the trades that could not be read. */
  readonly unreadable: readonly (number | null)[];
  /** Trades up to this slot may be gone. It is -1 if none is. */
  readonly cutThrough: number;
}
/** One end of a window. All slots up to `before` are earlier, and all from `after` on are not. */
interface Edge {
  readonly time: number;
  readonly before: number;
  readonly after: number;
}

function inconsistent(): never { throw new Error("Inconsistent live read model"); }
const isWhole = (value: unknown, least = 0): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= least;

/** Reads each field once. */
function blockOf({ slot, blockTime }: LiveBlock): LiveBlock {
  if (!isWhole(slot) || !isWhole(blockTime)) throw new RangeError("A read span needs whole slots and block times");
  return { slot, blockTime };
}

/** Null for a token that only a confirmed transaction has shown. */
function finalTrades(id: ProjectId, project: LiveProject, model: Pick<LiveReadModel, "network" | "chain">): FinalTrades | null {
  if (!Object.isFrozen(project) || project.synthetic !== false || project.id !== id || project.network !== model.network) return inconsistent();
  const { tokenId, tradeHistory, unavailableEvents, evidenceReferences } = project.finalized;
  const trades = tradeHistory.status === "observed" ? tradeHistory.value : [];
  if ([tokenId, tradeHistory, ...trades, ...unavailableEvents].some(fact => fact.commitment !== "finalized")) return inconsistent();
  if (tokenId.status !== "observed") return null;
  const { chain, address } = tokenId.value;
  if (chain !== model.chain || chain + ":" + address !== id) return inconsistent();
  // Only a readable trade brings the label that says if older ones were cut.
  const isUncut = tradeHistory.status === "observed" && tradeHistory.coverage === "partial";
  // The feed can also let a whole token go. When it is back, a slow source can still bring an older trade, so the oldest one
  // proves nothing. The first to arrive does: nothing that went is newer. If several may have been first, the newest of them counts.
  // Trades of one delivery share their time, and a replayed one has its block time, which is a whole second. Only a fix in the feed
  // can close two rare cases: the first was a confirmed trade that is gone again, or a late one was seen before the token went.
  const shown = [...evidenceReferences, ...project.confirmed.evidenceReferences], isReplayed = (at: string): boolean => at.endsWith(".000Z");
  const firstLive = shown.map(one => one.observedAt).filter(at => !isReplayed(at)).sort()[0];
  const newestFirst = shown.reduce((newest, { slot, observedAt: at }) => isReplayed(at) || at === firstLive ? Math.max(newest, slot) : newest, -1);
  return { id, asset: { chain, address }, trades, unreadable: unavailableEvents.map(event => event.slot), cutThrough: isUncut ? -1 : evidenceReferences.length === 0 ? Infinity : newestFirst };
}

function edgeAt(time: number, blocks: readonly LiveBlock[]): Edge {
  let before = -1, after = Infinity;
  for (const { slot, blockTime } of blocks) {
    if (blockTime < time) before = Math.max(before, slot);
    else after = Math.min(after, slot);
  }
  // If block times contradict the slots, neither side reaches past that.
  return { time, before: Math.min(before, after - 1), after: Math.max(after, before + 1) };
}

function figure<T extends number | bigint>(value: T, isExact: boolean): LiveFigure<T> {
  return isExact ? { status: "exact", value } : { status: "unknown", atLeast: value > 0 ? value : null };
}
const exactOnly = <T extends number | bigint>(given: LiveFigure<T>): T | null => given.status === "exact" ? given.value : null;

/** Whether anything proves that `one` came before `other`, which follows it in the list. */
function isInOrder({ slot, programId, source, value: one }: Trade, other: Trade): boolean {
  if (slot !== other.slot) return one.blockTime <= other.value.blockTime;
  // Each decoder counts the trades of a transaction from zero, so two of them prove no order.
  if (one.signature === other.value.signature) return programId === other.programId && source === other.source;
  return one.transactionIndex !== undefined && other.value.transactionIndex !== undefined && one.transactionIndex !== other.value.transactionIndex;
}

interface Price { readonly quote: bigint; readonly base: bigint; readonly mint: string | undefined }
function priceOf({ value: { quoteSize, baseSize, quoteMint } }: Trade): Price | null {
  return quoteSize.status === "observed" && quoteSize.value > 0n && baseSize > 0n ? { quote: quoteSize.value, base: baseSize, mint: quoteMint } : null;
}
function isSamePrice(one: Trade, other: Trade): boolean {
  const a = priceOf(one), b = priceOf(other);
  return a !== null && b !== null && a.mint === b.mint && a.quote * b.base === b.quote * a.base;
}
function ratio(numerator: bigint, denominator: bigint): MarketPriceRatio {
  return { numerator: numerator.toString(), denominator: denominator.toString() };
}

/** Takes the trades of a window in replay order. */
function priceChangeOf(trades: readonly Trade[], isAll: boolean): LivePriceChange {
  const first = trades[0], last = trades[trades.length - 1];
  const unknown = (reason: Extract<LivePriceChange, { readonly status: "unknown" }>["reason"]) => ({ status: "unknown", reason }) as const;
  if (!isAll) return unknown("missing-trades");
  if (first === undefined || last === undefined) return unknown("no-trades");
  if (first === last) return unknown("one-trade");
  if (!trades.every(trade => (trade === first || isInOrder(first, trade) || isSamePrice(first, trade)) &&
      (trade === last || isInOrder(trade, last) || isSamePrice(trade, last)))) return unknown("order-unknown");
  const was = priceOf(first), is = priceOf(last);
  if (was === null || is === null) return unknown("no-price");
  if (was.mint === undefined || was.mint !== is.mint) return unknown("no-common-quote");
  const difference = is.quote * was.base - was.quote * is.base, whole = was.quote * is.base;
  let divisor = whole, rest = difference < 0n ? -difference : difference;
  while (rest !== 0n) [divisor, rest] = [rest, divisor % rest];
  const point = ({ slot, value: { blockTime } }: Trade, { quote, base }: Price): LivePricePoint => ({ slot, blockTime, price: ratio(quote, base) });
  return { status: "exact", change: ratio(difference / divisor, whole / divisor), quoteMint: was.mint, first: point(first, was), last: point(last, is) };
}

function windowOf(token: FinalTrades, start: Edge, end: Edge, gaps: readonly { readonly from: number; readonly to: number }[], isRead: boolean): LiveWindow {
  const mayTouch = (from: number, to: number): boolean => to > start.before && from < end.after;
  const seen = token.trades.filter(({ value: { blockTime } }) => blockTime >= start.time && blockTime < end.time);
  // Bytes after the known layout mean that the venue program may have changed. Its amounts then prove nothing at all.
  const counted = seen.filter(({ value }) => value.layout === undefined);
  const reasons: Readonly<Record<LiveMissingReason, boolean>> = {
    "not-read": !isRead,
    gap: gaps.some(({ from, to }) => mayTouch(from, to)),
    cut: mayTouch(0, token.cutThrough),
    "unreadable-trade": counted.length < seen.length || token.unreadable.some(slot => slot === null || mayTouch(slot, slot)),
  };
  const missing = (Object.keys(reasons) as LiveMissingReason[]).filter(reason => reasons[reason]);

  const quoteMint = counted[0]?.value.quoteMint ?? null;
  const isOneMint = counted.every(({ value }) => value.quoteMint === quoteMint);
  /** Raw quote units by wallet, and the wallets that bought. */
  const moved: Record<string, bigint> = Object.create(null), bought: Record<string, true> = Object.create(null);
  let base = 0n, quote = 0n, isPriced = isOneMint, hasWallets = true, hasBuyers = true;
  for (const { value: { baseSize, quoteSize, side, trader } } of counted) {
    base += baseSize;
    const paid = quoteSize.status === "observed" ? quoteSize.value : null, isSell = side.status === "observed" && side.value === "sell";
    if (paid === null) isPriced = false;
    quote += paid ?? 0n;
    if (trader === undefined) hasWallets = false;
    else moved[trader] = (moved[trader] ?? 0n) + (paid ?? 0n);
    if (isSell) continue;
    if (trader === undefined || side.status !== "observed") hasBuyers = false;
    else bought[trader] = true;
  }
  const largest = Object.values(moved).reduce((most, amount) => amount > most ? amount : most, 0n);
  const isAll = missing.length === 0, inQuote = (value: bigint, isExact: boolean) => figure(isOneMint ? value : 0n, isAll && isExact);
  return {
    from: start.time, to: end.time, missing,
    trades: figure(counted.length, isAll), baseVolume: figure(base, isAll),
    quoteMint: isOneMint ? quoteMint : null, quoteVolume: inQuote(quote, isPriced),
    uniqueBuyers: figure(Object.keys(bought).length, isAll && hasBuyers), largestWalletQuote: inQuote(largest, isPriced && hasWallets),
    priceChange: priceChangeOf(counted, isAll),
  };
}

/**
 * The stats of every token with a final trade in `model`.
 *
 * It throws when the options are not usable, when the model is not a live one of devnet or localnet, and when a token in
 * it has facts of another token or commitment. What is merely missing never throws.
 */
export function liveWindowStats(model: LiveReadModel, options: LiveWindowStatsOptions): LiveWindowStats {
  const { asOf, windowSeconds, read: span, firstSeenAt } = options;
  if (!isWhole(windowSeconds, 1) || !isWhole(asOf, 2 * windowSeconds)) throw new RangeError("Live window stats need whole seconds and room for two windows");
  if (typeof firstSeenAt !== "function") throw new TypeError("Live window stats need a lookup of when a token was first seen");
  const read = span && { from: blockOf(span.from), to: blockOf(span.to) };
  if (read && (read.from.slot > read.to.slot || read.from.blockTime > read.to.blockTime)) throw new RangeError("A read span ends before it starts");
  const { synthetic, network, chain, revision, projects, streamCoverage } = model;
  if (synthetic !== false || (network !== "devnet" && network !== "localnet") || chain !== "solana-" + network)
    throw new TypeError("Live window stats need a live devnet or localnet model");

  // Without a coverage report, a gap can be anywhere.
  const gaps = streamCoverage.find(stream => stream.commitment === "finalized")?.gaps ?? [{ from: 0, to: Infinity }];
  const found = [...projects].flatMap(([id, project]) => finalTrades(id, project, { network, chain }) ?? []);
  const blocks = [...(read ? [read.from, read.to] : []),
    ...found.flatMap(({ trades }) => trades.map(({ slot, value: { blockTime } }) => ({ slot, blockTime })))];
  const oldest = edgeAt(asOf - 2 * windowSeconds, blocks), middle = edgeAt(asOf - windowSeconds, blocks), newest = edgeAt(asOf, blocks);
  // A block before the start can share the second of `read.from`, so that second is not proven to be read in full.
  const isRead = (start: Edge, end: Edge): boolean => read !== null && read.from.blockTime < start.time && read.to.blockTime >= end.time;

  return { revision, asOf, windowSeconds, tokens: found.map(token => {
    const current = windowOf(token, middle, newest, gaps, isRead(middle, newest)), previous = windowOf(token, oldest, middle, gaps, isRead(oldest, middle));
    const known = firstSeenAt(token.id);
    if (known !== null && !isWhole(known)) throw new RangeError("The time a token was first seen must be whole Unix seconds or null");
    const volume = ({ quoteVolume, largestWalletQuote, quoteMint }: LiveWindow): TrendingVolumeWindow =>
      ({ volumeQuote: exactOnly(quoteVolume), largestWalletVolumeQuote: exactOnly(largestWalletQuote), quoteMint });
    return { id: token.id, current, previous, ranking: {
      asset: token.asset,
      // A trade from before that time shows that the token is older than the host knew.
      firstObservedAt: known === null ? null : Math.min(known, token.trades[0]?.value.blockTime ?? known),
      current: { ...volume(current), trades: exactOnly(current.trades), uniqueBuyers: exactOnly(current.uniqueBuyers) },
      previous: volume(previous),
    } };
  }) };
}
