import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q03-EARNED-CLAIMS").question);
requireAssumption("DECISION-Q03-ROUNDING");
requireAssumption("ASSUME-Q03-SYNTHETIC-FEE-SHEET");
requireAssumption("DECISION-Q05-COUNSEL");

export const evidence = Object.freeze({ synthetic: true, profile: "test", feeSheetStatus: "provisional" } as const);

export function check(value: unknown, reason: string): asserts value {
  if (!value) throw new RangeError(reason);
}
export const maximum = (1n << 64n) - 1n;
export function amount(n: bigint): bigint {
  check(typeof n === "bigint" && n >= 0n && n <= maximum, "outside unsigned base-unit range");
  return n;
}
