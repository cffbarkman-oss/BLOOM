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
  /** CAIP-2 style chain identifiers this account can sign for, e.g. solana:devnet. */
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

/**
 * Optional Wallet Standard features Bark knows how to use. Ranking counts only these: a feature
 * string is self-declared, so a wallet cannot climb the list by advertising strings Bark ignores.
 */
const OPTIONAL_FEATURES: readonly string[] = [
  "solana:signMessage",
  "solana:signAndSendTransaction",
  "solana:signIn",
];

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
 *
 * The chain has no default: the caller always names it (devnet comes first, and mainnet is out of
 * scope until the outside audit). Without a named chain no account is usable.
 */
export function checkCompatibility(
  wallet: WalletCapabilities,
  chain: string,
  required: readonly string[] = REQUIRED_FEATURES,
): Compatibility {
  const named = typeof chain === "string" && chain.length > 0;
  const missing = required.filter((feature) => !wallet.features.includes(feature));
  const usableAccounts = named
    ? wallet.accounts.filter((account) => account.chains.includes(chain) && validAddress(account.address))
    : [];
  const warnings: string[] = [];

  if (!named) {
    warnings.push("no chain was named, so no account can be used");
  } else if (usableAccounts.length === 0) {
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
 * Ranks the compatible wallets for the user to choose from. It never chooses one itself.
 *
 * A wallet's name and feature list are self-declared, so neither is a reason to connect without
 * the user: a hostile extension can register the user's usual wallet name or list many features.
 * The result is the ordered list of compatible wallets (empty when none is compatible); the user
 * picks one, and that pick is the only selection.
 *
 * Order: the wallet the user chose last time, then the one with the most of Bark's known optional
 * features, then alphabetical for determinism (a list that changes between renders is a bug users
 * notice). The last choice is bound to the account address as well as the wallet name, and it moves
 * a wallet to the top only when exactly one compatible wallet has that name and a usable account at
 * that address; two wallets claiming the same name and address are ranked as if nothing was stored.
 */
export function selectWallet(
  wallets: WalletCapabilities[],
  chain: string,
  preferred?: { name: string; address: string },
): WalletCapabilities[] {
  const compatible = wallets
    .map((wallet) => ({ wallet, check: checkCompatibility(wallet, chain) }))
    .filter((candidate) => candidate.check.ok)
    .map((candidate) => ({
      wallet: candidate.wallet,
      optional: OPTIONAL_FEATURES.filter((feature) => candidate.wallet.features.includes(feature)).length,
      matches: preferred !== undefined
        && candidate.wallet.name === preferred.name
        && candidate.check.usableAccounts.some((account) => account.address === preferred.address),
    }));

  const preferredOnly = compatible.filter((candidate) => candidate.matches).length === 1;

  compatible.sort((a, b) => {
    if (preferredOnly && a.matches !== b.matches) return a.matches ? -1 : 1;
    if (b.optional !== a.optional) return b.optional - a.optional;
    return a.wallet.name.localeCompare(b.wallet.name);
  });

  return compatible.map((candidate) => candidate.wallet);
}
