/**
 * The holders section of a token page: top holders, concentration and wallet clusters.
 *
 * Pure, like `composeTokenPage`: every fact is passed in, nothing is fetched, and the output is a
 * value a renderer draws without deciding anything. The builder keeps three states apart that a
 * holders panel is tempted to merge:
 *
 * - "unknown" (nobody looked) and "unavailable" (the source could not answer) are never shown as an
 *   empty holder list or as 0% concentration;
 * - a partial holder scan proves only lower bounds: unseen accounts can hold more than the seen ones,
 *   so every share computed from it is "at least", and a concentration level is reported only when
 *   the lower bound already reaches it (otherwise the level is "unknown", never a calm one);
 * - a "complete" scan whose balances add up to less than total supply is treated like a partial one
 *   (shares "at least"): the unseen supply may sit in accounts the scan missed;
 * - balances keyed by token account are per-account, not a wallet distribution: one owner can hold
 *   many accounts, so they prove only lower bounds on what any owner holds and never a calm level;
 * - absent cluster evidence is "unknown", not "no clusters"; an empty cluster list is a checked
 *   result with no clusters found.
 *
 * Shares are integer basis points of total supply, floored, computed in bigint. Labels are facts and
 * thresholds, never a safety verdict: no level here means "safe" (M1, F4, C5).
 */

/** Holder balances keyed by owner wallet or by token account; several accounts can share a wallet. */
export type HoldersSectionIdentity = "owner" | "token-account";

/** "complete": every holding account was read. "partial": a subset (for example the largest accounts). */
export type HoldersSectionCoverage = "complete" | "partial";

export interface HoldersFact {
  /** Owner wallet or token account address, per the input's `identity`. */
  address: string;
  /** Raw token units (no decimals applied). */
  amount: bigint;
  /** Caller-supplied, source-attributed label such as "bonding curve"; shown as given, never derived. */
  label?: string;
}

export interface HoldersClusterFact {
  id: string;
  /** Addresses (same identity as the holders) that the evidence links together. */
  members: readonly string[];
  /** One line naming the evidence that formed the cluster, for example "common funder". */
  evidence: string;
}

export type HoldersFacts =
  | { state: "unknown" }
  | { state: "unavailable"; reason: string }
  | {
    state: "observed";
    holders: readonly HoldersFact[];
    coverage: HoldersSectionCoverage;
    identity: HoldersSectionIdentity;
    /** Unix seconds of the observation (slot time or read time, as the source reports it). */
    observedAt: number;
  };

export interface HoldersSectionInput {
  mint: string;
  /** Raw token units of total supply; null when the supply was not read. */
  totalSupply: bigint | null;
  holders: HoldersFacts;
  /** Total number of holders as reported by a source; null when not known. Not derived from `holders`. */
  holderCount: number | null;
  /** Cluster evidence; omit when none was gathered (shown as "unknown"), [] when checked and none found. */
  clusters?: readonly HoldersClusterFact[];
  /** Unix seconds when the section is composed. */
  now: number;
  /** Number of top holder rows; defaults to 10, at most 100. */
  topCount?: number;
}

/** "exact" over a complete scan that accounts for all of supply; "at-least" otherwise. */
export type HoldersShareBound = "exact" | "at-least";

export interface HoldersSectionRow {
  rank: number;
  address: string;
  amount: bigint;
  /** Floored share of total supply in basis points; null when the supply is unknown. */
  shareBps: number | null;
  label: string | null;
  /** Id of the supplied cluster holding this address, null when none or when cluster evidence is unknown. */
  clusterId: string | null;
}

export type HoldersConcentrationLevel = "high" | "elevated" | "below-thresholds" | "unknown";

/** A level is reached when either rule reaches it. The rules are display thresholds, not a risk score. */
export const HOLDER_CONCENTRATION_THRESHOLDS = {
  high: { top1Bps: 2_000, top10Bps: 5_000 },
  elevated: { top1Bps: 500, top10Bps: 2_500 },
} as const;

export type HoldersSectionConcentration =
  | { state: "unknown" | "unavailable"; reason: string }
  | {
    state: "observed";
    bound: HoldersShareBound;
    top1Bps: number;
    top5Bps: number;
    top10Bps: number;
    /**
     * With bound "at-least" or identity "token-account" this is the lowest level the shares prove, and
     * "unknown" when they prove none.
     */
    level: HoldersConcentrationLevel;
    sentence: string;
  };

