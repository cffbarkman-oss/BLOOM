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
  // Admissible F1 deductions, from the F1 allocation policy rather than from observed outputs:
  // idealOpening (packages/frontier-curve/src/policy.ts) refuses a sale at or below the net pool,
  // so a deduction d must keep saleInventory - d > netPoolTokens. The harness checks deductions
  // sampled up to this bound and requires F1 to refuse those sampled above it.
  const engine = { ...legacyAdapter(policy), maxDeduction: q => q.saleInventory - q.netPoolTokens - 1n };
  // The edge itself, explicitly: the bound leaves one sale unit above the net pool, and one
  // deduction past it is refused by the F1 allocation check.
  for (const params of [small, p]) {
    const bound = engine.maxDeduction(params);
    assert.equal(engine.recalibrateForDeductions(params,{ poolTokens: bound }).saleInventory, params.netPoolTokens + 1n);
    assert.throws(() => engine.recalibrateForDeductions(params,{ poolTokens: bound + 1n }),
      error => error instanceof RangeError && error.message === "infeasible allocation");
  }
  // V1 fixes numRuns at 100. Exercise distinct deterministic batches from each root seed. Every
  // batch must pass, and the harness fails any batch without a paid positive round trip. The
  // Configuration A parameters run as well wherever v1 can encode their opening seeds.
  for (const root of seeds) for (let batch = 0; batch < samples/100; batch++) {
    const seed = (root + batch*104729) | 0;
    runCurveProperties(engine,small,seed);
    if (policy === ConservativeIntegerPolicy) runCurveProperties(engine,p,seed);
  }
  // Exact Configuration A seeds are fractional, and a v1 CurveState cannot hold them: the
  // same refusal as the two exact-policy kit pins.
  if (policy === ExactRationalPolicy) assert.throws(() => runCurveProperties(engine,p,0),
    error => error instanceof RangeError && error.message === "v1 cannot encode fractional seeds");
} else throw new Error("unknown conformance suite");
