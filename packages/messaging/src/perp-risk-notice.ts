/** Draft notice about the margin and liquidation price of one open Hyperliquid perpetual position.
 *
 * The result is text for an in-app view. Nothing here sends or stores a message, opens a connection
 * or reads a clock. It has no way to place or cancel an order, move funds or change a position.
 *
 * - Figures are the venue's own decimal strings. None is estimated, rounded or turned into a float.
 * - A figure that is missing or too old reads "unknown". It never reads as zero or as safe.
 * - A reading for another coin, or one that cannot be read, gives a reason and no text.
 *
 * Known limits: the text is in English. The reading does not say which network it is from, so the view
 * must label testnet data. The margin is in USDC, the collateral of the venue's main perp dex. Coins of
 * builder-deployed dexes (`dex:COIN`) are refused, because their collateral can be another one. The
 * price has no unit, because the venue quotes some coins in USDT and others in USDC. */

export interface PerpRiskNoticeRequest {
  /** The perpetual that the view shows, in the venue's exact spelling. */
  readonly coin: string;
  readonly nowMs: number;
}

/** Two parts of one `clearinghouseState` answer, as unchecked JSON. */
export interface PerpRiskReading {
  /** `assetPositions[n].position` */
  readonly position: unknown;
  /** `time` */
  readonly venueTimeMs: unknown;
}

/** unsupported-coin: the request names no perpetual of the venue's main dex.
 * invalid-response: a part that every open position has is missing or malformed, or the size is zero. */
export type PerpRiskNoticeProblem = "unsupported-coin" | "coin-mismatch" | "invalid-decimal" | "invalid-response";

export type PerpRiskNotice =
  /** One statement per line. */
  | { readonly state: "notice"; readonly text: string }
  | { readonly state: "unavailable"; readonly reason: PerpRiskNoticeProblem };

/** Older than this, a reading no longer describes the position. It is also the default of the market data client. */
const MAX_AGE_MS = 10_000;
/** How far a reading may lie ahead of `nowMs`. Two clocks never agree exactly. */
const AHEAD_MS = 2_000;
/** The last time that a `Date` can hold. */
const LAST_DATE_MS = 8_640_000_000_000_000;

const UNKNOWN = "unknown";

const unavailable = (reason: PerpRiskNoticeProblem): PerpRiskNotice => ({ state: "unavailable", reason });

const isMissing = (value: unknown): value is null | undefined => value === undefined || value === null;
/** No plus sign, exponent, space or leading zero. */
const isDecimal = (value: unknown): value is string =>
  typeof value === "string" && /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value);
const isPrice = (value: unknown): value is string => isDecimal(value) && !value.startsWith("-");
const isZero = (decimal: string): boolean => !/[1-9]/.test(decimal);
const isTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= LAST_DATE_MS;

/** Why the figures of a reading of this age must not be shown, or nothing when they may be. */
function ageProblem(ageMs: number): string | undefined {
  // Phrased so that an age of NaN, from an unusable clock, fails too.
  if (!(ageMs >= -AHEAD_MS)) return "The age of this reading is unknown, so its figures are not shown.";
  return ageMs <= MAX_AGE_MS ? undefined : "This reading is too old, so its figures are not shown.";
}

function marginModeOf(leverage: unknown): string {
  const type = typeof leverage === "object" && leverage !== null ? (leverage as { type?: unknown }).type : undefined;
  return type === "cross" || type === "isolated" ? type : UNKNOWN;
}

export function perpRiskNotice(request: PerpRiskNoticeRequest, reading: PerpRiskReading): PerpRiskNotice {
  const { coin, nowMs } = request, { position, venueTimeMs } = reading;
  // The coin is printed, so this also keeps the text free of anything but a name.
  if (typeof coin !== "string" || !/^[A-Za-z0-9]+$/.test(coin)) return unavailable("unsupported-coin");
  if (typeof position !== "object" || position === null) return unavailable("invalid-response");
  const { coin: readCoin, szi: size, marginUsed: margin, liquidationPx: price, leverage } =
    position as Readonly<Record<string, unknown>>;
  if (typeof readCoin !== "string") return unavailable("invalid-response");
  if (readCoin !== coin) return unavailable("coin-mismatch");
  if (!isTime(venueTimeMs) || isMissing(size)) return unavailable("invalid-response");
  if (!isDecimal(size)) return unavailable("invalid-decimal");
  if (!isMissing(margin) && !isDecimal(margin)) return unavailable("invalid-decimal");
  if (!isMissing(price) && !isPrice(price)) return unavailable("invalid-decimal");
  if (isZero(size)) return unavailable("invalid-response");

  const problem = ageProblem(nowMs - venueTimeMs);
  const short = size.startsWith("-");
  const shown = problem !== undefined
    ? { position: UNKNOWN, margin: UNKNOWN, marginMode: UNKNOWN, price: UNKNOWN }
    : {
      position: (short ? "short " : "long ") + size.replace("-", "") + " " + coin,
      // An isolated margin can fall below zero, so only a zero loses its sign.
      margin: isMissing(margin) ? UNKNOWN : (isZero(margin) ? margin.replace("-", "") : margin) + " USDC",
      marginMode: marginModeOf(leverage),
      // Zero would say that nothing can liquidate a long.
      price: isMissing(price) || isZero(price) ? UNKNOWN : price,
    };

  const lines = [
    coin + " perpetual on Hyperliquid",
    "Position: " + shown.position,
    "Margin: " + shown.margin,
    "Margin mode: " + shown.marginMode,
  ];
  // A position of unknown mode may be a cross one and keeps both warnings.
  const mayBeCross = shown.marginMode !== "isolated";
  if (mayBeCross && shown.margin !== UNKNOWN) lines.push("With cross margin, the position can lose more than this margin.");
  lines.push("Liquidation price: " + shown.price);
  if (shown.price !== UNKNOWN) {
    lines.push("At about this mark price or " + (short ? "above" : "below") + ", the venue can liquidate the position.");
    lines.push("The venue estimates this price, and funding can move it.");
    if (mayBeCross) lines.push("With cross margin, other positions can move it too.");
  }
  if (problem !== undefined) lines.push(problem);
  if (Object.values(shown).includes(UNKNOWN)) lines.push("Unknown does not mean zero, and it does not mean safe.");
  lines.push("Venue time of this reading: " + new Date(venueTimeMs).toISOString().replace("T", " ").replace(/\..*$/, " UTC"));
  return { state: "notice", text: lines.join("\n") };
}
