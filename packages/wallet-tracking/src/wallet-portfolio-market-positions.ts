/**
 * Marketplace positions in a portfolio: what one tracked wallet bought and sold through the devnet marketplace, per token,
 * with the exact amount left, what it cost and how far that can be relied on.
 *
 * Two parts of the portfolio have to agree.
 * - The marketplace trades (market-activity.ts) give the amounts and the cost. Each one needs finalized evidence.
 * - The wallet's balance (portfolio.ts) shows that the tokens are still there. A trade cannot show that.
 *
 * A position is "completed" only when every recorded trade is proven, and a fresh balance covers what is left.
 * One trade without proof makes the amounts unknown. The sum of the others would look exact, but be wrong.
 *
 * A trade stays true, however old it is. So the age of a position counts from the balance. Without a balance it counts
 * from the newest trade. The portfolio's own age limit holds here too. A reader can only ask for a shorter one.
 * So a position is never completed by a balance that the portfolio calls stale.
 *
 * Read-only: nothing is fetched, kept, signed or sent. The caller holds the last view and passes it to the next read.
 * If that read fails, the answer is the last view again, labelled stale. The portfolio store decides each time who may read.
 */
import { projectEvents, type EventSource } from "@bark/projection";
import { chainEvents, pageRequest, plainObject, type WalletFeedClock } from "./activity-feed.js";
import { marketWallet, MAX_UNITS, ownRecords, provenTrades, type MarketTradeRecord, type ProvenTrade } from "./market-activity.js";
import type { PortfolioHolding, PortfolioStore } from "./portfolio.js";
import { isWalletAddress, WalletTrackingInputError } from "./store.js";
import type { WalletActivityPage } from "./types.js";
import { walletStats } from "./wallet-stats.js";

type Unknown = "unknown";

/** - `completed`: no reason against the position was found. It is never proof that the host recorded every trade.
 * - `stale`: the facts are whole, but old or from an earlier read.
 * - `partial`: some of the facts are missing or do not fit together. Those are "unknown", never zero.
 * - `unknown`: no trade of the position is proven. */
export type PortfolioMarketPositionStatus = "completed" | "stale" | "partial" | "unknown";

/** Every reason why a position is not completed, with the status it gives. The first reason in this order that
 * applies decides the status: missing facts outrank old ones. */
export const PORTFOLIO_MARKET_POSITION_REASONS = Object.freeze({
  /** None of its recorded trades has sufficient finalized evidence. They may still have happened. */
  "trades-unproven": "unknown",
  /** Some of its recorded trades have none. */
  "trades-incomplete": "partial",
  /** At some point more was sold than bought, so some of the tokens came from elsewhere. */
  "sells-exceed-buys": "partial",
  /** Two trades share a block, and nothing says which came first. Or their block times contradict their slots. */
  "order-unknown": "partial",
  /** A purchase does not name the token that paid for it, or two purchases name different ones. */
  "quote-unknown": "partial",
  "decimals-unknown": "partial",
  /** The portfolio has no usable balance of the token. */
  "balance-unknown": "partial",
  /** The wallet holds less than what is left. Tokens went out some other way. */
  "balance-below-amount": "partial",
  /** The newest read failed or brought older evidence. These facts are from an earlier one. */
  "refresh-failed": "stale",
  /** The balance is above the age limit, or not later than the newest trade. Without a balance, that trade is above the limit. */
  "stale-evidence": "stale",
} as const satisfies Record<string, PortfolioMarketPositionStatus>);
export type PortfolioMarketPositionReason = keyof typeof PORTFOLIO_MARKET_POSITION_REASONS;

/** What was paid for the tokens that are left. */
export interface PortfolioMarketCost {
  readonly quoteMint: string;
  /** Exact quote base units, as decimal text. What was bought first counts as sold first, as in walletStats(). */
  readonly amountBaseUnits: string;
  /** The trades do not state the fees of the venue and the network. The amount is what they state, and nothing is added. */
  readonly otherFees: Unknown;
}

