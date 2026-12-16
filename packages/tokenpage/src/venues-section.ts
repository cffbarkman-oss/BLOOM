/**
 * The venues and pools section of a token page.
 *
 * A token page lists where the token trades: each venue pool, the liquidity on its quote side when a
 * source observed it, the venue's own fee for that pool, and Bark's fee. Bark's fee is 0 bps on every
 * pool (zero-fee policy, owner decisions 7 Dec 2026 H17 and 8 Dec 2026 F1/F2); it is a constant here,
 * not an input, so no caller can show a non-zero Bark fee through this section.
 *
 * The builder is pure: it takes plain route facts the caller already holds, fetches nothing and
 * renders nothing. Missing evidence stays missing. A pool whose liquidity or venue fee was not
 * reported is "unknown", a source that could not be read is "unavailable", and neither becomes 0
 * (owner decision 8 Dec 2026 F5: an unreported venue fee shows as unknown, never as 0 bps). An empty
 * route list means no pool was observed, not that the token has none.
 */

/** Bark's fee on every pool, in basis points. The zero-fee policy is the only value this section knows. */
export const BARK_POOL_FEE_BPS = 0 as const;

/** A fact about one pool: observed by a named source at a time, not reported, or not readable. */
export type PoolFact<T> =
  | { status: "observed"; value: T; source: string; /** Unix seconds. */ observedAt: number }
  | { status: "unknown" }
  | { status: "unavailable"; reason: string };

/** Liquidity on the quote side of a pool, in the quote token's atomic units. */
export interface PoolLiquidity {
  quoteAtomic: bigint;
}

/** One route fact as the caller holds it. Omitted liquidity or venue fee means "unknown". */
export interface VenueRouteFact {
  /** Venue identifier, for example "raydium-cpmm" or "meteora-dlmm". */
  venue: string;
  /** Pool address or venue pool identifier. */
  pool: string;
  /** Mint of the other side of the pool. */
  quoteMint: string;
  liquidity?: PoolFact<PoolLiquidity>;
  /** The venue's own fee for this pool, an integer within 0..10000 bps. */
  venueFeeBps?: PoolFact<number>;
}

export interface VenuesSectionInput {
  /** The token the page is about; every route must pair it with a different quote mint. */
  mint: string;
  routes: readonly VenueRouteFact[];
}

export interface VenuePoolLine {
  venue: string;
  pool: string;
  quoteMint: string;
  liquidity: PoolFact<PoolLiquidity>;
  venueFeeBps: PoolFact<number>;
  barkFeeBps: typeof BARK_POOL_FEE_BPS;
}

export interface VenuesCoverage {
  pools: number;
  liquidityObserved: number;
  liquidityUnknown: number;
  liquidityUnavailable: number;
  venueFeeObserved: number;
  venueFeeUnknown: number;
  venueFeeUnavailable: number;
}

export interface VenuesSection {
  mint: string;
  /** "none-observed" when no route was supplied: absence of evidence, never "no venues". */
  status: "listed" | "none-observed";
  /** Pools ordered by venue, then pool identifier. No ranking across quote assets is implied. */
  pools: VenuePoolLine[];
  barkFee: { bps: typeof BARK_POOL_FEE_BPS; basis: "zero-fee-policy" };
  coverage: VenuesCoverage;
}

function nonEmptyText(value: unknown, what: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(what + " must be a non-empty string");
  }
  return value;
}

function checkedFact<T>(fact: unknown, what: string, value: (raw: unknown) => T): PoolFact<T> {
  if (fact === undefined) {
    return { status: "unknown" };
  }
  if (typeof fact !== "object" || fact === null) {
    throw new Error(what + " must be an observed, unknown or unavailable fact");
  }
  const status: unknown = (fact as { status?: unknown }).status;
  if (status === "unknown") {
    return { status: "unknown" };
  }
  if (status === "unavailable") {
    return { status: "unavailable", reason: nonEmptyText((fact as { reason?: unknown }).reason, what + " reason") };
  }
  if (status === "observed") {
    const observed = fact as { value?: unknown; source?: unknown; observedAt?: unknown };
    const observedAt = observed.observedAt;
    if (typeof observedAt !== "number" || !Number.isSafeInteger(observedAt) || observedAt < 0) {
      throw new RangeError(what + " observedAt must be nonnegative integer unix seconds");
    }
    return {
      status: "observed",
      value: value(observed.value),
      source: nonEmptyText(observed.source, what + " source"),
      observedAt,
    };
  }
  throw new Error(what + " must be an observed, unknown or unavailable fact");
}

