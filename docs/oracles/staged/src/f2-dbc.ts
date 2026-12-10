// Independent synthetic DBC equation reference, not a quote or execution API.
// Derivation: curve-engine-and-final-fill.md §3, §4 "Provider final fill",
// §5a F/G; meteora-raydium-transactions.md §5a.2 F. No native binding.
const Q2 = 1n << 128n;
const U64_MAX = (1n << 64n) - 1n;
const U128_MAX = Q2 - 1n;
const D = 1_000_000_000n;

export interface DbcSegment {
  readonly endSqrtPrice: bigint;
  readonly liquidity: bigint;
}

export interface DbcFee {
  readonly rate: "static";
  readonly side: "input-quote" | "output-base";
  readonly numerator: bigint;
  readonly referralEligible: boolean;
}

export interface DbcBuyInput {
  readonly synthetic: true;
  readonly sqrtPrice: bigint;
  readonly migrationSqrtPrice: bigint;
  readonly segments: readonly DbcSegment[];
  readonly realQuote: bigint;
  readonly quoteThreshold: bigint;
  readonly remainingSale: bigint;
  readonly transferExtensions: "absent" | "present" | "unknown";
  readonly fee: DbcFee | null;
  readonly mode: "exact-in" | "partial" | "exact-out";
  readonly targetNetReceipt: bigint | null;
  readonly maxDebit: bigint;
  readonly minimumReceipt: bigint;
}

type Reason = "invalid-domain" | "unknown-fee" | "unsupported-extensions" |
  "threshold-conflict" | "crossing-exact-in" | "crossing-exact-out" |
  "doc-ambiguity" | "cap" | "minimum" | "dust" | "overflow";

type Blocked = { readonly status: "blocked"; readonly reason: Reason };
type Predicted = {
  readonly status: "predicted";
  readonly curveInput: bigint;
  readonly grossBase: bigint;
  readonly walletDebit: bigint;
  readonly walletReceipt: bigint;
  readonly unusedCap: bigint;
  readonly curveUnconsumedInput: bigint | null;
  readonly nextSqrtPrice: bigint;
  readonly fee: {
    readonly asset: "quote" | "base";
    readonly total: bigint;
    readonly trading: bigint;
    readonly protocol: bigint;
    readonly referral: bigint;
  };
  // The three mathematical boundaries agree. Never evidence of graduation.
  readonly graduationCandidate: boolean;
};

export type DbcBuyResult = Blocked | Predicted;

const blocked = (reason: Reason): Blocked => ({ status: "blocked", reason });
const uint = (v: unknown, max: bigint, min = 0n): v is bigint =>
  typeof v === "bigint" && v >= min && v <= max;
const ceil = (n: bigint, d: bigint) => n / d + (n % d === 0n ? 0n : 1n);
const feeOf = (g: bigint, f: DbcFee) => ceil(g * f.numerator, D);
const grossFor = (e: bigint, f: DbcFee) => ceil(e * D, D - f.numerator);
const quoteTo = (u: bigint, v: bigint, l: bigint) => ceil(l * (v - u), Q2);
const baseFrom = (u: bigint, v: bigint, l: bigint) => l * (v - u) / (u * v);

