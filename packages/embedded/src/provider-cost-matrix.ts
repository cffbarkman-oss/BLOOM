/**
 * Embedded wallet provider matrix: price and fit on one sheet, per usage tier.
 *
 * cost.ts prices a plan; providers.ts decides whether Bark may use its provider at all. Either
 * one alone misleads in a known way: the cheapest plan can belong to a provider Bark must reject,
 * and the best fit can cost two orders of magnitude more at trading intensity (F65). This helper
 * runs both for every usage tier the caller names and records the result for a decision record.
 *
 * Per tier, every plan is listed in a total order: price, then eligible before rejected, then fit
 * score (higher first), then plan name by UTF-16 code unit. The pick is the first eligible plan.
 * When eligible plans share the pick's price, the tie is reported with the rule that broke it.
 * Rejected plans priced below the pick are listed with the amount they would save. That amount is
 * the monthly price of Bark's requirements. The fit choice (chooseProvider, price-blind) is priced
 * in every tier too, with its premium over the pick.
 *
 * All amounts are whole US cents. cost.ts returns USD rounded up to the cent. Each amount is read
 * back as an exact integer, or refused. It reads no files, network or environment and signs
 * nothing; it is arithmetic over published-terms readings.
 */

import { COST_TERMS, estimateMonthlyCost, rankByCost, type CostEstimate, type Usage } from "./cost.js";
import {
  assess,
  chooseProvider,
  describeFit,
  type Assessment,
  type Failure,
  type ProviderProfile,
} from "./providers.js";

/** A priced plan, named by its COST_TERMS key, and the provider profile behind it. */
export interface EmbeddedPlanCandidate {
  plan: string;
  provider: ProviderProfile;
}

/** One column of the matrix: a named usage profile. */
export interface EmbeddedUsageTier {
  label: string;
  usage: Usage;
}

export interface EmbeddedProviderMatrixInput {
  /** The Solana chain Bark signs on, for example "solana:devnet". There is no default. */
  chain: string;
  plans: readonly EmbeddedPlanCandidate[];
  tiers: readonly EmbeddedUsageTier[];
}

export interface EmbeddedPlanFloor {
  plan: string;
  /** Monthly cost with no users and no signatures: the commitment before the first trade. */
  floorCents: number;
}

/** The verdict on one provider for the chain; usage does not change it. */
export interface EmbeddedProviderFit {
  provider: string;
  /** The provider's plans in plan-name order. */
  plans: EmbeddedPlanFloor[];
  eligible: boolean;
  failures: Failure[];
  warnings: string[];
  score: number;
  /** describeFit's one-line verdict. */
  verdict: string;
}

export interface EmbeddedPlanCost {
  /** Place in the tier's order, from 1. */
  position: number;
  plan: string;
  provider: string;
  cents: number;
  withinFreeTier: boolean;
  eligible: boolean;
  /** cents minus the pick's cents; negative for a cheaper rejected plan; null when nothing is eligible. */
  deltaCents: number | null;
  /** True when another plan in this tier costs exactly the same. */
  tied: boolean;
}

export interface EmbeddedPlanPick {
  plan: string;
  provider: string;
  cents: number;
}

export interface EmbeddedTieBreak {
  /** Every eligible plan at the pick's price, in tier order; the first one is the pick. */
  plans: string[];
  /** "fit-score" when the pick's provider scored higher, "plan-name" when the scores were equal too. */
  decidedBy: "fit-score" | "plan-name";
}

export interface EmbeddedRejectedSaving {
  plan: string;
  provider: string;
  failures: Failure[];
  /** How much less than the pick this plan costs. */
  savingCents: number;
}

export interface EmbeddedFitChoiceCost {
  provider: string;
  /** The fit choice's cheapest plan in this tier. */
  plan: string;
  cents: number;
  /** cents minus the pick's cents. Never negative: the pick is the cheapest eligible plan. */
  premiumCents: number;
}

export interface EmbeddedTierSummary {
  label: string;
  /** Signatures per month for this usage; the same for every plan. */
  signatures: number;
  ranking: EmbeddedPlanCost[];
  /** The cheapest eligible plan, or null when no plan is eligible. */
  pick: EmbeddedPlanPick | null;
  tieBreak: EmbeddedTieBreak | null;
  /** Rejected plans priced strictly below the pick, in tier order; empty when there is no pick. */
  rejectedCheaper: EmbeddedRejectedSaving[];
  fitChoice: EmbeddedFitChoiceCost | null;
}

