/**
 * Whale moves: top-holder balance changes between two holder snapshots.
 *
 * A move is a change in one top-N holder's balance between a before and an
 * after snapshot of the same mint that meets named thresholds. Each move
 * carries both exact balances, both shares of supply, both ranks and, when
 * transfer evidence is supplied, the parties the tokens went to or came from:
 * a caller-named pool, a wallet the cluster evidence links to the holder (see
 * clusters.ts), or an unknown party.
 *
 * Evidence, not intent. A transfer to a pool may be a sale or a liquidity
 * deposit, and a cluster is an association, not a person. Missing evidence
 * never reads as an answer: a tracked holder that a capped snapshot does not
 * show is unresolved, not zero; an owner that a capped snapshot does show may
 * hold more accounts below its cap, so its move is flagged as possibly partial
 * and never decides the finding; a change the observed transfers do not account
 * for has an unknown counterparty; without transfer evidence the counterparty
 * is unavailable.
 *
 * Exact integer arithmetic over base units throughout. Shares and changes are
 * basis points of supply, rounded down; threshold tests use the exact values.
 */

import type { WalletCluster } from "./clusters.js";
import {
  assertHolderConservation, holderIdentityScope,
  type HolderBalance, type HolderIdentity, type HolderIdentityScope,
} from "./holders.js";

const BPS = 10_000n;

/**
 * One holder observation of a mint. A HolderSnapshot from snapshot.ts has this
 * shape; add the slot when it is known. snapshot.ts sums an owner's accounts
 * from the largest-account rows, so in a capped owner-keyed snapshot a listed
 * owner's balance counts only its accounts above the cap: it is a lower bound,
 * and moves of such holders carry mayBePartial. Token-account keys avoid that.
 */
export interface WhaleSnapshot {
  /** Balances keyed as in holders.ts: owner wallets, token accounts, or both. */
  balances: readonly HolderBalance[];
  /** Null when the source did not provide the denominator. */
  totalSupply: bigint | null;
  /**
   * True when the source was capped (for example the 20-account RPC cap), so a
   * holder it does not list may still hold tokens. False only for a complete
   * holder set, where an absent holder holds zero.
   */
  truncated: boolean;
  /** Slot the balances describe (state after that slot). Absent or null: not established. */
  slot?: number | null;
}

/** One observed token transfer between the two snapshots. */
export interface WhaleTransfer {
  /**
   * Stable occurrence identity from the evidence producer (for example the
   * signature and instruction index). A replayed row must reuse it.
   */
  occurrenceId: string;
  /** Sending key; absent or null when the source did not name one (for example a mint). */
  from?: string | null;
  /** Receiving key; absent or null when the source did not name one (for example a burn). */
  to?: string | null;
  /** Exact token base units. */
  amount: bigint;
  /** Absent or null: not established. */
  slot?: number | null;
}

/**
 * Keys in pools, transfers and clusters must name holders the way the
 * snapshots do (owner wallets for owner-keyed snapshots).
 */
export interface WhaleMoveOptions {
  /**
   * Holders ranked in the top N of either snapshot are tracked. Ranks count
   * positive non-pool balances; equal balances are ordered by holder key, so a
   * holder tied with rank N may fall just outside. Default 10.
   */
  topN?: number;
  /**
   * Inclusive minimum change, in basis points of the reference supply.
   * Default 100n (1%, as the default whale share in holders.ts). 0n turns the
   * share test off, so a move needs no known supply.
   */
  minChangeBps?: bigint;
  /** Inclusive minimum change in base units; a smaller change is dust. Default 1n. */
  minChangeAmount?: bigint;
  /** Pool, curve and vault keys: never ranked as holders; a party to a transfer that is one is a pool counterparty. */
  pools?: readonly string[];
  /**
   * Transfers observed between the snapshots. Undefined means no transfer
   * evidence was supplied, so counterparties are unavailable; an empty array
   * means the evidence was examined and holds no transfers.
   */
  transfers?: readonly WhaleTransfer[];
  /**
   * Wallet clusters, for example WalletClusterer.clusters(). Undefined means
   * no cluster evidence was supplied, so no counterparty reads as related.
   */
  clusters?: ReadonlyArray<Pick<WalletCluster, "id" | "wallets">>;
}

