/**
 * The portfolio of one Hyperliquid account: positions, margin, fills, funding and open orders. Each
 * `refresh()` reads them again.
 *
 * Read only. The caller injects a reader for the venue's public `info` endpoint, a JSON POST without
 * credentials. The request types below only read. So an order, a cancel or a signature cannot be expressed.
 * No network but the testnet is allowed (owner decision PERP4, 29 Dec 2026).
 *
 * How the parts are kept consistent:
 *
 *   - The account is read first. Fills and funding are then read up to the venue's time of that answer.
 *     The fills must lead to exactly the positions shown, and a difference is marked as a gap. In a sample on
 *     the public testnet on 30 Dec 2026, they did so for every account whose fills could all be read.
 *     With a later `sinceMs`, the fills must lead on from the position that was shown first.
 *   - A refresh is used as a whole or not at all. When a request fails, the last good portfolio stays, but it
 *     is "stale". The same goes for an answer that is older than the one before.
 *   - Each account has its own records and requests. An answer that arrives after a switch is dropped.
 *   - The funding of a position is the sum of these payments since it was opened, up to the time of its account.
 *
 * Where the collateral is depends on the account. About half of the active testnet accounts are "unified":
 * their spot balances secure the positions, and the account value of a dex can be zero. In that case
 * `accountValue` and `withdrawable` are unknown, and `collateral` holds the balances.
 *
 * A builder's dex has an account of its own, which the main one does not mention. The session finds each
 * dex through the account's fills and funding.
 *
 * Known limits: a balance on a dex without any fill or funding is not seen. Vaults, staking and orders on a
 * builder's dex are not read. The address of an agent wallet looks like an empty account.
 */
import {
  createHistoryReader, decimal, dexOf, fields, list, unlistedPositions,
  type HistoryReader, type HyperliquidAccountHistory, type HyperliquidAccountHistoryOptions,
  type HyperliquidAccountRequest, type HyperliquidHistoryProblem, type PositionsAtMoment, type ShownBefore,
} from "./hl-fills-funding.js";
import { fundingSinceOpen, type HyperliquidPositionFunding } from "./hl-position-funding.js";
import {
  readHyperliquidPositions, type HyperliquidPositionMark, type HyperliquidPositionView,
} from "./hyperliquid-positions.js";
import { PnlError } from "./pnl.js";

export type HyperliquidPortfolioRequest =
  | HyperliquidAccountRequest
  | {
    readonly type: "clearinghouseState"; readonly user: string;
    /** The builder's dex. Absent for the main one. A builder picks this text, so send it as JSON only. */
    readonly dex?: string;
  }
  | { readonly type: "userAbstraction" | "spotClearinghouseState"; readonly user: string };

/**
 * Sends the request as the JSON body to the `info` endpoint of `network`, and gives back the decoded answer.
 * It must not serve an old answer from a cache, and it paces itself. A refresh of a quiet account costs about
 * 130 of the 1,200 request weight that the venue allows per minute, and the first one can cost far more.
 *
 * A rejection counts as a failed request. The error is not passed on, so a reader should log it itself.
 * The same reader also works for `hyperliquidAccountHistory`.
 */
export type HyperliquidPortfolioReader = (
  request: HyperliquidPortfolioRequest,
  context: { readonly network: "testnet"; readonly signal: AbortSignal | undefined },
) => Promise<{ readonly body: unknown }>;

export interface HyperliquidAccountPortfolioOptions
  extends Pick<HyperliquidAccountHistoryOptions, "network" | "sinceMs" | "nowMs"> {
  readonly read: HyperliquidPortfolioReader;
  /**
   * The most requests in one refresh, once for fills and once for funding. Default: 40 for each. Only the
   * first refresh, and one refresh per day, read everything. While this limit is hit, each refresh does.
   */
  readonly maxPages?: number;
  /** `marks` of the market data client in `@bark/api-client`. Without it, every mark is unknown. */
  readonly readMarks?: (signal: AbortSignal) => Promise<readonly HyperliquidPositionMark[]>;
  /** A portfolio older than this is "stale". Default: a minute. */
  readonly maxAgeMs?: number;
  /** A request without an answer after this time has failed. Default: 30 seconds. */
  readonly requestTimeoutMs?: number;
}

