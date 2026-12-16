/** Organic trending score over observed window stats. Pure: no clock, no I/O.
 *
 * The score is activity, not safety, quality, endorsement or a prediction.
 * There is deliberately no paid, sponsored, plan or manual boost input: the
 * stats types carry only observed activity, unknown fields are never read,
 * and the policy is global (one set of weights for every token).
 */
import type { CanonicalTokenId } from "@bark/project";

export const TRENDING_DISCLOSURE =
  "organic activity ranking: no paid, sponsored or manual placement; not a safety or quality signal" as const;
/** Exact integer arithmetic; every quotient is rounded down. */
export const TRENDING_FORMULA = "score = (wGrowth * volumeGrowth + wBuyers * uniqueBuyers) / (wGrowth + wBuyers) * ageDecay; volumeGrowth = currentEffective / (currentEffective + previousEffective); effective = min(volume, 2 * (volume - largestWalletVolume)); uniqueBuyers = min(buyers, buyerSaturation) / buyerSaturation; ageDecay = halfLife / (halfLife + age); parts per million, rounded down" as const;
/** Component and score scale: 1_000_000 = 1. */
export const TRENDING_PPM = 1_000_000;
const PPM = 1_000_000n;
const MAX_WEIGHT = 1_000;
const MAX_SECONDS = 31_536_000; // one year, bounds every window/half-life
const MAX_COUNT = 1_000_000_000;
// Bound reference arithmetic like candles.ts; reject over-wide quantities rather than truncate them.
const MAX_AMOUNT = 10n ** 128n - 1n;
const MAX_FLOOR_MINTS = 1_000;

export class TrendingInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrendingInputError";
  }
}

export interface TrendingWeights {
  readonly volumeGrowth: number;
  readonly uniqueBuyers: number;
}

/** Host policy. Every value is in the output so the list explains itself. */
export interface TrendingPolicy {
  /** Length of the current window and of the equal previous window, seconds. */
  readonly windowSeconds: number;
  readonly weights: TrendingWeights;
  /** Unique buyers at which the buyer component is full. */
  readonly buyerSaturation: number;
  /** Token age at which the age decay is one half. */
  readonly ageHalfLifeSeconds: number;
  /** At least 2: one wallet alone never trends. */
  readonly minUniqueBuyers: number;
  readonly minTrades: number;
  /** Least current effective volume that can trend, raw units per quote mint
   * (raw units differ per mint). Growth alone is blind to size, so dust volume
   * would otherwise read as all-new. A mint with no floor here is excluded. */
  readonly minCurrentEffectiveVolumeQuote: Readonly<Record<string, bigint>>;
}

/** Reference values for tests and previews, not owner-approved product numbers.
 * No quote mint has a volume floor here, so this policy alone scores nothing:
 * a host configures the per-mint floors. */
export const DEFAULT_TRENDING_POLICY: TrendingPolicy = Object.freeze({
  windowSeconds: 3_600,
  weights: Object.freeze({ volumeGrowth: 1, uniqueBuyers: 1 }),
  buyerSaturation: 50,
  ageHalfLifeSeconds: 86_400,
  minUniqueBuyers: 3,
  minTrades: 5,
  minCurrentEffectiveVolumeQuote: Object.freeze({}),
});

/** Observed volume in one window. Raw quote units, buys and sells, never USD.
 * Null means unknown; a window with no trades is 0n with a null mint. */
export interface TrendingVolumeWindow {
  readonly volumeQuote: bigint | null;
  /** The largest quote volume one wallet traded in this window (buys and sells). */
  readonly largestWalletVolumeQuote: bigint | null;
  readonly quoteMint: string | null;
}

export interface TrendingCurrentWindow extends TrendingVolumeWindow {
  readonly trades: number | null;
  /** Distinct buying wallets. Wallets, not people: splitting across wallets is not detected here. */
  readonly uniqueBuyers: number | null;
}

/** Stats for [asOf - window, asOf) and [asOf - 2 * window, asOf - window). */
export interface TrendingTokenStats {
  readonly asset: CanonicalTokenId;
  /** First observation of the token (creation or first trade), Unix seconds. */
  readonly firstObservedAt: number | null;
  readonly current: TrendingCurrentWindow;
  readonly previous: TrendingVolumeWindow;
}

