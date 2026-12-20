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
  currentMarketCap: bigint;
  /** true or false when observed; null or absent when unknown (never read as false). */
  graduated?: boolean | null;
  liquidityUsd?: number;
}

export interface DevProfileOptions {
  /** Fraction of peak below which a launch counts as collapsed. Default 0.05. */
  collapseRatio?: number;
  /** Ignore launches whose peak was too small to be meaningful. */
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

export class DevHistoryError extends Error {
  public override readonly name = "DevHistoryError";
}

/**
 * True when the current market cap is at most collapseRatio of the peak.
 * Also false when no peak was observed (peak <= 0). That outcome is unknown,
 * and buildDevProfile counts it in outcomeUnknown, never as a survivor of the launch.
 */
export function isCollapsed(launch: LaunchRecord, options: DevProfileOptions = {}): boolean {
  const ratio = options.collapseRatio ?? 0.05;
  if (launch.peakMarketCap <= 0n) {
    return false;
  }
  const floor = (launch.peakMarketCap * BigInt(Math.round(ratio * 10_000))) / 10_000n;
  return launch.currentMarketCap <= floor;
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

export function buildDevProfile(
  creator: string,
  launches: LaunchRecord[],
  options: DevProfileOptions = {},
): DevProfile {
  const minPeak = options.minPeakMarketCap ?? 0n;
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
    if (isCollapsed(launch, options)) {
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
