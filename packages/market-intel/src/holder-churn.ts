import { assertHolderConservation, holderIdentityScope, type HolderBalance, type HolderIdentity, type HolderIdentityScope } from "./holders.js";
import type { FullHolderSet } from "./full-holders.js";
import type { HolderSnapshot } from "./snapshot.js";

/**
 * Holder churn per window.
 *
 * Compares consecutive holder observations of one mint and names the holders that appeared (new),
 * left (exited) or stayed (retained) in between. A balance at or below the caller's dust threshold
 * is not a holding: a one-unit airdrop sprayed over many wallets must not read as new holders, and
 * a wallet that sold down to dust has exited. The threshold has no default, because no single value
 * fits every mint, and every window repeats the one it used.
 *
 * Absence is evidence of a zero balance only in a complete observation. A capped largest-accounts
 * snapshot or a scan with undecoded rows is partial: it establishes holdings above dust and nothing
 * else, so a holder missing from it, or seen in it only at dust (an owner may hold more in accounts
 * the source did not return), has an unknown standing, and that window's lists are lower bounds.
 * A window touching an unavailable observation, or comparing owner keys with token-account keys,
 * carries no churn at all rather than an invented one.
 *
 * Keys are compared as given. With owner keys, a transfer between two token accounts of one wallet
 * is no churn; with token-account keys it reads as one exit and one new holder, which is why each
 * window states its identity scope. Two wallets of one person stay two holders (see clusters.ts).
 */

/**
 * complete: every holder of the mint is covered, so an absent key holds zero.
 * partial: only some holders are covered (a capped or partly decoded source).
 * unavailable: the source supplied no observation; balances is null.
 */
export type HolderCoverage = "complete" | "partial" | "unavailable";

export interface HolderObservation {
  /** Unix seconds; the observations of one series are strictly increasing. */
  observedAt: number;
  coverage: HolderCoverage;
  /** Exact base units per key; null exactly when coverage is unavailable. */
  balances: readonly HolderBalance[] | null;
}

export interface HolderChurnOptions {
  /**
   * Inclusive dust ceiling in base units of the mint: a balance at or below it is not a holding.
   * 0n counts every positive balance. Required.
   */
  dustThreshold: bigint;
  /** Keys left out of every window (pools, the bonding curve, burn addresses), matched on the owner field as in analyseConcentration. */
  exclude?: readonly string[];
}

export interface HolderChurnEntry {
  /** Legacy field name, as in HolderBalance: an account address when identity is token-account. */
  owner: string;
  identity: HolderIdentity;
  /**
   * Balance at each window edge: 0n when absent from a complete observation, null when absent from
   * a partial one. In a partial owner-keyed observation it sums only the accounts the source returned.
   */
  startAmount: bigint | null;
  endAmount: bigint | null;
}

/** observed: both edges complete, every list exact. partial: the lists are lower bounds. */
export type HolderChurnStatus = "observed" | "partial" | "unavailable";
export type HolderChurnUnavailable = "observation-unavailable" | "identity-mixed" | "identity-mismatch";

export interface HolderChurn {
  /** Key scope shared by both edges; unknown only when neither edge holds a key. */
  identity: HolderIdentityScope;
  /** Above dust at the end, established at or below dust at the start. */
  newHolders: HolderChurnEntry[];
  /** Above dust at the start, established at or below dust at the end. */
  exited: HolderChurnEntry[];
  /** Above dust at both edges. */
  retained: HolderChurnEntry[];
  /** Above dust at one edge, while the partial observation at the other edge cannot establish its balance. */
  unknown: HolderChurnEntry[];
  /** Keys above dust at each edge: exact for a complete edge, a lower bound for a partial one. */
  startHolders: number;
  endHolders: number;
  /** Keys whose observed balance is positive and at or below the dust threshold. */
  startDust: number;
  endDust: number;
}

export interface HolderChurnWindow {
  /** Unix seconds of the two observations. */
  start: number;
  end: number;
  startCoverage: HolderCoverage;
  endCoverage: HolderCoverage;
  status: HolderChurnStatus;
  /** Why the window carries no churn; null unless status is unavailable. */
  reason: HolderChurnUnavailable | null;
  dustThreshold: bigint;
  /** Null when unavailable: no churn was measured, which is not the same as none. */
  churn: HolderChurn | null;
}

