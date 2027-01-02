import { buildHolderSnapshot, type LargestAccount } from "@bark/market-intel";
import { isReadRecord } from "@bark/solana";
import type { Timestamp } from "@bark/project";
import { isObservationTime, type Commitment, type FixtureEvent, type FixturePayload } from "./source.js";
import { observed, unavailable, unknown, type Observation } from "./observations.js";
import { isPublicAddress } from "./projection-live-balances.js";
import {
  isSlot, isTransactionSignature, type LiveBalanceChange, type LiveTokenBalance, type LiveTransactionReading,
} from "./projection-live-trade-pipeline.js";

export interface CoverageFraction {
  /** Exact fraction of supplied mint supply covered by observed token accounts. */
  readonly numerator: bigint;
  readonly denominator: bigint;
}
export interface HolderFact {
  readonly snapshotReference: string;
  readonly method: "getTokenLargestAccounts";
  readonly coverage: "truncated";
  readonly truncated: true;
  readonly coveredAccounts: number;
  /** Token account rows, never represented as a complete owner distribution. */
  readonly accounts: readonly Readonly<LargestAccount>[];
  readonly observedSupply: bigint;
  readonly totalSupply: Observation<bigint>;
  readonly coverageFraction: Observation<CoverageFraction>;
}

function parseUnits(value: unknown): bigint {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) {
    throw new Error("Holder amounts must use nonnegative decimal base units");
  }
  return BigInt(value);
}

/** Top-20 responses are always truncated even when fewer than 20 rows are returned. */
export function holderFact(event: FixtureEvent, payload: Extract<FixturePayload, {type: "holders"}>): HolderFact {
  if (payload.accounts.length > 20) throw new Error("Top-20 snapshot exceeds the account cap");
  const addresses = new Set<string>();
  const accounts: LargestAccount[] = payload.accounts.map(row => {
    if (!row || typeof row.address !== "string" || row.address.trim() === "" ||
        (row.owner !== undefined && (typeof row.owner !== "string" || row.owner.trim() === "")) ||
        addresses.has(row.address)) throw new Error("Invalid or duplicate token account in snapshot");
    addresses.add(row.address);
    return {address: row.address, amount: parseUnits(row.amount),
      ...(row.owner === undefined ? {} : {owner: row.owner})};
  });
  const snapshot = buildHolderSnapshot(accounts, {truncated: true});
  const observedSupply = accounts.reduce((sum, account) => sum + account.amount, 0n);
  const supply = payload.totalSupply === undefined ? undefined : parseUnits(payload.totalSupply);
  const totalSupply = supply === undefined ? unknown<bigint>(event.commitment) : observed(event, supply);
  const coverageFraction = supply === undefined ? unknown<CoverageFraction>(event.commitment)
    : supply === 0n || observedSupply > supply
      ? unavailable<CoverageFraction>(event, "Zero or inconsistent supplied denominator")
      : observed(event, {numerator: observedSupply, denominator: supply}, "truncated");
  return {snapshotReference: payload.snapshotReference, method: "getTokenLargestAccounts",
    coverage: "truncated", truncated: true, coveredAccounts: snapshot.coveredAccounts, accounts,
    observedSupply, totalSupply, coverageFraction};
}

export interface HolderAge {
  readonly ageSeconds: number | null;
  readonly freshness: "unknown" | "fresh" | "stale";
  readonly asOf: Timestamp | null;
  readonly limitSeconds: number | null;
}

/** TODO(Q09): policy limits undecided. No default threshold or implicit wall clock.
 * The caller may supply a synthetic read time and explicit limit for an interpretation.
 */
