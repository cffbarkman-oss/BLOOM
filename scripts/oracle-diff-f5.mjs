#!/usr/bin/env node
// Offline synthetic report extension. Disagreement is triage, not authority.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildReport, updateReport } from "./oracle-diff.mjs";
import { allocatePeriod, replayHistory } from "../docs/oracles/staged/dist/src/f5-ledger.js";
import { f5PeriodVectors } from "../docs/oracles/staged/dist/src/f5-vectors.synthetic.js";
import { f5HistoryVectors } from "../docs/oracles/staged/dist/src/f5-history.synthetic.js";

const target = new URL("../docs/oracles/f5-diffs.synthetic.json", import.meta.url);
export async function runF5Diff() {
  if (process.env.BARK_FRONTIER_PROFILE !== undefined && process.env.BARK_FRONTIER_PROFILE !== "test") {
    throw new Error("F5 oracle comparisons require the synthetic test profile");
  }
  const { comparePeriodImplementation } = await import("./oracle-diff-f5-period.mjs");
  const { compareHistoryImplementation } = await import("./oracle-diff-f5-history.mjs");
  return [
    ...await buildReport(f5PeriodVectors, allocatePeriod, comparePeriodImplementation),
    ...await buildReport(f5HistoryVectors, replayHistory, compareHistoryImplementation),
  ];
}
async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--check")) {
    throw new Error("usage: node scripts/oracle-diff-f5.mjs [--check]");
  }
  const rows = await runF5Diff();
  updateReport(target, rows, { check: args[0] === "--check" });
  const disagreements = rows.filter(row => row.verdict === "disagree").length;
  console.log("F5 synthetic oracle differences: " + (rows.length - disagreements) +
    " agree, " + disagreements + " disagree (report only)");
}
// Node resolves symlinks for import.meta.url but not for argv[1]. Compare real paths,
// or a symlinked run would exit 0 without checking its arguments, profile or report.
function invokedDirectly() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // No script argument, or one which is not a file.
  }
}
if (invokedDirectly()) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
