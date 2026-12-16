/**
 * Wash-trade and round-trip detection.
 *
 * A round trip here is a buy followed by a sell of similar base size, inside a
 * time window, by one wallet or by wallets the caller has clustered together
 * (see clusters.ts: shared funding and co-signing). Matching uses exact integer
 * arithmetic over base units and named thresholds; nothing comes from an
 * opaque score, so every flagged trade can be shown next to the rule it met.
 *
 * Evidence, not proof. A trader may buy and sell back quickly for honest
 * reasons, and a cluster is an association, not a person. Each round trip
 * carries the two trades that formed it, and every leg that could not be
 * examined is counted. A report with gaps, or one where any examined wallet
 * is in no supplied cluster, says "unknown" rather than "none": missing
 * evidence never reads as clean.
 *
 * The share of volume is a lower bound over the supplied legs. Split exits
 * (one buy, several smaller sells), sell-first round trips and links the
 * cluster evidence does not hold are not matched.
 */

import type { WalletCluster } from "./clusters.js";
import { denominationKey, quoteDenomination, type Denominated, type Denomination } from "@bark/solana";

/** One indexed trade. Absent and null fields both mean "not established by the source". */
export interface WashTradeLeg {
  /**
   * Stable occurrence identity from the evidence producer (for example the
   * signature and event index). A replayed row must reuse the original identity.
   */
  id: string;
  /** Signing wallet. Missing means the source did not attribute the trade. */
  trader?: string | null;
  side?: "buy" | "sell" | null;
  /** Exact token base units. */
  baseSize?: bigint | null;
  /** Exact quote base units, in the denomination given by quoteMint and quoteDecimals. */
  quoteSize?: bigint | null;
  quoteMint?: string | null;
  quoteDecimals?: number | null;
  /** Unix seconds. */
  blockTime?: number | null;
  slot?: number | null;
  /** Position of the transaction inside the block. */
  transactionIndex?: number | null;
  /** Event position inside the transaction. */
  index?: number | null;
}

export interface WashTradeOptions {
  /** Maximum seconds from the buy to the sell, inclusive. Default 300. */
  windowSeconds?: number;
  /** Maximum base-size difference in basis points of the larger leg, inclusive. Default 500n (5%). */
  sizeToleranceBps?: bigint;
  /** Legs below this many base units are dust: counted, never paired. Default 1n (only zero-size legs). */
  minBaseSize?: bigint;
  /**
   * Wallet clusters, for example WalletClusterer.clusters(). Undefined or null
   * means no cluster evidence was supplied. A wallet counts as looked up only
   * when a supplied cluster lists it: WalletClusterer lists only wallets with a
   * recorded link, so an empty array, or a wallet missing from every cluster,
   * is a wallet whose links were never established, and its cross-wallet round
   * trips stay unknown. To state "looked up, no links", pass that wallet as a
   * one-wallet cluster.
   */
  clusters?: ReadonlyArray<Pick<WalletCluster, "id" | "wallets">> | null;
}

export type RoundTripRelation = "same-wallet" | "same-cluster";

export interface RoundTripLeg {
  id: string;
  trader: string;
  baseSize: bigint;
  /** Null when the quote amount or its denomination is not established. */
  quote: Denominated | null;
  blockTime: number;
  slot: number | null;
  transactionIndex: number | null;
  index: number | null;
}

export interface RoundTrip {
  relation: RoundTripRelation;
  /** Supplied cluster holding the trader(s); null when the wallet is in no cluster. */
  cluster: string | null;
  buy: RoundTripLeg;
  sell: RoundTripLeg;
  /** Sell block time minus buy block time. */
  gapSeconds: number;
  /** Base-size difference in basis points of the larger leg, rounded down. */
  sizeDifferenceBps: bigint;
  /** False when the data cannot show that the buy came first (same second, no chain order). */
  orderEstablished: boolean;
  reasons: string[];
}

/** Round-trip volume against the volume of every supplied leg, in one unit. */
export interface WashVolume {
  /** Both legs of every reported round trip. */
  affected: bigint;
  total: bigint;
  /** affected / total in basis points, rounded down; null when total is zero. */
  shareBps: bigint | null;
}

