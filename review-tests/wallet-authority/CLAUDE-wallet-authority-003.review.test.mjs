// CLAUDE-wallet-authority-003: @bark/embedded `assess` rejects only the literal string "custodial".
// A provider record whose custody, recovery or export status is missing or unrecognised passes the
// "Bark never holds a key" requirement, and `chooseProvider` can select it.
import test from "node:test";
import assert from "node:assert/strict";

const { assess, chooseProvider } = await import("../../packages/embedded/dist/src/index.js");

const base = { name: "Unknown", exportable: true, policyEngine: true, chains: ["solana:mainnet"], recovery: "passkey" };

test("a provider with no custody evidence is not acceptable", () => {
  for (const custody of [undefined, "unknown", "Custodial", "hosted"]) {
    const verdict = assess({ ...base, custody });
    assert.equal(verdict.ok, false, "custody " + JSON.stringify(custody) + " -> " + JSON.stringify(verdict));
  }
});

test("a provider with no recovery evidence is not acceptable", () => {
  const verdict = assess({ ...base, custody: "self", recovery: undefined });
  assert.equal(verdict.ok, false, JSON.stringify(verdict));
});

test("a truthy non-boolean export status is not proof of export", () => {
  const verdict = assess({ ...base, custody: "self", exportable: "unknown" });
  assert.equal(verdict.ok, false, JSON.stringify(verdict));
});

test("chooseProvider never prefers a provider of unknown custody over a self-custody one", () => {
  const self = { ...base, name: "Self", custody: "self" };
  const unknown = { ...base, name: "Unknown", custody: undefined };
  assert.equal(chooseProvider([unknown, self])?.name, "Self");
  assert.equal(chooseProvider([self, unknown])?.name, "Self");
});
