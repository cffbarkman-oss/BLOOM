/**
 * Marketplace fills in the wallet activity: the live buys and sells of the wallets on one user's own list.
 *
 * Three parts have to agree before a row states anything.
 * - The fill tape of the stream package knows how a trade stands now, and what its order still wants. Not who traded.
 * - The source events say who traded. A fill without such an event is counted in `unattributedFills`. It is not listed.
 * - The tracking store decides which finalized trades exist. The source cannot make a trade final on its own.
 *
 * When two of them contradict each other, the row stays, but every label and amount in it reads "unknown". The trade may
 * have happened, so this is neither a failure nor a zero, and no reason to trade again.
 *
 * One row is one trade of a transaction, not the sum of its trades. The tape's own limit bounds the list. The tape is
 * asked again at each read. Nothing is fetched, kept, signed or sent. The portfolio store decides who may read.
 */
import { isDeepStrictEqual } from "node:util";
import type { EventSource, FixtureEvent } from "@bark/projection";
import { chainEvents, pageRequest, plainObject, replayedId, replayedTrades, seconds, statesActivity, walletActivityFeed,
  walletTradeFreshness, type TradeEvidence, type WalletActivityFeedPage, type WalletFeedClock, type WalletFeedFreshness,
  type WalletFeedSide } from "./activity-feed.js";
import { PortfolioStore, type PortfolioHolding } from "./portfolio.js";
import { conflictingCopies, isWalletAddress, WalletTrackingInputError, type WalletTrackingStore } from "./store.js";
import type { TrackedWallet, TrackingChain, WalletActivity } from "./types.js";

type Unknown = "unknown";

const NETWORKS = ["devnet", "localnet"] as const;
const SIDES = ["buy", "sell", "unknown"] as const;
const FILLED = ["partial", "full", "unknown"] as const;
const LANDED = ["processed", "confirmed", "finalized"] as const;
const STATUSES = [...LANDED, "stale", "rolled-back"] as const;
/** Under these labels the tape still runs, so it vouches for the status of each fill. */
const CURRENT_TAPE_LABELS = ["live", "partial", "awaiting", "rolled-back"] as const;
/** - `partial`: the feed has a gap. The fills that the gap leaves in doubt read stale on the tape itself.
 * - `empty`: no trades. `unknown`: no fills either, but nobody can say whether there were trades. */
const TAPE_LABELS = [...CURRENT_TAPE_LABELS, "stale", "empty", "unknown"] as const;

/** One fill as the tape gives it. Null always means unknown. */
export interface MarketplaceTapeFill {
  /** The canonical event identifier: signature, source, "trade" and index. */
  readonly id: string;
  readonly signature: string;
  readonly source: string;
  readonly index: number;
  readonly slot: number;
  readonly blockTime: number;
  readonly mint: string | null;
  readonly side: WalletFeedSide;
  readonly filled: (typeof FILLED)[number];
  readonly status: (typeof STATUSES)[number];
  readonly baseSize: bigint;
  readonly quoteSize: bigint | null;
  readonly quoteMint: string | null;
  readonly quoteDecimals: number | null;
  readonly remainingBaseSize: bigint | null;
  readonly remainingQuoteSize: bigint | null;
  readonly disputed: boolean;
  readonly layout: "extended-unknown" | null;
  readonly simulated: boolean;
}

/** The slot ranges that the feed of the tape did not read, ends included. A null side is open. An empty list says that
 * nothing is known to be missing. "unknown" says that the host cannot tell. */
export type MarketplaceTapeGaps = readonly { readonly from: number | null; readonly to: number | null }[] | "unknown";

/** What this view needs of a fill tape, with the oldest fill first. The tape of the stream package fits as it is. A type
 * check in the tests keeps it so. The tape judges the gaps, so it has to throw on a range that it cannot read. */
export interface MarketplaceFillReader {
  fills(maxAgeMs: number, gaps: MarketplaceTapeGaps): {
    readonly network: string;
    readonly freshness: { readonly label: (typeof TAPE_LABELS)[number]; readonly ageMs: number | null };
    readonly fills: readonly MarketplaceTapeFill[];
  };
}