/**
 * `dex:NAME` is the account on a builder's dex. `open-orders` is also named when the orders could be read, but
 * not their details. Each order then has the type "unknown".
 */
export type HyperliquidPortfolioPart =
  | "account" | "fills" | "funding" | "open-orders" | "marks" | "collateral" | "balances" | `dex:${string}`;

/**
 * missing: the venue did not send the figure.
 * shared-balance: the spot balances secure the positions, so the figure of one dex would mislead.
 * mode-unknown: it could not be read whether that is so.
 */
export type HyperliquidMarginFigure =
  | { readonly status: "observed"; readonly value: string }
  | { readonly status: "unknown"; readonly reason: "missing" | "shared-balance" | "mode-unknown" };

export interface HyperliquidPortfolioPosition extends HyperliquidPositionView {
  /** In the `asset` of the account. It is not in `unrealizedPnl`, so show the two apart. */
  readonly fundingSinceOpen: HyperliquidPositionFunding;
}

export interface HyperliquidDexAccount {
  /** Null for the venue's main dex, which always comes first. */
  readonly dex: string | null;
  /** What the money is in. Null when no fill on a builder's dex shows it. */
  readonly asset: string | null;
  readonly venueTimeMs: number;
  /** In the order of the venue. */
  readonly positions: readonly HyperliquidPortfolioPosition[];
  /** The collateral that all positions tie up. */
  readonly marginUsed: HyperliquidMarginFigure;
  /** Cross positions are liquidated when their collateral falls below this. */
  readonly crossMaintenanceMargin: HyperliquidMarginFigure;
  /** The balance with the unrealized PnL. */
  readonly accountValue: HyperliquidMarginFigure;
  readonly withdrawable: HyperliquidMarginFigure;
}

export interface HyperliquidSpotBalance {
  /** Anybody can create a token of any name, so escape it. */
  readonly asset: string;
  readonly total: string;
  /** The part of `total` that orders and positions hold back. */
  readonly held: string;
}

export type HyperliquidCollateral =
  /** Each dex has a balance of its own. */
  | { readonly mode: "separate" }
  /** The venue sends no time with the balances. They are null when they could not be read. */
  | { readonly mode: "unified" | "portfolio-margin"; readonly balances: readonly HyperliquidSpotBalance[] | null }
  | { readonly mode: "unknown" };

export interface HyperliquidAccountPortfolio {
  /** The venue's time of the oldest account answer in here. */
  readonly asOfMs: number;
  /** Only the dexes that could be read. The others are in `unread`. */
  readonly accounts: readonly HyperliquidDexAccount[];
  readonly collateral: HyperliquidCollateral;
  /** Realized results, fills, funding and open orders, up to the newest account answer. */
  readonly history: HyperliquidAccountHistory;
  /**
   * Positions that the venue does not show, although the fills leave them open. Or they were shown before, and
   * have no fill at all. Nobody can say whether they are closed, so never show them as zero. `size` is negative
   * for a short.
   */
  readonly unlistedPositions: readonly { readonly coin: string; readonly size: string }[];
  /** The parts that could not be read. More gaps are listed in the `problems` of `history`. */
  readonly unread: readonly HyperliquidPortfolioPart[];
}

/**
 * no-account: call `open` first.
 * unread: no portfolio could be read yet. This does not mean that the account is empty.
 * current: complete, and not older than `maxAgeMs`. A mark or a liquidation price can still be unknown, and the
 *   funding of a position can also be incomplete. Each of them then says why.
 * partial: not older than that, but something is known to be missing.
 * stale: the portfolio is too old, or the last refresh could not replace it. It can have gaps too.
 */
export type HyperliquidPortfolioStatus = "no-account" | "unread" | "current" | "partial" | "stale";

