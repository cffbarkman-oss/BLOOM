/**
 * Developer / creator history.
 *
 * "Collapsed" is deliberately simple and auditable: a launch whose current
 * market cap fell to a small fraction of its peak. No hidden model, no
 * provider-specific score - so the terminal can explain every number.
 */

export interface LaunchRecord {
  mint: string;
  /** Unix milliseconds. */
  createdAt: number;
  /** Highest observed market cap. Zero or less means no peak was observed. */
  peakMarketCap: bigint;
  /** Current market cap, a nonnegative bigint. A negative value is rejected, never read as collapsed. */
  currentMarketCap: bigint;
  /** true or false when observed; null or absent when unknown (never read as false). */
  graduated?: boolean | null;
  liquidityUsd?: number;
}

export interface DevProfileOptions {
  /**
   * Fraction of the peak at or below which a launch counts as collapsed. Default 0.05.
   * It must be a finite number from 0 to 1. Applied at 1 bps resolution: rounded to the nearest 0.0001.
   * Anything else (NaN, Infinity, below 0, above 1, or a non-number) throws DevHistoryError.
   */
  collapseRatio?: number;
  /**
   * Ignore launches whose peak was too small to be meaningful. Default 0n. Must be a bigint.
   * A negative minimum also keeps launches with a negative "no peak observed" value,
   * which are then counted in outcomeUnknown.
   */
  minPeakMarketCap?: bigint;
}

export interface DevProfile {
  creator: string;
  /** Launches kept after the minimum-peak filter. */
  launches: number;
  /** Launches observed as graduated. */
  graduated: number;
  /** Launches whose graduation is unknown (graduated null or absent). */
  graduationUnknown: number;
  /** Launches judged collapsed; only launches with an observed peak can be. */
  collapsed: number;
  /** Launches with no observed peak market cap, so their outcome cannot be judged. */
  outcomeUnknown: number;
  /**
   * collapsed / (launches - outcomeUnknown). It is a placeholder 0 when no
   * launch outcome was judged; assessRisk then scores no creator history.
   */
  collapseRate: number;
  /** Median of the observed peaks; null when no launch has one. */
  medianPeakMarketCap: number | null;
  flags: string[];
}

/** Invalid input to isCollapsed or buildDevProfile. Bad input fails closed; it is never scored. */
export class DevHistoryError extends Error {
  public override readonly name = "DevHistoryError";
}

const DEFAULT_COLLAPSE_RATIO = 0.05;
const BPS_PER_UNIT = 10_000;

function checkOptions(options: unknown): asserts options is DevProfileOptions {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new DevHistoryError("options must be an object");
  }
}

/** The collapse ratio in whole basis points, 0 to 10,000; throws on anything but a finite number in [0, 1]. */
function collapseRatioBps(options: DevProfileOptions): bigint {
  const ratio: unknown = options.collapseRatio;
  if (ratio === undefined) {
    return BigInt(Math.round(DEFAULT_COLLAPSE_RATIO * BPS_PER_UNIT));
  }
  if (typeof ratio !== "number" || !Number.isFinite(ratio) || ratio < 0 || ratio > 1) {
    throw new DevHistoryError("options.collapseRatio must be a finite number from 0 to 1");
  }
  return BigInt(Math.round(ratio * BPS_PER_UNIT));
}

function checkMinPeak(options: DevProfileOptions): bigint {
  const minPeak: unknown = options.minPeakMarketCap;
  if (minPeak === undefined) {
    return 0n;
  }
  if (typeof minPeak !== "bigint") {
    throw new DevHistoryError("options.minPeakMarketCap must be a bigint");
  }
  return minPeak;
}

function checkLaunch(launch: unknown, what: string): asserts launch is LaunchRecord {
  if (typeof launch !== "object" || launch === null) {
    throw new DevHistoryError(what + " must be a launch record");
  }
  const { peakMarketCap, currentMarketCap } = launch as Partial<LaunchRecord>;
  if (typeof peakMarketCap !== "bigint") {
    throw new DevHistoryError(what + ".peakMarketCap must be a bigint");
  }
  if (typeof currentMarketCap !== "bigint" || currentMarketCap < 0n) {
    throw new DevHistoryError(what + ".currentMarketCap must be a nonnegative bigint");
  }
}

