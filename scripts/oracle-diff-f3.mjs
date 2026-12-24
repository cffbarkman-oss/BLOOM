#!/usr/bin/env node
// Report-only extension to the S135 runner; every input/result is synthetic.
// This file has no transaction, network, or runtime activation path.
import { pathToFileURL } from "node:url";
import { buildReport, updateReport } from "./oracle-diff.mjs";

const reportPath = new URL("../docs/oracles/f3-diffs.synthetic.json", import.meta.url);
const unavailable = reason => ({ unavailable: reason });
const maximum = (1n << 64n) - 1n;

// Normalize unreduced DUT fractions to canonical exact comparison values:
// reduced, denominator positive, sign on the numerator, zero as 0/1.
// Deliberately do NOT load the independent reference in the adapter.
//
// Malformed parts never throw RangeError, here or in sheetForImplementation.
// implementationWaterfall reads RangeError as a refusal by the DUT. An adapter
// defect of that type could then pass as agreement with the oracle.
export function fraction(n, d) {
  // Two missing or number parts would otherwise loop forever: neither ever equals 0n.
  if (typeof n !== "bigint" || typeof d !== "bigint") throw new TypeError("fraction parts must be bigint");
  if (d === 0n) throw new Error("fraction denominator must not be zero");
  let a = n, b = d;
  while (b !== 0n) [a,b] = [b,a%b];
  // Euclid leaves either sign on the divisor. Giving it the sign of d makes d/a positive.
  if ((a < 0n) !== (d < 0n)) a = -a;
  return { numerator: n/a, denominator: d/a };
}
// Null means the DUT sheet cannot express the policy, Bark-only terms on a printed stage included.
// Rate numerators and totals are forwarded unjudged: refusing those is the DUT's own job.
export function sheetForImplementation(sheet) {
  if (sheet.stages.some(stage => stage.policy !== "printed-largest-remainder" ||
    stage.barkId !== undefined || stage.barkMaximum !== undefined)) return null;
  const stages = sheet.stages.map(stage => stage.legs.map(leg => {
    const { numerator, denominator } = leg.rate;
    if (typeof denominator !== "bigint" || denominator <= 0n) {
      throw new Error("rate denominator must be a positive bigint: " + leg.id);
    }
    const scaled = numerator * 10000n;
    if (scaled % denominator !== 0n) throw new Error("unsupported non-bps rate: " + leg.id);
    return { category: leg.id, bps: scaled / denominator };
  }));
  return { synthetic: true, provisional: true, profile: "test", version: "f3.synthetic", stages };
}
export async function implementationWaterfall(input) {
  const dut = await import("../packages/frontier-fees/dist/src/waterfall.js");
  try {
    switch (input.op) {
      case "waterfall": {
        const sheet = sheetForImplementation(input.sheet);
        if (!sheet) return unavailable("Bark-only residual and allocation ceilings not representable by DUT sheet");
        const w = dut.waterfall(input.gross, sheet);
        let offset = 0;
        const stages = sheet.stages.map(stage => {
          const lines = w.rows.slice(offset, offset + stage.length);
          offset += stage.length;
          if (lines.length !== stage.length || lines.some((r,i)=>r.category !== stage[i].category ||
            r.basis !== lines[0].basis || r.exactUnits.denominator !== lines[0].exactUnits.denominator)) {
            throw new Error("unrepresentable implementation stage");
          }
          const fee = lines.reduce((sum,r)=>sum+r.units,0n);
          return { base: lines[0].basis, rawTotal: fraction(lines.reduce((sum,r)=>sum+r.exactUnits.numerator,0n),lines[0].exactUnits.denominator),
            fee, net: lines[0].basis-fee, allocations: lines.map(l=>l.units),
            exact: lines.map(l=>fraction(l.exactUnits.numerator,l.exactUnits.denominator)) };
        });
        if (offset !== w.rows.length) throw new Error("unexpected trailing fee rows");
        return { gross:w.gross, fee:w.total, net:w.net,
          idealRate: unavailable("DUT does not expose ideal unrounded composition"), stages };
      }
      case "inverse": {
        const sheet = sheetForImplementation(input.sheet);
        if (!sheet) return unavailable("Bark-only residual inverse domain not represented by DUT");
        const gross = dut.minimumGross(input.target, sheet);
        return { gross, net: dut.waterfall(gross,sheet).net,
          predecessorNet: gross > 0n ? dut.waterfall(gross-1n,sheet).net : unavailable("no nonnegative predecessor") };
      }
      case "bounded": {
        const r = dut.boundedCharge(input.base,input.numerator,input.denominator,input.minimum,input.maximum);
        return { raw:fraction(r.raw,r.denominator),bounded:fraction(r.bounded,r.denominator),payable:r.payable };
      }
      case "impact": {
        const r = dut.benchmark(input.reference,input.execution);
        return { adverse:r.adverse,favourable:r.favourable,ratio:fraction(r.adverse,r.basis) };
      }
      case "priority": {
        const r = dut.networkCost(input.units,input.micros,null).priority;
        return { raw:fraction(r.raw,r.denominator), payable:r.payable };
      }
      case "message": {
        // Encode the supplied synthetic priority integer as a one-unit
        // rate at a one-million-CU limit; only compare the returned gas.
        const r = dut.networkCost(1000000n,input.priority,input.full);
        return { payable:r.gas === "unknown" ? null : r.gas };
      }
      default: throw new Error("unknown F3 operation");
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { refused:true };
  }
}

export async function runF3Diff() {
  if (process.env.BARK_FRONTIER_PROFILE !== undefined && process.env.BARK_FRONTIER_PROFILE !== "test") {
    throw new Error("F3 oracle comparisons require the synthetic test profile");
  }
  // Loaded here, not at the top, so CLI usage errors do not depend on the profile or a build.
  // Keep this before buildReport, which turns a throwing evaluator into just another row.
  // An unset profile or a missing build must stop the run.
  const { evaluateImplementationOutcome } = await import("./oracle-diff-f3-outcomes.mjs");
  const { evaluateImplementationRetry } = await import("./oracle-diff-f3-retry.mjs");
  const { waterfallVectors, evaluateWaterfall } = await import("../docs/oracles/staged/dist/src/f3-waterfall.synthetic.js");
  const { f3OutcomeVectors, evaluateF3OutcomeVector } = await import("../docs/oracles/staged/dist/src/f3-outcomes.synthetic.js");
  const { f3RetryVectors, evaluateF3RetryVector } = await import("../docs/oracles/staged/dist/src/f3-retry.synthetic.js");
  const waterfallRows = await buildReport(waterfallVectors,evaluateWaterfall,implementationWaterfall);
  // Additionally compare the actual exposed stage witnesses independently;
  // the full row above still records the missing ideal-rate field.
  const stageVectors = waterfallVectors.filter(v=>v.input.op === "waterfall" && v.input.sheet.stages.every(s=>s.policy === "printed-largest-remainder") && v.input.gross>=0n && v.input.gross<=maximum)
    .map(v=>({...v,id:v.id+".stage-witness"}));
  const withoutIdeal = result => {
    if (!Object.hasOwn(result,"idealRate")) return result;
    const { idealRate, ...witness } = result;
    return witness;
  };
  const stageRows = await buildReport(stageVectors,input=>withoutIdeal(evaluateWaterfall(input)),async input=>withoutIdeal(await implementationWaterfall(input)));
  return [...waterfallRows,...stageRows,
    ...await buildReport(f3OutcomeVectors,evaluateF3OutcomeVector,evaluateImplementationOutcome),
    ...await buildReport(f3RetryVectors,evaluateF3RetryVector,evaluateImplementationRetry)];
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== "--check")) throw new Error("usage: node scripts/oracle-diff-f3.mjs [--check]");
  const rows = await runF3Diff();
  updateReport(reportPath,rows,{check:args[0]==="--check"});
  const disagreements=rows.filter(r=>r.verdict==="disagree").length;
  console.log("F3 synthetic oracle differences: "+(rows.length-disagreements)+" agree, "+disagreements+" disagree (report only)");
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  main().catch(error=>{ console.error(error.message); process.exitCode=1; });
}