export interface HolderChurnReport {
  dustThreshold: bigint;
  /** Sorted, deduplicated keys left out of every window. */
  excluded: string[];
  /** One window per consecutive pair of observations, in time order. */
  windows: HolderChurnWindow[];
}

/** A largest-accounts snapshot is complete only when its source was not capped. */
export function holderObservationFromSnapshot(snapshot: HolderSnapshot, observedAt: number): HolderObservation {
  return { observedAt, coverage: snapshot.truncated ? "partial" : "complete", balances: snapshot.balances };
}

/** A full scan is complete only when every scanned row decoded for the mint; older records without the decoded count are partial. */
export function holderObservationFromFullHolders(set: FullHolderSet, observedAt: number): HolderObservation {
  // An absent decoded count never equals the scanned count.
  const complete = set.accountsDecoded === set.accountsScanned;
  return {
    observedAt,
    coverage: complete ? "complete" : "partial",
    balances: set.holders.map(holder => ({ owner: holder.owner, amount: holder.amount, identity: "owner" })),
  };
}

interface ChurnEdge {
  at: number;
  coverage: HolderCoverage;
  scope: HolderIdentityScope;
  /** Merged balance per identity and key, on a null prototype so any owner string is a plain key. */
  balances: Record<string, HolderBalance> | null;
}

type HolderStanding = "holder" | "none" | "unknown";

function churnEdge(observation: HolderObservation, excluded: Record<string, true>): ChurnEdge {
  if (typeof observation !== "object" || observation === null) throw new TypeError("missing holder observation");
  const at = observation.observedAt;
  if (!Number.isSafeInteger(at) || at < 0) throw new RangeError("holder observation time must be nonnegative integer Unix seconds");
  const coverage = observation.coverage;
  if (coverage === "unavailable") {
    if (observation.balances !== null) throw new TypeError("an unavailable holder observation carries no balances");
    return { at, coverage, scope: "unknown", balances: null };
  }
  if (coverage !== "complete" && coverage !== "partial") throw new TypeError("invalid holder observation coverage");
  if (!Array.isArray(observation.balances)) throw new TypeError("an available holder observation needs balances");
  assertHolderConservation(observation.balances.map(row => row.amount), null);
  const merged: Record<string, HolderBalance> = Object.create(null);
  for (const row of observation.balances) {
    const identity = row.identity ?? "owner";
    if (identity !== "owner" && identity !== "token-account") throw new TypeError("invalid holder identity");
    if (typeof row.owner !== "string" || row.owner.trim() === "") throw new TypeError("missing holder identity");
    if (excluded[row.owner] === true) continue;
    const key = identity + ":" + row.owner;
    const current = merged[key];
    if (identity === "token-account" && current !== undefined) throw new Error("duplicate token account in holder balances");
    merged[key] = { owner: row.owner, identity, amount: (current?.amount ?? 0n) + row.amount };
  }
  return { at, coverage, scope: holderIdentityScope(Object.values(merged)), balances: merged };
}

/** A partial observation establishes holdings above dust and nothing else. */
function standingOf(balance: HolderBalance | undefined, coverage: HolderCoverage, dust: bigint): HolderStanding {
  if (balance !== undefined && balance.amount > dust) return "holder";
  return coverage === "complete" ? "none" : "unknown";
}

function edgeAmount(balance: HolderBalance | undefined, coverage: HolderCoverage): bigint | null {
  return balance !== undefined ? balance.amount : coverage === "complete" ? 0n : null;
}

function larger(entry: HolderChurnEntry): bigint {
  const start = entry.startAmount ?? 0n;
  const end = entry.endAmount ?? 0n;
  return start > end ? start : end;
}

/** Largest balance first, then key in code-unit order: the output does not depend on row order. */
function heavierFirst(a: HolderChurnEntry, b: HolderChurnEntry): number {
  const weightA = larger(a);
  const weightB = larger(b);
  if (weightA !== weightB) return weightA > weightB ? -1 : 1;
  if (a.owner !== b.owner) return a.owner < b.owner ? -1 : 1;
  return a.identity === b.identity ? 0 : a.identity < b.identity ? -1 : 1;
}

