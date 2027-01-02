import { translate, type Locale } from "@bark/i18n";
import { NATIVE_SOL_MINT, UNKNOWN_QUOTE_MINT, quoteDenomination, type Denomination } from "@bark/solana";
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
 *
 * The pool's own status says whether funding ended, and the amount cannot overrule it. A curve ends by
 * selling out, and rounding can leave the raise short of the target: the devnet pool BgBwvnTu... sold out and
 * migrated with 1,999,999 of 2,000,000 lamports. By the amount alone it would read as imminent for ever.
 */

/** PoolState.status: 0 Fund, 1 Migrate (funding ended, waiting), 2 migrated. */
const STATUS_FUNDING = 0;
const STATUS_MIGRATE = 1;
const STATUS_MIGRATED = 2;

export interface LaunchProgress {
  status: 0 | 1 | 2;
  quote: Denomination;
  realQuote: bigint;
  targetQuote: bigint;
  progressBps: number;
  /** Parts per million: basis points round early pools to zero, which a sniper cannot rank. */
  progressPpm: number;
  /** Waiting for migration, or still funding with the target met. */
  eligible: boolean;
  /** True when the pool's status says it has already migrated. */
  migrated: boolean;
}

type LaunchReading = Pick<RaydiumLaunchPool, "status" | "realQuote" | "totalQuoteFundRaising">
  & Partial<Pick<RaydiumLaunchPool, "quoteMint" | "quoteDecimals">>;

function poolStatus(reading: { status: number }): LaunchProgress["status"] {
  const status = Object.hasOwn(reading, "status") ? reading.status : undefined;
  if (status !== STATUS_FUNDING && status !== STATUS_MIGRATE && status !== STATUS_MIGRATED) {
    throw new Error("pool status " + String(status) + " is not 0, 1 or 2: graduation is unknown");
  }
  return status;
}

/** Snapshot status and denomination alongside the amounts. Migration never rounds up the raise. */
export function launchProgress(pool: LaunchReading): LaunchProgress {
  const status = poolStatus(pool);
  const realQuote = Object.hasOwn(pool, "realQuote") ? pool.realQuote : undefined;
  const targetQuote = Object.hasOwn(pool, "totalQuoteFundRaising") ? pool.totalQuoteFundRaising : undefined;
  if (typeof realQuote !== "bigint" || realQuote < 0n || typeof targetQuote !== "bigint") {
    throw new Error("invalid fund-raising amounts");
  }
  if (targetQuote <= 0n) throw new Error("fund-raising target is zero: progress is undefined");
  const quote = quoteDenomination(
    Object.hasOwn(pool, "quoteMint") ? pool.quoteMint : undefined,
    Object.hasOwn(pool, "quoteDecimals") ? pool.quoteDecimals : undefined,
  );
  const ppm = realQuote >= targetQuote ? 1_000_000n : realQuote * 1_000_000n / targetQuote;
  return {
    status,
    quote,
    realQuote,
    targetQuote,
    progressBps: Number(ppm / 100n),
    progressPpm: Number(ppm),
    eligible: status === STATUS_MIGRATE || (status === STATUS_FUNDING && realQuote >= targetQuote),
    migrated: status === STATUS_MIGRATED,
  };
}

/**
 * Funding progress as a percentage with three decimals. The caller adds the percent sign.
 *
 * The digits past the third decimal are cut, never rounded: a pool one lamport short of an 85 SOL target
 * is at 999,999 ppm, and rounding would print that as 100.000% while its target is not yet met. Cut,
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

function progressField<K extends keyof LaunchProgress>(progress: LaunchProgress, key: K): LaunchProgress[K] {
  if (!Object.hasOwn(progress, key)) throw new Error("missing graduation progress field: " + key);
  return progress[key];
}

/** A named band, so "imminent" means one thing everywhere it is used. */
export function graduationState(progress: LaunchProgress, imminentBps = 9_900): GraduationState {
  const status = poolStatus(progress);
  if (status === STATUS_MIGRATED) return "migrated";
  if (status === STATUS_MIGRATE || progressField(progress, "eligible")) return "eligible";
  return progressField(progress, "progressBps") >= imminentBps ? "imminent" : "open";
}

export type GraduationState = "open" | "imminent" | "eligible" | "migrated";

export interface GraduationSignal {
  fire: boolean;
  state: GraduationState;
  /** Present only when fire is true. */
  text: string | null;
  reason: string;
}

function quoteUnits(quote: Denomination, locale: Locale): string {
  const mint = Object.hasOwn(quote, "mint") ? quote.mint : UNKNOWN_QUOTE_MINT;
  if (mint === NATIVE_SOL_MINT && Object.hasOwn(quote, "decimals") && quote.decimals === 9) {
    return translate("alert.graduation.lamports", {}, locale);
  }
  if (mint === UNKNOWN_QUOTE_MINT) return translate("alert.graduation.unknown-mint", {}, locale);
  return translate("alert.graduation.base-units", { mint }, locale);
}

/**
 * The alert decision for one observation of a pool.
 *
 * Alerts fire on transitions, not on levels: a pool that is already imminent when first seen fires once
 * (the caller stores the state), and an escalation from imminent to eligible fires again. Staying put
 * fires nothing. Repeating a level every poll is how a bot teaches its user to mute it.
 */
export function graduationSignal(previous: GraduationState | null, current: GraduationState, progress: LaunchProgress, locale: Locale = "en"): GraduationSignal {
  const status = poolStatus(progress);
  // A stale band supplied by a caller cannot re-arm a migrated pool.
  if (status === STATUS_MIGRATED) {
    return { fire: false, state: "migrated", text: null, reason: translate("alert.graduation.migrated", {}, locale) };
  }
  if (previous === "migrated") {
    return { fire: false, state: previous, text: null, reason: translate("alert.graduation.stale", {}, locale) };
  }
  if ((current !== "open" && current !== "imminent" && current !== "eligible") ||
      (current === "eligible") !== progressField(progress, "eligible")) {
    throw new Error("graduation state disagrees with pool progress");
  }
  if (current === "open") return { fire: false, state: current, text: null, reason: translate("alert.graduation.below-band", {}, locale) };
  if (previous === current) return { fire: false, state: current, text: null, reason: translate("alert.graduation.unchanged", {}, locale) };
  if (previous === "eligible" && current === "imminent") return { fire: false, state: current, text: null, reason: translate("alert.graduation.regressed", {}, locale) };
  const ppm = progressField(progress, "progressPpm");
  const text = translate("alert.graduation.observation", {
    percent: graduationPercent(ppm, locale), ppm: String(ppm),
    realQuote: progressField(progress, "realQuote").toString(),
    targetQuote: progressField(progress, "targetQuote").toString(),
    units: quoteUnits(progressField(progress, "quote"), locale),
  }, locale);
  const reason = status === STATUS_MIGRATE ? translate("alert.graduation.waiting", {}, locale)
    : current === "eligible" ? translate("alert.graduation.target-met", {}, locale)
    : translate("alert.graduation.entered-band", {}, locale);
  return { fire: true, state: current, text, reason };
}