/** - `processed`, `confirmed`: the block that holds the trade can still be rolled back.
 * - `finalized`: the tape or the tracking store has the trade as final.
 * - `stale`: the tape is too old, or its feed has a gap at or after the trade. A rollback may have been missed.
 * - `rolled-back`: the block was abandoned. The amounts say what was undone. It is no completed trade.
 * - `unknown`: the tape, the source and the store contradict each other. */
export type WalletMarketplaceFillStatus = MarketplaceTapeFill["status"] | Unknown;

/** One marketplace trade of a tracked wallet. Amounts are exact, in base units. */
export interface WalletMarketplaceFill {
  readonly synthetic: true;
  readonly id: string;
  readonly signature: string;
  readonly trackingId: string;
  readonly address: string;
  readonly mint: string;
  /** From the portfolio, to print the token amounts. */
  readonly decimals: number | Unknown;
  readonly side: WalletFeedSide;
  readonly status: WalletMarketplaceFillStatus;
  /** Partial when the order wanted more than this trade gave. Full only while a known, current trade completed it. */
  readonly filled: MarketplaceTapeFill["filled"];
  readonly baseUnits: bigint | Unknown;
  readonly quoteUnits: bigint | Unknown;
  readonly quoteMint: string | Unknown;
  readonly quoteDecimals: number | Unknown;
  /** What the order still wanted after this trade, in the token that it was sized in. */
  readonly remainingBaseUnits: bigint | Unknown;
  readonly remainingQuoteUnits: bigint | Unknown;
  readonly blockTime: number | Unknown;
  /** The age of the trade at the reader's clock. Unknown for a trade that was undone or is contradicted. */
  readonly freshness: WalletFeedFreshness;
  /** What the portfolio last saw of the token in the wallet, also tokens from elsewhere. Stale above the age limit, and
   * when it was not seen after the second of the trade: it may not count the trade then. */
  readonly balance: { readonly baseUnits: bigint; readonly observedAt: number; readonly freshness: "fresh" | "stale" } | Unknown;
  /** The decoder met bytes that it does not know, so the venue program may have changed. */
  readonly layout: MarketplaceTapeFill["layout"];
  /** True for a made-up trade. It never happened on a chain. */
  readonly simulated: boolean;
}

export interface WalletMarketplaceFillPage {
  readonly synthetic: true;
  readonly network: (typeof NETWORKS)[number];
  /** The tape as a whole. Show it with the list: an empty list on a stale, partial or unknown tape tells the user nothing. */
  readonly tape: { readonly label: (typeof TAPE_LABELS)[number]; readonly ageMs: number | Unknown };
  /** Latest first, in the order of the tape. */
  readonly fills: readonly WalletMarketplaceFill[];
  /** Fills on the tape whose trader is not known: no source event names one, or its copies contradict each other.
   * Any of them may be a trade of these wallets. */
  readonly unattributedFills: number;
  /** What the tracking store has on finalized trades of these wallets, marketplace or not. It is never complete. */
  readonly history: Omit<WalletActivityFeedPage, "synthetic" | "items" | "nextCursor">;
}

const MAX_PAGE = 200;
const MAX_FILLS = 100000;
const UNKNOWN_FACTS = {
  side: "unknown", status: "unknown", filled: "unknown", baseUnits: "unknown", quoteUnits: "unknown", quoteMint: "unknown",
  quoteDecimals: "unknown", remainingBaseUnits: "unknown", remainingQuoteUnits: "unknown", blockTime: "unknown",
  freshness: "unknown", balance: "unknown",
} as const;

function fail(message: string, code: WalletTrackingInputError["code"] = "bad_request"): never {
  throw new WalletTrackingInputError(code, message);
}
const oneOf = <T extends string>(known: readonly T[], value: unknown): value is T => known.some(each => each === value);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const textOrNull = (value: unknown): value is string | null => value === null || typeof value === "string";
const unitsOrNull = (value: unknown): value is bigint | null => value === null || (typeof value === "bigint" && value >= 0n);

