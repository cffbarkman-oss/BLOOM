// CLAUDE-wallet-authority-001: an ordinary process with BARK_FRONTIER_PROFILE unset is treated as
// the synthetic "test" profile by @bark/frontier-gates, so every `profile !== "test"` fence in the
// frontier packages is open by default. The recon side (packages/compliance/src/recon.ts) refuses to
// infer "test" outside the node:test runner; the frontier side does not.
//
// The child below is a plain `node` process: no BARK_* variables and no NODE_TEST_CONTEXT.
//
// On 74c3c9a5 both tests FAILED. With fix(review-programs-wallet) the profile module refuses
// to load when the variable is unset (OwnerDecisionPending), except in the offline node:test
// worker, so nothing behind the frontier gates is reachable in such a process.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const child = `
// A refused import is reported as such: the profile is then not "test" by any reading.
const profile = await import("./packages/frontier-gates/dist/src/profile.js")
  .then(module => module.profile, error => "refused:" + error.name);
const { reconCompliance } = await import("./packages/compliance/dist/src/index.js");
let outcome;
let s;
try {
  const { scenario } = await import("./packages/frontier-wallet/dist/test/scenario.synthetic.js");
  const { rehearse } = await import("./packages/frontier-wallet/dist/src/gate.js");
  s = scenario();
  await rehearse(s.host, s.store, s.unsigned);
  outcome = "dispatched:" + s.state.dispatches + " signs:" + s.state.signs;
} catch (error) {
  outcome = "refused:" + error.message;
} finally { s?.clean(); }
console.log(JSON.stringify({ profile, testContext: process.env.NODE_TEST_CONTEXT ?? null,
  recon: reconCompliance("listing").state, outcome }));
`;

function plainProcess(settings = {}) {
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", child], {
    cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, ...settings } });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").at(-1));
}

test("an unconfigured ordinary process is not inferred to be the frontier test profile", () => {
  const result = plainProcess();
  assert.equal(result.testContext, null, "the child must not be a node:test child");
  assert.equal(result.recon, "deny", "recon convention: an unconfigured process is denied");
  assert.notEqual(result.profile, "test", "frontier profile defaulted to test with the variable unset");
  assert.equal(result.profile, "refused:OwnerDecisionPending");
});

test("the F9 wallet rehearsal does not reach signing or dispatch in an unconfigured process", () => {
  const result = plainProcess();
  assert.match(result.outcome, /^refused:/, "rehearsal ran to completion: " + result.outcome);
});

test("the same process with an explicit test profile runs the synthetic rehearsal (control)", () => {
  const result = plainProcess({ BARK_FRONTIER_PROFILE: "test" });
  assert.equal(result.profile, "test");
  assert.equal(result.outcome, "dispatched:1 signs:1");
});

test("an explicit non-test profile is not widened by the change", () => {
  for (const selected of ["localnet", "devnet"]) {
    const result = plainProcess({ BARK_FRONTIER_PROFILE: selected });
    assert.equal(result.profile, selected);
    assert.match(result.outcome, /^refused:/);
  }
});
