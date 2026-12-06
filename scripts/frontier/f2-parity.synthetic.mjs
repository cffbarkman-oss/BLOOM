import { generate } from "../../packages/frontier-curve/dist/test/fixtures/corpus.synthetic.js";
import { runSynthetic } from "../../packages/frontier-curve/dist/src/corpus.js";

import { corpusRoot, recordedReports } from "./corpus-lane.recorded.mjs";

const reports = [];
for (const recorded of recordedReports(corpusRoot(process.argv.slice(2)))) {
  const { path } = recorded;
  const synthetic = runSynthetic(path, await generate(path));
  reports.push({ synthetic, recorded });
  if (synthetic.verdict !== "synthetic-pass") process.exitCode = 1;
}
console.log(JSON.stringify(reports, (_, value) => typeof value === "bigint" ? value.toString() : value, 2));
