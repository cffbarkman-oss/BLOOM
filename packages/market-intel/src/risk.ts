import type { ConcentrationReport } from "./holders.js";
import type { BundleReport } from "./bundles.js";
import type { DevProfile } from "./dev.js";
import { tokenTransferStatusOf, type TokenTransferRisk, type TokenTransferStatus } from "./gate-token-transfer-risk.js";

/**
 * Transparent risk scoring.
 *
 * The score is a weighted average of named factors, each contributing a
 * severity in [0, 1] plus a human-readable detail string. Nothing is derived
 * from an opaque third-party rating: if the terminal shows "high risk", it can
 * show exactly which factors produced it.
 *
 * A transfer result is no factor, because good liquidity must not average away
 * a token that cannot be sold. It sets the lowest score instead, and the
 * assessment carries it, so a surface can show the checks behind it.
 */

export type RiskLevel = "low" | "medium" | "high" | "critical";

export interface RiskFactor {
  id: string;
  label: string;
  /** Contribution weight; weights are normalised across present factors. */
  weight: number;
  /** 0 (benign) .. 1 (maximal concern). */
  severity: number;
  detail: string;
}

export interface RiskInput {
  concentration?: ConcentrationReport;
  bundles?: BundleReport;
  dev?: DevProfile;
  liquidityUsd?: number;
  ageMinutes?: number;
  holderCount?: number;
  /**
   * The mint's `readTokenTransferRisk` result. Supply it for any token that can be
   * traded: without it, nothing in this assessment speaks about its transfers.
   * `explainRisk` follows the raised score and level but has no component for it.
   * A `mint-and-account` result describes one trader, so keep it off every shared page.
   */
  transfer?: TokenTransferRisk;
}

export interface RiskAssessment {
  /** 0..100. */
  score: number;
  level: RiskLevel;
  factors: RiskFactor[];
  /** The supplied transfer result, present exactly when one was supplied. */
  transfer?: TokenTransferRisk;
}

/**
 * The lowest score each transfer status allows. A floor, not a measurement: a
 * restriction in force is critical, a check without an answer is high, and a key
 * that can add a restriction is medium. None of them can read as low.
 */
const TRANSFER_SCORE_FLOOR: Readonly<Record<TokenTransferStatus, number>> = Object.freeze({
  blocking: 100,
  unknown: 50,
  changeable: 25,
  "none-observed": 0,
});

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function levelOf(score: number): RiskLevel {
  if (score < 25) {
    return "low";
  }
  if (score < 50) {
    return "medium";
  }
  if (score < 75) {
    return "high";
  }
  return "critical";
}

function percent(value: number): string {
  return (value * 100).toFixed(1) + "%";
}

function requireMetric(name: string, value: number, max = Infinity): void {
  if (!Number.isFinite(value) || value < 0 || value > max) {
    throw new RangeError(name + " must be finite and nonnegative" + (max === Infinity ? "" : " and at most " + max));
  }
}

function requireCount(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(name + " must be a nonnegative integer");
  }
}

/**
 * Reject invalid supplied numeric evidence rather than scoring it as unknown.
 *
 * Supplied evidence that measured nothing adds no factor instead of a benign
 * one. That covers a bundle report that examined no buy, and a creator history
 * with no launch whose outcome was observed. Counts from per-account or mixed
 * distributions are named token accounts, never wallets or holders.
 *
 * A transfer result only ever raises the score. With `none-observed`, the score,
 * level and factors are the same as without one.
 */
