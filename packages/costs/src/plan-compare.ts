/**
 * Stack and Helius RPC tier comparison, built only from the published terms in costs.ts and rpc-budget.ts.
 *
 * Two planners, both read-only over the dated terms (no constant in this file is a price):
 *
 * - `compareStackProfiles` prices several caller-supplied stack profiles with `monthlyCost` and ranks
 *   them. Each scenario keeps every line with its own basis, and the published and estimated parts are
 *   added up apart, so an estimate never reads as part of a published bill. A scenario with a line that
 *   has no known price ranks after all the fully priced ones, because an unknown price is not a cheap one.
 * - `compareHeliusRpcPlans` runs one weighted RPC workload against every Helius plan, Free
 *   included, with `estimateRpcBudget`. It prices the paid plans' extra credits and picks the cheapest plan that
 *   fits. A per-second limit cannot be bought off, so passing one rules the plan out. Each plan also carries a
 *   read-only breakdown: which methods use most of each limit, and which methods the plan does not offer.
 *
 * Planning only: it holds no keys, makes no network calls, has no fee code and is no measured bill.
 */

import { HELIUS_ADDITIONAL_CREDITS_USD_PER_MILLION, HELIUS_PLANS, monthlyCost, type CostReport, type LineItem, type Profile } from "./costs.js";
import { HELIUS_RPC_TERMS, estimateRpcBudget, explainRpcBudget, type RpcBudgetBreakdown, type RpcBudgetReport, type RpcWorkload } from "./rpc-budget.js";

export type HeliusPlanName = keyof typeof HELIUS_PLANS;

export interface StackScenario {
  readonly label: string;
  readonly profile: Profile;
}

export interface RankedStackScenario {
  label: string;
  /** Zero-based place of this scenario in the caller's list. */
  inputPosition: number;
  /** One-based place after ranking; unique, ties keep input order. */
  rank: number;
  /** True when the scenario before it in the ranking has the same priced group and the same known cents. */
  tiedWithPrevious: boolean;
  /** The Helius plan monthlyCost chose, or null when its rpc line names no plan this module knows. */
  heliusPlan: HeliusPlanName | null;
  /** Sum of the published lines, exact to the cent. */
  publishedUsd: number;
  /** Sum of the estimate lines, exact to the cent; never folded into publishedUsd. */
  estimatedUsd: number;
  /** publishedUsd + estimatedUsd in whole cents; the ranking key. */
  knownCents: number;
  /** Names of lines with no known price. Non-empty means every total here is a lower bound. */
  unavailableLines: string[];
  /** monthlyCost's own whole-dollar total (known lines, rounded up). */
  totalUsd: number;
  totalIsLowerBound: boolean;
  /** USD above the cheapest fully priced scenario, or null when either side is not fully priced. */
  usdAboveCheapest: number | null;
  /** The full monthlyCost report, lines untouched. */
  report: CostReport;
}

export interface StackCostComparison {
  /** Cheapest first: fully priced scenarios by known cents, then the lower-bound ones by known cents; ties keep input order. */
  scenarios: RankedStackScenario[];
  /** Label of the cheapest fully priced scenario; null when none is. */
  cheapest: string | null;
  /** True when some scenario has a line with no known price, so the ranking past the priced group is not a cost order. */
  rankingHasLowerBounds: boolean;
}

/** Why a Helius plan cannot carry the workload. */
export type RpcPlanBlocker =
  /** Monthly credits are exceeded on a plan with no additional-credit price in these terms. */
  | { kind: "monthly-credits"; usage: number; limit: number }
  /** A published per-second limit is exceeded (HTTP 429s; not something money buys). */
  | { kind: "requests-per-second"; id: string; usage: number; limit: number }
  /** The workload lists a method the plan does not offer. */
  | { kind: "method-unavailable"; method: string }
  /** Mainnet LaserStream is required, but this plan's published gRPC access lacks mainnet or is not published. */
  | { kind: "mainnet-streaming"; grpc: string | null };

export interface RpcPlanOption {
  plan: string;
  /** Published subscription price. */
  subscriptionUsd: number;
  /** Credits above the plan's included credits (0 when within). */
  extraCredits: number;
  /** Extra credits at the published per-million rate, rounded up; null when the plan cannot buy them. */
  extraCreditsUsd: number | null;
  /** subscriptionUsd + extraCreditsUsd, or null when the plan is blocked. */
  totalUsd: number | null;
  /** published: subscription only; estimate: includes extra credits; unavailable: blocked. */
  basis: "published" | "estimate" | "unavailable";
  blockers: RpcPlanBlocker[];
  budget: RpcBudgetReport;
  /** Which methods use most of each limit of this plan, and which it does not offer. Present on blocked plans too. */
  readonly breakdown: RpcBudgetBreakdown;
}

