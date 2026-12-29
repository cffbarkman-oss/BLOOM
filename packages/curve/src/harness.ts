/** Development-only conformance checks. Never import this module in a trading path. */
import fc from "fast-check";
import { isFrontierPending } from "@bark/frontier";
import type { CurveEngine } from "./engine.js";
import type { CurveParams, CurveState, ExactRational, Quote, QuoteInput } from "./types.js";

type Property =
  | "floored-output"
  | "round-trip"
  | "monotonic-price"
  | "constant-product"
  | "sale-inventory"
  | "fee-components"
  | "recalibration"
  | "test-domain"
  | "quote-contract";

function check(condition: boolean, property: Property, detail: string): asserts condition {
  if (!condition) throw new Error("curve property [" + property + "]: " + detail);
}

function nonNegative(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 0n;
}

/**
 * The numerator and denominator of an exact non-negative rational object.
 * Anything else, null and primitives included, gives null.
 * Each field is read just once, so a getter cannot pass this check
 * and then hand the caller another value.
 */
function exactParts(value: unknown): readonly [numerator: bigint, denominator: bigint] | null {
  if (value === null || typeof value !== "object") return null;
  const { numerator, denominator } = value as Record<"numerator" | "denominator", unknown>;
  if (!nonNegative(numerator) || typeof denominator !== "bigint" || denominator <= 0n) return null;
  return [numerator, denominator];
}

/** Check structural evidence only; no chosen unit convention or applicable fee policy. */
function hasResolvedUnits(params: CurveParams): boolean {
  return nonNegative(params.netQuoteTarget) && params.netQuoteTarget > 0n &&
    typeof params.quoteAsset?.assetId === "string" && params.quoteAsset.assetId.trim().length > 0 &&
    [params.tokenDecimals, params.quoteAsset.decimals]
      .every(value => Number.isSafeInteger(value) && value >= 0) &&
    [params.feeRates?.serviceBps, params.feeRates?.creatorBps,
      params.feeRates?.restrictedSupportBps, params.feeRates?.poolBps]
      .every(value => Number.isSafeInteger(value) && value >= 0 && value <= 10_000) &&
    [params.openingPrice, params.terminalPrice].every(value => exactParts(value) !== null);
}

/**
 * Test-only exact comparison by cross-multiplication; no floating-point conversion.
 * Throws RangeError, never TypeError, when either operand is not an exact non-negative rational.
 */
export function compareRationals(left: ExactRational, right: ExactRational): -1 | 0 | 1 {
  const leftParts = exactParts(left);
  const rightParts = exactParts(right);
  if (leftParts === null || rightParts === null) {
    throw new RangeError("expected rational objects with non-negative bigint numerators and positive bigint denominators");
  }
  const a = leftParts[0] * rightParts[1];
  const b = rightParts[0] * leftParts[1];
  return a < b ? -1 : a > b ? 1 : 0;
}

function stateBounds(params: CurveParams, state: CurveState): void {
  check(nonNegative(state.tokensSold) && state.tokensSold <= params.saleInventory,
    "sale-inventory", "sold position outside sale inventory");
  check(nonNegative(state.virtualTokenReserve) && state.virtualTokenReserve > 0n &&
    nonNegative(state.virtualQuoteReserve) && state.virtualQuoteReserve > 0n,
    "constant-product", "pricing reserves must be positive");
  check(nonNegative(state.actualQuoteReserve), "quote-contract", "actual backing must be explicit and non-negative");
}

function checkQuote(params: CurveParams, before: CurveState, input: QuoteInput, quote: Quote): void {
  stateBounds(params, quote.stateAfter);
  check(quote.input.side === input.side && quote.input.amountIn === input.amountIn &&
    quote.input.rounding === input.rounding, "quote-contract", "quote input mismatch");
  check(nonNegative(quote.amountIn) && quote.amountIn <= input.amountIn && nonNegative(quote.amountOut),
    "quote-contract", "invalid consumed input or output");
  check(exactParts(quote.exactAmountOut) !== null, "floored-output", "invalid exact output witness");
  check(compareRationals({ numerator: quote.amountOut, denominator: 1n }, quote.exactAmountOut) <= 0,
    "floored-output", "rounded output exceeds exact output witness");

  const fees = quote.fees;
  check([fees.service, fees.creator, fees.restrictedSupport, fees.pool, fees.total].every(nonNegative),
    "fee-components", "fee amounts must be non-negative bigint values");
  check(fees.service + fees.creator + fees.restrictedSupport + fees.pool === fees.total,
    "fee-components", "components do not sum to total");

  check(quote.stateAfter.virtualTokenReserve * quote.stateAfter.virtualQuoteReserve >=
    before.virtualTokenReserve * before.virtualQuoteReserve,
    "constant-product", "pricing reserve product decreased");
  const expectedSold = input.side === "buy"
    ? before.tokensSold + quote.amountOut
    : before.tokensSold - quote.amountIn;
  check(quote.stateAfter.tokensSold === expectedSold, "quote-contract", "sold position disagrees with quote");
}

