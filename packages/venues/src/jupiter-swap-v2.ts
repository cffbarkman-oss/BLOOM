import { createHash } from "node:crypto";
import { requireOwnerDecision } from "@bark/frontier";
import type { FetchLike } from "@bark/solana";
import { JsonHttpClient } from "./http.js";
import { VenueUnavailableError } from "./types.js";

/**
 * Jupiter Swap V2: order, sign, execute.
 *
 * Verified against api.jup.ag on 2026-11-08, no key required for the order
 * step. An order returns a base64 transaction that is already built and only
 * needs the taker's signature - which is why this module stops at execute()
 * taking a signed string. Nothing here holds a key.
 *
 * The order payload carries the three things a trading UI has to show but
 * usually hides: the fee breakdown, the price impact, and the expiry bound
 * (lastValidBlockHeight). A quote that has expired is the most common cause of
 * a "failed" trade that was never really attempted.
 */

/** A hop field the response does not report is null (unavailable), never 0, 0n or "". */
export interface JupiterV2RouteStep {
  percent: number | null;
  bps: number | null;
  usdValue: number | null;
  ammKey: string | null;
  label: string;
  inputMint: string | null;
  outputMint: string | null;
  inAmount: bigint | null;
  outAmount: bigint | null;
}

/**
 * A field the response does not report is null (unavailable). It is never filled with a zero, an
 * empty string, a default mode or the requested value: an unknown fee is not a fee of 0.
 */
export interface JupiterV2Order {
  /** "aggregator" or "ultra" - Jupiter's routing mode. "unknown" when not reported. */
  swapType: string;
  mode: string;
  router: string;
  inputMint: string | null;
  outputMint: string | null;
  inAmount: bigint | null;
  outAmount: bigint | null;
  /** Minimum output for ExactIn or maximum input for ExactOut. */
  otherAmountThreshold: bigint | null;
  swapMode: string | null;
  slippageBps: number | null;
  /** Fraction (negative means the price moved against the taker). */
  priceImpact: number | null;
  inUsdValue: number | null;
  outUsdValue: number | null;
  routePlan: JupiterV2RouteStep[];
  /** Platform fee actually charged, in basis points and in the fee mint. */
  feeBps: number | null;
  feeMint: string | null;
  signatureFeeLamports: bigint | null;
  prioritizationFeeLamports: bigint | null;
  rentFeeLamports: bigint | null;
  /** Network, priority and rent fees charged across all payers. Null when any of the three is not reported. */
  totalLamportCost: bigint | null;
  /** Required taker lamports when SOL input is funded natively. Null for incomplete payer or quote evidence. */
  nativeFundedLamports: bigint | null;
  /** Unsigned, base64-encoded transaction ready for the taker to sign. Null when the response carries none. */
  transaction: string | null;
  transactionVersion: number | null;
  /** Expiry: the order is invalid after this block height. 0n when not reported (isExpired then returns null). */
  lastValidBlockHeight: bigint;
  requestId: string | null;
}

export interface JupiterV2OrderRequest {
  inputMint: string;
  outputMint: string;
  amount: bigint;
  taker: string;
  slippageBps?: number;
  swapMode?: "ExactIn" | "ExactOut";
  /** Referral / platform fee account when Bark charges one. */
  referralAccount?: string;
  referralFee?: number;
}

export interface JupiterV2ExecuteResult {
  replaceable: false;
  status: string;
  signature: string | null;
  code: number | null;
  error: string | null;
}

interface RawStep {
  percent?: number;
  bps?: number | null;
  usdValue?: number | null;
  swapInfo?: {
    ammKey?: string;
    label?: string;
    inputMint?: string;
    outputMint?: string;
    inAmount?: string;
    outAmount?: string;
  };
}

interface RawOrder {
  taker?: string;
  signatureFeePayer?: string;
  prioritizationFeePayer?: string;
  rentFeePayer?: string;
  swapType?: string;
  mode?: string;
  router?: string;
  inputMint?: string;
  outputMint?: string;
  inAmount?: string;
  outAmount?: string;
  otherAmountThreshold?: string;
  swapMode?: string;
  slippageBps?: number;
  priceImpact?: number;
  priceImpactPct?: string;
  inUsdValue?: number;
  outUsdValue?: number;
  routePlan?: readonly RawStep[];
  feeBps?: number;
  feeMint?: string;
  signatureFeeLamports?: number;
  prioritizationFeeLamports?: number;
  rentFeeLamports?: number;
  transaction?: string;
  transactionVersion?: number;
  /** Jupiter returns this as a string; accept both and normalise to bigint. */
  lastValidBlockHeight?: number | string;
  requestId?: string;
}