/**
 * read-failed: these parts could not be read.
 * answer-older: these parts were older than what is shown. Or they lacked records that had been there.
 * answer-refused: an answer was malformed. `detail` names the field, and never repeats text of the venue.
 * clock-skew: the venue's time lies in the future of this clock. So nobody knows the age.
 */
export type HyperliquidPortfolioProblem =
  | { readonly kind: "read-failed" | "answer-older"; readonly parts: readonly HyperliquidPortfolioPart[] }
  | { readonly kind: "answer-refused"; readonly detail: string }
  | { readonly kind: "clock-skew" };

export interface HyperliquidPortfolioView {
  /** Show it next to the figures, because all of this is only test money. */
  readonly network: "testnet";
  /** In lower case. */
  readonly user: string | null;
  readonly status: HyperliquidPortfolioStatus;
  readonly refreshing: boolean;
  /** Why the last refresh was not used. Null when it was. */
  readonly problem: HyperliquidPortfolioProblem | null;
  readonly portfolio: HyperliquidAccountPortfolio | null;
}

export interface HyperliquidAccountPortfolioSession {
  /**
   * Starts over with this public address, even when it is already the open one. This drops everything of the
   * account before, and aborts its requests. Nothing is read until `refresh`. Throws a `PnlError`, and
   * changes nothing, when the address is malformed.
   */
  open(user: string): void;
  /**
   * Reads the account again, and gives back the view after that. A call during a refresh joins it, so a timer
   * can call this. It does not reject when a request fails or an answer is malformed. The view then has a
   * `problem`.
   *
   * When one part stays unreadable, the last good portfolio stays "stale". Then `open` starts over, and shows
   * the rest as "partial".
   */
  refresh(): Promise<HyperliquidPortfolioView>;
  /** Time alone can make a portfolio "stale", so a screen must call this on a timer too. */
  view(): HyperliquidPortfolioView;
  /** Drops the account and aborts its requests. */
  close(): void;
}

/** How far the venue's time may lie ahead of this clock, because two clocks never agree exactly. */
const AHEAD_MS = 2_000;
/** The longest delay of a timer. */
const LONGEST_MS = 2 ** 31 - 1;
/** Bounds the requests of one refresh. The other dexes are reported as unread. */
const MOST_DEXES = 50;

interface OpenAccount {
  readonly user: string;
  readonly ended: AbortController;
  readonly readHistory: HistoryReader;
  /** Whether the last request for the details of the orders failed. The history does not say so. */
  readonly orderDetails: { failed: boolean };
  /** The first answer of each dex that was shown. */
  first: readonly PositionsAtMoment[];
  portfolio: HyperliquidAccountPortfolio | null;
  problem: HyperliquidPortfolioProblem | null;
  running: Promise<void> | undefined;
}

/** The account on one dex. Its fills and funding are not read yet. */
interface ReadAccount extends Omit<HyperliquidDexAccount, "asset" | "positions"> {
  readonly positions: readonly HyperliquidPositionView[];
}

/** Ends a refresh without a new portfolio. */
class Unusable extends Error {
  constructor(readonly problem: HyperliquidPortfolioProblem) { super(problem.kind); }
}

function refuse(what: string): never {
  throw new PnlError("Hyperliquid portfolio refused: " + what);
}

function delay(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > LONGEST_MS) {
    refuse(what + " must be whole milliseconds above zero");
  }
  return value;
}

/** Rejects when the time is up or `ended` aborts. This also works when `run` ignores its signal. */
async function within<T>(run: (signal: AbortSignal) => Promise<T>, ended: AbortSignal, limitMs: number): Promise<T> {
  ended.throwIfAborted();
  const request = new AbortController();
  let stop = (): void => {};
  const stopped = new Promise<never>((_, reject) => {
    stop = () => { reject(new Error("the request was stopped")); request.abort(); };
  });
  const timer = setTimeout(stop, limitMs);
  ended.addEventListener("abort", stop, { once: true });
  try {
    return await Promise.race([run(request.signal), stopped]);
  } finally {
    clearTimeout(timer);
    ended.removeEventListener("abort", stop);
  }
}

