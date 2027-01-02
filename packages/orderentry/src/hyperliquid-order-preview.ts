/** Preview of a limit order for a Hyperliquid perpetual: side, size, limit price, fees and freshness.
 *
 * Preview only, and testnet only. Nothing here signs, sends, reads a clock or holds a key. The caller
 * passes in the venue data and the current time. The result is text and numbers to show, not an order.
 *
 * - All maths is exact, on decimal strings. A price or size the venue cannot represent is refused,
 *   never rounded, because the user would otherwise confirm another order than the one they typed.
 * - Without a mark price, or with an old one, there is no preview. It must name the testnet, because a
 *   price of another network says nothing about this order.
 * - A buy far above the mark is refused, because it is most likely a typing mistake. The bound is in
 *   {@link HYPERLIQUID_PREVIEW_CONFIG}. A sell far below the mark is not refused. Every preview shows how
 *   far its limit is from the mark.
 * - Bark's fee is 0 bps, and no input can change that. There is no builder code either, which is how
 *   the venue lets an app charge its users.
 * - An unread venue fee is "unknown" or "unavailable", and is never shown as 0.
 *
 * The venue can still refuse an order that has a preview. Margin is not checked here, nor the venue's
 * minimum order value of 10 USDC, nor its limit on how far a price may lie from its reference price.
 *
 * Spot and builder-deployed markets (`dex:COIN`) are refused. Their fee and tick rules differ. */

export type HyperliquidOrderSide = "buy" | "sell";

/** A mark price, or why there is none. A `HyperliquidMark` or `HyperliquidLiveMark` of @bark/api-client
 * fits unchanged. Both readers report a delisted market as unknown, since the venue keeps sending its last
 * mark. The last three reasons come only from the live client. */
export type HyperliquidMarkQuote = { readonly network: "testnet"; readonly coin: string } & (
  | { readonly state: "observed"; readonly price: string; readonly receivedAtMs: number }
  | {
    readonly state: "unknown";
    readonly reason:
      | "stale" | "clock-skew" | "missing" | "delisted" | "not-listed" | "no-snapshot" | "refused" | "not-followed";
  }
);

/** The account's perpetual fee rates from the venue's `userFees` answer. They are fractions: "0.00045"
 * is 4.5 bps. "unknown": the answer could not be used. "unavailable": there was no way to ask. */
export type HyperliquidFeeRates =
  | {
    readonly status: "observed";
    /** `userCrossRate`: for the part of an order that fills at once. */
    readonly takerRate: string;
    /** `userAddRate`: for the part that rests in the book first. Negative for a rebate. */
    readonly makerRate: string;
    /** `activeReferralDiscount`: the part taken off a charge, never off a rebate. */
    readonly referralDiscount: string;
  }
  | { readonly status: "unknown" | "unavailable"; readonly reason: string };

export interface HyperliquidOrderDraft {
  readonly network: "testnet";
  readonly market: { readonly coin: string; /** Decimal places of a size. */ readonly sizeDecimals: number };
  readonly side: HyperliquidOrderSide;
  /** In coins, as a plain decimal. */
  readonly size: string;
  /** In USDC per coin, as a plain decimal. */
  readonly limitPrice: string;
  readonly mark: HyperliquidMarkQuote;
  readonly feeRates: HyperliquidFeeRates;
}

/** What the host sets, never the user who types the order. */
export interface HyperliquidPreviewConfig {
  /** The highest limit price of a buy, as a multiple of the mark price. A plain decimal of at least 1. */
  readonly maxBuyMarkMultiple: string;
}

/** A Bark engineering default, which the owner may change. Twice the mark is 10,000 bps above it. */
export const HYPERLIQUID_PREVIEW_CONFIG: HyperliquidPreviewConfig = Object.freeze({ maxBuyMarkMultiple: "2" });

/** In USDC, cut to six decimals as the venue does. Negative for a rebate.
 *
 * An order can fill partly at once and partly later, so the fee can lie between the two amounts. */
export type HyperliquidFeeEstimate =
  | {
    readonly status: "estimated";
    /** If all of it fills at once. For a buy this is the most it can be, since no fill is above the
     * limit. A sell can fill above its limit, so the estimate uses the mark if that is higher. */
    readonly taker: string;
    /** If all of it rests in the book first. It then fills at exactly the limit price. */
    readonly maker: string;
  }
  | { readonly status: "unknown" | "unavailable"; readonly reason: string };

