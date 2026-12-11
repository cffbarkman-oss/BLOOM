/** Annualized money-weighted return from fictional cashflows. Reporting-only, never a valuation or settlement authority. */
export interface XirrCashflow {
  /** Unix milliseconds, measured using the Actual/365 convention. */
  readonly atMs: number;
  /** Investor perspective: contributions negative, withdrawals/terminal equity positive, one quote denomination. */
  readonly amount: bigint;
}

export type XirrUnavailableReason =
  | "invalid-cashflows" | "invalid-guess" | "no-sign-change" | "ambiguous-root" | "no-convergence";

export type XirrResult =
  | { readonly purpose: "reporting-only"; readonly status: "observed"; readonly value: number }
  | { readonly purpose: "reporting-only"; readonly status: "unavailable"; readonly reason: XirrUnavailableReason };

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const MIN_LOG_RATE = Math.log1p(-1 + Number.EPSILON / 2);
const MAX_LOG_RATE = Math.log(Number.MAX_VALUE);
const MAX_ITERATIONS = 160;
const RELATIVE_LOG_TOLERANCE = 1e-11;

function unavailable(reason: XirrUnavailableReason): XirrResult {
  return { purpose: "reporting-only", status: "unavailable", reason };
}

function observed(value: number): XirrResult {
  return Number.isFinite(value) && value > -1
    ? { purpose: "reporting-only", status: "observed", value }
    : unavailable("no-convergence");
}

type Sign = -1 | 0 | 1;

function sign(amount: bigint): Sign {
  return amount < 0n ? -1 : amount > 0n ? 1 : 0;
}

/** Conservative global uniqueness certificates, with first cashflow oriented to be negative.
 *
 * A single sign change has exactly one root (the positive and negative discounted
 * terms lie on opposite sides of a time separator). For multiple sign changes,
 * discrete summation by parts supplies two further sufficient conditions:
 * - total >= 0 and all pre-terminal prefixes <= 0: NPV relative to terminal
 *   time is positive for negative log rates and strictly decreasing for positive ones;
 * - total <= 0 and all post-initial suffixes >= 0: NPV relative to initial
 *   time is negative for positive log rates and strictly decreasing for negative ones.
 * In either case there is exactly one root, including the boundary at zero.
 * Other patterns may have several roots (or none); do not choose one based on guess.
 */
function uniqueRoot(amounts: readonly bigint[], total: bigint): boolean {
  const last = amounts[amounts.length - 1]!;
  if (last <= 0n) return false;
  let changes = 0;
  for (let i = 1; i < amounts.length; i++) {
    if (sign(amounts[i]!) !== sign(amounts[i - 1]!)) changes++;
  }
  if (changes === 1) return true;
  if (total >= 0n) {
    let prefix = 0n;
    let nonpositive = true;
    for (let i = 0; i < amounts.length - 1; i++) {
      prefix += amounts[i]!;
      if (prefix > 0n) nonpositive = false;
    }
    if (nonpositive) return true;
  }
  if (total <= 0n) {
    let suffix = 0n;
    for (let i = amounts.length - 1; i > 0; i--) {
      suffix += amounts[i]!;
      if (suffix < 0n) return false;
    }
    return true;
  }
  return false;
}

interface Magnitude {
  mantissa: number;
  exponent: number;
}

/** Keep a leading decimal significand and exponent, rather than converting an entire bigint. */
function magnitude(value: bigint): Magnitude {
  const digits = (value < 0n ? -value : value).toString();
  const leading = digits.slice(0, 17);
  return { mantissa: Number(leading) / 10 ** (leading.length - 1), exponent: digits.length - 1 };
}

/** Number() parses scientific notation even when 10**exponent alone would underflow. */
function scaled(value: Magnitude, scale: Magnitude): number {
  return Number((value.mantissa / scale.mantissa) + "e" + (value.exponent - scale.exponent));
}

