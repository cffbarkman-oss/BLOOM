import { evidence, coverage, type Evidence } from "./evidence.js";
import { withFreshness, DEFAULT_FRESHNESS_POLICY, type FreshnessPolicy, type FreshEvidence } from "./freshness.js";
import { observationContext, projectionEvidence, type ProjectionObservation } from "./developer-history.js";

export const EXCLUSION_CLASSES = ["curve", "pool", "burn", "team-vesting", "known-program-account"] as const;
export type ExclusionClass = typeof EXCLUSION_CLASSES[number];
export interface ExactShare {
  readonly numerator: bigint;
  readonly denominator: bigint;
}
export interface HolderDistributionSnapshot {
  readonly snapshotReference: string;
  readonly truncated: boolean;
  readonly coveredAccounts: number;
  readonly accounts: readonly { readonly address: string; readonly owner?: string; readonly amount: bigint }[];
  readonly observedSupply: bigint;
  readonly totalSupply: ProjectionObservation<bigint>;
}
export interface HolderDistributionOptions {
  /** Explicit count of token accounts in the same snapshot scope, not owner count or supply. */
  readonly totalAccounts?: number | null;
  /** Snapshot-specific exclusions, by token account address. No inferred owner/program identity. */
  readonly exclusions?: ReadonlyMap<string, Evidence<ExclusionClass>>;
}
export interface DistributionRow {
  readonly address: string;
  readonly owner: string | null;
  readonly amount: bigint;
  /** Share of supplied mint supply, BEFORE exclusions (never circulating supply). */
  readonly share: ExactShare | null;
  readonly exclusion: Evidence<ExclusionClass>;
}
export interface HolderDistribution {
  readonly snapshotReference: string;
  readonly population: "token-accounts";
  readonly truncated: boolean;
  readonly accounts: readonly DistributionRow[];
  readonly observedSupply: bigint;
  readonly totalSupply: Evidence<bigint>;
  readonly observedShare: ExactShare | null;
  readonly exclusions: readonly {
    readonly classification: ExclusionClass;
    readonly examined: number;
    readonly amount: bigint;
    readonly share: ExactShare | null;
  }[];
  /** Not classified as excluded by supplied evidence; NOT a measured non-infrastructure population. */
  readonly remainingObservedAmount: bigint;
  readonly remainingObservedShare: ExactShare | null;
}

/** Explicit read clock only; age is unknown if no clock is supplied. */
export function holderDistribution(
  snapshot: ProjectionObservation<HolderDistributionSnapshot>, options: HolderDistributionOptions = {},
  asOf: number | null = null, policy: FreshnessPolicy = DEFAULT_FRESHNESS_POLICY,
): FreshEvidence<HolderDistribution> {
  return withFreshness(distribution(snapshot, options), asOf, policy);
}

function distribution(snapshot: ProjectionObservation<HolderDistributionSnapshot>,
  options: HolderDistributionOptions): Evidence<HolderDistribution> {
  const method = "projection.holderDistribution";
  if (snapshot.status !== "observed")
    return evidence("fact", method, {state: snapshot.status}, observationContext(snapshot));

  const fact = snapshot.value;
  const counts = coverage(fact.coveredAccounts, options.totalAccounts ?? null);
  if (counts.examined !== fact.accounts.length || typeof fact.truncated !== "boolean")
    throw new RangeError("Invalid snapshot coverage");
  const truncated = fact.truncated || (counts.total !== null && counts.total > counts.examined!);
  // A capped source cannot establish an equal denominator, even when all supply was observed.
  const reportedCoverage = truncated && counts.total === counts.examined
    ? coverage(counts.examined, null) : counts;
  if (fact.totalSupply.commitment !== snapshot.commitment) throw new RangeError("Mismatched holder denominator commitment");
  const supply = fact.totalSupply.status === "observed" ? fact.totalSupply.value : null;
  if (supply !== null && (typeof supply !== "bigint" || supply < 0n))
    throw new RangeError("Invalid supplied holder denominator");
  const addresses = new Set<string>();
  let measured = 0n;
  for (const a of fact.accounts) {
    if (!a.address.trim() || addresses.has(a.address) ||
        (a.owner !== undefined && !a.owner.trim()) || typeof a.amount !== "bigint" || a.amount < 0n)
      throw new RangeError("Invalid holder account");
    addresses.add(a.address);
    measured += a.amount;
  }
  // AUD-131: validate the entire observed set BEFORE exclusions, not only the remainder.
  if (measured !== fact.observedSupply || (supply !== null && measured > supply))
    throw new RangeError("Inconsistent holder snapshot totals");

  const share = (amount: bigint): ExactShare | null => supply === null || supply === 0n
    ? null : {numerator: amount, denominator: supply};
  const classifications = new Map<ExclusionClass, {classification: ExclusionClass; examined: number; amount: bigint}>(
    EXCLUSION_CLASSES.map(classification => [classification, {classification, examined: 0, amount: 0n}]));
  let excluded = 0n;
  const accounts = fact.accounts.map((a): DistributionRow => {
    const supplied = options.exclusions?.get(a.address);
    if (supplied?.state === "observed" && !EXCLUSION_CLASSES.includes(supplied.value))
      throw new RangeError("Invalid holder exclusion class");
    const exclusion = evidence<ExclusionClass>("fact", "projection.holderExclusion",
      supplied?.kind === "prediction" ? {state: "unavailable"} : supplied?.state === "observed" ? {state: "observed", value: supplied.value}
        : {state: supplied?.state ?? "unknown"}, supplied);
    if (exclusion.state === "observed") {
      const group = classifications.get(exclusion.value)!;
      group.examined += 1;
      group.amount += a.amount;
      excluded += a.amount;
    }
    return {address: a.address, owner: a.owner ?? null, amount: a.amount, share: share(a.amount), exclusion};
  });
  accounts.sort((a, b) => a.amount > b.amount ? -1 : a.amount < b.amount ? 1 :
    a.address < b.address ? -1 : a.address > b.address ? 1 : 0);
  return evidence("fact", method, {state: "observed", value: {
    snapshotReference: fact.snapshotReference, population: "token-accounts" as const, truncated, accounts,
    observedSupply: measured, totalSupply: projectionEvidence("projection.holders.totalSupply", fact.totalSupply, value => value),
    observedShare: share(measured),
    exclusions: [...classifications.values()].map(group => ({...group, share: share(group.amount)})),
    remainingObservedAmount: measured - excluded, remainingObservedShare: share(measured - excluded),
  }}, observationContext(snapshot, reportedCoverage));
}
