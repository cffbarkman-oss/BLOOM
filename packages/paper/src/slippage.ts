/** Constant-product price impact for paper fills. Pure simulation: no quote provider, no network,
 * no execution, settlement, custody or signing. Reserves are caller-supplied facts, never fetched.
 */
import {
  referenceDisclosure, type PaperFill, type PaperObservation, type PaperOrder, type ReturnRatio,
  type SimulatedResultsDisclosure,
} from "./types.js";
import { ReferenceSimulator, type FillRejectionReason, type PaperQuoteInput } from "./simulator.js";
import { identifier, nonempty, validTime } from "./validation.js";

/** Model id recorded in every disclosure and receipt this module produces. */
export const CONSTANT_PRODUCT_IMPACT_MODEL = "constant-product-exact-base-v1" as const;

/** Caller-supplied pool reserves for one base asset, observed at `observedAtMs`.
 * `baseReserve` is in the order's base units. `quoteReserve` is in the pool's own quote units
 * (for example lamports), is never converted to paper cents, and is recorded as provenance only:
 * for an exact-base order on x * y = k the impact factor depends on the base reserve alone.
 */
export interface ConstantProductReserves {
  readonly baseAssetId: string;
  readonly baseReserve: bigint;
  readonly quoteReserve: bigint;
  readonly observedAtMs: number;
  readonly sourceReference: string;
}

export type ConstantProductReservesInput = PaperObservation<ConstantProductReserves>;

/** Same simulated, not-verified disclosure and seeded delay as the reference model, with the
 * impact model named; deliberately not equal to `referenceDisclosure(seed)`, so a fill from this
 * model cannot pass as a reference-naive fill (the reference ledger refuses it).
 */
export interface ConstantProductImpactDisclosure extends Omit<SimulatedResultsDisclosure, "model" | "impactModel"> {
  readonly model: "constant-product-impact";
  readonly impactModel: typeof CONSTANT_PRODUCT_IMPACT_MODEL;
}

/** Model id, every input and the exact arithmetic of one modelled fill. */
export interface ConstantProductImpactRecord {
  readonly model: typeof CONSTANT_PRODUCT_IMPACT_MODEL;
  /** The supplied all-in quote is treated as the zero-size price for the order's base units.
   * If that quote already contains impact, this model counts it twice (it understates results).
   */
  readonly quoteTreatment: "supplied-quote-as-zero-size-reference";
  readonly rounding: "against-trader";
  /** This model adds no fee of any kind; any fee is whatever the supplied all-in quote holds. */
  readonly addedFeeBps: 0;
  readonly side: PaperOrder["side"];
  readonly baseUnits: bigint;
  readonly reserves: ConstantProductReserves;
  readonly referenceQuoteUnits: bigint;
  /** Exact x * y = k factor: buy baseReserve / (baseReserve - baseUnits),
   * sell baseReserve / (baseReserve + baseUnits). */
  readonly impactFactor: ReturnRatio;
  /** referenceQuoteUnits * impactFactor, ceil for a buy and floor for a sell. */
  readonly quoteUnits: bigint;
  /** Extra cost (buy) or lost proceeds (sell) against the reference quote; never negative. */
  readonly impactQuoteUnits: bigint;
}

export interface ConstantProductPaperFill extends Omit<PaperFill, "disclosure"> {
  readonly disclosure: ConstantProductImpactDisclosure;
  readonly impact: ConstantProductImpactRecord;
}

export type ConstantProductRejectionReason =
  | FillRejectionReason
  | "unknown-reserves" | "unavailable-reserves" | "invalid-reserves" | "reserves-mismatch"
  | "reserves-after-fill" | "insufficient-liquidity" | "zero-proceeds";

export type ConstantProductSimulationResult = {
  readonly mode: "paper";
  readonly disclosure: ConstantProductImpactDisclosure;
  readonly accountId: PaperOrder["accountId"];
  readonly orderId: PaperOrder["id"];
} & (
  | { readonly status: "filled"; readonly fill: ConstantProductPaperFill }
  | { readonly status: "rejected"; readonly reason: ConstantProductRejectionReason }
);

/** Reference seed and delay rules, with the constant-product model named. */
export function constantProductDisclosure(seed: number): ConstantProductImpactDisclosure {
  return Object.freeze({
    ...referenceDisclosure(seed),
    model: "constant-product-impact",
    impactModel: CONSTANT_PRODUCT_IMPACT_MODEL,
  });
}

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

