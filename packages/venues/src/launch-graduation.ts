import { translate, type Locale } from "@bark/i18n";
import type { RaydiumLaunchPool } from "./raydium-launchlab.js";

/**
 * Graduation progress for a LaunchLab pool.
 *
 * A migration sniper is watching one number: how close the pool is to its fund-raising target. The pool
 * carries it directly - real_quote against total_quote_fund_raising - so progress is measured, not
 * inferred from a price or a market cap estimate.
 *
 * Two honesty constraints: progress is clamped to 10,000 bps because a pool can overshoot its target
 * before the admin migrates it, and crossing the target is reported as eligible for migration, not as
 * migrated - the program decides that.
 */

export interface LaunchProgress {
  realQuote: bigint;
  targetQuote: bigint;
  progressBps: number;
  /** Parts per million: basis points round early pools to zero, which a sniper cannot rank. */
  progressPpm: number;
  /** True when the target has been met or exceeded; migration is then the program's decision. */
  eligible: boolean;
}

export function launchProgress(pool: Pick<RaydiumLaunchPool, "realQuote" | "totalQuoteFundRaising">): LaunchProgress {
  if (pool.totalQuoteFundRaising <= 0n) throw new Error("fund-raising target is zero: progress is undefined");
  const rawBps = Number((pool.realQuote * 10_000n) / pool.totalQuoteFundRaising);
  return {
    realQuote: pool.realQuote,
    targetQuote: pool.totalQuoteFundRaising,
    progressBps: Math.min(10_000, Math.max(0, rawBps)),
    progressPpm: Math.min(1_000_000, Math.max(0, Number((pool.realQuote * 1_000_000n) / pool.totalQuoteFundRaising))),
    eligible: pool.realQuote >= pool.totalQuoteFundRaising,
  };
}

/**
 * Funding progress as a percentage with three decimals. The caller adds the percent sign.
 *
 * The digits past the third decimal are cut, never rounded: a pool one lamport short of an 85 SOL target
 * is at 999,999 ppm, and rounding would print that as 100.000% while the pool is not eligible. Cut,
 * 100.000% appears only at 1,000,000 ppm, which launchProgress reports only when the target is met. The
 * alert and the terminal both print this function's text, so they cannot disagree.
 */
export function graduationPercent(progressPpm: number, locale: Locale = "en"): string {
  if (!Number.isInteger(progressPpm) || progressPpm < 0 || progressPpm > 1_000_000) {
    throw new RangeError("graduation progress must be a whole number of ppm from 0 to 1000000");
  }
  // 10 ppm is 0.001%. After the cut the value has three decimals at most, so formatting has nothing to round.
  const percent = Math.floor(progressPpm / 10) / 1_000;
  return locale === "en" ? percent.toFixed(3) :
    new Intl.NumberFormat(locale, { useGrouping: false, minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(percent);
}

/** A named band, so "imminent" means one thing everywhere it is used. */
export function graduationState(progress: LaunchProgress, imminentBps = 9_900): "open" | "imminent" | "eligible" {
  if (progress.eligible) return "eligible";
  return progress.progressBps >= imminentBps ? "imminent" : "open";
}

export type GraduationState = "open" | "imminent" | "eligible";

export interface GraduationSignal {
  fire: boolean;
  state: GraduationState;
  /** Present only when fire is true. */
  text: string | null;
  reason: string;
}

/**
 * The alert decision for one observation of a pool.
 *
 * Alerts fire on transitions, not on levels: a pool that is already imminent when first seen fires once
 * (the caller stores the state), and an escalation from imminent to eligible fires again. Staying put
 * fires nothing. Repeating a level every poll is how a bot teaches its user to mute it.
 */
export function graduationSignal(previous: GraduationState | null, current: GraduationState, progress: LaunchProgress, locale: Locale = "en"): GraduationSignal {
  const ppm = progress.progressPpm;
  const text = translate("alert.graduation.observation", {
    percent: graduationPercent(ppm, locale), ppm: String(ppm), realQuote: progress.realQuote.toString(), targetQuote: progress.targetQuote.toString(),
  }, locale);
  if (current === "open") return { fire: false, state: current, text: null, reason: translate("alert.graduation.below-band", {}, locale) };
  if (previous === current) return { fire: false, state: current, text: null, reason: translate("alert.graduation.unchanged", {}, locale) };
  if (previous === "eligible" && current === "imminent") return { fire: false, state: current, text: null, reason: translate("alert.graduation.regressed", {}, locale) };
  if (current === "eligible") return { fire: true, state: current, text, reason: translate("alert.graduation.target-met", {}, locale) };
  return { fire: true, state: current, text, reason: translate("alert.graduation.entered-band", {}, locale) };
}
