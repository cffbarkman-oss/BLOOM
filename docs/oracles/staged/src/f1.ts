// Independent synthetic F1 reference. Derivation: curve-engine-and-final-fill.md
// §4 (Configuration A, graduation and rounding), §5 and §5a. Reserves retain
// exact fractional seeds; wallet and backing changes are discrete base units.
// This module is not a runtime curve, provider, or execution interface.
import { add, ceil, compare, divide, floor, multiply, rational, subtract, type Rational } from "./rational.js";

export interface CurveConfig {
  readonly maxSupply: bigint;
  readonly saleInventory: bigint;
  readonly teamTokens: bigint;
  readonly netPoolTokens: bigint;
  readonly grossPoolTokens: bigint;
  readonly netQuoteTarget: bigint;
  /** Explicit synthetic rates: service, creator, restricted support, pool. */
  readonly feeBps: readonly [bigint, bigint, bigint, bigint];
}

export interface CurveState {
  readonly sold: bigint;
  readonly x: Rational;
  readonly y: Rational;
  readonly backing: bigint;
}

export interface CurveRequest {
  readonly side: "buy" | "sell";
  readonly mode: "exact-in" | "exact-out";
  readonly amount: bigint;
}

export type QuoteResult =
  | {
      readonly status: "quoted";
      readonly debit: bigint;
      readonly receipt: bigint;
      /** Actual reserve-stage quote principal (credited on buy, removed on sell). */
      readonly principal: bigint;
      readonly fees: readonly bigint[];
      readonly feeTotal: bigint;
      /** Exact fee-adjusted entitlement (in) or required payment (out). */
      readonly exact: Rational;
      /** Uncapped continuous output at actual discrete principal / token debit. */
      readonly stage: Rational;
      readonly state: CurveState;
      readonly executable: boolean;
    }
  | { readonly status: "refused"; readonly reason: string };

class Refusal extends Error {}
function requireDomain(condition: boolean, reason: string): asserts condition {
  if (!condition) throw new Refusal(reason);
}
const natural = (n: unknown): n is bigint => typeof n === "bigint" && n >= 0n;
const D = 10_000n;
const min = (a: bigint, b: bigint) => a < b ? a : b;

function rate(config: CurveConfig): bigint {
  const rates = config.feeBps;
  requireDomain(Array.isArray(rates) && rates.length === 4 && Array.from(rates).every(natural), "invalid-params");
  const total = rates.reduce((sum, bps) => sum + bps, 0n);
  requireDomain(total < D, "invalid-params");
  return total;
}

export function opening(config: CurveConfig): CurveState {
  const { maxSupply: m, saleInventory: s, teamTokens: t, netPoolTokens: b,
    grossPoolTokens: g, netQuoteTarget: r } = config;
  requireDomain([m, s, t, b, g, r].every(natural), "invalid-params");
  requireDomain(m === s + g + t && g >= b && s > b && b > 0n && r > 0n, "invalid-params");
  rate(config);
  return { sold: 0n, x: rational(s * s, s - b), y: rational(r * b, s - b), backing: 0n };
}

function product(state: CurveState): Rational {
  return multiply(state.x, state.y);
}

export function stateAt(config: CurveConfig, sold: bigint, backing: bigint): CurveState {
  const initial = opening(config);
  requireDomain(natural(sold) && natural(backing) && sold <= config.saleInventory, "invalid-state");
  const state = { sold, backing, x: subtract(initial.x, rational(sold)), y: add(initial.y, rational(backing)) };
  requireDomain(compare(product(state), product(initial)) >= 0, "invalid-state");
  return state;
}

function validateState(config: CurveConfig, state: CurveState): void {
  const derived = stateAt(config, state.sold, state.backing);
  // Structural algebra, not provenance or reachability.
  for (const key of ["x", "y"] as const) {
    const fraction = state[key];
    requireDomain(fraction !== null && typeof fraction === "object"
      && natural(fraction.numerator) && natural(fraction.denominator)
      && fraction.denominator > 0n
      && fraction.numerator === derived[key].numerator
      && fraction.denominator === derived[key].denominator, "invalid-state");
  }
}

function principalFraction(config: CurveConfig): Rational {
  return rational(D - rate(config), D);
}

function allocation(config: CurveConfig, gross: bigint): { fees: bigint[]; feeTotal: bigint } {
  const feeTotal = ceil(rational(gross * rate(config), D));
  // Allocate using exact fractional shares and deterministic priority on ties.
  const shares = config.feeBps.map((b, index) => ({ index, share: rational(gross * b, D) }));
  const fees = shares.map(({ share }) => floor(share));
  const remainders = shares.map(({ share, index }) => ({
    index, remainder: subtract(share, rational(fees[index]!)),
  })).sort((a, b) => -compare(a.remainder, b.remainder) || a.index - b.index);
  let left = feeTotal - fees.reduce((a, b) => a + b, 0n);
  for (const { index, remainder } of remainders) {
    if (left === 0n) break;
    if (remainder.numerator > 0n) {
      fees[index] = fees[index]! + 1n;
      left--;
    }
  }
  requireDomain(left === 0n, "invalid-fees");
  return { fees, feeTotal };
}

function grossForPrincipal(config: CurveConfig, net: bigint): bigint {
  return ceil(divide(rational(net), principalFraction(config)));
}

// Solve the product inequality for an input that permits a given output.
// In each direction the output reserve must stay strictly positive.
function requiredInput(inputReserve: Rational, outputReserve: Rational, output: bigint): Rational {
  return divide(multiply(inputReserve, rational(output)), subtract(outputReserve, rational(output)));
}