/** Takes a detached plain value, so a second read of a field gives what was checked. */
function checkedFill(value: unknown): MarketplaceTapeFill {
  if (!plainObject(value)) fail("Invalid marketplace fill");
  const { id, signature, source, index, slot, blockTime, mint, side, filled, status, baseSize, quoteSize, quoteMint,
    quoteDecimals, remainingBaseSize, remainingQuoteSize, disputed, layout, simulated } = value;
  if (typeof id !== "string" || typeof signature !== "string" || typeof source !== "string" || !count(index) ||
      id !== signature + ":" + source + ":trade:" + index || !count(slot) || !seconds(blockTime) || !textOrNull(mint) ||
      !oneOf(SIDES, side) || !oneOf(FILLED, filled) || !oneOf(STATUSES, status) ||
      baseSize === null || !unitsOrNull(baseSize) || !unitsOrNull(quoteSize) || !textOrNull(quoteMint) ||
      !(quoteDecimals === null || (count(quoteDecimals) && quoteDecimals <= 255)) ||
      !unitsOrNull(remainingBaseSize) || !unitsOrNull(remainingQuoteSize) || typeof disputed !== "boolean" ||
      !(layout === null || layout === "extended-unknown") || typeof simulated !== "boolean") {
    fail("Invalid marketplace fill");
  }
  return value as unknown as MarketplaceTapeFill;
}

/** One checked and detached read of the tape, with each fill once. Two versions of one fill make it disputed. */
function tapeRead(tape: MarketplaceFillReader, gaps: MarketplaceTapeGaps, chain: TrackingChain,
  { maxAgeSeconds }: WalletFeedClock):
  Pick<WalletMarketplaceFillPage, "network" | "tape"> & { readonly fills: readonly MarketplaceTapeFill[] } {
  // The tape takes no limit of zero.
  const read: unknown = structuredClone(tape.fills(Math.max(1, maxAgeSeconds * 1000), gaps));
  if (!plainObject(read) || !plainObject(read.freshness) || !Array.isArray(read.fills)) fail("Invalid marketplace fill tape");
  const { network, freshness: { label, ageMs } } = read;
  if (!oneOf(NETWORKS, network) || chain !== "solana-" + network) fail("The marketplace fill tape is of another network");
  if (!oneOf(TAPE_LABELS, label) || !(ageMs === null || Number.isFinite(ageMs))) fail("Invalid marketplace fill tape");
  if (read.fills.length > MAX_FILLS) fail("Marketplace fill capacity reached", "conflict");
  const byId: Record<string, MarketplaceTapeFill> = Object.create(null);
  for (const value of read.fills as readonly unknown[]) {
    const fill = checkedFill(value);
    const known = byId[fill.id];
    byId[fill.id] = known === undefined || isDeepStrictEqual(known, fill) ? fill : { ...known, disputed: true };
  }
  return { network, tape: Object.freeze({ label, ageMs: (ageMs as number | null) ?? "unknown" }), fills: Object.values(byId) };
}

/** The wallets on the user's own list. Null for a deleted subject, as history() answers. */
function readableWallets(portfolio: PortfolioStore, userId: string): readonly TrackedWallet[] | null {
  portfolio.privacyTrackingIds(userId); // It applies the privacy gate, also when the list is empty.
  const wallets = portfolio.tracking.owned(userId);
  return wallets.some(({ id }) => portfolio.history(userId, id) === null) ? null : wallets;
}

/** The source events of these fills. A finalized copy replaces the confirmed ones. The earliest observation is first. */
function eventsOf(fills: readonly MarketplaceTapeFill[], observed: readonly FixtureEvent[]): readonly FixtureEvent[] {
  const onTape: Record<string, true | undefined> = Object.create(null);
  for (const { id } of fills) onTape[id] = true;
  const trades = observed.filter(event => onTape[replayedId(event)] === true);
  const finalized: Record<string, true | undefined> = Object.create(null);
  for (const event of trades) if (event.commitment === "finalized") finalized[replayedId(event)] = true;
  return trades.filter(event => event.commitment === "finalized" || finalized[replayedId(event)] !== true)
    .sort((a, b) => a.observedAt < b.observedAt ? -1 : a.observedAt > b.observedAt ? 1 : 0);
}

