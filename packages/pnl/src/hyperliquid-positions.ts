/**
 * Display model of the open perpetual positions of one Hyperliquid account on the venue's main dex.
 *
 * It only shapes data that the caller has already read. Nothing here opens a connection, reads a clock, signs,
 * places or closes an order, or changes leverage.
 *
 *   - Figures stay the decimal strings of the venue, digit for digit. No float is made.
 *   - A figure that did not arrive is "unknown" and carries no number. So a surface cannot draw it as
 *     zero. A zero that the venue did send stays a zero.
 *   - The liquidation price is the venue's own and is never worked out here. The venue often sends none. That
 *     price is then unknown, which does not mean that the position is safe.
 *   - The account and each mark are judged by their own age, with the limits of the liquidation view in
 *     `@bark/simulate`. An account answer that is too old gives no positions, only the reason.
 *   - An answer that cannot be read is refused as a whole. So an empty list only means that this account had
 *     no open position on the main dex at `venueTimeMs`. It says nothing about the dexes of builders, which
 *     the portfolio in this package also reads. The address of an agent wallet looks like an empty account.
 *
 * Margin and PnL are the venue's own numbers. The rest of this package computes PnL from fills, so do
 * not add the two together. Do not recompute this PnL from the prices beside it either: the venue
 * rounds the entry price it sends, and the mark can be newer than the account. On the public testnet
 * on 29 Dec 2026, that was at least one cent off for 233 of 457 positions.
 *
 * Money is in the collateral of the perp dex, which is USDC on the venue's main one. The data does not
 * say which network it is from, so the caller must label testnet data.
 */
import { dexOf } from "./hl-fills-funding.js";
import { PnlError } from "./pnl.js";

const MARK_PROBLEMS = [
  "missing", "stale", "clock-skew", "delisted", "not-listed", "not-followed", "no-snapshot", "refused",
] as const;

/**
 * missing: no mark of the coin arrived, or the venue does not have one.
 * stale, clock-skew: as in `HyperliquidTimeProblem`. The client can also say so of its whole connection.
 * The other reasons are those of the market data clients. The last three come only from the live one.
 */
export type HyperliquidMarkProblem = typeof MARK_PROBLEMS[number];

/**
 * stale: older than 10 seconds.
 * clock-skew: more than 2 seconds ahead of the caller's clock. So nobody knows the age.
 */
export type HyperliquidTimeProblem = "stale" | "clock-skew";

/** The `HyperliquidMark` or the `HyperliquidLiveMark` of the read-only clients in `@bark/api-client`. */
export type HyperliquidPositionMark =
  | { readonly state: "observed"; readonly coin: string; readonly price: string; readonly receivedAtMs: number }
  | { readonly state: "unknown"; readonly coin: string; readonly reason: HyperliquidMarkProblem };

export interface HyperliquidPositionsSnapshot {
  /** The decoded JSON of the venue's `clearinghouseState` answer for the main dex, unchecked. */
  readonly account: unknown;
  /** At most one mark per coin, in any order. Pass an empty list when the marks could not be read. */
  readonly marks: readonly HyperliquidPositionMark[];
  /** The caller's clock, in whole Unix milliseconds. */
  readonly nowMs: number;
}

export type HyperliquidFigure =
  | { readonly status: "observed"; readonly value: string }
  | { readonly status: "unknown"; readonly reason: "missing" };

/** A whole number above zero, so 20 for 20x. */
export type HyperliquidLeverageFigure =
  | { readonly status: "observed"; readonly value: number }
  | { readonly status: "unknown"; readonly reason: "missing" };

export type HyperliquidMarkFigure =
  | { readonly status: "observed"; readonly value: string; readonly receivedAtMs: number }
  | { readonly status: "unknown"; readonly reason: HyperliquidMarkProblem };

