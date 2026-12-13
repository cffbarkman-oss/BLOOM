import assert from "node:assert/strict";
import { test } from "node:test";
import {
  REQUIREMENTS,
  assess,
  chooseProvider,
  describeFit,
  type ProviderProfile,
} from "../src/providers.js";

/** The chain is always explicit; devnet comes first. */
const CHAIN = "solana:devnet";

function provider(overrides: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    name: "Turnkey",
    custody: "enclave",
    exportable: true,
    policyEngine: true,
    chains: [CHAIN],
    recovery: "passkey",
    ...overrides,
  };
}

/** A provider record as it might arrive from JSON: fields typed only by what was written. */
function untyped(fields: Record<string, unknown>): ProviderProfile {
  return { ...provider(), ...fields } as unknown as ProviderProfile;
}

test("a compliant provider passes", () => {
  const assessment = assess(provider(), CHAIN);
  assert.equal(assessment.ok, true);
  assert.deepEqual(assessment.failures, []);
  assert.deepEqual(assessment.warnings, []);
});

test("custody is a hard no", () => {
  const assessment = assess(provider({ custody: "custodial" }), CHAIN);
  assert.equal(assessment.ok, false);
  assert.deepEqual(assessment.failures, ["custodial"]);

  // CLAUDE-wallet-authority-003: custody is an allow-list, so missing or unrecognised custody is
  // rejected as unknown (not as custodial), and the score stays a finite number.
  for (const custody of [undefined, null, "unknown", "Custodial", "hosted", "toString", "__proto__", 3]) {
    const unknown = assess(untyped({ custody }), CHAIN);
    assert.equal(unknown.ok, false, "custody " + String(custody));
    assert.deepEqual(unknown.failures, ["unknown-custody"], "custody " + String(custody));
    assert.ok(Number.isFinite(unknown.score), "custody " + String(custody) + " score " + unknown.score);
  }
});

test("non-custodial without an exit is rejected", () => {
  const assessment = assess(provider({ exportable: false }), CHAIN);
  assert.equal(assessment.ok, false);
  assert.ok(assessment.failures.includes("not-exportable"));

  // CLAUDE-wallet-authority-003: only `exportable === true` is proof of export. A truthy or missing
  // value is unknown, reported apart from a known "no".
  for (const exportable of ["unknown", "true", 1, undefined, null]) {
    const unknown = assess(untyped({ exportable }), CHAIN);
    assert.equal(unknown.ok, false, "exportable " + String(exportable));
    assert.deepEqual(unknown.failures, ["unknown-export"], "exportable " + String(exportable));
    assert.ok(Number.isFinite(unknown.score));
  }
});

test("no Solana support is rejected", () => {
  const assessment = assess(provider({ chains: ["ethereum:mainnet"] }), CHAIN);
  assert.equal(assessment.ok, false);
  assert.ok(assessment.failures.includes("no-solana"));

  // CLAUDE-wallet-authority-012: there is no implicit mainnet. The required chain is the caller's,
  // so mainnet support does not satisfy a devnet requirement, and a missing chain satisfies nothing.
  const mainnetOnly = provider({ chains: ["solana:mainnet"] });
  assert.deepEqual(assess(mainnetOnly, CHAIN).failures, ["no-solana"]);
  assert.equal(assess(mainnetOnly, "solana:mainnet").ok, true);
  const withoutChain = assess as unknown as (profile: ProviderProfile) => ReturnType<typeof assess>;
  assert.deepEqual(withoutChain(provider({ chains: ["solana:mainnet", CHAIN] })).failures, ["no-solana"]);
  for (const chain of ["", "solana:", "ethereum:mainnet"]) {
    assert.deepEqual(assess(provider({ chains: [chain] }), chain).failures, ["no-solana"], "chain " + chain);
  }
  // A chain list that is not a list is not support, even when its text contains the chain.
  assert.deepEqual(assess(untyped({ chains: CHAIN }), CHAIN).failures, ["no-solana"]);
});

