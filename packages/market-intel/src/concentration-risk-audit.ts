/**
 * Holder concentration and authority flags of one mint, in one summary.
 *
 * Three existing checks are combined, and none is redefined:
 *
 * 1. assertHolderConservation: balances that do not fit the supply are refused.
 *    A refusal has no tier and no concentration figures.
 * 2. analyseConcentration (with giniCoefficient and herfindahlIndex): the figures
 *    a surface displays. Exclusions go through analyseHolderExclusions first. A
 *    holder leaves the distribution only on a claim that names a class and a source.
 * 3. assessAuthorityFlags: every authority flag with its source or reason.
 *
 * The tier is the highest tier among the raised signals. Nothing is averaged,
 * weighted or added up. Each signal is listed with the evidence that raised it.
 * A tier says what the observed facts make possible, never what anyone intends.
 * It never replaces the individually stated flags on a token page.
 *
 * Missing evidence never lowers a tier and never reads as absence. Everything not
 * established is listed in `gaps`. With any gap, the tier is a floor only while the
 * authority evidence, holder keying, and exclusion decisions stay the same. Closing a
 * gap can raise it, and lowers it in three cases where new evidence removes a signal:
 *
 * - The signal rests on a provider's view. Bark's own read overrules that view.
 *   Another provider that disagrees leaves the flag unknown.
 * - The balances are keyed by token account. Once they are keyed by owner, an
 *   exclusion claim that names the owner applies and takes its balances out.
 * - Exclusion evidence is unresolved. Once a verifiable exclusion (for example, from a
 *   venue registry) is established for a large balance, removing that balance can drop
 *   a concentration signal.
 *
 * While any of these three cases (including unresolved exclusion evidence) remains
 * possible, a surface must not present the tier as "at least" or as a minimum tier.
 * "none-observed" needs no signal and no gap at all. With a gap and no signal the
 * tier is "undetermined".
 *
 * Tier decisions use exact integer fractions, so a balance one base unit under a
 * threshold is under it, even where the displayed double rounds up to it.
 *
 * Pure and offline: no I/O, no clock, and the input is never modified. The holder
 * list carries no mint or source of its own, so the caller must supply balances of
 * `mint` and keep their provenance (for example with adaptConcentration in the
 * evidence package). This module is not exported from src/index.ts yet; a later
 * wire-market-intel row does that.
 */

import {
  assessAuthorityFlags,
  type AuthorityFlag,
  type AuthorityFlagId,
  type AuthorityFlagReport,
  type FactSource,
  type FlagReason,
  type SourcedAuthorityFacts,
} from "./authority-flags.js";
import {
  analyseHolderExclusions,
  type AppliedExclusion,
  type HolderExclusionClaim,
  type HolderExclusionReport,
  type HolderRow,
  type RefusedExclusion,
} from "./holder-exclusions.js";
import {
  analyseConcentration,
  assertHolderConservation,
  type ConcentrationReport,
  type HolderBalance,
} from "./holders.js";

/** Tiers a signal can raise, highest first. */
export const HOLDER_RISK_SIGNAL_TIERS = Object.freeze(["critical", "high", "elevated"] as const);
export type HolderRiskSignalTier = (typeof HOLDER_RISK_SIGNAL_TIERS)[number];

/**
 * none-observed: no signal, and every check has an answer. undetermined: no
 * signal, but at least one check has no answer. Neither is a statement of safety.
 */
export type HolderRiskTier = HolderRiskSignalTier | "none-observed" | "undetermined";

/** The concentration measures that can raise a signal, in output order. */
export const CONCENTRATION_MEASURE_IDS = Object.freeze(["top-holder-share", "top-10-share", "hhi", "gini"] as const);
export type ConcentrationMeasureId = (typeof CONCENTRATION_MEASURE_IDS)[number];