export interface HoldersSectionClusterRow {
  id: string;
  evidence: string;
  /** Supplied members of the cluster. */
  memberCount: number;
  /** Members found among the observed holders. */
  holdingMembers: number;
  amount: bigint;
  shareBps: number | null;
  bound: HoldersShareBound;
  sentence: string;
}

export type HoldersSectionClusters =
  | { state: "unknown" | "unavailable"; reason: string }
  | { state: "observed"; clusters: HoldersSectionClusterRow[] };

export type HoldersDataAge =
  | { state: "unknown" | "unavailable" }
  | { state: "observed"; observedAt: number; ageSeconds: number };

export interface HoldersSection {
  mint: string;
  /** The holder facts' state; "observed" even when the list is empty. */
  state: "observed" | "unknown" | "unavailable";
  identity: HoldersSectionIdentity | null;
  coverage: HoldersSectionCoverage | null;
  dataAge: HoldersDataAge;
  holderCount: { state: "observed"; value: number } | { state: "unknown" };
  /** Number of holder facts the section was built from. */
  holdersCounted: number;
  top: HoldersSectionRow[];
  concentration: HoldersSectionConcentration;
  clusters: HoldersSectionClusters;
  /** Unix seconds when this section was composed. */
  generatedAt: number;
}

const BPS = 10_000n;
const DEFAULT_TOP = 10;
const MAX_TOP = 100;

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function unixSeconds(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(name + " must be a nonnegative integer of unix seconds");
  }
  return value;
}

function shareOf(amount: bigint, supply: bigint | null): number | null {
  return supply === null ? null : Number((amount * BPS) / supply);
}

function percent(bps: number): string {
  const whole = Math.floor(bps / 100);
  const rest = bps % 100;
  return whole.toString() + "." + (rest < 10 ? "0" : "") + rest.toString() + "%";
}

function levelOf(top1Bps: number, top10Bps: number): Exclude<HoldersConcentrationLevel, "unknown"> {
  const { high, elevated } = HOLDER_CONCENTRATION_THRESHOLDS;
  if (top1Bps >= high.top1Bps || top10Bps >= high.top10Bps) return "high";
  if (top1Bps >= elevated.top1Bps || top10Bps >= elevated.top10Bps) return "elevated";
  return "below-thresholds";
}

function concentrationSentence(
  bound: HoldersShareBound,
  identity: HoldersSectionIdentity,
  top1Bps: number,
  top10Bps: number,
): string {
  const prefix = bound === "exact" ? "" : "at least ";
  const [one, ten] = identity === "owner" ? ["holder", "top ten"] : ["token account", "top ten token accounts"];
  return "The largest " + one + " holds " + prefix + percent(top1Bps) + " of supply; the " + ten + " hold "
    + prefix + percent(top10Bps) + ".";
}

function topSum(sorted: readonly HoldersFact[], n: number): bigint {
  let sum = 0n;
  for (const holder of sorted.slice(0, n)) sum += holder.amount;
  return sum;
}

function checkedHolders(holders: unknown): HoldersFact[] {
  if (!Array.isArray(holders)) throw new TypeError("observed holders must be an array");
  const seen: Record<string, true | undefined> = Object.create(null);
  const out: HoldersFact[] = [];
  for (const holder of holders as unknown[]) {
    if (typeof holder !== "object" || holder === null) throw new TypeError("a holder fact must be an object");
    const fact = holder as HoldersFact;
    if (!nonEmptyString(fact.address)) throw new TypeError("a holder address must be a non-empty string");
    if (typeof fact.amount !== "bigint" || fact.amount < 0n) {
      throw new RangeError("a holder amount must be a nonnegative bigint of raw units");
    }
    if (fact.label !== undefined && !nonEmptyString(fact.label)) {
      throw new TypeError("a holder label, when given, must be a non-empty string");
    }
    if (seen[fact.address] === true) throw new RangeError("holder address listed twice: " + fact.address);
    seen[fact.address] = true;
    out.push(fact);
  }
  return out;
}