/** The engine `runCurveProperties` checks: a v1 `CurveEngine` plus one optional test-only hook. */
export interface CurveEngineUnderTest extends CurveEngine {
  /**
   * The largest pool-token deduction that the engine, by its own allocation policy, admits for
   * `params`. Derive it from that policy, never from observed outputs. Without it, the checked
   * domain is every deduction that leaves a nonempty sale: 0 to saleInventory − 1. A declared
   * bound must lie in [1, saleInventory − 1], and the engine must then refuse (throw on) every
   * deduction above it up to saleInventory − 1, so a narrower domain exempts no answered
   * deduction from the checks.
   */
  maxDeduction?(params: CurveParams): bigint;
}

/** Capture the declared fields once, before comparisons, engine calls or replays. */
export function snapshotCurveParams(params: CurveParams): CurveParams {
  const { maxSupply, saleInventory, teamTokens, netPoolTokens, grossPoolTokens, netQuoteTarget,
    tokenDecimals, quoteAsset, feeRates, openingPrice, terminalPrice } = { ...params };
  const { assetId, decimals } = { ...quoteAsset };
  const { serviceBps, creatorBps, restrictedSupportBps, poolBps } = { ...feeRates };
  const price = (value: ExactRational) => {
    if (value === null || typeof value !== "object") return value;
    const { numerator, denominator } = { ...value };
    return Object.freeze({ numerator, denominator });
  };
  return Object.freeze({
    maxSupply, saleInventory, teamTokens, netPoolTokens, grossPoolTokens, netQuoteTarget, tokenDecimals,
    quoteAsset: Object.freeze({ assetId, decimals }),
    feeRates: Object.freeze({ serviceBps, creatorBps, restrictedSupportBps, poolBps }),
    openingPrice: price(openingPrice), terminalPrice: price(terminalPrice),
  });
}

/**
 * Test one admissible, unit-resolved parameter set using reproducible generated cases.
 * Throws (with fast-check seed, path and counterexample) on any failed property.
 * Exact output is an engine-supplied witness, not an independent curve oracle.
 */
export function runCurveProperties(engine: CurveEngineUnderTest, params: CurveParams, seed: number): void {
  runCurvePropertyStages(params, seed, stage => stage(engine));
}

/**
 * The direct harness propagates throws. Reports can capture each stage independently.
 * Every valid bound admits deductions of zero and one.
 */
export function runCurvePropertyStages(
  params: CurveParams, seed: number, run: <T>(stage: (engine: CurveEngineUnderTest) => T) => T | undefined,
): void {
  const p = snapshotCurveParams(params);
  check(Number.isSafeInteger(seed), "test-domain", "integer seed required");
  check([p.maxSupply, p.saleInventory, p.teamTokens, p.netPoolTokens, p.grossPoolTokens].every(nonNegative) &&
    p.saleInventory > 1n && p.netPoolTokens > 0n && p.grossPoolTokens >= p.netPoolTokens &&
    p.saleInventory + p.grossPoolTokens + p.teamTokens === p.maxSupply,
    "test-domain", "need explicit inventory allocation with room for a positive deduction and sale");
  check(hasResolvedUnits(p), "test-domain", "need explicit unit-resolved parameters");
  const maxDeduction = run(engine => {
    const method = engine.maxDeduction;
    const limit: unknown = method === undefined ? p.saleInventory - 1n
      : typeof method === "function" ? method.call(engine, p) : null;
    check(typeof limit === "bigint" && limit > 0n && limit < p.saleInventory,
      "test-domain", "maxDeduction must return a bigint in [1, saleInventory - 1]");
    return limit;
  });
  const options = { seed, numRuns: 100 };
  const trades = run(engine => {
    const opening = Object.freeze({ ...engine.solve(p) });
    stateBounds(p, opening);
    check(opening.tokensSold === 0n, "quote-contract", "solve must return an opening position");
    const budget = engine.graduationThreshold(p, opening);
    check(nonNegative(budget) && budget > 0n, "test-domain", "need a positive opening buy budget");
    return { opening, budget };
  });
  if (trades) run(engine => checkTrades(engine, p, options, trades.opening, trades.budget));
  run(engine => checkPrices(engine, p, options));
  // An unavailable bound leaves only the mandatory domain. Never infer a refusal threshold.
  run(engine => checkDeductions(engine, p, options, maxDeduction ?? 1n));
  if (maxDeduction !== undefined && maxDeduction < p.saleInventory - 1n) {
    run(engine => checkRefusals(engine, p, options, maxDeduction));
  }
}

