import type { Observation, UnavailableReason } from "./observation.js";
import { asRecord, isIdentity, validateVenuePairIdentity, type VenuePairIdentity } from "./pair-identity.js";

/**
 * Which venues and pools hold a mint pair, as one deterministic table.
 *
 * Input is pool observations the decoders already produce: a pair identity plus the pool's two
 * reserves in atomic units at one time. Output is every pool for the requested pair, keyed by the
 * canonical pair (chain plus the two mints in code-unit order), so asking for X/Y or Y/X gives the same
 * table. A token page or a quote can then show every route, including the ones whose depth Bark does
 * not know.
 *
 * Liquidity is never guessed. A pool with no usable reserves (unreported, unavailable or malformed),
 * whose newest reserves are stale, or whose readings contradict each other is listed with liquidity
 * "unknown" and the reason, and sorts after every pool with observed liquidity. An observed zero is a
 * fact and sorts above the unknowns. The table carries no fee data.
 *
 * Observed pools are ranked by the reserve of one named mint (`rankBy`), in that mint's atomic units,
 * then by venue id, then by pool address. Reserves of one mint are comparable across pools of the same
 * pair; no price or USD conversion is involved. This is a depth proxy for ordering, not a quote: it
 * says nothing about price impact, fees or whether a trade fills.
 */

/** A pool's reserves of `baseMint` and `quoteMint`, in atomic units, at the observation time. */
export interface PoolReserves {
  baseReserve: bigint;
  quoteReserve: bigint;
}

/** One reading of one pool, oriented the way its source reported it. */
export interface PoolObservation extends VenuePairIdentity {
  /** Milliseconds since the Unix epoch at which the reserves were read. */
  observedAt: number;
  /** Absent: the source carried no reserves (for example, a pool list without balances). */
  reserves?: Observation<PoolReserves>;
}

/** Chain plus the two mints in code-unit order: the table key, independent of orientation. */
export interface CanonicalPair {
  chainId: string;
  mintA: string;
  mintB: string;
}

export type RouteUnknownReason = "not-reported" | "stale" | "conflicting" | UnavailableReason;

export type RouteLiquidity =
  /** Reserves of `pair.mintA` and `pair.mintB` in atomic units, whatever the pool's own orientation. */
  | { status: "observed"; reserveA: bigint; reserveB: bigint }
  | { status: "unknown"; reason: RouteUnknownReason };

export interface VenueRoute {
  venue: string;
  pairAddress: string;
  /** The pool's own orientation, as the reading this route is built from reports it. */
  baseMint: string;
  quoteMint: string;
  liquidity: RouteLiquidity;
  /** Time of the reading this route is built from: the newest with reserves, else the newest. */
  observedAt: number;
  /** How many valid observations named this pool address (duplicates are merged into one route). */
  observations: number;
}

export interface RouteTable {
  pair: CanonicalPair;
  /** The mint whose observed reserve orders the routes. */
  rankBy: string;
  now: number;
  maxAgeMs: number;
  routes: VenueRoute[];
  /**
   * Observations dropped before grouping: malformed identity, the same mint on both sides, or a bad
   * time (not a non-negative number, or more than maxAgeMs ahead of now).
   */
  skipped: number;
}