/** What a confirmation shows. Decimals are plain, without trailing zeros. */
export interface HyperliquidOrderPreview {
  readonly network: "testnet";
  readonly coin: string;
  readonly side: HyperliquidOrderSide;
  readonly size: string;
  readonly limitPrice: string;
  /** Size times limit price in USDC, exact. */
  readonly orderValue: string;
  readonly markPrice: string;
  /** How far the limit price is from the mark price, in bps of the mark. Negative below the mark. It has up
   * to two decimals, rounded away from zero. So "0" always means that the two prices are equal. */
  readonly markDistanceBps: string;
  readonly venueFee: HyperliquidFeeEstimate;
  /** Always 0. A different fee needs a decision of the owner. */
  readonly barkFeeBps: 0n;
  /** When the mark price arrived. */
  readonly quotedAtMs: number;
  /** The last moment at which this preview is fresh. */
  readonly freshUntilMs: number;
}

export type HyperliquidPreviewRefusal =
  | "network-not-allowed" | "invalid-input" | "size-not-positive" | "price-not-positive"
  | "size-too-precise" | "price-too-precise" | "missing-mark" | "stale-quote" | "price-too-far";

export class HyperliquidPreviewError extends Error {
  constructor(readonly reason: HyperliquidPreviewRefusal, message: string) {
    super(message);
    this.name = "HyperliquidPreviewError";
  }
}

/** The venue updates marks about every 3 seconds. */
const MAX_AGE_MS = 10_000;
/** How far a time may lie ahead of this clock, because two clocks never agree exactly. */
const AHEAD_MS = 2_000;
/** A perpetual's price and size share this many decimal places. A USDC fee has as many. */
const MAX_PLACES = 6;
const MAX_PRICE_DIGITS = 5;
/** Longer than any real amount. It keeps the maths cheap for hostile input. */
const MAX_TEXT_LENGTH = 40;

/** The number `digits / 10 ** places`. */
interface Decimal { readonly digits: bigint; readonly places: number }

function refuse(reason: HyperliquidPreviewRefusal, message: string): never {
  throw new HyperliquidPreviewError(reason, message);
}

/** A plain copy, so that every field is read once and cannot change between a check and its use. */
function copy<T extends object>(value: T, what: string): T {
  if (typeof value !== "object" || value === null) refuse("invalid-input", what + " is missing");
  return { ...value };
}

const withoutTrailingZeros = (fraction: string): string => fraction.replace(/0+$/, "");

/** Reads a plain decimal. An exponent, plus sign, space or leading zero is refused. */
function decimal(value: string, what: string): Decimal {
  const match = typeof value === "string" && value.length <= MAX_TEXT_LENGTH
    ? /^(-?(?:0|[1-9][0-9]*))(?:\.([0-9]+))?$/.exec(value) : null;
  if (match === null) refuse("invalid-input", what + " must be a plain decimal string");
  const fraction = withoutTrailingZeros(match[2] ?? "");
  return { digits: BigInt(match[1] + fraction), places: fraction.length };
}

function plain({ digits, places }: Decimal): string {
  const all = (digits < 0n ? -digits : digits).toString().padStart(places + 1, "0");
  const fraction = withoutTrailingZeros(all.slice(all.length - places));
  return (digits < 0n ? "-" : "") + all.slice(0, all.length - places) + (fraction === "" ? "" : "." + fraction);
}

const power = (places: number): bigint => 10n ** BigInt(places);

const times = (left: Decimal, right: Decimal): Decimal =>
  ({ digits: left.digits * right.digits, places: left.places + right.places });

const isAbove = (left: Decimal, right: Decimal): boolean =>
  left.digits * power(right.places) > right.digits * power(left.places);

/** See {@link HyperliquidOrderPreview.markDistanceBps}. The mark must be above zero. */
function distanceBps(limit: Decimal, mark: Decimal): string {
  const base = mark.digits * power(limit.places), gap = limit.digits * power(mark.places) - base;
  // In hundredths of a bps, of which the mark itself has 1,000,000.
  const size = ((gap < 0n ? -gap : gap) * 1_000_000n + base - 1n) / base;
  return plain({ digits: gap < 0n ? -size : size, places: 2 });
}

/** A fee in USDC, cut to six decimals towards zero, as bigint division does. The venue does not document
 * its rounding. On the public testnet, 3,438 charges and 1,974 rebates read on 29 Dec 2026 all fit this. */
