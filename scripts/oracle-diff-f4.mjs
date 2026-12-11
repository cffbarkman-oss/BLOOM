#!/usr/bin/env node
// Offline synthetic F4 comparison; never confers financial authority.
import { pathToFileURL } from "node:url";
import { buildReport, updateReport } from "./oracle-diff.mjs";
import { compareLegs } from "../docs/oracles/staged/dist/src/f4-scalar.js";
import { f4ScalarVectors } from "../docs/oracles/staged/dist/src/f4-scalar.synthetic.js";
import { f4TraceVectors, evaluateF4TraceVector } from "../docs/oracles/staged/dist/src/f4-traces.synthetic.js";
import { f4LifecycleVectors } from "../docs/oracles/staged/dist/src/f4-lifecycle.synthetic.js";
import { lifecycleMembership, evaluateAdmission, lifecycleStates, stepKinds, admissionProofGroups } from "../docs/oracles/staged/dist/src/f4-lifecycle.js";
import { compareScalarImplementation, scalarHasAggregate } from "./oracle-diff-f4-scalar.mjs";
import { compareTraceImplementation } from "./oracle-diff-f4-trace.mjs";
import { compareLifecycleImplementation, compareLifecycleAdmissionImplementation } from "./oracle-diff-f4-lifecycle.mjs";

const target = new URL("../docs/oracles/f4-diffs.synthetic.json", import.meta.url);

function scalarProjection(input) {
  const result = compareLegs(input);
  return { legs: result.legs.map(({ id, verdict, difference }) => ({ id, verdict, difference })),
    aggregate: scalarHasAggregate(input) ? { verdict: result.verdict, manifest: result.manifest } : null };
}
// Full V1 candidate grid from the independent §5a.4 vocabulary, not the SUT.
const admissionVectors = lifecycleStates.flatMap(state =>
  ["curve", "direct"].flatMap(path => stepKinds.map(step => ({
    id: `f4.admission.${path}.${state}.${step}`, synthetic: true,
    input: { synthetic: true, state, path, step, variant: "ordinary",
      proofs: Object.fromEntries(admissionProofGroups.map(group => [group, "verified"])) },
  }))));

function classifications(prefixes) {
  return prefixes.map(prefix => ({ decision: prefix.decision,
    attempts: prefix.attempts.map(attempt => ({ attempt: attempt.attempt, resolution: attempt.resolution })) }));
}

export async function runF4Diff() {
  if (process.env.BARK_FRONTIER_PROFILE !== undefined && process.env.BARK_FRONTIER_PROFILE !== "test") {
    throw new Error("F4 oracle comparisons require the synthetic test profile");
  }
  const traces = await buildReport(f4TraceVectors, evaluateF4TraceVector, compareTraceImplementation);
  // Supplemental narrower classifications retain every full-state row.
  // Use the actual recorded prefix projections, not a separate SUT run.
  const classRows = await buildReport(traces.map(row => ({
    id: row.id + ".classification", synthetic: true,
    input: { oracle: row.oracle, implementation: row.implementation },
  })), input => classifications(input.oracle), input => classifications(input.implementation));
  return [
    ...await buildReport(f4ScalarVectors, scalarProjection, compareScalarImplementation),
    ...traces, ...classRows,
    ...await buildReport(f4LifecycleVectors, lifecycleMembership, compareLifecycleImplementation),
    ...await buildReport(admissionVectors, input => evaluateAdmission(input).classification === "synthetic-candidate",
      compareLifecycleAdmissionImplementation),
  ];
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--check")) {
    throw new Error("usage: node scripts/oracle-diff-f4.mjs [--check]");
  }
  const rows = await runF4Diff();
  updateReport(target, rows, { check: args[0] === "--check" });
  const disagreementCount = rows.filter(row => row.verdict === "disagree").length;
  console.log("F4 synthetic oracle differences: " + (rows.length - disagreementCount) +
    " agree, " + disagreementCount + " disagree (report only)");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