/** One token that the wallet traded through the marketplace. Amounts are exact base units, as decimal text. */
export interface PortfolioMarketPosition {
  readonly synthetic: true;
  readonly network: "devnet";
  readonly mint: string;
  readonly status: PortfolioMarketPositionStatus;
  /** In PORTFOLIO_MARKET_POSITION_REASONS order. Empty exactly when the status is "completed". */
  readonly reasons: readonly PortfolioMarketPositionReason[];
  /** Bought minus sold. An exact "0" means that everything bought was sold again. */
  readonly amountBaseUnits: string | Unknown;
  readonly boughtBaseUnits: string | Unknown;
  readonly soldBaseUnits: string | Unknown;
  readonly decimals: number | Unknown;
  readonly cost: PortfolioMarketCost | Unknown;
  /** All tokens of this mint that the portfolio saw in the wallet, also those from elsewhere. */
  readonly balance: { readonly amountBaseUnits: string; readonly observedAt: number } | Unknown;
  readonly recordedTrades: number;
  readonly provenTrades: number;
  /** Block time of the newest proven trade, in Unix seconds. */
  readonly tradedAt: number | Unknown;
  readonly barkFeeBps: 0;
}

/** Every position, latest record first. The coverage is the tracking store's own. It is never complete, so an empty
 * list does not prove that the wallet has no position. */
export interface PortfolioMarketPositions
  extends Pick<WalletActivityPage, "coverage" | "window" | "gaps" | "gapsTruncated" | "attributionCoverage"> {
  readonly synthetic: true;
  readonly network: "devnet";
  readonly trackingId: string;
  readonly address: string;
  /** "completed" and "stale" need every position to be whole. "unknown" when none is proven, or there is none. */
  readonly status: PortfolioMarketPositionStatus;
  /** The reader's clock for this answer. */
  readonly asOf: number;
  /** The limit that was applied: the smaller of the reader's and the portfolio's own. */
  readonly maxAgeSeconds: number;
  /** The reader's clock when these facts were read. Earlier than `asOf` when a refresh failed since. */
  readonly readAt: number;
  readonly refreshFailed: boolean;
  /** Highest finalized slot in the source of these facts. Null when it had none. */
  readonly evidenceSlot: number | null;
  readonly positions: readonly PortfolioMarketPosition[];
}

export interface PortfolioMarketPositionsOptions {
  /** All of the host's records, as for portfolioMarketActivity(). They may name any wallet and token.
   * A trade that is left out here is not part of the position. */
  readonly records: readonly MarketTradeRecord[];
  /** The reader's clock and age limit. A limit above the portfolio's own is lowered to that one. */
  readonly freshness: WalletFeedClock;
  /** The previous answer for this wallet, unchanged. It is given again, labelled stale, when this read fails or brings
   * older evidence. Without it, a read that fails throws. Leave it out to start afresh, as after a network reset. */
  readonly last?: PortfolioMarketPositions | null;
}

/** What the evidence says about a position, whatever its age. */
type Facts = Omit<PortfolioMarketPosition, "status" | "reasons">;
type Reasons = Readonly<Partial<Record<PortfolioMarketPositionReason, boolean>>>;
type Read = Omit<PortfolioMarketPositions, "status" | "asOf" | "maxAgeSeconds" | "refreshFailed" | "positions">;

const OPTION_KEYS: readonly PropertyKey[] = ["records", "freshness", "last"];
const REASONS = Object.keys(PORTFOLIO_MARKET_POSITION_REASONS) as readonly PortfolioMarketPositionReason[];
/** Marks a view that this module made. The view is frozen, so its facts are still the ones that were read.
 * A copy lacks the mark. */
const MADE_HERE = Symbol("portfolio market positions");

function fail(message: string): never {
  throw new WalletTrackingInputError("bad_request", message);
}