/**
 * Inclusive thresholds in basis points of each measure's range, so 10,000 is 1.0.
 * These are engineering defaults, not calibrated on token outcomes.
 *
 * - top-holder-share: one holder key, as a share of total supply.
 * - top-10-share: the ramp of assessRisk (0 at 20%, half at 50%, full at 80%).
 * - hhi: as concentrated as 100, 25 or 10 equal holders would be (1 / HHI).
 * - gini: elevated at most. It measures inequality between holders, not control
 *   of supply. On its own, it shows a holder count that is mostly dust balances.
 *   It raises a signal only over a complete, owner-keyed list: unlike the other
 *   three, it can fall when more holders are observed, so a partial value is no floor.
 */
export const CONCENTRATION_THRESHOLDS_BPS: Readonly<
  Record<ConcentrationMeasureId, Readonly<Partial<Record<HolderRiskSignalTier, bigint>>>>
> = Object.freeze({
  "top-holder-share": Object.freeze({ critical: 2_500n, high: 1_000n, elevated: 500n }),
  "top-10-share": Object.freeze({ critical: 8_000n, high: 5_000n, elevated: 2_000n }),
  hhi: Object.freeze({ critical: 1_000n, high: 400n, elevated: 100n }),
  gini: Object.freeze({ elevated: 9_000n }),
});

/**
 * The tier that each authority flag raises when it is observed-true.
 *
 * - critical: the permanent delegate can move or burn any holder's balance.
 * - high: the power reaches supply (mint), the ability to transfer (freeze, hook
 *   and hook authority) or the amount that a transfer delivers (fee and fee authority).
 * - elevated: the metadata authority can change the name and image only.
 */
export const AUTHORITY_FLAG_TIERS: Readonly<Record<AuthorityFlagId, HolderRiskSignalTier>> = Object.freeze({
  "mint-authority": "high",
  "freeze-authority": "high",
  "metadata-authority": "elevated",
  "balance-authority": "critical",
  "transfer-fee": "high",
  "transfer-fee-authority": "high",
  "transfer-hook": "high",
  "transfer-hook-authority": "high",
});

