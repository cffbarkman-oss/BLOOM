// Report-only DBC equation comparison against the single-segment test
// adapter used by the existing F2 parity runner. No native executions.
import { buildReport } from "./oracle-diff.mjs";
import { dbcBuy } from "../docs/oracles/staged/dist/src/f2-dbc.js";
import { dbcBoundaryVectors } from "../docs/oracles/staged/dist/src/f2-dbc-vectors.synthetic.js";

const Q2 = 1n << 128n;

// Shared observable projection: a refusal has no test effect. The
// implementation's generic limit code cannot distinguish dust from
// crossing; the independent oracle tests retain those precise reasons.
function oracleProjection(input) {
  const result = dbcBuy(input);
  if (result.status === "blocked") {
    return { status: "refused", debit: 0n, receipt: 0n, unused: input.maxDebit,
      curveInput: 0n, grossBase: 0n, sqrt: input.sqrtPrice,
      inventory: input.remainingSale, raised: input.realQuote };
  }
  return { status: "fill", debit: result.walletDebit, receipt: result.walletReceipt,
    unused: result.unusedCap, curveInput: result.curveInput, grossBase: result.grossBase,
    sqrt: result.nextSqrtPrice, inventory: input.remainingSale - result.grossBase,
    raised: input.realQuote + result.curveInput };
}

function compareAdapter(input, adapter) {
  // Do not strip fees, invent a deployed configuration, or run a different
  // request to obtain an apparent agreement. Unsupported rows remain in
  // the report as unavailable/disagreeing.
  if (input.synthetic !== true || !["exact-in", "partial", "exact-out"].includes(input.mode))
    throw new TypeError("invalid synthetic DBC request");
  if (!input.fee || input.fee.numerator !== 0n || input.fee.rate !== "static" ||
      input.fee.referralEligible !== false || !["input-quote", "output-base"].includes(input.fee.side) ||
      input.transferExtensions !== "absent")
    return { status: "unavailable", reason: "zero-trade-fee-only" };
  if (!Array.isArray(input.segments) || input.segments.length !== 1)
    return { status: "unavailable", reason: "one-segment-only" };
  const l = input.segments[0].liquidity, p = input.sqrtPrice;
  // Restrict the shared fixture geometry to integer virtual reserves:
  // base=L/u and quote=L*u/2^128. No reserve rounding to fit the adapter.
  if (l % p !== 0n || l * p % Q2 !== 0n)
    return { status: "unavailable", reason: "fractional-virtual-reserves" };
  const state = { base: l / p, quote: l * p / Q2, liquidity: l, sqrt: p,
    inventory: input.remainingSale, raised: input.realQuote, threshold: input.quoteThreshold,
    // Synthetic unrelated allocation; not consumed by the buy adapter.
    migrationBase: 1n, migrated: false };
  const mode = input.mode === "exact-in" ? "bounded-exact-in" : input.mode === "partial" ? "partial-fill" : "exact-out";
  const target = input.mode === "exact-out" ? input.targetNetReceipt : input.minimumReceipt;
  const result = adapter.predict(state, { kind: "trade", side: "buy", mode, cap: input.maxDebit, target });
  return { status: result.status === "limit" ? "refused" : result.status,
    debit: result.debit, receipt: result.receipt, unused: result.unused,
    curveInput: result.post.raised - state.raised, grossBase: state.inventory - result.post.inventory,
    sqrt: result.post.sqrt, inventory: result.post.inventory, raised: result.post.raised };
}

export async function runDbcDiff(vectors = dbcBoundaryVectors) {
  if (process.env.BARK_FRONTIER_PROFILE !== undefined && process.env.BARK_FRONTIER_PROFILE !== "test")
    throw new Error("F2 oracle comparisons require the synthetic test profile");
  const { adapters } = await import("../packages/frontier-curve/dist/src/model.synthetic.js");
  return buildReport(vectors, oracleProjection, input => compareAdapter(input, adapters["dbc-damm"]));
}
