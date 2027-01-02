/**
 * RPC plan matrix: which Helius paid plan a workload is cheapest on, and what overage it buys.
 *
 * `estimateRpcBudget` measures one workload against one plan and `monthlyCost` picks one plan from
 * a flat call count. Neither shows the choice itself. This module prices each scenario on every plan
 * in HELIUS_PLANS, ranks the plans by total monthly cost and reports the overage credits each would buy.
 *
 * Rules, as elsewhere in this package:
 * - Integer dollars and credits only. Overage is a ceiling division of safe integers, never a float.
 * - Ties go to the larger included allocation: same bill, more headroom and higher per-second limits.
 * - Unknown is not "fits". A credit total that is a lower bound marks the ranking as uncertain. A per-second
 *   limit with unknown usage is "unknown", never "within".
 * - Malformed input is refused by name. Nothing here holds keys, signs or calls a network.
 *
 * Planning only, not a bill. The Free plan is not in HELIUS_PLANS, so this does not rank it.
 */

import {
  HELIUS_ADDITIONAL_CREDITS_USD_PER_MILLION,
  HELIUS_PLANS,
  monthlyCost,
} from "./costs.js";
import {
  HELIUS_RPC_TERMS,
  estimateRpcBudget,
  explainRpcBudget,
  type RpcBudgetBreakdown,
  type RpcBudgetReport,
  type RpcWorkload,
} from "./rpc-budget.js";

export type HeliusPlanName = keyof typeof HELIUS_PLANS;

export interface RpcPlanScenario {
  /** Monthly calls per method and, where known, peak calls per second. Its name names the scenario. */
  workload: RpcWorkload;
  /** True when mainnet LaserStream gRPC access is required. Developer has devnet gRPC only. */
  mainnetStreaming: boolean;
}

/** within: every per-second limit has headroom. unknown: no limit is passed, but some usage is not known. */
export type RpcRateLimitStatus = "within" | "exceeded" | "unknown";

export interface RpcPlanOption {
  plan: HeliusPlanName;
  /** 1 for the cheapest plan; ties are already broken, so ranks are distinct. */
  rank: number;
  baseUsdPerMonth: number;
  includedCredits: number;
  /** Monthly credits the workload uses on this plan, by published weights. */
  credits: number;
  /** True when some usage has no published weight or is metered from a floor. */
  creditsIsLowerBound: boolean;
  /** Credits beyond the included allocation, bought at the published additional-credit price. */
  overageCredits: number;
  /** Whole dollars those overage credits cost, rounded up. */
  overageUsd: number;
  totalUsdPerMonth: number;
  /** Same as creditsIsLowerBound: unpriced usage can only add overage. */
  totalIsLowerBound: boolean;
  grpc: (typeof HELIUS_PLANS)[HeliusPlanName]["grpc"];
  /** False when the scenario needs mainnet streaming and this plan's gRPC is devnet only. */
  meetsStreaming: boolean;
  rateLimits: RpcRateLimitStatus;
  /** Per-second limit ids the workload's peaks pass on this plan, in the plan's order. */
  rateLimitsExceeded: string[];
  /** Id of the limit with the largest share of its value, or null when nothing is used. */
  firstLimitHit: string | null;
  /** Which methods use most of each limit of this plan, and which it does not offer. */
  readonly breakdown: RpcBudgetBreakdown;
}

export interface RpcPlanScenarioSummary {
  scenario: string;
  mainnetStreaming: boolean;
  /** Every plan, cheapest first. */
  ranking: RpcPlanOption[];
  /** ranking[0].plan: the lowest bill, even if it misses the streaming need or per-second limits. */
  cheapest: HeliusPlanName;
  /**
   * The cheapest plan that meets the streaming need and is known to stay within every per-second limit,
   * or null when none is. Unknown per-second usage never qualifies.
   */
  cheapestWithinLimits: HeliusPlanName | null;
  /**
   * What monthlyCost prices as its RPC line for these credits and streaming need. It must equal the cheapest
   * streaming-capable total, and the summary is refused if it does not.
   */
  monthlyCostRpcUsd: number;
  /** True when the credit total is a lower bound, so more usage could reorder the plans. */
  rankingIsUncertain: boolean;
  /** Methods with no published weight in the terms. */
  unknownMethods: string[];
}

export interface RpcPlanMatrix {
  provider: string;
  termsCheckedOn: string;
  sources: readonly string[];
  usdPerMillionAdditionalCredits: number;
  scenarios: RpcPlanScenarioSummary[];
}

/** An object literal, parsed JSON or an Object.create(null) record. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

function describeType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  return typeof value === "object" ? "a non-plain object" : typeof value;
}

/** Ceiling of a / b for safe integers a >= 0 and b > 0, with no float step. */
function ceilDiv(a: number, b: number): number {
  const remainder = a % b;
  return (a - remainder) / b + (remainder === 0 ? 0 : 1);
}

/**
 * Reads the plan prices once and checks them against the rate-limit terms table. The two tables are separate
 * snapshots of the same pages. Any drift between them is refused, not priced.
 */