export interface RpcPlanComparison {
  provider: string;
  termsCheckedOn: string;
  workload: string;
  mainnetStreaming: boolean;
  /** One option per plan, in the order of the published terms (Free first). */
  options: RpcPlanOption[];
  /** Cheapest unblocked plan; a cost tie goes to the larger plan (more included credits). Null when none fits. */
  selected: string | null;
  /**
   * True when a plan is selected and some of its usage is unknown (unknown weights, metered floors, missing peaks
   * or unpublished rate limits), so real usage may be higher and that plan may cost more or not fit. "None fits" is
   * not marked: unknown usage can only add to what already does not fit.
   */
  selectionIsUncertain: boolean;
}

const RPC_LINE = "rpc";

/**
 * The Helius plan named at the start of the rpc line from monthlyCost. The line format belongs to costs.ts,
 * so a changed format yields null (unknown), never a guess.
 */
function heliusPlanOf(lines: readonly LineItem[]): HeliusPlanName | null {
  const rpc = lines.find((line) => line.name === RPC_LINE);
  if (rpc === undefined) return null;
  for (const name of Object.keys(HELIUS_PLANS) as HeliusPlanName[]) {
    if (rpc.detail.startsWith("Helius " + name + ":")) return name;
  }
  return null;
}

/** A line price in whole cents. monthlyCost prices lines to the cent, so anything finer is refused, not rounded away. */
function centsOf(line: LineItem & { usdPerMonth: number }): number {
  const cents = Math.round(line.usdPerMonth * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(cents - line.usdPerMonth * 100) > 1e-6) {
    throw new RangeError("line " + line.name + " is not priced in whole cents: " + line.usdPerMonth);
  }
  return cents;
}

function describeType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  return typeof value;
}

function requireLabel(value: unknown, at: number): string {
  const what = "stack scenario " + at + " label";
  if (typeof value !== "string") throw new TypeError(what + " must be a string, got " + describeType(value));
  if (value.trim().length === 0) throw new RangeError(what + " is empty or only whitespace");
  if (value.trim() !== value) throw new RangeError(what + " has leading or trailing whitespace");
  if (/\p{Cc}/u.test(value)) throw new RangeError(what + " contains a control character");
  return value;
}

interface PricedScenario {
  label: string;
  inputPosition: number;
  report: CostReport;
  heliusPlan: HeliusPlanName | null;
  publishedCents: number;
  estimatedCents: number;
  unavailableLines: string[];
}

function priceScenario(label: string, inputPosition: number, profile: Profile): PricedScenario {
  let report: CostReport;
  try {
    report = monthlyCost(profile);
  } catch (error) {
    // Keep the error's class (TypeError or RangeError) and say which scenario was refused.
    const message = error instanceof Error ? error.message : String(error);
    const Kind = error instanceof TypeError ? TypeError : error instanceof RangeError ? RangeError : Error;
    throw new Kind("stack scenario " + inputPosition + " (" + label + ") refused: " + message, { cause: error });
  }
  let publishedCents = 0;
  let estimatedCents = 0;
  const unavailableLines: string[] = [];
  for (const line of report.lines) {
    if (line.usdPerMonth === null) {
      unavailableLines.push(line.name);
      continue;
    }
    const cents = centsOf(line as LineItem & { usdPerMonth: number });
    if (line.basis === "published") publishedCents += cents;
    else if (line.basis === "estimate") estimatedCents += cents;
    else throw new RangeError("line " + line.name + " has a price but basis " + line.basis);
  }
  return { label, inputPosition, report, heliusPlan: heliusPlanOf(report.lines), publishedCents, estimatedCents, unavailableLines };
}

/**
 * Price and rank stack profiles. Every profile goes through monthlyCost unchanged, so a malformed one is
 * refused with monthlyCost's error, prefixed with the scenario's place and label. Labels must be unique.
 */