function logRatio(value: Magnitude, scale: Magnitude): number {
  return Math.log(value.mantissa / scale.mantissa) + (value.exponent - scale.exponent) * Math.LN10;
}

interface Term {
  amountSign: Sign;
  atMs: number;
  years: number;
  magnitude: Magnitude;
  scaledAmount: number;
  logAmount: number;
}

interface Evaluation {
  value: number;
  derivative: number;
  sign: Sign;
}

/** Compensated summation of normalized finite floating-point terms. */
function add(sum: { value: number; correction: number }, term: number): void {
  const adjusted = term - sum.correction;
  const next = sum.value + adjusted;
  sum.correction = (next - sum.value) - adjusted;
  sum.value = next;
}

function evaluate(
  terms: readonly Term[], x: number, totalScaled: number, totalSign: Sign,
): Evaluation {
  const sum = { value: 0, correction: 0 };
  const derivative = { value: 0, correction: 0 };
  let error = 0;
  const span = terms[terms.length - 1]!.years;

  if (Math.abs(x) * span <= 0.5) {
    // Near the origin, expressing NPV through its exact nominal total and
    // expm1 avoids cancellation even when huge contributions differ by one unit.
    add(sum, totalScaled);
    error += Math.abs(totalScaled) * 64 * Number.EPSILON;
    for (const term of terms) {
      const exponent = -x * term.years;
      const contribution = term.scaledAmount * Math.expm1(exponent);
      add(sum, contribution);
      add(derivative, -term.years * term.scaledAmount * Math.exp(exponent));
      error += Math.abs(contribution) * 64 * Number.EPSILON;
    }
  } else {
    // Factor out the largest discounted magnitude in log space. All exponentials
    // stay finite even for very large amounts or long reporting windows.
    let anchor = terms[0]!;
    for (const term of terms) {
      if (term.logAmount - term.years * x > anchor.logAmount - anchor.years * x) anchor = term;
    }
    for (const term of terms) {
      const amountLog = logRatio(term.magnitude, anchor.magnitude);
      const timeLog = (term.atMs - anchor.atMs) / YEAR_MS * x;
      const weight = Math.exp(amountLog - timeLog);
      add(sum, term.amountSign * weight);
      add(derivative, -term.years * term.amountSign * weight);
      // Include loss of precision in the exponent difference, not merely the
      // floating-point summation. A tiny computed residual alone is not a root.
      error += weight * 64 * Number.EPSILON * (1 + Math.abs(amountLog) + Math.abs(timeLog));
    }
  }

  const uncertainty = error + Number.MIN_VALUE * (terms.length + 1);
  return {
    value: sum.value, derivative: derivative.value,
    sign: x === 0 ? totalSign : sum.value > uncertainty ? 1 : sum.value < -uncertainty ? -1 : 0,
  };
}

/** Reporting-only annualized XIRR. Newton steps on x = log(1 + rate), with bisection fallback.
 *
 * Equal timestamps are netted exactly; no array-order dependence. For non-conventional cashflows
 * without a global uniqueness certificate, return unavailable instead of silently selecting a
 * potentially misleading root. Search is restricted to finite representable rates above -1 and
 * bounded to 160 iterations. A root needs a narrow sign-changing bracket, not just a small NPV;
 * precision failures and roots outside that domain are unavailable.
 */
