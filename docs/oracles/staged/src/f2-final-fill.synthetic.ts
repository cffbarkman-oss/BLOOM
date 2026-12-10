// Finite boundary cohort; test-only planning states, never native execution.
import type { OracleVector } from "./types.js";
import type { FinalFillInput } from "./f2-final-fill.js";

// Independent bounded search with a cross-product inequality; no oracle call.
// Only used to design small, coherent synthetic fixture states and cap neighbors.
function seedValues(sale: bigint, pool: bigint, target: bigint, policy: FinalFillInput["policy"]) {
  const d = sale - pool;
  return policy === "rational"
    ? { x: sale * sale, y: target * pool, d }
    : { x: sale * sale / d, y: (target * pool + d - 1n) / d, d: 1n };
}
function backingAt(base: ReturnType<typeof seedValues>, sold: bigint): bigint {
  for (let a = 0n; a <= 10000n; a++) {
    if ((base.x - sold * base.d) * (base.y + a * base.d) >= base.x * base.y) return a;
  }
  throw new Error("fixture backing search bound");
}
function capAt(base: ReturnType<typeof seedValues>, sold: bigint, backing: bigint,
  tokens: bigint, rate: bigint): bigint {
  for (let gross = 1n; gross <= 10000n; gross++) {
    const principal = gross * (10000n - rate) / 10000n;
    const x = base.x - sold * base.d, y = base.y + backing * base.d;
    if (principal * (x - tokens * base.d) >= y * tokens) return gross;
  }
  throw new Error("fixture cap search bound");
}

function build(): OracleVector<FinalFillInput>[] {
  const rows: OracleVector<FinalFillInput>[] = [];
  for (const path of ["meteora", "raydium"] as const) {
    for (const policy of ["rational", "integer"] as const) {
      const zero = [0n, 0n, 0n, 0n] as const;
      const paid = [60n, 3n, 5n, 12n] as const;
      const append = (id: string, input: Omit<FinalFillInput, "path" | "policy">) =>
        rows.push({ id: `f2.synthetic.${path}.${policy}.${id}`, synthetic: true, input: { ...input, path, policy } });
      for (let scale = 1n; scale <= 12n; scale++) {
        const sale = 6n * scale, pool = 2n * scale, target = 3n * scale;
        const feeBps = scale % 2n === 0n ? paid : zero;
        const total = feeBps.reduce<bigint>((a, b) => a + b, 0n);
        const seed = seedValues(sale, pool, target, policy);
        const sold = sale - 1n, backing = backingAt(seed, sold);
        const cap = capAt(seed, sold, backing, 1n, total);
        const last = { sale, pool, target, sold, backing, feeBps, mode: "exact-out" as const, amount: 1n, minimum: 1n };
        append(`${scale}.last-below`, { ...last, cap: cap - 1n });
        append(`${scale}.last-at`, { ...last, cap });
        append(`${scale}.last-above`, { ...last, cap: cap + 1n });
        const opening = { sale, pool, target, sold: 0n, backing: 0n, feeBps, minimum: sale };
        const finish = capAt(seed, 0n, 0n, sale, total);
        append(`${scale}.opening-at`, { ...opening, mode: "exact-out", amount: sale, cap: finish });
        append(`${scale}.opening-cross`, { ...opening, mode: "bounded-exact-in", amount: finish + 1n, cap: finish + 1n });
        append(`${scale}.opening-partial`, { ...opening, mode: "partial-fill", amount: finish + 1n, cap: finish + 1n });
        append(`${scale}.opening-below`, { ...opening, mode: "bounded-exact-in", amount: finish - 1n, cap: finish - 1n });
      }
      // §5a A/B and explicit fee-only dust. Both policies have exact integral toy seeds for A.
      const toy = { sale: 12n, pool: 3n, target: 9n, sold: 9n, backing: 4n,
        feeBps: [1000n, 0n, 0n, 0n] as const, minimum: 0n };
      append("doc-A-cap", { ...toy, mode: "exact-out", amount: 3n, cap: 7n });
      append("doc-A-last", { ...toy, mode: "bounded-exact-in", amount: 6n, cap: 6n });
      append("fee-dust", { ...toy, sold: 0n, backing: 0n, mode: "bounded-exact-in", amount: 1n, cap: 1n });
      append("doc-B-coarse", { sale: 10n, pool: 6n, target: 1n, sold: 0n, backing: 0n, feeBps: zero,
        mode: "partial-fill", amount: 3n, cap: 3n, minimum: 10n });
      append("zero-fee-dust", { sale: 6n, pool: 2n, target: 60n, sold: 0n, backing: 0n,
        feeBps: zero, mode: "bounded-exact-in", amount: 1n, cap: 1n, minimum: 0n });
    }
  }
  return rows;
}
export const f2FinalFillVectors = build();