/** The finalized trades that the store lists for one wallet, by event identifier, back to a slot. */
function listedTrades(tracking: WalletTrackingStore, userId: string, trackingId: string, fromSlot: number) {
  const listed: Record<string, WalletActivity | undefined> = Object.create(null);
  for (let page = tracking.activity(userId, trackingId, { limit: MAX_PAGE }); page !== null;) {
    for (const activity of page.items) listed[activity.provenance.eventId] = activity;
    const last = page.items.at(-1);
    page = page.nextCursor === undefined || last === undefined || last.provenance.slot < fromSlot ? null
      : tracking.activity(userId, trackingId, { limit: MAX_PAGE, cursor: page.nextCursor });
  }
  return listed;
}

/** The tape and the source describe the same trade. What one of them does not state contradicts nothing. */
function sameTrade(fill: MarketplaceTapeFill, { event, side, baseSize, quoteSize, quoteMint }: TradeEvidence): boolean {
  return fill.slot === event.slot && fill.blockTime === event.blockTime && fill.baseSize === baseSize &&
    (fill.mint === null || fill.mint === event.mint) &&
    (fill.side === "unknown" || side === "unknown" || fill.side === side) &&
    (fill.quoteSize === null || fill.quoteSize === quoteSize) &&
    (fill.quoteMint === null || quoteMint === undefined || fill.quoteMint === quoteMint);
}

function balanceOf(holding: PortfolioHolding | undefined, blockTime: number,
  { asOf, maxAgeSeconds }: WalletFeedClock): WalletMarketplaceFill["balance"] {
  if (holding === undefined || holding.amountBaseUnits === "unknown") return "unknown";
  const { amountBaseUnits, observedAt } = holding;
  return Object.freeze({ baseUnits: BigInt(amountBaseUnits), observedAt,
    freshness: observedAt <= blockTime || asOf - observedAt > maxAgeSeconds ? "stale" : "fresh" });
}

/** `activity` is the store's own finalized record of the trade, if it lists one. */
function fillRow(fill: MarketplaceTapeFill, evidence: TradeEvidence, wallet: TrackedWallet, activity: WalletActivity | undefined,
  holding: PortfolioHolding | undefined, tapeIsCurrent: boolean, clock: WalletFeedClock): WalletMarketplaceFill {
  const { id, signature, layout, simulated, remainingBaseSize: base, remainingQuoteSize: quote } = fill;
  const { event } = evidence;
  const labels = { synthetic: true, id, signature, trackingId: wallet.id, address: wallet.address, mint: event.mint,
    decimals: holding?.decimals ?? "unknown", layout, simulated } as const;
  const final = event.commitment === "finalized" || activity !== undefined;
  if (fill.disputed || !sameTrade(fill, evidence) ||
      (final && (fill.status === "rolled-back" || activity === undefined || !statesActivity(evidence, activity)))) {
    return Object.freeze({ ...labels, ...UNKNOWN_FACTS });
  }
  // No rollback undoes a finalized trade, so it outlives a tape that stopped. Nothing else does.
  const status = final ? "finalized"
    : !tapeIsCurrent && (fill.status === "processed" || fill.status === "confirmed") ? "stale" : fill.status;
  const undone = status === "rolled-back";
  const age = walletTradeFreshness(activity ?? { blockTime: event.blockTime, provenance: { observedAt: event.observedAt } }, clock);
  const open = fill.filled === "partial" || (base !== null && base > 0n) || (quote !== null && quote > 0n);
  return Object.freeze({
    ...labels, side: fill.side, status,
    filled: open ? "partial" : (base !== null || quote !== null) && oneOf(LANDED, status) ? "full" : "unknown",
    baseUnits: fill.baseSize, quoteUnits: fill.quoteSize ?? "unknown", quoteMint: fill.quoteMint ?? "unknown",
    quoteDecimals: fill.quoteDecimals ?? "unknown", remainingBaseUnits: base ?? "unknown", remainingQuoteUnits: quote ?? "unknown",
    blockTime: fill.blockTime, freshness: undone ? "unknown" : status === "stale" && age === "fresh" ? "stale" : age,
    // Seen before the rollback, a balance can still count the undone trade.
    balance: undone ? "unknown" : balanceOf(holding, fill.blockTime, clock),
  });
}