function figure(value: unknown, what: string): HyperliquidMarginFigure {
  return value === undefined || value === null ? { status: "unknown", reason: "missing" }
    : { status: "observed", value: decimal(value, what) };
}

function modeOf(answer: unknown): HyperliquidCollateral["mode"] {
  if (answer === "disabled" || answer === "default") return "separate";
  if (answer === "unifiedAccount") return "unified";
  // This includes "dexAbstraction". The venue has ended it, and says that its balances are hard to read.
  return answer === "portfolioMargin" ? "portfolio-margin" : "unknown";
}

function toBalances(answer: unknown): readonly HyperliquidSpotBalance[] {
  return list(fields(answer, "the spot account").balances, "the balances").map((value) => {
    const { coin, total, hold } = fields(value, "a balance");
    if (typeof coin !== "string" || coin === "") refuse("a balance has no asset");
    return { asset: coin, total: decimal(total, "a balance"), held: decimal(hold, "a held balance") };
  });
}

/** The builders' dexes that a history mentions. */
function dexesOf(history: HyperliquidAccountHistory | undefined): readonly string[] {
  const dexes = (history?.coins ?? []).flatMap(({ coin }) => dexOf(coin) ?? []);
  // The coins are sorted by name, so those of one dex are neighbours.
  return dexes.filter((dex, at) => dex !== dexes[at - 1]);
}

const isUnread = (problems: readonly HyperliquidHistoryProblem[]): boolean =>
  problems.includes("read-failed") || problems.includes("changed");

function hasGap({ accounts, history, unlistedPositions: unlisted, unread }: HyperliquidAccountPortfolio): boolean {
  const { fills, funding, mainDexOpenOrders } = history;
  const figures = accounts.flatMap(({ positions, marginUsed, crossMaintenanceMargin, accountValue, withdrawable }) => [
    marginUsed, crossMaintenanceMargin, accountValue, withdrawable,
    // Not the liquidation price: the venue itself has none for many positions.
    ...positions.flatMap(({ entry, margin, leverage, maxLeverage, unrealizedPnl }) =>
      [entry, margin, leverage, maxLeverage, unrealizedPnl]),
  ]);
  return unread.length + unlisted.length + fills.problems.length + funding.problems.length
    + mainDexOpenOrders.problems.length > 0
    || figures.some((figure) => figure.status === "unknown" && figure.reason === "missing");
}