// Test transports share this process-local fence. The effectful export is disabled.
const attemptedMessages = new Set<string>();
const attemptedRequests = new Set<string>();

function unknownExecution(): JupiterV2ExecuteResult {
  return { status: "unknown", replaceable: false, signature: null, error: null, code: null };
}

export class JupiterSwapV2Venue {
  public readonly id = "jupiter-swap-v2";

  /** True only for an injected transport on a non-routable base (see syntheticBase). */
  private readonly injectedTransport: boolean;
  private readonly client: JsonHttpClient;

  /** An injected transport never defaults to the mainnet host: without an explicit base it gets a non-routable one. */
  constructor(options: { baseUrl?: string; fetch?: FetchLike } = {}) {
    const baseUrl = options.baseUrl ?? (options.fetch === undefined ? "https://api.jup.ag" : SYNTHETIC_BASE);
    this.injectedTransport = options.fetch !== undefined && syntheticBase(baseUrl);
    this.client = new JsonHttpClient({ baseUrl, fetch: options.fetch });
  }

  /**
   * Requests a firm order. No credentials required. The order is returned only if it describes the
   * requested trade: a response that names a different mint, amount, swap mode or slippage, or that
   * lacks an amount, the slippage threshold or a network fee part, is rejected with VenueUnavailableError.
   * Slippage must be an integer within 0..10,000 bps (N7); anything else is refused before the request is built.
   */
  async order(request: JupiterV2OrderRequest): Promise<FirmOrder> {
    const slippageBps = request.slippageBps ?? 50;
    if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > MAX_SLIPPAGE_BPS) {
      refuse("slippageBps must be an integer within 0..10000 bps");
    }
    const swapMode = request.swapMode ?? "ExactIn";
    const query: Record<string, string | number | boolean | undefined> = {
      inputMint: request.inputMint,
      outputMint: request.outputMint,
      amount: request.amount.toString(),
      taker: request.taker,
      slippageBps,
      swapMode,
    };
    if (request.referralAccount !== undefined) {
      query.referralAccount = request.referralAccount;
    }
    if (request.referralFee !== undefined) {
      query.referralFee = request.referralFee;
    }
    const raw = await this.client.get<RawOrder>("/swap/v2/order", query);
    return firmOrder(parseOrder(raw), request, swapMode, slippageBps);
  }

  /**
   * Submits a signed transaction.
   *
   * The signature must come from the taker's wallet; this library never holds
   * a key. Execution status is advisory - reconcile against chain state before
   * telling a user their trade settled. The test-profile seam opens only for an
   * injected transport on a non-routable base; every other caller meets the N1 fence.
   */
  async execute(signedTransaction: string, requestId?: string): Promise<JupiterV2ExecuteResult> {
    if (process.env.BARK_FRONTIER_PROFILE !== "test" || !this.injectedTransport) {
      requireOwnerDecision("N1", "venues.jupiterExecute");
    }
    const digest = createHash("sha256").update(Buffer.from(signedTransaction, "base64")).digest("hex");
    if (attemptedMessages.has(digest) || (requestId !== undefined && attemptedRequests.has(requestId))) return unknownExecution();
    attemptedMessages.add(digest);
    if (requestId !== undefined) attemptedRequests.add(requestId);
    const raw = await this.client.post<{
      status?: string;
      signature?: string;
      code?: number;
      error?: string;
    }>("/swap/v2/execute", {
      signedTransaction,
      ...(requestId === undefined ? {} : { requestId }),
    }).catch(() => null);
    return {
      replaceable: false,
      status: raw?.status ?? "unknown",
      signature: raw?.signature ?? null,
      code: raw?.code ?? null,
      error: raw?.error ?? null,
    };
  }
}

const WRAPPED_SOL = "So11111111111111111111111111111111111111112";

/** N7: slippage is capped at 10,000 bps (100%) everywhere. 10,000 itself is allowed. */
const MAX_SLIPPAGE_BPS = 10_000;

/** Base given to an injected transport that names none. No transport can dial this scheme. */
const SYNTHETIC_BASE = "synthetic://jupiter-swap-v2.invalid";

/**
 * True for a base no request can leave the process on: the synthetic scheme above, or an http(s)
 * host under the reserved .invalid top-level domain (RFC 6761). Anything else, including the
 * mainnet host, userinfo forms and loopback, is treated as routable.
 */