export function assessRisk(input: RiskInput): RiskAssessment {
  const factors: RiskFactor[] = [];

  // A per-account or mixed distribution is not a wallet distribution: one owner may hold several accounts.
  const ownerKeyed = input.concentration?.identity === "owner";

  if (input.concentration !== undefined) {
    const top10 = input.concentration.topShares["10"];
    requireCount("concentration.holderCount", input.concentration.holderCount);
    // A report without a top-10 share is missing evidence, not a 0% concentration:
    // no factor is scored for it.
    if (top10 !== undefined) {
      // Summing up to ten holder shares can round slightly above one.
      requireMetric("concentration.topShares[10]", top10, 1 + 8 * Number.EPSILON);
      factors.push({
        id: "holder-concentration",
        label: "Top-10 holder concentration",
        weight: 0.25,
        severity: clamp01((top10 - 0.2) / 0.6),
        detail: "Top 10 " + (ownerKeyed ? "wallets" : "token accounts") + " hold " + percent(top10) + " of supply",
      });
    }
  }

  if (input.bundles !== undefined) {
    const bundles = input.bundles;
    requireMetric("bundles.bundledTokenShare", bundles.bundledTokenShare, 1);
    requireCount("bundles.bundledWallets", bundles.bundledWallets);
    if (bundles.withoutFunder !== undefined) {
      requireCount("bundles.withoutFunder", bundles.withoutFunder);
    }
    if (bundles.buysExamined !== undefined) {
      requireCount("bundles.buysExamined", bundles.buysExamined);
      // Every bundled wallet and every buy without a funder is an examined buy.
      if (bundles.bundledWallets > bundles.buysExamined) {
        throw new RangeError("bundles.bundledWallets must not exceed bundles.buysExamined");
      }
      if (bundles.withoutFunder !== undefined && bundles.withoutFunder > bundles.buysExamined) {
        throw new RangeError("bundles.withoutFunder must not exceed bundles.buysExamined");
      }
      if (bundles.buysExamined === 0 && bundles.bundledTokenShare !== 0) {
        throw new RangeError("bundles.bundledTokenShare must be 0 when bundles.buysExamined is 0");
      }
    }
    // An empty buy set is not evidence that nothing was bundled, so it adds no
    // factor. A report without buysExamined shows its examined buys only through
    // what it found.
    const examined = bundles.buysExamined !== undefined
      ? bundles.buysExamined > 0
      : bundles.bundledWallets > 0 || bundles.bundledTokenShare > 0;
    if (examined) {
      factors.push({
        id: "bundled-entry",
        label: "Bundled entry",
        weight: 0.25,
        severity: clamp01(bundles.bundledTokenShare / 0.5),
        detail:
          bundles.bundledWallets +
          " wallets bundled for " +
          percent(bundles.bundledTokenShare) +
          " of observed tokens",
      });
    }
  }

  if (input.dev !== undefined) {
    const dev = input.dev;
    requireMetric("dev.collapseRate", dev.collapseRate, 1);
    requireCount("dev.collapsed", dev.collapsed);
    requireCount("dev.launches", dev.launches);
    requireCount("dev.outcomeUnknown", dev.outcomeUnknown);
    if (dev.outcomeUnknown > dev.launches) {
      throw new RangeError("dev.outcomeUnknown must not exceed dev.launches");
    }
    // Zero launches, or launches with no observed outcome at all, are not a clean
    // history, so they add no factor. The rate covers judged launches only.
    const judged = dev.launches - dev.outcomeUnknown;
    if (judged > 0) {
      factors.push({
        id: "creator-history",
        label: "Creator history",
        weight: 0.2,
        severity: clamp01(dev.collapseRate),
        detail:
          dev.collapsed +
          " of " +
          judged +
          " prior launches collapsed" +
          (dev.outcomeUnknown > 0 ? "; " + dev.outcomeUnknown + " more had no observed peak market cap" : ""),
      });
    }
  }

  if (input.liquidityUsd !== undefined) {
    const liquidity = input.liquidityUsd;
    requireMetric("liquidityUsd", liquidity);
    factors.push({
      id: "liquidity",
      label: "Liquidity depth",
      weight: 0.15,
      severity: clamp01(1 - liquidity / 25_000),
      detail: "Liquidity is $" + Math.round(liquidity).toLocaleString("en-US"),
    });
  }

  if (input.holderCount !== undefined) {
    requireCount("holderCount", input.holderCount);
  }
  const holders = input.holderCount ?? input.concentration?.holderCount;
  if (holders !== undefined) {
    // The fallback count from a per-account or mixed report counts token accounts, not holders.
    const accounts = input.holderCount === undefined && !ownerKeyed;
    factors.push({
      id: "holder-base",
      label: "Holder base",
      weight: 0.1,
      severity: clamp01(1 - holders / 200),
      detail: holders + (accounts ? " token accounts" : " holders"),
    });
  }

  if (input.ageMinutes !== undefined) {
    requireMetric("ageMinutes", input.ageMinutes);
    factors.push({
      id: "age",
      label: "Token age",
      weight: 0.05,
      severity: clamp01(1 - input.ageMinutes / 60),
      detail: "Launched " + Math.round(input.ageMinutes) + " minutes ago",
    });
  }

  let weighted = 0;
  let totalWeight = 0;
  for (const factor of factors) {
    weighted += factor.severity * factor.weight;
    totalWeight += factor.weight;
  }
  const measured = totalWeight === 0 ? 0 : Math.round((weighted / totalWeight) * 100);
  const { transfer } = input;
  if (transfer === undefined) return { score: measured, level: levelOf(measured), factors };

  const score = Math.max(measured, TRANSFER_SCORE_FLOOR[tokenTransferStatusOf(transfer)]);
  return { score, level: levelOf(score), factors, transfer };
}