/** Maps each clustered address to its cluster id; refuses an address claimed by two clusters. */
function clusterMembership(clusters: readonly HoldersClusterFact[]): Record<string, string | undefined> {
  const owner: Record<string, string | undefined> = Object.create(null);
  const ids: Record<string, true | undefined> = Object.create(null);
  for (const cluster of clusters) {
    if (typeof cluster !== "object" || cluster === null || !nonEmptyString(cluster.id)) {
      throw new TypeError("a cluster needs a non-empty id");
    }
    if (ids[cluster.id] === true) throw new RangeError("cluster id listed twice: " + cluster.id);
    ids[cluster.id] = true;
    if (!nonEmptyString(cluster.evidence)) throw new TypeError("cluster " + cluster.id + " needs its evidence");
    if (!Array.isArray(cluster.members) || cluster.members.length === 0) {
      throw new TypeError("cluster " + cluster.id + " needs at least one member");
    }
    for (const member of cluster.members) {
      if (!nonEmptyString(member)) throw new TypeError("cluster " + cluster.id + " has an empty member");
      const prior = owner[member];
      if (prior !== undefined) {
        throw new RangeError("address " + member + " is in clusters " + prior + " and " + cluster.id);
      }
      owner[member] = cluster.id;
    }
  }
  return owner;
}

interface ClusterTally {
  amount: bigint;
  holdingMembers: number;
}

/**
 * Totals every cluster in one walk over the holders, so the cost is holders plus clusters rather than
 * their product. A cluster with no holding member has no key. The object has no prototype, so an id
 * such as "__proto__" is an ordinary key.
 */
function tallyByCluster(
  holders: readonly HoldersFact[],
  membership: Record<string, string | undefined>,
): Record<string, ClusterTally | undefined> {
  const tally: Record<string, ClusterTally | undefined> = Object.create(null);
  for (const holder of holders) {
    const id = membership[holder.address];
    if (id === undefined) continue;
    const running = tally[id];
    if (running === undefined) {
      tally[id] = { amount: holder.amount, holdingMembers: 1 };
    } else {
      running.amount += holder.amount;
      running.holdingMembers += 1;
    }
  }
  return tally;
}

function byAmountThenAddress(a: HoldersFact, b: HoldersFact): number {
  if (a.amount !== b.amount) return a.amount > b.amount ? -1 : 1;
  return a.address < b.address ? -1 : a.address > b.address ? 1 : 0;
}

