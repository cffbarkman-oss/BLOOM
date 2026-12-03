#!/usr/bin/env node
/** Local synthetic scenario runner; config may be overridden by an explicitly synthetic file. */
import { formatHarnessResult, loadHarnessConfig, runHarness } from "@bark/harness";

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--config" || !args[1])) {
  throw new Error("Usage: node scripts/launchpad-harness.mjs [--config path]");
}
const report = await runHarness(loadHarnessConfig(args[1]));
console.log(formatHarnessResult(report));
