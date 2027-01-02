/**
 * Fills, funding payments and open orders of one Hyperliquid account, and the realized result of each
 * perpetual.
 *
 * There is no connection here. The caller injects a reader for the venue's public `info` endpoint, a JSON
 * POST without credentials. Only the four request types below exist, so nothing can sign, place or cancel
 * an order. Testnet is the default. No other network is allowed (owner decision PERP4, 29 Dec 2026).
 *
 *   - Figures stay the decimal strings of the venue. Sums are exact, and no float is made.
 *   - A total is "complete" when no known gap touches it. An "incomplete" one has no `value`.
 *   - An unreadable answer is refused as a whole. The error is a `PnlError`.
 *
 * What the venue does, seen on the public testnet on 30 Dec 2026:
 *
 *   - `closedPnl` leaves out fees and funding. Of 1,087 closed round trips, 1,057 matched the cash flow
 *     without fees, and not one matched it with fees. The other 30 differ by the venue's rounding.
 *   - Funding older than about a week is merged. There is then one record per coin and UTC day, stamped
 *     with the start of the day. This is why a history must begin at the start of a UTC day.
 *   - Now and then a position moves without a fill. That is a "position-gap", as described below.
 *
 * Known limits: a fill that the venue has not indexed yet is missing without any sign. The address
 * of an agent wallet gives an empty history, because the venue files the records under the main account.
 * The rest of this package computes PnL from fills on its own, so do not add the two together.
 */
import { PnlError } from "./pnl.js";

export type HyperliquidAccountRequest =
  | {
    readonly type: "userFillsByTime" | "userFunding"; readonly user: string;
    /** Unix milliseconds, both inclusive. */
    readonly startTime: number; readonly endTime: number;
  }
  | { readonly type: "openOrders" | "frontendOpenOrders"; readonly user: string };

/**
 * Sends the request as the JSON body to the `info` endpoint of `network`, and gives back the decoded
 * answer. It must not serve an old answer from a cache. It also paces itself: a full page of fills costs
 * 120 of the 1,200 request weight that the venue allows per minute, and a page of funding costs 45.
 *
 * When it rejects, that part of the history ends there and is marked "read-failed". When only the details
 * of the open orders fail, the orders stay and are marked "details-failed". The error is not passed on, so
 * a reader should log it itself.
 */
export type HyperliquidAccountReader = (
  request: HyperliquidAccountRequest,
  context: { readonly network: "testnet"; readonly signal: AbortSignal | undefined },
) => Promise<{ readonly body: unknown }>;

export interface HyperliquidAccountHistoryOptions {
  readonly read: HyperliquidAccountReader;
  /** The public address of the main account or a sub-account. */
  readonly user: string;
  readonly network?: "testnet";
  /** Start of the history in Unix milliseconds, which must be the start of a UTC day. Default: 0, for all. */
  readonly sinceMs?: number;
  /** The most requests for fills, and again for funding. Default: 10. */
  readonly maxPages?: number;
  readonly nowMs?: () => number;
  /** When it aborts, the returned promise rejects with the reason. */
  readonly signal?: AbortSignal;
}

/**
 * read-failed: a request failed, so the later records are missing.
 * details-failed: only for open orders. They are all listed, but the request for their details failed.
 *   Each one then has the type "unknown". It can be a stop.
 * page-limit: `maxPages` was reached first. A later `sinceMs` needs fewer pages.
 * venue-limit: the account has 10,000 fills or more. Older ones may be gone already.
 * crowded-moment: the records of one millisecond fill a page, so more can be hidden.
 * changed: a page did not repeat the end of the page before it, so the venue's data changed in between.
 * position-gap: the position moved, but no fill explains it. This affects only that coin. In a portfolio,
 * the fills must also match the positions that the venue shows.
 */
export type HyperliquidHistoryProblem =
  | "read-failed" | "details-failed" | "page-limit" | "venue-limit" | "crowded-moment" | "changed" | "position-gap";

export interface HyperliquidHistoryPart<T> {
  readonly records: readonly T[];
  /** Why records, or the details of open orders, are missing. Empty while no gap is known here. */
  readonly problems: readonly HyperliquidHistoryProblem[];
}

