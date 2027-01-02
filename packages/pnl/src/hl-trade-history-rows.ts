/**
 * The Hyperliquid testnet section of a trade history. It shows the perpetual fills and funding payments of
 * one account, as rows of their own kind.
 *
 * The section stands beside the token trades and is never added to them. It neither takes nor gives back token
 * trades, and it adds nothing up. Its rows have no mint, no raw unit amounts and no kind "trade", so
 * `fillsFromEvents` and the FIFO records of this package leave them out. Each row names the testnet itself,
 * so the label stays when somebody takes a row out of the section.
 *
 *   - "complete" means that no gap is known. One problem of any sort makes the section "incomplete".
 *   - A problem without a sentence of its own is still shown, with a general text instead.
 *   - Another network, another account or a malformed record refuses the section as a whole. The error is a
 *     `PnlError`, and it never repeats text of the input.
 *
 * Nothing here opens a connection, signs, places an order or reads a clock.
 *
 * Known limits: a fill that the venue has not indexed yet is missing without any sign. The sentences are in
 * English. Open orders, positions and results per coin are no history rows, so they and their problems stay
 * in the source. The package index does not export this module yet.
 */
import {
  decimal, fields, type HyperliquidAccountHistory, type HyperliquidFill, type HyperliquidFundingPayment,
  type HyperliquidHistoryProblem,
} from "./hl-fills-funding.js";
import type { HyperliquidPortfolioProblem, HyperliquidPortfolioView } from "./hl-live-account-portfolio.js";
import { PnlError } from "./pnl.js";

export interface HyperliquidTestnetFillRow extends Pick<HyperliquidFill,
  "coin" | "timeMs" | "tradeId" | "orderId" | "side" | "direction" | "price" | "size" | "positionBefore"
  | "closedPnl" | "fee" | "liquidity" | "liquidated"> {
  readonly kind: "hyperliquid-testnet-fill";
  readonly label: "Hyperliquid testnet fill";
  /** Unique in the section, and the same after each reading. */
  readonly id: string;
  /** What `closedPnl` and `fee` are in. A builder can pick any text, so escape it. */
  readonly asset: string;
}

/**
 * The venue merges funding older than about a week. Such a row has the start of its UTC day as its time and up
 * to 24 `payments`, so it stands below the fills of that day.
 */
export interface HyperliquidTestnetFundingRow extends Pick<HyperliquidFundingPayment,
  "coin" | "timeMs" | "amount" | "payments" | "rate" | "position"> {
  readonly kind: "hyperliquid-testnet-funding";
  readonly label: "Hyperliquid testnet funding";
  /** Unique in the section. The payments of a day get one new id when the venue merges them. */
  readonly id: string;
  /** What `amount` is in. Null when it is unknown, so do not show USDC then. */
  readonly asset: string | null;
}

export type HyperliquidTestnetHistoryRow = HyperliquidTestnetFillRow | HyperliquidTestnetFundingRow;

export interface HyperliquidTestnetHistoryProblem {
  /** refresh: it concerns the whole portfolio that the section comes from. */
  readonly part: "fills" | "funding" | "refresh";
  /**
   * other-markets: fills of spot and outcome markets were left out.
   * stale: the portfolio has the status "stale". A second problem says why, when that is known.
   */
  readonly problem: HyperliquidHistoryProblem | HyperliquidPortfolioProblem["kind"] | "other-markets" | "stale";
  /** The coins of a "position-gap". Empty when nobody knows them, and for every other problem. */
  readonly coins: readonly string[];
  /** One or two sentences for the reader. */
  readonly text: string;
}

/**
 * no-account: no account is open.
 * unread: nothing could be read yet. This does not mean that the account has no history.
 * incomplete: records are missing or can be missing. `problems` says why, and is never empty.
 * complete: no gap is known up to `untilMs`. `problems` is empty.
 */
