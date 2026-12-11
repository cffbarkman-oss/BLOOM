#!/usr/bin/env node
// Offline test tooling. Report discrepancies without changing either model.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const reportPath = new URL("../docs/audit/R4-ORACLE-DIFFS.json", import.meta.url);

/** Tagged decimal strings preserve bigint type; null is distinct from missing. */
function reportValue(value) {
  if (typeof value === "bigint") return { $bigint: value.toString() };
  if (typeof value === "string" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return Array.from(value, reportValue);
  if (value && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    if (Object.getOwnPropertySymbols(value).length || Object.hasOwn(value, "$bigint") || Object.hasOwn(value, "$evaluation")) {
      throw new TypeError("unsupported report field (reserved tag)");
    }
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, reportValue(value[key])]));
  }
  throw new TypeError("unsupported report value (use exact bigint, explicit null or a structured value)");
}

function equal(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

async function evaluate(evaluator, input) {
  let result;
  try {
    result = await evaluator(structuredClone(input));
  } catch {
    // A throw is not an agreement, even if both evaluators throw. Adapters
    // for expected refusals must return explicit reason-coded outcomes.
    return { threw: true, value: { $evaluation: "threw" } };
  }
  return { threw: false, value: reportValue(result) };
}

/**
 * @template Input
 * @param {readonly import("../docs/oracles/staged/dist/src/types.js").OracleVector<Input>[]} vectors
 * @param {import("../docs/oracles/staged/dist/src/types.js").VectorEvaluator<Input>} oracle
 * @param {import("../docs/oracles/staged/dist/src/types.js").VectorEvaluator<Input>} implementation
 * @returns {Promise<import("../docs/oracles/staged/dist/src/types.js").OracleDiff[]>}
 */
export async function buildReport(vectors, oracle, implementation) {
  if (!Array.isArray(vectors) || !vectors.length) throw new Error("missing vectors");
  const ids = new Set();
  const rows = [];
  for (const vector of vectors) {
    if (!vector || typeof vector.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(vector.id)) {
      throw new Error("malformed vector id");
    }
    if (ids.has(vector.id)) throw new Error("duplicate vector id: " + vector.id);
    if (vector.synthetic !== true || !Object.hasOwn(vector, "input") || vector.input === undefined) {
      throw new Error("synthetic vector with explicit input required");
    }
    ids.add(vector.id);
    const expected = await evaluate(oracle, vector.input);
    const actual = await evaluate(implementation, vector.input);
    rows.push({
      id: vector.id,
      synthetic: true,
      oracle: expected.value,
      implementation: actual.value,
      verdict: !expected.threw && !actual.threw && equal(expected.value, actual.value) ? "agree" : "disagree",
    });
  }
  return rows;
}

export function updateReport(path, rows, { check = false } = {}) {
  const expected = JSON.stringify(rows, null, 2) + "\n";
  if (check) {
    let current;
    try {
      current = readFileSync(path, "utf8");
    } catch {
      throw new Error("oracle-diff report missing; regenerate with node scripts/oracle-diff.mjs");
    }
    if (current !== expected) throw new Error("oracle-diff report stale or malformed; regenerate with node scripts/oracle-diff.mjs");
  } else {
    writeFileSync(path, expected);
  }
}

function rationalEvaluator(module) {
  for (const name of ["rational", "floor", "ceil"]) {
    if (typeof module[name] !== "function") throw new Error("missing rational export: " + name);
  }
  return ({ operation, n, d }) => {
    const fraction = module.rational(n, d);
    switch (operation) {
      case "reduce": return fraction;
      case "floor": return module.floor(fraction);
      case "ceil": return module.ceil(fraction);
      default: throw new Error("unknown rational vector operation");
    }
  };
}

export async function runOracleDiff() {
  const oracle = await import("../docs/oracles/staged/dist/src/rational.js");
  const { rationalVectors } = await import("../docs/oracles/staged/dist/src/vectors.synthetic.js");
  // Only the differential runner loads implementation code. Import the
  // pure arithmetic module, not any runtime activation or signing entry.
  const implementation = await import("../packages/frontier-curve/dist/src/rational.js");
  return buildReport(rationalVectors, rationalEvaluator(oracle), rationalEvaluator(implementation));
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== "--check")) {
    throw new Error("usage: node scripts/oracle-diff.mjs [--check]");
  }
  const rows = await runOracleDiff();
  updateReport(reportPath, rows, { check: args[0] === "--check" });
  const disagreements = rows.filter(row => row.verdict === "disagree").length;
  console.log("synthetic oracle differences: " + (rows.length - disagreements) + " agree, " + disagreements + " disagree (report only)");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
