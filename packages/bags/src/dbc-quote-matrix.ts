import { priceDbcSnapshot, snapshotDbcPricing, type DbcQuote, type DbcQuoteError, type DbcQuoteRequest } from "./dbc-quote.js";

/**
 * Slippage and price-impact matrix over a ladder of exact-in amounts on one DBC pool. It is read-only and
 * pure: no network call, transaction, signature or clock read. Every step uses the exact-in calculation on the
 * same pool, config, side and clock. So each step prices a fresh trade on the pool as given, never a sequence
 * of trades.
 *
 * What each quoted step records, all exact:
 *
 *   - rate: amountOut / amountIn, what the trader gets per unit paid after the venue fee.
 *   - slippageBps: how much worse that rate is than the reference rate, the first quoted step's. It is
 *     10,000 x (1 - rate / reference), rounded up, so a worse rate never shows as 0. A negative value
 *     means a larger amount got a better rate than the reference, which integer rounding can cause.
 *   - priceImpactBps: how much worse that rate is than the pool's fee-free spot rate before trading.
 *     It is 10,000 x (1 - rate / spot), rounded up. The spot price of base in quote is sqrt_price^2 / 2^128,
 *     so a buy's spot rate is 2^128 / sqrt_price^2 base per quote and a sell's is its inverse. The impact
 *     includes the venue fee and the curve's rounding, just as an exact-in trader meets them.
 *   - outputMonotonic: amountOut did not fall from the previous quoted step.
 *   - slippageMonotonic: the rate did not improve on the previous quoted step, compared by exact cross-multiplying.
 *     Both flags are null on the first quoted step, which has no earlier quote.
 *
 * Refusals stay refusals. A step the quote refuses keeps the quote's own code (zero-amount, invalid-amount,
 * exceeds-curve, exceeds-reserve, overflow and the rest) and adds nothing to any summary figure. The whole
 * matrix is refused, before any quote runs, when the request is not an object, the side is not "buy" or
 * "sell", the ladder is not an array of bigints, it is longer than DBC_QUOTE_MATRIX_MAX_STEPS, or its
 * amounts do not rise strictly. Negative, zero and above-u64 bigints are not matrix refusals. Each such
 * amount is a step that the quote refuses for its own reason.
 *
 * An absent quote never reads as safe. With no quoted step every summary figure is null, and with fewer
 * than two the monotonic verdict is null. An empty ladder evaluates no pool or config at all. Bark charges
 * nothing on any step: barkFeeBps is always 0. Slippage bounds for an instruction are not built here.
 */

/** The most amounts one matrix evaluates. */
export const DBC_QUOTE_MATRIX_MAX_STEPS = 64;

const BPS = 10_000n;
const Q128 = 1n << 128n;

export interface DbcQuoteMatrixRequest {
  /** Every field of the single quote except amountIn. Each step shares them. */
  quote: Omit<DbcQuoteRequest, "amountIn">;
  /** Exact-in amounts in the input token's base units: bigints, strictly rising, at most DBC_QUOTE_MATRIX_MAX_STEPS. */
  ladder: readonly bigint[];
}

/** An exact rate of output per input in token base units, in lowest terms. */
export interface DbcQuoteMatrixRate {
  numerator: bigint;
  denominator: bigint;
}

export interface DbcQuoteMatrixQuotedStep {
  /** The amount's position in the ladder. */
  position: number;
  amountIn: bigint;
  ok: true;
  /** quoteDbcExactIn's quote for this amount, unchanged. */
  quote: DbcQuote;
  /** amountOut / amountIn. */
  rate: DbcQuoteMatrixRate;
  /** Against the first quoted step's rate, rounded up; 0 on that step itself. */
  slippageBps: bigint;
  /** Against the pool's fee-free spot rate before the trade, rounded up. */
  priceImpactBps: bigint;
  /** null on the first quoted step. */
  outputMonotonic: boolean | null;
  /** null on the first quoted step. */
  slippageMonotonic: boolean | null;
}

export interface DbcQuoteMatrixRefusedStep {
  position: number;
  amountIn: bigint;
  ok: false;
  /** The quote's own refusal, unchanged. */
  error: DbcQuoteError;
}

export type DbcQuoteMatrixStep = DbcQuoteMatrixQuotedStep | DbcQuoteMatrixRefusedStep;

export interface DbcQuoteMatrix {
  side: "buy" | "sell";
  /** One per ladder amount, in ladder order. */
  steps: DbcQuoteMatrixStep[];
  quoted: number;
  refused: number;
  /** The position of the first quoted step: each slippageBps is measured against its rate. null if none quoted. */
  referencePosition: number | null;
  /** The largest amount the curve quoted; null if none quoted. */
  maxQuotedAmountIn: bigint | null;
  /** The highest slippageBps of any quoted step; null if none quoted. */
  worstSlippageBps: bigint | null;
  /** The highest priceImpactBps of any quoted step; null if none quoted. */
  worstPriceImpactBps: bigint | null;
  /** Every quoted step after the first has both flags true; null with fewer than two quoted steps. */
  monotonic: boolean | null;
  barkFeeBps: 0;
}

export type DbcQuoteMatrixErrorCode =
  /** No request, no quote fields, or a side other than "buy" or "sell". */
  | "invalid-request"
  /** The ladder is not an array, or holds a non-bigint entry. */
  | "invalid-ladder"
  | "ladder-too-long"
  /** An amount is not above the one before it. */
  | "unordered-ladder";