/** What one proven purchase paid. Null unless all its trades name the same token for that. */
function paidFor({ fills }: ProvenTrade): { readonly mint: string; readonly units: bigint } | null {
  let mint: string | undefined;
  let units = 0n;
  for (const { event } of fills) {
    const history = projectEvents({ synthetic: true, read: () => [event] }).projects.get(event.projectId)?.finalized.tradeHistory;
    const trade = history?.status === "observed" ? history.value[0]?.value : undefined;
    // A trade without a quote token could have been paid in anything, so it is not taken for SOL.
    if (!isWalletAddress(trade?.quoteMint) || (mint !== undefined && trade.quoteMint !== mint)) return null;
    mint = trade.quoteMint;
    units += trade.quoteSize;
  }
  return mint === undefined || units > MAX_UNITS ? null : { mint, units };
}

/** The transaction's place in its block. Unknown when its trades do not agree on one. */
function placeOf({ fills }: ProvenTrade): number | Unknown {
  const [place, ...others] = fills.flatMap(({ event }) => event.transactionIndex ?? []);
  return place === undefined || others.some(other => other !== place) ? "unknown" : place;
}

function total(trades: readonly { readonly units: bigint }[]): bigint {
  return trades.reduce((sum, { units }) => sum + units, 0n);
}

/** The amounts and the cost of a position, from all of its trades. */
function holdingOf(address: string, mint: string, trades: readonly ProvenTrade[],
): Pick<Facts, "amountBaseUnits" | "boughtBaseUnits" | "soldBaseUnits" | "cost"> & { readonly found: Reasons } {
  const purchases = trades.filter(({ record }) => record.side === "buy");
  const bought = total(purchases);
  const sold = total(trades) - bought;
  const payments = purchases.flatMap(purchase => paidFor(purchase) ?? []);
  const quoteMint = payments[0]?.mint;
  const quoted = quoteMint !== undefined && payments.length === purchases.length && payments.every(payment => payment.mint === quoteMint);

  // walletStats() has the package's only rule for which tokens a sale takes first. One transaction is one purchase here.
  // Each sale is passed on as if it brought in nothing. So its result is minus the cost of the tokens that it took.
  // The token that it was made for does not matter.
  let sales: Pick<ReturnType<typeof walletStats>, "realizedPnlQuoteUnits" | "unknownReasons">;
  let next = 0;
  try {
    sales = walletStats(address, trades.map((trade, at) => ({
      synthetic: true, id: "trade-" + at, chain: "solana-devnet", address, mint, side: trade.record.side, baseUnits: trade.units,
      quoteUnits: !quoted ? "unknown" : trade.record.side === "buy" ? payments[next++]!.units : 0n,
      quoteMint: quoted ? quoteMint : "unknown",
      blockTime: trade.blockTime, slot: trade.slot, transactionIndex: placeOf(trade), eventIndex: 0,
    // Without a common quote token no amount is passed on. The mint only fills a required field then.
    })), { chain: "solana-devnet", quoteMint: quoted ? quoteMint : mint });
  } catch (cause) {
    // The trades are checked already. All that it can still refuse is a block time that contradicts the slots.
    if (!(cause instanceof WalletTrackingInputError)) throw cause;
    sales = { realizedPnlQuoteUnits: "unknown", unknownReasons: ["order-unknown"] };
  }
  const { realizedPnlQuoteUnits: result, unknownReasons } = sales;
  const short = sold > bought || unknownReasons.includes("sells-exceed-buys");
  const left = short || !quoted ? null : sold === 0n ? total(payments) : result === "unknown" ? null : total(payments) + BigInt(result);
  return {
    amountBaseUnits: short ? "unknown" : (bought - sold).toString(),
    boughtBaseUnits: bought.toString(), soldBaseUnits: sold.toString(),
    cost: left === null || !quoted ? "unknown" : Object.freeze({ quoteMint, amountBaseUnits: left.toString(), otherFees: "unknown" }),
    found: { "sells-exceed-buys": short, "order-unknown": unknownReasons.includes("order-unknown"),
      "quote-unknown": purchases.length > 0 && !quoted },
  };
}

