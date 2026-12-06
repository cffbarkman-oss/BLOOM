import type { CurveParams, ExactRational as Q } from "@bark/curve";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";
import { ceil, floor, rational } from "./rational.js";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
requireAssumption("DECISION-Q01-CURVE-R");

export interface Reserves { readonly x: Q; readonly y: Q }
export interface ReservePolicy {
  readonly name: "exact-rational" | "conservative-integer";
  opening(ideal: Reserves): Reserves;
}

export const ExactRationalPolicy: ReservePolicy = Object.freeze({
  name: "exact-rational",
  opening: (ideal: Reserves) => ideal,
});
export const ConservativeIntegerPolicy: ReservePolicy = Object.freeze({
  name: "conservative-integer",
  opening: ({ x, y }: Reserves) => ({ x: rational(floor(x)), y: rational(ceil(y)) }),
});

export interface RationalCurveState extends Reserves {
  readonly synthetic: true;
  readonly profile: "test";
  readonly policy: ReservePolicy["name"];
  readonly tokensSold: bigint;
  readonly actualQuoteReserve: bigint;
  /** Projected one-shot finish from this state, including all earlier rounding. */
  readonly deviation: {
    readonly principalOvershoot: bigint;
    readonly terminalCrossProductDrift: Q;
    /** Signed token shortfall if further principal is limited to the remaining target. */
    readonly saleInventoryEffect: bigint;
  };
}

export function idealOpening(p: CurveParams): Reserves {
  const { saleInventory: s, netPoolTokens: b, netQuoteTarget: r } = p;
  if (s <= b || b <= 0n || r <= 0n || p.grossPoolTokens < b || p.teamTokens < 0n ||
      p.maxSupply !== s + p.grossPoolTokens + p.teamTokens) throw new RangeError("infeasible allocation");
  return { x: rational(s*s, s-b), y: rational(r*b, s-b) };
}