export type HyperliquidTestnetHistoryStatus = "no-account" | "unread" | "incomplete" | "complete";

export interface HyperliquidTestnetHistorySection {
  readonly kind: "hyperliquid-testnet-history";
  readonly network: "testnet";
  readonly title: "Hyperliquid testnet history";
  /** Show it with the rows. */
  readonly notice: string;
  readonly status: HyperliquidTestnetHistoryStatus;
  /** The public address in lower case. Null without an account. */
  readonly user: string | null;
  /** The range that was asked for, both inclusive. Null when nothing was read. */
  readonly sinceMs: number | null;
  readonly untilMs: number | null;
  readonly problems: readonly HyperliquidTestnetHistoryProblem[];
  /** Newest first. In one millisecond, funding stands above the fills. */
  readonly rows: readonly HyperliquidTestnetHistoryRow[];
}

const HEAD = {
  kind: "hyperliquid-testnet-history", network: "testnet", title: "Hyperliquid testnet history",
  notice: "Test money on the Hyperliquid testnet. These rows are not token trades and are in none of their totals.",
} as const;

/** A reading goes from old to new. So the records that it did not reach are newer. */
const HISTORY_TEXTS: Readonly<Record<string, (records: string) => string>> = {
  "read-failed": (records) => `A request failed. Newer ${records} can be missing.`,
  "page-limit": (records) => `The page limit was reached. Newer ${records} can be missing.`,
  "venue-limit": (records) => `The venue keeps only the newest 10,000 fills. Older ${records} can be missing.`,
  "crowded-moment": (records) => `Too many ${records} share one moment. Some of them and newer ones can be missing.`,
  "changed": (records) => `The answers of the venue did not fit together. Newer ${records} can be missing.`,
  "position-gap": (records) => `A position moved, and no fill explains it. Some ${records} can be missing.`,
};
const REFRESH_TEXTS: Readonly<Record<string, string>> = {
  "stale": "This history can be out of date. Newer records can be missing.",
  "read-failed": "The last refresh failed.",
  "answer-older": "The last refresh brought older data and was not used.",
  "answer-refused": "The last refresh brought an answer that could not be read.",
  "clock-skew": "The time of the venue is ahead of this clock. Nobody knows how old this history is.",
};

const DIRECTIONS = ["open-long", "close-long", "open-short", "close-short", "long-to-short", "short-to-long"] as const;

function refuse(what: string): never {
  throw new PnlError("Hyperliquid history refused: " + what);
}

function whole(value: unknown, least: number, what: string): number {
  const isWhole = typeof value === "number" && Number.isSafeInteger(value) && value >= least;
  return isWhole ? value : refuse(what + " must be a whole number");
}

function named(value: unknown, what: string): string {
  return typeof value === "string" && value !== "" ? value : refuse(what + " must be text");
}

function oneOf<T>(value: unknown, known: readonly T[], what: string): T {
  const found = known.find((candidate) => candidate === value);
  return found === undefined ? refuse(what + " is unknown") : found;
}

/** Unlike `map`, this also reads a hole in the list. So a hole is refused and not skipped. */
function each<T>(value: unknown, what: string, read: (item: unknown) => T): readonly T[] {
  return Array.isArray(value) ? Array.from<unknown, T>(value, (item) => read(item)) : refuse(what + " must be a list");
}

type Range = Pick<HyperliquidAccountHistory, "sinceMs" | "untilMs">;

function timeIn({ sinceMs, untilMs }: Range, value: unknown): number {
  const timeMs = whole(value, 1, "a record's time");
  return timeMs < sinceMs || timeMs > untilMs ? refuse("a record is outside the time range") : timeMs;
}

