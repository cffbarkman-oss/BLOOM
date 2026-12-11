// Test-profile composition only. The wave-3 test kit is a recon development subpath.
import assert from "node:assert/strict";
import { runContractKit } from "@bark/quote/test-kit";
import { isConsentValid } from "../packages/frontier-fees/dist/src/consent.js";
import { waterfall } from "../packages/frontier-fees/dist/src/waterfall.js";
import { sheet, fixture } from "../packages/frontier-fees/dist/test/fixtures.synthetic.js";
assert.deepEqual(fixture, { synthetic: true, profile: "test" });
const results = runContractKit({ isConsentValid,
  consumeConsent() { throw new Error("v1 has no atomic reservation request"); },
  computeWaterfall(request, observation) {
    const rows = { service:"unknown",creator:"unknown",restrictedSupport:"unknown",venueOrLp:"unknown",
      gas:"unknown",spreadOrImpact:"unknown",financing:"unknown",provider:"unknown",bridge:"unknown" };
    if (observation.status !== "observed") return rows;
    const id = observation.sheet.id;
    assert.ok(["synthetic-f3-sequential-68-12","synthetic-f3-common-60-3-5-12"].includes(id));
    for (const row of waterfall(request.requestedAmount.units,sheet(id.includes("sequential"))).rows)
      rows[row.category] = { amount: { asset: request.requestedAmount.asset, units: row.units }, exactUnits: row.exactUnits };
    return rows;
  } });
assert.equal(results.length,53);
assert.deepEqual(results.filter(r => r.status === "fail" || r.status === "frontier-pending"),[]);
assert.equal(results.filter(r => r.status === "pass").length,36);
