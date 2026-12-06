import type { CurveParams, ExactRational as Q, FeeComponents } from "@bark/curve";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";
import { idealOpening, type RationalCurveState, type ReservePolicy } from "./policy.js";
import { ceil, compare, divide, floor, multiply, rational, shift } from "./rational.js";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
requireAssumption("DECISION-Q01-FINAL-TRADE");
requireAssumption("DECISION-Q01-VENUE-UNITS");
const D = 10_000n;
export type Crossing = "bounded-exact-in" | "partial-fill" | "exact-out";
export interface EngineQuote {
  readonly synthetic: true;
  readonly profile: "test";
  readonly provisional: true;
  readonly amountIn: bigint;
  readonly amountOut: bigint;
  readonly request: { readonly side: "buy" | "sell"; readonly mode: "exact-in" | "exact-out"; readonly amount: bigint };
  readonly dust: boolean;
  readonly unusedInput: bigint;
  // Constant-product output at the consumed input (buy principal or sell tokens), before floor/cap.
  readonly reserveStage: Q;
  readonly rawFloor: bigint;
  // Buy principal less the continuous cost of the delivered tokens. Inapplicable to sells.
  readonly incrementalPrincipalExcess: Q | null;
  readonly exactAmountOut: Q;
  readonly fees: FeeComponents;
  readonly stateAfter: RationalCurveState;
}
export interface EngineAdapter {
  readonly opening: RationalCurveState;
  spotPrice(state: RationalCurveState): Q;
  progress(state: RationalCurveState): Q;
  budget(state: RationalCurveState): bigint;
  quote(state: RationalCurveState, side: "buy" | "sell", mode: "exact-in" | "exact-out", amount: bigint): EngineQuote;
}

function difference(a: Q, b: Q): Q {
  return rational(a.numerator*b.denominator - b.numerator*a.denominator, a.denominator*b.denominator);
}

// Constant-product output for an exact (possibly fractional) input.
function output(inputReserve: Q, outputReserve: Q, input: Q): Q {
  const sum = rational(inputReserve.numerator * input.denominator + input.numerator * inputReserve.denominator,
    inputReserve.denominator * input.denominator);
  return divide(multiply(input, outputReserve), sum);
}
function continuousCost(inputReserve: Q, outputReserve: Q, out: bigint): Q {
  return divide(multiply(inputReserve, rational(out)), shift(outputReserve, -out));
}
function required(inputReserve: Q, outputReserve: Q, out: bigint): bigint {
  return ceil(continuousCost(inputReserve, outputReserve, out));
}

function splitFee(gross: bigint, rates: readonly bigint[]): FeeComponents {
  const products = rates.map(rate => gross * rate);
  const shares = products.map(product => product / D);
  const total = ceil(rational(products.reduce((a,b) => a+b), D));
  const order = products.map((product, index) => ({ index, remainder: product % D }))
    .sort((a,b) => Number(b.remainder - a.remainder));
  const residual = total - shares.reduce((a,b) => a+b);
  for (const { index } of order.slice(0, Number(residual))) shares[index] += 1n;
  const [service, creator, restrictedSupport, pool] = shares;
  return { service, creator, restrictedSupport, pool, total };
}

export function idealPrice(p: CurveParams, sold: bigint): Q {
  if (sold < 0n || sold > p.saleInventory) throw new RangeError("sold outside allocation");
  const { x, y } = idealOpening(p);
  const remaining = shift(x, -sold);
  return divide(multiply(x,y), multiply(remaining,remaining));
}

export function recalibrate(p: CurveParams, deduction: bigint): CurveParams {
  if (deduction < 0n) throw new RangeError("negative deduction");
  const revised = { ...p, saleInventory: p.saleInventory - deduction, grossPoolTokens: p.grossPoolTokens + deduction };
  return { ...revised, openingPrice: idealPrice(revised, 0n), terminalPrice: idealPrice(revised, revised.saleInventory) };
}