export type TrendingExclusionReason =
  | "unknown-age"
  | "unknown-volume"
  | "unknown-trades"
  | "unknown-buyers"
  | "unknown-denomination"
  | "mixed-denomination"
  | "no-current-volume"
  | "concentrated-volume"
  | "too-few-unique-buyers"
  | "too-few-trades"
  | "unknown-volume-floor"
  | "too-little-volume";

export interface TrendingComponents {
  /** Current share of both windows' effective volume; 500_000 is flat, 1_000_000 is all new. */
  readonly volumeGrowthPpm: number;
  readonly uniqueBuyersPpm: number;
  readonly ageDecayPpm: number;
}

export interface TrendingBasis {
  readonly currentVolumeQuote: bigint;
  readonly currentEffectiveVolumeQuote: bigint;
  readonly previousVolumeQuote: bigint;
  readonly previousEffectiveVolumeQuote: bigint;
  readonly quoteMint: string;
  readonly uniqueBuyers: number;
  readonly trades: number;
  readonly ageSeconds: number;
}

export type TrendingScore =
  | { readonly status: "scored"; readonly asset: CanonicalTokenId; readonly scorePpm: number;
      readonly components: TrendingComponents; readonly basis: TrendingBasis }
  | { readonly status: "excluded"; readonly asset: CanonicalTokenId;
      readonly reasons: readonly TrendingExclusionReason[] };

export interface TrendingEntry {
  readonly rank: number;
  readonly asset: CanonicalTokenId;
  readonly scorePpm: number;
  readonly components: TrendingComponents;
  readonly basis: TrendingBasis;
}

export interface TrendingExclusion {
  readonly asset: CanonicalTokenId;
  readonly reasons: readonly TrendingExclusionReason[];
}

export interface TrendingList {
  readonly asOf: number;
  /** Half-open windows, Unix seconds. */
  readonly current: { readonly from: number; readonly to: number };
  readonly previous: { readonly from: number; readonly to: number };
  readonly policy: TrendingPolicy;
  readonly formula: typeof TRENDING_FORMULA;
  readonly placement: "organic";
  readonly disclosure: typeof TRENDING_DISCLOSURE;
  readonly entries: readonly TrendingEntry[];
  readonly excluded: readonly TrendingExclusion[];
}

function fail(message: string): never {
  throw new TrendingInputError(message);
}
function plainText(value: unknown, maxLength = 512): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
}
function whole(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}
function optionalWhole(value: unknown): boolean {
  return value === null || whole(value, 0, MAX_COUNT);
}
function optionalAmount(value: unknown): boolean {
  return value === null || (typeof value === "bigint" && value >= 0n && value <= MAX_AMOUNT);
}

function checkedFloors(value: unknown): Readonly<Record<string, bigint>> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > MAX_FLOOR_MINTS) return null;
  for (const [mint, floor] of entries)
    if (!plainText(mint, 128) || typeof floor !== "bigint" || floor < 1n || floor > MAX_AMOUNT) return null;
  return Object.freeze(Object.fromEntries(entries) as Record<string, bigint>);
}

function checkedPolicy(policy: TrendingPolicy): TrendingPolicy {
  const weights = policy?.weights;
  const floors = checkedFloors(policy?.minCurrentEffectiveVolumeQuote);
  if (!policy || !weights || !floors || !whole(policy.windowSeconds, 1, MAX_SECONDS) ||
      !whole(weights.volumeGrowth, 0, MAX_WEIGHT) || !whole(weights.uniqueBuyers, 0, MAX_WEIGHT) ||
      weights.volumeGrowth + weights.uniqueBuyers === 0 ||
      !whole(policy.buyerSaturation, 1, MAX_COUNT) || !whole(policy.ageHalfLifeSeconds, 1, MAX_SECONDS) ||
      !whole(policy.minUniqueBuyers, 2, MAX_COUNT) || !whole(policy.minTrades, 1, MAX_COUNT))
    return fail("invalid trending policy");
  return Object.freeze({
    windowSeconds: policy.windowSeconds,
    weights: Object.freeze({ volumeGrowth: weights.volumeGrowth, uniqueBuyers: weights.uniqueBuyers }),
    buyerSaturation: policy.buyerSaturation,
    ageHalfLifeSeconds: policy.ageHalfLifeSeconds,
    minUniqueBuyers: policy.minUniqueBuyers,
    minTrades: policy.minTrades,
    minCurrentEffectiveVolumeQuote: floors,
  });
}