function syntheticBase(baseUrl: string): boolean {
  return /^synthetic:\/\/[a-z0-9.-]+(?:\/|$)/i.test(baseUrl) ||
    /^https?:\/\/(?:[a-z0-9-]+\.)*invalid(?::\d+)?(?:\/|$)/i.test(baseUrl);
}

/** Error text names the field only. Provider-supplied values are never copied into it. */
function refuse(detail: string): never {
  throw new VenueUnavailableError("jupiter-swap-v2", "order: " + detail);
}

const absent = (value: unknown): value is null | undefined => value === undefined || value === null;

/** Identity text (a mint, the swap mode): absent is null, anything but a non-blank string is refused. */
function reportedText(value: unknown, field: string): string | null {
  if (absent(value)) return null;
  if (typeof value !== "string" || value.trim().length === 0) refuse("invalid " + field);
  return value;
}

/** Descriptive text that binds nothing (a label, a key, the transaction): unusable is unavailable. */
function descriptiveText(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/** Base units: unsigned decimal text or a safe non-negative integer. An empty string is not zero. */
function reportedUnits(value: unknown, field: string): bigint | null {
  if (absent(value)) return null;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value !== "string" || !/^\d+$/.test(value)) refuse("invalid " + field);
  return BigInt(value);
}

function reportedNumber(value: unknown, field: string): number | null {
  if (absent(value)) return null;
  if (typeof value !== "number" && (typeof value !== "string" || !/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value))) {
    refuse("invalid " + field);
  }
  const reported = Number(value);
  if (!Number.isFinite(reported)) refuse("invalid " + field);
  return reported;
}

/**
 * Taker lamports the order needs when SOL input is funded natively. Null when a fee, its payer,
 * the taker, the input mint, the swap mode or the principal is not reported: a missing mode is
 * not ExactIn.
 */
function requiredNativeBalance(
  raw: RawOrder,
  order: Pick<JupiterV2Order, "inputMint" | "swapMode" | "inAmount" | "otherAmountThreshold">,
  parts: readonly (readonly [bigint | null, unknown])[],
): bigint | null {
  if (order.inputMint === null || typeof raw.taker !== "string" || raw.taker.length === 0) return null;
  let amount = 0n;
  for (const [fee, payer] of parts) {
    if (fee === null || (fee > 0n && (typeof payer !== "string" || payer.length === 0))) return null;
    if (payer === raw.taker) amount += fee;
  }
  if (order.inputMint !== WRAPPED_SOL) return amount;
  const principal = order.swapMode === "ExactIn" ? order.inAmount : order.swapMode === "ExactOut" ? order.otherAmountThreshold : null;
  return principal === null ? null : amount + principal;
}

/**
 * Names the first field in which the response contradicts the request, or null. A mint, swap mode
 * or slippage the response omits is unavailable, not a contradiction. The requested amount is the
 * input for ExactIn and the output for ExactOut, and must be reported.
 */
function differingField(order: JupiterV2Order, request: JupiterV2OrderRequest, swapMode: string, slippageBps: number): string | null {
  if (order.inputMint !== null && order.inputMint !== request.inputMint) return "inputMint";
  if (order.outputMint !== null && order.outputMint !== request.outputMint) return "outputMint";
  if (order.swapMode !== null && order.swapMode !== swapMode) return "swapMode";
  if ((swapMode === "ExactOut" ? order.outAmount : order.inAmount) !== request.amount) return "amount";
  if (order.slippageBps !== null && order.slippageBps !== slippageBps) return "slippageBps";
  return null;
}

/** What order() returns: the fields a consent display cannot do without are present. */
type FirmOrder = JupiterV2Order & { inAmount: bigint; outAmount: bigint; otherAmountThreshold: bigint; totalLamportCost: bigint };

/**
 * Binds a parsed order to its request. The CLI prints both amounts, the threshold and the network
 * fee subtotal as numbers, so an order that lacks one of them is refused here instead of reaching
 * a caller that would have to invent a value. Every other field stays nullable.
 */
function firmOrder(order: JupiterV2Order, request: JupiterV2OrderRequest, swapMode: string, slippageBps: number): FirmOrder {
  const differs = differingField(order, request, swapMode, slippageBps);
  if (differs !== null) refuse("response " + differs + " does not match the request");
  const { inAmount, outAmount, otherAmountThreshold, totalLamportCost } = order;
  if (inAmount === null) refuse("missing inAmount");
  if (outAmount === null) refuse("missing outAmount");
  if (otherAmountThreshold === null) refuse("missing otherAmountThreshold");
  if (totalLamportCost === null) refuse("missing network fee part");
  return { ...order, inAmount, outAmount, otherAmountThreshold, totalLamportCost };
}