export interface HyperliquidFill {
  /** `BTC`, or `dex:COIN` on a builder's dex. A builder can pick any text, so escape it. */
  readonly coin: string;
  readonly timeMs: number;
  readonly tradeId: number;
  readonly orderId: number;
  readonly side: "buy" | "sell";
  /** What the fill did to the position. */
  readonly direction: "open-long" | "close-long" | "open-short" | "close-short" | "long-to-short" | "short-to-long";
  readonly price: string;
  /** In the coin. */
  readonly size: string;
  /** Position before the fill, in the coin. Negative for a short. */
  readonly positionBefore: string;
  /** Realized by this fill, before fees and funding. */
  readonly closedPnl: string;
  /** Any builder fee is in it. Negative for a rebate. */
  readonly fee: string;
  readonly feeAsset: string;
  readonly liquidity: "maker" | "taker";
  /** True when this account was the one liquidated. */
  readonly liquidated: boolean;
}

export interface HyperliquidFundingPayment {
  readonly coin: string;
  /** Time of the payment. A merged record has the start of its UTC day. */
  readonly timeMs: number;
  /** Negative when the account paid. For a merged record this is the sum. */
  readonly amount: string;
  /** How many hourly payments this record holds: 1, or up to 24 in a merged one. */
  readonly payments: number;
  /** Funding rate per hour, or the average for a merged record. */
  readonly rate: string;
  /** Position in the coin, negative for a short. A merged record has the average. */
  readonly position: string;
}

export interface HyperliquidOpenOrder {
  readonly coin: string;
  readonly orderId: number;
  readonly placedAtMs: number;
  readonly side: "buy" | "sell";
  /**
   * unknown: the venue describes only the newest 100 orders. After "details-failed", no order is described.
   * Such an order can be a stop, so do not show its `limitPrice` as the price that it waits for.
   */
  readonly type: "limit" | "stop-market" | "stop-limit" | "take-profit-market" | "take-profit-limit" | "unknown";
  /** For a stop-market or take-profit-market order this is only the worst price it accepts. */
  readonly limitPrice: string;
  /** The price that starts a stop or take-profit order. Null for the other types. */
  readonly triggerPrice: string | null;
  /** What is left of the order, in the coin. Null when the venue sent zero, which is no size. */
  readonly size: string | null;
  readonly reduceOnly: boolean;
}

/** An incomplete total has no `value`, so that nobody shows it as the whole. */
export type HyperliquidHistoryTotal =
  | { readonly status: "complete"; readonly value: string }
  | {
    readonly status: "incomplete";
    /** The sum of the records that were read. The real total can be higher or lower. */
    readonly knownValue: string;
    readonly problems: readonly HyperliquidHistoryProblem[];
  };

export interface HyperliquidCoinResult {
  readonly coin: string;
  /**
   * What the amounts are in. This is USDC on the venue's main dex, and otherwise the fee asset of the
   * fills. Null for a coin on a builder's dex when only funding is known.
   */
  readonly asset: string | null;
  /** The fills that were read. */
  readonly fillCount: number;
  /** Realized by the fills, before fees and funding. */
  readonly closedPnl: HyperliquidHistoryTotal;
  /** Negative when rebates were larger than fees. */
  readonly fees: HyperliquidHistoryTotal;
  /** Negative when the account paid more than it received. */
  readonly funding: HyperliquidHistoryTotal;
  /** closedPnl - fees + funding. */
  readonly realizedResult: HyperliquidHistoryTotal;
}

export interface HyperliquidAccountHistory {
  readonly network: "testnet";
  /** In lower case. */
  readonly user: string;
  /** Fills and funding from `sinceMs` up to `untilMs`, both inclusive. */
  readonly sinceMs: number;
  /** When the reading began. In a portfolio, the time of the newest account answer. */
  readonly untilMs: number;
  /**
   * Every perpetual that has a fill or a funding payment, sorted by name. In a portfolio also those that
   * only have an open position, or had one since the account was opened.
   */
  readonly coins: readonly HyperliquidCoinResult[];
  /** Oldest first. */
  readonly fills: HyperliquidHistoryPart<HyperliquidFill>;
  /** Oldest first. */
  readonly funding: HyperliquidHistoryPart<HyperliquidFundingPayment>;
  /** Read just after `untilMs`. Orders on a builder's dex (`dex:COIN`) are not read. */
  readonly mainDexOpenOrders: HyperliquidHistoryPart<HyperliquidOpenOrder>;
  /** How many fills of spot and outcome markets were left out. */
  readonly otherMarketFills: number;
}