function toFillRow(value: unknown, range: Range): HyperliquidTestnetFillRow {
  const fill = fields(value, "a fill");
  const coin = named(fill.coin, "a fill's coin"), timeMs = timeIn(range, fill.timeMs);
  const tradeId = whole(fill.tradeId, 0, "a trade id"), orderId = whole(fill.orderId, 0, "an order id");
  const side = oneOf(fill.side, ["buy", "sell"] as const, "a side");
  return {
    kind: "hyperliquid-testnet-fill", label: "Hyperliquid testnet fill",
    // The coin comes last. No other part can hold a colon.
    id: ["hyperliquid-testnet-fill", timeMs, tradeId, orderId, side, coin].join(":"),
    coin, timeMs, tradeId, orderId, side, direction: oneOf(fill.direction, DIRECTIONS, "a direction"),
    price: decimal(fill.price, "a fill's price"), size: decimal(fill.size, "a fill's size"),
    positionBefore: decimal(fill.positionBefore, "a start position"),
    closedPnl: decimal(fill.closedPnl, "a closed PnL"), fee: decimal(fill.fee, "a fee"),
    asset: named(fill.feeAsset, "a fee asset"),
    liquidity: oneOf(fill.liquidity, ["maker", "taker"] as const, "a liquidity"),
    liquidated: oneOf(fill.liquidated, [true, false], "a liquidation flag"),
  };
}

function toFundingRow(value: unknown, range: Range, coins: readonly CoinLine[]): HyperliquidTestnetFundingRow {
  const payment = fields(value, "a funding payment");
  const coin = named(payment.coin, "a funding coin"), timeMs = timeIn(range, payment.timeMs);
  return {
    kind: "hyperliquid-testnet-funding", label: "Hyperliquid testnet funding",
    id: ["hyperliquid-testnet-funding", timeMs, coin].join(":"),
    coin, timeMs, amount: decimal(payment.amount, "a funding amount"),
    payments: whole(payment.payments, 1, "a payment count"), rate: decimal(payment.rate, "a funding rate"),
    position: decimal(payment.position, "a funded position"),
    asset: coins.find((line) => line.coin === coin)?.asset ?? null,
  };
}

/** What the source says about one coin. */
interface CoinLine {
  readonly coin: string;
  readonly asset: string | null;
  readonly fills: readonly string[];
  readonly funding: readonly string[];
}

const toProblems = (value: unknown): readonly string[] =>
  each(value, "the problems", (item) => named(item, "a problem"));

/** Why a total of one coin has a gap. Its fees have the problems of the fills. */
function problemsOfTotal(value: unknown): readonly string[] {
  const { status, problems } = fields(value, "a total");
  if (status === "complete") return [];
  const listed = toProblems(problems);
  return status === "incomplete" && listed.length > 0 ? listed : refuse("a total has a gap without a reason");
}

function toCoinLine(value: unknown): CoinLine {
  const { coin, asset, fees, funding } = fields(value, "a coin's result");
  return {
    coin: named(coin, "a coin"), asset: asset === null ? null : named(asset, "a coin's asset"),
    fills: problemsOfTotal(fees), funding: problemsOfTotal(funding),
  };
}

/** Every problem of one part, once. The part itself has it, or only one of its coins. */
function problemsOf(
  part: "fills" | "funding", listed: readonly string[], coins: readonly CoinLine[],
): readonly HyperliquidTestnetHistoryProblem[] {
  const all = [...listed, ...coins.flatMap((line) => line[part])];
  const records = part === "fills" ? "fills" : "funding payments";
  return all.filter((problem, at) => all.indexOf(problem) === at).map((problem) => ({
    part, problem: problem as HyperliquidHistoryProblem,
    // The other problems concern the whole reading, so every coin alike.
    coins: coins.filter((line) => problem === "position-gap" && line[part].includes(problem)).map(({ coin }) => coin),
    text: Object.hasOwn(HISTORY_TEXTS, problem) ? HISTORY_TEXTS[problem]!(records) : `Some ${records} can be missing.`,
  }));
}