function holderCounts(balances: Record<string, HolderBalance>, dust: bigint): { holders: number; dust: number } {
  let holders = 0;
  let atDust = 0;
  for (const balance of Object.values(balances)) {
    if (balance.amount > dust) holders += 1;
    else if (balance.amount > 0n) atDust += 1;
  }
  return { holders, dust: atDust };
}

function churnWindow(from: ChurnEdge, to: ChurnEdge, dust: bigint): HolderChurnWindow {
  const edges = { start: from.at, end: to.at, startCoverage: from.coverage, endCoverage: to.coverage };
  const unavailable = (reason: HolderChurnUnavailable): HolderChurnWindow =>
    ({ ...edges, status: "unavailable", reason, dustThreshold: dust, churn: null });
  if (from.balances === null || to.balances === null) return unavailable("observation-unavailable");
  if (from.scope === "mixed" || to.scope === "mixed") return unavailable("identity-mixed");
  if (from.scope !== "unknown" && to.scope !== "unknown" && from.scope !== to.scope) return unavailable("identity-mismatch");

  const newHolders: HolderChurnEntry[] = [];
  const exited: HolderChurnEntry[] = [];
  const retained: HolderChurnEntry[] = [];
  const unknown: HolderChurnEntry[] = [];
  const startBalances = from.balances;
  const endBalances = to.balances;
  const keys = Object.keys(startBalances).concat(Object.keys(endBalances).filter(key => startBalances[key] === undefined));
  for (const key of keys) {
    const before = startBalances[key];
    const after = endBalances[key];
    const seen = (before ?? after) as HolderBalance;
    const startStanding = standingOf(before, from.coverage, dust);
    const endStanding = standingOf(after, to.coverage, dust);
    const entry: HolderChurnEntry = {
      owner: seen.owner,
      identity: seen.identity ?? "owner",
      startAmount: edgeAmount(before, from.coverage),
      endAmount: edgeAmount(after, to.coverage),
    };
    if (startStanding === "holder" && endStanding === "holder") retained.push(entry);
    else if (startStanding === "holder" && endStanding === "none") exited.push(entry);
    else if (startStanding === "none" && endStanding === "holder") newHolders.push(entry);
    else if (startStanding === "holder" || endStanding === "holder") unknown.push(entry);
  }
  const startCounts = holderCounts(startBalances, dust);
  const endCounts = holderCounts(endBalances, dust);
  return {
    ...edges,
    status: from.coverage === "complete" && to.coverage === "complete" ? "observed" : "partial",
    reason: null,
    dustThreshold: dust,
    churn: {
      identity: from.scope !== "unknown" ? from.scope : to.scope,
      newHolders: newHolders.sort(heavierFirst),
      exited: exited.sort(heavierFirst),
      retained: retained.sort(heavierFirst),
      unknown: unknown.sort(heavierFirst),
      startHolders: startCounts.holders,
      endHolders: endCounts.holders,
      startDust: startCounts.dust,
      endDust: endCounts.dust,
    },
  };
}

/**
 * Holder churn for each consecutive pair of observations.
 *
 * Invalid supplied evidence (negative or non-bigint balances, missing keys, duplicate token
 * accounts, times out of order) is rejected rather than reported as unknown. Fewer than two
 * observations yield no windows.
 */
export function analyseHolderChurn(observations: readonly HolderObservation[], options: HolderChurnOptions): HolderChurnReport {
  const dust = options?.dustThreshold;
  if (typeof dust !== "bigint" || dust < 0n) throw new RangeError("dust threshold must be explicit nonnegative bigint base units");
  if (!Array.isArray(observations)) throw new TypeError("holder observations must be an array");
  const excludedKeys: Record<string, true> = Object.create(null);
  for (const owner of options.exclude ?? []) {
    if (typeof owner !== "string" || owner.trim() === "") throw new TypeError("excluded holder keys must be nonempty strings");
    excludedKeys[owner] = true;
  }
  const windows: HolderChurnWindow[] = [];
  let previous: ChurnEdge | undefined;
  for (const observation of observations) {
    const edge = churnEdge(observation, excludedKeys);
    if (previous !== undefined) {
      if (edge.at <= previous.at) throw new RangeError("holder observations must be in strictly increasing time order");
      windows.push(churnWindow(previous, edge, dust));
    }
    previous = edge;
  }
  return { dustThreshold: dust, excluded: Object.keys(excludedKeys).sort(), windows };
}