export const HOUR_MS = 3_600_000, DAY_MS = 24 * HOUR_MS;
/** The venue promises no more than the newest 10,000 fills. */
const VENUE_FILL_LIMIT = 10_000;
/** The venue cuts a page at 500 records, or at 2,000 for fills. */
const SMALLEST_FULL_PAGE = 500;
/** Far above what the venue sends. It bounds the work for one answer. */
const LONGEST_LIST = 10_000;
/** Most digits on either side of the decimal point. The venue sends at most ten after it. */
const DIGITS = 30;

/** The message names the field, and never repeats any text of the venue. */
function refuse(what: string): never {
  throw new PnlError("Hyperliquid history refused: " + what);
}

export function fields(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) refuse(what + " must be an object");
  return value as Readonly<Record<string, unknown>>;
}

export function list(value: unknown, what: string): readonly unknown[] {
  if (!Array.isArray(value) || value.length > LONGEST_LIST) refuse(what + " must be a list of normal length");
  return value;
}

function whole(value: unknown, least: number, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < least) {
    refuse(what + " must be a whole number");
  }
  return value;
}

const DECIMAL = new RegExp(`^-?(?:0|[1-9][0-9]{0,${DIGITS - 1}})(?:\\.[0-9]{1,${DIGITS}})?$`);
const isZero = (value: string): boolean => !/[1-9]/.test(value);

/** A plain decimal string, without a plus sign, exponent, space or leading zero. "-0.0" becomes "0.0". */
export function decimal(value: unknown, what: string): string {
  if (typeof value !== "string" || !DECIMAL.test(value)) refuse(what + " must be a plain decimal string");
  return isZero(value) ? value.replace("-", "") : value;
}

function unsigned(value: unknown, what: string): string {
  const read = decimal(value, what);
  if (read.startsWith("-")) refuse(what + " must not be negative");
  return read;
}

function text(value: unknown, what: string): string {
  if (typeof value !== "string" || value === "") refuse(what + " must be text");
  return value;
}

function flag(value: unknown, what: string): boolean {
  if (typeof value !== "boolean") refuse(what + " must be true or false");
  return value;
}

/** The venue writes B for a bid, A for an ask. */
function sideOf(value: unknown): "buy" | "sell" {
  if (value !== "B" && value !== "A") refuse("a side must be B or A");
  return value === "B" ? "buy" : "sell";
}

/** A decimal as a whole number of 10^-DIGITS. */
export function units(value: string): bigint {
  const [before = "", after = ""] = value.replace("-", "").split(".");
  const size = BigInt(before + after.padEnd(DIGITS, "0"));
  return value.startsWith("-") ? -size : size;
}

/** The shortest decimal string of `amount`. */
export function shown(amount: bigint): string {
  const digits = (amount < 0n ? -amount : amount).toString().padStart(DIGITS + 1, "0");
  const after = digits.slice(-DIGITS).replace(/0+$/, "");
  return (amount < 0n ? "-" : "") + digits.slice(0, -DIGITS) + (after === "" ? "" : "." + after);
}

/**
 * True for `BTC` and `dex:COIN`. False for spot (`PURR/USDC`, `@107`) and outcome markets (`#10`), which
 * the venue sends in the same lists. A name of any other form is refused, because its money would
 * otherwise end up in the wrong place without a sign.
 */
