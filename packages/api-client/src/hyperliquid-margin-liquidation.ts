/** Read-only view of one Hyperliquid account: its open perpetual positions, their margin, and how far
 * the mark price is from the liquidation price.
 *
 * There is no transport here. The caller injects the reader of the market data client, which must also
 * answer one account read. A request has one of the types below, so an order, a cancel or a signature
 * cannot be expressed. Only the testnet is allowed (owner decision PERP4, 29 Dec 2026).
 *
 * - Margin and liquidation price are the venue's own. Nothing is estimated from size or entry.
 * - Amounts are exact integers with a number of decimals. No float is made.
 * - What is missing or too old is `unknown`. It says why, and carries no number. The venue often sends no
 *   liquidation price. That does not mean that the position is safe.
 * - A malformed answer is refused as a whole. So an empty list means that the venue shows no position.
 *
 * Known limits: only the venue's main dex is read. An account can have all its positions on the dex of
 * a builder, and the address of an agent wallet looks like an empty account. So an empty list does not
 * prove that the user has no position. The venue calls the liquidation price an estimate. Funding moves
 * it. With cross margin, the other positions do too. A liquidation can come before the mark gets there.
 *
 * `@bark/pnl` has the wider portfolio, also PnL, fills, funding and builder dexes. `@bark/simulate` has the
 * distance of one position as text, by the same rules. This package has no dependencies. */
import { parseBaseUnits } from "./amount.js";
import {
  createHyperliquidMarketData, HyperliquidResponseError,
  type HyperliquidMark, type HyperliquidReply, type HyperliquidRequest, type HyperliquidTimeProblem,
} from "./hyperliquid-market-data.js";

/** The only account read. The user is a public address. */
export interface HyperliquidMarginRequest { readonly type: "clearinghouseState"; readonly user: string }
/** A `HyperliquidReader` that also answers the account read. Both come from the same network. */
export type HyperliquidMarginReader =
  (request: HyperliquidRequest | HyperliquidMarginRequest, signal?: AbortSignal) => Promise<HyperliquidReply>;

export interface HyperliquidMarginOptions {
  /** The network that `read` asks. The view repeats it to label the test money. */
  readonly network: "testnet";
  /** The account's public address. Another account needs another client. */
  readonly user: string;
  readonly read: HyperliquidMarginReader;
  /** Data older than this is unknown. Default: 10 seconds. */
  readonly maxAgeMs?: number;
  readonly nowMs?: () => number;
}

/** Exactly `units` divided by 10 to the power of `decimals`. */
export interface HyperliquidAmount { readonly units: bigint; readonly decimals: number }
export type HyperliquidReading<Reason extends string> =
  | { readonly state: "observed"; readonly amount: HyperliquidAmount }
  | { readonly state: "unknown"; readonly reason: Reason };

/** not-read: no marks have arrived yet. The other reasons are those of `HyperliquidMark`. */
export type HyperliquidMarginMarkProblem = Extract<HyperliquidMark, { state: "unknown" }>["reason"] | "not-read";

export type HyperliquidLiquidationRoom =
  | {
    readonly state: "observed";
    /** From the mark to the liquidation price, in the unit of the prices. Always above zero. */
    readonly amount: HyperliquidAmount;
    /** The same as a share of the mark, rounded down and so never overstated. 100n is one percent. It is
     * 0n below 0.01 percent. For a short it can be above 10,000n. */
    readonly basisPointsOfMark: bigint;
  }
  /** The mark is at the liquidation price or past it. This does not say that the venue has liquidated. */
  | { readonly state: "reached" }
  /** The reason of the unknown price. When both are unknown, it is that of the liquidation price. */
  | { readonly state: "unknown"; readonly reason: "not-provided" | HyperliquidMarginMarkProblem };

