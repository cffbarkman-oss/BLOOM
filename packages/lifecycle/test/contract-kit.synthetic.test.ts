import assert from "node:assert/strict";
import { test } from "node:test";
import { FrontierPendingError } from "@bark/frontier";
import { GUARDS, reconcile } from "../src/index.js";
import type { GuardName } from "../src/index.js";
import { runContractKit } from "@bark/lifecycle/test-kit";
import type { ContractKitImplementation } from "@bark/lifecycle/test-kit";

test("F4 contract kit reports every scaffold case as frontier-pending", () => {
  const results = runContractKit({ reconcile, guards: GUARDS });
  assert.equal(results.length, 52);
  assert.equal(new Set(results.map(result => result.id)).size, results.length);
  for (const result of results) assert.equal(result.status, "frontier-pending", result.id);
});

function guardsWith(decision: ReturnType<ContractKitImplementation["guards"][GuardName]>): ContractKitImplementation["guards"] {
  return Object.fromEntries(Object.keys(GUARDS).map(name => [name, () => decision])) as
    unknown as ContractKitImplementation["guards"];
}

const wrong: ContractKitImplementation & { readonly synthetic: true } = {
  synthetic: true,
  reconcile(input) {
    return {
      ...input, verdict: "matched",
      difference: {
        status: "observed", value: 0n,
        evidence: { id: "synthetic-incorrect-difference", source: "synthetic", observedAt: "2026-01-01T00:00:00.000Z" },
      },
    };
  },
  guards: guardsWith({ allowed: true }),
};

test("F4 contract kit detects a fake that always matches and permits", () => {
  const results = runContractKit(wrong);
  for (const id of [
    "V05-large", "V08-expected-unknown", "V09-wrong-asset", "N08-unapproved-partial",
    "confirmed-publication-unfinalized", "unproven-graduation", "unproven-direct-pool",
    "unverified-departure", "unverified-terminal-failure", "funding-without-proof",
  ]) assert.equal(results.find(result => result.id === id)?.status, "fail", id);
  assert.equal(results.some(result => result.status === "frontier-pending"), false);
  // A passing scalar equal case is not a general acceptance result.
  assert.equal(results.find(result => result.id === "V01-zero")?.status, "pass");
  assert.equal(results.find(result => result.id === "complete-graduation-conjunction")?.status, "vector-needed");
});

test("F4 contract kit distinguishes a normal guard denial and uncovered case from pending", () => {
  const results = runContractKit({ ...wrong, guards: guardsWith({ allowed: false, reason: "missing proof" }) });
  assert.equal(results.find(result => result.id === "unproven-graduation")?.status, "pass");
  assert.equal(results.find(result => result.id === "complete-graduation-conjunction")?.status, "vector-needed");
  assert.equal(results.some(result => result.status === "frontier-pending"), false);
  assert.equal(results.find(result => result.id === "V03-negative")?.status, "fail");
});

test("F4 contract kit does not swallow ordinary errors or another frontier item's pending error", () => {
  for (const error of [new Error("pending-looking ordinary error"), new FrontierPendingError("F3", "synthetic")]) {
    const throwing = () => { throw error; };
    const results = runContractKit({
      reconcile: throwing, guards: { ...wrong.guards, observeGraduation: throwing },
    });
    assert.equal(results.find(result => result.id === "V01-zero")?.status, "fail");
    assert.equal(results.find(result => result.id === "unproven-graduation")?.status, "fail");
    assert.equal(results.find(result => result.id === "complete-graduation-conjunction")?.status, "fail");
  }
});

// CLAUDE-money-ledger-011: no empty todo test for the full positive proof. The kit runs
// against the F4 synthetic model in packages/frontier-reconcile/test/kits.synthetic.test.ts
// (52 cases: 32 pass, none fail or pending), and that run checks the 20 vector-needed cases
// against docs/frontier/F4-QUALIFICATION.json, which names each one's synthetic control and
// the evidence still required. Journal and store behaviour has direct tests in
// store-schedules.synthetic.test.ts and reference-model.synthetic.test.ts there. Provider
// (F6/F7) witnesses and the full matrix are the open finding R3-G4-001 in
// docs/audit/R3-FINDINGS.json.
