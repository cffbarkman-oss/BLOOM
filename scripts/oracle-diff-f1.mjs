#!/usr/bin/env node
// Offline fixed-cohort comparison only. Test arithmetic, never route admission.
import { pathToFileURL } from "node:url";
import { buildReport, updateReport } from "./oracle-diff.mjs";
import { evaluateF1Vector, f1Vectors } from "../docs/oracles/staged/dist/src/f1-vectors.synthetic.js";

const reportPath = new URL("../docs/oracles/f1-diffs.synthetic.json", import.meta.url);
const exactOutWitness = "not-compared: continuous debit not exposed by engine";

export function expectedProjection(input) {
  const result = evaluateF1Vector(input);
  if (input.operation !== "quote") return result;
  if (result.status === "refused") return {
    ...result,
    // The implementation groups sell inventory/backing refusal. Compare that
    // domain outcome, not a more specific attribution than the port supplies.
    reason: input.request.side === "sell" && result.reason === "above-inventory"
      ? "sell-inventory-or-backing" : result.reason,
  };
  const { exact, ...common } = result;
  // Exact-out oracle's continuous debit and implementation's unrounded
  // receipt witness have different units. The shared comparison includes
  // discrete debit/receipt and reserve-stage witness, not that extra field.
  return { ...common, exact: input.request.mode === "exact-in" ? exact : exactOutWitness };
}

function normalizedState(state) {
  return { sold: state.tokensSold, backing: state.actualQuoteReserve, x: state.x, y: state.y };
}

const refusals = new Map([
  ["invalid request", "invalid-request"],
  ["sale closed", "sale-complete"],
  ["above remaining budget", "above-budget"],
  ["output exceeds inventory", "above-inventory"],
  ["oversell", "sell-inventory-or-backing"],
  ["insufficient backing", "insolvent"],
]);

export function quoteRefusal(error) {
  if (!(error instanceof RangeError)) throw error;
  const reason = refusals.get(error.message);
  if (reason === undefined) throw error; // Unknown errors stay explicit disagreement rows.
  return { status: "refused", reason };
}

export async function runF1Diff() {
  const profile = process.env.BARK_FRONTIER_PROFILE;
  if (profile !== undefined && profile !== "test") {
    throw new Error("F1 oracle comparisons require the synthetic test profile (BARK_FRONTIER_PROFILE=test)");
  }
  const { createTestEngine } = await import("../packages/frontier-curve/dist/src/engine.js");
  const { ExactRationalPolicy, ConservativeIntegerPolicy } = await import("../packages/frontier-curve/dist/src/policy.js");
  const { rational } = await import("../packages/frontier-curve/dist/src/rational.js");

  // Representation conversion only; the variant disclosure's inputs come
  // from actual policy snapshots, quotes and deviations, not oracle results.
  function signedDifference(a, b) {
    const numerator = a.numerator * b.denominator - b.numerator * a.denominator;
    const sign = numerator === 0n ? "zero" : numerator < 0n ? "negative" : "positive";
    return { sign, magnitude: rational(numerator < 0n ? -numerator : numerator, a.denominator * b.denominator) };
  }
  function compare(input) {
    const { config } = input;
    const { saleInventory: s, netPoolTokens: b, netQuoteTarget: r } = config;
    // Parameters are stipulated by Configuration A (§4), independent of the
    // implementation's validation of those parameters. Rates alone are small
    // safe integers; all reserves, prices and amounts remain exact bigint.
    const [serviceBps, creatorBps, restrictedSupportBps, poolBps] = config.feeBps.map(Number);
    const params = { ...config, tokenDecimals: 0, quoteAsset: { assetId: "synthetic-quote", decimals: 0 },
      openingPrice: rational(b * r, s * s), terminalPrice: rational(r, b),
      feeRates: { serviceBps, creatorBps, restrictedSupportBps, poolBps } };
    const engine = createTestEngine(params, ExactRationalPolicy, "bounded-exact-in");
    if (input.operation === "opening") return normalizedState(engine.opening);
    if (input.operation === "disclosure") {
      // The existing two disclosure fixtures are explicitly fee-free and use
      // the conservative integer seeds, not arbitrary native reserve mappings.
      const integer = createTestEngine(params, ConservativeIntegerPolicy, "bounded-exact-in");
      const seed = integer.opening;
      if (config.feeBps.some(rate => rate !== 0n) || seed.x.denominator !== 1n || seed.y.denominator !== 1n ||
          seed.x.numerator !== input.venue.tokenReserve || seed.y.numerator !== input.venue.quoteReserve) {
        return { unavailable: "input not representable by fee-free conservative integer policy" };
      }
      const idealEnd = engine.quote(engine.opening, "buy", "exact-out", s);
      const integerEnd = integer.quote(seed, "buy", "exact-out", s);
      const idealTerminalPrice = engine.spotPrice(idealEnd.stateAfter);
      const venueTerminalPrice = integer.spotPrice(integerEnd.stateAfter);
      const { principalOvershoot, terminalCrossProductDrift, saleInventoryEffect } = seed.deviation;
      return {
        openingTokenDifference: signedDifference(seed.x, engine.opening.x),
        openingQuoteDifference: signedDifference(seed.y, engine.opening.y),
        idealPrincipal: idealEnd.stateAfter.actualQuoteReserve,
        venuePrincipal: integerEnd.stateAfter.actualQuoteReserve,
        principalDifference: principalOvershoot,
        idealTerminalPrice, venueTerminalPrice,
        terminalPriceDifference: signedDifference(venueTerminalPrice, idealTerminalPrice),
        parityResidual: terminalCrossProductDrift.denominator === 1n
          ? terminalCrossProductDrift.numerator : terminalCrossProductDrift,
        saleShortfallAtTarget: -saleInventoryEffect,
      };
    }
    const state = engine.snapshot(input.sold, input.backing);
    if (input.operation === "graduation") return engine.budget(state);
    const { side, mode, amount } = input.request;
    let q;
    try {
      q = engine.quote(state, side, mode, amount);
    } catch (error) {
      return quoteRefusal(error);
    }
    // Projection failures must never be reported as engine refusals.
    const { service, creator, restrictedSupport, pool, total } = q.fees;
    return {
      status: "quoted", debit: q.amountIn, receipt: q.amountOut,
      principal: side === "buy" ? q.stateAfter.actualQuoteReserve - state.actualQuoteReserve
        : state.actualQuoteReserve - q.stateAfter.actualQuoteReserve,
      fees: [service, creator, restrictedSupport, pool], feeTotal: total,
      exact: mode === "exact-in" ? q.exactAmountOut : exactOutWitness,
      stage: q.reserveStage, state: normalizedState(q.stateAfter), executable: !q.dust,
    };
  }
  return buildReport(f1Vectors, expectedProjection, compare);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== "--check")) {
    throw new Error("usage: node scripts/oracle-diff-f1.mjs [--check]");
  }
  const rows = await runF1Diff();
  updateReport(reportPath, rows, { check: args[0] === "--check" });
  const disagree = rows.filter(row => row.verdict === "disagree").length;
  console.log("F1 synthetic oracle differences: " + (rows.length - disagree) + " agree, " + disagree + " disagree (report only)");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
