#!/usr/bin/env node
/** Focused offline check of fixed decoder contract tests (not a crash-search tool).
 * Build the workspace first. The same suites are included in npm test.
 * No corpus generation, working files, RPC access or configurable targets.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const suites = [
  "packages/pumpfun/dist/test/decoder-contracts.synthetic.test.js",
  "packages/pumpswap/dist/test/decoder-contracts.synthetic.test.js",
  "packages/bags/dist/test/decoder-contracts.synthetic.test.js",
  "packages/indexer/dist/test/decoder-contracts.synthetic.test.js",
];

if (process.argv.length !== 3 || process.argv[2] !== "--check") {
  console.error("Usage: node scripts/decoder-contracts.mjs --check (after npm run build)");
  process.exitCode = 2;
} else {
  const result = spawnSync(process.execPath, ["--test", "--test-reporter=tap", ...suites], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    stdio: "inherit",
    timeout: 120_000,
  });
  if (result.error) console.error("Decoder contract check could not complete: " + result.error.message);
  process.exitCode = result.error || result.status === null ? 1 : result.status;
}
