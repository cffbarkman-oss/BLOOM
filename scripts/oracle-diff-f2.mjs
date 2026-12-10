#!/usr/bin/env node
// Offline, test-only extension of the existing report engine. Never qualify a route.
import { pathToFileURL } from "node:url";
import { buildReport, updateReport } from "./oracle-diff.mjs";
import { predictFinalFill } from "../docs/oracles/staged/dist/src/f2-final-fill.js";
import { f2FinalFillVectors } from "../docs/oracles/staged/dist/src/f2-final-fill.synthetic.js";
import { rational } from "../docs/oracles/staged/dist/src/rational.js";

const pathName = path => path === "meteora" ? "dbc-damm" : "launchlab-cpmm";
const basis = input => input.feeBps.every(rate => rate === 0n) ? "F2 zero-fee engine parity" : "F1 synthetic fee engine";
const reportPath = new URL("../docs/oracles/f2-diffs.synthetic.json", import.meta.url);

function signedFraction(n, d) {
  const f = rational(n < 0n ? -n : n, d);
  return { numerator: n < 0n ? -f.numerator : f.numerator, denominator: f.denominator };
}

function expectedProjection(input) {
  const result = predictFinalFill(input);
  const lane = basis(input);
  if (result.status === "refused") return { basis: lane, status: "refused", reason: result.reason };
  const status = result.status === "quoted" ? "fill" : "outside-intent";
  const common = { basis: lane, status, debit: result.debit, receipt: result.receipt };
  if (lane === "F1 synthetic fee engine") {
    return { ...common, fee: result.fee, feeParts: result.feeParts, principal: result.principal,
      rawFloor: result.rawFloor, stage: result.stage, principalExcess: result.principalExcess };
  }
  const remaining = input.sale - input.sold;
  const exactOut = input.mode === "exact-out";
  const reference = result.stage.numerator > remaining * result.stage.denominator
    ? rational(remaining) : result.stage;
  const residual = exactOut ? result.principalExcess
    : signedFraction(result.receipt * reference.denominator - reference.numerator, reference.denominator);
  return { ...common, rounding: { direction: exactOut ? "ceil-debit" : "floor-receipt",
    residual, sign: residual.numerator < 0n ? "negative" : residual.numerator > 0n ? "positive" : "zero" } };
}
function refusalReason(message) {
  if (message === "above remaining budget") return "above-budget";
  if (message === "sale closed") return "sale-complete";
  if (message === "output exceeds inventory") return "above-inventory";
  return message;
}

export async function runF2Diff() {
  if (process.env.BARK_FRONTIER_PROFILE !== undefined && process.env.BARK_FRONTIER_PROFILE !== "test") {
    throw new Error("F2 oracle comparisons require the synthetic test profile");
  }
  // Load implementation only after admitting test profile, and only here.
  const { compareTrade } = await import("../packages/frontier-curve/dist/src/parity.synthetic.js");
  const { createTestEngine } = await import("../packages/frontier-curve/dist/src/engine.js");
  const { ExactRationalPolicy, ConservativeIntegerPolicy } = await import("../packages/frontier-curve/dist/src/policy.js");
  const { runDbcDiff } = await import("./oracle-diff-f2-dbc.mjs");

  const compare = input => {
    const lane = basis(input);
    const mode = input.mode === "exact-out" ? "exact-out" : "exact-in";
    if (lane === "F2 zero-fee engine parity") {
      // Engine projections consume only ideal calibration and actual sold/backing.
      // No provider observation or venue reserve geometry is invented for them.
      // Native DBC-equation/adapter comparisons are a separate report stratum.
      const ix = { kind: "trade", side: "buy", mode: input.mode,
        cap: input.cap, target: mode === "exact-out" ? input.amount : input.minimum };
      const entry = { synthetic: true, profile: "test", lane: "synthetic", path: pathName(input.path),
        id: "synthetic-planning-projection", source: "scripted-mock",
        ideal: { sale: input.sale, netBase: input.pool, netQuote: input.target },
        pre: { inventory: input.sale - input.sold, raised: input.backing, migrated: false },
      };
      // compareTrade's effect argument is not an admitted corpus observation.
      const comparison = compareTrade(entry, ix, { status: "not-compared", debit: null, receipt: null });
      const selected = input.policy === "rational" ? comparison.engineR : comparison.engineI;
      if (selected.status === "refused") return { basis: lane, status: "refused", reason: refusalReason(selected.reason) };
      if (!Object.hasOwn(selected, "debit")) return { basis: lane, status: selected.status };
      return { basis: lane, status: selected.status, debit: selected.debit, receipt: selected.receipt, rounding: selected.rounding };
    }
    // F2 parity fixes all fees to zero. Retain nonzero-fee cases as a distinct
    // comparison with the test-only F1 engine, never a native fee prediction.
    const [serviceBps, creatorBps, restrictedSupportBps, poolBps] = input.feeBps.map(Number);
    const params = { saleInventory: input.sale, netPoolTokens: input.pool, netQuoteTarget: input.target,
      maxSupply: input.sale + input.pool, grossPoolTokens: input.pool, teamTokens: 0n,
      tokenDecimals: 0, quoteAsset: { assetId: "synthetic-quote", decimals: 0 },
      openingPrice: rational(input.pool * input.target, input.sale * input.sale),
      terminalPrice: rational(input.target, input.pool),
      feeRates: { serviceBps, creatorBps, restrictedSupportBps, poolBps } };
    try {
      const engine = createTestEngine(params,
        input.policy === "rational" ? ExactRationalPolicy : ConservativeIntegerPolicy, input.mode);
      const quote = engine.quote(engine.snapshot(input.sold, input.backing), "buy", mode, input.amount);
      const { amountIn: debit, amountOut: receipt, fees } = quote;
      return { basis: lane, status: debit > input.cap || receipt < input.minimum || quote.dust ? "outside-intent" : "fill",
        debit, receipt, fee: fees.total, feeParts: [fees.service, fees.creator, fees.restrictedSupport, fees.pool],
        principal: debit - fees.total, rawFloor: quote.rawFloor, stage: quote.reserveStage,
        principalExcess: quote.incrementalPrincipalExcess };
    } catch (error) {
      if (error instanceof RangeError) return { basis: lane, status: "refused", reason: refusalReason(error.message) };
      throw error;
    }
  };
  return [...await buildReport(f2FinalFillVectors, expectedProjection, compare), ...await runDbcDiff()];
}
async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== "--check")) throw new Error("usage: node scripts/oracle-diff-f2.mjs [--check]");
  const rows = await runF2Diff();
  updateReport(reportPath, rows, { check: args[0] === "--check" });
  const disagree = rows.filter(row => row.verdict === "disagree").length;
  console.log("F2 synthetic oracle differences: " + (rows.length - disagree) + " agree, " + disagree + " disagree (report only)");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