export type CounterpartyKind = "pool" | "cluster" | "unknown";

/**
 * pool / cluster: observed transfers account for the whole change and every
 * party on the side of the move is of that kind. mixed: the same, with pools
 * and cluster-linked wallets both present. unknown: the observed transfers
 * leave part of the change unaccounted for, or a party on the side of the move
 * is neither. unavailable: no transfer evidence was supplied.
 */
export type CounterpartySummary = CounterpartyKind | "mixed" | "unavailable";

export interface WhaleCounterparty {
  /** Null when the transfers did not name this side (a mint, a burn or an unindexed party). */
  address: string | null;
  /** "cluster" means the same supplied cluster as the holder. */
  kind: CounterpartyKind;
  /** Net base units into the holder from this party: positive received, negative sent. */
  net: bigint;
  /** Occurrence identities of the transfers with this party, sorted. */
  transfers: string[];
}

export interface WhaleMove {
  /** Legacy holders.ts name: a token account when identity is token-account. */
  holder: string;
  identity: HolderIdentity;
  direction: "increase" | "decrease";
  before: bigint;
  after: bigint;
  /**
   * True when a capped snapshot keyed by owner lists the holder: its balance
   * there sums only the owner's accounts above the cap, so the change may be
   * one of its accounts crossing the cap rather than a transfer. Such a move
   * never makes the finding observed.
   */
  mayBePartial: boolean;
  /** after - before. */
  change: bigint;
  /** |change| in basis points of the reference supply, rounded down; null when no supply is known. */
  changeBps: bigint | null;
  /** Share of the before snapshot's supply, rounded down; null when that supply is unknown or zero. */
  beforeShareBps: bigint | null;
  afterShareBps: bigint | null;
  /** Null when the holder held nothing in that snapshot. */
  beforeRank: number | null;
  afterRank: number | null;
  /** Supplied cluster holding the holder; null when none does or none was supplied. */
  cluster: string | null;
  counterparty: CounterpartySummary;
  /** Parties to observed transfers with the holder, largest net first; empty without transfer evidence. */
  counterparties: WhaleCounterparty[];
  /** Net base units into the holder over the observed transfers; null without transfer evidence. */
  transferFlow: bigint | null;
  /** change - transferFlow: zero when the observed transfers account for the whole change. */
  unexplained: bigint | null;
  reasons: string[];
}

export type UnresolvedReason = "absent-from-capped-before" | "absent-from-capped-after" | "supply-unavailable";

/** A tracked holder whose move could not be decided. Never read as "no move". */
export interface UnresolvedHolder {
  holder: string;
  identity: HolderIdentity;
  reason: UnresolvedReason;
  /** Null when that snapshot is capped and does not list the holder. */
  before: bigint | null;
  after: bigint | null;
  beforeRank: number | null;
  afterRank: number | null;
  /** As WhaleMove.mayBePartial: a listed balance from a capped owner-keyed snapshot is a lower bound. */
  mayBePartial: boolean;
}

export type WhaleFinding = "observed" | "none-observed" | "unknown";

