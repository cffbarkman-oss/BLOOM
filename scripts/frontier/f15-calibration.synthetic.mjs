// A10b rows have no execution clock. Use one synthetic second per generated
// case, including non-trades. Split at second 360, after three full seed blocks.
import { generate } from "../../packages/frontier-curve/dist/test/fixtures/corpus.synthetic.js";
import { calibrate } from "../../packages/frontier-curve/dist/src/calibration.synthetic.js";
import { runSynthetic } from "../../packages/frontier-curve/dist/src/corpus.js";
import { corpusRoot, recordedReports } from "./corpus-lane.recorded.mjs";

const cohorts = [];
const recordedIntake = recordedReports(corpusRoot(process.argv.slice(2)));
for (const { path } of recordedIntake) {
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
console.log(JSON.stringify({ synthetic: { label: "synthetic-calibration-report", synthetic: true, profile: "test",
  cohorts }, recordedIntake }, (_, v) => typeof v === "bigint" ? String(v) : v, 2));
