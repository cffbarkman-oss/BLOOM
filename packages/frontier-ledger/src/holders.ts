import { check } from "./exact.js";

export const DAY = 86400n;
export interface History {
  readonly synthetic: true;
  readonly start: bigint;
  readonly end: bigint;
  readonly complete: boolean;
  readonly supply: bigint;
  readonly accounts: readonly { id: string; owner: string; opening: bigint; closing: bigint }[];
  readonly excludedOwners: readonly string[];
  readonly transfers: readonly { id: string; time: bigint; ordinal: bigint; from: string; to: string; units: bigint }[];
}

/** Finalized synthetic interval with a complete account manifest and canonical transfer order. */
export function holderWeights(history: History, duration = DAY): ReadonlyMap<string, bigint> {
  const { start, end, accounts } = history;
  check(history.synthetic === true && history.complete === true && duration > 0n && start >= 0n &&
    start % duration === 0n && end === start + duration, "incomplete period");
  const balances = new Map<string, bigint>();
  const owners = new Map<string, string>();
  const last = new Map<string, bigint>();
  const weights = new Map<string, bigint>();
  const excluded = new Set(history.excludedOwners);
  let total = 0n;
  for (const account of accounts) {
    check(account.id && account.owner && !balances.has(account.id) && account.opening >= 0n &&
      account.closing >= 0n, "invalid account manifest");
    balances.set(account.id, account.opening);
    owners.set(account.id, account.owner);
    last.set(account.id, start);
    total += account.opening;
  }
  check(total === history.supply, "incomplete supply");
  function integrate(id: string, time: bigint) {
    const owner = owners.get(id);
    check(owner, "unknown account");
    if (!excluded.has(owner)) weights.set(owner, (weights.get(owner) ?? 0n) +
      (time - last.get(id)!) * balances.get(id)!);
    last.set(id, time);
  }
  const seen = new Map<string, string>();
  const transfers = [...history.transfers].sort((a, b) => a.time === b.time ?
    order(a.ordinal, b.ordinal) : order(a.time, b.time));
  let previous: string | undefined;
  for (const t of transfers) {
    check(t.id && t.time >= start && t.time < end && t.ordinal >= 0n && t.units > 0n, "invalid interval event");
    const location = String(t.time) + "/" + String(t.ordinal);
    const fingerprint = JSON.stringify([location, t.from, t.to, String(t.units)]);
    if (seen.has(t.id)) {
      check(seen.get(t.id) === fingerprint, "conflicting transfer");
      continue;
    }
    check(previous !== location, "ambiguous order");
    previous = location;
    seen.set(t.id, fingerprint);
    integrate(t.from, t.time);
    integrate(t.to, t.time);
    check(balances.get(t.from)! >= t.units, "insufficient holdings");
    balances.set(t.from, balances.get(t.from)! - t.units);
    balances.set(t.to, balances.get(t.to)! + t.units);
  }
  for (const account of accounts) {
    integrate(account.id, end);
    check(balances.get(account.id) === account.closing, "closing balance mismatch");
  }
  return new Map([...weights].sort(([a], [b]) => order(a, b)));
}

export function order<T extends string | bigint>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