export function holderAge(snapshot: Observation<unknown>, asOf?: Timestamp, limitSeconds?: number): HolderAge {
  if (asOf !== undefined && !isObservationTime(asOf)) throw new Error("Invalid holder age reference time");
  if (limitSeconds !== undefined && (!Number.isFinite(limitSeconds) || limitSeconds < 0)) {
    throw new Error("Invalid holder freshness limit");
  }
  const elapsed = snapshot.status === "observed" && asOf !== undefined
    ? (Date.parse(asOf) - Date.parse(snapshot.observedAt)) / 1000 : null;
  const ageSeconds = elapsed !== null && elapsed >= 0 ? elapsed : null;
  return {ageSeconds, asOf: asOf ?? null, limitSeconds: limitSeconds ?? null,
    freshness: ageSeconds === null || limitSeconds === undefined ? "unknown" : ageSeconds > limitSeconds ? "stale" : "fresh"};
}

const U64_MAX = (1n << 64n) - 1n;
/** Account indexes in a transaction are one byte. */
const MAX_ACCOUNT_KEYS = 256;

interface BalanceRow {
  readonly account: number;
  readonly mint: string;
  readonly owner: string | null;
  readonly amount: bigint;
  readonly decimals: number;
}

function balanceRows(list: unknown): readonly BalanceRow[] | null {
  if (!Array.isArray(list) || list.length > MAX_ACCOUNT_KEYS) return null;
  const rows: BalanceRow[] = [];
  for (const item of list as readonly unknown[]) {
    if (!isReadRecord(item) || !isReadRecord(item.uiTokenAmount)) return null;
    const { accountIndex, mint, owner } = item;
    const { amount, decimals } = item.uiTokenAmount;
    if (!isSlot(accountIndex) || rows.some(row => row.account === accountIndex) || !isPublicAddress(mint) ||
        (owner !== undefined && owner !== null && !isPublicAddress(owner)) ||
        typeof amount !== "string" || !/^(0|[1-9][0-9]{0,19})$/.test(amount) || BigInt(amount) > U64_MAX ||
        !isSlot(decimals) || decimals > 255) return null;
    rows.push({ account: accountIndex, mint, owner: owner ?? null, amount: BigInt(amount), decimals });
  }
  return rows;
}

/** Every account of the transaction in index order: the message's own keys, then the loaded ones. */
function accountKeys(transaction: Record<string, unknown>, meta: Record<string, unknown>): readonly unknown[] | null {
  const message = isReadRecord(transaction.transaction) ? transaction.transaction.message : null;
  if (!isReadRecord(message) || !Array.isArray(message.accountKeys)) return null;
  const keys = (message.accountKeys as readonly unknown[]).map(key => isReadRecord(key) ? key.pubkey : key);
  const loaded = isReadRecord(meta.loadedAddresses) ? meta.loadedAddresses : {};
  const { writable = [], readonly: readable = [] } = loaded;
  if (!Array.isArray(writable) || !Array.isArray(readable)) return null;
  const extra: readonly unknown[] = [...writable, ...readable];
  // A "jsonParsed" reply and the @bark/rpc fetcher list the loaded keys with the others already. No
  // transaction names an account twice, so an equal tail must be those keys.
  const listed = extra.length <= keys.length && extra.every((key, at) => key === keys[keys.length - extra.length + at]);
  return listed ? keys : [...keys, ...extra];
}

/**
 * The token balances around one transaction, from a `getTransaction` reply.
 *
 * An account that is in the "before" list only was closed, so it holds 0 afterwards. That conclusion
 * needs both lists. If either is missing or anything in them is invalid, no balance is taken from
 * the reply. Returns null when the reply does not even identify a transaction. Never throws.
 */