function usdc(value: Decimal): string {
  return plain(value.places <= MAX_PLACES ? value
    : { digits: value.digits / power(value.places - MAX_PLACES), places: MAX_PLACES });
}

/** A rate below 1%. The highest perpetual rate is 0.045%, so 1% or more is a mistake. Most likely it is
 * a percentage from the venue's fee page. The lowest taker percentage there, "0.0144", is caught too. */
function rate(value: string, what: string): Decimal {
  const parsed = decimal(value, what), size = parsed.digits < 0n ? -parsed.digits : parsed.digits;
  if (size * 100n >= power(parsed.places)) refuse("invalid-input", what + " must be a fraction below 0.01");
  return parsed;
}

function estimateFee(
  feeRates: HyperliquidFeeRates, side: HyperliquidOrderSide, size: Decimal, limit: Decimal, mark: Decimal,
): HyperliquidFeeEstimate {
  const rates = copy(feeRates, "the venue's fee rates");
  if (rates.status === "unknown" || rates.status === "unavailable") {
    const { status, reason } = rates;
    if (typeof reason !== "string" || reason.trim() === "") refuse("invalid-input", "an unread fee needs a reason");
    return Object.freeze({ status, reason });
  }
  if (rates.status !== "observed") refuse("invalid-input", "the venue's fee rates have an unrecognised status");
  const taker = rate(rates.takerRate, "the taker rate"), maker = rate(rates.makerRate, "the maker rate");
  if (taker.digits < 0n) refuse("invalid-input", "the taker rate cannot be negative");
  const discount = decimal(rates.referralDiscount, "the referral discount"), whole = power(discount.places);
  if (discount.digits < 0n || discount.digits > whole) refuse("invalid-input", "the referral discount must be from 0 to 1");
  const charged: Decimal = { digits: whole - discount.digits, places: discount.places };
  const takerPrice = side === "sell" && isAbove(mark, limit) ? mark : limit;
  return Object.freeze({
    status: "estimated",
    taker: usdc(times(times(size, takerPrice), times(taker, charged))),
    maker: usdc(times(times(size, limit), maker.digits < 0n ? maker : times(maker, charged))),
  });
}

/** Phrased so that a time that is not a number is not fresh either. */
function isFreshAt(quotedAtMs: number, nowMs: number): boolean {
  return nowMs >= quotedAtMs - AHEAD_MS && nowMs <= quotedAtMs + MAX_AGE_MS;
}