type RunOptions = { readonly seed: number; readonly numRuns: number };

function checkTrades(engine: CurveEngine, p: CurveParams, options: RunOptions, opening: CurveState, budget: bigint): void {
  let exercisedRoundTrip = false;
  fc.assert(fc.property(fc.bigInt({ min: 1n, max: budget }), amountIn => {
    const buyInput = Object.freeze({ side: "buy", amountIn, rounding: "floor" } as const);
    const buy = engine.quoteBuy(p, opening, buyInput);
    checkQuote(p, opening, buyInput, buy);
    if (buy.amountOut === 0n) return; // Legitimate dust does not define a positive sell.
    const afterBuy = Object.freeze({ ...buy.stateAfter });
    const boughtTokens = buy.amountOut;
    const paid = buy.amountIn;
    const sellInput = Object.freeze({ side: "sell", amountIn: boughtTokens, rounding: "floor" } as const);
    const sell = engine.quoteSell(p, afterBuy, sellInput);
    checkQuote(p, afterBuy, sellInput, sell);
    check(sell.amountIn === boughtTokens, "round-trip", "sell must consume the full purchased amount");
    check(sell.amountOut <= paid, "round-trip", "sell returns more than buy paid");
    if (paid > 0n) exercisedRoundTrip = true;
  }), { ...options, examples: [[1n], [budget]] });
  check(exercisedRoundTrip, "test-domain", "no paid positive-output buy/sell round trip exercised");
}

function checkPrices(engine: CurveEngine, p: CurveParams, options: RunOptions): void {
  const positions = fc.bigInt({ min: 0n, max: p.saleInventory });
  fc.assert(fc.property(positions, positions, (a, b) => {
    const [earlier, later] = a <= b ? [a, b] : [b, a];
    const low = { ...engine.priceAt(p, earlier) };
    const high = { ...engine.priceAt(p, later) };
    const order = compareRationals(low, high);
    if (earlier === later) {
      check(order === 0, "monotonic-price", "price changed at the same sold position");
    } else {
      check(order <= 0, "monotonic-price", "price decreased as sold position increased");
    }
  }), { ...options, examples: [[0n, p.saleInventory], [0n, 0n], [p.saleInventory, p.saleInventory]] });
}

function checkDeductions(engine: CurveEngine, p: CurveParams, options: RunOptions, maxDeduction: bigint): void {
  fc.assert(fc.property(fc.bigInt({ min: 0n, max: maxDeduction }), poolTokens => {
    const revised = snapshotCurveParams(engine.recalibrateForDeductions(p, Object.freeze({ poolTokens })));
    check(revised.maxSupply === p.maxSupply && nonNegative(revised.netPoolTokens) && revised.netPoolTokens >= p.netPoolTokens,
      "recalibration", "net pool inventory lowered or fixed supply changed");
    check(nonNegative(revised.saleInventory) && revised.saleInventory > 0n && nonNegative(revised.grossPoolTokens) &&
      revised.teamTokens === p.teamTokens &&
      revised.grossPoolTokens - revised.netPoolTokens >= p.grossPoolTokens - p.netPoolTokens + poolTokens &&
      revised.saleInventory + revised.grossPoolTokens + revised.teamTokens === revised.maxSupply,
      "recalibration", "gross inventory did not cover deductions or allocations do not conserve supply");
    check(hasResolvedUnits(revised), "recalibration", "revised parameters need explicit resolved units");
  }), { ...options, examples: [[0n], [1n], [maxDeduction]] });
}

function checkRefusals(engine: CurveEngine, p: CurveParams, options: RunOptions, maxDeduction: bigint): void {
  // A declared bound is checked, not trusted. Every deduction above it that still leaves a sale
  // must be refused, so a narrower domain exempts no answered parameter set from the checks above.
  fc.assert(fc.property(fc.bigInt({ min: maxDeduction + 1n, max: p.saleInventory - 1n }), poolTokens => {
    let refused = false;
    try {
      engine.recalibrateForDeductions(p, Object.freeze({ poolTokens }));
    } catch (error) {
      if (isFrontierPending(error) || fc.PreconditionFailure.isFailure(error)) throw error;
      refused = true;
    }
    check(refused, "recalibration", "engine answered a deduction above its declared bound");
  }), { ...options, examples: [[maxDeduction + 1n], [p.saleInventory - 1n]] });
}
