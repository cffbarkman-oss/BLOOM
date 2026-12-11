#!/usr/bin/env node
// Offline synthetic report extension. Disagreement is triage, not authority.
import { pathToFileURL } from "node:url";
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
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
