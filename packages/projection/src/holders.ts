import { buildHolderSnapshot, type LargestAccount } from "@bark/market-intel";
import type { Timestamp } from "@bark/project";
import { isObservationTime, type FixtureEvent, type FixturePayload } from "./source.js";
import { observed, unavailable, unknown, type Observation } from "./observations.js";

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
export function holderAge(snapshot: Observation<HolderFact>, asOf?: Timestamp, limitSeconds?: number): HolderAge {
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