/** An exact, unreduced fraction in [0, 1]. */
export interface ExactRatio {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export interface ConcentrationSignal {
  readonly from: "holders";
  readonly id: ConcentrationMeasureId;
  readonly tier: HolderRiskSignalTier;
  readonly measured: ExactRatio;
  /** The highest threshold that `measured` reaches, from CONCENTRATION_THRESHOLDS_BPS. */
  readonly thresholdBps: bigint;
}

export interface AuthoritySignal {
  readonly from: "authority";
  readonly id: AuthorityFlagId;
  readonly tier: HolderRiskSignalTier;
  /** The flag's own text, basis and addresses, as assessAuthorityFlags states them. */
  readonly text: string;
  readonly basis: readonly FactSource[];
  /** Present when the companion controlling-authority flag has different source provenance than the setting flag. */
  readonly authorityBasis?: readonly FactSource[];
  readonly addresses: readonly string[];
}

export type HolderRiskSignal = ConcentrationSignal | AuthoritySignal;

export type HolderRiskGapCode =
  /** Total supply is null (not observed), so shares cannot be computed. */
  | "supply-unknown"
  /** Total supply is zero, so shares cannot be computed. */
  | "supply-zero"
  /** The balances supplied cover less than total supply; see unobservedSupply. */
  | "supply-partly-observed"
  /** No holder with a balance is left to measure after exclusions. */
  | "no-holders-measured"
  /** Some or all balances are keyed by token account. One owner may hold several. */
  | "holders-not-owner-keyed"
  /** The flag is unknown or unavailable, for the stated reason. */
  | "flag-not-observed"
  /** The flag reads as absent only in a provider's view, without Bark's own read. */
  | "flag-provider-only"
  /** Bark's read shows no fee charged now, but not whether a change is scheduled. */
  | "fee-schedule-not-observed";

export interface HolderRiskGap {
  readonly code: HolderRiskGapCode;
  /** The flag that the gap is about, or null for a gap in the holder evidence. */
  readonly flag: AuthorityFlagId | null;
  /** The source's reason code, for flag-not-observed and fee-schedule-not-observed only. */
  readonly reason: FlagReason | null;
}

export interface ConcentrationEvidence {
  /**
   * analyseConcentration over the holders left after exclusions. Its
   * snapshotSupply counts every supplied balance, the excluded ones included.
   */
  readonly report: ConcentrationReport;
  /** Exact values of the four measures, whether or not they raise a signal. */
  readonly measures: Readonly<Record<ConcentrationMeasureId, ExactRatio>>;
  /** Total supply minus every supplied balance. Its holders are unknown. */
  readonly unobservedSupply: bigint;
  /** Holders removed on evidence, with class and sources. */
  readonly excluded: readonly AppliedExclusion[];
  /** Claims that were not applied. Those holders stay in the distribution. */
  readonly refusedExclusions: readonly RefusedExclusion[];
}

export type ConservationRefusalCode = "invalid-supply" | "invalid-balance" | "balances-exceed-supply";

export interface ConservationRefusal {
  readonly code: ConservationRefusalCode;
  /** The message that assertHolderConservation gave. */
  readonly detail: string;
  /** balances-exceed-supply only: base units above total supply. Null otherwise. */
  readonly excess: bigint | null;
}

export interface HolderConcentrationRiskInput {
  readonly mint: string;
  /** Balances of `mint`. A partial list is accepted and reported as a gap. */
  readonly holders: readonly HolderBalance[];
  /** Total supply of the mint in base units; null when it was not observed. */
  readonly totalSupply: bigint | null;
  /** Pools, the curve and similar accounts, each with its evidence. */
  readonly exclusions?: readonly HolderExclusionClaim[];
  /** Authority facts about `mint`, as assessAuthorityFlags takes them. */
  readonly authoritySources: readonly SourcedAuthorityFacts[];
}

export type HolderConcentrationRiskSummary =
  | {
      readonly status: "assessed";
      readonly mint: string;
      readonly tier: HolderRiskTier;
      /** Concentration signals first, then authority signals, each in fixed id order. */
      readonly signals: readonly HolderRiskSignal[];
      /**
       * What was not established. If this is not empty, `tier` is a floor only while authority
       * evidence, holder keying, and exclusion decisions stay the same. The file header names
       * all three exceptions and prohibits minimum-tier wording while exclusion evidence is unresolved.
       */
      readonly gaps: readonly HolderRiskGap[];
      /** Null when supply is unknown or zero. */
      readonly concentration: ConcentrationEvidence | null;
      readonly authority: AuthorityFlagReport;
    }
  | {
      /** The balances failed conservation, so no tier exists. */
      readonly status: "refused";
      readonly mint: string;
      readonly tier: null;
      readonly refusal: ConservationRefusal;
      /** Separate evidence that the refusal does not touch, so an observed flag stays visible. */
      readonly authority: AuthorityFlagReport;
    };

/** The RangeError message of a failed conservation check, or null when the check holds. */
function conservationFailure(amounts: readonly bigint[], totalSupply: bigint | null): string | null {
  try {
    assertHolderConservation(amounts, totalSupply);
    return null;
  } catch (error) {
    if (error instanceof RangeError) return error.message;
    throw error;
  }
}

/** Asks assertHolderConservation about supply alone, balances alone, then both, so the cause is known. */
function conservationRefusal(amounts: readonly bigint[], totalSupply: bigint | null): ConservationRefusal | null {
  const supplyFailure = conservationFailure([], totalSupply);
  if (supplyFailure !== null) return { code: "invalid-supply", detail: supplyFailure, excess: null };
  const balanceFailure = conservationFailure(amounts, null);
  if (balanceFailure !== null) return { code: "invalid-balance", detail: balanceFailure, excess: null };
  const mismatch = conservationFailure(amounts, totalSupply);
  if (mismatch === null || totalSupply === null) return null;
  return { code: "balances-exceed-supply", detail: mismatch, excess: assertHolderConservation(amounts, null) - totalSupply };
}

/**
 * The four measures as exact fractions. `rows` are merged positive balances,
 * largest first. The definitions are those of holders.ts: shares of total supply
 * for the top cuts and HHI, and Gini over the measured balances themselves.
 */
function exactMeasures(rows: readonly HolderRow[], totalSupply: bigint): Record<ConcentrationMeasureId, ExactRatio> {
  let count = 0n;
  let held = 0n;
  let topTen = 0n;
  let squares = 0n;
  let weighted = 0n;
  rows.forEach(({ amount }, index) => {
    count += 1n;
    held += amount;
    if (index < 10) topTen += amount;
    squares += amount * amount;
    weighted += count * amount;
  });
  return {
    "top-holder-share": { numerator: rows[0]?.amount ?? 0n, denominator: totalSupply },
    "top-10-share": { numerator: topTen, denominator: totalSupply },
    hhi: { numerator: squares, denominator: totalSupply * totalSupply },
    gini: count === 0n
      ? { numerator: 0n, denominator: 1n }
      : // holders.ts ranks from the smallest balance up. These rows run down, so the sign is flipped.
        { numerator: (count + 1n) * held - 2n * weighted, denominator: count * held },
  };
}

function concentrationSignals(concentration: ConcentrationEvidence): ConcentrationSignal[] {
  const complete = holderGaps(concentration).length === 0;
  return CONCENTRATION_MEASURE_IDS.flatMap((id): ConcentrationSignal[] => {
    if (id === "gini" && !complete) return [];
    const measured = concentration.measures[id];
    for (const tier of HOLDER_RISK_SIGNAL_TIERS) {
      const thresholdBps = CONCENTRATION_THRESHOLDS_BPS[id][tier];
      if (thresholdBps !== undefined && measured.numerator * 10_000n >= thresholdBps * measured.denominator) {
        return [{ from: "holders", id, tier, measured, thresholdBps }];
      }
    }
    return [];
  });
}

const COMPANION_AUTHORITY: Readonly<Partial<Record<AuthorityFlagId, AuthorityFlagId>>> = {
  "transfer-fee": "transfer-fee-authority",
  "transfer-hook": "transfer-hook-authority",
};

function sourceKey(source: FactSource): string {
  return source.kind === "bark-read" ? "bark-read:" + source.slot : "provider:" + source.source;
}

function sourceLabel(source: FactSource): string {
  return source.kind === "bark-read" ? "bark-read slot " + source.slot : "provider " + source.source;
}

function authoritySignal(flag: AuthorityFlag, allFlags: readonly AuthorityFlag[]): AuthoritySignal[] {
  if (flag.status !== "observed-true") return [];
  let basis: readonly FactSource[] = flag.basis;
  let authorityBasis: readonly FactSource[] | undefined;
  let text = flag.text;
  const companionId = COMPANION_AUTHORITY[flag.id];
  if (companionId !== undefined) {
    const companion = allFlags.find((other) => other.id === companionId);
    if (companion !== undefined && companion.basis.length > 0) {
      const flagKeys = flag.basis.map(sourceKey).filter((k, i, a) => a.indexOf(k) === i);
      const companionKeys = companion.basis.map(sourceKey).filter((k, i, a) => a.indexOf(k) === i);
      const sameSources = flagKeys.length === companionKeys.length && flagKeys.every((k) => companionKeys.includes(k));
      if (!sameSources) {
        const extra = companion.basis.filter((src) => !flagKeys.includes(sourceKey(src)));
        basis = extra.length > 0 ? [...flag.basis, ...extra] : flag.basis;
        authorityBasis = companion.basis;
        text = flag.text + "; controlling authority provenance (" + companionId + "): " + companion.basis.map(sourceLabel).join(", ");
      }
    }
  }
  return [{
    from: "authority",
    id: flag.id,
    tier: AUTHORITY_FLAG_TIERS[flag.id],
    text,
    basis,
    ...(authorityBasis !== undefined ? { authorityBasis } : {}),
    addresses: flag.addresses,
  }];
}

function authorityGaps(flag: AuthorityFlag): HolderRiskGap[] {
  if (flag.status === "observed-true") {
    if (flag.fee !== null && flag.fee.scheduled.status !== "observed") {
      return [{ code: "fee-schedule-not-observed", flag: flag.id, reason: flag.fee.scheduled.reason }];
    }
    return [];
  }
  if (flag.status !== "observed-false") return [{ code: "flag-not-observed", flag: flag.id, reason: flag.reason }];
  // A provider's "absent" is only a view, not ground truth (risk-state spec S-11). The check stays open.
  if (flag.basis[0]?.kind !== "bark-read") return [{ code: "flag-provider-only", flag: flag.id, reason: null }];
  // A fee that is already scheduled still starts after its authority is revoked.
  if (flag.fee !== null && flag.fee.scheduled.status !== "observed") {
    return [{ code: "fee-schedule-not-observed", flag: flag.id, reason: flag.fee.scheduled.reason }];
  }
  return [];
}

function holderGap(code: HolderRiskGapCode): HolderRiskGap {
  return { code, flag: null, reason: null };
}

function holderGaps(concentration: ConcentrationEvidence): HolderRiskGap[] {
  const { report, unobservedSupply } = concentration;
  const gaps: HolderRiskGap[] = [];
  if (unobservedSupply > 0n) gaps.push(holderGap("supply-partly-observed"));
  if (report.holderCount === 0) gaps.push(holderGap("no-holders-measured"));
  else if (report.identity !== "owner") gaps.push(holderGap("holders-not-owner-keyed"));
  return gaps;
}

function measureConcentration(views: HolderExclusionReport, totalSupply: bigint): ConcentrationEvidence {
  const rows = views.afterExclusion.top;
  const report = analyseConcentration(rows.map(({ owner, identity, amount }) => ({ owner, identity, amount })), totalSupply);
  return {
    // These rows no longer hold the excluded balances. Put the total before exclusions back.
    report: { ...report, snapshotSupply: views.raw.amount },
    measures: exactMeasures(rows, totalSupply),
    unobservedSupply: totalSupply - views.raw.amount,
    excluded: views.exclusions,
    refusedExclusions: views.refused,
  };
}

/**
 * Summarizes how concentrated a mint's holders are, and which authorities are still live.
 *
 * Balances that fail assertHolderConservation give a "refused" summary without a
 * tier. Malformed input throws instead, as the combined checks do: a bad mint,
 * facts about another mint, holder rows that are not objects or lack a key, a
 * repeated token account, or a malformed exclusion claim.
 */
export function summarizeHolderConcentrationRisk(input: HolderConcentrationRiskInput): HolderConcentrationRiskSummary {
  if (typeof input !== "object" || input === null) throw new TypeError("concentration risk input must be an object");
  const { mint, holders, totalSupply, exclusions = [], authoritySources } = input;
  const authority = assessAuthorityFlags(mint, authoritySources);
  if (!Array.isArray(holders)) throw new TypeError("holders must be an array");
  const amounts = (holders as readonly unknown[]).map((holder) => {
    if (typeof holder !== "object" || holder === null) throw new TypeError("holder rows must be objects");
    return (holder as HolderBalance).amount;
  });
  const refusal = conservationRefusal(amounts, totalSupply);
  if (refusal !== null) return { status: "refused", mint, tier: null, refusal, authority };

  // Runs even without a usable supply, so malformed rows and claims always throw. The limit keeps
  // every row, because the exact measures need the whole distribution.
  const views = analyseHolderExclusions(
    { basis: "balances", holders, totalSupply, exclusions },
    { limit: Math.max(1, holders.length), topCuts: [1] },
  );
  const concentration = totalSupply === null || totalSupply === 0n ? null : measureConcentration(views, totalSupply);
  const signals: HolderRiskSignal[] = [
    ...(concentration === null ? [] : concentrationSignals(concentration)),
    ...authority.flags.flatMap((flag) => authoritySignal(flag, authority.flags)),
  ];
  const gaps: HolderRiskGap[] = [
    ...(concentration === null
      ? [holderGap(totalSupply === null ? "supply-unknown" : "supply-zero")]
      : holderGaps(concentration)),
    ...authority.flags.flatMap(authorityGaps),
  ];
  const raised = HOLDER_RISK_SIGNAL_TIERS.find((tier) => signals.some((signal) => signal.tier === tier));
  return {
    status: "assessed",
    mint,
    tier: raised ?? (gaps.length === 0 ? "none-observed" : "undetermined"),
    signals,
    gaps,
    concentration,
    authority,
  };
}