/** Builds the holders section. Throws on malformed or self-contradictory facts rather than guessing. */
export function composeHoldersSection(input: HoldersSectionInput): HoldersSection {
  if (typeof input !== "object" || input === null) throw new TypeError("holders section input must be an object");
  if (!nonEmptyString(input.mint)) throw new TypeError("mint must be a non-empty string");
  const now = unixSeconds(input.now, "now");
  const supply = input.totalSupply;
  if (supply !== null && (typeof supply !== "bigint" || supply <= 0n)) {
    throw new RangeError("totalSupply must be a positive bigint of raw units, or null when unknown");
  }
  if (input.holderCount !== null && (typeof input.holderCount !== "number" || !Number.isSafeInteger(input.holderCount)
    || input.holderCount < 0)) {
    throw new RangeError("holderCount must be a nonnegative integer, or null when unknown");
  }
  const topCount = input.topCount ?? DEFAULT_TOP;
  if (!Number.isSafeInteger(topCount) || topCount < 1 || topCount > MAX_TOP) {
    throw new RangeError("topCount must be an integer within 1.." + MAX_TOP.toString());
  }
  const membership = input.clusters === undefined ? null : clusterMembership(input.clusters);
  const holderCount: HoldersSection["holderCount"] = input.holderCount === null
    ? { state: "unknown" }
    : { state: "observed", value: input.holderCount };

  const facts = input.holders;
  if (typeof facts !== "object" || facts === null) throw new TypeError("holders must be a state object");
  if (facts.state === "unknown" || facts.state === "unavailable") {
    const reason = facts.state === "unknown"
      ? "holder balances were not read"
      : nonEmptyString(facts.reason) ? facts.reason : "the holder source could not answer";
    return {
      mint: input.mint,
      state: facts.state,
      identity: null,
      coverage: null,
      dataAge: { state: facts.state },
      holderCount,
      holdersCounted: 0,
      top: [],
      concentration: { state: facts.state, reason },
      clusters: input.clusters === undefined
        ? { state: "unknown", reason: "no cluster evidence was gathered" }
        : { state: facts.state, reason: "cluster shares need holder balances: " + reason },
      generatedAt: now,
    };
  }
  if (facts.state !== "observed") throw new TypeError("holders state must be observed, unknown or unavailable");
  if (facts.coverage !== "complete" && facts.coverage !== "partial") {
    throw new TypeError("coverage must be complete or partial");
  }
  if (facts.identity !== "owner" && facts.identity !== "token-account") {
    throw new TypeError("identity must be owner or token-account");
  }
  const observedAt = unixSeconds(facts.observedAt, "observedAt");
  if (observedAt > now) throw new RangeError("observedAt cannot be later than now");

  const holders = checkedHolders(facts.holders).sort(byAmountThenAddress);
  let held = 0n;
  for (const holder of holders) held += holder.amount;
  if (supply !== null && held > supply) {
    throw new RangeError("observed holder balances add up to more than total supply");
  }

  // A complete scan that sees less than total supply contradicts itself (or was read at another slot):
  // the unseen units may sit in accounts it missed, so its shares are lower bounds only.
  const bound: HoldersShareBound = facts.coverage === "complete" && (supply === null || held === supply)
    ? "exact"
    : "at-least";
  const top: HoldersSectionRow[] = holders.slice(0, topCount).map((holder, i) => ({
    rank: i + 1,
    address: holder.address,
    amount: holder.amount,
    shareBps: shareOf(holder.amount, supply),
    label: holder.label ?? null,
    clusterId: membership?.[holder.address] ?? null,
  }));

  let concentration: HoldersSectionConcentration;
  if (supply === null) {
    concentration = { state: "unknown", reason: "total supply is unknown" };
  } else if (held === 0n) {
    // No balances seen is not evidence of a spread-out supply.
    concentration = { state: "unknown", reason: "no holder balances were observed" };
  } else {
    const top1Bps = shareOf(topSum(holders, 1), supply) ?? 0;
    const top5Bps = shareOf(topSum(holders, 5), supply) ?? 0;
    const top10Bps = shareOf(topSum(holders, 10), supply) ?? 0;
    const proven = levelOf(top1Bps, top10Bps);
    // Per-account balances never add up one owner's accounts, so they cannot prove a calm level either.
    const lowerBoundOnly = bound === "at-least" || facts.identity === "token-account";
    const level: HoldersConcentrationLevel = lowerBoundOnly && proven === "below-thresholds" ? "unknown" : proven;
    concentration = {
      state: "observed", bound, top1Bps, top5Bps, top10Bps, level,
      sentence: concentrationSentence(bound, facts.identity, top1Bps, top10Bps),
    };
  }

  let clusters: HoldersSectionClusters;
  if (input.clusters === undefined || membership === null) {
    clusters = { state: "unknown", reason: "no cluster evidence was gathered" };
  } else {
    const list: HoldersSectionClusterRow[] = [];
    const tally = tallyByCluster(holders, membership);
    for (const cluster of input.clusters) {
      const { amount, holdingMembers } = tally[cluster.id] ?? { amount: 0n, holdingMembers: 0 };
      const shareBps = shareOf(amount, supply);
      const prefix = bound === "exact" ? "" : "at least ";
      list.push({
        id: cluster.id,
        evidence: cluster.evidence,
        memberCount: cluster.members.length,
        holdingMembers,
        amount,
        shareBps,
        bound,
        sentence: cluster.members.length.toString() + " linked addresses (" + cluster.evidence + ") hold "
          + (shareBps === null ? "an unknown share of supply" : prefix + percent(shareBps) + " of supply") + ".",
      });
    }
    list.sort((a, b) => a.amount !== b.amount ? (a.amount > b.amount ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    clusters = { state: "observed", clusters: list };
  }

  return {
    mint: input.mint,
    state: "observed",
    identity: facts.identity,
    coverage: facts.coverage,
    dataAge: { state: "observed", observedAt, ageSeconds: now - observedAt },
    holderCount,
    holdersCounted: holders.length,
    top,
    concentration,
    clusters,
    generatedAt: now,
  };
}
