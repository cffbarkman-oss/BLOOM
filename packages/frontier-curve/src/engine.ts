import type { CurveParams, ExactRational as Q, FeeComponents } from "@bark/curve";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";
import { idealOpening, type RationalCurveState, type ReservePolicy } from "./policy.js";
import { ceil, compare, divide, floor, multiply, rational, shift } from "./rational.js";

if (profile !== "test") requireDecision("Q01");
requireAssumption("ASSUME-Q01-GRAD-CROSSING");
requireAssumption("ASSUME-Q01-QUOTE-ASSET");
const D = 10_000n;
/** Hidden, fixed slot on every state an engine issues: what the quotes that led to it left behind. */
const history: unique symbol = Symbol("history");
type Tracked = RationalCurveState & {
  readonly [history]: { readonly carry: readonly bigint[]; readonly closed: boolean };
};
/** Key of the hidden analysis entry on every engine: (backing) => the unlatched sold-out position. */
const hypotheticalExit = Symbol.for("@bark/frontier-curve/hypothetical-exit");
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

/**
 * Aggregate ceiling, allocated by largest remainder with carry.
 *
 * The amount charged is unchanged: ceil(gross × aggregate rate). `carry` holds, per component and
 * in ten-thousandths of a quote base unit, the exact entitlement not yet matched by a whole
 * allocated unit (positive: earned and still owed; negative: a unit allocated ahead of the
 * fraction that earns it). Each component's target is its carry plus its exact share of this
 * trade. Whole units of a non-negative target are allocated, and the units left go one each to
 * the largest remainders, earlier component first on a tie. With no carry this is the stateless
 * rule. With carry, a fraction that loses a unit on one trade is owed on the next, so allocations
 * follow the exact shares instead of dropping them.
 *
 * Invariants on the carry: components sum to zero, each is above −1 unit, and a zero-rate
 * component stays at zero. The round-up charged above the exact shares is credited to the
 * component furthest ahead of its entitlement, which is what keeps the sum at zero. For every
 * component, units allocated so far + carry = exact shares earned + round-ups credited.
 */
