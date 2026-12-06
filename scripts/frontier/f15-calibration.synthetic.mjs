// A10b rows have no execution clock. Use one synthetic second per generated
// case, including non-trades. Split at second 360, after three full seed blocks.
import { generate } from "../../packages/frontier-curve/dist/test/fixtures/corpus.synthetic.js";
import { calibrate } from "../../packages/frontier-curve/dist/src/calibration.synthetic.js";
import { assessRecorded, runSynthetic } from "../../packages/frontier-curve/dist/src/corpus.js";
import { readRecordedCandidates } from "./recorded-candidates.mjs";

const cohorts = [];
const recordedIntake = [];
for (const path of ["dbc-damm", "launchlab-cpmm"]) {
  const recorded = assessRecorded(path, readRecordedCandidates(path));
  recordedIntake.push({ path, synthetic: false, profile: "devnet", lane: recorded.lane,
    candidates: recorded.candidates.length, admitted: 0, verdict: recorded.verdict });
  const entries = await generate(path);
  if (runSynthetic(path, entries).verdict !== "synthetic-pass") throw Error("Incomplete parity fixture");
  for (const side of ["buy", "sell"]) {
    const samples = entries.flatMap((row, at) => {
      if (row.instruction.kind !== "trade" || row.instruction.side !== side) return [];
      return [{ id: row.id, profile: row.profile, synthetic: row.synthetic, lane: row.lane, path, side, at,
        outputMint: row.instruction.side === "buy" ? "base" : "quote", outputDecimals: 0,
        target: row.instruction.target > 0n ? row.instruction.target : null, receipt: row.observed.receipt }];
    });
    cohorts.push(calibrate(path, side, samples, 360));
  }
}
console.log(JSON.stringify({ label: "synthetic-calibration-report", synthetic: true, profile: "test",
  cohorts, recordedIntake }, (_, v) => typeof v === "bigint" ? String(v) : v, 2));
