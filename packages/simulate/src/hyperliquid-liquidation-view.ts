/** Read-only liquidation display for one open Hyperliquid perpetual position. It shows the venue's
 * liquidation price, the mark price and the distance between them.
 *
 * It only shapes data that the caller already holds. It opens no connection, reads no clock and
 * uses no key. It cannot close a position, place an order or change leverage.
 *
 * - The liquidation price is always the venue's own. It is never estimated from margin, size or entry.
 * - What is not known carries no number and says why. The venue often sends no liquidation price.
 *   That is unknown here, and it does not mean that the position is safe.
 * - Prices stay the decimal strings of the venue, and the distance is exact. No float is made.
 * - Input that is malformed or contradicts itself throws, so it can never look like a reading.
 *
 * Known limits: the venue calls this price an estimate. Funding moves it. With cross margin, so do
 * the other positions of the account. A liquidation can come before the mark reaches the price.
 * Spot, outcome and builder-deployed markets (`dex:COIN`) are refused. The view does not know its
 * network, so the caller must label testnet data. */

/** Why there is no mark. delisted: the venue still sends an old mark, but trading has ended. */
export type HyperliquidMarkProblem = "stale" | "clock-skew" | "missing" | "delisted" | "not-listed";

/** The `HyperliquidMark` of the read-only client in `@bark/api-client`. */
export type HyperliquidMarkReading =
  | { readonly state: "observed"; readonly coin: string; readonly price: string; readonly receivedAtMs: number }
  | { readonly state: "unknown"; readonly coin: string; readonly reason: HyperliquidMarkProblem };

export interface HyperliquidLiquidationInput {
  /** `assetPositions[n].position` of a `clearinghouseState` answer, as unchecked JSON. */
  readonly position: unknown;
  /** The `time` of that same answer. */
  readonly snapshotTimeMs: number;
  /** Null when no mark arrived. */
  readonly mark: HyperliquidMarkReading | null;
  readonly nowMs: number;
}

export type HyperliquidLiquidationPrice =
  | { readonly state: "observed"; readonly price: string; readonly venueTimeMs: number }
  /** not-provided: the venue sent no liquidation price, or zero. */
  | { readonly state: "unknown"; readonly reason: "not-provided" | "stale" | "clock-skew" };

export type HyperliquidMarkPrice =
  | { readonly state: "observed"; readonly price: string; readonly receivedAtMs: number }
  | { readonly state: "unknown"; readonly reason: HyperliquidMarkProblem };

export type HyperliquidLiquidationDistance =
  | {
    readonly state: "observed";
    /** From the mark to the liquidation price, exact, in the unit of the prices. */
    readonly amount: string;
    /** The same as a share of the mark, cut to two decimals and so never overstated. It is "0" below
     * 0.01 percent. For a short it can be above 100. */
    readonly percentOfMark: string;
  }
  /** The mark is at the liquidation price or past it, so there is no distance left. */
  | { readonly state: "reached" }
  /** At least one of the two prices is unknown. That price gives the reason. */
  | { readonly state: "unknown" };

export interface HyperliquidLiquidationView {
  readonly coin: string;
  /** The mark liquidates a long by falling to the price, and a short by rising to it. */
  readonly side: "long" | "short";
  /** With cross margin, other positions of the account move the liquidation price too. */
  readonly marginMode: "cross" | "isolated";
  readonly liquidationPrice: HyperliquidLiquidationPrice;
  readonly markPrice: HyperliquidMarkPrice;
  readonly distance: HyperliquidLiquidationDistance;
}

/** The venue updates marks about every 3 seconds. */
const MAX_AGE_MS = 10_000;
/** How far a time may lie ahead of `nowMs`. Two clocks never agree exactly. */
const AHEAD_MS = 2_000;
/** Longer than any real price. It keeps the maths cheap for hostile input. */
const MAX_TEXT_LENGTH = 40;

/** The message names the field and never repeats its content. */
const refused = (what: string): Error => new Error("Hyperliquid liquidation view refused: " + what);

function fields(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw refused(what);
  return value as Readonly<Record<string, unknown>>;
}

function timeMs(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw refused(what);
  return value;
}

/** A plain decimal string: no sign, exponent, space or leading zero. */
function decimal(value: unknown, what: string): string {
  if (typeof value !== "string" || value.length > MAX_TEXT_LENGTH || !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value)) {
    throw refused(what);
  }
  return value;
}