export interface WhaleMoveReport {
  /**
   * observed: at least one move whose balances are not possibly partial.
   * none-observed: at least one holder was tracked and every tracked holder
   * was decided from balances that are not possibly partial, with no move
   * under these thresholds. unknown: anything less, including empty snapshots
   * and moves that are all possibly partial. none-observed is not a safety
   * verdict.
   */
  finding: WhaleFinding;
  /** Largest |change| first, then by holder key. */
  moves: WhaleMove[];
  /** Best known rank first, then by holder key. */
  unresolved: UnresolvedHolder[];
  identity: HolderIdentityScope;
  topN: number;
  /** Holders in the top N of either snapshot: moves + unresolved + unchanged + belowThreshold. */
  tracked: number;
  unchanged: number;
  belowThreshold: number;
  /** Tracked holders of any outcome whose balance in a capped owner-keyed snapshot is a lower bound. */
  mayBePartial: number;
  beforeSupply: bigint | null;
  afterSupply: bigint | null;
  /** Supply the change thresholds use: the before supply, else the after supply; null when neither is positive. */
  referenceSupply: bigint | null;
  beforeSlot: number | null;
  afterSlot: number | null;
  transferEvidence: "supplied" | "not-supplied";
  clusterEvidence: "supplied" | "not-supplied";
  /**
   * Distinct transfers after replayed rows are folded. Each one not used is
   * counted under the first reason that applies: self-transfer, outside the
   * window. Transfers used without a slot while the window is known count as
   * slotUnknown.
   */
  transfers: number;
  replayed: number;
  selfTransfers: number;
  outsideWindow: number;
  slotUnknown: number;
  /** Plain-language limits of this report. */
  limits: string[];
}

interface Holding {
  owner: string;
  identity: HolderIdentity;
  amount: bigint;
}

interface Flow {
  id: string;
  from: string | null;
  to: string | null;
  amount: bigint;
}

interface TransferEvidence {
  flows: Flow[];
  distinct: number;
  replayed: number;
  selfTransfers: number;
  outsideWindow: number;
  slotUnknown: number;
}

function requireKey(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new TypeError(label + " must be a nonempty string");
  return value;
}

function optionalSlot(value: unknown, label: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(label + " must be a nonnegative safe integer");
  }
  return value;
}

function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function magnitude(value: bigint): bigint {
  return value < 0n ? -value : value;
}

/** Validate one snapshot and merge its rows per holder key, as analyseConcentration does. */
function holdingsOf(snapshot: WhaleSnapshot, label: string): Record<string, Holding | undefined> {
  if (typeof snapshot !== "object" || snapshot === null || !Array.isArray(snapshot.balances)) {
    throw new TypeError(label + " snapshot must carry a balances array");
  }
  if (typeof snapshot.truncated !== "boolean") throw new TypeError(label + " snapshot must say whether it is truncated");
  assertHolderConservation(snapshot.balances.map(balance => balance.amount), snapshot.totalSupply);
  const merged: Record<string, Holding | undefined> = Object.create(null);
  for (const balance of snapshot.balances) {
    const identity = balance.identity ?? "owner";
    if (identity !== "owner" && identity !== "token-account") throw new TypeError("invalid holder identity");
    const owner = requireKey(balance.owner, "holder identity");
    const key = identity + ":" + owner;
    const current = merged[key];
    if (identity === "token-account" && current !== undefined) {
      throw new Error("duplicate token account in " + label + " snapshot");
    }
    merged[key] = { owner, identity, amount: (current?.amount ?? 0n) + balance.amount };
  }
  return merged;
}

/** 1-based ranks over positive, non-pool holdings, and their keys in rank order. */
function rankHoldings(
  merged: Record<string, Holding | undefined>,
  pools: Record<string, true | undefined>,
): { ranks: Record<string, number | undefined>; order: string[] } {
  const keys = Object.keys(merged).filter(key => {
    const holding = merged[key]!;
    return holding.amount > 0n && pools[holding.owner] !== true;
  });
  keys.sort((a, b) => {
    const x = merged[a]!.amount;
    const y = merged[b]!.amount;
    return x === y ? compareKeys(a, b) : x > y ? -1 : 1;
  });
  const ranks: Record<string, number | undefined> = Object.create(null);
  keys.forEach((key, position) => { ranks[key] = position + 1; });
  return { ranks, order: keys };
}