export interface HyperliquidMarginPosition {
  readonly coin: string;
  /** The mark liquidates a long by falling to the price, and a short by rising to it. */
  readonly side: "long" | "short";
  /** In the coin, always above zero. */
  readonly size: HyperliquidAmount;
  readonly marginMode: "cross" | "isolated" | "unknown";
  /** In USDC.
   * cross: what the position ties up of the shared collateral. It can lose more than this.
   * isolated: the collateral set apart for it. Its unrealized PnL is in it, so it can be negative. */
  readonly margin: HyperliquidReading<"missing">;
  /** not-provided: the venue sent none, or zero. */
  readonly liquidationPrice: HyperliquidReading<"not-provided">;
  readonly markPrice: HyperliquidReading<HyperliquidMarginMarkProblem>;
  readonly distance: HyperliquidLiquidationRoom;
}

export type HyperliquidMarginView = {
  readonly network: "testnet";
  /** In lower case. */
  readonly user: string;
  /** Positions on the dex of a builder are not in here. */
  readonly dex: "main";
} & (
  | {
    readonly state: "observed";
    /** The venue's time of everything here except the marks. */
    readonly venueTimeMs: number;
    /** When the marks arrived. Null when none have. */
    readonly marksReceivedAtMs: number | null;
    /** In the order of the venue. */
    readonly positions: readonly HyperliquidMarginPosition[];
    /** The collateral that all positions tie up, in USDC. */
    readonly marginUsed: HyperliquidReading<"missing">;
    /** In USDC. Cross positions are liquidated when their shared collateral falls below this. */
    readonly crossMaintenanceMargin: HyperliquidReading<"missing">;
  }
  | { readonly state: "unknown"; readonly reason: HyperliquidTimeProblem; readonly venueTimeMs: number }
  /** No answer could be used yet. That does not make the account empty. */
  | { readonly state: "unknown"; readonly reason: "not-read" }
);

export interface HyperliquidMarginClient {
  /** Reads the account and the marks at the same time, and gives back the view after that.
   *
   * Each of the two counts as soon as it arrives. When one fails, this rejects with its unchanged error
   * once the other has ended. If both fail, it is the error of the account. What was read before
   * stays until it is too old. An answer that is older than the one shown is ignored. */
  refresh(signal?: AbortSignal): Promise<HyperliquidMarginView>;
  /** Time alone can make data unknown, so a screen must call this on a timer too. */
  view(): HyperliquidMarginView;
}

/** The same allowance for two clocks that disagree as in the market data client. */
const AHEAD_MS = 2_000;
/** Longer than any real figure. It keeps the maths cheap for hostile input. */
const MAX_TEXT_LENGTH = 40;

type Fields = Readonly<Record<string, unknown>>;
type HeldPosition = Omit<HyperliquidMarginPosition, "markPrice" | "distance">;
type HeldMark = { readonly coin: string; readonly price: HyperliquidReading<HyperliquidMarginMarkProblem> };
/** An answer, the time that its age counts from, and the number of the refresh that asked for it. */
interface Held<Data> { readonly turn: number; readonly atMs: number; readonly data: Data }

/** The message names the field, and never repeats any text of the venue. */
const invalid = (detail: string): HyperliquidResponseError => new HyperliquidResponseError("invalid-response", detail);

function record(value: unknown, what: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(what);
  return value as Fields;
}

/** Views share these objects with the client, so they are frozen. */
const amountOf = (units: bigint, decimals: number): HyperliquidAmount => Object.freeze({ units, decimals });
const observed = (amount: HyperliquidAmount) => Object.freeze({ state: "observed", amount } as const);
const unknown = <Reason extends string>(reason: Reason) => Object.freeze({ state: "unknown", reason } as const);

/** A plain decimal string, without a plus sign, exponent, space or leading zero. */
function decimal(value: unknown, what: string): HyperliquidAmount {
  const parts = typeof value === "string" && value.length <= MAX_TEXT_LENGTH
    ? /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?$/.exec(value) : null;
  if (parts === null) throw new HyperliquidResponseError("invalid-decimal", what);
  const [, sign = "", whole = "", part = ""] = parts;
  const digits = (whole + part).replace(/^0+(?=[0-9])/, "");
  return amountOf(parseBaseUnits(digits === "0" ? digits : sign + digits), part.length);
}

