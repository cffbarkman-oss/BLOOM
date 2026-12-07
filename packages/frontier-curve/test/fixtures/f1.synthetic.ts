import type { CurveEngine, CurveParams, CurveState, QuoteInput, QuoteSide } from "@bark/curve";
import { createTestEngine, idealPrice, recalibrate } from "../../src/engine.js";
import type { RationalCurveState, ReservePolicy } from "../../src/policy.js";
import { rational } from "../../src/rational.js";

export const preferred = {
  synthetic: true, profile: "test",
  params: {
    maxSupply: 1000000000000000n, saleInventory: 800000000000000n, netPoolTokens: 200000000000000n,
    grossPoolTokens: 200000000000000n, teamTokens: 0n, netQuoteTarget: 25000000000n,
    tokenDecimals: 6, quoteAsset: { assetId: "synthetic-quote", decimals: 6 },
    openingPrice: rational(1n,128000n), terminalPrice: rational(1n,8000n),
    feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
  } satisfies CurveParams,
} as const;

// V1 has no representation for fractional reserves. Refuse conversion without rounding.
function legacyState(s: RationalCurveState): CurveState {
  if (s.x.denominator !== 1n || s.y.denominator !== 1n) throw new RangeError("v1 cannot encode fractional seeds");
  return { tokensSold: s.tokensSold, actualQuoteReserve: s.actualQuoteReserve,
    virtualTokenReserve: s.x.numerator, virtualQuoteReserve: s.y.numerator };
}
// The engine's separately named analysis entry: the sold-out curve at `backing` with the completion
// latch left off. It prices a hypothetical full exit and is never a live position; snapshot() never
// returns it.
export function hypotheticalExit(engine: object, backing: bigint): RationalCurveState {
  const entry: unknown = Reflect.get(engine, Symbol.for("@bark/frontier-curve/hypothetical-exit"));
  if (typeof entry !== "function") throw new TypeError("not an F1 test engine");
  return entry(backing);
}
// A V1 state has no completion flag, and the V1 property kit prices a sell-back from the buy that
// completes the sale. A rebuilt sold-out position is closed and refuses it, so this fixture prices
// that one sell on the engine's named hypothetical. Buys and budgets use the rebuilt position.
export function legacyAdapter(policy: ReservePolicy): CurveEngine {
  function restore(p: CurveParams, s: CurveState, side?: QuoteSide) {
    const engine = createTestEngine(p,policy,"bounded-exact-in");
    const state = side === "sell" && s.tokensSold === p.saleInventory
      ? hypotheticalExit(engine,s.actualQuoteReserve) : engine.snapshot(s.tokensSold,s.actualQuoteReserve);
    const expected = legacyState(state);
    if (expected.virtualTokenReserve !== s.virtualTokenReserve || expected.virtualQuoteReserve !== s.virtualQuoteReserve)
      throw new RangeError("invalid legacy reserves");
    return { engine,state };
  }
  function trade<S extends QuoteSide>(p: CurveParams, s: CurveState, input: QuoteInput<S>) {
    if (input.rounding !== "floor") throw new RangeError("unsupported rounding");
    const { engine,state } = restore(p,s,input.side);
    const q = engine.quote(state,input.side,"exact-in",input.amountIn);
    return { ...q, input, stateAfter: legacyState(q.stateAfter) };
  }
  return { solve: p => legacyState(createTestEngine(p,policy,"bounded-exact-in").opening),
    priceAt: idealPrice, quoteBuy: trade, quoteSell: trade,
    graduationThreshold(p,s) { const { engine,state } = restore(p,s); return engine.budget(state); },
    recalibrateForDeductions: (p,d) => recalibrate(p,d.poolTokens) };
}
