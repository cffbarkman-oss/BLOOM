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
 *
 * A declaration comes from an extension, so its TypeScript type is a claim and not a fact. Lists and
 * accounts are read only through the helpers below. A malformed field counts as declaring nothing.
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

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The fields of a wallet as they really arrive: each can be missing or hold anything. */
function fieldsOf(wallet: unknown): { [Field in keyof WalletCapabilities]?: unknown } {
  return isObject(wallet) ? wallet : {};
}

/**
 * A copy of a list of strings, or an empty list for anything else. A string is refused because its
 * includes matches substrings. An object is refused because its includes can answer anything.
 * Array.from turns a hole into undefined, so one hole refuses the list as any other non-string does.
 */
function textList(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const items: unknown[] = Array.from(value);
  return items.every((item): item is string => typeof item === "string") ? items : [];
}

/** Whether an entry can be judged at all: an object with a text address, valid or not. */
function isReadableAccount(entry: unknown): entry is WalletAccount {
  return isObject(entry) && typeof entry["address"] === "string";
}

/** The wallet's own account objects without the unreadable entries. Their chains still need textList. */
function readableAccounts(value: unknown): WalletAccount[] {
  return Array.isArray(value) ? Array.from<unknown>(value).filter(isReadableAccount) : [];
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

/**
 * Lists every fault in what a wallet says about itself, in field order. The list is empty when
 * there is none.
 *
 * A malformed field gives the same code as an empty one. Accounts that are not a list give
 * invalid-address. So does each account entry that cannot be read.
 */
export function validateWallet(wallet: WalletCapabilities): WalletError[] {
  const errors: WalletError[] = [];
  const { name, features, accounts } = fieldsOf(wallet);
  if (typeof name !== "string" || name.trim().length === 0) {
    errors.push({ code: "no-name", message: "a wallet must be named for the user to choose it" });
  }
  if (textList(features).length === 0) {
    errors.push({ code: "no-features", message: "a wallet that advertises nothing cannot be used" });
  }
  if (!Array.isArray(accounts)) {
    errors.push({ code: "invalid-address", message: "accounts is not a list, so no address can be read" });
    return errors;
  }
  for (const [position, account] of Array.from<unknown>(accounts).entries()) {
    if (!isReadableAccount(account)) {
      errors.push({ code: "invalid-address", message: "account entry " + position + " has no readable address" });
      continue;
    }
    if (!validAddress(account.address)) {
      errors.push({ code: "invalid-address", message: "account " + account.address + " is not a valid address" });
    }
    if (textList(account.chains).length === 0) {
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
 * checked: capability without an account is not compatibility. A malformed feature list advertises
 * nothing, and an unreadable account entry or chain list cannot sign for any chain.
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
  const declared = fieldsOf(wallet);
  const features = textList(declared.features);
  const missing = required.filter((feature) => !features.includes(feature));
  const usableAccounts = named
    ? readableAccounts(declared.accounts)
      .filter((account) => textList(account.chains).includes(chain) && validAddress(account.address))
    : [];
  const warnings: string[] = [];

  if (!named) {
    warnings.push("no chain was named, so no account can be used");
  } else if (usableAccounts.length === 0) {
    warnings.push("wallet has no account on " + chain);
  }
  if (!features.includes("solana:signMessage")) {
    warnings.push("wallet cannot sign a message, so Sign-In With Solana is unavailable");
  }

  return {
    ok: missing.length === 0 && usableAccounts.length > 0,
    missing,
    usableAccounts,
    warnings,
  };
}

/** What the ranking needs from one compatible wallet. The wallet itself is the caller's own object. */
interface Candidate {
  wallet: WalletCapabilities;
  name: string;
  /** How many of Bark's known optional features it lists. */
  optional: number;
  /** The addresses that can sign on the requested chain. */
  addresses: string[];
}

/**
 * Reads one wallet for the ranking, or gives null when it is not an object with a text name, is not
 * compatible or cannot be read.
 *
 * A field can be a getter that throws, or the wallet a revoked proxy. The catch keeps such a failure
 * inside the one wallet that caused it. Uncaught, it would take every other wallet off the list.
 */
function candidateFor(wallet: WalletCapabilities, chain: string): Candidate | null {
  try {
    if (!isObject(wallet)) return null;
    const name: unknown = wallet.name;
    if (typeof name !== "string") return null;
    const check = checkCompatibility(wallet, chain);
    if (!check.ok) return null;
    const features = textList(wallet.features);
    return {
      wallet,
      name,
      optional: OPTIONAL_FEATURES.filter((feature) => features.includes(feature)).length,
      addresses: check.usableAccounts.map((account) => account.address),
    };
  } catch {
    return null;
  }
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
 *
 * A malformed or unreadable descriptor is left out. It can neither hide nor outrank another wallet,
 * nor contest the last choice. The result holds the caller's own wallet objects, unchanged.
 */
export function selectWallet(
  wallets: WalletCapabilities[],
  chain: string,
  preferred?: { name: string; address: string },
): WalletCapabilities[] {
  const compatible = wallets
    .map((wallet) => candidateFor(wallet, chain))
    .filter((candidate): candidate is Candidate => candidate !== null)
    .map((candidate) => ({
      ...candidate,
      matches: preferred !== undefined
        && candidate.name === preferred.name
        && candidate.addresses.includes(preferred.address),
    }));

  const preferredOnly = compatible.filter((candidate) => candidate.matches).length === 1;

  compatible.sort((a, b) => {
    if (preferredOnly && a.matches !== b.matches) return a.matches ? -1 : 1;
    if (b.optional !== a.optional) return b.optional - a.optional;
    return a.name.localeCompare(b.name);
  });

  return compatible.map((candidate) => candidate.wallet);
}