export function compareStackProfiles(profiles: readonly StackScenario[]): StackCostComparison {
  if (!Array.isArray(profiles)) throw new TypeError("stack scenarios must be an array, got " + describeType(profiles));
  // Read the length and every entry once, so a getter cannot hand the ranking another list.
  const count = profiles.length;
  if (count === 0) throw new RangeError("no stack scenarios to compare");
  const priced: PricedScenario[] = [];
  for (let at = 0; at < count; at += 1) {
    if (!Object.hasOwn(profiles, at)) throw new TypeError("stack scenario " + at + " is a hole in a sparse array");
    const entry: unknown = profiles[at];
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new TypeError("stack scenario " + at + " must be an object, got " + describeType(entry));
    }
    const { label: rawLabel, profile } = entry as { label: unknown; profile: unknown };
    const label = requireLabel(rawLabel, at);
    if (priced.some((earlier) => earlier.label === label)) throw new RangeError("stack scenario label " + label + " is used twice");
    if (typeof profile !== "object" || profile === null || Array.isArray(profile)) {
      throw new TypeError("stack scenario " + at + " (" + label + ") profile must be an object, got " + describeType(profile));
    }
    priced.push(priceScenario(label, at, profile as Profile));
  }

  const isPriced = (scenario: PricedScenario): boolean => scenario.unavailableLines.length === 0;
  const knownCents = (scenario: PricedScenario): number => scenario.publishedCents + scenario.estimatedCents;
  const ranked = [...priced].sort((a, b) =>
    Number(isPriced(b)) - Number(isPriced(a)) || knownCents(a) - knownCents(b) || a.inputPosition - b.inputPosition);

  const cheapest = ranked.find(isPriced) ?? null;
  const scenarios = ranked.map((scenario, at): RankedStackScenario => {
    const previous = at === 0 ? undefined : ranked[at - 1];
    const priceKnown = isPriced(scenario);
    return {
      label: scenario.label,
      inputPosition: scenario.inputPosition,
      rank: at + 1,
      tiedWithPrevious: previous !== undefined && isPriced(previous) === priceKnown && knownCents(previous) === knownCents(scenario),
      heliusPlan: scenario.heliusPlan,
      publishedUsd: scenario.publishedCents / 100,
      estimatedUsd: scenario.estimatedCents / 100,
      knownCents: knownCents(scenario),
      unavailableLines: scenario.unavailableLines,
      totalUsd: scenario.report.totalUsd,
      totalIsLowerBound: scenario.report.totalIsLowerBound,
      usdAboveCheapest: cheapest === null || !priceKnown ? null : (knownCents(scenario) - knownCents(cheapest)) / 100,
      report: scenario.report,
    };
  });
  return {
    scenarios,
    cheapest: cheapest === null ? null : cheapest.label,
    rankingHasLowerBounds: priced.some((scenario) => !isPriced(scenario)),
  };
}

/** Credits one dollar buys at the published additional-credit rate. */
const CREDITS_PER_DOLLAR = 1_000_000 / HELIUS_ADDITIONAL_CREDITS_USD_PER_MILLION;

/** Whole dollars for `credits` extra credits, rounded up, in integer arithmetic (no float error at a boundary). */
function extraCreditsDollars(credits: number): number {
  let dollars = Math.floor(credits / CREDITS_PER_DOLLAR);
  // Float division of two safe integers can land one off an exact multiple; exact products correct it.
  while (dollars > 0 && dollars * CREDITS_PER_DOLLAR > credits) dollars -= 1;
  while ((dollars + 1) * CREDITS_PER_DOLLAR <= credits) dollars += 1;
  return dollars * CREDITS_PER_DOLLAR < credits ? dollars + 1 : dollars;
}

/**
 * A copy of the workload with each field read exactly once, so every plan is priced from the same numbers
 * even when the caller's object has getters. Shapes it cannot copy pass through for estimateRpcBudget to refuse.
 */
function snapshotWorkload(workload: unknown): unknown {
  if (typeof workload !== "object" || workload === null || Array.isArray(workload)) return workload;
  const proto: unknown = Object.getPrototypeOf(workload);
  if (proto !== null && proto !== Object.prototype) return workload;
  const { name, lines } = workload as { name: unknown; lines: unknown };
  if (!Array.isArray(lines)) return { name, lines };
  const length = lines.length;
  const copied: unknown[] = [];
  copied.length = length;
  for (let at = 0; at < length; at += 1) {
    if (!Object.hasOwn(lines, at)) continue; // the hole stays, and estimateRpcBudget refuses it by place
    const line: unknown = lines[at];
    if (typeof line !== "object" || line === null || Array.isArray(line)) {
      copied[at] = line;
      continue;
    }
    const lineProto: unknown = Object.getPrototypeOf(line);
    if (lineProto !== null && lineProto !== Object.prototype) {
      copied[at] = line;
      continue;
    }
    const { method, callsPerMonth, peakCallsPerSecond } = line as { method: unknown; callsPerMonth: unknown; peakCallsPerSecond?: unknown };
    copied[at] = peakCallsPerSecond === undefined ? { method, callsPerMonth } : { method, callsPerMonth, peakCallsPerSecond };
  }
  return { name, lines: copied };
}