export function xirr(cashflows: readonly XirrCashflow[], guess = 0.1): XirrResult {
  if (!Number.isFinite(guess) || guess <= -1) return unavailable("invalid-guess");
  if (!Array.isArray(cashflows)) return unavailable("invalid-cashflows");
  const net = new Map<number, bigint>();
  for (const flow of cashflows) {
    if (flow == null || !Number.isSafeInteger(flow.atMs) || flow.atMs < 0 || typeof flow.amount !== "bigint") {
      return unavailable("invalid-cashflows");
    }
    net.set(flow.atMs, (net.get(flow.atMs) ?? 0n) + flow.amount);
  }
  const rows = [...net.entries()].filter(([, amount]) => amount !== 0n).sort((a, b) => a[0] - b[0]);
  if (!rows.some(([, amount]) => amount > 0n) || !rows.some(([, amount]) => amount < 0n)) {
    return unavailable("no-sign-change");
  }

  // Inverting every cashflow leaves the root unchanged; orient the first as negative.
  const direction = rows[0]![1] < 0n ? 1n : -1n;
  const amounts = rows.map(([, amount]) => amount * direction);
  const total = amounts.reduce((sum, amount) => sum + amount, 0n);
  if (!uniqueRoot(amounts, total)) return unavailable("ambiguous-root");
  if (total === 0n) return observed(0);

  const start = rows[0]![0];
  let largest = 0n;
  for (const amount of amounts) {
    const abs = amount < 0n ? -amount : amount;
    if (abs > largest) largest = abs;
  }
  // The nominal total may exceed an individual flow. Normalize consistently.
  const scale = magnitude(largest);
  const totalScaled = sign(total) * scaled(magnitude(total), scale);
  const terms = rows.map(([atMs], i): Term => {
    const amount = amounts[i]!;
    const mag = magnitude(amount);
    return {
      atMs, years: (atMs - start) / YEAR_MS, amountSign: sign(amount), magnitude: mag,
      scaledAmount: sign(amount) * scaled(mag, scale), logAmount: logRatio(mag, scale),
    };
  });

  const at = (x: number) => evaluate(terms, x, totalScaled, sign(total));
  // With uniqueness and the chosen orientation, NPV has positive sign below and
  // negative sign above the root. Exact bigint nominal sign brackets it at zero.
  let lo = total > 0n ? 0 : MIN_LOG_RATE;
  let hi = total > 0n ? MAX_LOG_RATE : 0;
  if (at(lo).sign !== 1 || at(hi).sign !== -1) return unavailable("no-convergence");
  const initial = Math.log1p(guess);
  let x = initial > lo && initial < hi ? initial : lo + (hi - lo) / 2;

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const evaluation = at(x);
    if (evaluation.sign === 1) lo = x;
    else if (evaluation.sign === -1) hi = x;
    else {
      // An inconclusive sign, including numerical cancellation, is not success.
      // Try to certify a small interval straddling this candidate.
      const delta = Math.abs(x) * RELATIVE_LOG_TOLERANCE / 3;
      const left = Math.max(lo, x - delta);
      const right = Math.min(hi, x + delta);
      if (left > lo && at(left).sign === 1) lo = left;
      if (right < hi && at(right).sign === -1) hi = right;
    }
    const width = hi - lo;
    const midpoint = lo + width / 2;
    if (lo !== 0 && hi !== 0 && width <= RELATIVE_LOG_TOLERANCE * Math.abs(midpoint)) {
      const rate = Math.expm1(midpoint);
      // Near -1 the gaps between representable rates become large in log
      // space. Reject a rounded result that would no longer solve the NPV.
      const representedLogRate = Math.log1p(rate);
      return rate !== 0 && Math.abs(representedLogRate - midpoint) <= RELATIVE_LOG_TOLERANCE * Math.abs(midpoint)
        ? observed(rate) : unavailable("no-convergence");
    }

    const next = x - evaluation.value / evaluation.derivative;
    // Periodic bisection bounds progress even when Newton hugs one endpoint.
    // Inconclusive signs can only certify roots through the probes above.
    if (evaluation.sign === 0 && !(next > lo && next < hi && next !== x)) {
      if (midpoint === x) return unavailable("no-convergence");
      x = midpoint;
    } else {
      x = i % 4 !== 3 && Number.isFinite(next) && next > lo && next < hi && next !== x
        ? next : midpoint;
    }
    if (!(x > lo && x < hi)) return unavailable("no-convergence");
  }
  return unavailable("no-convergence");
}