function checkedAsset(asset: CanonicalTokenId): CanonicalTokenId {
  if (!asset || !plainText(asset.chain, 128) || !plainText(asset.address, 128)) return fail("invalid trending asset");
  return { chain: asset.chain, address: asset.address };
}

function checkedVolume(window: TrendingVolumeWindow, label: string): void {
  if (!window || !optionalAmount(window.volumeQuote) || !optionalAmount(window.largestWalletVolumeQuote) ||
      (window.quoteMint !== null && !plainText(window.quoteMint, 128)))
    fail(`invalid trending ${label} window`);
  const { volumeQuote, largestWalletVolumeQuote } = window;
  if (volumeQuote !== null && largestWalletVolumeQuote !== null &&
      (largestWalletVolumeQuote > volumeQuote || (volumeQuote > 0n && largestWalletVolumeQuote === 0n)))
    fail(`inconsistent trending ${label} wallet volume`);
}

function checkedAsOf(asOf: number, policy: TrendingPolicy): void {
  if (!whole(asOf, 2 * policy.windowSeconds, Number.MAX_SAFE_INTEGER)) fail("invalid trending asOf");
}

/** Volume a single wallet can move counts at most as much as every other wallet together. */
function effectiveVolume(volume: bigint, largestWallet: bigint): bigint {
  const others = volume - largestWallet;
  return volume < 2n * others ? volume : 2n * others;
}

function scoreChecked(stats: TrendingTokenStats, asOf: number, policy: TrendingPolicy): TrendingScore {
  if (!stats) return fail("invalid trending stats");
  const asset = checkedAsset(stats.asset);
  const { current, previous, firstObservedAt } = stats;
  checkedVolume(current, "current");
  checkedVolume(previous, "previous");
  if (!optionalWhole(current.trades) || !optionalWhole(current.uniqueBuyers) ||
      (firstObservedAt !== null && !whole(firstObservedAt, 0, Number.MAX_SAFE_INTEGER)))
    return fail("invalid trending current window");
  if (current.trades !== null && current.uniqueBuyers !== null && current.uniqueBuyers > current.trades)
    return fail("inconsistent trending buyer count");
  if (current.trades === 0 && current.volumeQuote !== null && current.volumeQuote > 0n)
    return fail("inconsistent trending trade count");

  const reasons: TrendingExclusionReason[] = [];
  // A future first observation is not a known age (as marketAge).
  if (firstObservedAt === null || firstObservedAt > asOf) reasons.push("unknown-age");
  const cv = current.volumeQuote, cl = current.largestWalletVolumeQuote;
  const pv = previous.volumeQuote, pl = previous.largestWalletVolumeQuote;
  if (cv === null || cl === null || pv === null || pl === null) reasons.push("unknown-volume");
  if (current.trades === null) reasons.push("unknown-trades");
  if (current.uniqueBuyers === null) reasons.push("unknown-buyers");
  if ((cv !== null && cv > 0n && current.quoteMint === null) || (pv !== null && pv > 0n && previous.quoteMint === null))
    reasons.push("unknown-denomination");
  if (current.quoteMint !== null && previous.quoteMint !== null && current.quoteMint !== previous.quoteMint)
    reasons.push("mixed-denomination");
  if (cv === 0n) reasons.push("no-current-volume");
  const currentEffective = cv !== null && cl !== null ? effectiveVolume(cv, cl) : null;
  if (cv !== null && cv > 0n && currentEffective === 0n) reasons.push("concentrated-volume");
  if (current.uniqueBuyers !== null && current.uniqueBuyers < policy.minUniqueBuyers) reasons.push("too-few-unique-buyers");
  if (current.trades !== null && current.trades < policy.minTrades) reasons.push("too-few-trades");
  if (currentEffective !== null && currentEffective > 0n && current.quoteMint !== null) {
    const floors = policy.minCurrentEffectiveVolumeQuote;
    if (!Object.hasOwn(floors, current.quoteMint)) reasons.push("unknown-volume-floor");
    else if (currentEffective < floors[current.quoteMint]) reasons.push("too-little-volume");
  }
  if (reasons.length > 0 || firstObservedAt === null || cv === null || pv === null || pl === null ||
      currentEffective === null || current.trades === null || current.uniqueBuyers === null || current.quoteMint === null)
    return { status: "excluded", asset, reasons: Object.freeze(reasons) };

  const previousEffective = effectiveVolume(pv, pl);
  const volumeGrowthPpm = Number(currentEffective * PPM / (currentEffective + previousEffective));
  const buyers = Math.min(current.uniqueBuyers, policy.buyerSaturation);
  const uniqueBuyersPpm = Math.floor(buyers * TRENDING_PPM / policy.buyerSaturation);
  const ageSeconds = asOf - firstObservedAt;
  // Every numerator below stays under 2^51 (policy bounds), so a Number
  // quotient rounded down equals the exact integer floor.
  const ageDecayPpm = Math.floor(policy.ageHalfLifeSeconds * TRENDING_PPM / (policy.ageHalfLifeSeconds + ageSeconds));
  const { volumeGrowth, uniqueBuyers } = policy.weights;
  const weighted = volumeGrowth * volumeGrowthPpm + uniqueBuyers * uniqueBuyersPpm;
  const scorePpm = Math.floor(weighted * ageDecayPpm / ((volumeGrowth + uniqueBuyers) * TRENDING_PPM));
  return {
    status: "scored", asset, scorePpm,
    components: Object.freeze({ volumeGrowthPpm, uniqueBuyersPpm, ageDecayPpm }),
    basis: Object.freeze({
      currentVolumeQuote: cv, currentEffectiveVolumeQuote: currentEffective,
      previousVolumeQuote: pv, previousEffectiveVolumeQuote: previousEffective,
      quoteMint: current.quoteMint, uniqueBuyers: current.uniqueBuyers, trades: current.trades, ageSeconds,
    }),
  };
}

