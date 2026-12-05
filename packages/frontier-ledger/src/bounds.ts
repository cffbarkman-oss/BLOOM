import { check, compare, exact, minus, scale, type Exact } from "./exact.js";

/** Only an upper bound. An actual charge requires a separate authorized payer. */
export function chargeCapacity(principal: bigint, capBps: bigint) {
  check(principal > 0n && capBps >= 0n && capBps <= 10000n, "invalid charge cap");
  return principal * capBps / 10000n;
}

/** Remaining whole units under a common exact quote-currency cap, rounded down once. */
export function remainingUnits(cap: Exact, used: Exact, upperPrice: Exact) {
  check(upperPrice.numerator > 0n && upperPrice.denominator > 0n, "unknown upper price");
  if (compare(cap, used) <= 0n) return 0n;
  const amount = scale(minus(cap, used), upperPrice.denominator, upperPrice.numerator);
  return amount.numerator / amount.denominator;
}

/** Offline upper bound only. No programme expenditure or charity replacement operation exists. */
export function boostCap(eligibleCents: bigint, absoluteCents: bigint, capBps: bigint) {
  check(capBps >= 0n && capBps <= 10000n, "invalid boost cap");
  const percentage = scale(exact(eligibleCents), capBps, 10000n);
  const ceiling = exact(absoluteCents);
  return compare(percentage, ceiling) < 0n ? percentage : ceiling;
}