export function readTransactionBalances(reply: unknown): LiveTransactionReading | null {
  if (!isReadRecord(reply) || !isSlot(reply.slot)) return null;
  const signatures = isReadRecord(reply.transaction) ? reply.transaction.signatures : null;
  const signature = reply.signature ?? (Array.isArray(signatures) ? signatures[0] as unknown : null);
  if (!isTransactionSignature(signature)) return null;
  const { slot, meta } = reply;
  const unread = { signature, slot, failed: false, balances: null };
  if (!isReadRecord(meta)) return unread;
  if (meta.err !== null && meta.err !== undefined) return { ...unread, failed: true };
  const before = balanceRows(meta.preTokenBalances), after = balanceRows(meta.postTokenBalances);
  const keys = accountKeys(reply, meta);
  if (before === null || after === null || keys === null) return unread;
  const matching = (rows: readonly BalanceRow[], row: BalanceRow) =>
    rows.find(other => other.account === row.account && other.mint === row.mint);
  const rows = [...after, ...before.filter(row => !matching(after, row))];
  const balances: LiveTokenBalance[] = [];
  for (const row of rows) {
    const address = keys[row.account];
    const old = matching(before, row), now = matching(after, row);
    if (!isPublicAddress(address) || (old && now && old.decimals !== now.decimals)) return unread;
    balances.push({ address, mint: row.mint, owner: row.owner, before: old?.amount ?? 0n, after: now?.amount ?? 0n,
      decimals: row.decimals });
  }
  return { ...unread, balances };
}

/** One token account as its newest observed trade transaction left it. */
export interface LiveHolderAccount extends Readonly<LargestAccount> {
  /** The slot of that transaction. A later transfer that no source reported is not included. */
  readonly slot: number;
  readonly commitment: Commitment;
}
export interface LiveUnsettledAccount extends Omit<LiveHolderAccount, "amount"> {
  /** `order-unknown`: several transactions of one slot changed the account and their order cannot be proven.
   * `disputed`: two observations of one transaction contradict each other. */
  readonly reason: "order-unknown" | "disputed";
}
/**
 * Holders of a live token, from the token balances that its trade transactions report.
 *
 * These are token accounts, not people, and only those that took part in an observed trade. The amounts
 * come from different slots, so a sum could count some tokens twice. No total or share is given.
 */
export interface LiveHolderFact {
  readonly method: "transaction-token-balances";
  readonly coverage: "partial";
  /** The feed dropped accounts of this token to stay within a limit, or dropped tokens before it listed this
   * one. Accounts with a balance can therefore be missing. */
  readonly truncated: boolean;
  /** Accounts with a balance, largest first. */
  readonly accounts: readonly LiveHolderAccount[];
  /** Accounts whose balance changed but is not known. They may hold any amount. */
  readonly unsettledAccounts: readonly LiveUnsettledAccount[];
  /** Null when the observations do not agree on it. */
  readonly decimals: number | null;
  /** Trades in the track whose transactions came without token balances, so their effect is not included. */
  readonly unreadTrades: number;
}

/**
 * The balance that one slot's changes of an account leave, or null when it cannot be proven.
 *
 * Block positions prove it when all are known. Otherwise the balances do: each change starts at the balance
 * where the previous one ended. So the changes form a path that uses each of them once, and every such path
 * over the same changes ends at the same balance. The exception is a path that ends where it began. Then
 * only the balance before this slot tells where that is.
 */
function lastBalance(changes: readonly LiveBalanceChange[], earlier: () => bigint | null): bigint | null {
  const first = changes[0]!;
  if (changes.some(change => change.disputed)) return null;
  if (changes.every(change => change.after === first.after)) return first.after;
  const positions = new Set(changes.map(change => change.transactionIndex));
  if (positions.size === changes.length && !positions.has(undefined)) {
    return changes.reduce((last, change) => change.transactionIndex! > last.transactionIndex! ? change : last).after;
  }
  // Per balance: how many more changes end than start there, and the balances one change away.
  const reached = new Map<bigint, { surplus: number; readonly next: bigint[] }>();
  const visit = (amount: bigint) => {
    const point = reached.get(amount) ?? { surplus: 0, next: [] };
    reached.set(amount, point);
    return point;
  };
  for (const { before, after } of changes) {
    const start = visit(before), end = visit(after);
    start.surplus--;
    end.surplus++;
    start.next.push(after);
    end.next.push(before);
  }
  const connected = new Set([first.before]);
  for (const amount of connected) for (const next of reached.get(amount)!.next) connected.add(next);
  if (connected.size !== reached.size) return null; // A change in between was not observed.
  const uneven = [...reached].filter(([, point]) => point.surplus !== 0);
  if (uneven.length === 0) {
    const start = earlier();
    return start !== null && reached.has(start) ? start : null;
  }
  const end = uneven.find(([, point]) => point.surplus === 1);
  return uneven.length === 2 && end ? end[0] : null;
}