function figure(value: unknown, what: string): HyperliquidReading<"missing"> {
  return value === undefined || value === null ? unknown("missing") : observed(decimal(value, what));
}

/** Nothing trades at a price of zero, so a zero here means that there is no price. */
function liquidationPriceOf(value: unknown): HyperliquidReading<"not-provided"> {
  const read = figure(value, "liquidation price");
  if (read.state === "unknown") return unknown("not-provided");
  if (read.amount.units < 0n) throw invalid("negative liquidation price");
  return read.amount.units === 0n ? unknown("not-provided") : read;
}

function marginModeOf(leverage: unknown): HyperliquidMarginPosition["marginMode"] {
  if (leverage === undefined || leverage === null) return "unknown";
  const { type } = record(leverage, "position leverage");
  return type === "cross" || type === "isolated" ? type : "unknown";
}

/** The position of one entry, or nothing for a size of zero, which is a closed position. */
function toPosition(entry: unknown): readonly HeldPosition[] {
  const { coin, szi, marginUsed, leverage, liquidationPx } =
    record(record(entry, "position entry").position, "position");
  // The rule of the market data client. `dex:COIN` belongs to the account on a builder's dex.
  if (typeof coin !== "string" || !/^[A-Za-z0-9]+$/.test(coin)) throw invalid("position coin");
  const { units, decimals } = decimal(szi, "position size");
  const position: HeldPosition = {
    coin, side: units < 0n ? "short" : "long", size: amountOf(units < 0n ? -units : units, decimals),
    marginMode: marginModeOf(leverage), margin: figure(marginUsed, "position margin"),
    liquidationPrice: liquidationPriceOf(liquidationPx),
  };
  return units === 0n ? [] : [position];
}

function toAccount(body: unknown) {
  const { time, assetPositions, marginSummary, crossMaintenanceMarginUsed } = record(body, "account");
  if (typeof time !== "number" || !Number.isSafeInteger(time) || time < 1) throw invalid("account time");
  if (!Array.isArray(assetPositions)) throw invalid("position list");
  const positions = assetPositions.flatMap((entry: unknown) => toPosition(entry));
  // The venue nets each coin into one position. With two, nobody knows which one is right.
  const coins = positions.map(({ coin }) => coin).sort();
  if (coins.some((coin, at) => coin === coins[at + 1])) throw invalid("two positions in one coin");
  const { totalMarginUsed } = record(marginSummary ?? {}, "margin summary");
  return {
    atMs: time,
    data: {
      positions, marginUsed: figure(totalMarginUsed, "used margin"),
      crossMaintenanceMargin: figure(crossMaintenanceMarginUsed, "maintenance margin"),
    },
  };
}

const toMark = (mark: HyperliquidMark): HeldMark => ({
  coin: mark.coin,
  price: mark.state === "observed" ? observed(decimal(mark.price, "mark price")) : unknown(mark.reason),
});

/** `amount` in units of a finer or equal number of decimals. */
const scaled = ({ units, decimals }: HyperliquidAmount, to: number): bigint =>
  units * parseBaseUnits("1" + "0".repeat(to - decimals));

function roomOf({ side, liquidationPrice }: HeldPosition, markPrice: HeldMark["price"]): HyperliquidLiquidationRoom {
  if (liquidationPrice.state === "unknown") return liquidationPrice;
  if (markPrice.state === "unknown") return markPrice;
  const decimals = Math.max(liquidationPrice.amount.decimals, markPrice.amount.decimals);
  const liquidationUnits = scaled(liquidationPrice.amount, decimals), markUnits = scaled(markPrice.amount, decimals);
  const room = side === "long" ? markUnits - liquidationUnits : liquidationUnits - markUnits;
  if (room <= 0n) return { state: "reached" };
  return { state: "observed", amount: amountOf(room, decimals), basisPointsOfMark: room * 10_000n / markUnits };
}