function planOption(plan: string, budget: RpcBudgetReport, mainnetStreaming: boolean): RpcPlanOption {
  const terms = HELIUS_RPC_TERMS.plans[plan];
  const subscriptionUsd = terms.usdPerMonth;
  const blockers: RpcPlanBlocker[] = [];
  const paid: HeliusPlanName | null = Object.hasOwn(HELIUS_PLANS, plan) ? plan as HeliusPlanName : null;

  if (mainnetStreaming) {
    const grpc = paid === null ? null : HELIUS_PLANS[paid].grpc;
    if (grpc === null || !grpc.split("+").includes("mainnet")) blockers.push({ kind: "mainnet-streaming", grpc });
  }
  for (const method of budget.unavailableMethods) blockers.push({ kind: "method-unavailable", method });

  let extraCredits = 0;
  let extraCreditsUsd: number | null = 0;
  for (const limit of budget.limits) {
    if (!limit.exceeded) continue;
    if (limit.unit === "requests/second") {
      blockers.push({ kind: "requests-per-second", id: limit.id, usage: limit.usage, limit: limit.limit });
    } else {
      extraCredits = limit.usage - limit.limit;
      if (paid === null) {
        // These terms publish no additional-credit price for this plan; its overage is never priced as free.
        extraCreditsUsd = null;
        blockers.push({ kind: "monthly-credits", usage: limit.usage, limit: limit.limit });
      } else {
        extraCreditsUsd = extraCreditsDollars(extraCredits);
      }
    }
  }
  const blocked = blockers.length > 0;
  return {
    plan,
    subscriptionUsd,
    extraCredits,
    extraCreditsUsd,
    totalUsd: blocked || extraCreditsUsd === null ? null : subscriptionUsd + extraCreditsUsd,
    basis: blocked ? "unavailable" : extraCredits > 0 ? "estimate" : "published",
    blockers,
    budget,
    breakdown: explainRpcBudget(budget),
  };
}

/**
 * Compare one workload across every Helius plan in HELIUS_RPC_TERMS, then select the cheapest plan that fits.
 * A malformed workload is refused with estimateRpcBudget's error. `mainnetStreaming` must be a boolean:
 * when true, a plan is selectable only if its published gRPC access in HELIUS_PLANS includes mainnet.
 */
export function compareHeliusRpcPlans(workload: RpcWorkload, options: { mainnetStreaming: boolean } = { mainnetStreaming: false }): RpcPlanComparison {
  if (typeof options !== "object" || options === null) throw new TypeError("options must be an object, got " + describeType(options));
  const { mainnetStreaming } = options;
  if (typeof mainnetStreaming !== "boolean") throw new TypeError("mainnetStreaming must be a boolean, got " + describeType(mainnetStreaming));
  const snapshot = snapshotWorkload(workload) as RpcWorkload;

  const planOptions = Object.keys(HELIUS_RPC_TERMS.plans).map((plan) =>
    planOption(plan, estimateRpcBudget(HELIUS_RPC_TERMS, plan, snapshot), mainnetStreaming));

  let selected: RpcPlanOption | null = null;
  for (const option of planOptions) {
    if (option.totalUsd === null) continue;
    // Plans are listed smallest first, so "<=" hands a cost tie to the larger plan, as costs.ts does.
    if (selected === null || selected.totalUsd === null || option.totalUsd <= selected.totalUsd) selected = option;
  }
  const first = planOptions[0];
  return {
    provider: HELIUS_RPC_TERMS.provider,
    termsCheckedOn: HELIUS_RPC_TERMS.checkedOn,
    workload: first.budget.workload,
    mainnetStreaming,
    options: planOptions,
    selected: selected === null ? null : selected.plan,
    selectionIsUncertain: selected !== null && selected.budget.firstLimitHitIsUncertain,
  };
}