/** The problems of the portfolio itself. Its history does not know them. */
function refreshProblems(status: unknown, problem: unknown): readonly HyperliquidTestnetHistoryProblem[] {
  const kind = problem === null ? [] : [named(fields(problem, "a refresh problem").kind, "a refresh problem")];
  return [...(status === "stale" ? ["stale"] : []), ...kind].map((code) => ({
    part: "refresh", problem: code as HyperliquidPortfolioProblem["kind"] | "stale", coins: [],
    text: Object.hasOwn(REFRESH_TEXTS, code) ? REFRESH_TEXTS[code]! : "The last refresh was not used.",
  }));
}

function requireTestnet(network: unknown): void {
  if (network !== "testnet") refuse("only the testnet is allowed");
}

function toUser(value: unknown): string {
  const user = named(value, "the account");
  return /^0x[0-9a-f]{40}$/.test(user) ? user : refuse("the account must be a public address");
}

function fromHistory(
  value: unknown, refresh: readonly HyperliquidTestnetHistoryProblem[],
): HyperliquidTestnetHistorySection & { readonly user: string } {
  const history = fields(value, "the history");
  requireTestnet(history.network);
  const range = { sinceMs: whole(history.sinceMs, 0, "the start"), untilMs: whole(history.untilMs, 1, "the end") };
  const coins = each(history.coins, "the coins", toCoinLine);
  const fills = fields(history.fills, "the fills"), funding = fields(history.funding, "the funding");

  const rows = [
    ...each(fills.records, "the fills", (item) => toFillRow(item, range)),
    ...each(funding.records, "the funding", (item) => toFundingRow(item, range, coins)),
  ].sort((left, right) => left.timeMs - right.timeMs).reverse();
  const ids = rows.map(({ id }) => id).sort();
  if (ids.some((id, at) => id === ids[at + 1])) refuse("a record is listed twice");

  const leftOut = whole(history.otherMarketFills, 0, "the count of other fills");
  const problems: readonly HyperliquidTestnetHistoryProblem[] = [
    ...refresh, ...problemsOf("fills", toProblems(fills.problems), coins),
    ...(leftOut === 0 ? [] : [{
      part: "fills", problem: "other-markets", coins: [],
      text: `Fills of spot and outcome markets are not shown here: ${leftOut}.`,
    } as const]),
    ...problemsOf("funding", toProblems(funding.problems), coins),
  ];
  const status = problems.length === 0 ? "complete" : "incomplete";
  return { ...HEAD, status, user: toUser(history.user), ...range, problems, rows };
}

/**
 * The section of one account. Pass the view of the live portfolio, because its history does not know that
 * a refresh failed or that time went by. The result of `hyperliquidAccountHistory` works too.
 *
 * Throws a `PnlError` for any network but the testnet, and for a source that cannot be read.
 */
export function hyperliquidTestnetHistorySection(
  source: HyperliquidAccountHistory | HyperliquidPortfolioView,
): HyperliquidTestnetHistorySection {
  let copy: unknown;
  try {
    // Reads each field once and leaves plain data. So nothing changes between a check and its use.
    copy = structuredClone(source);
  } catch {
    refuse("the source is not plain data");
  }
  const view = fields(copy, "the source");
  requireTestnet(view.network);
  if (!Object.hasOwn(view, "portfolio")) return fromHistory(view, []);

  const { status, portfolio } = view, problems = refreshProblems(status, view.problem);
  if (portfolio === null) {
    const empty = { ...HEAD, sinceMs: null, untilMs: null, problems, rows: [] };
    if (oneOf(status, ["no-account", "unread"] as const, "the status") === "unread") {
      return { ...empty, status: "unread", user: toUser(view.user) };
    }
    return view.user === null ? { ...empty, status: "no-account", user: null } : refuse("an account is open");
  }
  oneOf(status, ["current", "partial", "stale"] as const, "the status");
  const section = fromHistory(fields(portfolio, "the portfolio").history, problems);
  return section.user === view.user ? section : refuse("the history is of another account");
}
