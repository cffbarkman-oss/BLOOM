import type { FetchLike } from "@bark/solana";
import { JsonHttpClient } from "./http.js";
import { VenueUnavailableError } from "./types.js";

/**
 * Jupiter routing.
 *
 * Verified against lite-api.jup.ag on 2026-11-08: a 1 SOL -> BONK quote came
 * back with three hops (Kipseli, JupLend AMM, Scorch) routed through USDC and
 * USDT. That is the point of this client: Bark does not have to build its own
 * router to show a credible route, and it can show the user *why* a price is
 * what it is instead of a single opaque number.
 *
 * No API key required for quoting. Execution (swap) is a separate concern and
 * needs a signer, which this package deliberately does not touch.
 */

export interface JupiterRouteStep {
  ammKey: string;
  label: string;
  inputMint: string;
  outputMint: string;
  inAmount: bigint;
  outAmount: bigint;
  /** Percentage of the order this hop carries, 0..100. Required: a quote that omits it is refused. */
  percent: number;
  updateContextSlot: number | null;
}

/**
 * A field the response does not report is null (unavailable). It is never filled with a zero, an
 * empty string, a default mode or the requested value. The two amounts and each hop's percent are required.
 */
export interface JupiterQuote {
  inputMint: string | null;
  outputMint: string | null;
  inAmount: bigint;
  outAmount: bigint;
  /** Worst-case output after slippage, as computed by Jupiter. */
  otherAmountThreshold: bigint | null;
  swapMode: string | null;
  slippageBps: number | null;
  /** Fraction, as returned by the API (0.0012 = 0.12%). */
  priceImpactPct: number | null;
  /** USD value of the trade when the API can price it. */
  swapUsdValue: number | null;
  routePlan: JupiterRouteStep[];
  contextSlot: number | null;
  timeTaken: number | null;
}

export interface QuoteRequest {
  inputMint: string;
  outputMint: string;
  /** Input amount in the input mint's base units. */
  amount: bigint;
  slippageBps?: number;
  swapMode?: "ExactIn" | "ExactOut";
  restrictIntermediateTokens?: boolean;
}

interface RawRouteStep {
  swapInfo?: {
    ammKey?: string;
    label?: string;
    inputMint?: string;
    outputMint?: string;
    inAmount?: string;
    outAmount?: string;
    updateContextSlot?: string;
  };
  percent?: number;
}

interface RawQuote {
  inputMint?: string;
  outputMint?: string;
  inAmount?: string;
  outAmount?: string;
  otherAmountThreshold?: string;
  swapMode?: string;
  slippageBps?: number;
  priceImpactPct?: string;
  swapUsdValue?: string;
  routePlan?: RawRouteStep[];
  contextSlot?: number;
  timeTaken?: number;
}

const WRAPPED_SOL = "So11111111111111111111111111111111111111112";

/** N7: slippage is capped at 10,000 bps (100%) everywhere. 10,000 itself is allowed. */
const MAX_SLIPPAGE_BPS = 10_000;

/**
 * Jupiter quote client.
 *
 * Routes are parsed into typed steps so the UI can render "SOL -> USDC -> BONK
 * via Kipseli, Scorch" rather than a black box.
 */
export class JupiterSwapVenue {
  public readonly id = "jupiter-swap";

  private readonly client: JsonHttpClient;

  constructor(options: { baseUrl?: string; fetch?: FetchLike } = {}) {
    this.client = new JsonHttpClient({
      baseUrl: options.baseUrl ?? "https://lite-api.jup.ag",
      fetch: options.fetch,
    });
  }

  /**
   * Returns the quote only if it describes the requested trade. A response that names a different
   * mint, amount, swap mode or slippage is rejected with VenueUnavailableError.
   *
   * Slippage must be an integer within 0..10,000 bps (N7). Anything else is refused before the
   * request is built or sent.
   */
  async quote(request: QuoteRequest): Promise<JupiterQuote> {
    const slippageBps = request.slippageBps ?? 50;
    if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > MAX_SLIPPAGE_BPS) {
      refuse("slippageBps must be an integer within 0..10000 bps");
    }
    const swapMode = request.swapMode ?? "ExactIn";
    const raw = await this.client.get<RawQuote>("/swap/v1/quote", {
      inputMint: request.inputMint,
      outputMint: request.outputMint,
      amount: request.amount.toString(),
      slippageBps,
      swapMode,
      restrictIntermediateTokens: request.restrictIntermediateTokens ?? false,
    });
    const quote = parseQuote(raw);
    const differs = differingField(quote, request, swapMode, slippageBps);
    if (differs !== null) refuse("response " + differs + " does not match the request");
    return quote;
  }

  /** Convenience for SOL-denominated quotes, which is most of Bark's traffic. */
  async quoteSolFor(
    outputMint: string,
    lamports: bigint,
    slippageBps = 50,
  ): Promise<JupiterQuote> {
    return this.quote({
      inputMint: WRAPPED_SOL,
      outputMint,
      amount: lamports,
      slippageBps,
    });
  }
}

/** Error text names the field only. Provider-supplied values are never copied into it. */
function refuse(detail: string): never {
  throw new VenueUnavailableError("jupiter-swap", "quote: " + detail);
}