export interface HyperliquidPositionView {
  readonly coin: string;
  readonly side: "long" | "short";
  /** In the coin, always above zero. */
  readonly size: string;
  /** Average entry price, as rounded by the venue. */
  readonly entry: HyperliquidFigure;
  /** Read apart from the account, so its time can differ from the account's. */
  readonly mark: HyperliquidMarkFigure;
  /**
   * cross: the part of the shared collateral that the position ties up. It can lose more than this.
   * isolated: the collateral set apart for the position. Its unrealized PnL is already in it, so it
   * can fall below zero.
   */
  readonly margin: HyperliquidFigure;
  readonly marginMode: "cross" | "isolated" | "unknown";
  /**
   * The venue's estimate at `venueTimeMs`. Funding moves it. With cross margin, the other positions do too.
   * Unknown when the venue sent none or a zero. Never show that as "none" or as safe.
   */
  readonly liquidationPrice: HyperliquidFigure;
  /** The setting of the account for this coin. Collateral added to an isolated position does not change it. */
  readonly leverage: HyperliquidLeverageFigure;
  /** The highest setting that the venue allows for this coin. */
  readonly maxLeverage: HyperliquidLeverageFigure;
  /** At the venue's own mark at `venueTimeMs`. Negative for a loss. Funding payments are not in it. */
  readonly unrealizedPnl: HyperliquidFigure;
}

/** Time alone makes a view too old, so a screen must also ask for a new one on a timer. */
export type HyperliquidPositionsView = {
  /** Positions on the dex of a builder are not in here. */
  readonly scope: "main-dex";
  /** The venue's time of the account data, in Unix milliseconds. */
  readonly venueTimeMs: number;
} & (
  /** In the order of the venue. Empty means none on the main dex at `venueTimeMs`. */
  | { readonly status: "observed"; readonly positions: readonly HyperliquidPositionView[] }
  /** This does not mean that the account has no position. */
  | { readonly status: "unknown"; readonly reason: HyperliquidTimeProblem }
);

/** The limits of the liquidation view in `@bark/simulate`. */
const MAX_AGE_MS = 10_000;
/** How far a time may lie ahead of `nowMs`. Two clocks never agree exactly. */
const AHEAD_MS = 2_000;

/** The message names the field, and never repeats any text of the venue. */
function refuse(what: string): never {
  throw new PnlError("Hyperliquid positions refused: " + what);
}

function fields(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) refuse(what + " must be an object");
  return value as Readonly<Record<string, unknown>>;
}

/** Reads each entry once. A hole becomes undefined, which is refused later. */
function list(value: unknown, what: string): readonly unknown[] {
  if (!Array.isArray(value)) refuse(what + " must be an array");
  return Array.from({ length: value.length }, (_, at): unknown => value[at]);
}

function time(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    refuse(what + " must be whole Unix milliseconds");
  }
  return value;
}

const isZero = (value: string): boolean => !/[1-9]/.test(value);

/** A plain decimal string: no plus sign, exponent, space or leading zero. "-0.0" becomes "0.0". */
function decimal(value: unknown, what: string): string {
  if (typeof value !== "string" || !/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value)) {
    refuse(what + " must be a plain decimal string");
  }
  return isZero(value) ? value.replace("-", "") : value;
}

function figure(value: unknown, what: string): HyperliquidFigure {
  if (value === undefined || value === null) return { status: "unknown", reason: "missing" };
  return { status: "observed", value: decimal(value, what) };
}

/** Nothing trades at a price of zero, so a zero here means that there is no price. */
function price(value: unknown, what: string): HyperliquidFigure {
  const read = figure(value, what);
  if (read.status === "unknown") return read;
  if (read.value.startsWith("-")) refuse(what + " must not be negative");
  return isZero(read.value) ? { status: "unknown", reason: "missing" } : read;
}

function leverageOf(value: unknown, what: string): HyperliquidLeverageFigure {
  if (value === undefined || value === null) return { status: "unknown", reason: "missing" };
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    refuse(what + " must be a whole number above zero");
  }
  return { status: "observed", value };
}

function timeProblem(atMs: number, nowMs: number): HyperliquidTimeProblem | undefined {
  if (atMs - nowMs > AHEAD_MS) return "clock-skew";
  return nowMs - atMs > MAX_AGE_MS ? "stale" : undefined;
}

/** The unchecked fields of a mark, each read once. */
function captureMark(value: unknown) {
  const { coin, state, price: text, reason, receivedAtMs } = fields(value, "a mark");
  return { coin, state, text, reason, receivedAtMs };
}
type CapturedMark = ReturnType<typeof captureMark>;

