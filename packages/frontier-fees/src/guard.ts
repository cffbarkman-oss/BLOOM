import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";

// Fee rounding cites the recorded Q03 reply in every profile; outside the test profile the reply must
// also be an answered owner decision. The F1 zero-fee planning assumption belongs to the curve engine.
const earnedClaims = requireAssumption("DECISION-Q03-EARNED-CLAIMS");
if (profile !== "test") requireDecision(earnedClaims.question);
requireAssumption("ASSUME-Q03-SYNTHETIC-FEE-SHEET");
requireAssumption("ASSUME-Q05-DENY-EFFECTFUL");

export const evidence = Object.freeze({ synthetic: true, profile: "test", feeSheetStatus: "provisional" } as const);

export function check(value: unknown, reason: string): asserts value {
  if (!value) throw new RangeError(reason);
}
export const maximum = (1n << 64n) - 1n;
export function amount(n: bigint): bigint {
  check(typeof n === "bigint" && n >= 0n && n <= maximum, "outside unsigned base-unit range");
  return n;
}
