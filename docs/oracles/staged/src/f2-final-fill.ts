// Offline synthetic planning reference only, not either native program.
// curve-engine-and-final-fill.md §4, §5a A/B/C/D; F1-POLICY-COMPARISON.md.
// Native LaunchLab mapping, rounding, and clipping are expressly OPEN O11.
import { add, ceil, compare, divide, floor, multiply, rational, subtract, type Rational } from "./rational.js";

export interface FinalFillInput {
  readonly path: "meteora" | "raydium";
  readonly policy: "rational" | "integer";
  readonly sale: bigint;
  readonly pool: bigint;
  readonly target: bigint;
  readonly sold: bigint;
  readonly backing: bigint;
  readonly feeBps: readonly [bigint, bigint, bigint, bigint];
  readonly mode: "exact-out" | "bounded-exact-in" | "partial-fill";
  readonly amount: bigint; // output on exact-out, requested gross otherwise
  readonly cap: bigint;
  readonly minimum: bigint;
}

type Prediction = { readonly status: "refused"; readonly reason: string } | {
  readonly status: "quoted" | "outside-intent" | "dust";
  readonly debit: bigint;
  readonly principal: bigint;
  readonly receipt: bigint;
  readonly fee: bigint;
  readonly feeParts: readonly bigint[];
  readonly unused: bigint | null;
  readonly remaining: bigint;
  readonly stage: Rational;
  readonly rawFloor: bigint;
  readonly required: Rational;
  readonly principalExcess: Rational;
};
const D = 10000n;
const natural = (n: unknown): n is bigint => typeof n === "bigint" && n >= 0n;
const refusal = (reason: string): Prediction => ({ status: "refused", reason });
const min = (a: bigint, b: bigint): bigint => a < b ? a : b;

/** Discrete hypothetical trade with explicit fee and reserve policy, never native. */
export function predictFinalFill(input: FinalFillInput): Prediction {
  const { sale, pool, target, sold, backing, feeBps, policy, path, mode, amount, cap, minimum } = input;
  if (!["meteora", "raydium"].includes(path) || !["rational", "integer"].includes(policy)
    || ![sale, pool, target, sold, backing, amount, cap, minimum].every(natural)
    || sale <= pool || pool === 0n || target === 0n || sold > sale || amount === 0n
    || !Array.isArray(feeBps) || feeBps.length !== 4 || !Array.from(feeBps).every(natural)) {
    return refusal("invalid-domain");
  }
  const bps = feeBps.reduce((a, b) => a + b, 0n);
  if (bps >= D) return refusal("invalid-fee");
  const remaining = sale - sold;
  if (!remaining) return refusal("sale-complete");
  let x0 = rational(sale * sale, sale - pool), y0 = rational(target * pool, sale - pool);
  if (policy === "integer") {
    x0 = rational(floor(x0)); y0 = rational(ceil(y0));
  }
  if (compare(x0, rational(sale)) <= 0) return refusal("invalid-state");
  const x = subtract(x0, rational(sold)), y = add(y0, rational(backing));
  if (compare(multiply(x, y), multiply(x0, y0)) < 0) return refusal("invalid-state");
  const cost = (tokens: bigint) => divide(multiply(y, rational(tokens)), subtract(x, rational(tokens)));
  const grossFor = (units: bigint) => ceil(rational(units * D, D - bps));
  const finish = grossFor(ceil(cost(remaining)));
  let debit: bigint, receipt: bigint;
  if (mode === "exact-out") {
    if (amount > remaining) return refusal("above-inventory");
    receipt = amount;
    debit = grossFor(ceil(cost(receipt)));
  } else if (mode === "bounded-exact-in" || mode === "partial-fill") {
    if (mode === "bounded-exact-in" && amount > finish) return refusal("above-budget");
    debit = mode === "partial-fill" ? min(amount, finish) : amount;
    receipt = 0n; // computed below from the actual integer principal
  } else {
    return refusal("unsupported-mode");
  }
  const fee = ceil(rational(debit * bps, D));
  const principal = debit - fee;
  const stage = divide(multiply(x, rational(principal)), add(y, rational(principal)));
  const rawFloor = floor(stage);
  if (mode !== "exact-out") receipt = min(remaining, rawFloor);
  const required = cost(receipt);
  const principalExcess = subtract(rational(principal), required);

  // Largest remainder allocation on the documented synthetic common quote basis.
  const feeParts = feeBps.map(rate => debit * rate / D);
  const order = feeBps.map((rate, index) => ({ index, remainder: debit * rate % D }))
    .sort((a, b) => a.remainder > b.remainder ? -1 : a.remainder < b.remainder ? 1 : a.index - b.index);
  let left = fee - feeParts.reduce((a, b) => a + b, 0n);
  for (const { index, remainder } of order) {
    if (left > 0n && remainder > 0n) {
      feeParts[index]!++;
      left--;
    }
  }
  if (left !== 0n) return refusal("invalid-fee");
  const status = debit > cap || receipt < minimum ? "outside-intent" : receipt === 0n ? "dust" : "quoted";
  return { status, debit, principal, receipt, fee, feeParts, unused: debit <= cap ? cap - debit : null,
    remaining: remaining - receipt, stage, rawFloor, required, principalExcess };
}