export type WashFinding = "observed" | "none-observed" | "unknown";

export interface WashTradeReport {
  /**
   * observed: at least one round trip. none-observed: at least one leg was
   * examined and every nondust leg was, every examined trader is in a supplied
   * cluster, and no round trip was found under these thresholds. unknown:
   * anything less, including no legs. none-observed is not a safety verdict.
   */
  finding: WashFinding;
  roundTrips: RoundTrip[];
  /** Wallets in at least one round trip, sorted. */
  wallets: string[];
  /** Distinct legs after replayed rows are folded. */
  legs: number;
  /** Replayed rows (same identity, same content) counted once. */
  replayed: number;
  /** Legs eligible for pairing. */
  examined: number;
  /**
   * Legs not examined, each counted once under the first gap found, in this
   * order: no trader, no side, no base amount, no block time, dust.
   * examined plus these five equals legs.
   */
  unattributed: number;
  sideUnknown: number;
  amountMissing: number;
  timeMissing: number;
  dust: number;
  clusterEvidence: "supplied" | "not-supplied";
  /**
   * Distinct traders of examined legs that no supplied cluster lists (all of
   * them when no clusters were supplied). Their cross-wallet round trips were
   * not examined.
   */
  clusterUncovered: number;
  /** Null when any leg lacks a base amount, or there are no legs. */
  baseVolume: WashVolume | null;
  baseUnavailable: "missing-amount" | "no-trades" | null;
  /** Only when every leg has an exact quote amount in one known denomination. */
  quoteVolume: (WashVolume & Denomination) | null;
  quoteUnavailable: "mixed-denomination" | "unknown-denomination" | "missing-amount" | "no-trades" | null;
  /** Plain-language limits of this report. */
  limits: string[];
}

interface Pairable {
  leg: WashTradeLeg;
  trader: string;
  side: "buy" | "sell";
  baseSize: bigint;
  blockTime: number;
}

const BPS = 10_000n;

function present<T>(value: T | null | undefined): value is T {
  return value !== undefined && value !== null;
}

function requireOrdinal(name: string, value: unknown): void {
  if (present(value) && (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)) {
    throw new RangeError(name + " must be a nonnegative safe integer");
  }
}

function requireUnits(name: string, value: unknown): void {
  if (present(value) && (typeof value !== "bigint" || value < 0n)) {
    throw new RangeError(name + " must be nonnegative bigint units");
  }
}

/** Reject supplied values that are present but invalid; absent values stay unknown. */
function checkLeg(leg: WashTradeLeg): void {
  if (typeof leg !== "object" || leg === null) throw new TypeError("trade leg must be an object");
  if (typeof leg.id !== "string" || leg.id.trim().length === 0) throw new TypeError("trade occurrence identity must be nonempty");
  if (present(leg.trader) && (typeof leg.trader !== "string" || leg.trader.trim().length === 0)) {
    throw new TypeError("trader must be a nonempty string when present");
  }
  if (present(leg.side) && leg.side !== "buy" && leg.side !== "sell") throw new TypeError("side must be buy or sell when present");
  requireUnits("baseSize", leg.baseSize);
  requireUnits("quoteSize", leg.quoteSize);
  requireOrdinal("blockTime", leg.blockTime);
  requireOrdinal("slot", leg.slot);
  requireOrdinal("transactionIndex", leg.transactionIndex);
  requireOrdinal("index", leg.index);
}