/**
 * Exact integer rule, no floating point. As current is an integer and peak is positive,
 * current <= floor(peak * bps / 10,000) is the same as current <= peak * bps / 10,000.
 */
function collapsedAt(launch: LaunchRecord, ratioBps: bigint): boolean {
  if (launch.peakMarketCap <= 0n) {
    return false;
  }
  const floor = (launch.peakMarketCap * ratioBps) / 10_000n;
  return launch.currentMarketCap <= floor;
}

/**
 * True when the current market cap is at most collapseRatio of the peak.
 * Also false when no peak was observed (peak <= 0). That outcome is unknown,
 * and buildDevProfile counts it in outcomeUnknown, never as a survivor of the launch.
 * Throws DevHistoryError when the launch record or the options are invalid (see DevProfileOptions).
 */
export function isCollapsed(launch: LaunchRecord, options: DevProfileOptions = {}): boolean {
  checkOptions(options);
  const ratioBps = collapseRatioBps(options);
  checkLaunch(launch, "launch");
  return collapsedAt(launch, ratioBps);
}

function median(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[middle] as number;
  }
  return ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

/**
 * Aggregate one creator's launch history. Every input is checked before anything is counted:
 * a blank creator, a non-array or sparse launches array (a hole would silently drop a launch),
 * an invalid launch record or invalid options throw DevHistoryError instead of producing a profile.
 */
export function buildDevProfile(
  creator: string,
  launches: LaunchRecord[],
  options: DevProfileOptions = {},
): DevProfile {
  if (typeof creator !== "string" || creator.trim() === "") {
    throw new DevHistoryError("creator must be a nonempty string");
  }
  checkOptions(options);
  const ratioBps = collapseRatioBps(options);
  const minPeak = checkMinPeak(options);
  if (!Array.isArray(launches)) {
    throw new DevHistoryError("launches must be an array");
  }
  // Every record is checked, even one the minimum-peak filter would drop: bad input is bad input.
  for (let i = 0; i < launches.length; i += 1) {
    if (!(i in launches)) {
      throw new DevHistoryError("launches must not be sparse: launches[" + i + "] is a hole");
    }
    checkLaunch(launches[i], "launches[" + i + "]");
  }
  const relevant = launches.filter((launch) => launch.peakMarketCap >= minPeak);

  let graduated = 0;
  let graduationUnknown = 0;
  let collapsed = 0;
  let outcomeUnknown = 0;
  const peaks: number[] = [];
  for (const launch of relevant) {
    if (launch.graduated === true) {
      graduated += 1;
    } else if (launch.graduated !== false) {
      // null, absent or any non-boolean: unknown, never "did not graduate".
      graduationUnknown += 1;
    }
    if (launch.peakMarketCap <= 0n) {
      // No observed peak: neither collapsed nor survived, and no peak for the median.
      outcomeUnknown += 1;
      continue;
    }
    if (collapsedAt(launch, ratioBps)) {
      collapsed += 1;
    }
    peaks.push(Number(launch.peakMarketCap));
  }

  // Only judged outcomes enter the rate; 0 of 0 is a placeholder, not a clean history.
  const judged = relevant.length - outcomeUnknown;
  const rate = judged === 0 ? 0 : collapsed / judged;
  const flags: string[] = [];
  if (relevant.length >= 5) {
    flags.push("serial-launcher");
  }
  if (judged >= 2 && rate >= 0.5) {
    flags.push("high-collapse-rate");
  }
  // "No graduations" is a claim about every launch, so one unknown graduation withholds it.
  if (relevant.length >= 3 && graduated === 0 && graduationUnknown === 0) {
    flags.push("no-graduations");
  }
  if (relevant.length === 1 && collapsed === 1) {
    flags.push("single-collapsed-launch");
  }

  return {
    creator,
    launches: relevant.length,
    graduated,
    graduationUnknown,
    collapsed,
    outcomeUnknown,
    collapseRate: rate,
    medianPeakMarketCap: median(peaks),
    flags,
  };
}