/** What one account holds after its newest slot. The result does not depend on the order of `changes`. The balance
 * is finalized only if every change that it was derived from is. */
function settledAccount(changes: readonly LiveBalanceChange[]):
{ latest: LiveBalanceChange; owner: string | null; amount: bigint | null; commitment: Commitment } {
  const slots = [...new Set(changes.map(change => change.slot))].sort((a, b) => a - b);
  let amount: bigint | null = null, commitment: Commitment = "finalized";
  for (const slot of slots) {
    const inSlot = changes.filter(change => change.slot === slot), earlier = { amount, commitment };
    commitment = inSlot.some(change => change.commitment === "confirmed") ? "confirmed" : "finalized";
    amount = lastBalance(inSlot, () => {
      if (earlier.commitment === "confirmed") commitment = "confirmed";
      return earlier.amount;
    });
  }
  const newest = changes.filter(change => change.slot === slots[slots.length - 1]);
  const owners = new Set(newest.flatMap(change => change.owner ?? []));
  return { amount, commitment, owner: owners.size === 1 ? [...owners][0]! : null,
    latest: newest.reduce((best, change) => change.signature > best.signature ? change : best) };
}

/** The holders behind the changes of each account, or unknown when no balance was ever read. */
export function liveHolderFact(histories: readonly (readonly LiveBalanceChange[])[],
  options: { readonly commitment: Commitment; readonly truncated: boolean; readonly unreadTrades: number }): Observation<LiveHolderFact> {
  const accounts: LiveHolderAccount[] = [], unsettledAccounts: LiveUnsettledAccount[] = [];
  const precisions = new Set<number>();
  let newest: LiveBalanceChange | undefined;
  for (const history of histories) {
    const { latest, owner, amount, commitment } = settledAccount(history);
    precisions.add(latest.decimals);
    if (newest === undefined || latest.slot > newest.slot || (latest.slot === newest.slot && latest.signature > newest.signature)) newest = latest;
    const account = { address: latest.address, ...(owner === null ? {} : { owner }), slot: latest.slot, commitment };
    if (amount === null) {
      const disputed = history.some(change => change.slot === latest.slot && change.disputed);
      unsettledAccounts.push({ ...account, reason: disputed ? "disputed" : "order-unknown" });
    } else if (amount > 0n) accounts.push({ ...account, amount });
  }
  if (newest === undefined) return unknown(options.commitment);
  const byAddress = (a: { readonly address: string }, b: { readonly address: string }) => a.address < b.address ? -1 : 1;
  const { source, programId, slot, signature } = newest;
  const observedAt = new Date(newest.observedAt).toISOString();
  return { status: "observed", source, programId, slot, commitment: options.commitment, observedAt, evidence: { id: signature, source, observedAt },
    coverage: options.truncated ? "truncated" : "partial",
    value: { method: "transaction-token-balances", coverage: "partial", truncated: options.truncated,
      accounts: accounts.sort((a, b) => a.amount === b.amount ? byAddress(a, b) : a.amount > b.amount ? -1 : 1),
      unsettledAccounts: unsettledAccounts.sort(byAddress), decimals: precisions.size === 1 ? [...precisions][0]! : null,
      unreadTrades: options.unreadTrades } };
}