function sameLeg(a: WashTradeLeg, b: WashTradeLeg): boolean {
  const field = (value: unknown): unknown => (value === undefined ? null : value);
  return field(a.trader) === field(b.trader) && field(a.side) === field(b.side)
    && field(a.baseSize) === field(b.baseSize) && field(a.quoteSize) === field(b.quoteSize)
    && field(a.quoteMint) === field(b.quoteMint) && field(a.quoteDecimals) === field(b.quoteDecimals)
    && field(a.blockTime) === field(b.blockTime) && field(a.slot) === field(b.slot)
    && field(a.transactionIndex) === field(b.transactionIndex) && field(a.index) === field(b.index);
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function ordinal(value: number | null | undefined): number {
  return present(value) ? value : Infinity;
}

/** A total order: time, then chain position (unknown positions last), then identity. */
function compareLegs(a: WashTradeLeg, b: WashTradeLeg): number {
  return ordinal(a.blockTime) - ordinal(b.blockTime)
    || ordinal(a.slot) - ordinal(b.slot)
    || ordinal(a.transactionIndex) - ordinal(b.transactionIndex)
    || ordinal(a.index) - ordinal(b.index)
    || compareText(a.id, b.id);
}

/** True only when the supplied data establishes that a happened before b. Slots outrank block time. */
function knownBefore(a: Pairable, b: Pairable): boolean {
  const x = a.leg;
  const y = b.leg;
  if (present(x.slot) && present(y.slot)) {
    if (x.slot !== y.slot) return x.slot < y.slot;
    if (!present(x.transactionIndex) || !present(y.transactionIndex)) return false;
    if (x.transactionIndex !== y.transactionIndex) return x.transactionIndex < y.transactionIndex;
    return present(x.index) && present(y.index) && x.index < y.index;
  }
  return a.blockTime < b.blockTime;
}

function difference(a: bigint, b: bigint): bigint {
  return a > b ? a - b : b - a;
}

function larger(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

function volume(affected: bigint, total: bigint): WashVolume {
  return { affected, total, shareBps: total === 0n ? null : (affected * BPS) / total };
}

function quoteOf(leg: WashTradeLeg): Denominated | null {
  const denomination = quoteDenomination(leg.quoteMint, leg.quoteDecimals);
  return present(leg.quoteSize) && denominationKey(denomination) !== null
    ? { ...denomination, amount: leg.quoteSize }
    : null;
}

function tripLeg(item: Pairable): RoundTripLeg {
  const { leg } = item;
  return {
    id: leg.id,
    trader: item.trader,
    baseSize: item.baseSize,
    quote: quoteOf(leg),
    blockTime: item.blockTime,
    slot: leg.slot ?? null,
    transactionIndex: leg.transactionIndex ?? null,
    index: leg.index ?? null,
  };
}

function plural(count: number, noun: string): string {
  return count + " " + noun + (count === 1 ? "" : "s");
}

function checkOptions(options: WashTradeOptions): { windowSeconds: number; tolerance: bigint; minBaseSize: bigint } {
  const windowSeconds = options.windowSeconds ?? 300;
  const tolerance = options.sizeToleranceBps ?? 500n;
  const minBaseSize = options.minBaseSize ?? 1n;
  if (!Number.isSafeInteger(windowSeconds) || windowSeconds < 0) throw new RangeError("windowSeconds must be a nonnegative safe integer");
  if (typeof tolerance !== "bigint" || tolerance < 0n || tolerance > BPS) throw new RangeError("sizeToleranceBps must be bigint basis points within [0, 10000]");
  if (typeof minBaseSize !== "bigint" || minBaseSize < 1n) throw new RangeError("minBaseSize must be at least 1n base unit");
  return { windowSeconds, tolerance, minBaseSize };
}

/** Wallet to cluster id. A wallet in two different clusters is contradictory evidence. */
function clusterLookup(clusters: WashTradeOptions["clusters"]): Record<string, string | undefined> {
  const lookup: Record<string, string | undefined> = Object.create(null);
  for (const cluster of clusters ?? []) {
    if (typeof cluster?.id !== "string" || cluster.id.trim().length === 0) throw new TypeError("cluster id must be nonempty");
    if (!Array.isArray(cluster.wallets)) throw new TypeError("cluster wallets must be an array");
    for (const wallet of cluster.wallets) {
      if (typeof wallet !== "string" || wallet.trim().length === 0) throw new TypeError("cluster wallet must be a nonempty string");
      const known = lookup[wallet];
      if (known !== undefined && known !== cluster.id) throw new Error("wallet appears in more than one cluster");
      lookup[wallet] = cluster.id;
    }
  }
  return lookup;
}

/**
 * Finds buy-then-sell round trips within one actor (a wallet, or the cluster
 * holding it) and reports the share of volume they account for.
 *
 * Matching is greedy and deterministic: buys in time order, each taking the
 * earliest unmatched sell of the same actor that is inside the window, within
 * the size tolerance and not established to precede the buy. The result does
 * not depend on input order. Pass the trades of one mint.
 */
export function detectWashTrades(legs: readonly WashTradeLeg[], options: WashTradeOptions = {}): WashTradeReport {
  const { windowSeconds, tolerance, minBaseSize } = checkOptions(options);
  const clusterOf = clusterLookup(options.clusters);
  const clusterEvidence = present(options.clusters) ? "supplied" : "not-supplied";

  const byId: Record<string, WashTradeLeg | undefined> = Object.create(null);
  const distinct: WashTradeLeg[] = [];
  let replayed = 0;
  for (const leg of legs) {
    checkLeg(leg);
    const known = byId[leg.id];
    if (known !== undefined) {
      if (!sameLeg(known, leg)) throw new Error("conflicting trade occurrence");
      replayed += 1;
      continue;
    }
    byId[leg.id] = leg;
    distinct.push(leg);
  }
  distinct.sort(compareLegs);

  let unattributed = 0;
  let sideUnknown = 0;
  let amountMissing = 0;
  let timeMissing = 0;
  let dust = 0;
  let clusterUncovered = 0;
  const uncovered: Record<string, true | undefined> = Object.create(null);
  const groups: Record<string, Pairable[] | undefined> = Object.create(null);
  for (const leg of distinct) {
    if (!present(leg.trader)) unattributed += 1;
    else if (!present(leg.side)) sideUnknown += 1;
    else if (!present(leg.baseSize)) amountMissing += 1;
    else if (!present(leg.blockTime)) timeMissing += 1;
    else if (leg.baseSize < minBaseSize) dust += 1;
    else {
      const cluster = clusterOf[leg.trader];
      if (cluster === undefined && uncovered[leg.trader] === undefined) {
        uncovered[leg.trader] = true;
        clusterUncovered += 1;
      }
      const actor = cluster === undefined ? "wallet:" + leg.trader : "cluster:" + cluster;
      const group = groups[actor] ?? [];
      group.push({ leg, trader: leg.trader, side: leg.side, baseSize: leg.baseSize, blockTime: leg.blockTime });
      groups[actor] = group;
    }
  }

  const roundTrips: RoundTrip[] = [];
  for (const actor of Object.keys(groups).sort()) {
    const group = groups[actor] as Pairable[];
    const taken = group.map(() => false);
    for (let i = 0; i < group.length; i += 1) {
      const buy = group[i] as Pairable;
      if (buy.side !== "buy" || taken[i]) continue;
      // Same-second legs sorted before the buy may still follow it on chain.
      let start = i;
      while (start > 0 && (group[start - 1] as Pairable).blockTime === buy.blockTime) start -= 1;
      for (let j = start; j < group.length; j += 1) {
        const sell = group[j] as Pairable;
        const gapSeconds = sell.blockTime - buy.blockTime;
        if (gapSeconds > windowSeconds) break;
        if (j === i || taken[j] || sell.side !== "sell" || knownBefore(sell, buy)) continue;
        const gap = difference(buy.baseSize, sell.baseSize);
        const scale = larger(buy.baseSize, sell.baseSize);
        if (gap * BPS > tolerance * scale) continue;
        taken[i] = true;
        taken[j] = true;
        const sameWallet = buy.trader === sell.trader;
        const sizeDifferenceBps = (gap * BPS) / scale;
        const orderEstablished = knownBefore(buy, sell);
        const reasons = [
          sameWallet ? "same wallet" : "clustered wallets",
          "sold " + gapSeconds + " s after buying",
          "base sizes differ by " + sizeDifferenceBps + " bps",
        ];
        if (!orderEstablished) reasons.push("buy-before-sell order not established");
        roundTrips.push({
          relation: sameWallet ? "same-wallet" : "same-cluster",
          cluster: clusterOf[buy.trader] ?? null,
          buy: tripLeg(buy),
          sell: tripLeg(sell),
          gapSeconds,
          sizeDifferenceBps,
          orderEstablished,
          reasons,
        });
        break;
      }
    }
  }
  roundTrips.sort((a, b) => compareLegs(a.buy, b.buy) || compareLegs(a.sell, b.sell));

  const tripLegs = roundTrips.flatMap(trip => [trip.buy, trip.sell]);
  const wallets = tripLegs.map(leg => leg.trader)
    .sort(compareText)
    .filter((wallet, position, sorted) => position === 0 || sorted[position - 1] !== wallet);

  let baseVolume: WashVolume | null = null;
  let baseUnavailable: WashTradeReport["baseUnavailable"] = null;
  if (distinct.length === 0) baseUnavailable = "no-trades";
  else if (distinct.some(leg => !present(leg.baseSize))) baseUnavailable = "missing-amount";
  else {
    const total = distinct.reduce((sum, leg) => sum + (leg.baseSize as bigint), 0n);
    baseVolume = volume(tripLegs.reduce((sum, leg) => sum + leg.baseSize, 0n), total);
  }

  let quoteVolume: WashTradeReport["quoteVolume"] = null;
  let quoteUnavailable: WashTradeReport["quoteUnavailable"] = null;
  const denominations = distinct.map(leg => quoteDenomination(leg.quoteMint, leg.quoteDecimals));
  const keys = denominations.map(denominationKey);
  const first = denominations[0];
  if (first === undefined) quoteUnavailable = "no-trades";
  else if (keys.some(key => key === null)) quoteUnavailable = "unknown-denomination";
  else if (keys.some(key => key !== keys[0])) quoteUnavailable = "mixed-denomination";
  else if (distinct.some(leg => !present(leg.quoteSize))) quoteUnavailable = "missing-amount";
  else {
    const total = distinct.reduce((sum, leg) => sum + (leg.quoteSize as bigint), 0n);
    const affected = tripLegs.reduce((sum, leg) => sum + (leg.quote as Denominated).amount, 0n);
    quoteVolume = { mint: first.mint, decimals: first.decimals, ...volume(affected, total) };
  }

  const examined = distinct.length - unattributed - sideUnknown - amountMissing - timeMissing - dust;
  const gaps = unattributed + sideUnknown + amountMissing + timeMissing;
  const limits: string[] = [];
  if (distinct.length === 0) limits.push("no trades supplied");
  if (unattributed > 0) limits.push(plural(unattributed, "leg") + " without a trader not examined");
  if (sideUnknown > 0) limits.push(plural(sideUnknown, "leg") + " without a side not examined");
  if (amountMissing > 0) limits.push(plural(amountMissing, "leg") + " without a base amount not examined");
  if (timeMissing > 0) limits.push(plural(timeMissing, "leg") + " without a block time not examined");
  if (dust > 0) limits.push(plural(dust, "dust leg") + " below " + minBaseSize + " base units not paired");
  if (replayed > 0) limits.push(plural(replayed, "replayed row") + " counted once");
  if (clusterEvidence === "not-supplied") limits.push("no cluster evidence supplied: only same-wallet round trips examined");
  else if (clusterUncovered > 0) {
    limits.push(plural(clusterUncovered, "trader") + " in no supplied cluster: cross-wallet round trips not examined for them");
  }
  limits.push("buy-then-sell pairs only, within " + windowSeconds + " s and " + tolerance + " bps; the share is a lower bound");

  const finding: WashFinding = roundTrips.length > 0 ? "observed"
    : examined > 0 && gaps === 0 && clusterEvidence === "supplied" && clusterUncovered === 0 ? "none-observed"
      : "unknown";

  return {
    finding,
    roundTrips,
    wallets,
    legs: distinct.length,
    replayed,
    examined,
    unattributed,
    sideUnknown,
    amountMissing,
    timeMissing,
    dust,
    clusterEvidence,
    clusterUncovered,
    baseVolume,
    baseUnavailable,
    quoteVolume,
    quoteUnavailable,
    limits,
  };
}
