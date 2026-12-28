/**
 * The concentration report over holders that are already checked and sorted.
 *
 * Internal to this package: analyseConcentration (any holder list) and TokenMetricsFold (which keeps
 * its traders unique and sorted between reads) both end here, so there is one place that turns
 * balances into figures. Everything is read off the one sorted list; nothing is merged or sorted again.
 */

import type { ConcentrationOptions, ConcentrationReport, HolderBalance, HolderIdentityScope, HolderShare } from "./holders.js";

/** Holders listed one by one in a report. The figures cover all of them. */
const LISTED_HOLDERS = 50;

/** Convert a decimal share (including scientific notation) into an exact rational. */
export function shareRatio(share: number): { numerator: bigint; denominator: bigint } {
  if (!Number.isFinite(share) || share < 0 || share > 1) {
    throw new RangeError("whaleShare must be finite and within [0, 1]");
  }
  const [decimal = "0", exponent = "0"] = share.toString().split("e");
  const [whole = "0", fractional = ""] = decimal.split(".");
  const numerator = BigInt(whole + fractional);
  const scale = fractional.length - Number(exponent);
  return scale < 0
    ? { numerator: numerator * 10n ** BigInt(-scale), denominator: 1n }
    : { numerator, denominator: 10n ** BigInt(scale) };
}

/** Gini coefficient over values sorted smallest first. Values that are not positive are ignored. */
export function giniOfAscending(values: readonly number[]): number {
  let count = 0;
  let total = 0;
  let weighted = 0;
  for (const value of values) {
    if (!(value > 0)) continue;
    count += 1;
    total += value;
    weighted += count * value;
  }
  if (total === 0) {
    return 0;
  }
  return (2 * weighted) / (count * total) - (count + 1) / count;
}

/**
 * The report for `entries`, which the caller guarantees to be checked, unique, positive and sorted
 * largest first, with a sum of at most `totalSupply` (itself positive). None of that is checked
 * again. `snapshotSupply` is the sum of `entries`: a caller that left holders out replaces it.
 *
 * The order of every floating-point sum is part of the result: HHI and the top shares add from the
 * largest holder down, Gini from the smallest up.
 */
export function sortedConcentration(
  entries: readonly HolderBalance[],
  totalSupply: bigint,
  options: Omit<ConcentrationOptions, "exclude"> = {},
): ConcentrationReport {
  const whaleRatio = shareRatio(options.whaleShare ?? 0.01);
  const divisor = Number(totalSupply);
  if (!Number.isFinite(divisor)) throw new RangeError("total supply cannot be represented for concentration ratios");

  const shares: number[] = [];
  const top: HolderShare[] = [];
  let scope: HolderIdentityScope = "unknown";
  let observed = 0n;
  let hhi = 0;
  for (const { owner, amount, identity = "owner" } of entries) {
    const share = Number(amount) / divisor;
    shares.push(share);
    if (top.length < LISTED_HOLDERS) top.push({ owner, identity, amount, share });
    if (scope !== identity) scope = scope === "unknown" ? identity : "mixed";
    observed += amount;
    hhi += share * share;
  }

  const topShares: Record<string, number> = {};
  for (const cut of options.topCuts ?? [1, 5, 10, 20]) {
    let sum = 0;
    for (let i = 0; i < Math.min(cut, shares.length); i += 1) {
      sum += shares[i]!;
    }
    topShares[String(cut)] = sum;
  }

  // The smallest whole balance at or above the share. Comparing with it is exact.
  const whaleThreshold = (whaleRatio.numerator * totalSupply + whaleRatio.denominator - 1n) / whaleRatio.denominator;
  let whaleCount = 0;
  while (whaleCount < entries.length && entries[whaleCount]!.amount >= whaleThreshold) whaleCount += 1;

  return {
    identity: scope,
    holderCount: entries.length,
    snapshotSupply: observed,
    observedSupply: observed,
    totalSupply,
    top,
    topShares,
    hhi,
    effectiveHolders: hhi === 0 ? 0 : 1 / hhi,
    gini: giniOfAscending(shares.reverse()),
    whaleThreshold,
    whaleCount,
  };
}
