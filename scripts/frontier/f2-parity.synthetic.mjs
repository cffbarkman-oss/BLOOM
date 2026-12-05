// Offline report. S80 v1 provides capture candidates only, with no economic decoding.
import { readRecordedCandidates } from "./recorded-candidates.mjs";
import { generate } from "../../packages/frontier-curve/dist/test/fixtures/corpus.synthetic.js";
import { runSynthetic, assessRecorded } from "../../packages/frontier-curve/dist/src/corpus.js";

const reports = [];
for (const path of ["dbc-damm", "launchlab-cpmm"]) {
  const candidates = readRecordedCandidates(path);
  const synthetic = runSynthetic(path, await generate(path));
  reports.push({ synthetic, recorded: assessRecorded(path, candidates) });
  if (synthetic.verdict !== "synthetic-pass") process.exitCode = 1;
}
console.log(JSON.stringify(reports, (_, value) => typeof value === "bigint" ? value.toString() : value, 2));