function liquidityValue(raw: unknown): PoolLiquidity {
  const quoteAtomic: unknown = typeof raw === "object" && raw !== null ? (raw as { quoteAtomic?: unknown }).quoteAtomic : undefined;
  if (typeof quoteAtomic !== "bigint" || quoteAtomic < 0n) {
    throw new RangeError("liquidity quoteAtomic must be a nonnegative bigint");
  }
  return { quoteAtomic };
}

function feeValue(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > 10_000) {
    throw new RangeError("venue fee must be an integer within 0..10000 bps");
  }
  return raw;
}

function byVenueThenPool(a: VenuePoolLine, b: VenuePoolLine): number {
  if (a.venue !== b.venue) {
    return a.venue < b.venue ? -1 : 1;
  }
  if (a.pool !== b.pool) {
    return a.pool < b.pool ? -1 : 1;
  }
  return 0;
}

function countStatus(pools: readonly VenuePoolLine[], pick: (line: VenuePoolLine) => PoolFact<unknown>, status: PoolFact<unknown>["status"]): number {
  return pools.filter((line) => pick(line).status === status).length;
}

/**
 * Build the venues section from plain route facts.
 *
 * Refuses (throws) rather than guesses: a blank identifier, a route that pairs the token with itself,
 * the same venue pool listed twice, a negative or non-bigint liquidity, a venue fee outside 0..10000
 * bps, or a fact with an unrecognised status.
 */
export function buildVenuesSection(input: VenuesSectionInput): VenuesSection {
  if (typeof input !== "object" || input === null) {
    throw new Error("venues section input must be an object");
  }
  const mint = nonEmptyText(input.mint, "mint");
  if (!Array.isArray(input.routes)) {
    throw new Error("routes must be an array");
  }

  const pools: VenuePoolLine[] = input.routes.map((route: unknown, position: number) => {
    if (typeof route !== "object" || route === null) {
      throw new Error("route " + String(position) + " must be an object");
    }
    const fact = route as Partial<Record<keyof VenueRouteFact, unknown>>;
    const quoteMint = nonEmptyText(fact.quoteMint, "route quoteMint");
    if (quoteMint === mint) {
      throw new Error("a route must pair the token with a different quote mint");
    }
    return {
      venue: nonEmptyText(fact.venue, "route venue"),
      pool: nonEmptyText(fact.pool, "route pool"),
      quoteMint,
      liquidity: checkedFact(fact.liquidity, "liquidity", liquidityValue),
      venueFeeBps: checkedFact(fact.venueFeeBps, "venue fee", feeValue),
      barkFeeBps: BARK_POOL_FEE_BPS,
    };
  });

  pools.sort(byVenueThenPool);
  pools.forEach((line, position) => {
    const next = pools[position + 1];
    if (next !== undefined && byVenueThenPool(line, next) === 0) {
      throw new Error("venue pool " + line.venue + " " + line.pool + " is listed twice");
    }
  });

  const liquidity = (line: VenuePoolLine): PoolFact<unknown> => line.liquidity;
  const venueFee = (line: VenuePoolLine): PoolFact<unknown> => line.venueFeeBps;
  return {
    mint,
    status: pools.length === 0 ? "none-observed" : "listed",
    pools,
    barkFee: { bps: BARK_POOL_FEE_BPS, basis: "zero-fee-policy" },
    coverage: {
      pools: pools.length,
      liquidityObserved: countStatus(pools, liquidity, "observed"),
      liquidityUnknown: countStatus(pools, liquidity, "unknown"),
      liquidityUnavailable: countStatus(pools, liquidity, "unavailable"),
      venueFeeObserved: countStatus(pools, venueFee, "observed"),
      venueFeeUnknown: countStatus(pools, venueFee, "unknown"),
      venueFeeUnavailable: countStatus(pools, venueFee, "unavailable"),
    },
  };
}
