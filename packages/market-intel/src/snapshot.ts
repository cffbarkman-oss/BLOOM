import { assertHolderConservation, holderIdentityScope, type HolderBalance, type HolderIdentityScope } from "./holders.js";

/**
 * Adapters from RPC snapshots to the concentration model.
 *
 * getTokenLargestAccounts returns at most 20 accounts. That is a real limit,
 * not a bug to paper over: a report built from it is a *top-N* concentration
 * measurement, and callers must not present it as a full distribution.
 */

export interface LargestAccount {
  address: string;
  /** Base units, as returned by the RPC. */
  amount: bigint;
  /** Owner wallet, when the caller resolved it. */
  owner?: string;
}

export interface HolderSnapshot {
  balances: HolderBalance[];
  /** Whether balance keys identify owners, accounts, or both. */
  identity: HolderIdentityScope;
  /** Measured total before grouping, not the mint supply. */
  observedSupply: bigint;
  /** Null when the source did not provide the denominator. */
  totalSupply: bigint | null;
  /** How many accounts the snapshot actually covers. */
  coveredAccounts: number;
  /** True when the source was capped (for example the 20-account RPC cap). */
  truncated: boolean;
}

/**
 * Builds holder balances from largest-account rows.
 *
 * Ownership matters: several token accounts can belong to one wallet, and
 * concentration measured per *account* overstates distribution while
 * concentration measured per *owner* is what a trader cares about. When an
 * owner is known it is used as the balance key, so duplicates merge.
 */
export function toHolderBalances(accounts: LargestAccount[]): HolderBalance[] {
  assertHolderConservation(accounts.map(account => account.amount), null);
  const merged = new Map<string, HolderBalance>();
  const addresses = new Set<string>();
  for (const account of accounts) {
    if (typeof account.address !== "string" || account.address.trim() === "") throw new TypeError("missing token account identity");
    if (addresses.has(account.address)) throw new Error("duplicate token account in snapshot");
    addresses.add(account.address);
    if (account.owner !== undefined && (typeof account.owner !== "string" || account.owner.trim() === "")) {
      throw new TypeError("invalid token account owner identity");
    }
    if (account.amount <= 0n) {
      continue;
    }
    const identity = account.owner === undefined ? "token-account" : "owner";
    const owner = account.owner ?? account.address;
    const key = identity + ":" + owner;
    merged.set(key, { identity, owner, amount: (merged.get(key)?.amount ?? 0n) + account.amount });
  }
  const balances = [...merged.values()];
  return balances.sort((a, b) => (a.amount === b.amount ? 0 : a.amount > b.amount ? -1 : 1));
}

export function buildHolderSnapshot(
  accounts: LargestAccount[],
  options: { truncated?: boolean; totalSupply?: bigint | null } = {},
): HolderSnapshot {
  const balances = toHolderBalances(accounts);
  const totalSupply = options.totalSupply ?? null;
  return {
    balances,
    identity: holderIdentityScope(balances),
    observedSupply: assertHolderConservation(accounts.map(account => account.amount), totalSupply),
    totalSupply,
    coveredAccounts: accounts.length,
    truncated: options.truncated ?? accounts.length >= 20,
  };
}
