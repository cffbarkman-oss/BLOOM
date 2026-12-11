#!/usr/bin/env node
/** Offline fixed-fixture exercise, never a real store or filesystem purge. */
import { readFileSync } from "node:fs";
import { FrontierPendingError } from "@bark/frontier";
import { loadRetentionPolicies, SyntheticRetentionWorkspace } from "@bark/support";

try {
  // TODO(frontier: F14) Q05: no real-data purge authority or adapter.
  // Require explicit test profile even if invoked by a node:test subprocess.
  if (process.env.BARK_FRONTIER_PROFILE !== "test") {
    throw new FrontierPendingError("F14", "retention-purge.synthetic", "Q05");
  }
  const [option] = process.argv.slice(2);
  if (process.argv.length !== 3 || (option !== "--dry-run" && option !== "--apply")) {
    throw new TypeError("invalid mode");
  }
  const fixture = JSON.parse(readFileSync(
    new URL("../packages/support/test/fixtures/retention-purge.synthetic.json", import.meta.url),
    "utf8",
  ));
  if (fixture.synthetic !== true || !Array.isArray(fixture.records) ||
      !Array.isArray(fixture.bundles)) throw new TypeError("invalid synthetic fixture");
  const policy = loadRetentionPolicies(
    new URL("../packages/support/test/fixtures/retention-policy.synthetic.json", import.meta.url),
  );
  const workspace = new SyntheticRetentionWorkspace(policy, () => fixture.now, fixture.coveredStores);
  for (const record of fixture.records) {
    if (!workspace.admit(record)) throw new TypeError("fixture record rejected");
  }
  for (const bundle of fixture.bundles) {
    if (bundle.synthetic !== true) throw new TypeError("invalid synthetic bundle");
    workspace.makeExport(bundle.id, bundle.recordIds);
  }
  // The report is the single count-only audit entry. Dry-run predicts
  // eligibility/cascade; apply additionally mutates the in-process fixture.
  workspace.run(option === "--apply" ? "apply" : "dry-run");
  console.log(JSON.stringify(workspace.auditLog()[0]));
} catch (error) {
  // No diagnostic may echo record contents, IDs, config values or a path.
  console.error(error instanceof FrontierPendingError
    ? "Retention unavailable: Q05 owner decision pending. Test profile only."
    : "Offline synthetic retention job failed. Use --dry-run or --apply.");
  process.exitCode = 1;
}