export interface EmbeddedProviderMatrix {
  chain: string;
  /** One entry per provider, in provider-name order. */
  providers: EmbeddedProviderFit[];
  /** chooseProvider's pick by fit alone, blind to price. Null when no provider qualifies. */
  fitChoice: string | null;
  /** One summary per tier, in the caller's order. */
  tiers: EmbeddedTierSummary[];
}

/**
 * The largest monthly cost the matrix accepts, in cents.
 *
 * A float USD amount below 2^50 cents maps back to exactly one cent count; above it, rounding
 * error could name a neighbouring cent. That bound is about 11 trillion USD a month.
 */
export const MAX_MATRIX_CENTS = 2 ** 50;

const ZERO_USAGE: Usage = { maus: 0, signaturesPerUserPerDay: 0 };

interface ProviderFit {
  name: string;
  profile: ProviderProfile;
  assessment: Assessment;
  verdict: string;
  /** The assessment and verdict as one string, to compare two records of one provider. */
  fingerprint: string;
  plans: string[];
}

interface PricedPlan {
  estimate: CostEstimate;
  fit: ProviderFit;
  cents: number;
}

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Turns a rounded-up USD amount from cost.ts into whole cents, or refuses it. */
function wholeCents(usd: number, plan: string): number {
  const cents = Math.round(usd * 100);
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_MATRIX_CENTS || cents / 100 !== usd) {
    throw new RangeError("monthly cost of " + plan + " is not a whole number of cents up to 2^50");
  }
  return cents;
}

function fitOf(fits: readonly ProviderFit[], plan: string): ProviderFit {
  const fit = fits.find((candidate) => candidate.plans.includes(plan));
  if (fit === undefined) throw new RangeError("no provider for plan " + plan);
  return fit;
}

function collectFits(plans: readonly EmbeddedPlanCandidate[], chain: string): ProviderFit[] {
  const fits: ProviderFit[] = [];
  const seen: string[] = [];
  for (const candidate of plans) {
    if (typeof candidate !== "object" || candidate === null) throw new TypeError("expected a plan candidate object");
    const { plan, provider } = candidate;
    if (typeof plan !== "string") throw new TypeError("plan names must be strings");
    // own keys only: an inherited name such as "toString" is not a published plan
    if (!Object.hasOwn(COST_TERMS, plan)) throw new RangeError("no published terms for " + plan);
    if (seen.includes(plan)) throw new RangeError("plan listed twice: " + plan);
    seen.push(plan);
    const named = typeof provider === "object" && provider !== null && typeof provider.name === "string";
    if (!named || provider.name === "") {
      throw new TypeError("plan " + plan + " needs a provider profile with a name");
    }
    const assessment = assess(provider, chain);
    const verdict = describeFit(provider, chain);
    const fingerprint = [verdict, String(assessment.ok), String(assessment.score), assessment.failures.join(","), ...assessment.warnings]
      .join("\n");
    const known = fits.find((fit) => fit.name === provider.name);
    if (known === undefined) {
      fits.push({ name: provider.name, profile: provider, assessment, verdict, fingerprint, plans: [plan] });
    } else if (known.fingerprint !== fingerprint) {
      throw new RangeError("conflicting profiles for provider " + provider.name);
    } else {
      known.plans.push(plan);
    }
  }
  fits.sort((a, b) => byCodeUnit(a.name, b.name));
  for (const fit of fits) fit.plans.sort(byCodeUnit);
  return fits;
}