test("no recovery path is rejected", () => {
  const assessment = assess(provider({ recovery: "none" }), CHAIN);
  assert.equal(assessment.ok, false);
  assert.ok(assessment.failures.includes("no-recovery"));

  // CLAUDE-wallet-authority-003: recovery is an allow-list too.
  for (const recovery of [undefined, null, "sms", "Passkey", "constructor"]) {
    const unknown = assess(untyped({ recovery }), CHAIN);
    assert.equal(unknown.ok, false, "recovery " + String(recovery));
    assert.deepEqual(unknown.failures, ["unknown-recovery"], "recovery " + String(recovery));
  }
});

test("a missing policy engine is a warning, not a failure", () => {
  const assessment = assess(provider({ policyEngine: false }), CHAIN);
  assert.equal(assessment.ok, true);
  assert.ok(assessment.warnings.some((w) => w.includes("policy engine")));

  // CLAUDE-wallet-authority-003: a known "no" is a warning; an unknown answer is a failure.
  for (const policyEngine of [undefined, null, "yes", 1]) {
    const unknown = assess(untyped({ policyEngine }), CHAIN);
    assert.equal(unknown.ok, false, "policyEngine " + String(policyEngine));
    assert.deepEqual(unknown.failures, ["unknown-policy-engine"], "policyEngine " + String(policyEngine));
    assert.ok(Number.isFinite(unknown.score));
  }
});

test("email recovery is allowed but flagged", () => {
  const assessment = assess(provider({ recovery: "email" }), CHAIN);
  assert.equal(assessment.ok, true);
  assert.ok(assessment.warnings.some((w) => w.includes("mailbox")));
});

test("selection prefers stronger custody, then policy, then name", () => {
  const enclave = provider({ name: "Alpha", custody: "enclave" });
  const self = provider({ name: "Zeta", custody: "self" });
  assert.equal(chooseProvider([enclave, self], CHAIN)?.name, "Zeta");

  const tieA = provider({ name: "Aaa", custody: "enclave" });
  const tieB = provider({ name: "Bbb", custody: "enclave" });
  assert.equal(chooseProvider([tieB, tieA], CHAIN)?.name, "Aaa");

  // CLAUDE-wallet-authority-003: a provider of unknown custody is never chosen, in either order.
  const selfCustody = provider({ name: "Self", custody: "self" });
  for (const custody of [undefined, "unknown"]) {
    const unknown = untyped({ name: "Unknown", custody });
    assert.equal(chooseProvider([unknown, selfCustody], CHAIN)?.name, "Self");
    assert.equal(chooseProvider([selfCustody, unknown], CHAIN)?.name, "Self");
  }
});

test("selection returns null when nothing qualifies", () => {
  assert.equal(chooseProvider([provider({ custody: "custodial" })], CHAIN), null);
  assert.equal(chooseProvider([], CHAIN), null);
  // CLAUDE-wallet-authority-003 and -012: unknown custody alone, or a chain nobody supports.
  assert.equal(chooseProvider([untyped({ custody: undefined })], CHAIN), null);
  assert.equal(chooseProvider([provider({ chains: ["solana:mainnet"] })], CHAIN), null);
});

test("the decision record is a sentence, not a score", () => {
  assert.match(describeFit(provider(), CHAIN), /acceptable \(enclave/);
  assert.equal(describeFit(provider(), CHAIN), "Turnkey: acceptable (enclave, score 27)");
  assert.match(describeFit(provider({ custody: "custodial" }), CHAIN), /rejected \(custodial\)/);
  assert.match(describeFit(untyped({ custody: "hosted" }), CHAIN), /rejected \(unknown-custody\)/);
  assert.match(describeFit(provider(), "solana:mainnet"), /rejected \(no-solana\)/);
});

test("requirements are the ones enforced", () => {
  assert.equal(REQUIREMENTS.allowCustodial, false);
  assert.equal(REQUIREMENTS.requireExport, true);
  assert.equal(REQUIREMENTS.requireSolana, true);
});