export interface RouteTableRequest {
  chainId: string;
  /** The pair in either order. */
  mints: readonly [string, string];
  /** One of the two mints. */
  rankBy: string;
  /** Milliseconds since the Unix epoch; supplied by the caller so the table is a pure function. */
  now: number;
  /**
   * An observation older than this (now - observedAt > maxAgeMs) is stale. One stamped further ahead
   * of now (observedAt - now > maxAgeMs) carries a bad clock or unit and is skipped, so it can neither
   * show as observed nor hide a correctly timed reading. Smaller forward skew is accepted, so a caller
   * may take `now` before fetching.
   */
  maxAgeMs: number;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The orientation-free key for a pair; refuses an empty identity or the same mint twice. */
export function canonicalPair(chainId: string, mint1: string, mint2: string): CanonicalPair {
  if (!isIdentity(chainId) || !isIdentity(mint1) || !isIdentity(mint2)) {
    throw new RangeError("route table: chain and mints must be non-empty identities");
  }
  if (mint1 === mint2) throw new RangeError("route table: a pair needs two different mints");
  return mint1 < mint2 ? { chainId, mintA: mint1, mintB: mint2 } : { chainId, mintA: mint2, mintB: mint1 };
}

interface Reading {
  identity: VenuePairIdentity;
  observedAt: number;
  reserves: PoolObservation["reserves"];
}

/** A reading's reserves re-oriented to the canonical pair, ignoring age; or why it carries none. */
interface Oriented {
  reading: Reading;
  liquidity: RouteLiquidity;
}

function isReserve(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 0n;
}

function namesPair(identity: VenuePairIdentity, pair: CanonicalPair): boolean {
  return (identity.baseMint === pair.mintA && identity.quoteMint === pair.mintB)
    || (identity.baseMint === pair.mintB && identity.quoteMint === pair.mintA);
}

function orient(reading: Reading, pair: CanonicalPair): Oriented {
  const unknown = (reason: RouteUnknownReason): Oriented => ({ reading, liquidity: { status: "unknown", reason } });
  const reserves = asRecord(reading.reserves) as PoolObservation["reserves"];
  if (reading.reserves === undefined) return unknown("not-reported");
  if (reserves === undefined) return unknown("malformed-response");
  if (reserves.status === "unavailable") return unknown(reserves.reason);
  if (reserves.status !== "observed" && reserves.status !== "empty") return unknown("malformed-response");
  const value = asRecord(reserves.value);
  const baseReserve = value?.baseReserve;
  const quoteReserve = value?.quoteReserve;
  if (!isReserve(baseReserve) || !isReserve(quoteReserve)) return unknown("malformed-response");
  // Explicit empty evidence is a pool holding nothing; non-zero reserves under "empty" contradict it.
  if (reserves.status === "empty" && (baseReserve !== 0n || quoteReserve !== 0n)) return unknown("malformed-response");
  return reading.identity.baseMint === pair.mintA
    ? { reading, liquidity: { status: "observed", reserveA: baseReserve, reserveB: quoteReserve } }
    : { reading, liquidity: { status: "observed", reserveA: quoteReserve, reserveB: baseReserve } };
}

/**
 * The reading a route is built from: the newest one carrying reserves, else the newest one at all.
 * A reading without reserves (unreported, failed) is no evidence about depth, so it never hides a
 * reading that has them. Equal times fall back to identity text, so input order never matters.
 */
function representativeFirst(a: Oriented, b: Oriented): number {
  const usable = Number(b.liquidity.status === "observed") - Number(a.liquidity.status === "observed");
  const ra = a.reading.identity;
  const rb = b.reading.identity;
  const reason = (entry: Oriented): string => entry.liquidity.status === "unknown" ? entry.liquidity.reason : "";
  return usable || b.reading.observedAt - a.reading.observedAt || compareText(ra.venue, rb.venue)
    || compareText(ra.baseMint, rb.baseMint) || compareText(ra.quoteMint, rb.quoteMint)
    || compareText(reason(a), reason(b));
}

/** Merge every reading of one pool address into one route, or report the contradiction. */
function mergePool(group: readonly Reading[], pair: CanonicalPair, request: RouteTableRequest): VenueRoute {
  const candidates = group.filter((reading) => namesPair(reading.identity, pair))
    .map((reading) => orient(reading, pair)).sort(representativeFirst);
  const chosen = candidates[0] as Oriented;
  const { identity, observedAt } = chosen.reading;
  // One pool address is one account: it cannot belong to two venues or hold two pairs. Two readings
  // of it at the same time with different reserves contradict each other too. Either way the depth
  // is unknown, though the pool is still listed.
  const contradicted = group.some((reading) => reading.identity.venue !== identity.venue || !namesPair(reading.identity, pair))
    || candidates.some(({ reading, liquidity }) => reading.observedAt === observedAt
      && liquidity.status === "observed" && chosen.liquidity.status === "observed"
      && (liquidity.reserveA !== chosen.liquidity.reserveA || liquidity.reserveB !== chosen.liquidity.reserveB));
  let liquidity = chosen.liquidity;
  if (contradicted) liquidity = { status: "unknown", reason: "conflicting" };
  else if (liquidity.status === "observed" && request.now - observedAt > request.maxAgeMs) liquidity = { status: "unknown", reason: "stale" };
  return {
    venue: identity.venue,
    pairAddress: identity.pairAddress,
    baseMint: identity.baseMint,
    quoteMint: identity.quoteMint,
    liquidity,
    observedAt,
    observations: group.length,
  };
}

/** Observed before unknown; observed by the rank mint's reserve, high first; then venue id, then address. */
function routeOrder(rankA: boolean) {
  const rank = (route: VenueRoute): bigint | null => route.liquidity.status === "observed"
    ? (rankA ? route.liquidity.reserveA : route.liquidity.reserveB) : null;
  return (a: VenueRoute, b: VenueRoute): number => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== null && rb === null) return -1;
    if (ra === null && rb !== null) return 1;
    if (ra !== null && rb !== null && ra !== rb) return ra > rb ? -1 : 1;
    return compareText(a.venue, b.venue) || compareText(a.pairAddress, b.pairAddress);
  };
}

