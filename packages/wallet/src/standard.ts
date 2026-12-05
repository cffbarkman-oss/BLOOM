import { PublicKey } from "@bark/solana";

/**
 * Wallet Standard capability checks.
 *
 * The alternative to a capability contract is an adapter per wallet, and an adapter per wallet is
 * how a product ends up supporting four wallets and refusing the fifth. The Standard describes what
 * a wallet can do; Bark declares what it needs and connects to anything that satisfies it.
 *
 * This module is deliberately about *declarations*, not connections: it validates what a wallet
 * says about itself and chooses among candidates, so the decision is testable without a browser
 * extension.
 */

export interface WalletAccount {
  address: string;
  /** CAIP-2 style chain identifiers this account can sign for, e.g. solana:mainnet. */
  chains: string[];
}

export interface WalletCapabilities {
  name: string;
  /** Features the wallet advertises, e.g. standard:connect, solana:signTransaction. */
  features: string[];
  accounts: WalletAccount[];
}

export type WalletErrorCode =
  | "no-name"
  | "no-features"
  | "invalid-address"
  | "account-without-chains";

export interface WalletError {
  code: WalletErrorCode;
  message: string;
}

function validAddress(value: string): boolean {
  if (value.length < 32 || value.length > 44) return false;
  try { new PublicKey(value); return true; } catch { return false; }
}

/** What Bark requires to complete a trade: connect, listen, and sign a transaction. */
export const REQUIRED_FEATURES = [
  "standard:connect",
  "standard:disconnect",
  "standard:events",
  "solana:signTransaction",
] as const;

export function validateWallet(wallet: WalletCapabilities): WalletError[] {
  const errors: WalletError[] = [];
  if (wallet.name.trim().length === 0) {
    errors.push({ code: "no-name", message: "a wallet must be named for the user to choose it" });
  }
  if (wallet.features.length === 0) {
    errors.push({ code: "no-features", message: "a wallet that advertises nothing cannot be used" });
  }
  for (const account of wallet.accounts) {
    if (!validAddress(account.address)) {
      errors.push({ code: "invalid-address", message: "account " + account.address + " is not a valid address" });
    }
    if (account.chains.length === 0) {
      errors.push({ code: "account-without-chains", message: "account " + account.address + " declares no chains" });
    }
  }
  return errors;
}

export interface Compatibility {
  ok: boolean;
  /** Required features the wallet does not advertise. */
  missing: string[];
  /** Accounts that can actually sign for the requested chain. */
  usableAccounts: WalletAccount[];
  warnings: string[];
}

/**
 * Checks a wallet against Bark's requirements for one chain.
 *
 * A wallet can advertise a feature and still have no account on the chain Bark needs, so both are
 * checked: capability without an account is not compatibility.
 */
export function checkCompatibility(
  wallet: WalletCapabilities,
  chain = "solana:mainnet",
  required: readonly string[] = REQUIRED_FEATURES,
): Compatibility {
  const missing = required.filter((feature) => !wallet.features.includes(feature));
  const usableAccounts = wallet.accounts.filter((account) => account.chains.includes(chain) && validAddress(account.address));
  const warnings: string[] = [];

  if (usableAccounts.length === 0) {
    warnings.push("wallet has no account on " + chain);
  }
  if (!wallet.features.includes("solana:signMessage")) {
    warnings.push("wallet cannot sign a message, so Sign-In With Solana is unavailable");
  }

  return {
    ok: missing.length === 0 && usableAccounts.length > 0,
    missing,
    usableAccounts,
    warnings,
  };
}

/**
 * Chooses among candidate wallets.
 *
 * Preference order is deliberate: the wallet the user chose last time, then the one with the most
 * of Bark's optional features, then alphabetical for determinism. A selection that changes between
 * renders is a bug users notice.
 */
export function selectWallet(
  wallets: WalletCapabilities[],
  preferred?: string,
  chain = "solana:mainnet",
): WalletCapabilities | null {
  const compatible = wallets
    .map((wallet) => ({ wallet, check: checkCompatibility(wallet, chain) }))
    .filter((entry) => entry.check.ok);

  if (compatible.length === 0) return null;

  if (preferred !== undefined) {
    const match = compatible.find((entry) => entry.wallet.name === preferred);
    if (match !== undefined) return match.wallet;
  }

  compatible.sort((a, b) => {
    const optionalA = a.wallet.features.filter((f) => !REQUIRED_FEATURES.includes(f as never)).length;
    const optionalB = b.wallet.features.filter((f) => !REQUIRED_FEATURES.includes(f as never)).length;
    if (optionalB !== optionalA) return optionalB - optionalA;
    return a.wallet.name.localeCompare(b.wallet.name);
  });

  return compatible[0]!.wallet;
}