export function createTestEngine(params: CurveParams, policy: ReservePolicy, crossing: Crossing) {
  const p = structuredClone(params);
  const sale = p.saleInventory;
  if (!["bounded-exact-in", "partial-fill", "exact-out"].includes(crossing) ||
      !p.quoteAsset.assetId.trim() || ![p.tokenDecimals,p.quoteAsset.decimals].every(
        value => Number.isInteger(value) && value >= 0 && value <= 255)) throw new RangeError("invalid configuration");
  const target = idealPrice(p, sale);
  for (const [actual, expected] of [[p.terminalPrice, target], [p.openingPrice, idealPrice(p, 0n)]]) {
    if (actual.denominator <= 0n || compare(actual, expected) !== 0) throw new RangeError("inconsistent price");
  }
  const f = p.feeRates;
  const rates = [f.serviceBps, f.creatorBps, f.restrictedSupportBps, f.poolBps].map(rate => {
    if (!Number.isSafeInteger(rate) || rate < 0) throw new RangeError("invalid fee component");
    return BigInt(rate);
  });
  const retained = D - rates.reduce((a,b) => a+b);
  if (retained <= 0n) throw new RangeError("invalid aggregate fee");
  if (retained === D) requireAssumption("DECISION-Q03-ROUNDING");
  else requireAssumption("ASSUME-Q03-SYNTHETIC-FEE-SHEET");
  const grossForNet = (net: bigint) => ceil(rational(net*D, retained));
  const seed = policy.opening(idealOpening(p));
  if (compare(seed.x, rational(sale)) <= 0 || seed.y.numerator <= 0n) throw new RangeError("invalid seeds");

  // A state belongs to this calibration. Reconstructed snapshots undergo the same algebraic checks.
  const states = new WeakSet<RationalCurveState>();
  function snapshot(sold: bigint, backing: bigint): RationalCurveState {
    const x = shift(seed.x, -sold);
    const y = shift(seed.y, backing);
    if (sold < 0n || sold > sale || backing < 0n ||
        compare(multiply(x,y), multiply(seed.x,seed.y)) < 0) throw new RangeError("invalid state");
    const finalInput = required(y, x, sale-sold);
    const availableAtTarget = p.netQuoteTarget > backing ? p.netQuoteTarget - backing : 0n;
    const tokensAtTarget = floor(output(y, x, rational(availableAtTarget)));
    const remaining = sale - sold;
    const finalX = shift(x, sold-sale);
    const finalY = shift(y, finalInput);
    const state = Object.freeze({ synthetic: true, profile: "test", policy: policy.name,
      tokensSold: sold, actualQuoteReserve: backing, x: Object.freeze(x), y: Object.freeze(y),
      deviation: Object.freeze({ principalOvershoot: backing + finalInput - p.netQuoteTarget,
        terminalCrossProductDrift: Object.freeze(difference(multiply(finalY,rational(target.denominator)),
          multiply(finalX,rational(target.numerator)))),
        saleInventoryEffect: tokensAtTarget < remaining ? tokensAtTarget - remaining : 0n }),
    } as const);
    states.add(state);
    return state;
  }
  function check(state: RationalCurveState) {
    if (!states.has(state)) throw new RangeError("foreign state");
  }
  function budget(state: RationalCurveState) {
    check(state);
    return grossForNet(required(state.y, state.x, sale - state.tokensSold));
  }
  function quote(state: RationalCurveState, side: "buy" | "sell", mode: "exact-in" | "exact-out", amount: bigint): EngineQuote {
    check(state);
    if (typeof amount !== "bigint" || amount <= 0n || !["buy","sell"].includes(side) ||
        !["exact-in","exact-out"].includes(mode)) throw new RangeError("invalid request");
    const { x, y, tokensSold, actualQuoteReserve } = state;
    const remaining = sale - tokensSold;
    let amountIn = amount;
    let amountOut: bigint;
    let fees: FeeComponents;
    let exactAmountOut: Q;
    let reserveStage: Q;
    let rawFloor: bigint;
    let incrementalPrincipalExcess: Q | null = null;
    let stateAfter: RationalCurveState;
    if (side === "buy") {
      const cap = budget(state);
      if (remaining === 0n) throw new RangeError("sale closed");
      if (mode === "exact-out") {
        if (amount > remaining) throw new RangeError("output exceeds inventory");
        amountIn = grossForNet(required(y,x,amount));
      } else if (amount > cap) {
        if (crossing === "exact-out") throw new RangeError("requires exact-out finishing request");
        if (crossing === "bounded-exact-in") throw new RangeError("above remaining budget");
        amountIn = cap;
      }
      fees = splitFee(amountIn,rates);
      const principal = amountIn - fees.total;
      reserveStage = output(y,x,rational(principal));
      rawFloor = floor(reserveStage);
      amountOut = mode === "exact-out" ? amount : rawFloor > remaining ? remaining : rawFloor;
      incrementalPrincipalExcess = difference(rational(principal), continuousCost(y,x,amountOut));
      const witness = output(y,x,rational(amountIn*retained,D));
      exactAmountOut = compare(witness,rational(remaining)) > 0 ? rational(remaining) : witness;
      stateAfter = snapshot(tokensSold + amountOut, actualQuoteReserve + principal);
    } else {
      let gross = 0n;
      if (mode === "exact-out") {
        gross = grossForNet(amount);
        if (gross > actualQuoteReserve) throw new RangeError("insufficient backing");
        amountIn = required(x,y,gross);
      }
      reserveStage = output(x,y,rational(amountIn));
      rawFloor = floor(reserveStage);
      if (mode === "exact-in") gross = rawFloor;
      if (amountIn > tokensSold || gross > actualQuoteReserve) throw new RangeError("oversell");
      fees = splitFee(gross,rates);
      amountOut = gross - fees.total;
      exactAmountOut = multiply(reserveStage, rational(retained,D));
      stateAfter = snapshot(tokensSold - amountIn, actualQuoteReserve - gross);
    }
    return { synthetic: true, profile: "test", provisional: true, amountIn, amountOut, fees,
      request: { side, mode, amount }, dust: amountOut === 0n, reserveStage, rawFloor, incrementalPrincipalExcess,
      unusedInput: mode === "exact-in" ? amount - amountIn : 0n, exactAmountOut, stateAfter };
  }
  return { opening: snapshot(0n,0n), snapshot, budget, quote,
    spotPrice(state: RationalCurveState) { check(state); return divide(state.y,state.x); },
    progress(state: RationalCurveState) { check(state); return rational(state.tokensSold,sale); },
  } satisfies EngineAdapter & { snapshot(sold: bigint, backing: bigint): RationalCurveState };
}
