/**
 * Display model of the open perpetual positions of one Hyperliquid account.
 *
 * It only shapes data that the caller has already read. Nothing here opens a connection, signs, places or
 * closes an order, or changes leverage. There is no liquidation price in the result.
 *
 *   - Figures stay the decimal strings of the venue, digit for digit. No float is made.
 *   - A figure that did not arrive is "unknown" and carries no number. So a surface cannot draw it as
 *     zero. A zero that the venue did send stays a zero.
 *   - An answer that cannot be read is refused as a whole. So an empty list always means that the
 *     account has no open position.
 *
 * Margin and PnL are the venue's own numbers. The rest of this package computes PnL from fills, so do
 * not add the two together. Do not recompute this PnL from the prices beside it either: the venue
 * rounds the entry price it sends, and the mark can be newer than the account. On the public testnet
 * on 29 Dec 2026, that was at least one cent off for 233 of 457 positions.
 *
 * Money is in the collateral of the perp dex, which is USDC on the venue's main one. The data does not
 * say which network it is from, so the caller must label testnet data.
 */
import { PnlError } from "./pnl.js";

/**
 * missing: no mark of the coin arrived, or the venue does not have one.
 * The other reasons are those of the market data client.
 */
export type HyperliquidMarkProblem = "missing" | "stale" | "clock-skew" | "delisted" | "not-listed";

/** The `HyperliquidMark` of the read-only client in `@bark/api-client`. */
export type HyperliquidPositionMark =
  | { readonly state: "observed"; readonly coin: string; readonly price: string; readonly receivedAtMs: number }
  | { readonly state: "unknown"; readonly coin: string; readonly reason: HyperliquidMarkProblem };

export interface HyperliquidPositionsSnapshot {
  /** The decoded JSON of the venue's `clearinghouseState` answer, unchecked. */
  readonly account: unknown;
  /** At most one mark per coin, in any order. Pass an empty list when the marks could not be read. */
  readonly marks: readonly HyperliquidPositionMark[];
}

export type HyperliquidFigure =
  | { readonly status: "observed"; readonly value: string }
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
  /** At the venue's own mark at `venueTimeMs`. Negative for a loss. Funding payments are not in it. */
  readonly unrealizedPnl: HyperliquidFigure;
}

export interface HyperliquidPositionsView {
  /** The venue's time of the account data, in Unix milliseconds. The caller decides what is too old. */
  readonly venueTimeMs: number;
  /** In the order of the venue. */
  readonly positions: readonly HyperliquidPositionView[];
}

/** The message names the field, and never repeats any text of the venue. */
function refuse(what: string): never {
  throw new PnlError("Hyperliquid positions refused: " + what);
}

function fields(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) refuse(what + " must be an object");
  return value as Readonly<Record<string, unknown>>;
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

function markOf(coin: string, marks: readonly HyperliquidPositionMark[]): HyperliquidMarkFigure {
  const [mark, another] = marks.filter((candidate) => candidate.coin === coin);
  if (mark === undefined) return { status: "unknown", reason: "missing" };
  if (another !== undefined) refuse("a coin has two marks");
  if (mark.state === "unknown") return { status: "unknown", reason: mark.reason };
  if (mark.state !== "observed") refuse("a mark is neither observed nor unknown");
  const read = price(mark.price, "mark price");
  return read.status === "unknown" ? read : { ...read, receivedAtMs: time(mark.receivedAtMs, "mark arrival time") };
}

function marginModeOf(leverage: unknown): HyperliquidPositionView["marginMode"] {
  if (leverage === undefined || leverage === null) return "unknown";
  const { type } = fields(leverage, "leverage");
  return type === "cross" || type === "isolated" ? type : "unknown";
}

/** The position of one entry, or nothing for a size of zero, which is a closed position. */
function readPosition(entry: unknown, marks: readonly HyperliquidPositionMark[]): readonly HyperliquidPositionView[] {
  const { coin, szi, entryPx, marginUsed, leverage, unrealizedPnl } =
    fields(fields(entry, "position entry").position, "position");
  if (typeof coin !== "string" || coin === "") refuse("a position has no coin");
  const signedSize = decimal(szi, "position size");
  if (isZero(signedSize)) return [];
  return [{
    coin,
    side: signedSize.startsWith("-") ? "short" : "long",
    size: signedSize.replace("-", ""),
    entry: price(entryPx, "entry price"),
    mark: markOf(coin, marks),
    margin: figure(marginUsed, "margin"),
    marginMode: marginModeOf(leverage),
    unrealizedPnl: figure(unrealizedPnl, "unrealized PnL"),
  }];
}

/** The open positions of a snapshot. Throws a `PnlError` when the account data cannot be read. */
export function hyperliquidPositionsView(snapshot: HyperliquidPositionsSnapshot): HyperliquidPositionsView {
  const { account, marks } = snapshot;
  const { time: venueTime, assetPositions } = fields(account, "account");
  if (!Array.isArray(assetPositions)) refuse("the position list must be an array");
  const positions = [...assetPositions as readonly unknown[]].flatMap((entry) => readPosition(entry, marks));
  // The venue nets each coin into one position. A second one would count its PnL twice.
  const coins = positions.map(({ coin }) => coin).sort();
  if (coins.some((coin, at) => coin === coins[at + 1])) refuse("a coin has two positions");
  return { venueTimeMs: time(venueTime, "account time"), positions };
}