/** Score one token, or say why it is excluded. Malformed input throws; missing data excludes. */
export function scoreTrendingToken(
  stats: TrendingTokenStats, asOf: number, policy: TrendingPolicy = DEFAULT_TRENDING_POLICY,
): TrendingScore {
  const checked = checkedPolicy(policy);
  checkedAsOf(asOf, checked);
  return scoreChecked(stats, asOf, checked);
}

function assetKey(asset: CanonicalTokenId): string {
  return asset.chain + "\u0000" + asset.address;
}
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Rank tokens by score (descending), ties by chain then address. Excluded
 * tokens are listed with every reason, in input order. */
export function rankTrending(
  tokens: readonly TrendingTokenStats[], asOf: number, policy: TrendingPolicy = DEFAULT_TRENDING_POLICY,
): TrendingList {
  if (!Array.isArray(tokens)) return fail("invalid trending token list");
  const checked = checkedPolicy(policy);
  checkedAsOf(asOf, checked);
  const scores = tokens.map(stats => scoreChecked(stats, asOf, checked));
  const keys = scores.map(score => assetKey(score.asset)).sort(compareText);
  for (let i = 1; i < keys.length; i += 1) if (keys[i] === keys[i - 1]) fail("duplicate trending asset");

  const scored = scores.flatMap(score => score.status === "scored" ? [score] : []);
  scored.sort((a, b) => b.scorePpm - a.scorePpm ||
    compareText(a.asset.chain, b.asset.chain) || compareText(a.asset.address, b.asset.address));
  const w = checked.windowSeconds;
  return {
    asOf,
    current: { from: asOf - w, to: asOf },
    previous: { from: asOf - 2 * w, to: asOf - w },
    policy: checked,
    formula: TRENDING_FORMULA,
    placement: "organic",
    disclosure: TRENDING_DISCLOSURE,
    entries: scored.map((score, i) => ({
      rank: i + 1, asset: score.asset, scorePpm: score.scorePpm, components: score.components, basis: score.basis,
    })),
    excluded: scores.flatMap(score => score.status === "excluded" ? [{ asset: score.asset, reasons: score.reasons }] : []),
  };
}
