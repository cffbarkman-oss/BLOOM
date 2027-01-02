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

interface OwnPositions {
  /** Ascending, whatever order the list gives its keys in. */
  positions: number[];
  /** False when a place in the list has no entry of its own. */
  complete: boolean;
}

/**
 * The places where a list says it holds an entry itself. No entry is read here; ownEntry does that.
 *
 * It goes through the keys and not the length, because a list can declare billions of holes.
 */
function ownPositions(list: readonly unknown[]): OwnPositions {
  const length = list.length;
  const positions = Object.getOwnPropertyNames(list)
    .map((key) => ({ key, position: Number(key) >>> 0 }))
    .filter(({ key, position }) => String(position) === key && position < length)
    .map(({ position }) => position)
    .sort((a, b) => a - b);
  return { positions, complete: positions.length === length };
}

/**
 * Reads one place in a list, or gives undefined when the list holds no entry there now.
 *
 * Ownership is asked again right before the read. An earlier getter can have removed the entry. The
 * list can also name a key it never held. An inherited entry would then answer instead.
 */
function ownEntry(list: readonly unknown[], position: number): unknown {
  return Object.hasOwn(list, position) ? list[position] : undefined;
}

/**
 * A copy of a list of strings, or an empty list for anything else. A string is refused because its
 * includes matches substrings. An object is refused because its includes can answer anything. One
 * hole refuses the list, as any other non-string does. The list's own iterator is never asked.
 */
function textList(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const { positions, complete } = ownPositions(value);
  if (!complete) return [];
  const items = Array.from(positions, (position) => ownEntry(value, position));
  return items.every((item): item is string => typeof item === "string") ? items : [];
}

/** The wallet's own account object, with its address and chain list as read once. */
interface ReadAccount {
  account: WalletAccount;
  address: string;
  /** Empty when the account declares no chains or its chain list cannot be read. */
  chains: readonly string[];
}

/** The chains one account declares. A chain list that throws declares nothing, like a malformed one. */
function chainsOf(account: Record<string, unknown>): readonly string[] {
  try { return textList(account["chains"]); } catch { return []; }
}

/**
 * Reads one account entry, or gives null when it is not an object with a text address, valid or not.
 *
 * An entry or address that throws is just as unreadable. The catch keeps that failure inside its own
 * account. Uncaught, it would take the accounts beside it along.
 */
function readAccount(list: readonly unknown[], position: number): ReadAccount | null {
  try {
    const entry = ownEntry(list, position);
    if (!isObject(entry)) return null;
    const address = entry["address"];
    if (typeof address !== "string") return null;
    return { account: entry as unknown as WalletAccount, address, chains: chainsOf(entry) };
  } catch {
    return null;
  }
}

/** The accounts in a list without the unreadable entries, in the list's order. */
function readableAccounts(value: unknown): ReadAccount[] {
  if (!Array.isArray(value)) return [];
  return ownPositions(value).positions
    .map((position) => readAccount(value, position))
    .filter((read): read is ReadAccount => read !== null);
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
 * invalid-address. So does each account entry that cannot be read. Holes in the list are reported
 * once, however many there are.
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
  const { positions, complete } = ownPositions(accounts);
  if (!complete) {
    errors.push({ code: "invalid-address", message: "accounts has a hole, so not every address can be read" });
  }
  for (const position of positions) {
    const read = readAccount(accounts, position);
    if (read === null) {
      errors.push({ code: "invalid-address", message: "account entry " + position + " has no readable address" });
      continue;
    }
    if (!validAddress(read.address)) {
      errors.push({ code: "invalid-address", message: "account " + read.address + " is not a valid address" });
    }
    if (read.chains.length === 0) {
      errors.push({ code: "account-without-chains", message: "account " + read.address + " declares no chains" });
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
  return readCompatibility(wallet, chain, required).check;
}

/** A compatibility check with the values it was decided on. */
interface CompatibilityReading {
  check: Compatibility;
  features: readonly string[];
  /** The addresses of check.usableAccounts, in the same order. */
  addresses: string[];
}

/**
 * Does the work of checkCompatibility and reads each field once. The ranking uses the values given
 * back here. A second read could answer differently, and nothing would have checked that answer.
 */
function readCompatibility(wallet: unknown, chain: string, required: readonly string[]): CompatibilityReading {
  const named = typeof chain === "string" && chain.length > 0;
  const declared = fieldsOf(wallet);
  const features = textList(declared.features);
  const missing = required.filter((feature) => !features.includes(feature));
  const usable = named
    ? readableAccounts(declared.accounts)
      .filter(({ address, chains }) => chains.includes(chain) && validAddress(address))
    : [];
  const warnings: string[] = [];

  if (!named) {
    warnings.push("no chain was named, so no account can be used");
  } else if (usable.length === 0) {
    warnings.push("wallet has no account on " + chain);
  }
  if (!features.includes("solana:signMessage")) {
    warnings.push("wallet cannot sign a message, so Sign-In With Solana is unavailable");
  }

  return {
    check: {
      ok: missing.length === 0 && usable.length > 0,
      missing,
      usableAccounts: usable.map((read) => read.account),
      warnings,
    },
    features,
    addresses: usable.map((read) => read.address),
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
 * inside the one wallet that caused it. Uncaught, it would take every other wallet off the list. One
 * unreadable account does not get this far: readAccount drops it and its siblings still count.
 */
function candidateFor(wallet: WalletCapabilities, chain: string): Candidate | null {
  try {
    if (!isObject(wallet)) return null;
    const name: unknown = wallet.name;
    if (typeof name !== "string") return null;
    const { check, features, addresses } = readCompatibility(wallet, chain, REQUIRED_FEATURES);
    if (!check.ok) return null;
    return {
      wallet,
      name,
      optional: OPTIONAL_FEATURES.filter((feature) => features.includes(feature)).length,
      addresses,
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