export interface DbcQuoteMatrixError {
  code: DbcQuoteMatrixErrorCode;
  message: string;
}

export type DbcQuoteMatrixResult = { ok: true; matrix: DbcQuoteMatrix } | { ok: false; error: DbcQuoteMatrixError };

function refuse(code: DbcQuoteMatrixErrorCode, message: string): { ok: false; error: DbcQuoteMatrixError } {
  return { ok: false, error: { code, message } };
}

/** ceil(numerator / denominator) for a positive denominator and a numerator of either sign. */
function ceilSigned(numerator: bigint, denominator: bigint): bigint {
  // Bigint division truncates toward zero, which is already the ceiling for a negative quotient.
  return numerator > 0n ? (numerator + denominator - 1n) / denominator : numerator / denominator;
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a;
  let y = b;
  while (y !== 0n) {
    const r = x % y;
    x = y;
    y = r;
  }
  return x;
}

/** 10,000 x (1 - (n / d) / (spotN / spotD)), rounded up. All four inputs are positive. */
function shortfallBps(n: bigint, d: bigint, spotN: bigint, spotD: bigint): bigint {
  const scale = d * spotN;
  return ceilSigned(BPS * (scale - n * spotD), scale);
}

/** Price a validated ladder against a single snapshot. */
export function summarizeDbcQuoteMatrix(request: DbcQuoteMatrixRequest): DbcQuoteMatrixResult {
  if (request === null || typeof request !== "object") return refuse("invalid-request", "no request was supplied");
  const template = request.quote;
  if (template === null || typeof template !== "object") return refuse("invalid-request", "no quote fields were supplied");
  const side = template.side;
  if (side !== "buy" && side !== "sell") return refuse("invalid-request", "side must be \"buy\" or \"sell\"");
  const amounts = request.ladder;
  if (!Array.isArray(amounts)) return refuse("invalid-ladder", "the ladder must be an array of bigint amounts");
  const length = amounts.length;
  if (!Number.isSafeInteger(length) || length < 0) return refuse("invalid-ladder", "invalid ladder length");
  if (length > DBC_QUOTE_MATRIX_MAX_STEPS) {
    return refuse("ladder-too-long", "the ladder has more than " + DBC_QUOTE_MATRIX_MAX_STEPS + " amounts");
  }
  const ladder: bigint[] = [];
  for (let i = 0; i < length; i += 1) {
    const amount: unknown = amounts[i];
    if (typeof amount !== "bigint") return refuse("invalid-ladder", "ladder amount " + i + " is not a bigint");
    if (i > 0 && amount <= (ladder[i - 1] as bigint)) {
      return refuse("unordered-ladder", "ladder amount " + i + " is not above the amount before it");
    }
    ladder.push(amount);
  }

  const steps: DbcQuoteMatrixStep[] = [];
  let reference: DbcQuoteMatrixQuotedStep | null = null;
  let previous: DbcQuoteMatrixQuotedStep | null = null;
  let monotonic: boolean | null = null;
  let worstSlippageBps: bigint | null = null;
  let worstPriceImpactBps: bigint | null = null;
  let quoted = 0;
  const pricing = length === 0 ? null : snapshotDbcPricing(template);
  for (let position = 0; pricing !== null && position < ladder.length; position += 1) {
    const amountIn = ladder[position] as bigint;
    const result = priceDbcSnapshot({ ...pricing, side, amountIn });
    if (!result.ok) {
      steps.push({ position, amountIn, ok: false, error: result.error });
      continue;
    }
    const quote = result.quote;
    // A quote is never zero out (zero-output) or zero in (zero-amount), so both terms are positive.
    const divisor = gcd(quote.amountOut, amountIn);
    const rate = { numerator: quote.amountOut / divisor, denominator: amountIn / divisor };
    const against = reference === null ? rate : reference.rate;
    const slippageBps = shortfallBps(rate.numerator, rate.denominator, against.numerator, against.denominator);
    // The quote has checked the pool's sqrt_price against the config's curve, so it is above 0.
    const spot = pricing.pool.sqrtPrice * pricing.pool.sqrtPrice;
    const priceImpactBps = side === "buy"
      ? shortfallBps(rate.numerator, rate.denominator, Q128, spot)
      : shortfallBps(rate.numerator, rate.denominator, spot, Q128);
    const outputMonotonic = previous === null ? null : quote.amountOut >= previous.quote.amountOut;
    const slippageMonotonic = previous === null
      ? null
      : rate.numerator * previous.rate.denominator <= previous.rate.numerator * rate.denominator;
    if (previous !== null) monotonic = (monotonic ?? true) && outputMonotonic === true && slippageMonotonic === true;
    const step: DbcQuoteMatrixQuotedStep = {
      position, amountIn, ok: true, quote, rate, slippageBps, priceImpactBps, outputMonotonic, slippageMonotonic,
    };
    steps.push(step);
    reference ??= step;
    previous = step;
    quoted += 1;
    if (worstSlippageBps === null || slippageBps > worstSlippageBps) worstSlippageBps = slippageBps;
    if (worstPriceImpactBps === null || priceImpactBps > worstPriceImpactBps) worstPriceImpactBps = priceImpactBps;
  }

  return {
    ok: true,
    matrix: {
      side,
      steps,
      quoted,
      refused: steps.length - quoted,
      referencePosition: reference === null ? null : reference.position,
      maxQuotedAmountIn: previous === null ? null : previous.amountIn,
      worstSlippageBps,
      worstPriceImpactBps,
      monotonic,
      barkFeeBps: 0,
    },
  };
}