function splitFee(gross: bigint, rates: readonly bigint[], carry: readonly bigint[]) {
  const exact = rates.map(rate => gross * rate);
  const total = ceil(rational(exact.reduce((a,b) => a+b), D));
  const target = exact.map((share, i) => carry[i] + share);
  const units = target.map(t => t < 0n ? 0n : t / D);
  const after = target.map((t, i) => t - units[i]*D);
  let left = total - units.reduce((a,b) => a+b);
  if (left > 0n) {
    const ranked = after.map((remainder, index) => ({ index, remainder })).filter(row => row.remainder > 0n)
      .sort((a,b) => a.remainder === b.remainder ? a.index - b.index : a.remainder < b.remainder ? 1 : -1);
    if (BigInt(ranked.length) < left) throw new RangeError("inconsistent fee carry");
    for (const { index } of ranked.slice(0, Number(left))) { units[index] += 1n; after[index] -= D; }
    left = 0n;
  }
  // Components allocated ahead cannot be debited, so the others wait: least owed first.
  for (; left < 0n; left++) {
    let index = -1;
    for (let i = 0; i < units.length; i++) if (units[i] > 0n && (index < 0 || after[i] <= after[index])) index = i;
    if (index < 0) throw new RangeError("inconsistent fee carry");
    units[index] -= 1n;
    after[index] += D;
  }
  const roundUp = total*D - exact.reduce((a,b) => a+b);
  if (roundUp > 0n) {
    let index = 0;
    for (let i = 1; i < after.length; i++) if (after[i] < after[index]) index = i;
    after[index] += roundUp;
  }
  const [service, creator, restrictedSupport, pool] = units;
  const fees: FeeComponents = { service, creator, restrictedSupport, pool, total };
  return { fees, carry: Object.freeze(after) };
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
  if (retained === D) requireAssumption("ASSUME-Q03-ZERO-FEE-PLANNING");
  else requireAssumption("ASSUME-Q03-SYNTHETIC-FEE-SHEET");
  const grossForNet = (net: bigint) => ceil(rational(net*D, retained));
  const seed = policy.opening(idealOpening(p));
  if (compare(seed.x, rational(sale)) <= 0 || seed.y.numerator <= 0n) throw new RangeError("invalid seeds");

  // A state belongs to this calibration. Reconstructed snapshots undergo the same algebraic checks.
  const states = new WeakSet<RationalCurveState>();
  // Each state carries the trade history of the quotes that led to it: the fee fractions carried
  // so far, and whether the sale is complete. Both are fixed, hidden slots on the frozen state
  // (see `history`). Sold tokens only ever reach the sale inventory through the buy that completes
  // the sale, so a sold-out position is a completed sale however the state was obtained:
  // snapshot() rebuilds it closed, exactly as quote() returns it. A rebuilt position has no trade
  // history, so it starts with no fee carry.
  const noCarry: readonly bigint[] = Object.freeze(rates.map(() => 0n));
  function snapshot(sold: bigint, backing: bigint): RationalCurveState {
    return issue(sold, backing, noCarry, sold === sale);
  }
  function issue(sold: bigint, backing: bigint, carry: readonly bigint[], closed: boolean): RationalCurveState {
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
    const state = Object.freeze(Object.defineProperty({ synthetic: true, profile: "test", policy: policy.name,
      tokensSold: sold, actualQuoteReserve: backing, x: Object.freeze(x), y: Object.freeze(y),
      deviation: Object.freeze({ principalOvershoot: backing + finalInput - p.netQuoteTarget,
        terminalCrossProductDrift: Object.freeze(difference(multiply(finalY,rational(target.denominator)),
          multiply(finalX,rational(target.numerator)))),
        saleInventoryEffect: tokensAtTarget < remaining ? tokensAtTarget - remaining : 0n }),
    } as const, history, { value: Object.freeze({ carry, closed }) }));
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
    // Completion latch. The buy that sells the last of the sale inventory closes the curve on
    // both sides: a sell from its resulting state would withdraw the graduation backing and
    // reopen the sale. No quote leaves that state, so trading cannot undo it.
    const { carry, closed } = (state as Tracked)[history];
    if (closed) throw new RangeError("sale closed");
    let amountIn = amount;
    let amountOut: bigint;
    let split: ReturnType<typeof splitFee>;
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
      split = splitFee(amountIn,rates,carry);
      const principal = amountIn - split.fees.total;
      reserveStage = output(y,x,rational(principal));
      rawFloor = floor(reserveStage);
      amountOut = mode === "exact-out" ? amount : rawFloor > remaining ? remaining : rawFloor;
      incrementalPrincipalExcess = difference(rational(principal), continuousCost(y,x,amountOut));
      const witness = output(y,x,rational(amountIn*retained,D));
      exactAmountOut = compare(witness,rational(remaining)) > 0 ? rational(remaining) : witness;
      stateAfter = issue(tokensSold + amountOut, actualQuoteReserve + principal, split.carry, tokensSold + amountOut === sale);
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
      split = splitFee(gross,rates,carry);
      amountOut = gross - split.fees.total;
      exactAmountOut = multiply(reserveStage, rational(retained,D));
      stateAfter = issue(tokensSold - amountIn, actualQuoteReserve - gross, split.carry, false);
    }
    return { synthetic: true, profile: "test", provisional: true, amountIn, amountOut, fees: split.fees,
      request: { side, mode, amount }, dust: amountOut === 0n, reserveStage, rawFloor, incrementalPrincipalExcess,
      unusedInput: mode === "exact-in" ? amount - amountIn : 0n, exactAmountOut, stateAfter };
  }
  const engine = { opening: snapshot(0n,0n), snapshot, budget, quote,
    spotPrice(state: RationalCurveState) { check(state); return divide(state.y,state.x); },
    progress(state: RationalCurveState) { check(state); return rational(state.tokensSold,sale); },
  } satisfies EngineAdapter & { snapshot(sold: bigint, backing: bigint): RationalCurveState };
  // Analysis only, never a live position: the sold-out curve at `backing` with the completion
  // latch left off, to price what a full exit would return if the sale had not closed. It is the
  // one way to obtain a sold-out state that still quotes a sell. It has its own name, under a
  // registered symbol and off the typed engine surface, so rebuilding a position cannot reach it.
  return Object.defineProperty(engine, hypotheticalExit, {
    value: (backing: bigint): RationalCurveState => issue(sale, backing, noCarry, false) });
}