const absent = (value: unknown): value is null | undefined => value === undefined || value === null;

function requiredText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) refuse("missing or invalid " + field);
  return value;
}

/** Base units arrive as unsigned decimal text. An empty string is not zero. */
function requiredUnits(value: unknown, field: string): bigint {
  if (typeof value !== "string" || value.length === 0 || /[^0-9]/.test(value)) refuse("missing or invalid " + field);
  return BigInt(value);
}

function reportedNumber(value: unknown, field: string): number | null {
  if (absent(value)) return null;
  const reported = typeof value === "number" ? value : Number(requiredText(value, field));
  if (!Number.isFinite(reported)) refuse("invalid " + field);
  return reported;
}

/** A hop's percent has no unknown state, so an unreported one is refused. */
function requiredPercent(value: unknown, field: string): number {
  const percent = reportedNumber(value, field);
  if (percent === null || percent < 0 || percent > 100) refuse("missing or invalid " + field);
  return percent;
}

/** Slots arrive as a number or as numeric text. Past 2^53 - 1 a number no longer names one slot. */
function reportedSlot(value: unknown, field: string): number | null {
  const slot = reportedNumber(value, field);
  if (slot !== null && (!Number.isSafeInteger(slot) || slot < 0)) refuse("invalid " + field);
  return slot;
}

/**
 * Names the first field in which the response contradicts the request, or null. A field the
 * response omits is unavailable, not a contradiction. The requested amount is the input for
 * ExactIn and the output for ExactOut.
 */
function differingField(quote: JupiterQuote, request: QuoteRequest, swapMode: string, slippageBps: number): string | null {
  if (quote.inputMint !== null && quote.inputMint !== request.inputMint) return "inputMint";
  if (quote.outputMint !== null && quote.outputMint !== request.outputMint) return "outputMint";
  if (quote.swapMode !== null && quote.swapMode !== swapMode) return "swapMode";
  if ((swapMode === "ExactOut" ? quote.outAmount : quote.inAmount) !== request.amount) return "amount";
  if (quote.slippageBps !== null && quote.slippageBps !== slippageBps) return "slippageBps";
  return null;
}

export function parseQuote(raw: RawQuote): JupiterQuote {
  if (typeof raw !== "object" || raw === null) refuse("expected an object");
  if (!absent(raw.routePlan) && !Array.isArray(raw.routePlan)) refuse("invalid routePlan");
  const routePlan: JupiterRouteStep[] = (raw.routePlan ?? []).map((step) => ({
    ammKey: requiredText(step?.swapInfo?.ammKey, "route step ammKey"),
    label: step.swapInfo?.label ?? "unknown",
    inputMint: requiredText(step.swapInfo?.inputMint, "route step inputMint"),
    outputMint: requiredText(step.swapInfo?.outputMint, "route step outputMint"),
    inAmount: requiredUnits(step.swapInfo?.inAmount, "route step inAmount"),
    outAmount: requiredUnits(step.swapInfo?.outAmount, "route step outAmount"),
    percent: requiredPercent(step.percent, "route step percent"),
    updateContextSlot: reportedSlot(step.swapInfo?.updateContextSlot, "route step updateContextSlot"),
  }));

  const slippageBps = reportedNumber(raw.slippageBps, "slippageBps");
  if (slippageBps !== null && (!Number.isSafeInteger(slippageBps) || slippageBps < 0)) refuse("invalid slippageBps");
  const timeTaken = reportedNumber(raw.timeTaken, "timeTaken");
  if (timeTaken !== null && timeTaken < 0) refuse("invalid timeTaken");
  return {
    inputMint: absent(raw.inputMint) ? null : requiredText(raw.inputMint, "inputMint"),
    outputMint: absent(raw.outputMint) ? null : requiredText(raw.outputMint, "outputMint"),
    inAmount: requiredUnits(raw.inAmount, "inAmount"),
    outAmount: requiredUnits(raw.outAmount, "outAmount"),
    otherAmountThreshold: absent(raw.otherAmountThreshold) ? null : requiredUnits(raw.otherAmountThreshold, "otherAmountThreshold"),
    swapMode: absent(raw.swapMode) ? null : requiredText(raw.swapMode, "swapMode"),
    slippageBps,
    priceImpactPct: reportedNumber(raw.priceImpactPct, "priceImpactPct"),
    swapUsdValue: reportedNumber(raw.swapUsdValue, "swapUsdValue"),
    routePlan,
    contextSlot: reportedSlot(raw.contextSlot, "contextSlot"),
    timeTaken,
  };
}

/** Human summary of a route: "SOL -> USDC -> BONK (Kipseli, JupLend AMM, Scorch)". */
export function describeRoute(quote: JupiterQuote): string {
  if (quote.routePlan.length === 0) {
    return "no route";
  }
  const mints = [quote.routePlan[0]?.inputMint ?? quote.inputMint ?? "unknown"];
  for (const step of quote.routePlan) {
    mints.push(step.outputMint);
  }
  const labels = quote.routePlan.map((step) => step.label).join(", ");
  return mints.join(" -> ") + " (" + labels + ")";
}