function checkedPlans(): { creditsPerUsd: number; plans: readonly HeliusPlanName[] } {
  const creditsPerUsd = 1_000_000 / HELIUS_ADDITIONAL_CREDITS_USD_PER_MILLION;
  if (!Number.isSafeInteger(creditsPerUsd) || creditsPerUsd <= 0) {
    throw new Error("additional credits per dollar must be a positive whole number, got " + creditsPerUsd);
  }
  const plans = Object.keys(HELIUS_PLANS) as HeliusPlanName[];
  for (const plan of plans) {
    const priced = HELIUS_PLANS[plan];
    const limited = Object.hasOwn(HELIUS_RPC_TERMS.plans, plan) ? HELIUS_RPC_TERMS.plans[plan] : undefined;
    if (limited === undefined) throw new Error("Helius plan " + plan + " has no rate-limit terms");
    if (limited.usdPerMonth !== priced.usdPerMonth || limited.monthlyCredits !== priced.includedCredits) {
      throw new Error("Helius plan " + plan + " price or included credits differ between the two snapshots");
    }
    if (!Number.isSafeInteger(priced.usdPerMonth) || !Number.isSafeInteger(priced.includedCredits)) {
      throw new Error("Helius plan " + plan + " price and included credits must be whole numbers");
    }
  }
  return { creditsPerUsd, plans };
}

/**
 * Copies a scenario once, field by field. A getter then cannot hand one workload to the Developer
 * estimate and another to the Business one. Line contents are checked by estimateRpcBudget on the frozen copy.
 */
function copyScenario(value: unknown, at: number): { workload: RpcWorkload; mainnetStreaming: boolean } {
  const where = "scenarios[" + at + "]";
  if (!isPlainObject(value)) throw new TypeError(where + " must be a plain object, got " + describeType(value));
  const { workload, mainnetStreaming } = value;
  if (typeof mainnetStreaming !== "boolean") {
    throw new TypeError(where + ".mainnetStreaming must be a boolean, got " + describeType(mainnetStreaming));
  }
  if (!isPlainObject(workload)) throw new TypeError(where + ".workload must be a plain object, got " + describeType(workload));
  const { name, lines } = workload;
  if (!Array.isArray(lines)) throw new TypeError(where + ".workload.lines must be an array, got " + describeType(lines));
  const copied: unknown[] = [];
  for (let line = 0; line < lines.length; line += 1) {
    if (!Object.hasOwn(lines, line)) throw new TypeError(where + ".workload.lines[" + line + "] is a hole in a sparse array");
    const given: unknown = lines[line];
    if (!isPlainObject(given)) {
      copied.push(given);
      continue;
    }
    const { method, callsPerMonth, peakCallsPerSecond } = given;
    copied.push(Object.freeze(peakCallsPerSecond === undefined
      ? { method, callsPerMonth }
      : { method, callsPerMonth, peakCallsPerSecond }));
  }
  const frozen = Object.freeze({ name, lines: Object.freeze(copied) }) as unknown as RpcWorkload;
  return { workload: frozen, mainnetStreaming };
}

function rateLimitsOf(budget: RpcBudgetReport): { status: RpcRateLimitStatus; exceeded: string[] } {
  const perSecond = budget.limits.filter((limit) => limit.unit === "requests/second");
  const exceeded = perSecond.filter((limit) => limit.exceeded).map((limit) => limit.id);
  if (exceeded.length > 0) return { status: "exceeded", exceeded };
  const unknown = perSecond.some((limit) => limit.usageIsLowerBound) || budget.rateLimitUnpublished.length > 0;
  return { status: unknown ? "unknown" : "within", exceeded };
}

function priceOption(plan: HeliusPlanName, budget: RpcBudgetReport, creditsPerUsd: number, mainnetStreaming: boolean): RpcPlanOption {
  const terms = HELIUS_PLANS[plan];
  const monthly = budget.limits.find((limit) => limit.id === "monthly-credits");
  if (monthly === undefined) throw new Error("RPC budget for " + plan + " has no monthly-credits limit");
  const credits = monthly.usage;
  if (!Number.isSafeInteger(credits) || credits < 0) throw new Error("credits on " + plan + " must be a non-negative safe integer");
  const overageCredits = Math.max(0, credits - terms.includedCredits);
  const overageUsd = ceilDiv(overageCredits, creditsPerUsd);
  const totalUsdPerMonth = terms.usdPerMonth + overageUsd;
  if (!Number.isSafeInteger(totalUsdPerMonth)) throw new Error("monthly total on " + plan + " exceeds the safe integer range");
  const rateLimits = rateLimitsOf(budget);
  return {
    plan,
    rank: 0,
    baseUsdPerMonth: terms.usdPerMonth,
    includedCredits: terms.includedCredits,
    credits,
    creditsIsLowerBound: monthly.usageIsLowerBound,
    overageCredits,
    overageUsd,
    totalUsdPerMonth,
    totalIsLowerBound: monthly.usageIsLowerBound,
    grpc: terms.grpc,
    meetsStreaming: !mainnetStreaming || terms.grpc === "devnet+mainnet",
    rateLimits: rateLimits.status,
    rateLimitsExceeded: rateLimits.exceeded,
    firstLimitHit: budget.firstLimitHit === null ? null : budget.firstLimitHit.id,
    breakdown: explainRpcBudget(budget),
  };
}

