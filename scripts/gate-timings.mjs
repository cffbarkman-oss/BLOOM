#!/usr/bin/env node
/**
 * How long each cheap gate takes, measured rather than claimed.
 *
 * The verification index asserts that early steps are cheap. That claim was prose until this
 * script existed. It times the fast gates only, because timing npm ci or a full build on one
 * machine says nothing about another, and a committed table of machine-dependent numbers is a
 * fabricated precision.
 *
 * Nothing here is committed. Run it when a gate feels slow or before adding one.
 *
 * Usage: node scripts/gate-timings.mjs
 */

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const gates = [
  ["claims", ["scripts/claims.mjs", "--check"]],
  ["index", ["scripts/index.mjs", "--check"]],
  ["map", ["scripts/map-check.mjs"]],
  ["calibration", ["scripts/calibration.mjs", "--check"]],
  ["e2e", ["scripts/e2e.mjs", "--dry-run", "--check"]],
  ["unverified", ["scripts/unverified.mjs", "--check"]],
  ["serve", ["scripts/serve.mjs", "--self-test"]],
  ["verify-index", ["scripts/verify-index.mjs", "--check"]],
  ["cli", ["scripts/cli-check.mjs"]],
];

const rows = [];
let failed = 0;
for (const [name, args] of gates) {
  const started = process.hrtime.bigint();
  const result = spawnSync(process.execPath, args, { encoding: "utf8" });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  rows.push({ name, ms, code: result.status });
  if (result.status !== 0) failed += 1;
}

rows.sort((a, b) => b.ms - a.ms);
console.log("gate".padEnd(14) + "ms".padStart(9) + "  exit");
for (const row of rows) {
  console.log(row.name.padEnd(14) + row.ms.toFixed(0).padStart(9) + "  " + row.code);
}
const total = rows.reduce((sum, row) => sum + row.ms, 0);
console.log("".padEnd(14) + total.toFixed(0).padStart(9) + "  total");

if (failed > 0) {
  console.log("");
  console.log(failed + " gate(s) failed; timings above include the failure");
  process.exit(1);
}

// the not-timed list is derived from CI, because a hand-written list stops being true the moment a
// gate is added - nine gates were timed and twenty-five ran
const workflow = readFileSync(join(process.cwd(), ".github/workflows/ci.yml"), "utf8");
const ciCommands = [...workflow.matchAll(/^\s+- run: (.+)$/gm)].map((match) => match[1].trim());
const timedCommands = new Set(gates.map(([, args]) => "node " + args.join(" ")));
const notTimed = ciCommands.filter((command) => !timedCommands.has(command));
console.log("");
console.log("not timed: " + notTimed.join(" | "));
