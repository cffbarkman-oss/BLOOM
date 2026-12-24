// Offline composition root for the public recon development subpaths.
// Usage: BARK_FRONTIER_PROFILE=test node scripts/frontier-curve-contract.synthetic.mjs <reserve policy> <suite>
// Exit status: 0 the suite's pins hold, 1 a conformance failure or a refused profile, 2 refused arguments.
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runContractKit } from "@bark/curve/test-kit";
import { runCurveProperties } from "@bark/curve/harness";
import { preferred, legacyAdapter } from "../packages/frontier-curve/dist/test/fixtures/f1.synthetic.js";
import { ConservativeIntegerPolicy, ExactRationalPolicy } from "../packages/frontier-curve/dist/src/policy.js";
import { rational } from "../packages/frontier-curve/dist/src/rational.js";

assert.equal(preferred.synthetic, true);
assert.equal(preferred.profile, "test");

/** The v1 adapter for one reserve policy, with the deductions that F1 admits declared. */
export function conformanceEngine(policy) {
  // Admissible F1 deductions, from the F1 allocation policy rather than from observed outputs:
  // idealOpening (packages/frontier-curve/src/policy.ts) refuses a sale at or below the net pool,
  // so a deduction d must keep saleInventory - d > netPoolTokens. The harness checks deductions
  // sampled up to this bound and requires F1 to refuse those sampled above it.
  return { ...legacyAdapter(policy), maxDeduction: q => q.saleInventory - q.netPoolTokens - 1n };
}

/** Both suites throw on the first broken pin. Otherwise they return a summary of what they checked. */
export function runKit(policy) {
  const results = runContractKit(legacyAdapter(policy));
  const failures = results.filter(r => r.status === "fail");
  assert.deepEqual(failures.map(r => [r.id,r.reason]), policy === ExactRationalPolicy ?
    ["calibration_a","fee_ceiling_boundary"].map(id => [id,"v1 cannot encode fractional seeds"]) : []);
  assert.ok(results.every(r => r.status !== "frontier-pending"));
  assert.equal(results.filter(r => r.status === "vector-needed").length,15);
  const count = status => results.filter(r => r.status === status).length;
  return count("pass") + " pass, " + count("fail") + " pinned v1 refusals, " + count("vector-needed") + " vector-needed";
}

export function runProperties(policy) {
  const seeds = [0, 1, 42, 20261203, 2147483647];
  const samples = process.env.BARK_LONG_PROPERTIES === "1" ? 2000 : 200;
  const p = preferred.params;
  const small = { ...p, saleInventory: 12n, maxSupply: 15n, netPoolTokens: 3n, grossPoolTokens: 3n,
    netQuoteTarget: 9n, openingPrice: rational(3n,16n), terminalPrice: rational(3n) };
  const engine = conformanceEngine(policy);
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
  return seeds.length * samples/100 + " seeded batches hold";
}

const policies = [ExactRationalPolicy, ConservativeIntegerPolicy];
const suites = [{ name: "kit", run: runKit }, { name: "properties", run: runProperties }];
const names = list => list.map(entry => entry.name).join("|");

/** Exactly one known policy, then one known suite. Nothing is defaulted, trimmed or ignored. */
export function selectRun(args) {
  if (args.length < 2) throw new Error("missing argument");
  if (args.length > 2) throw new Error("unexpected extra argument");
  const policy = policies.find(entry => entry.name === args[0]);
  if (!policy) throw new Error("unknown reserve policy");
  const suite = suites.find(entry => entry.name === args[1]);
  if (!suite) throw new Error("unknown conformance suite");
  return { policy, suite };
}

function main(args) {
  let selected;
  try {
    selected = selectRun(args);
  } catch (error) {
    // The refused value is not echoed: it is free text, and a terminal would interpret it.
    process.stderr.write("frontier curve contract refused: " + error.message + "\nusage: node " +
      "scripts/frontier-curve-contract.synthetic.mjs <" + names(policies) + "> <" + names(suites) + ">\n");
    process.exitCode = 2;
    return;
  }
  // A failed check throws and is left uncaught, so its report and exit status 1 stay as they were.
  const summary = selected.suite.run(selected.policy);
  process.stdout.write(selected.policy.name + " " + selected.suite.name + ": " + summary + "\n");
}

// Compare resolved paths. A plain comparison is false through a symlink, so the script would
// exit 0 and check nothing.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
