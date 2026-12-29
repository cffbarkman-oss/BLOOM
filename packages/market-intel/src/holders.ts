/**
 * Holder concentration.
 *
 * Every metric here is computed from balances, never from a provider's
 * pre-computed "score". That matters for Bark: the terminal can show the same
 * distribution to a user that the risk model reasoned over.
 */

import { giniOfAscending, shareRatio, sortedConcentration } from "./concentration-report.js";

export type HolderIdentity = "owner" | "token-account";
export type HolderIdentityScope = HolderIdentity | "mixed" | "unknown";

export interface HolderBalance {
  /** Legacy field name: when identity is token-account this is the account, not its owner. */
  owner: string;
  amount: bigint;
  /** Direct owner-balance inputs default to owner; account adapters must supply identity. */
  identity?: HolderIdentity;
}

/** Parse exact, canonical nonnegative base units. Unsafe JSON numbers are rejected. */
export function parseHolderAmount(value: unknown): bigint {
  if (typeof value === "string" && value === value.trim() && /^(0|[1-9][0-9]*)$/.test(value)) return BigInt(value);
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0)) return BigInt(value);
  throw new TypeError("expected a nonnegative decimal integer string or a safe integer");
}

/** Validate every source row before merging, filtering or deriving shares. Null means unknown supply. */
export function assertHolderConservation(amounts: Iterable<bigint>, totalSupply: bigint | null): bigint {
  if (totalSupply !== null && (typeof totalSupply !== "bigint" || totalSupply < 0n)) {
    throw new RangeError("total supply must be nonnegative bigint units");
  }
  let observed = 0n;
  for (const amount of amounts) {
    if (typeof amount !== "bigint" || amount < 0n) throw new RangeError("holder amounts must be nonnegative bigint units");
    observed += amount;
  }
  if (totalSupply !== null && observed > totalSupply) throw new RangeError("holder balances exceed total supply");
  return observed;
}

export function holderIdentityScope(holders: readonly HolderBalance[]): HolderIdentityScope {
  const identities = new Set(holders.map(holder => holder.identity ?? "owner"));
  return identities.size === 0 ? "unknown" : identities.size > 1 ? "mixed" : [...identities][0]!;
}

export interface ConcentrationOptions {
  /** Owners excluded from concentration math (pools, burn addresses, the curve). */
  exclude?: string[];
  /** Requested percentile cuts, in percent of supply. Default [1, 5, 10, 20]. */
  topCuts?: number[];
  /**
   * Inclusive minimum share of supply, within [0, 1]. The number's shortest
   * decimal representation is interpreted exactly. Default 0.01 (1%);
   * zero counts every positive-balance holder.
   */
  whaleShare?: number;
}

export interface HolderShare {
  /** Legacy field name: use identity to distinguish owner and token-account keys. */
  owner: string;
  identity: HolderIdentity;
  amount: bigint;
  /** Fraction of circulating supply in [0, 1]. */
  share: number;
}

export interface ConcentrationReport {
  /** The distribution is not a wallet distribution when measured per account or mixed. */
  identity: HolderIdentityScope;
  holderCount: number;
  /** Exact observed balances before exclusions. */
  snapshotSupply: bigint;
  /** Supply actually observed across holders (excluded owners removed). */
  observedSupply: bigint;
  /** Supply used as the denominator. */
  totalSupply: bigint;
  top: HolderShare[];
  /** Share of supply held by the top N holders, keyed by N. */
  topShares: Record<string, number>;
  /** Herfindahl-Hirschman index over holder shares, in [0, 1]. */
  hhi: number;
  /** 1 / hhi: how many equal-sized holders the distribution behaves like. */
  effectiveHolders: number;
  /** Gini coefficient over holder shares, in [0, 1]. */
  gini: number;
  /** Smallest integer balance meeting the inclusive share threshold. */
  whaleThreshold: bigint;
  whaleCount: number;
}

/**
 * Gini coefficient over positive balances.
 *
 * Non-positive values are ignored. analyseConcentration first rejects negative
 * balances, then ignores zero-balance accounts rather than diluting the distribution.
 */

export function giniCoefficient(values: number[]): number {
  return giniOfAscending(values.filter((value) => value > 0).sort((a, b) => a - b));
}

/** Herfindahl-Hirschman index over shares that sum to ~1. */
export function herfindahlIndex(shares: number[]): number {
  let sum = 0;
  for (const share of shares) {
    sum += share * share;
  }
  return sum;
}

function mergeBalances(holders: HolderBalance[]): HolderBalance[] {
  const merged = new Map<string, HolderBalance>();
  for (const holder of holders) {
    const identity = holder.identity ?? "owner";
    if (identity !== "owner" && identity !== "token-account") throw new TypeError("invalid holder identity");
    if (typeof holder.owner !== "string" || holder.owner.trim() === "") throw new TypeError("missing holder identity");
    const key = identity + ":" + holder.owner;
    const current = merged.get(key);
    if (identity === "token-account" && current !== undefined) throw new Error("duplicate token account in holder balances");
    merged.set(key, { owner: holder.owner, identity, amount: (current?.amount ?? 0n) + holder.amount });
  }
  return [...merged.values()];
}

/**
 * Produces a concentration report.
 *
 * Excluded owners (liquidity pools, the bonding curve account, burn addresses)
 * must be supplied by the caller: only it knows which accounts on a given mint
 * are infrastructure rather than people.
 * A known totalSupply must cover all observed balances, including excluded owners.
 * Unknown and zero denominators cannot produce supply-relative concentration.
 */
export function analyseConcentration(
  holders: HolderBalance[],
  totalSupply: bigint | null,
  options: ConcentrationOptions = {},
): ConcentrationReport {
  const exclude = new Set(options.exclude ?? []);
  // An invalid share is refused before any fault in the balances.
  shareRatio(options.whaleShare ?? 0.01);

  const snapshotSupply = assertHolderConservation(holders.map(holder => holder.amount), totalSupply);
  if (totalSupply === null) throw new RangeError("total supply unavailable");
  if (totalSupply === 0n) throw new RangeError("total supply is zero; concentration unavailable");
  const entries = mergeBalances(holders).filter(({ owner, amount }) => amount > 0n && !exclude.has(owner));
  entries.sort((a, b) => (a.amount === b.amount ? 0 : a.amount > b.amount ? -1 : 1));

  // Conservation covers the excluded owners as well, so the snapshot supply keeps their balances.
  return { ...sortedConcentration(entries, totalSupply, options), snapshotSupply };
}