/** Builds the preview, or throws a {@link HyperliquidPreviewError} that says which rule refused it. */
export function previewHyperliquidOrder(
  draft: HyperliquidOrderDraft, nowMs: number, config: HyperliquidPreviewConfig = HYPERLIQUID_PREVIEW_CONFIG,
): HyperliquidOrderPreview {
  const { network, market, side, size: sizeText, limitPrice, mark, feeRates } = copy(draft, "the order");
  if (network !== "testnet") refuse("network-not-allowed", "Hyperliquid previews serve testnet only");
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0) refuse("invalid-input", "the current time must be whole Unix milliseconds");
  const maxMultiple = decimal(copy(config, "the preview configuration").maxBuyMarkMultiple, "the highest multiple of the mark");
  if (isAbove({ digits: 1n, places: 0 }, maxMultiple)) refuse("invalid-input", "the highest multiple of the mark must be at least 1");
  const { coin, sizeDecimals } = copy(market, "the market");
  if (typeof coin !== "string" || !/^[A-Za-z0-9]+$/.test(coin)) refuse("invalid-input", "expected a perpetual coin name");
  if (!Number.isSafeInteger(sizeDecimals) || sizeDecimals < 0 || sizeDecimals > MAX_PLACES) {
    refuse("invalid-input", "the size decimals must be whole, from 0 to " + MAX_PLACES);
  }
  if (side !== "buy" && side !== "sell") refuse("invalid-input", "the side must be buy or sell");

  const size = decimal(sizeText, "the size"), limit = decimal(limitPrice, "the limit price");
  if (size.digits <= 0n) refuse("size-not-positive", "the size must be above zero");
  if (limit.digits <= 0n) refuse("price-not-positive", "the limit price must be above zero");
  if (size.places > sizeDecimals) {
    refuse("size-too-precise", "a size of " + coin + " has at most " + sizeDecimals + " decimals");
  }
  // The venue takes a whole price of any length.
  const pricePlaces = MAX_PLACES - sizeDecimals;
  if (limit.places > pricePlaces || (limit.places > 0 && limit.digits.toString().length > MAX_PRICE_DIGITS)) {
    refuse("price-too-precise", "a price of " + coin + " must be a whole number, or have at most " + MAX_PRICE_DIGITS +
      " significant digits and " + pricePlaces + " decimals");
  }

  if (mark === undefined || mark === null) refuse("missing-mark", "there is no mark price for " + coin);
  const quote = copy(mark, "the mark price");
  if (quote.network !== "testnet") refuse("network-not-allowed", "the mark price of a preview must name the testnet");
  if (quote.coin !== coin) refuse("invalid-input", "the mark price is for another coin");
  if (quote.state === "unknown") {
    if (quote.reason === "stale" || quote.reason === "clock-skew") {
      refuse("stale-quote", "the mark price of " + coin + " is not fresh");
    }
    refuse("missing-mark", "there is no mark price for " + coin);
  }
  if (quote.state !== "observed") refuse("invalid-input", "the mark price has an unrecognised state");
  const { price, receivedAtMs } = quote;
  // Marks do not follow the price rule above: the venue sends "48239.6" for BTC.
  const markPrice = decimal(price, "the mark price");
  if (markPrice.digits <= 0n) refuse("missing-mark", "there is no mark price for " + coin);
  if (!Number.isSafeInteger(receivedAtMs) || receivedAtMs <= 0) refuse("invalid-input", "the mark price has no valid time");
  if (!isFreshAt(receivedAtMs, nowMs)) refuse("stale-quote", "the mark price of " + coin + " is not fresh");
  if (side === "buy" && isAbove(limit, times(markPrice, maxMultiple))) {
    refuse("price-too-far", "a buy at " + plain(limit) + " USDC is above " + plain(maxMultiple) + " times the mark price of " +
      plain(markPrice) + " USDC");
  }

  return Object.freeze({
    network, coin, side,
    size: plain(size),
    limitPrice: plain(limit),
    orderValue: plain(times(size, limit)),
    markPrice: plain(markPrice),
    markDistanceBps: distanceBps(limit, markPrice),
    venueFee: estimateFee(feeRates, side, size, limit, markPrice),
    barkFeeBps: 0n,
    quotedAtMs: receivedAtMs,
    freshUntilMs: receivedAtMs + MAX_AGE_MS,
  });
}

/** Whether the preview may still be shown as current. Ask again whenever it is drawn, because a preview
 * grows old while it is on screen. */
export function isHyperliquidPreviewFresh(preview: HyperliquidOrderPreview, nowMs: number): boolean {
  return isFreshAt(preview.quotedAtMs, nowMs);
}

const feeText = (amount: string): string =>
  amount.startsWith("-") ? "a rebate of " + amount.slice(1) + " USDC" : amount + " USDC";

/** With a sign and a word, because a screen reader can skip the sign. */
const distanceText = (bps: string): string =>
  bps === "0" ? "0 bps, equal to it" : bps.startsWith("-") ? bps + " bps, below it" : "+" + bps + " bps, above it";

/** The text of a confirmation, derived from the preview. It also says if the preview is fresh at `nowMs`. */
export function describeHyperliquidPreview(preview: HyperliquidOrderPreview, nowMs: number): string {
  const { network, coin, side, size, limitPrice, orderValue, markPrice, markDistanceBps, venueFee, barkFeeBps } = preview;
  return "Preview only, no order is placed (" + network + "). " +
    (side === "buy" ? "Buy " : "Sell ") + size + " " + coin + " at " + limitPrice + " USDC or " +
    (side === "buy" ? "lower" : "higher") + ". Order value: " + orderValue + " USDC. " +
    (venueFee.status === "estimated"
      ? "Estimated venue fee: " + feeText(venueFee.taker) + " if it fills at once, " + feeText(venueFee.maker) +
        " if it rests in the book first. "
      : "Venue fee: " + venueFee.status + " (" + venueFee.reason + "). ") +
    "Bark fee: 0 USDC (" + barkFeeBps + " bps). " +
    "Mark price: " + markPrice + " USDC (limit price: " + distanceText(markDistanceBps) + "), " +
    (isHyperliquidPreviewFresh(preview, nowMs) ? "fresh." : "no longer fresh. Get a new preview.");
}