/** The mark as it was when it arrived. Nothing here looks at its age. */
function markOf(coin: string, marks: readonly CapturedMark[]): HyperliquidMarkFigure {
  const [mark, another] = marks.filter((candidate) => candidate.coin === coin);
  if (mark === undefined) return { status: "unknown", reason: "missing" };
  if (another !== undefined) refuse("a coin has two marks");
  if (mark.state === "unknown") {
    const reason = MARK_PROBLEMS.find((known) => known === mark.reason);
    return { status: "unknown", reason: reason ?? refuse("a mark is unknown without a known reason") };
  }
  if (mark.state !== "observed") refuse("a mark is neither observed nor unknown");
  const read = price(mark.text, "mark price");
  return read.status === "unknown" ? read : { ...read, receivedAtMs: time(mark.receivedAtMs, "mark arrival time") };
}

/** The mark at `nowMs`. One that is too old or lies in the future loses its price. */
function markAt(mark: HyperliquidMarkFigure, nowMs: number): HyperliquidMarkFigure {
  const reason = mark.status === "observed" ? timeProblem(mark.receivedAtMs, nowMs) : undefined;
  return reason === undefined ? mark : { status: "unknown", reason };
}

/** The position of one entry, or nothing for a size of zero, which is a closed position. */
function readPosition(entry: unknown, marks: readonly CapturedMark[]): readonly HyperliquidPositionView[] {
  const { coin, szi, entryPx, marginUsed, leverage, maxLeverage, liquidationPx, unrealizedPnl } =
    fields(fields(entry, "position entry").position, "position");
  if (typeof coin !== "string" || coin === "") refuse("a position has no coin");
  const signedSize = decimal(szi, "position size");
  if (isZero(signedSize)) return [];
  const { type, value } = fields(leverage ?? {}, "leverage");
  return [{
    coin,
    side: signedSize.startsWith("-") ? "short" : "long",
    size: signedSize.replace("-", ""),
    entry: price(entryPx, "entry price"),
    mark: markOf(coin, marks),
    margin: figure(marginUsed, "margin"),
    marginMode: type === "cross" || type === "isolated" ? type : "unknown",
    liquidationPrice: price(liquidationPx, "liquidation price"),
    leverage: leverageOf(value, "leverage"),
    maxLeverage: leverageOf(maxLeverage, "maximum leverage"),
    unrealizedPnl: figure(unrealizedPnl, "unrealized PnL"),
  }];
}

/**
 * The open positions of one `clearinghouseState` answer, on any dex, with the venue's time of it.
 *
 * It does not judge any age, so its result must never be shown as it is. Only the portfolio session uses it,
 * which has an age limit of its own. The package does not export it.
 */
export function readHyperliquidPositions(
  account: unknown, marks: readonly HyperliquidPositionMark[],
): { readonly venueTimeMs: number; readonly positions: readonly HyperliquidPositionView[] } {
  const { time: venueTime, assetPositions } = fields(account, "account");
  const captured = list(marks, "the mark list").map(captureMark);
  const positions = list(assetPositions, "the position list").flatMap((entry) => readPosition(entry, captured));
  // The venue nets each coin into one position. A second one would count its PnL twice.
  const coins = positions.map(({ coin }) => coin).sort();
  if (coins.some((coin, at) => coin === coins[at + 1])) refuse("a coin has two positions");
  return { venueTimeMs: time(venueTime, "account time"), positions };
}

/**
 * The open positions on the main dex at `nowMs`. Throws a `PnlError` when the snapshot cannot be read, also
 * when it is too old anyway.
 */
export function hyperliquidPositionsView(snapshot: HyperliquidPositionsSnapshot): HyperliquidPositionsView {
  const { account, marks, nowMs } = snapshot;
  const now = time(nowMs, "current time"), { venueTimeMs, positions } = readHyperliquidPositions(account, marks);
  // The answer of a builder's dex would get the wrong label.
  if (positions.some(({ coin }) => dexOf(coin) !== null)) refuse("a position is on another dex");
  const about = { scope: "main-dex", venueTimeMs } as const, reason = timeProblem(venueTimeMs, now);
  if (reason !== undefined) return { ...about, status: "unknown", reason };
  return {
    ...about, status: "observed", positions: positions.map((position) => ({ ...position, mark: markAt(position.mark, now) })),
  };
}