// Independent entitlement witness: reduce the post-payment reserve
// implied by the pre-trade product, then take the exact difference.
function entitlement(inputReserve: Rational, outputReserve: Rational, input: Rational): Rational {
  const before = multiply(inputReserve, outputReserve);
  return subtract(outputReserve, divide(before, add(inputReserve, input)));
}

function capped(value: Rational, remaining: bigint): Rational {
  return compare(value, rational(remaining)) <= 0 ? value : rational(remaining);
}

export function graduationBudget(config: CurveConfig, state: CurveState): bigint {
  validateState(config, state);
  const remaining = config.saleInventory - state.sold;
  return grossForPrincipal(config, ceil(requiredInput(state.y, state.x, remaining)));
}

export function quote(config: CurveConfig, state: CurveState, request: CurveRequest): QuoteResult {
  try {
    validateState(config, state);
    const { side, mode, amount } = request;
    requireDomain(natural(amount) && amount > 0n && (side === "buy" || side === "sell")
      && (mode === "exact-in" || mode === "exact-out"), "invalid-request");
    const netFraction = principalFraction(config);
    let debit: bigint, receipt: bigint, principal: bigint;
    let exact: Rational, stage: Rational;
    let fees: bigint[], feeTotal: bigint, next: CurveState;
    if (side === "buy") {
      const remaining = config.saleInventory - state.sold;
      requireDomain(remaining > 0n, "sale-complete");
      if (mode === "exact-in") {
        debit = amount;
        requireDomain(debit <= graduationBudget(config, state), "above-budget");
        ({ fees, feeTotal } = allocation(config, debit));
        principal = debit - feeTotal;
        stage = entitlement(state.y, state.x, rational(principal));
        receipt = min(remaining, floor(stage));
        exact = capped(entitlement(state.y, state.x, multiply(rational(debit), netFraction)), remaining);
      } else {
        receipt = amount;
        requireDomain(receipt <= remaining, "above-inventory");
        const required = requiredInput(state.y, state.x, receipt);
        exact = divide(required, netFraction);
        debit = grossForPrincipal(config, ceil(required));
        ({ fees, feeTotal } = allocation(config, debit));
        principal = debit - feeTotal;
        stage = entitlement(state.y, state.x, rational(principal));
      }
      next = stateAt(config, state.sold + receipt, state.backing + principal);
    } else {
      if (mode === "exact-in") {
        debit = amount;
        requireDomain(debit <= state.sold, "above-inventory");
        stage = entitlement(state.x, state.y, rational(debit));
        principal = floor(stage);
        requireDomain(principal <= state.backing, "insolvent");
        ({ fees, feeTotal } = allocation(config, principal));
        receipt = principal - feeTotal;
        exact = multiply(stage, netFraction);
      } else {
        receipt = amount;
        principal = grossForPrincipal(config, receipt);
        requireDomain(principal <= state.backing, "insolvent");
        exact = requiredInput(state.x, state.y, principal);
        debit = ceil(exact);
        requireDomain(debit <= state.sold, "above-inventory");
        ({ fees, feeTotal } = allocation(config, principal));
        stage = entitlement(state.x, state.y, rational(debit));
      }
      next = stateAt(config, state.sold - debit, state.backing - principal);
    }
    requireDomain(compare(product(next), product(state)) >= 0, "invalid-invariant");
    return { status: "quoted", debit, receipt, principal, fees, feeTotal, exact, stage, state: next, executable: receipt > 0n };
  } catch (error) {
    if (error instanceof Refusal) return { status: "refused", reason: error.message };
    throw error;
  }
}

export interface SignedRational {
  readonly sign: "negative" | "zero" | "positive";
  readonly magnitude: Rational;
}

function difference(a: Rational, b: Rational): SignedRational {
  const order = compare(a, b);
  return {
    sign: order === 0 ? "zero" : order < 0 ? "negative" : "positive",
    magnitude: order < 0 ? subtract(b, a) : subtract(a, b),
  };
}

/**
 * §4 integer seed disclosure, independent of any provider. The caller gives
 * the proposed representable opening values (e.g. floor X0, ceil Y0).
 * Compare the fee-exclusive one-shot endpoint, not a cumulative drift bound
 * or an admission decision. All signed differences are integer minus R.
 */
export function discloseIntegerInitialization(config: CurveConfig, venue: {
  readonly tokenReserve: bigint;
  readonly quoteReserve: bigint;
}) {
  const ideal = opening(config);
  const { tokenReserve: x, quoteReserve: y } = venue;
  const s = config.saleInventory;
  requireDomain(natural(x) && natural(y) && x > s && y > 0n, "invalid-venue-reserves");
  const idealPrincipal = config.netQuoteTarget;
  const venuePrincipal = ceil(requiredInput(rational(y), rational(x), s));
  const idealTerminalPrice = rational(idealPrincipal, config.netPoolTokens);
  const venueTerminalPrice = rational(y + venuePrincipal, x - s);
  const atTarget = floor(entitlement(rational(y), rational(x), rational(idealPrincipal)));
  return {
    openingTokenDifference: difference(rational(x), ideal.x),
    openingQuoteDifference: difference(rational(y), ideal.y),
    idealPrincipal,
    venuePrincipal,
    principalDifference: venuePrincipal - idealPrincipal,
    idealTerminalPrice,
    venueTerminalPrice,
    terminalPriceDifference: difference(venueTerminalPrice, idealTerminalPrice),
    parityResidual: (y + venuePrincipal) * idealTerminalPrice.denominator
      - (x - s) * idealTerminalPrice.numerator,
    saleShortfallAtTarget: s - min(s, atTarget),
  };
}
