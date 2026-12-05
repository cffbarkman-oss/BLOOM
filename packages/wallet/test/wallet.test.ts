import assert from "node:assert/strict";
import { test } from "node:test";
import {
  REQUIRED_FEATURES,
  checkCompatibility,
  selectWallet,
  validateWallet,
  type WalletCapabilities,
} from "../src/standard.js";

const ADDRESS = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";

function wallet(overrides: Partial<WalletCapabilities> = {}): WalletCapabilities {
  return {
    name: "Phantom",
    features: [...REQUIRED_FEATURES, "solana:signMessage"],
    accounts: [{ address: ADDRESS, chains: ["solana:mainnet"] }],
    ...overrides,
  };
}

test("a complete wallet validates", () => {
  assert.deepEqual(validateWallet(wallet()), []);
});

test("validation names missing name, features and bad addresses", () => {
  assert.equal(validateWallet(wallet({ name: " " }))[0]?.code, "no-name");
  assert.equal(validateWallet(wallet({ features: [] }))[0]?.code, "no-features");
  assert.ok(
    validateWallet(wallet({ accounts: [{ address: "nope", chains: ["solana:mainnet"] }] })).some(
      (e) => e.code === "invalid-address",
    ),
  );
  assert.ok(
    validateWallet(wallet({ accounts: [{ address: ADDRESS, chains: [] }] })).some(
      (e) => e.code === "account-without-chains",
    ),
  );
});

test("a wallet missing a required feature is incompatible and says which", () => {
  const check = checkCompatibility(wallet({ features: ["standard:connect", "standard:disconnect", "standard:events"] }));
  assert.equal(check.ok, false);
  assert.deepEqual(check.missing, ["solana:signTransaction"]);
});

test("a wallet with no account on the chain is incompatible even with every feature", () => {
  const check = checkCompatibility(
    wallet({ accounts: [{ address: ADDRESS, chains: ["ethereum:mainnet"] }] }),
  );
  assert.equal(check.ok, false);
  assert.equal(check.missing.length, 0);
  assert.ok(check.warnings.some((w) => w.includes("no account")));
});

test("a wallet without message signing is compatible but flagged", () => {
  const withoutMessage = wallet({ features: [...REQUIRED_FEATURES] });
  const check = checkCompatibility(withoutMessage);
  assert.equal(check.ok, true);
  assert.ok(check.warnings.some((w) => w.includes("Sign-In With Solana")));
});

test("selection prefers the previously chosen wallet", () => {
  const a = wallet({ name: "Alpha" });
  const b = wallet({ name: "Beta" });
  assert.equal(selectWallet([a, b], "Beta")?.name, "Beta");
});

test("selection falls back to the richest compatible wallet, then alphabetically", () => {
  const plain = wallet({ name: "Plain" });
  const rich = wallet({ name: "Rich", features: [...REQUIRED_FEATURES, "solana:signMessage", "solana:signAndSendTransaction"] });
  assert.equal(selectWallet([plain, rich])?.name, "Rich");

  const left = wallet({ name: "Aaa" });
  const right = wallet({ name: "Bbb" });
  assert.equal(selectWallet([right, left])?.name, "Aaa");
});

test("selection returns null when nothing is compatible", () => {
  const incompatible = wallet({ features: ["standard:connect"] });
  assert.equal(selectWallet([incompatible]), null);
  assert.equal(selectWallet([]), null);
});

test("AUD-104 rejects addresses with insufficient decoded width", () => {
  const declaration = wallet({ accounts: [{ address: "2".repeat(32), chains: ["solana:devnet"] }] });
  assert.ok(validateWallet(declaration).some(error => error.code === "invalid-address"));
  assert.equal(checkCompatibility(declaration, "solana:devnet").ok, false);
});