function isPerpetual(coin: string): boolean {
  if (/^(?:[A-Za-z0-9]+|[^:/@#+][^:]*:.+)$/s.test(coin)) return true;
  if (/^(?:[@#+][0-9]+|[^:/]+\/[^:/]+)$/.test(coin)) return false;
  return refuse("a coin name has an unknown form");
}

/** The builder's dex of a perpetual, or null for the venue's main dex. */
export function dexOf(coin: string): string | null {
  const [dex = "", ...rest] = coin.split(":");
  return rest.length === 0 ? null : dex;
}

/** One record of a page. `record` is absent for a market that is not a perpetual. */
interface Entry<T> {
  readonly id: string;
  readonly timeMs: number;
  readonly record: T | undefined;
}

function directionOf(before: bigint, change: bigint): HyperliquidFill["direction"] {
  const after = before + change;
  if (before > 0n && after < 0n) return "long-to-short";
  if (before < 0n && after > 0n) return "short-to-long";
  if (before > 0n || (before === 0n && change > 0n)) return change > 0n ? "open-long" : "close-long";
  return change < 0n ? "open-short" : "close-short";
}

export const signedSize = ({ side, size }: Pick<HyperliquidFill, "side" | "size">): bigint =>
  side === "buy" ? units(size) : -units(size);

function toFill(value: unknown, user: string): Entry<HyperliquidFill> {
  const fill = fields(value, "a fill");
  const coin = text(fill.coin, "a fill's coin"), timeMs = whole(fill.time, 1, "a fill's time");
  const tradeId = whole(fill.tid, 0, "a trade id"), orderId = whole(fill.oid, 0, "an order id");
  const side = sideOf(fill.side);
  // The venue documents time, coin and trade id as unique. Order and side tell apart the two halves of a
  // trade in which the account met itself.
  const id = [tradeId, orderId, side, coin, timeMs].join(" ");
  if (!isPerpetual(coin)) return { id, timeMs, record: undefined };

  const size = unsigned(fill.sz, "a fill's size"), positionBefore = decimal(fill.startPosition, "a start position");
  if (isZero(size)) refuse("a fill's size must be above zero");
  const { liquidation } = fill;
  return {
    id, timeMs,
    record: {
      coin, timeMs, tradeId, orderId, side,
      direction: directionOf(units(positionBefore), signedSize({ side, size })),
      price: unsigned(fill.px, "a fill's price"), size, positionBefore,
      closedPnl: decimal(fill.closedPnl, "a closed PnL"), fee: decimal(fill.fee, "a fee"),
      feeAsset: text(fill.feeToken, "a fee asset"),
      liquidity: flag(fill.crossed, "the taker flag") ? "taker" : "maker",
      // The other side of a liquidation has this object too.
      liquidated: liquidation !== undefined && liquidation !== null
        && text(fields(liquidation, "a liquidation").liquidatedUser, "a liquidated account").toLowerCase() === user,
    },
  };
}

function toPayment(value: unknown): Entry<HyperliquidFundingPayment> {
  const { time, delta } = fields(value, "a funding record");
  const { type, coin: name, usdc, szi, fundingRate, nSamples } = fields(delta, "a funding change");
  const coin = text(name, "a funding coin"), timeMs = whole(time, 1, "a funding time");
  if (type !== "funding" || !isPerpetual(coin)) refuse("a funding record is not for a perpetual");
  return {
    id: coin + " " + timeMs, timeMs,
    record: {
      coin, timeMs, amount: decimal(usdc, "a funding amount"),
      payments: nSamples === undefined || nSamples === null ? 1 : whole(nSamples, 1, "a payment count"),
      rate: decimal(fundingRate, "a funding rate"), position: decimal(szi, "a funded position"),
    },
  };
}

type Reply = { readonly body: unknown } | undefined;

function refuseOtherVersion<T>(one: Entry<T>, other: Entry<T>): void {
  if (JSON.stringify(one.record) !== JSON.stringify(other.record)) refuse("one record came in two versions");
}

/** Whether `entry` is kept already. Only records of the same moment are compared. */
function isKept<T>(kept: readonly Entry<T>[], entry: Entry<T>): boolean {
  for (let at = kept.length - 1; kept[at]?.timeMs === entry.timeMs; at -= 1) {
    if (kept[at]!.id !== entry.id) continue;
    refuseOtherVersion(kept[at]!, entry);
    return true;
  }
  return false;
}

/**
 * Reads page after page, oldest first. Each page starts again at the last moment of the page before it.
 * So a moment that the venue cut in two is still read whole, and a page that does not repeat the last
 * record shows that something changed. The end is reached when a page brings nothing new. So the venue may
 * change its page length.
 */
async function readPages<T>(
  ask: (startTime: number) => Promise<Reply>, toEntry: (value: unknown) => Entry<T>,
  range: { readonly sinceMs: number; readonly untilMs: number; readonly maxPages: number },
): Promise<{ readonly kept: readonly Entry<T>[]; readonly problems: readonly HyperliquidHistoryProblem[] }> {
  const kept: Entry<T>[] = [];
  let startTime = range.sinceMs;
  for (let page = 0; page < range.maxPages; page += 1) {
    const reply = await ask(startTime);
    if (reply === undefined) return { kept, problems: ["read-failed"] };
    const read = list(reply.body, "a page").map(toEntry);
    read.forEach(({ timeMs }, at) => {
      if (timeMs < (read[at - 1]?.timeMs ?? startTime) || timeMs > range.untilMs) {
        refuse("a page is out of order or outside its time range");
      }
    });
    const last = kept.at(-1), countBefore = kept.length;
    if (last !== undefined && !read.some(({ id }) => id === last.id)) return { kept, problems: ["changed"] };
    for (const entry of read) if (!isKept(kept, entry)) kept.push(entry);
    if (kept.length === countBefore) {
      // This page is all one moment. More records can hide behind a full one.
      return { kept, problems: read.length >= SMALLEST_FULL_PAGE ? ["crowded-moment"] : [] };
    }
    startTime = kept.at(-1)!.timeMs;
  }
  return { kept, problems: ["page-limit"] };
}

const ORDER_TYPES = {
  "Stop Market": "stop-market", "Stop Limit": "stop-limit",
  "Take Profit Market": "take-profit-market", "Take Profit Limit": "take-profit-limit",
} as const;

/** `openOrders` lists every order, but shows a stop as a limit. The details say which it is. */
function toOrder(
  value: unknown, details: readonly Readonly<Record<string, unknown>>[],
): readonly HyperliquidOpenOrder[] {
  const { coin: name, oid, timestamp, side, limitPx, sz, reduceOnly } = fields(value, "an order");
  const coin = text(name, "an order's coin"), orderId = whole(oid, 0, "an order id");
  if (!isPerpetual(coin)) return [];
  const detail = details.find((candidate) => candidate.oid === orderId);
  const size = unsigned(sz, "an order's size");
  let type: HyperliquidOpenOrder["type"] = "unknown", triggerPrice: string | null = null;
  if (detail !== undefined && flag(detail.isTrigger, "the trigger flag")) {
    const known = Object.entries(ORDER_TYPES).find(([venueType]) => venueType === detail.orderType);
    if (known !== undefined) [type, triggerPrice] = [known[1], unsigned(detail.triggerPx, "a trigger price")];
  } else if (detail?.orderType === "Limit") {
    type = "limit";
  }
  return [{
    coin, orderId, placedAtMs: whole(timestamp, 1, "an order's time"), side: sideOf(side), type,
    limitPrice: unsigned(limitPx, "a limit price"), triggerPrice, size: isZero(size) ? null : size,
    // The venue leaves the flag out when it is false.
    reduceOnly: reduceOnly !== undefined && flag(reduceOnly, "the reduce-only flag"),
  }];
}

function toOrders(listed: Reply, described: Reply): HyperliquidHistoryPart<HyperliquidOpenOrder> {
  if (listed === undefined) return { records: [], problems: ["read-failed"] };
  const details = described === undefined ? []
    : list(described.body, "the order details").map((value) => fields(value, "an order's details"));
  const records = list(listed.body, "the open orders").flatMap((value) => toOrder(value, details));
  const ids = records.map(({ orderId }) => orderId).sort((left, right) => left - right);
  if (ids.some((id, at) => id === ids[at + 1])) refuse("an order is listed twice");
  // Otherwise a failed request would look like orders that the venue does not describe.
  return { records, problems: described === undefined ? ["details-failed"] : [] };
}

function total(amount: bigint, problems: readonly HyperliquidHistoryProblem[]): HyperliquidHistoryTotal {
  return problems.length === 0 ? { status: "complete", value: shown(amount) }
    : { status: "incomplete", knownValue: shown(amount), problems };
}

interface CoinLine {
  readonly coin: string;
  readonly fill?: HyperliquidFill;
  readonly payment?: HyperliquidFundingPayment;
}

/** The open positions of one dex at one moment, as the venue shows them. */
export interface PositionsAtMoment {
  /** Null for the main dex. */
  readonly dex: string | null;
  readonly venueTimeMs: number;
  /** `size` has no sign. */
  readonly positions: readonly { readonly coin: string; readonly side: "long" | "short"; readonly size: string }[];
}

/** A position with its sign: `size` is negative for a short. */
export interface SignedPosition {
  readonly coin: string;
  readonly size: string;
}

/**
 * What a session has shown of an account so far. Without it, a position that has no fill in the history could
 * only be compared with itself. So nobody would notice that it changed.
 */
export interface ShownBefore {
  /** The first answer of each dex. */
  readonly first: readonly PositionsAtMoment[];
  /** The portfolio that is shown now. */
  readonly last: {
    readonly accounts: readonly PositionsAtMoment[];
    readonly unlistedPositions: readonly SignedPosition[];
    readonly history: Pick<HyperliquidAccountHistory, "coins">;
  } | null;
}
const NOTHING_SHOWN: ShownBefore = { first: [], last: null };

/** The signed position in an answer, which is zero when it is not listed. Undefined without an answer. */
function sizeIn(account: PositionsAtMoment | undefined, coin: string): bigint | undefined {
  if (account === undefined) return undefined;
  const open = account.positions.find((position) => position.coin === coin);
  return open === undefined ? 0n : signedSize({ side: open.side === "long" ? "buy" : "sell", size: open.size });
}

const accountOf = (accounts: readonly PositionsAtMoment[], coin: string): PositionsAtMoment | undefined =>
  accounts.find(({ dex }) => dex === dexOf(coin));

/** Whether every fill up to the end was read. Without the newest fills, they say nothing about a position. */
export const reachesEnd = (problems: readonly HyperliquidHistoryProblem[]): boolean =>
  problems.every((problem) => problem === "venue-limit" || problem === "position-gap");

/**
 * The signed position that the fills leave at a moment. `fills` are all of one coin and oldest first.
 * Undefined without any fill, because then only the start of the history can tell.
 */
function positionAt(fills: readonly HyperliquidFill[], atMs: number): bigint | undefined {
  const next = fills.find(({ timeMs }) => timeMs > atMs), last = fills.at(-1);
  if (next !== undefined) return units(next.positionBefore);
  return last === undefined ? undefined : units(last.positionBefore) + signedSize(last);
}

/** The position before the first fill. Undefined when nothing shows it. */
function startOf(
  coin: string, fills: readonly HyperliquidFill[], sinceMs: number, { first }: ShownBefore,
): bigint | undefined {
  // Every account began without a position.
  if (sinceMs === 0) return 0n;
  const [oldest] = fills, account = accountOf(first, coin);
  // A fill from before that answer shows an earlier position. The venue can have stored it late.
  const isEarlier = account !== undefined && !(oldest !== undefined && oldest.timeMs <= account.venueTimeMs);
  return isEarlier ? sizeIn(account, coin) : oldest && units(oldest.positionBefore);
}

/**
 * Positions that the venue does not show, although the fills leave them open. Without any fill, the position
 * that was shown last must still be there.
 */
export function unlistedPositions(
  { coins, fills }: Pick<HyperliquidAccountHistory, "coins" | "fills">, accounts: readonly PositionsAtMoment[],
  { last }: ShownBefore,
): readonly SignedPosition[] {
  if (!reachesEnd(fills.problems)) return [];
  return coins.flatMap(({ coin }) => {
    const account = accountOf(accounts, coin);
    if (account === undefined || account.positions.some((position) => position.coin === coin)) return [];
    const unlisted = last?.unlistedPositions.find((position) => position.coin === coin);
    const before = unlisted === undefined ? sizeIn(accountOf(last?.accounts ?? [], coin), coin) : units(unlisted.size);
    const size = positionAt(fills.records.filter((fill) => fill.coin === coin), account.venueTimeMs) ?? before ?? 0n;
    return size === 0n ? [] : [{ coin, size: shown(size) }];
  });
}

/** `lines` are all of one coin, with its fills oldest first. */
function toResult(lines: readonly CoinLine[], known: {
  readonly sinceMs: number;
  readonly accounts: readonly PositionsAtMoment[];
  readonly before: ShownBefore;
  readonly fillProblems: readonly HyperliquidHistoryProblem[];
  readonly fundingProblems: readonly HyperliquidHistoryProblem[];
}): HyperliquidCoinResult {
  const { coin } = lines[0]!;
  const fills = lines.flatMap(({ fill }) => fill ?? []), payments = lines.flatMap(({ payment }) => payment ?? []);
  const asset = coin.includes(":") ? fills[0]?.feeAsset ?? null : "USDC";
  // The closed PnL is in the collateral of the dex. Fees are charged in it too.
  if (fills.some(({ feeAsset }) => feeAsset !== asset)) refuse("the fees of a coin are not in its collateral");

  const start = startOf(coin, fills, known.sinceMs, known.before);
  // Only a fill can explain a gap, also when the position is back where it was.
  let position = start, hasGap = fills.length === 0 && (known.before.last?.history.coins ?? []).some((line) =>
    line.coin === coin && hasPositionGap(line));
  // Each fill must start where the last one left the position.
  for (const fill of fills) {
    const before = units(fill.positionBefore);
    if (before !== position) hasGap = true;
    position = before + signedSize(fill);
  }
  const account = accountOf(known.accounts, coin), size = sizeIn(account, coin);
  if (account !== undefined && reachesEnd(known.fillProblems)) {
    if ((positionAt(fills, account.venueTimeMs) ?? start ?? size) !== size) hasGap = true;
  }
  const fillProblems = hasGap ? [...known.fillProblems, "position-gap" as const] : known.fillProblems;
  const bothProblems = [
    ...fillProblems, ...known.fundingProblems.filter((problem) => !fillProblems.includes(problem)),
  ];

  const closedPnl = fills.reduce((sum, fill) => sum + units(fill.closedPnl), 0n);
  const fees = fills.reduce((sum, fill) => sum + units(fill.fee), 0n);
  const funding = payments.reduce((sum, payment) => sum + units(payment.amount), 0n);
  return {
    coin, asset, fillCount: fills.length,
    closedPnl: total(closedPnl, fillProblems), fees: total(fees, fillProblems),
    funding: total(funding, known.fundingProblems),
    realizedResult: total(closedPnl - fees + funding, bothProblems),
  };
}

/** Whether the position of this coin moved without a fill that explains it. */
export const hasPositionGap = ({ fees }: HyperliquidCoinResult): boolean =>
  fees.status === "incomplete" && fees.problems.includes("position-gap");

/** The lines of each coin together, sorted by coin. Within a coin they keep their order. */
function byCoin<T extends CoinLine>(lines: readonly T[]): readonly (readonly T[])[] {
  const sorted = [...lines].sort((left, right) => left.coin === right.coin ? 0 : left.coin < right.coin ? -1 : 1);
  const starts = sorted.flatMap(({ coin }, at) => coin === sorted[at - 1]?.coin ? [] : [at]);
  return starts.map((start, at) => sorted.slice(start, starts[at + 1]));
}

/** The records of one kind that were read so far. */
interface ReadPart<T> {
  readonly kept: readonly Entry<T>[];
  readonly problems: readonly HyperliquidHistoryProblem[];
  readonly untilMs: number;
  /** When the last reading from the very start took place. */
  readonly wholeAtMs: number;
}

/** A record that was read before must still be there. It must not have changed either. */
function repeats<T>(kept: readonly Entry<T>[], before: readonly Entry<T>[]): boolean {
  const byId = Object.fromEntries(kept.map((entry) => [entry.id, entry]));
  return before.every((entry) => {
    const again = byId[entry.id];
    if (again !== undefined) refuseOtherVersion(again, entry);
    return again !== undefined;
  });
}

/**
 * Reads what is new since `held`. The last hour before is read again. This finds a record that the venue
 * stored late, and shows when an answer is older than the one before.
 *
 * Once a day, everything is read again from the start. The venue merges old funding, so a record can only
 * be compared while it is young. It also keeps the list from growing for as long as the session runs.
 *
 * After a failure, the result is never shorter than `held`.
 */
async function readOn<T>(
  held: ReadPart<T> | undefined, ask: (startTime: number) => Promise<Reply>, toEntry: (value: unknown) => Entry<T>,
  range: { readonly sinceMs: number; readonly untilMs: number; readonly maxPages: number },
): Promise<ReadPart<T>> {
  const { sinceMs, untilMs } = range;
  const recent = held !== undefined && untilMs - held.untilMs <= DAY_MS ? held : undefined;
  const repeatMs = Math.max(sinceMs, (recent?.untilMs ?? 0) - HOUR_MS);
  const canExtend = recent !== undefined && recent.problems.length === 0 && untilMs - recent.wholeAtMs <= DAY_MS;
  const base = canExtend ? recent : undefined;

  const read = await readPages(ask, toEntry, { ...range, sinceMs: base === undefined ? sinceMs : repeatMs });
  const older = base?.kept.filter(({ timeMs }) => timeMs < repeatMs) ?? [];
  const part = { kept: [...older, ...read.kept], problems: read.problems, untilMs, wholeAtMs: base?.wholeAtMs ?? untilMs };
  if (held === undefined) return part;
  if (part.problems.length > 0) return part.kept.length < held.kept.length ? { ...held, problems: part.problems } : part;
  const isRepeated = recent === undefined || repeats(read.kept, recent.kept.filter(({ timeMs }) => timeMs >= repeatMs));
  return isRepeated ? part : { ...held, problems: ["changed"] };
}

/** A history with a gap never replaces one without a gap. */
const better = <T>(held: ReadPart<T> | undefined, next: ReadPart<T>): ReadPart<T> =>
  held !== undefined && held.problems.length === 0 && next.problems.length > 0 ? held : next;

export type HistoryReader = (
  untilMs: number, accounts?: readonly PositionsAtMoment[], before?: ShownBefore,
) => Promise<HyperliquidAccountHistory>;

/**
 * Reads the history of one account again and again. It keeps the records, so a later call only asks for
 * what is new. Call it one at a time. Throws a `PnlError` for bad options.
 *
 * `accounts` are compared with the fills and with everything that was shown `before`. They must not be newer
 * than `untilMs`.
 */
export function createHistoryReader(options: Omit<HyperliquidAccountHistoryOptions, "nowMs">): HistoryReader {
  const { read, user: address, network = "testnet", sinceMs = 0, maxPages = 10, signal } = options;
  if (typeof read !== "function") refuse("a reader is needed");
  if (network !== "testnet") refuse("only the testnet is allowed");
  if (typeof address !== "string" || !/^0x[0-9a-f]{40}$/i.test(address)) refuse("the account must be a public address");
  const user = address.toLowerCase();
  if (whole(sinceMs, 0, "the start") % DAY_MS !== 0) refuse("the start must be the start of a UTC day");
  whole(maxPages, 1, "the page limit");

  const ask = async (request: HyperliquidAccountRequest): Promise<Reply> => {
    signal?.throwIfAborted();
    let reply: Reply;
    try {
      reply = await read(request, { network, signal });
    } catch {
      reply = undefined;
    }
    // An abort is the caller's wish and not a gap in the history.
    signal?.throwIfAborted();
    return reply;
  };

  let heldFills: ReadPart<HyperliquidFill> | undefined, heldFunding: ReadPart<HyperliquidFundingPayment> | undefined;
  return async (endMs, accounts = [], before = NOTHING_SHOWN) => {
    // Two dexes answer at slightly different times, so the end can lie just before the last one.
    const untilMs = Math.max(endMs, heldFills?.untilMs ?? 0, heldFunding?.untilMs ?? 0);
    if (sinceMs > untilMs) refuse("the start must be the start of a UTC day that has begun");
    const range = { sinceMs, untilMs, maxPages };
    const askFrom = (type: "userFillsByTime" | "userFunding") => (startTime: number) =>
      ask({ type, user, startTime, endTime: untilMs });

    // One after the other, because the venue's rate limit counts them all together.
    const fillPart = await readOn(heldFills, askFrom("userFillsByTime"), (value) => toFill(value, user), range);
    heldFills = better(heldFills, fillPart);
    const fundingPart = await readOn(heldFunding, askFrom("userFunding"), toPayment, range);
    heldFunding = better(heldFunding, fundingPart);
    const listed = await ask({ type: "openOrders", user }), described = await ask({ type: "frontendOpenOrders", user });

    const fills = fillPart.kept.flatMap(({ record }) => record ?? []);
    const payments = fundingPart.kept.flatMap(({ record }) => record ?? []);
    const fillProblems = fillPart.kept.length < VENUE_FILL_LIMIT ? fillPart.problems
      : [...fillPart.problems, "venue-limit" as const];
    const coins = byCoin<CoinLine>([
      ...fills.map((fill) => ({ coin: fill.coin, fill })),
      ...payments.map((payment) => ({ coin: payment.coin, payment })),
      ...accounts.flatMap(({ positions }) => positions.map(({ coin }) => ({ coin }))),
      // A position that is gone without a fill keeps its line.
      ...(before.last?.history.coins ?? []).map(({ coin }) => ({ coin })),
    ]).map((lines) => toResult(lines, { sinceMs, accounts, before, fillProblems, fundingProblems: fundingPart.problems }));
    // A gap leaves the results of other coins alone, but the list of fills is not complete.
    const hasGap = coins.some(hasPositionGap);
    return {
      network, user, sinceMs, untilMs, coins,
      fills: { records: fills, problems: hasGap ? [...fillProblems, "position-gap"] : fillProblems },
      funding: { records: payments, problems: fundingPart.problems },
      mainDexOpenOrders: toOrders(listed, described),
      otherMarketFills: fillPart.kept.length - fills.length,
    };
  };
}

/**
 * Reads the history of one account, and adds up the realized result per perpetual.
 *
 * Rejects with a `PnlError` for bad options or an answer that cannot be read, and with the abort reason
 * when `signal` aborts. A failed request does not reject. It leaves its part of the history incomplete.
 */
export async function hyperliquidAccountHistory(
  options: HyperliquidAccountHistoryOptions,
): Promise<HyperliquidAccountHistory> {
  const { nowMs = Date.now } = options;
  return createHistoryReader(options)(whole(nowMs(), 1, "the clock"));
}