/** Cheaper first; at equal cost the larger included allocation first; then plan name by code unit. */
function compareOptions(a: RpcPlanOption, b: RpcPlanOption): number {
  if (a.totalUsdPerMonth !== b.totalUsdPerMonth) return a.totalUsdPerMonth - b.totalUsdPerMonth;
  if (a.includedCredits !== b.includedCredits) return b.includedCredits - a.includedCredits;
  return a.plan < b.plan ? -1 : a.plan > b.plan ? 1 : 0;
}

/**
 * The RPC line monthlyCost prices for these credits. It picks its own plan from a flat call count, so
 * passing the weighted credits as calls asks it the same question. The other profile fields price lines
 * this summary ignores: no traders, no sender, and a published free wallet tier.
 */
function monthlyCostRpc(credits: number, mainnetStreaming: boolean): number {
  const report = monthlyCost({
    traders: 0,
    signaturesPerTraderPerDay: 0,
    rpcCallsPerMonth: credits,
    senderTpsPeak: 0,
    streaming: mainnetStreaming,
    walletVendor: "paraFree",
  });
  const rpc = report.lines.find((line) => line.name === "rpc");
  if (rpc === undefined || rpc.usdPerMonth === null) throw new Error("monthlyCost returned no priced rpc line");
  return rpc.usdPerMonth;
}

function summarizeScenario(
  scenario: { workload: RpcWorkload; mainnetStreaming: boolean },
  plans: readonly HeliusPlanName[],
  creditsPerUsd: number,
): RpcPlanScenarioSummary {
  const budgets = plans.map((plan) => estimateRpcBudget(HELIUS_RPC_TERMS, plan, scenario.workload));
  const options = plans.map((plan, at) => priceOption(plan, budgets[at], creditsPerUsd, scenario.mainnetStreaming));
  const ranking = [...options].sort(compareOptions).map((option, at) => ({ ...option, rank: at + 1 }));

  const capable = ranking.find((option) => option.meetsStreaming);
  if (capable === undefined) throw new Error("no Helius plan in HELIUS_PLANS offers mainnet streaming");
  const monthlyCostRpcUsd = monthlyCostRpc(capable.credits, scenario.mainnetStreaming);
  if (monthlyCostRpcUsd !== capable.totalUsdPerMonth) {
    throw new Error("monthlyCost prices " + monthlyCostRpcUsd + " USD but the cheapest capable plan " +
      capable.plan + " costs " + capable.totalUsdPerMonth + " USD");
  }

  const usable = ranking.find((option) => option.meetsStreaming && option.rateLimits === "within");
  return {
    scenario: budgets[0].workload,
    mainnetStreaming: scenario.mainnetStreaming,
    ranking,
    cheapest: ranking[0].plan,
    cheapestWithinLimits: usable === undefined ? null : usable.plan,
    monthlyCostRpcUsd,
    rankingIsUncertain: ranking.some((option) => option.creditsIsLowerBound),
    unknownMethods: [...budgets[0].unknownMethods],
  };
}

/**
 * Price each scenario on every Helius paid plan and rank the plans by total monthly cost.
 *
 * Scenarios keep their input order and must have distinct workload names. An empty list, a sparse list,
 * a malformed scenario or any workload estimateRpcBudget refuses (negative or fractional calls, unknown
 * shapes, duplicate methods) stops the whole summary with a named error: no partial matrix is returned.
 */
export function summarizeRpcPlanMatrix(scenarios: readonly RpcPlanScenario[]): RpcPlanMatrix {
  const given: unknown = scenarios;
  if (!Array.isArray(given)) throw new TypeError("scenarios must be an array, got " + describeType(given));
  if (given.length === 0) throw new Error("no scenarios to compare");
  const { creditsPerUsd, plans } = checkedPlans();

  const summaries: RpcPlanScenarioSummary[] = [];
  for (let at = 0; at < given.length; at += 1) {
    if (!Object.hasOwn(given, at)) throw new TypeError("scenarios[" + at + "] is a hole in a sparse array");
    const summary = summarizeScenario(copyScenario(given[at], at), plans, creditsPerUsd);
    if (summaries.some((earlier) => earlier.scenario === summary.scenario)) {
      throw new Error("scenario " + summary.scenario + " is listed twice");
    }
    summaries.push(summary);
  }

  return {
    provider: HELIUS_RPC_TERMS.provider,
    termsCheckedOn: HELIUS_RPC_TERMS.checkedOn,
    sources: HELIUS_RPC_TERMS.sources,
    usdPerMillionAdditionalCredits: HELIUS_ADDITIONAL_CREDITS_USD_PER_MILLION,
    scenarios: summaries,
  };
}
