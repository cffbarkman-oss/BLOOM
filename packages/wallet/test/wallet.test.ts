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
const OTHER_ADDRESS = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
/** The chain is always explicit; devnet comes first. */
const CHAIN = "solana:devnet";

function wallet(overrides: Partial<WalletCapabilities> = {}): WalletCapabilities {
  return {
    name: "Phantom",
    features: [...REQUIRED_FEATURES, "solana:signMessage"],
    accounts: [{ address: ADDRESS, chains: [CHAIN] }],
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
    validateWallet(wallet({ accounts: [{ address: "nope", chains: [CHAIN] }] })).some(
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
  const check = checkCompatibility(wallet({ features: ["standard:connect", "standard:disconnect", "standard:events"] }), CHAIN);
  assert.equal(check.ok, false);
  assert.deepEqual(check.missing, ["solana:signTransaction"]);
});

test("a wallet with no account on the chain is incompatible even with every feature", () => {
  const check = checkCompatibility(
    wallet({ accounts: [{ address: ADDRESS, chains: ["ethereum:mainnet"] }] }),
    CHAIN,
  );
  assert.equal(check.ok, false);
  assert.equal(check.missing.length, 0);
  assert.ok(check.warnings.some((w) => w.includes("no account")));

  // CLAUDE-wallet-authority-012: there is no implicit mainnet. A mainnet account is not usable for
  // devnet, and without a named chain no account is usable at all.
  const mainnetOnly = wallet({ accounts: [{ address: ADDRESS, chains: ["solana:mainnet"] }] });
  assert.equal(checkCompatibility(mainnetOnly, CHAIN).ok, false);
  assert.ok(checkCompatibility(mainnetOnly, CHAIN).warnings.includes("wallet has no account on " + CHAIN));
  assert.equal(checkCompatibility(mainnetOnly, "solana:mainnet").ok, true);
  const withoutChain = checkCompatibility as unknown as (declared: WalletCapabilities) => ReturnType<typeof checkCompatibility>;
  for (const declared of [mainnetOnly, wallet()]) {
    const unnamed = withoutChain(declared);
    assert.equal(unnamed.ok, false);
    assert.deepEqual(unnamed.usableAccounts, []);
    assert.ok(unnamed.warnings.some((w) => w.includes("no chain was named")));
  }
  assert.equal(checkCompatibility(wallet({ accounts: [{ address: ADDRESS, chains: [""] }] }), "").ok, false);
  const unnamedSelection = selectWallet as unknown as (wallets: WalletCapabilities[]) => WalletCapabilities[];
  assert.deepEqual(unnamedSelection([mainnetOnly, wallet()]), []);
});

test("a wallet without message signing is compatible but flagged", () => {
  const withoutMessage = wallet({ features: [...REQUIRED_FEATURES] });
  const check = checkCompatibility(withoutMessage, CHAIN);
  assert.equal(check.ok, true);
  assert.ok(check.warnings.some((w) => w.includes("Sign-In With Solana")));
});

test("selection prefers the previously chosen wallet", () => {
  const a = wallet({ name: "Alpha" });
  const b = wallet({ name: "Beta" });
  const names = (ranked: WalletCapabilities[]) => ranked.map((w) => w.name);
  assert.deepEqual(names(selectWallet([a, b], CHAIN, { name: "Beta", address: ADDRESS })), ["Beta", "Alpha"]);

  // CLAUDE-wallet-authority-014: the stored choice is bound to the account address. The same name
  // on another address is not the user's wallet, so nothing is moved up.
  assert.deepEqual(names(selectWallet([a, b], CHAIN, { name: "Beta", address: OTHER_ADDRESS })), ["Alpha", "Beta"]);
  const elsewhere = wallet({ name: "Beta", accounts: [{ address: OTHER_ADDRESS, chains: [CHAIN] }] });
  const ranked = selectWallet([a, elsewhere, b], CHAIN, { name: "Beta", address: ADDRESS });
  assert.equal(ranked[0], b);
  assert.deepEqual(names(ranked), ["Beta", "Alpha", "Beta"]);
  // The address must be usable on the requested chain, not merely declared somewhere.
  const offChain = wallet({ name: "Beta", accounts: [{ address: ADDRESS, chains: ["solana:mainnet"] }, { address: OTHER_ADDRESS, chains: [CHAIN] }] });
  assert.deepEqual(names(selectWallet([a, offChain], CHAIN, { name: "Beta", address: ADDRESS })), ["Alpha", "Beta"]);
  // Two wallets claiming the same name and address make the stored choice ambiguous: neither is
  // moved up, and the user chooses from the plain ranking.
  const impostor = wallet({ name: "Beta", features: [...REQUIRED_FEATURES, "solana:signMessage", "solana:signIn"] });
  assert.deepEqual(
    selectWallet([a, b, impostor], CHAIN, { name: "Beta", address: ADDRESS }),
    selectWallet([a, b, impostor], CHAIN),
  );
});

test("selection falls back to the richest compatible wallet, then alphabetically", () => {
  const plain = wallet({ name: "Plain" });
  const rich = wallet({ name: "Rich", features: [...REQUIRED_FEATURES, "solana:signMessage", "solana:signAndSendTransaction"] });
  assert.equal(selectWallet([plain, rich], CHAIN)[0]?.name, "Rich");

  const left = wallet({ name: "Aaa" });
  const right = wallet({ name: "Bbb" });
  assert.equal(selectWallet([right, left], CHAIN)[0]?.name, "Aaa");

  // CLAUDE-wallet-authority-014: nothing is auto-selected. Every compatible wallet comes back, in
  // order, for the user to choose from, even when only one is compatible.
  assert.deepEqual(selectWallet([plain, rich, left], CHAIN), [rich, left, plain]);
  assert.deepEqual(selectWallet([plain], CHAIN), [plain]);
  // Only known optional features count, each once: arbitrary or repeated strings do not climb.
  const noisy = wallet({
    name: "Zebra",
    features: [...REQUIRED_FEATURES, "solana:signMessage", "solana:signMessage", "x:one", "x:two", "x:three", "standard:connect"],
  });
  assert.deepEqual(selectWallet([noisy, rich], CHAIN), [rich, noisy]);
  assert.deepEqual(selectWallet([noisy, plain], CHAIN), [plain, noisy]);
});

test("selection returns an empty list when nothing is compatible", () => {
  const incompatible = wallet({ features: ["standard:connect"] });
  // CLAUDE-wallet-authority-014: an empty list now, never a chosen wallet.
  assert.deepEqual(selectWallet([incompatible], CHAIN), []);
  assert.deepEqual(selectWallet([], CHAIN), []);
});

test("AUD-104 rejects addresses with insufficient decoded width", () => {
  const declaration = wallet({ accounts: [{ address: "2".repeat(32), chains: ["solana:devnet"] }] });
  assert.ok(validateWallet(declaration).some(error => error.code === "invalid-address"));
  assert.equal(checkCompatibility(declaration, "solana:devnet").ok, false);
});