/**
 * Parses an order without filling gaps: an absent field is null, a present but malformed one is
 * rejected with VenueUnavailableError. The result is not yet bound to a request (see order()).
 */
export function parseOrder(raw: RawOrder): JupiterV2Order {
  if (typeof raw !== "object" || raw === null) refuse("expected an object");
  if (!absent(raw.routePlan) && !Array.isArray(raw.routePlan)) refuse("invalid routePlan");
  const routePlan: JupiterV2RouteStep[] = (raw.routePlan ?? []).map((step) => {
    if (typeof step !== "object" || step === null) refuse("invalid route step");
    return {
      percent: reportedNumber(step.percent, "route step percent"),
      bps: reportedNumber(step.bps, "route step bps"),
      usdValue: reportedNumber(step.usdValue, "route step usdValue"),
      ammKey: descriptiveText(step.swapInfo?.ammKey),
      label: descriptiveText(step.swapInfo?.label) ?? "unknown",
      inputMint: reportedText(step.swapInfo?.inputMint, "route step inputMint"),
      outputMint: reportedText(step.swapInfo?.outputMint, "route step outputMint"),
      inAmount: reportedUnits(step.swapInfo?.inAmount, "route step inAmount"),
      outAmount: reportedUnits(step.swapInfo?.outAmount, "route step outAmount"),
    };
  });

  const inputMint = reportedText(raw.inputMint, "inputMint");
  const swapMode = reportedText(raw.swapMode, "swapMode");
  const inAmount = reportedUnits(raw.inAmount, "inAmount");
  const otherAmountThreshold = reportedUnits(raw.otherAmountThreshold, "otherAmountThreshold");
  const slippageBps = reportedNumber(raw.slippageBps, "slippageBps");
  if (slippageBps !== null && (!Number.isSafeInteger(slippageBps) || slippageBps < 0)) refuse("invalid slippageBps");
  const feeBps = reportedNumber(raw.feeBps, "feeBps");
  if (feeBps !== null && feeBps < 0) refuse("invalid feeBps");
  const signatureFee = reportedUnits(raw.signatureFeeLamports, "signatureFeeLamports");
  const prioritizationFee = reportedUnits(raw.prioritizationFeeLamports, "prioritizationFeeLamports");
  const rentFee = reportedUnits(raw.rentFeeLamports, "rentFeeLamports");

  return {
    swapType: descriptiveText(raw.swapType) ?? "unknown",
    mode: descriptiveText(raw.mode) ?? "unknown",
    router: descriptiveText(raw.router) ?? "unknown",
    inputMint,
    outputMint: reportedText(raw.outputMint, "outputMint"),
    inAmount,
    outAmount: reportedUnits(raw.outAmount, "outAmount"),
    otherAmountThreshold,
    swapMode,
    slippageBps,
    priceImpact: reportedNumber(raw.priceImpact, "priceImpact") ?? reportedNumber(raw.priceImpactPct, "priceImpactPct"),
    inUsdValue: reportedNumber(raw.inUsdValue, "inUsdValue"),
    outUsdValue: reportedNumber(raw.outUsdValue, "outUsdValue"),
    routePlan,
    feeBps,
    feeMint: reportedText(raw.feeMint, "feeMint"),
    signatureFeeLamports: signatureFee,
    prioritizationFeeLamports: prioritizationFee,
    rentFeeLamports: rentFee,
    nativeFundedLamports: requiredNativeBalance(raw, { inputMint, swapMode, inAmount, otherAmountThreshold }, [
      [signatureFee, raw.signatureFeePayer],
      [prioritizationFee, raw.prioritizationFeePayer],
      [rentFee, raw.rentFeePayer],
    ]),
    totalLamportCost: signatureFee === null || prioritizationFee === null || rentFee === null
      ? null
      : signatureFee + prioritizationFee + rentFee,
    // An empty transaction or request ID carries nothing to sign or to cite.
    transaction: descriptiveText(raw.transaction),
    transactionVersion: typeof raw.transactionVersion === "number" && Number.isFinite(raw.transactionVersion) ? raw.transactionVersion : null,
    lastValidBlockHeight: reportedUnits(raw.lastValidBlockHeight, "lastValidBlockHeight") ?? 0n,
    requestId: descriptiveText(raw.requestId),
  };
}

/** True when the order can no longer land at the given block height. */
export function isExpired(order: JupiterV2Order, currentBlockHeight: bigint): boolean | null {
  if (order.lastValidBlockHeight <= 0n || currentBlockHeight < 0n) return null;
  return currentBlockHeight > order.lastValidBlockHeight;
}