export function dbcBuy(input: DbcBuyInput): DbcBuyResult {
  if (input.synthetic !== true ||
      !uint(input.sqrtPrice, U128_MAX, 1n) ||
      !uint(input.migrationSqrtPrice, U128_MAX, 1n) ||
      !uint(input.realQuote, U64_MAX) ||
      !uint(input.quoteThreshold, U64_MAX, 1n) ||
      !uint(input.remainingSale, U64_MAX) ||
      !uint(input.maxDebit, U64_MAX, 1n) ||
      !uint(input.minimumReceipt, U64_MAX) ||
      !Array.isArray(input.segments) || input.segments.length === 0 ||
      !["exact-in", "partial", "exact-out"].includes(input.mode) ||
      (input.mode === "exact-out"
        ? !uint(input.targetNetReceipt, U64_MAX, 1n) : input.targetNetReceipt !== null)) {
    return blocked("invalid-domain");
  }
  if (input.transferExtensions !== "absent") return blocked("unsupported-extensions");
  const fee = input.fee;
  if (!fee || fee.rate !== "static" || typeof fee.referralEligible !== "boolean" ||
      typeof fee.numerator !== "bigint" || !["input-quote", "output-base"].includes(fee.side)) {
    return blocked("unknown-fee");
  }
  if (!uint(fee.numerator, D - 1n)) return blocked("invalid-domain");

  let previous = input.sqrtPrice;
  for (const segment of input.segments) {
    if (!uint(segment.endSqrtPrice, U128_MAX, 1n) || segment.endSqrtPrice <= previous ||
        !uint(segment.liquidity, U128_MAX, 1n)) return blocked("invalid-domain");
    previous = segment.endSqrtPrice;
  }
  if (previous < input.migrationSqrtPrice) return blocked("invalid-domain");
  if (input.realQuote >= input.quoteThreshold || input.sqrtPrice >= input.migrationSqrtPrice ||
      input.remainingSale === 0n) return blocked("threshold-conflict");

  let sqrt = input.sqrtPrice;
  let curveInput = 0n, grossBase = 0n;
  let walletDebit: bigint;
  let curveUnconsumedInput: bigint | null;
  const feeOnInput = fee.side === "input-quote";
  if (input.mode === "exact-out") {
    const requested = input.targetNetReceipt!;
    const grossTarget = feeOnInput ? requested : grossFor(requested, fee);
    if (grossTarget > U64_MAX) return blocked("overflow");
    let targetLeft = grossTarget;
    for (const segment of input.segments) {
      const end = segment.endSqrtPrice < input.migrationSqrtPrice ? segment.endSqrtPrice : input.migrationSqrtPrice;
      const l = segment.liquidity;
      const outputCapacity = baseFrom(sqrt, end, l);
      if (targetLeft > outputCapacity) {
        curveInput += quoteTo(sqrt, end, l);
        grossBase += outputCapacity;
        targetLeft -= outputCapacity;
        sqrt = end;
      } else {
        // Solve t = L(v-u)/(uv) for v, rounding stored price upward.
        // If coarse sqrt units skip the requested integer output, the
        // documents do not specify whether a provider would credit/discard
        // that excess: retain an explicit ambiguity, not clipping.
        const den = l - targetLeft * sqrt;
        if (den <= 0n) return blocked("crossing-exact-out");
        const next = ceil(l * sqrt, den);
        if (next > end || baseFrom(sqrt, next, l) !== targetLeft) return blocked("doc-ambiguity");
        curveInput += quoteTo(sqrt, next, l);
        grossBase += targetLeft;
        targetLeft = 0n;
        sqrt = next;
      }
      if (targetLeft === 0n || sqrt === input.migrationSqrtPrice) break;
    }
    if (targetLeft !== 0n) return blocked("crossing-exact-out");
    walletDebit = feeOnInput ? grossFor(curveInput, fee) : curveInput;
    curveUnconsumedInput = null; // Exact-out has no excluded-fee input budget.
  } else {
    const principalCap = feeOnInput ? input.maxDebit - feeOf(input.maxDebit, fee) : input.maxDebit;
    let remaining = principalCap;
    for (const segment of input.segments) {
      if (remaining === 0n || sqrt === input.migrationSqrtPrice) break;
      const end = segment.endSqrtPrice < input.migrationSqrtPrice ? segment.endSqrtPrice : input.migrationSqrtPrice;
      const l = segment.liquidity;
      const capacity = quoteTo(sqrt, end, l);
      const used = remaining < capacity ? remaining : capacity;
      const next = remaining < capacity ? sqrt + used * Q2 / l : end;
      grossBase += baseFrom(sqrt, next, l);
      curveInput += used;
      remaining -= used;
      sqrt = next;
    }
    if (remaining > 0n && input.mode === "exact-in") return blocked("crossing-exact-in");
    // Full consumption preserves cap even on a gross/net fee plateau.
    // Partial with leftover recomputes on actually consumed principal.
    walletDebit = remaining === 0n ? input.maxDebit : feeOnInput ? grossFor(curveInput, fee) : curveInput;
    curveUnconsumedInput = remaining;
  }

  if (!uint(curveInput, U64_MAX) || !uint(grossBase, U64_MAX) || !uint(walletDebit, U64_MAX) ||
      !uint(input.realQuote + curveInput, U64_MAX)) return blocked("overflow");
  if (walletDebit > input.maxDebit) return blocked("cap");
  const total = feeOnInput ? walletDebit - curveInput : feeOf(grossBase, fee);
  const walletReceipt = feeOnInput ? grossBase : grossBase - total;
  if (curveInput === 0n || walletReceipt === 0n) return blocked("dust");
  if (walletReceipt < input.minimumReceipt) return blocked("minimum");
  if (grossBase > input.remainingSale || input.realQuote + curveInput > input.quoteThreshold) {
    return blocked("threshold-conflict");
  }
  const byPrice = sqrt === input.migrationSqrtPrice;
  const byQuote = input.realQuote + curveInput === input.quoteThreshold;
  const bySale = grossBase === input.remainingSale;
  if (byPrice !== byQuote || byQuote !== bySale) return blocked("threshold-conflict");
  const originalProtocol = total * 20n / 100n;
  const referral = fee.referralEligible ? originalProtocol * 20n / 100n : 0n;
  return {
    status: "predicted", curveInput, grossBase, walletDebit, walletReceipt,
    unusedCap: input.maxDebit - walletDebit, curveUnconsumedInput, nextSqrtPrice: sqrt,
    fee: {
      asset: feeOnInput ? "quote" : "base", total,
      trading: total - originalProtocol, protocol: originalProtocol - referral, referral,
    },
    graduationCandidate: byPrice && byQuote && bySale,
  };
}
