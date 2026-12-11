import assert from "node:assert/strict";
import { test } from "node:test";
import {
  REQUIREMENTS,
  assess,
  chooseProvider,
  describeFit,
  type ProviderProfile,
} from "../src/providers.js";

function provider(overrides: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    name: "Turnkey",
    custody: "enclave",
    exportable: true,
    policyEngine: true,
    chains: ["solana:mainnet"],
    recovery: "passkey",
    ...overrides,
  };
}

test("a compliant provider passes", () => {
  const assessment = assess(provider());
  assert.equal(assessment.ok, true);
  assert.deepEqual(assessment.failures, []);
  assert.deepEqual(assessment.warnings, []);
});

test("custody is a hard no", () => {
  const assessment = assess(provider({ custody: "custodial" }));
  assert.equal(assessment.ok, false);
  assert.deepEqual(assessment.failures, ["custodial"]);
});

test("non-custodial without an exit is rejected", () => {
  const assessment = assess(provider({ exportable: false }));
  assert.equal(assessment.ok, false);
  assert.ok(assessment.failures.includes("not-exportable"));
});

test("no Solana support is rejected", () => {
  const assessment = assess(provider({ chains: ["ethereum:mainnet"] }));
  assert.equal(assessment.ok, false);
  assert.ok(assessment.failures.includes("no-solana"));
});

test("no recovery path is rejected", () => {
  const assessment = assess(provider({ recovery: "none" }));
  assert.equal(assessment.ok, false);
  assert.ok(assessment.failures.includes("no-recovery"));
});

test("a missing policy engine is a warning, not a failure", () => {
  const assessment = assess(provider({ policyEngine: false }));
  assert.equal(assessment.ok, true);
  assert.ok(assessment.warnings.some((w) => w.includes("policy engine")));
});

test("email recovery is allowed but flagged", () => {
  const assessment = assess(provider({ recovery: "email" }));
  assert.equal(assessment.ok, true);
  assert.ok(assessment.warnings.some((w) => w.includes("mailbox")));
});

test("selection prefers stronger custody, then policy, then name", () => {
  const enclave = provider({ name: "Alpha", custody: "enclave" });
  const self = provider({ name: "Zeta", custody: "self" });
  assert.equal(chooseProvider([enclave, self])?.name, "Zeta");

  const tieA = provider({ name: "Aaa", custody: "enclave" });
  const tieB = provider({ name: "Bbb", custody: "enclave" });
  assert.equal(chooseProvider([tieB, tieA])?.name, "Aaa");
});

test("selection returns null when nothing qualifies", () => {
  assert.equal(chooseProvider([provider({ custody: "custodial" })]), null);
  assert.equal(chooseProvider([]), null);
});

test("the decision record is a sentence, not a score", () => {
  assert.match(describeFit(provider()), /acceptable \(enclave/);
  assert.match(describeFit(provider({ custody: "custodial" })), /rejected \(custodial\)/);
});

test("requirements are the ones enforced", () => {
  assert.equal(REQUIREMENTS.allowCustodial, false);
  assert.equal(REQUIREMENTS.requireExport, true);
  assert.equal(REQUIREMENTS.requireSolana, true);
});