function summarizeTier(
  tier: EmbeddedUsageTier,
  planKeys: string[],
  fits: readonly ProviderFit[],
  fitChoice: string | null,
): EmbeddedTierSummary {
  // rankByCost sorts by price but keeps input order at equal prices; the full order is set below
  const estimates = rankByCost(tier.usage, planKeys);
  const priced: PricedPlan[] = estimates.map((estimate) => ({
    estimate,
    fit: fitOf(fits, estimate.vendor),
    cents: wholeCents(estimate.usdPerMonth, estimate.vendor),
  }));
  priced.sort((a, b) =>
    a.cents - b.cents ||
    Number(b.fit.assessment.ok) - Number(a.fit.assessment.ok) ||
    b.fit.assessment.score - a.fit.assessment.score ||
    byCodeUnit(a.estimate.vendor, b.estimate.vendor));

  const best = priced.find((entry) => entry.fit.assessment.ok);
  const level = best === undefined ? [] : priced.filter((entry) => entry.fit.assessment.ok && entry.cents === best.cents);
  const tieBreak: EmbeddedTieBreak | null = level.length < 2 ? null : {
    plans: level.map((entry) => entry.estimate.vendor),
    decidedBy: level[0]!.fit.assessment.score > level[1]!.fit.assessment.score ? "fit-score" : "plan-name",
  };

  const ranking = priced.map((entry, place): EmbeddedPlanCost => ({
    position: place + 1,
    plan: entry.estimate.vendor,
    provider: entry.fit.name,
    cents: entry.cents,
    withinFreeTier: entry.estimate.withinFreeTier,
    eligible: entry.fit.assessment.ok,
    deltaCents: best === undefined ? null : entry.cents - best.cents,
    tied: priced.some((other) => other !== entry && other.cents === entry.cents),
  }));

  const rejectedCheaper = best === undefined ? [] : priced
    .filter((entry) => !entry.fit.assessment.ok && entry.cents < best.cents)
    .map((entry): EmbeddedRejectedSaving => ({
      plan: entry.estimate.vendor,
      provider: entry.fit.name,
      failures: [...entry.fit.assessment.failures],
      savingCents: best.cents - entry.cents,
    }));

  let fitChoiceCost: EmbeddedFitChoiceCost | null = null;
  if (fitChoice !== null) {
    const chosen = priced.find((entry) => entry.fit.name === fitChoice);
    // chooseProvider returns only an eligible provider, and all of its plans are priced here
    if (chosen === undefined || best === undefined) {
      throw new RangeError("fit choice " + fitChoice + " is not priced in tier " + tier.label);
    }
    fitChoiceCost = {
      provider: chosen.fit.name,
      plan: chosen.estimate.vendor,
      cents: chosen.cents,
      premiumCents: chosen.cents - best.cents,
    };
  }

  return {
    label: tier.label,
    signatures: estimates[0]!.signatures,
    ranking,
    pick: best === undefined ? null : { plan: best.estimate.vendor, provider: best.fit.name, cents: best.cents },
    tieBreak,
    rejectedCheaper,
    fitChoice: fitChoiceCost,
  };
}

/**
 * Prices every plan in every usage tier and sets each price beside its provider's fit verdict.
 *
 * Fails closed: an empty plan or tier list, a plan without own published terms, a plan listed
 * twice, a provider without a name, two profiles of one provider that assess differently, a tier
 * without a unique label, usage that estimateMonthlyCost refuses, or a cost that is not exact
 * cents all throw. A provider that fails a requirement is never picked, however cheap it is.
 * The input is not modified, and equal input in any plan order gives an equal matrix.
 */
export function summarizeEmbeddedProviderMatrix(input: EmbeddedProviderMatrixInput): EmbeddedProviderMatrix {
  if (typeof input !== "object" || input === null) throw new TypeError("expected a matrix input object");
  const { chain, plans, tiers } = input;
  if (typeof chain !== "string") throw new TypeError("the chain must be named as a string");
  if (!Array.isArray(plans) || plans.length === 0) throw new RangeError("expected at least one plan");
  if (!Array.isArray(tiers) || tiers.length === 0) throw new RangeError("expected at least one usage tier");

  const fits = collectFits(plans, chain);
  const planKeys = fits.flatMap((fit) => fit.plans).sort(byCodeUnit);
  const fitChoice = chooseProvider(fits.map((fit) => fit.profile), chain)?.name ?? null;

  const providers = fits.map((fit): EmbeddedProviderFit => ({
    provider: fit.name,
    plans: fit.plans.map((plan) => ({
      plan,
      floorCents: wholeCents(estimateMonthlyCost(plan, ZERO_USAGE).usdPerMonth, plan),
    })),
    eligible: fit.assessment.ok,
    failures: [...fit.assessment.failures],
    warnings: [...fit.assessment.warnings],
    score: fit.assessment.score,
    verdict: fit.verdict,
  }));

  const labels: string[] = [];
  const summaries: EmbeddedTierSummary[] = [];
  for (const tier of tiers) {
    if (typeof tier !== "object" || tier === null || typeof tier.label !== "string" || tier.label === "") {
      throw new TypeError("every usage tier needs a non-empty label");
    }
    if (labels.includes(tier.label)) throw new RangeError("usage tier listed twice: " + tier.label);
    labels.push(tier.label);
    if (typeof tier.usage !== "object" || tier.usage === null) {
      throw new TypeError("usage tier " + tier.label + " needs a usage object");
    }
    summaries.push(summarizeTier(tier, planKeys, fits, fitChoice));
  }

  return { chain, providers, fitChoice, tiers: summaries };
}
