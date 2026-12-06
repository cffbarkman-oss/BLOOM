// A33 will supply reviewed recorded inputs. S80 discovery files alone do not open this lane.
import { generate } from "../../packages/frontier-curve/dist/test/fixtures/corpus.synthetic.js";
import { runSynthetic, assessRecorded } from "../../packages/frontier-curve/dist/src/corpus.js";

import { readRecordedInventory } from "./recorded-candidates.mjs";

const reports = [];
for (const path of ["dbc-damm", "launchlab-cpmm"]) {
  const synthetic = runSynthetic(path, await generate(path));
  const { candidates, discovery } = readRecordedInventory(path);
  reports.push({ synthetic, recorded: { ...assessRecorded(path, candidates), discovery } });
  if (synthetic.verdict !== "synthetic-pass") process.exitCode = 1;
}
console.log(JSON.stringify(reports, (_, value) => typeof value === "bigint" ? value.toString() : value, 2));