function clusterLookup(
  clusters: WhaleMoveOptions["clusters"],
): Record<string, string | undefined> | null {
  if (clusters === undefined) return null;
  if (!Array.isArray(clusters)) throw new TypeError("clusters must be an array");
  const byWallet: Record<string, string | undefined> = Object.create(null);
  for (const cluster of clusters) {
    const id = requireKey(cluster?.id, "cluster id");
    if (!Array.isArray(cluster.wallets)) throw new TypeError("cluster wallets must be an array");
    for (const wallet of cluster.wallets) {
      const key = requireKey(wallet, "cluster wallet");
      const known = byWallet[key];
      if (known !== undefined && known !== id) throw new Error("wallet appears in two clusters");
      byWallet[key] = id;
    }
  }
  return byWallet;
}

function collectTransfers(
  transfers: WhaleMoveOptions["transfers"],
  beforeSlot: number | null,
  afterSlot: number | null,
): TransferEvidence | null {
  if (transfers === undefined) return null;
  if (!Array.isArray(transfers)) throw new TypeError("transfers must be an array");
  const seen: Record<string, (Flow & { slot: number | null }) | undefined> = Object.create(null);
  const flows: Flow[] = [];
  let distinct = 0;
  let replayed = 0;
  let selfTransfers = 0;
  let outsideWindow = 0;
  let slotUnknown = 0;
  for (const transfer of transfers) {
    if (typeof transfer !== "object" || transfer === null) throw new TypeError("transfer must be an object");
    const id = requireKey(transfer.occurrenceId, "transfer occurrence identity");
    const from = transfer.from === undefined || transfer.from === null ? null : requireKey(transfer.from, "transfer sender");
    const to = transfer.to === undefined || transfer.to === null ? null : requireKey(transfer.to, "transfer recipient");
    const amount = transfer.amount;
    if (typeof amount !== "bigint" || amount < 0n) throw new RangeError("transfer amounts must be nonnegative bigint units");
    const slot = optionalSlot(transfer.slot, "transfer slot");
    const known = seen[id];
    if (known !== undefined) {
      if (known.from !== from || known.to !== to || known.amount !== amount || known.slot !== slot) {
        throw new Error("conflicting transfer occurrence");
      }
      replayed += 1;
      continue;
    }
    seen[id] = { id, from, to, amount, slot };
    distinct += 1;
    if (from !== null && from === to) {
      selfTransfers += 1;
      continue;
    }
    if (beforeSlot !== null && afterSlot !== null) {
      // The before snapshot already reflects its own slot; the after snapshot includes its slot.
      if (slot === null) slotUnknown += 1;
      else if (slot <= beforeSlot || slot > afterSlot) {
        outsideWindow += 1;
        continue;
      }
    }
    flows.push({ id, from, to, amount });
  }
  return { flows, distinct, replayed, selfTransfers, outsideWindow, slotUnknown };
}

function shareBps(amount: bigint, supply: bigint | null): bigint | null {
  return supply === null || supply === 0n ? null : (amount * BPS) / supply;
}

function formatBps(bps: bigint): string {
  return String(bps / 100n) + "." + String(bps % 100n).padStart(2, "0") + "%";
}

function counterpartiesOf(
  owner: string,
  flows: readonly Flow[],
  kindOf: (address: string | null) => CounterpartyKind,
): { parties: WhaleCounterparty[]; flow: bigint } {
  const byAddress: Record<string, WhaleCounterparty | undefined> = Object.create(null);
  let flow = 0n;
  for (const transfer of flows) {
    let other: string | null;
    let signed: bigint;
    if (transfer.from === owner) {
      other = transfer.to;
      signed = -transfer.amount;
    } else if (transfer.to === owner) {
      other = transfer.from;
      signed = transfer.amount;
    } else continue;
    flow += signed;
    // Keys are validated nonempty, so "" is free for the unnamed side.
    const key = other ?? "";
    const party = byAddress[key] ?? (byAddress[key] = { address: other, kind: kindOf(other), net: 0n, transfers: [] });
    party.net += signed;
    party.transfers.push(transfer.id);
  }
  const parties = Object.keys(byAddress).map(key => byAddress[key]!);
  for (const party of parties) party.transfers.sort(compareKeys);
  parties.sort((a, b) => {
    const x = magnitude(a.net);
    const y = magnitude(b.net);
    if (x !== y) return x > y ? -1 : 1;
    if (a.address === null || b.address === null) return a.address === null ? (b.address === null ? 0 : 1) : -1;
    return compareKeys(a.address, b.address);
  });
  return { parties, flow };
}

