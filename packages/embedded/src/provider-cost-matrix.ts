/**
 * Embedded wallet provider matrix: price and fit on one sheet, per usage tier.
 *
 * cost.ts records what a plan charges; providers.ts decides whether Bark may use its provider at
 * all. Either one alone misleads in a known way: the cheapest plan can belong to a provider Bark
 * must reject, and the best fit can cost two orders of magnitude more at trading intensity (F65).
 * This helper joins both for a decision record, one summary per usage tier the caller names.
 *
 * Per tier, every plan is listed in a total order: price, then eligible before rejected, then fit
 * score (higher first), then plan name by UTF-16 code unit. The pick is the first eligible plan.
 * When eligible plans share the pick's price, the tie is reported with the rule that broke it.
 * Rejected plans priced below the pick are listed with the amount they would save. That amount is
 * the monthly price of Bark's requirements. The fit choice (best score, blind to price) is priced
 * in every tier too, with its premium over the pick.
 *
 * All amounts are whole US cents, and only the final cent is rounded, upwards. The bill follows
 * the formula of estimateMonthlyCost, but in exact decimals: 0.1 means one tenth, not the binary
 * fraction next to it. The float formula can end just above a whole cent or a whole signature.
 * Rounding up then adds one that nobody owes, which can break a tie or swap two plans. An amount
 * here can therefore be lower than the cost.ts estimate.
 *
 * It reads no files, network or environment and signs nothing; it is arithmetic over
 * published-terms readings.
 */

import { COST_TERMS, type Usage } from "./cost.js";
import {
  assess,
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
  /** Whole signatures per month for this usage, rounded up. The same for every plan. */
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
  /**
   * The eligible provider with the highest fit score, blind to price. Null when none qualifies.
   * Equal scores fall to the first name by UTF-16 code unit. chooseProvider breaks that tie in the
   * machine's locale, so its answer for one input can differ between two machines.
   */
  fitChoice: string | null;
  /** One summary per tier, in the caller's order. */
  tiers: EmbeddedTierSummary[];
}

/**
 * The largest monthly cost the matrix accepts, in cents.
 *
 * Up to here every amount and every difference of two amounts is an exact number, and an amount
 * written as USD still names one cent. That bound is about 11 trillion USD a month.
 */
export const MAX_MATRIX_CENTS = 2 ** 50;

/** The month cost.ts assumes when the usage names no days. */
const DEFAULT_DAYS = 30;

/** An exact amount of zero or more: digits / 10^scale. The scale is a whole number from 0. */
interface Decimal {
  digits: bigint;
  scale: number;
}

const ZERO: Decimal = { digits: 0n, scale: 0 };
const CENTS_PER_USD: Decimal = { digits: 100n, scale: 0 };

/** One meter of a plan. It never bills when the price is null (not metered) or the allowance is null (unlimited). */
interface Meter {
  price: Decimal | null;
  /** Units the base fee covers. */
  included: Decimal | null;
  /** Units the free tier covers. */
  free: Decimal | null;
}

/** A plan's published terms, checked and exact. */
interface PlanTerms {
  plan: string;
  baseUsd: Decimal;
  signatures: Meter;
  users: Meter;
}

/** A tier's usage, checked and exact. */
interface Demand {
  users: Decimal;
  /** Always a whole number. */
  signatures: Decimal;
}

interface ProviderFit {
  name: string;
  assessment: Assessment;
  verdict: string;
  /** The assessment and verdict as one string, to compare two records of one provider. */
  fingerprint: string;
  plans: PlanTerms[];
}

interface PricedPlan {
  plan: string;
  fit: ProviderFit;
  cents: number;
  withinFreeTier: boolean;
}

/** A total order: strings by UTF-16 code unit, amounts by size. No locale is involved. */
function ascending<T extends string | bigint>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Reads a finite number, zero or more, as the shortest decimal that names it. */
function decimalOf(value: number): Decimal {
  // toExponential() without an argument keeps every digit the number needs, as in "1.25e-3"
  const [mantissa, exponent] = value.toExponential().split("e") as [string, string];
  const [whole, fraction = ""] = mantissa.split(".") as [string, string?];
  const digits = BigInt(whole + fraction);
  const scale = fraction.length - Number(exponent);
  return scale >= 0 ? { digits, scale } : { digits: digits * 10n ** BigInt(-scale), scale: 0 };
}

function digitsAt(value: Decimal, scale: number): bigint {
  return value.digits * 10n ** BigInt(scale - value.scale);
}

function plus(a: Decimal, b: Decimal): Decimal {
  const scale = Math.max(a.scale, b.scale);
  return { digits: digitsAt(a, scale) + digitsAt(b, scale), scale };
}

function times(a: Decimal, b: Decimal): Decimal {
  return { digits: a.digits * b.digits, scale: a.scale + b.scale };
}