/** The marketplace buys and sells on the tape by wallets on the user's own list, latest first. Null for a deleted subject.
 * Pass the source that the tracking store was refreshed from, the reader's clock and age limit, and the gaps in the feed
 * of the tape. Missing gaps are refused, because they must not pass for none. A malformed fill refuses the whole request.
 * So does a tape of another network. */
export function walletMarketplaceFills(portfolio: PortfolioStore, userId: string, source: EventSource,
  tape: MarketplaceFillReader, freshness: WalletFeedClock, gaps: MarketplaceTapeGaps): WalletMarketplaceFillPage | null {
  if (!(portfolio instanceof PortfolioStore)) throw new TypeError("Expected a portfolio store");
  if (readableWallets(portfolio, userId) === null) return null;
  const { clock } = pageRequest({ freshness });
  if (clock === null) fail("Marketplace fills need the reader's clock");
  if (gaps !== "unknown" && !Array.isArray(gaps)) fail("Marketplace fills need the gaps of the tape, or \"unknown\"");
  const { tracking } = portfolio;
  const observed = chainEvents(tracking.chain, source);
  const { network, tape: tapeSummary, fills } = tapeRead(tape, gaps, tracking.chain, clock);
  // The source and the tape are the host's code. So whether the user may still read is asked again after they ran.
  const wallets = readableWallets(portfolio, userId);
  if (wallets === null) return null;

  const events = eventsOf(fills, observed);
  const disputed = conflictingCopies(events);
  const stated = replayedTrades(events.filter(event => !disputed.has(replayedId(event))));
  const own: Record<string, TrackedWallet | undefined> = Object.create(null);
  for (const wallet of wallets) own[wallet.address] = wallet;
  const traded = fills.flatMap(fill => {
    const evidence = stated[fill.id];
    const wallet = own[evidence?.trader ?? ""];
    return evidence === undefined || wallet === undefined ? [] : [{ fill, evidence, wallet }];
  });
  const fromSlot = traded.reduce((oldest, { evidence }) => Math.min(oldest, evidence.event.slot), Infinity);
  const factsOf = ({ id }: TrackedWallet) => ({ listed: listedTrades(tracking, userId, id, fromSlot),
    holdings: portfolio.view(userId, id, clock.asOf)?.holdings ?? [] });
  const facts: Record<string, ReturnType<typeof factsOf> | undefined> = Object.create(null);
  const tapeIsCurrent = oneOf(CURRENT_TAPE_LABELS, tapeSummary.label);
  const latestFirst = traded.reverse().map(({ fill, evidence, wallet }) => {
    const { listed, holdings } = facts[wallet.id] ??= factsOf(wallet);
    const holding = holdings.find(({ mint }) => mint === evidence.event.mint);
    return fillRow(fill, evidence, wallet, listed[fill.id], holding, tapeIsCurrent, clock);
  });

  const { synthetic, items: _items, nextCursor: _nextCursor, ...history } =
    walletActivityFeed(tracking, userId, { synthetic: true, read: () => events }, { limit: 1, freshness: clock });
  return Object.freeze({
    synthetic, network, tape: tapeSummary, fills: Object.freeze(latestFirst),
    unattributedFills: fills.filter(({ id }) => !isWalletAddress(stated[id]?.trader)).length, history: Object.freeze(history),
  });
}
