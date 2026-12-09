// CLAUDE-programs-001 (high): in the paired settlement fixture, the controller still
// accepts the unsigned opcode 1 (claim_fees). It spends the same `remaining` allowance as
// opcode 3 but leaves the units in the intake account, which only opcode 3 can forward and
// only for freshly collected units. Any account can therefore strand the fee lot and make
// sealed, earned claims unpayable.
//
// Run: node --test review-tests/programs/CLAUDE-programs-001.review.test.mjs
// On 74c3c9a5 the first test passed (the model matches the recorded validator trace) and
// the two property tests FAILED. With fix(review-programs-wallet) the paired build no
// longer compiles opcode 1, so all tests pass.
//
// The programs are C sources with no built JavaScript output, so this test drives their
// unmodified instruction processors through a host model (see host-model/host.c) instead
// of importing from packages/*/dist. It is not SBF or validator execution.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { scenario } from "./host-model.mjs";

test("host model reproduces the recorded F10 localnet trace (sanity)", () => {
  const recorded = JSON.parse(readFileSync(new URL("../../docs/frontier/F10-SETTLEMENT.localnet.json", import.meta.url), "utf8"));
  const code = stage => recorded.stages.find(s => s.stage === stage).err?.InstructionError[1].Custom ?? 0;
  const model = scenario("recorded-trace");
  assert.deepEqual(
    [model.admit, model.seal, model.doubleSeal, model.nonControllerDeposit, model.depositThree, model.overdraw,
      model.depositSeven, model.alteredClaim, model.payCreator, model.claimReplay],
    ["admit project", "seal F5 commitment", "double seal", "non-controller deposit", "deposit three",
      "overdraw with valid claim", "deposit seven", "altered claim", "pay creator", "claim replay"].map(code));
  const last = recorded.stages.at(-1).bank;
  assert.deepEqual(
    [model.bank.feeReserve, model.bank.intake, model.bank.vault, model.bank.destA, model.bank.position,
      model.bank.cursor, model.bank.available, model.bank.paid].map(String),
    [last.feeReserve, last.intakeUnits, last.vaultUnits, last.creatorUnits, last.protectedUnits,
      last.cursor, last.available, last.paid]);
});

test("an unsigned opcode-1 call cannot make the sealed creator claim unpayable", () => {
  // 10-unit fee lot, one sealed 6-unit creator claim, as in the recorded fixture.
  const run = scenario("strand-all");
  assert.deepEqual([run.admit, run.seal], [0, 0]);
  // The paired build refuses opcode 1 outright, so the allowance is still there to collect.
  assert.equal(run.outsiderClaimFees, 10, "paired controller accepted the unsigned opcode 1");
  // One unit, then an over-allowance request (refused, 11), then the remaining nine.
  assert.deepEqual([run.depositOne, run.depositTen, run.depositNine, run.payCreator], [0, 11, 0, 0]);
  assert.deepEqual([run.bank.intake, run.bank.remaining, run.bank.vault], [0, 0, 4]);
  assert.equal(run.bank.destA, 6,
    "creator received " + run.bank.destA + " of 6 units; outsider claim_fees returned " + run.outsiderClaimFees +
    ", later deposits returned " + run.depositOne + "/" + run.depositTen + "/" + run.depositNine + ", claim returned " + run.payCreator +
    ", intake holds " + run.bank.intake + " units with no instruction able to move them");
});

test("one stranded unit cannot leave a later sealed claim short", () => {
  // Two sealed claims (6 then 4) on the same 10-unit lot.
  const run = scenario("strand-one");
  assert.deepEqual([run.admit, run.seal, run.payA], [0, 0, 0]);
  assert.equal(run.outsiderClaimFees, 10, "paired controller accepted the unsigned opcode 1");
  assert.deepEqual([run.depositTen, run.payB, run.bank.intake, run.bank.vault, run.bank.remaining], [0, 0, 0, 0, 0]);
  assert.equal(run.bank.destB, 4,
    "second beneficiary received " + run.bank.destB + " of 4 units (claim returned " + run.payB + "); vault holds " +
    run.bank.vault + ", intake holds " + run.bank.intake + ", allowance left " + run.bank.remaining);
});

test("the standalone controller keeps opcode 1 and its allowance cap", () => {
  // Opcode 1 is removed from the paired build only. The A12b/A35 controller is unchanged.
  const run = scenario("surplus", "standalone");
  assert.deepEqual([run.admit, run.claimThree, run.bank.intake, run.bank.remaining], [0, 0, 3, 7]);
});