/** Exact constant-product amount for `baseUnits` against `baseReserve`, scaling the
 * reference amount; rounds against the trader. Null when the pool cannot fill the order
 * (a buy of the whole base reserve or more) or the inputs are not positive bigints.
 */
export function constantProductQuoteUnits(
  side: PaperOrder["side"], baseUnits: bigint, baseReserve: bigint, referenceQuoteUnits: bigint,
): { readonly quoteUnits: bigint; readonly impactFactor: ReturnRatio } | null {
  if (typeof baseUnits !== "bigint" || typeof baseReserve !== "bigint" || typeof referenceQuoteUnits !== "bigint" ||
      baseUnits <= 0n || baseReserve <= 0n || referenceQuoteUnits <= 0n) {
    return null;
  }
  if (side === "buy") {
    if (baseUnits >= baseReserve) return null;
    const denominator = baseReserve - baseUnits;
    return { quoteUnits: ceilDiv(referenceQuoteUnits * baseReserve, denominator), impactFactor: { numerator: baseReserve, denominator } };
  }
  if (side === "sell") {
    const denominator = baseReserve + baseUnits;
    return { quoteUnits: referenceQuoteUnits * baseReserve / denominator, impactFactor: { numerator: baseReserve, denominator } };
  }
  return null;
}

function wellFormed(reserves: ConstantProductReserves): boolean {
  return typeof reserves.baseReserve === "bigint" && reserves.baseReserve > 0n &&
    typeof reserves.quoteReserve === "bigint" && reserves.quoteReserve > 0n &&
    identifier(reserves.baseAssetId) && nonempty(reserves.sourceReference) && validTime(reserves.observedAtMs);
}

/** Reference quote checks and seeded delay, then constant-product impact from the supplied
 * reserves. Missing, unknown or unavailable reserves reject; there is no fallback to the
 * quote or to mid. No partial fills, fees, queueing or price movement during the delay.
 * `atMs` is the optional current time of the reference model's quote time limit.
 */
export function simulateConstantProductFill(
  seed: number, order: PaperOrder, quote: PaperQuoteInput, reserves: ConstantProductReservesInput,
  atMs?: number,
): ConstantProductSimulationResult {
  const disclosure = constantProductDisclosure(seed);
  const reference = new ReferenceSimulator(seed).simulate(order, quote, atMs);
  const result = { mode: "paper" as const, disclosure, accountId: reference.accountId, orderId: reference.orderId };
  const reject = (reason: ConstantProductRejectionReason): ConstantProductSimulationResult =>
    ({ ...result, status: "rejected", reason });

  if (reference.status !== "filled") return reject(reference.reason);
  if (reserves == null || reserves.status === "unknown") return reject("unknown-reserves");
  if (reserves.status === "unavailable") return reject("unavailable-reserves");
  if (reserves.status !== "observed" || reserves.value == null || !wellFormed(reserves.value)) {
    return reject("invalid-reserves");
  }
  const pool = reserves.value;
  if (pool.baseAssetId !== order.baseAssetId) return reject("reserves-mismatch");
  const filled = reference.fill;
  if (pool.observedAtMs > filled.filledAtMs) return reject("reserves-after-fill");

  const modelled = constantProductQuoteUnits(filled.side, filled.baseUnits, pool.baseReserve, filled.quoteUnits);
  if (modelled == null) return reject("insufficient-liquidity");
  if (modelled.quoteUnits <= 0n) return reject("zero-proceeds");

  const impactQuoteUnits = filled.side === "buy"
    ? modelled.quoteUnits - filled.quoteUnits
    : filled.quoteUnits - modelled.quoteUnits;
  const impact: ConstantProductImpactRecord = Object.freeze({
    model: CONSTANT_PRODUCT_IMPACT_MODEL,
    quoteTreatment: "supplied-quote-as-zero-size-reference",
    rounding: "against-trader",
    addedFeeBps: 0,
    side: filled.side,
    baseUnits: filled.baseUnits,
    reserves: Object.freeze({
      baseAssetId: pool.baseAssetId, baseReserve: pool.baseReserve, quoteReserve: pool.quoteReserve,
      observedAtMs: pool.observedAtMs, sourceReference: pool.sourceReference,
    }),
    referenceQuoteUnits: filled.quoteUnits,
    impactFactor: Object.freeze({ ...modelled.impactFactor }),
    quoteUnits: modelled.quoteUnits,
    impactQuoteUnits,
  });
  const fill: ConstantProductPaperFill = { ...filled, disclosure, quoteUnits: modelled.quoteUnits, impact };
  return { ...result, status: "filled", fill };
}
