import { generate } from "../../packages/frontier-curve/dist/test/fixtures/corpus.synthetic.js";
import { runSynthetic } from "../../packages/frontier-curve/dist/src/corpus.js";

import { corpusRoot, recordedReports } from "./corpus-lane.recorded.mjs";
import { scanNativeFixtures } from "./f2-inventory.recorded.mjs";

const root = corpusRoot(process.argv.slice(2));
const reports = [];
for (const recorded of recordedReports(root)) {
  const { path } = recorded;
  const synthetic = runSynthetic(path, await generate(path));
  reports.push({ synthetic, recorded: { ...recorded, nativeInventory: scanNativeFixtures(path, root) } });
  if (synthetic.verdict !== "synthetic-pass") process.exitCode = 1;
}
console.log(JSON.stringify(reports, (_, value) => typeof value === "bigint" ? value.toString() : value, 2));