function summarise(change: bigint, parties: readonly WhaleCounterparty[], unexplained: bigint): CounterpartySummary {
  if (unexplained !== 0n) return "unknown";
  const side = parties.filter(party => (change < 0n ? party.net < 0n : party.net > 0n));
  if (side.length === 0 || side.some(party => party.kind === "unknown")) return "unknown";
  if (side.every(party => party.kind === "pool")) return "pool";
  if (side.every(party => party.kind === "cluster")) return "cluster";
  return "mixed";
}

function rankText(rank: number | null): string {
  return rank === null ? "unranked (zero balance)" : String(rank);
}

function counterpartyReason(summary: CounterpartySummary, unexplained: bigint | null): string {
  switch (summary) {
    case "unavailable":
      return "no transfer evidence: counterparty unavailable";
    case "pool":
      return "observed transfers account for the whole change: counterparty is a pool";
    case "cluster":
      return "observed transfers account for the whole change: counterparty is linked to the holder by cluster evidence";
    case "mixed":
      return "observed transfers account for the whole change: counterparties are pools and cluster-linked wallets";
    case "unknown":
      return unexplained !== null && unexplained !== 0n
        ? "observed transfers leave " + String(magnitude(unexplained)) + " base units unaccounted for: counterparty unknown"
        : "a party to the observed transfers is neither a pool nor linked by cluster evidence: counterparty unknown";
  }
}

/**
 * Compares two snapshots of one mint and reports each top-N holder whose
 * balance changed by at least the thresholds.
 *
 * Inputs are validated rather than scored as unknown: negative amounts,
 * balances above a known supply, empty keys, duplicate token accounts,
 * conflicting transfer replays, a wallet in two clusters, snapshots keyed by
 * different identities and a before slot later than the after slot all throw.
 */