const isZero = (value: string): boolean => !/[1-9]/.test(value);

/** The venue signs the size: negative for a short. */
function sideOf(size: unknown): "long" | "short" {
  const short = typeof size === "string" && size.startsWith("-");
  if (isZero(decimal(short ? size.slice(1) : size, "position size"))) throw refused("position size is zero");
  return short ? "short" : "long";
}

function timeProblem(atMs: number, nowMs: number): "stale" | "clock-skew" | undefined {
  if (atMs - nowMs > AHEAD_MS) return "clock-skew";
  return nowMs - atMs > MAX_AGE_MS ? "stale" : undefined;
}

function liquidationPriceOf(value: unknown, venueTimeMs: number, nowMs: number): HyperliquidLiquidationPrice {
  const price = value === undefined || value === null ? undefined : decimal(value, "liquidation price");
  const problem = timeProblem(venueTimeMs, nowMs);
  if (problem !== undefined) return { state: "unknown", reason: problem };
  // Zero would read as a long that nothing can liquidate.
  if (price === undefined || isZero(price)) return { state: "unknown", reason: "not-provided" };
  return { state: "observed", price, venueTimeMs };
}

function markPriceOf(mark: HyperliquidMarkReading | null, coin: string, nowMs: number): HyperliquidMarkPrice {
  if (mark === null || mark === undefined) return { state: "unknown", reason: "missing" };
  if (mark.coin !== coin) throw refused("the mark is for another coin");
  if (mark.state === "unknown") return { state: "unknown", reason: mark.reason };
  if (mark.state !== "observed") throw refused("mark state");
  const price = decimal(mark.price, "mark price"), receivedAtMs = timeMs(mark.receivedAtMs, "mark arrival time");
  const problem = timeProblem(receivedAtMs, nowMs);
  if (problem !== undefined) return { state: "unknown", reason: problem };
  return isZero(price) ? { state: "unknown", reason: "missing" } : { state: "observed", price, receivedAtMs };
}

const placesOf = (value: string): number => value.split(".")[1]?.length ?? 0;

/** `value` times 10 to the power of `places`, for a value with at most that many decimals. */
function toUnits(value: string, places: number): bigint {
  const [whole = "", part = ""] = value.split(".");
  return BigInt(whole + part.padEnd(places, "0"));
}

/** The reverse of `toUnits`, without trailing zeros. */
function fromUnits(units: bigint, places: number): string {
  const digits = units.toString().padStart(places + 1, "0"), point = digits.length - places;
  const part = digits.slice(point).replace(/0+$/, "");
  return digits.slice(0, point) + (part === "" ? "" : "." + part);
}

function distanceOf(
  side: "long" | "short", liquidation: HyperliquidLiquidationPrice, mark: HyperliquidMarkPrice,
): HyperliquidLiquidationDistance {
  if (liquidation.state === "unknown" || mark.state === "unknown") return { state: "unknown" };
  const places = Math.max(placesOf(liquidation.price), placesOf(mark.price));
  const liquidationUnits = toUnits(liquidation.price, places), markUnits = toUnits(mark.price, places);
  const room = side === "long" ? markUnits - liquidationUnits : liquidationUnits - markUnits;
  if (room <= 0n) return { state: "reached" };
  return {
    state: "observed",
    amount: fromUnits(room, places),
    // Basis points are percent with two decimals. The division cuts the rest off.
    percentOfMark: fromUnits(room * 10_000n / markUnits, 2),
  };
}

export function hyperliquidLiquidationView(input: HyperliquidLiquidationInput): HyperliquidLiquidationView {
  const nowMs = timeMs(input.nowMs, "current time"), snapshotTimeMs = timeMs(input.snapshotTimeMs, "snapshot time");
  const { coin, szi, leverage, liquidationPx } = fields(input.position, "position");
  if (typeof coin !== "string" || !/^[A-Za-z0-9]+$/.test(coin)) throw refused("not a perpetual coin name");
  const side = sideOf(szi), marginMode = fields(leverage, "position leverage").type;
  if (marginMode !== "cross" && marginMode !== "isolated") throw refused("margin mode");

  const liquidationPrice = liquidationPriceOf(liquidationPx, snapshotTimeMs, nowMs);
  const markPrice = markPriceOf(input.mark, coin, nowMs);
  return { coin, side, marginMode, liquidationPrice, markPrice, distance: distanceOf(side, liquidationPrice, markPrice) };
}