/**
 * Build the route table for one mint pair from pool observations.
 *
 * Pure: reads only its arguments and returns new objects. Observations on other chains or for other
 * pairs are ignored. A reading stamped more than maxAgeMs ahead of now is skipped as a bad time, like a
 * negative one. Readings of the same pool address are merged into one route: the newest reading
 * with reserves decides the liquidity ("stale" when it is older than maxAgeMs), and without one the
 * newest reading's reason stands. If any reading of that address names another venue or another
 * pair, or two readings at the same time disagree on reserves, the route is still listed but its
 * liquidity is "conflicting".
 */
export function buildRouteTable(observations: readonly PoolObservation[], request: RouteTableRequest): RouteTable {
  const pair = canonicalPair(request.chainId, request.mints[0], request.mints[1]);
  if (request.rankBy !== pair.mintA && request.rankBy !== pair.mintB) {
    throw new RangeError("route table: rankBy must be one of the pair's mints");
  }
  if (!Number.isFinite(request.now) || !Number.isFinite(request.maxAgeMs) || request.maxAgeMs < 0) {
    throw new RangeError("route table: now must be finite and maxAgeMs finite and non-negative");
  }
  let skipped = 0;
  const readings: Reading[] = [];
  for (const observation of observations) {
    const checked = validateVenuePairIdentity(observation);
    const observedAt = observation?.observedAt;
    // A time far ahead of now (a skewed clock, or microseconds for milliseconds) would pass the stale
    // check for its whole lead and win the newest-first pick, so it is a bad time, like a negative one.
    if (checked.status !== "valid" || checked.identity.baseMint === checked.identity.quoteMint
      || typeof observedAt !== "number" || !Number.isFinite(observedAt) || observedAt < 0
      || observedAt - request.now > request.maxAgeMs) {
      skipped += 1;
      continue;
    }
    if (checked.identity.chainId !== pair.chainId) continue;
    readings.push({ identity: checked.identity, observedAt, reserves: observation.reserves });
  }
  // Group by pool address. A group joins the table when any of its readings names the requested pair.
  readings.sort((a, b) => compareText(a.identity.pairAddress, b.identity.pairAddress));
  const routes: VenueRoute[] = [];
  for (let start = 0; start < readings.length;) {
    let end = start + 1;
    while (end < readings.length && readings[end]?.identity.pairAddress === readings[start]?.identity.pairAddress) end += 1;
    const group = readings.slice(start, end);
    start = end;
    if (group.some(({ identity }) => namesPair(identity, pair))) routes.push(mergePool(group, pair, request));
  }
  routes.sort(routeOrder(request.rankBy === pair.mintA));
  return { pair, rankBy: request.rankBy, now: request.now, maxAgeMs: request.maxAgeMs, routes, skipped };
}