export function detectWhaleMoves(
  before: WhaleSnapshot,
  after: WhaleSnapshot,
  options: WhaleMoveOptions = {},
): WhaleMoveReport {
  const topN = options.topN ?? 10;
  if (!Number.isSafeInteger(topN) || topN < 1) throw new RangeError("topN must be a positive safe integer");
  const minChangeBps = options.minChangeBps ?? 100n;
  if (typeof minChangeBps !== "bigint" || minChangeBps < 0n || minChangeBps > BPS) {
    throw new RangeError("minChangeBps must be bigint basis points within [0, 10000]");
  }
  const minChangeAmount = options.minChangeAmount ?? 1n;
  if (typeof minChangeAmount !== "bigint" || minChangeAmount < 0n) {
    throw new RangeError("minChangeAmount must be nonnegative bigint base units");
  }
  if (options.pools !== undefined && !Array.isArray(options.pools)) throw new TypeError("pools must be an array");
  const pools: Record<string, true | undefined> = Object.create(null);
  for (const pool of options.pools ?? []) pools[requireKey(pool, "pool key")] = true;
  const clusterOf = clusterLookup(options.clusters);

  const was = holdingsOf(before, "before");
  const now = holdingsOf(after, "after");
  const beforeScope = holderIdentityScope(before.balances);
  const afterScope = holderIdentityScope(after.balances);
  if (beforeScope !== "unknown" && afterScope !== "unknown" && beforeScope !== afterScope) {
    throw new RangeError("before and after snapshots key holders differently: " + beforeScope + " and " + afterScope);
  }
  const identity = beforeScope === "unknown" ? afterScope : beforeScope;

  const beforeSlot = optionalSlot(before.slot, "before slot");
  const afterSlot = optionalSlot(after.slot, "after slot");
  if (beforeSlot !== null && afterSlot !== null && beforeSlot > afterSlot) {
    throw new RangeError("before snapshot slot is later than after snapshot slot");
  }
  const evidence = collectTransfers(options.transfers, beforeSlot, afterSlot);

  const beforeSupply = before.totalSupply;
  const afterSupply = after.totalSupply;
  const referenceSupply = beforeSupply !== null && beforeSupply > 0n ? beforeSupply
    : afterSupply !== null && afterSupply > 0n ? afterSupply : null;

  const beforeRanks = rankHoldings(was, pools);
  const afterRanks = rankHoldings(now, pools);
  const inTop: Record<string, true | undefined> = Object.create(null);
  for (const key of [...beforeRanks.order.slice(0, topN), ...afterRanks.order.slice(0, topN)]) inTop[key] = true;
  const trackedKeys = Object.keys(inTop).sort(compareKeys);

  const found: Array<{ key: string; size: bigint; move: WhaleMove }> = [];
  const unresolved: Array<{ key: string; holder: UnresolvedHolder }> = [];
  let unchanged = 0;
  let belowThreshold = 0;
  let partial = 0;

  for (const key of trackedKeys) {
    const holding = (was[key] ?? now[key])!;
    const beforeAmount = was[key]?.amount ?? (before.truncated ? null : 0n);
    const afterAmount = now[key]?.amount ?? (after.truncated ? null : 0n);
    const beforeRank = beforeRanks.ranks[key] ?? null;
    const afterRank = afterRanks.ranks[key] ?? null;
    // An owner-keyed row sums that owner's listed accounts; a capped source may omit others.
    const mayBePartial = holding.identity === "owner"
      && ((before.truncated && was[key] !== undefined) || (after.truncated && now[key] !== undefined));
    if (mayBePartial) partial += 1;
    const unresolve = (reason: UnresolvedReason): void => {
      unresolved.push({ key, holder: {
        holder: holding.owner, identity: holding.identity, reason,
        before: beforeAmount, after: afterAmount, beforeRank, afterRank, mayBePartial,
      } });
    };
    if (beforeAmount === null || afterAmount === null) {
      unresolve(beforeAmount === null ? "absent-from-capped-before" : "absent-from-capped-after");
      continue;
    }
    const change = afterAmount - beforeAmount;
    if (change === 0n) {
      unchanged += 1;
      continue;
    }
    const size = magnitude(change);
    if (size < minChangeAmount) {
      belowThreshold += 1;
      continue;
    }
    if (minChangeBps > 0n) {
      if (referenceSupply === null) {
        unresolve("supply-unavailable");
        continue;
      }
      if (size * BPS < minChangeBps * referenceSupply) {
        belowThreshold += 1;
        continue;
      }
    }

    const cluster = clusterOf?.[holding.owner] ?? null;
    const kindOf = (address: string | null): CounterpartyKind => {
      if (address === null) return "unknown";
      if (pools[address] === true) return "pool";
      return cluster !== null && clusterOf?.[address] === cluster ? "cluster" : "unknown";
    };
    const observed = evidence === null ? null : counterpartiesOf(holding.owner, evidence.flows, kindOf);
    const transferFlow = observed === null ? null : observed.flow;
    const unexplained = transferFlow === null ? null : change - transferFlow;
    const counterparty = observed === null || unexplained === null
      ? "unavailable" : summarise(change, observed.parties, unexplained);

    const direction = change > 0n ? "increase" : "decrease";
    const changeBps = shareBps(size, referenceSupply);
    const beforeShareBps = shareBps(beforeAmount, beforeSupply);
    const afterShareBps = shareBps(afterAmount, afterSupply);
    const verb = direction === "increase" ? "rose" : "fell";
    const reasons = [
      changeBps === null
        ? "balance " + verb + " by " + String(size) + " base units; supply unknown, so shares are unavailable"
        : "balance " + verb + " by " + formatBps(changeBps) + " of supply ("
          + (beforeShareBps === null ? "unknown" : formatBps(beforeShareBps)) + " -> "
          + (afterShareBps === null ? "unknown" : formatBps(afterShareBps)) + ")",
      "rank " + rankText(beforeRank) + " -> " + rankText(afterRank),
      counterpartyReason(counterparty, unexplained),
    ];
    if (mayBePartial) {
      reasons.push("a capped owner-keyed snapshot lists this owner: its balance there counts only its accounts above the cap,"
        + " so the change may be an account crossing the cap: possibly partial, not decided");
    }
    found.push({ key, size, move: {
      holder: holding.owner, identity: holding.identity, direction,
      before: beforeAmount, after: afterAmount, mayBePartial, change, changeBps, beforeShareBps, afterShareBps,
      beforeRank, afterRank, cluster, counterparty,
      counterparties: observed?.parties ?? [], transferFlow, unexplained, reasons,
    } });
  }

  found.sort((a, b) => (a.size === b.size ? compareKeys(a.key, b.key) : a.size > b.size ? -1 : 1));
  const bestRank = (holder: UnresolvedHolder): number =>
    Math.min(holder.beforeRank ?? Infinity, holder.afterRank ?? Infinity);
  unresolved.sort((a, b) => bestRank(a.holder) - bestRank(b.holder) || compareKeys(a.key, b.key));

  const limits: string[] = [];
  if (identity === "token-account" || identity === "mixed") {
    limits.push("Holders are keyed by token account: one wallet may appear as several holders, and wallet-keyed cluster evidence does not match them.");
  }
  if (before.truncated || after.truncated) {
    limits.push("A capped snapshot cannot show holders below its cap: a tracked holder missing from it is unresolved, not zero.");
  }
  if (partial > 0) {
    limits.push("In a capped owner-keyed snapshot an owner's balance counts only its accounts above the cap: a change may be"
      + " an account crossing the cap, so " + String(partial) + " tracked holder(s) are possibly partial and do not decide the finding.");
  }
  if ((before.truncated && beforeRanks.order.length < topN) || (after.truncated && afterRanks.order.length < topN)) {
    limits.push("topN exceeds the holders a capped snapshot ranks: holders below its cap go untracked.");
  }
  if (referenceSupply === null) {
    limits.push(minChangeBps > 0n
      ? "Supply unavailable: shares are unknown and changes that pass the amount floor are unresolved."
      : "Supply unavailable: shares are unknown.");
  }
  if (evidence === null) {
    limits.push("No transfer evidence supplied: every counterparty is unavailable.");
  } else {
    if (beforeSlot === null || afterSlot === null) {
      limits.push("Snapshot slots not supplied: transfers were not checked against the window.");
    }
    if (evidence.slotUnknown > 0) {
      limits.push(String(evidence.slotUnknown) + " transfer(s) without a slot were used without a window check.");
    }
  }
  if (clusterOf === null) {
    limits.push("No cluster evidence supplied: moves between related wallets read as unknown.");
  }
  limits.push("Counterparty kinds are evidence, not intent: a transfer to a pool may be a sale or a liquidity deposit, and a cluster is an association, not a person.");

  const moves = found.map(entry => entry.move);
  return {
    finding: moves.some(move => !move.mayBePartial) ? "observed"
      : trackedKeys.length > 0 && unresolved.length === 0 && partial === 0 ? "none-observed" : "unknown",
    moves,
    unresolved: unresolved.map(entry => entry.holder),
    identity,
    topN,
    tracked: trackedKeys.length,
    unchanged,
    belowThreshold,
    mayBePartial: partial,
    beforeSupply,
    afterSupply,
    referenceSupply,
    beforeSlot,
    afterSlot,
    transferEvidence: evidence === null ? "not-supplied" : "supplied",
    clusterEvidence: clusterOf === null ? "not-supplied" : "supplied",
    transfers: evidence?.distinct ?? 0,
    replayed: evidence?.replayed ?? 0,
    selfTransfers: evidence?.selfTransfers ?? 0,
    outsideWindow: evidence?.outsideWindow ?? 0,
    slotUnknown: evidence?.slotUnknown ?? 0,
    limits,
  };
}
