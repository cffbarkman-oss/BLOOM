// Offline composition root for the public recon development subpaths.
import assert from "node:assert/strict";
import { runContractKit } from "@bark/curve/test-kit";
import { runCurveProperties } from "@bark/curve/harness";
import { preferred, legacyAdapter } from "../packages/frontier-curve/dist/test/fixtures/f1.synthetic.js";
import { ConservativeIntegerPolicy, ExactRationalPolicy } from "../packages/frontier-curve/dist/src/policy.js";
import { rational } from "../packages/frontier-curve/dist/src/rational.js";

const [candidate, suite] = process.argv.slice(2);
const policy = [ExactRationalPolicy, ConservativeIntegerPolicy].find(entry => entry.name === candidate);
assert.ok(policy, "unknown reserve policy");
assert.equal(preferred.synthetic, true);
assert.equal(preferred.profile, "test");
if (suite === "kit") {
  const results = runContractKit(legacyAdapter(policy));
  const failures = results.filter(r => r.status === "fail");
  assert.deepEqual(failures.map(r => [r.id,r.reason]), policy === ExactRationalPolicy ?
    ["calibration_a","fee_ceiling_boundary"].map(id => [id,"v1 cannot encode fractional seeds"]) : []);
  assert.ok(results.every(r => r.status !== "frontier-pending"));
  assert.equal(results.filter(r => r.status === "vector-needed").length,15);
} else if (suite === "properties") {
  const seeds = [0, 1, 42, 20261203, 2147483647];
  const samples = process.env.BARK_LONG_PROPERTIES === "1" ? 2000 : 200;
  const p = preferred.params;
  const small = { ...p, saleInventory: 12n, maxSupply: 15n, netPoolTokens: 3n, grossPoolTokens: 3n,
    netQuoteTarget: 9n, openingPrice: rational(3n,16n), terminalPrice: rational(3n) };
  // V1 fixes numRuns at 100. Exercise distinct deterministic batches from each root seed.
  for (const root of seeds) for (let batch = 0; batch < samples/100; batch++) {
    const seed = (root + batch*104729) | 0;
    assert.throws(() => runCurveProperties(legacyAdapter(policy),small,seed), error => {
      return error instanceof Error && error.cause instanceof RangeError && error.cause.message === "infeasible allocation";
    });
  }
} else throw new Error("unknown conformance suite");