/** What is used past the allowance; zero inside it. */
function excess(used: Decimal, allowance: Decimal): Decimal {
  const scale = Math.max(used.scale, allowance.scale);
  const over = digitsAt(used, scale) - digitsAt(allowance, scale);
  return over > 0n ? { digits: over, scale } : ZERO;
}

function roundUp(value: Decimal): bigint {
  const unit = 10n ** BigInt(value.scale);
  return (value.digits + unit - 1n) / unit;
}

/** Checks one number of a record and reads it exactly. The place and the field name go into the refusal. */
function exactly(value: unknown, place: string, kind: string, field: string): Decimal {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(place + ": expected finite " + kind + " (" + field + ")");
  }
  if (value < 0) throw new RangeError(place + ": " + kind + " cannot be negative (" + field + ")");
  return decimalOf(value);
}

/** Reads a plan's published terms once. Only an allowance may be Infinity, and only a price may be null. */
function termsOf(plan: string): PlanTerms {
  const { baseUsd, freeSignatures, freeMau, perSignatureUsd, perMauUsd, includedMau } = COST_TERMS[plan]!;
  const amount = (value: unknown, field: string): Decimal => exactly(value, "plan " + plan, "price terms", field);
  const price = (value: unknown, field: string): Decimal | null => value === null ? null : amount(value, field);
  const allowance = (value: unknown, field: string): Decimal | null => value === Infinity ? null : amount(value, field);
  const freeUses = allowance(freeSignatures, "freeSignatures");
  return {
    plan,
    baseUsd: amount(baseUsd, "baseUsd"),
    signatures: { price: price(perSignatureUsd, "perSignatureUsd"), included: freeUses, free: freeUses },
    users: {
      price: price(perMauUsd, "perMauUsd"),
      included: allowance(includedMau, "includedMau"),
      free: allowance(freeMau, "freeMau"),
    },
  };
}

/** Reads a tier's usage once, so every plan is priced on the same numbers. */
function demandOf(usage: Usage, label: string): Demand {
  const place = "usage tier " + label;
  const { maus, signaturesPerUserPerDay, days = DEFAULT_DAYS } = usage;
  const users = exactly(maus, place, "usage", "maus");
  const rate = exactly(signaturesPerUserPerDay, place, "usage", "signaturesPerUserPerDay");
  if (typeof days !== "number" || !Number.isFinite(days) || days <= 0) {
    throw new RangeError(place + ": expected a finite and positive observation duration (days)");
  }
  const signatures = roundUp(times(times(users, rate), decimalOf(days)));
  if (signatures > Number.MAX_SAFE_INTEGER) throw new RangeError(place + ": signature count exceeds supported range");
  return { users, signatures: { digits: signatures, scale: 0 } };
}

function chargeOf(meter: Meter, used: Decimal): Decimal {
  if (meter.price === null || meter.included === null) return ZERO;
  return times(excess(used, meter.included), meter.price);
}

function insideFreeTier(meter: Meter, used: Decimal): boolean {
  return meter.price === null || meter.free === null || excess(used, meter.free).digits === 0n;
}

/** The exact bill in US cents. Only the total is rounded up. */
function billOf(terms: PlanTerms, demand: Demand): bigint {
  const metered = plus(chargeOf(terms.signatures, demand.signatures), chargeOf(terms.users, demand.users));
  return roundUp(times(plus(terms.baseUsd, metered), CENTS_PER_USD));
}

/** Turns an exact bill into a number, or refuses it when it is past the bound. */
function wholeCents(cents: bigint, plan: string): number {
  if (cents > MAX_MATRIX_CENTS) {
    throw new RangeError("monthly cost of " + plan + " is not a whole number of cents up to 2^50");
  }
  return Number(cents);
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
    const terms = termsOf(plan);
    const known = fits.find((fit) => fit.name === provider.name);
    if (known === undefined) {
      fits.push({ name: provider.name, assessment, verdict, fingerprint, plans: [terms] });
    } else if (known.fingerprint !== fingerprint) {
      throw new RangeError("conflicting profiles for provider " + provider.name);
    } else {
      known.plans.push(terms);
    }
  }
  fits.sort((a, b) => ascending(a.name, b.name));
  for (const fit of fits) fit.plans.sort((a, b) => ascending(a.plan, b.plan));
  return fits;
}

/** The eligible provider with the highest score; equal scores fall to the first name by code unit. */
function bestFit(fits: readonly ProviderFit[]): string | null {
  const eligible = fits.filter((fit) => fit.assessment.ok);
  eligible.sort((a, b) => b.assessment.score - a.assessment.score || ascending(a.name, b.name));
  return eligible[0]?.name ?? null;
}