/** The amount as plain text, with every decimal of the venue. */
export function formatHyperliquidAmount({ units, decimals }: HyperliquidAmount): string {
  const digits = (units < 0n ? -units : units).toString().padStart(decimals + 1, "0");
  const point = digits.length - decimals;
  return (units < 0n ? "-" : "") + digits.slice(0, point) + (decimals === 0 ? "" : "." + digits.slice(point));
}

/** Nothing is read until `refresh`. Throws a `TypeError` for bad options. */
export function createHyperliquidMarginClient(options: HyperliquidMarginOptions): HyperliquidMarginClient {
  const { network, user: address, read, maxAgeMs = 10_000, nowMs = Date.now } = options;
  if (network !== "testnet") throw new TypeError("only the testnet is allowed");
  if (typeof address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(address)) throw new TypeError("expected a public address");
  const user = address.toLowerCase();
  // This also refuses a useless reader, age limit or clock.
  const market = createHyperliquidMarketData({ network, read, maxAgeMs, nowMs });

  let turns = 0;
  let account: Held<ReturnType<typeof toAccount>["data"]> | undefined;
  let marks: Held<readonly HeldMark[]> | undefined;

  /** The time rule of the market data client, for data that is looked at again later. */
  const timeProblem = (atMs: number, now: number): HyperliquidTimeProblem | undefined => {
    const ageMs = now - atMs;
    // Phrased so that a clock that returns NaN fails too.
    if (!(ageMs >= -AHEAD_MS)) return "clock-skew";
    return ageMs <= maxAgeMs ? undefined : "stale";
  };
  /** The answer to keep. An older one replaces nothing. A late one of an earlier refresh does not either. */
  const latest = <Data>(held: Held<Data> | undefined, next: Held<Data>): Held<Data> => {
    if (held === undefined) return next;
    const now = nowMs();
    // A time in the future is wrong. It must not lock out every right one after it.
    if (timeProblem(held.atMs, now) === "clock-skew" && timeProblem(next.atMs, now) !== "clock-skew") return next;
    return next.turn > held.turn && next.atMs >= held.atMs ? next : held;
  };

  const readAccount = async (turn: number, signal?: AbortSignal): Promise<void> => {
    const { body } = await read({ type: "clearinghouseState", user }, signal);
    account = latest(account, { turn, ...toAccount(body) });
  };
  const readMarks = async (turn: number, signal?: AbortSignal): Promise<void> => {
    const answer = await market.marks(signal);
    // They all come from one answer, which is never empty.
    marks = latest(marks, { turn, atMs: answer[0]!.receivedAtMs, data: answer.map(toMark) });
  };

  const view = (): HyperliquidMarginView => {
    const about = { network, user, dex: "main" } as const;
    if (account === undefined) return { ...about, state: "unknown", reason: "not-read" };
    const { atMs: venueTimeMs, data: { positions, marginUsed, crossMaintenanceMargin } } = account;
    const now = nowMs(), problem = timeProblem(venueTimeMs, now), prices = marks;
    if (problem !== undefined) return { ...about, state: "unknown", reason: problem, venueTimeMs };
    // An old list cannot show that a coin is still unlisted, so its age comes first.
    const gap = prices === undefined ? "not-read" : timeProblem(prices.atMs, now);
    return {
      ...about, state: "observed", venueTimeMs, marksReceivedAtMs: prices?.atMs ?? null, marginUsed, crossMaintenanceMargin,
      positions: positions.map((position) => {
        const markPrice = gap !== undefined ? unknown(gap)
          : prices?.data.find(({ coin }) => coin === position.coin)?.price ?? unknown("not-listed");
        return { ...position, markPrice, distance: roomOf(position, markPrice) };
      }),
    };
  };

  return {
    async refresh(signal) {
      const turn = ++turns;
      const results = await Promise.allSettled([readAccount(turn, signal), readMarks(turn, signal)]);
      for (const result of results) if (result.status === "rejected") throw result.reason;
      return view();
    },
    view,
  };
}