/** A session without an account. Throws a `PnlError` for bad options. */
export function createHyperliquidAccountPortfolio(
  options: HyperliquidAccountPortfolioOptions,
): HyperliquidAccountPortfolioSession {
  const {
    read, readMarks, network = "testnet", sinceMs = 0, maxPages = 40, maxAgeMs = 60_000, requestTimeoutMs = 30_000,
    nowMs = Date.now,
  } = options;
  if (typeof read !== "function" || typeof nowMs !== "function"
    || (readMarks !== undefined && typeof readMarks !== "function")) refuse("a reader and a clock are needed");
  if (network !== "testnet") refuse("only the testnet is allowed");
  const oldestMs = delay(maxAgeMs, "the age limit"), limitMs = delay(requestTimeoutMs, "the time limit");

  const send = (request: HyperliquidPortfolioRequest, ended: AbortSignal): Promise<{ readonly body: unknown }> =>
    within(async (signal) => {
      const { body } = await read(request, { network, signal });
      // The venue answers `null` with status 500, for example when a dex is gone.
      if (body === undefined || body === null) throw new Error("no answer");
      return { body };
    }, ended, limitMs);

  let opened: OpenAccount | undefined;

  const load = async (
    { user, ended, readHistory, orderDetails, first, portfolio: held }: OpenAccount,
  ): Promise<HyperliquidAccountPortfolio> => {
    const before: ShownBefore = { first, last: held };
    /** Undefined when the request failed. */
    const attempt = async <T>(run: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await run();
      } catch {
        ended.signal.throwIfAborted();
        return undefined;
      }
    };
    const ask = async (request: HyperliquidPortfolioRequest): Promise<unknown> =>
      (await attempt(() => send(request, ended.signal)))?.body;

    // One after the other, because the venue's rate limit counts them all together.
    const received: unknown = readMarks === undefined ? []
      : await attempt(() => within(readMarks, ended.signal, limitMs));
    const marks = Array.isArray(received) && received.every((mark) => typeof mark === "object" && mark !== null)
      ? received as readonly HyperliquidPositionMark[] : undefined;

    const readAccount = async (dex: string | null): Promise<ReadAccount | undefined> => {
      const answer = await ask({ type: "clearinghouseState", user, ...(dex === null ? {} : { dex }) });
      if (answer === undefined) return undefined;
      const { venueTimeMs, positions } = readHyperliquidPositions(answer, marks ?? []);
      // A reader that ignores `dex` would count the main account twice.
      if (positions.some(({ coin }) => dexOf(coin) !== dex)) refuse("a position is on another dex");
      const shown = held?.accounts.find((account) => account.dex === dex);
      if (shown !== undefined && venueTimeMs < shown.venueTimeMs) {
        throw new Unusable({ kind: "answer-older", parts: [dex === null ? "account" : `dex:${dex}`] });
      }
      const { marginSummary, crossMaintenanceMarginUsed, withdrawable } = fields(answer, "the account");
      const { accountValue, totalMarginUsed } = fields(marginSummary ?? {}, "the margin summary");
      return {
        dex, venueTimeMs, positions,
        marginUsed: figure(totalMarginUsed, "the used margin"),
        crossMaintenanceMargin: figure(crossMaintenanceMarginUsed, "the maintenance margin"),
        accountValue: figure(accountValue, "the account value"),
        withdrawable: figure(withdrawable, "the withdrawable amount"),
      };
    };
    const readAll = async (dexes: readonly string[]) => {
      const main = await readAccount(null);
      if (main === undefined) throw new Unusable({ kind: "read-failed", parts: ["account"] });
      const accounts = [main];
      for (const dex of dexes.slice(0, MOST_DEXES)) {
        const account = await readAccount(dex);
        if (account !== undefined) accounts.push(account);
      }
      const newestMs = Math.max(...accounts.map(({ venueTimeMs }) => venueTimeMs));
      return { accounts, history: await readHistory(newestMs, accounts, before) };
    };

    const known = dexesOf(held?.history);
    let { accounts, history } = await readAll(known);
    const found = dexesOf(history);
    // On a new dex, the positions are not known yet. All accounts are read again, so that they fit together.
    if (found.some((dex) => !known.includes(dex))) ({ accounts, history } = await readAll(found));

    const mode = modeOf(await ask({ type: "userAbstraction", user }));
    const spot = mode === "unified" || mode === "portfolio-margin"
      ? await ask({ type: "spotClearinghouseState", user }) : undefined;
    const collateral: HyperliquidCollateral = mode === "separate" || mode === "unknown" ? { mode }
      : { mode, balances: spot === undefined ? null : toBalances(spot) };
    const hidden = { status: "unknown", reason: mode === "unknown" ? "mode-unknown" : "shared-balance" } as const;

    const unread: readonly HyperliquidPortfolioPart[] = [
      ...dexesOf(history).filter((dex) => !accounts.some((account) => account.dex === dex))
        .map((dex) => `dex:${dex}` as const),
      ...(isUnread(history.fills.problems) ? ["fills" as const] : []),
      ...(isUnread(history.funding.problems) ? ["funding" as const] : []),
      ...(isUnread(history.mainDexOpenOrders.problems) || orderDetails.failed ? ["open-orders" as const] : []),
      ...(marks === undefined ? ["marks" as const] : []),
      ...(mode === "unknown" ? ["collateral" as const] : []),
      ...("balances" in collateral && collateral.balances === null ? ["balances" as const] : []),
    ];
    return {
      asOfMs: Math.min(...accounts.map(({ venueTimeMs }) => venueTimeMs)),
      accounts: accounts.map((account) => ({
        ...account,
        asset: account.dex === null ? "USDC"
          : history.coins.find(({ coin, asset }) => asset !== null && dexOf(coin) === account.dex)?.asset ?? null,
        positions: account.positions.map((position) =>
          ({ ...position, fundingSinceOpen: fundingSinceOpen(position, account.venueTimeMs, history) })),
        ...(mode === "separate" ? {} : { accountValue: hidden, withdrawable: hidden }),
      })),
      collateral, history, unlistedPositions: unlistedPositions(history, accounts, before), unread,
    };
  };

  const update = async (account: OpenAccount): Promise<void> => {
    try {
      const { portfolio: held } = account, next = await load(account);
      // A part that is shown now must not disappear. So this refresh must have all of them.
      // Orders without their details are still shown, so they count as such a part.
      const hadOrders = held !== null && !isUnread(held.history.mainDexOpenOrders.problems);
      const losesOrders = hadOrders && isUnread(next.history.mainDexOpenOrders.problems);
      const lost = held === null ? [] : next.unread.filter((part) =>
        !held.unread.includes(part) || (part === "open-orders" && losesOrders));
      if (lost.length > 0) {
        const { fills, funding } = next.history;
        const isOlder = [...fills.problems, ...funding.problems].includes("changed");
        throw new Unusable({ kind: isOlder ? "answer-older" : "read-failed", parts: lost });
      }
      const added = next.accounts.filter(({ dex }) => !account.first.some((shown) => shown.dex === dex));
      account.first = [...account.first, ...added];
      account.portfolio = next;
      account.problem = null;
    } catch (error) {
      if (account.ended.signal.aborted) return;
      if (error instanceof Unusable) {
        account.problem = error.problem;
        return;
      }
      const isRefusal = error instanceof PnlError;
      const detail = isRefusal ? error.message.replace(/^Hyperliquid [a-z]+ refused: /, "") : "an unexpected error";
      account.problem = { kind: "answer-refused", detail };
      if (!isRefusal) throw error;
    }
  };

  const view = (): HyperliquidPortfolioView => {
    if (opened === undefined) {
      return { network, user: null, status: "no-account", refreshing: false, problem: null, portfolio: null };
    }
    const { user, portfolio, problem, running } = opened;
    const shown = { network, user, refreshing: running !== undefined, problem, portfolio } as const;
    if (portfolio === null) return { ...shown, status: "unread" };
    const ageMs = nowMs() - portfolio.asOfMs;
    // Phrased so that a clock that returns NaN fails too.
    if (!(ageMs >= -AHEAD_MS)) return { ...shown, status: "stale", problem: problem ?? { kind: "clock-skew" } };
    if (problem !== null || ageMs > oldestMs) return { ...shown, status: "stale" };
    return { ...shown, status: hasGap(portfolio) ? "partial" : "current" };
  };

  const close = (): void => {
    opened?.ended.abort();
    opened = undefined;
  };

  return {
    open(address) {
      const ended = new AbortController(), orderDetails = { failed: false };
      const readHistory = createHistoryReader({
        user: address, network, sinceMs, maxPages, signal: ended.signal,
        read: async (request) => {
          if (request.type !== "frontendOpenOrders") return send(request, ended.signal);
          orderDetails.failed = true;
          const reply = await send(request, ended.signal);
          orderDetails.failed = false;
          return reply;
        },
      });
      close();
      opened = {
        user: address.toLowerCase(), ended, readHistory, orderDetails, first: [], portfolio: null, problem: null,
        running: undefined,
      };
    },
    async refresh() {
      const account = opened;
      if (account !== undefined) {
        account.running ??= update(account).finally(() => { account.running = undefined; });
        await account.running;
      }
      return view();
    },
    view, close,
  };
}