function summarizeTier(
  label: string,
  demand: Demand,
  fits: readonly ProviderFit[],
  fitChoice: string | null,
): EmbeddedTierSummary {
  const bills = fits.flatMap((fit) => fit.plans.map((terms) => ({ fit, terms, cents: billOf(terms, demand) })));
  // plan names are unique, so no two entries compare equal and the caller's order cannot show
  bills.sort((a, b) =>
    ascending(a.cents, b.cents) ||
    Number(b.fit.assessment.ok) - Number(a.fit.assessment.ok) ||
    b.fit.assessment.score - a.fit.assessment.score ||
    ascending(a.terms.plan, b.terms.plan));
  // the bound is checked in price order, so a refusal names the cheapest plan past it
  const priced = bills.map(({ fit, terms, cents }): PricedPlan => ({
    plan: terms.plan,
    fit,
    cents: wholeCents(cents, terms.plan),
    withinFreeTier: terms.baseUsd.digits === 0n &&
      insideFreeTier(terms.signatures, demand.signatures) && insideFreeTier(terms.users, demand.users),
  }));

  const best = priced.find((entry) => entry.fit.assessment.ok);
  const level = best === undefined ? [] : priced.filter((entry) => entry.fit.assessment.ok && entry.cents === best.cents);
  const tieBreak: EmbeddedTieBreak | null = level.length < 2 ? null : {
    plans: level.map((entry) => entry.plan),
    decidedBy: level[0]!.fit.assessment.score > level[1]!.fit.assessment.score ? "fit-score" : "plan-name",
  };

  const ranking = priced.map((entry, place): EmbeddedPlanCost => ({
    position: place + 1,
    plan: entry.plan,
    provider: entry.fit.name,
    cents: entry.cents,
    withinFreeTier: entry.withinFreeTier,
    eligible: entry.fit.assessment.ok,
    deltaCents: best === undefined ? null : entry.cents - best.cents,
    tied: priced.some((other) => other !== entry && other.cents === entry.cents),
  }));

  const rejectedCheaper = best === undefined ? [] : priced
    .filter((entry) => !entry.fit.assessment.ok && entry.cents < best.cents)
    .map((entry): EmbeddedRejectedSaving => ({
      plan: entry.plan,
      provider: entry.fit.name,
      failures: [...entry.fit.assessment.failures],
      savingCents: best.cents - entry.cents,
    }));

  let fitChoiceCost: EmbeddedFitChoiceCost | null = null;
  if (fitChoice !== null) {
    const chosen = priced.find((entry) => entry.fit.name === fitChoice);
    // bestFit returns only an eligible provider, and all of its plans are priced here
    if (chosen === undefined || best === undefined) {
      throw new RangeError("fit choice " + fitChoice + " is not priced in tier " + label);
    }
    fitChoiceCost = {
      provider: chosen.fit.name,
      plan: chosen.plan,
      cents: chosen.cents,
      premiumCents: chosen.cents - best.cents,
    };
  }

  return {
    label,
    signatures: Number(demand.signatures.digits),
    ranking,
    pick: best === undefined ? null : { plan: best.plan, provider: best.fit.name, cents: best.cents },
    tieBreak,
    rejectedCheaper,
    fitChoice: fitChoiceCost,
  };
}

/**
 * Prices every plan in every usage tier and sets each price beside its provider's fit verdict.
 *
 * Fails closed: an empty plan or tier list, a plan without own published terms, a plan listed
 * twice, a provider without a name, two profiles of one provider that assess differently and a
 * tier without a unique label all throw. So does any usage or price term that is not a finite
 * number of zero or more, a duration that is not positive, a signature count past the safe integer
 * range, and a cost above MAX_MATRIX_CENTS. The terms allow two exceptions: an allowance may be
 * Infinity (unlimited) and a price may be null (not metered).
 *
 * A provider that fails a requirement is never picked, however cheap it is. The input is not
 * modified. Equal input gives an equal matrix in any plan order and on any machine.
 */
export function summarizeEmbeddedProviderMatrix(input: EmbeddedProviderMatrixInput): EmbeddedProviderMatrix {
  if (typeof input !== "object" || input === null) throw new TypeError("expected a matrix input object");
  const { chain, plans, tiers } = input;
  if (typeof chain !== "string") throw new TypeError("the chain must be named as a string");
  if (!Array.isArray(plans) || plans.length === 0) throw new RangeError("expected at least one plan");
  if (!Array.isArray(tiers) || tiers.length === 0) throw new RangeError("expected at least one usage tier");

  const fits = collectFits(plans, chain);
  const fitChoice = bestFit(fits);

  const providers = fits.map((fit): EmbeddedProviderFit => ({
    provider: fit.name,
    // with nothing used no meter bills, so the floor is the base fee
    plans: fit.plans.map((terms) => ({
      plan: terms.plan,
      floorCents: wholeCents(billOf(terms, { users: ZERO, signatures: ZERO }), terms.plan),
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
    summaries.push(summarizeTier(tier.label, demandOf(tier.usage, tier.label), fits, fitChoice));
  }

  return { chain, providers, fitChoice, tiers: summaries };
}