/** Whether a balance can count the newest trade. Times are whole seconds, so one from the second of the trade may have been
 * read just before it. Without a proven trade there is nothing that it could miss. */
function after({ observedAt }: { readonly observedAt: number }, tradedAt: number | Unknown): boolean {
  return tradedAt === "unknown" || observedAt > tradedAt;
}

/** The position with its label. `found` holds the reasons that do not depend on the clock. */
function judged(facts: Facts, found: Reasons, { asOf, maxAgeSeconds }: WalletFeedClock,
  refreshFailed: boolean): PortfolioMarketPosition {
  const { balance, tradedAt } = facts;
  const seenAt = balance === "unknown" ? tradedAt : balance.observedAt;
  const held: Reasons = { ...found, "refresh-failed": refreshFailed,
    "stale-evidence": seenAt !== "unknown" && (asOf - seenAt > maxAgeSeconds || (balance !== "unknown" && !after(balance, tradedAt))) };
  const reasons = Object.freeze(REASONS.filter(reason => held[reason] === true));
  return Object.freeze({ ...facts, reasons,
    status: reasons[0] === undefined ? "completed" : PORTFOLIO_MARKET_POSITION_REASONS[reasons[0]] });
}

/** `trades` has one entry for each record of the token. It is null where the evidence does not prove the trade. */
function position(address: string, mint: string, trades: readonly (ProvenTrade | null)[], holding: PortfolioHolding | undefined,
  clock: WalletFeedClock): PortfolioMarketPosition {
  const proven = trades.filter(trade => trade !== null);
  const whole = proven.length === trades.length ? holdingOf(address, mint, proven) : null;
  const { found, ...amounts } = whole ??
    { amountBaseUnits: "unknown", boughtBaseUnits: "unknown", soldBaseUnits: "unknown", cost: "unknown", found: {} } as const;
  const tradedAt = proven.length === 0 ? "unknown" : proven.reduce((latest, { blockTime }) => Math.max(latest, blockTime), 0);
  const balance = holding === undefined || holding.amountBaseUnits === "unknown" ? "unknown"
    : Object.freeze({ amountBaseUnits: holding.amountBaseUnits, observedAt: holding.observedAt });
  const decimals = holding?.decimals ?? "unknown";
  return judged({
    synthetic: true, network: "devnet", mint, ...amounts, decimals, balance,
    recordedTrades: trades.length, provenTrades: proven.length, tradedAt, barkFeeBps: 0,
  }, {
    ...found,
    "trades-unproven": proven.length === 0, "trades-incomplete": proven.length > 0 && whole === null,
    "decimals-unknown": decimals === "unknown", "balance-unknown": balance === "unknown",
    // A balance that is not later than the newest trade says nothing about what is left. It is stale instead.
    "balance-below-amount": balance !== "unknown" && amounts.amountBaseUnits !== "unknown" && after(balance, tradedAt) &&
      BigInt(balance.amountBaseUnits) < BigInt(amounts.amountBaseUnits),
  }, clock, false);
}

function view(read: Read, { asOf, maxAgeSeconds }: WalletFeedClock, refreshFailed: boolean,
  positions: readonly PortfolioMarketPosition[]): PortfolioMarketPositions {
  const has = (...wanted: readonly PortfolioMarketPositionStatus[]) => positions.some(({ status }) => wanted.includes(status));
  const status = !has("completed", "stale", "partial") ? "unknown"
    : has("partial", "unknown") ? "partial" : has("stale") ? "stale" : "completed";
  const made: PortfolioMarketPositions = { ...read, status, asOf, maxAgeSeconds, refreshFailed, positions: Object.freeze(positions) };
  return Object.freeze(Object.defineProperty(made, MADE_HERE, { value: true }));
}

