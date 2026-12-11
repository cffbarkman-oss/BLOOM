import type { DbcBuyInput, DbcBuyResult } from "./f2-dbc.js";
import type { OracleVector } from "./types.js";

const Q = 1n << 64n;

export function dbcExample(changes: Partial<DbcBuyInput> = {}): DbcBuyInput {
  return {
    synthetic: true, sqrtPrice: Q, migrationSqrtPrice: 2n * Q,
    segments: [{ endSqrtPrice: 2n * Q, liquidity: 12n * Q }],
    realQuote: 0n, quoteThreshold: 12n, remainingSale: 6n, transferExtensions: "absent",
    fee: { side: "input-quote", numerator: 100_000_000n, referralEligible: false, rate: "static" },
    mode: "partial", targetNetReceipt: null, minimumReceipt: 1n, maxDebit: 14n,
    ...changes,
  };
}

type Expected = Extract<DbcBuyResult, { status: "blocked" }> |
  Pick<Extract<DbcBuyResult, { status: "predicted" }>,
    "status" | "curveInput" | "grossBase" | "walletDebit" | "unusedCap" | "graduationCandidate">;
type Boundary = OracleVector<DbcBuyInput> & { readonly expected: Expected };

// Exhaustive finite cohort, no randomness required. [Q, 3Q/2] with
// liquidity (6i+3)Q gives exact base amount 2i+1, quote cost
// 3i+3/2 (nonzero ceil, required principal 3i+2). The independent
// fee inverse uses a small exhaustive search over gross, not oracle code.
function createCohort(): readonly Boundary[] {
  const rows: Boundary[] = [];
  for (let i = 0n; i < 20n; i++) {
    const liquidity = (6n * i + 3n) * Q;
    const sale = 2n * i + 1n, required = 3n * i + 2n;
    for (const feeRate of [0n, 100_000_000n]) {
      let minimumCap = 1n;
      const principal = (cap: bigint) => cap * (1_000_000_000n - feeRate) / 1_000_000_000n;
      while (principal(minimumCap) < required) minimumCap++;
      // Advance to the first cap with strictly larger principal; this
      // distinguishes genuine unused principal from a fee plateau.
      let excessCap = minimumCap + 1n;
      while (principal(excessCap) === required) excessCap++;
      const input = dbcExample({
        migrationSqrtPrice: 3n * Q / 2n, remainingSale: sale, quoteThreshold: required,
        segments: [{ endSqrtPrice: 3n * Q / 2n, liquidity }],
        fee: { side: "input-quote", numerator: feeRate, referralEligible: false, rate: "static" },
        maxDebit: minimumCap,
      });
      const add = (kind: string, changes: Partial<DbcBuyInput>, expected: Expected) => rows.push({
        synthetic: true, id: `f2.dbc.synthetic.${i}.${feeRate}.${kind}`,
        input: { ...input, ...changes }, expected,
      });
      const complete = (cap: bigint): Expected => ({
        status: "predicted", curveInput: required, grossBase: sale, walletDebit: minimumCap,
        unusedCap: cap - minimumCap, graduationCandidate: true,
      });
      add("exact-cap", {}, complete(minimumCap));
      add("partial-excess", { maxDebit: excessCap }, complete(excessCap));
      add("crossing-exact-in", { mode: "exact-in", maxDebit: excessCap },
        { status: "blocked", reason: "crossing-exact-in" });
      add("exact-out", { mode: "exact-out", targetNetReceipt: sale }, complete(minimumCap));

      // One unit less than the minimal cap cannot buy the full sale.
      // Before the boundary: compute floor price and gross independently
      // by substituting the explicit family parameters.
      const below = minimumCap - 1n, p = principal(below);
      const next = Q + p * Q / (6n * i + 3n);
      const amount = (6n * i + 3n) * (next - Q) / next;
      add("just-below", { maxDebit: below }, amount === 0n
        ? { status: "blocked", reason: "dust" }
        : { status: "predicted", curveInput: p, grossBase: amount, walletDebit: below,
            unusedCap: 0n, graduationCandidate: false });
    }
  }
  return rows;
}
export const dbcBoundaryVectors = createCohort();
