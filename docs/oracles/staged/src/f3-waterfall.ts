// Independent, synthetic-only reference from fees-and-consent.md §4.3 and §5a A–B.
// The historical printed tie policy is deliberately distinct from the Q03
// residual-only Bark policy. Neither is an approved sheet.
import { add, ceil, compare, floor, multiply, rational, subtract } from "./rational.js";
import type { Rational } from "./rational.js";

export const U64_MAX = (1n << 64n) - 1n;
const zero = rational(0n);
const one = rational(1n);

export interface Leg {
  readonly id: string;
  readonly rate: Rational;
}
export interface Stage {
  readonly policy: "printed-largest-remainder" | "bark-residual";
  // Printed policy tie order is explicit in this list.
  readonly legs: readonly Leg[];
  // The Q03 rule requires explicitly named Bark ownership and an amount cap.
  readonly barkId?: string;
  readonly barkMaximum?: bigint;
}
export interface Sheet {
  readonly synthetic: true;
  readonly stages: readonly Stage[];
}
function amount(n: bigint): void {
  if (typeof n !== "bigint" || n < 0n) throw new RangeError("nonnegative bigint required");
}
function grossAmount(n: bigint): void {
  amount(n);
  if (n > U64_MAX) throw new RangeError("outside synthetic u64 domain");
}
function checkedRate(r: Rational): Rational {
  const rate = rational(r.numerator, r.denominator);
  if (compare(rate, one) >= 0) throw new RangeError("rate must be below one");
  return rate;
}
function stageRate(stage: Stage): Rational {
  if (!stage.legs.length || new Set(stage.legs.map(leg => leg.id)).size !== stage.legs.length ||
      stage.legs.some(leg => typeof leg.id !== "string" || !leg.id)) throw new RangeError("missing or duplicate legs");
  const rate = stage.legs.reduce((sum, leg) => add(sum, checkedRate(leg.rate)), zero);
  if (compare(rate, one) >= 0) throw new RangeError("aggregate rate must be below one");
  if (stage.policy === "bark-residual") {
    if (!stage.legs.some(leg => leg.id === stage.barkId) || stage.barkMaximum === undefined) {
      throw new RangeError("explicit Bark allocation required");
    }
    amount(stage.barkMaximum);
  } else if (stage.policy !== "printed-largest-remainder" ||
      stage.barkId !== undefined || stage.barkMaximum !== undefined) {
    throw new RangeError("unsupported synthetic policy");
  }
  return rate;
}
function rates(sheet: Sheet): Rational[] {
  if (sheet.synthetic !== true || !sheet.stages.length) throw new RangeError("explicit synthetic sheet required");
  return sheet.stages.map(stageRate);
}
export function waterfall(sheet: Sheet, gross: bigint) {
  grossAmount(gross);
  const stageRates = rates(sheet);
  let base = gross;
  let idealRemaining = one;
  const stages = sheet.stages.map((stage, index) => {
    const rate = stageRates[index];
    idealRemaining = multiply(idealRemaining, subtract(one, rate));
    const rawTotal = multiply(rational(base), rate);
    const fee = ceil(rawTotal);
    const legs = stage.legs.map(leg => {
      const exact = multiply(rational(base), leg.rate);
      const lower = floor(exact);
      return { id: leg.id, exact, lower, ceiling: ceil(exact), payable: lower };
    });
    let residue = fee - legs.reduce((sum, leg) => sum + leg.lower, 0n);
    const roundingResidual = residue;
    if (stage.policy === "printed-largest-remainder") {
      const byFraction = [...legs].sort((a, b) => compare(
        subtract(b.exact, rational(b.lower)), subtract(a.exact, rational(a.lower))));
      for (const leg of byFraction) {
        if (residue === 0n) break;
        if (leg.ceiling > leg.lower) { leg.payable += 1n; residue -= 1n; }
      }
    } else {
      // Preserve the other declared integer legs and exact fraction witnesses.
      // Refuse rather than shifting excess to a beneficiary or exceeding the
      // supplied Bark limit or its own fractional allocation's ceiling.
      const bark = legs.find(leg => leg.id === stage.barkId)!;
      bark.payable += residue;
      if (bark.payable > bark.ceiling || bark.payable > stage.barkMaximum!) {
        throw new RangeError("Bark residual outside own allocation");
      }
      residue = 0n;
    }
    if (residue !== 0n) throw new RangeError("unallocatable residual");
    const result = { base, rawTotal, fee, roundingResidual, legs, net: base - fee };
    base = result.net;
    return result;
  });
  return { gross, fee: gross - base, net: base, idealRate: subtract(one, idealRemaining), stages };
}

/** Independent bounded binary search of the integer net; no constant-rate
 * inverse for a capped/refusing sheet whose feasible domain is not proven. */
export function inverse(sheet: Sheet, target: bigint) {
  grossAmount(target);
  const stageRates = rates(sheet);
  if (target === 0n || sheet.stages.some(stage => stage.policy !== "printed-largest-remainder")) {
    throw new RangeError("unsupported inverse domain");
  }
  const netAt = (g: bigint) => stageRates.reduce((n, r) => n - ceil(multiply(rational(n), r)), g);
  if (netAt(U64_MAX) < target) throw new RangeError("unreachable net");
  let lo = 0n;
  let hi = U64_MAX;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    if (netAt(mid) < target) lo = mid + 1n;
    else hi = mid;
  }
  const net = netAt(lo);
  const predecessorNet = netAt(lo - 1n);
  if (net !== target || predecessorNet >= target) throw new RangeError("inverse witness invalid");
  return { gross: lo, net, predecessorNet };
}

/** Independent per-recipient bounds, applied to rational charge before ceiling. */
export function boundedFee(base: bigint, rate: Rational, minimum: bigint, maximum: bigint) {
  grossAmount(base);
  amount(minimum); amount(maximum);
  if (minimum > maximum) throw new RangeError("inconsistent bounds");
  const raw = multiply(rational(base), checkedRate(rate));
  const bounded = compare(raw, rational(minimum)) < 0 ? rational(minimum) :
    compare(raw, rational(maximum)) > 0 ? rational(maximum) : raw;
  return { raw, bounded, payable: ceil(bounded) };
}

export function referenceGap(reference: bigint, execution: bigint) {
  amount(reference); amount(execution);
  if (reference === 0n) throw new RangeError("nonpositive reference");
  const adverse = reference > execution ? reference - execution : 0n;
  const favourable = execution > reference ? execution - reference : 0n;
  return { adverse, favourable, ratio: rational(adverse, reference) };
}
export function priorityFee(cu: bigint, micros: bigint) {
  amount(cu); amount(micros);
  const raw = rational(cu * micros, 1000000n);
  return { raw, payable: ceil(raw) };
}
export function messageFee(full: bigint | null, base: bigint, priority: bigint) {
  amount(base); amount(priority);
  if (full === null) return { payable: null };
  amount(full);
  if (full !== base + priority) throw new RangeError("inconsistent full message fee");
  return { payable: full };
}