/** The last view at a newer clock. Its facts stay. Only what depends on the time is judged again. */
function kept(last: PortfolioMarketPositions, clock: WalletFeedClock): PortfolioMarketPositions {
  const { status: _status, asOf: _asOf, maxAgeSeconds: _maxAgeSeconds, refreshFailed: _refreshFailed, positions, ...read } = last;
  // A clock that went back cannot date these facts before they were read.
  const now = { ...clock, asOf: Math.max(clock.asOf, read.readAt) };
  return view(read, now, true, positions.map(({ status: _judged, reasons, ...facts }) =>
    judged(facts, Object.fromEntries(reasons.map(reason => [reason, true])), now, true)));
}

/** The marketplace positions of one wallet on the user's own list. Null when that wallet is not on the list, like every
 * other portfolio read, also when `last` is given.
 *
 * Pass the source that the tracking store was refreshed from, or null when the host could not get one. One malformed
 * record, or one Bark fee above or below zero, refuses the request. */
export function portfolioMarketPositions(portfolio: PortfolioStore, userId: string, trackingId: string,
  source: EventSource | null, options: PortfolioMarketPositionsOptions): PortfolioMarketPositions | null {
  const wallet = marketWallet(portfolio, userId, trackingId);
  if (wallet === null) return null;
  if (!plainObject(options as unknown) || !Reflect.ownKeys(options).every(key => OPTION_KEYS.includes(key))) {
    fail("Invalid marketplace positions request");
  }
  const { records, freshness, last = null } = options;
  const { clock: reader } = pageRequest({ freshness });
  if (reader === null) fail("Marketplace positions need the reader's clock");
  if (last !== null && (!Object.hasOwn(last, MADE_HERE) || last.trackingId !== trackingId)) {
    fail("The last view must be an earlier, unchanged answer for the same wallet");
  }
  const { address } = wallet;
  const own = ownRecords(records, address);

  let observed: ReturnType<typeof chainEvents> | null = null;
  try {
    // A missing source is refused like a broken one.
    observed = chainEvents(portfolio.tracking.chain, source as EventSource);
  } catch (cause) {
    if (last === null) throw cause;
  }
  // The source is the host's code. So whether the user may still read is asked after it ran, before anything is shown.
  const snapshot = portfolio.view(userId, trackingId, reader.asOf);
  const first = portfolio.tracking.activity(userId, trackingId, { limit: 200 });
  if (snapshot === null || first === null) return null;
  const clock: WalletFeedClock = { asOf: reader.asOf,
    maxAgeSeconds: Math.min(reader.maxAgeSeconds, snapshot.freshness.maxAgeSeconds) };

  const evidenceSlot = observed === null ? null : observed.reduce<number | null>((highest, { commitment, slot }) =>
    commitment === "finalized" && (highest === null || slot > highest) ? slot : highest, null);
  const older = last !== null && (clock.asOf < last.readAt || (last.evidenceSlot ?? -1) > (evidenceSlot ?? -1));
  if (observed === null || older) return kept(last!, clock);

  const proven = provenTrades(portfolio.tracking, userId, wallet, first, observed, own, clock);
  const byMint: Record<string, (ProvenTrade | null)[]> = Object.create(null);
  own.forEach(({ mint }, at) => (byMint[mint] ??= []).push(proven[at]!));
  const holdings: Record<string, PortfolioHolding | undefined> = Object.create(null);
  for (const holding of snapshot.holdings) holdings[holding.mint] = holding;
  const { coverage, gapsTruncated, attributionCoverage } = first;
  const window = Object.freeze(first.window);
  const gaps = Object.freeze(first.gaps.map(gap => Object.freeze(gap)));
  return view({ synthetic: true, network: "devnet", trackingId, address, readAt: clock.asOf, evidenceSlot,
    coverage, window, gaps, gapsTruncated, attributionCoverage }, clock, false,
  Object.entries(byMint).map(([mint, trades]) => position(address, mint, trades, holdings[mint], clock)));
}
