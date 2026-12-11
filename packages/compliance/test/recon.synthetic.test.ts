import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { FrontierPendingError } from "@bark/frontier";
import { CompliancePendingError, reconCompliance, requireReconCompliance, type ReconComplianceCategory } from "../src/index.js";

const restricted = ["listing", "publication", "promotion", "eligibility-restricted", "privacy"] as const;
test("Q05: recon hook refuses every restricted category in non-test profiles", () => {
  const saved = process.env.BARK_FRONTIER_PROFILE;
  try {
    for (const profile of ["devnet", "localnet", "production", "", "unknown"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      for (const category of restricted) {
        assert.deepEqual(reconCompliance(category), { state: "deny", reason: "compliance-pending", question: "Q05" });
        assert.throws(() => requireReconCompliance(category), (error: unknown) =>
          error instanceof CompliancePendingError && error instanceof FrontierPendingError &&
          error.code === "compliance-pending" && error.category === category && error.question === "Q05");
      }
      assert.deepEqual(reconCompliance("unrestricted"), { state: "allow", reason: "unrestricted-read" });
      assert.doesNotThrow(() => requireReconCompliance("unrestricted"));
    }
    process.env.BARK_FRONTIER_PROFILE = "test";
    for (const category of restricted) {
      assert.deepEqual(reconCompliance(category), { state: "allow", reason: "synthetic-test", synthetic: true });
      assert.doesNotThrow(() => requireReconCompliance(category));
    }
    assert.throws(() => requireReconCompliance("unknown" as ReconComplianceCategory), CompliancePendingError);
  } finally {
    if (saved === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = saved;
  }
});

test("Q05: unconfigured ordinary process cannot be inferred to be test", () => {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e",
    "import { reconCompliance } from " + JSON.stringify(new URL("../src/index.js", import.meta.url).href) +
    "; console.log(JSON.stringify(reconCompliance('publication')));"],
  { env: {}, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { state: "deny", reason: "compliance-pending", question: "Q05" });
});

test.todo("TODO(frontier: F14): Q05 approved scoped matrix and G10 independent review required for any non-test restricted operation");
