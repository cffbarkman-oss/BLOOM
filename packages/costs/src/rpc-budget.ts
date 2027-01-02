/**
 * RPC credit budget: what a workload uses of one provider plan's published limits.
 *
 * `monthlyCost` in costs.ts prices RPC as one credit per call. Real methods are weighted:
 * a getProgramAccounts call costs ten standard calls, a DAS call ten, and some methods are
 * metered by what they return. This module takes a workload (calls per method per month and,
 * where known, peak calls per second), applies a provider's dated credit weights and rate limits,
 * and reports usage, headroom and which limit the workload reaches first.
 *
 * Planning only. It holds no keys, makes no network calls and is no measured bill. A weight
 * the provider does not publish, or a method this table does not list, stays unknown: it adds
 * nothing to the credit total and marks that total as a lower bound, never as zero.
 *
 * `explainRpcBudget` turns a report into a read-only breakdown: which methods use most of each limit.
 * `readRpcPlan` hands the same checked terms to gate-rpc-budget.ts, which holds live requests to them.
 */

/** How many credits one call of a method costs. */
export type CreditWeight =
  /** A flat published cost per call. */
  | { kind: "fixed"; credits: number }
  /** Metered upwards from a published floor (for example by returned results); `credits` is the floor. */
  | { kind: "minimum"; credits: number; note: string }
  /** The provider publishes no cost for this method. */
  | { kind: "unknown"; note: string };

export interface RpcMethodTerms {
  weight: CreditWeight;
  /**
   * Ids of the plan's per-second limits a call counts against, or null when the provider does not
   * publish which limit applies. A call that has a group limit and its own method limit counts
   * against both (the overlap is not published; counting both is the conservative reading).
   * An empty list states that no per-second limit applies.
   */
  rateLimits: readonly string[] | null;
  /** Plans the method is available on; absent means every plan. */
  availableOn?: readonly string[];
}

export interface RpcPlanTerms {
  usdPerMonth: number;
  /** Credits included in the subscription each month (overage is billed or autoscaled separately). */
  monthlyCredits: number;
  /** Published requests-per-second limit by id. */
  requestsPerSecond: Readonly<Record<string, number>>;
}

export interface RpcProviderTerms {
  provider: string;
  /** Date (YYYY-MM-DD) the published pages were read. */
  checkedOn: string;
  sources: readonly string[];
  plans: Readonly<Record<string, RpcPlanTerms>>;
  methods: Readonly<Record<string, RpcMethodTerms>>;
}

export interface RpcWorkloadLine {
  /** JSON-RPC or REST method name as the provider names it. */
  method: string;
  /** Calls per month: a non-negative safe integer. */
  callsPerMonth: number;
  /** Peak calls per second for this method, if known. Absent makes per-second usage a lower bound. */
  peakCallsPerSecond?: number;
}

export interface RpcWorkload {
  name: string;
  lines: readonly RpcWorkloadLine[];
}

export interface RpcBudgetLine {
  method: string;
  callsPerMonth: number;
  /** Credits this line uses per month, or null when the weight is unknown or the method is unavailable. */
  credits: number | null;
  /** published: fixed weight; minimum: metered from a floor, so credits is a lower bound. */
  basis: "published" | "minimum" | "unknown" | "unavailable";
  detail: string;
  /** The workload's peak rate for this method, or null when it gives none. */
  peakCallsPerSecond: number | null;
  /** Per-second limit ids the terms name for this method, or null when they publish none for it. */
  rateLimits: string[] | null;
}

export interface RpcLimitUsage {
  /** "monthly-credits" or a per-second limit id from the plan terms. */
  id: string;
  unit: "credits/month" | "requests/second";
  limit: number;
  /** Modelled usage against the limit (per-second usage adds up method peaks, as if they coincide). */
  usage: number;
  /** True when some usage behind this limit is unknown, so the real usage may be higher. */
  usageIsLowerBound: boolean;
  /** limit - usage; negative means over the limit. */
  headroom: number;
  /** usage / limit. Infinity only for a zero limit with any usage. */
  share: number;
  exceeded: boolean;
}

export interface RpcBudgetReport {
  provider: string;
  plan: string;
  termsCheckedOn: string;
  sources: readonly string[];
  workload: string;
  lines: RpcBudgetLine[];
  limits: RpcLimitUsage[];
  /**
   * The limit with the largest share of its published value, or null when the workload uses nothing.
   * Passing monthly credits means overage billing or autoscaling; passing a per-second limit means HTTP 429s.
   */
  firstLimitHit: RpcLimitUsage | null;
  /**
   * True when unknown usage could change which limit is first: some limit's usage is a lower bound,
   * or a method with a peak rate counts against a per-second limit this plan does not publish.
   */
  firstLimitHitIsUncertain: boolean;
  /** Methods with no published weight on this plan (unknown or not listed). */
  unknownMethods: string[];
  /** Methods the provider does not offer on this plan. */
  unavailableMethods: string[];
  /**
   * Methods with a peak rate and a per-second limit that is not known on this plan: the terms name none,
   * or they name an id the plan gives no value for.
   */
  rateLimitUnpublished: string[];
}

/** One method's part of one limit. */
export interface RpcMethodUsage {
  readonly method: string;
  readonly callsPerMonth: number;
  /** Modelled usage of the limit by this method, in the limit's unit. */
  readonly usage: number;
  /** usage / the limit's whole known usage: 0.75 means three quarters of what is counted. */
  readonly shareOfUsage: number;
  /** usage / the published limit. Infinity only for a zero limit. */
  readonly shareOfLimit: number;
  /** True when the method is metered from a floor, so it may use more than this. */
  readonly usageIsLowerBound: boolean;
}

/** Which methods use one limit of a plan. */
export interface RpcLimitBreakdown {
  /** "monthly-credits" or a per-second limit id, as in RpcLimitUsage. */
  readonly id: string;
  readonly unit: RpcLimitUsage["unit"];
  readonly limit: number;
  readonly usage: number;
  /** Methods with known usage of this limit, largest first; equal usage keeps the workload's order. */
  readonly methods: readonly RpcMethodUsage[];
  /** Methods that use, or may use, this limit by an unknown amount. They are never ranked as zero. */
  readonly unknownUsage: readonly string[];
  /** True when unknown or floor-metered usage could change which method is largest. */
  readonly orderIsUncertain: boolean;
}

export interface RpcUnavailableMethod {
  readonly method: string;
  readonly callsPerMonth: number;
  /** Why it is unavailable, with the plans that do offer it. */
  readonly detail: string;
}

/** A frozen explanation of one RpcBudgetReport. */
export interface RpcBudgetBreakdown {
  readonly plan: string;
  /** One entry per limit of the report, in the report's order. */
  readonly limits: readonly RpcLimitBreakdown[];
  /** Methods the plan does not offer, in workload order. They use none of its limits. */
  readonly unavailableMethods: readonly RpcUnavailableMethod[];
}

const PAID_PLANS = ["Developer", "Business", "Professional"] as const;

/** Standard Solana JSON-RPC HTTP methods, billed by Helius as "Standard RPC Calls" (1 credit). */
const STANDARD_SOLANA_METHODS = [
  "getAccountInfo", "getBalance", "getBlock", "getBlockCommitment", "getBlockHeight", "getBlockProduction",
  "getBlocks", "getBlocksWithLimit", "getBlockTime", "getClusterNodes", "getEpochInfo", "getEpochSchedule",
  "getFeeForMessage", "getFirstAvailableBlock", "getGenesisHash", "getHealth", "getHighestSnapshotSlot",
  "getIdentity", "getInflationGovernor", "getInflationRate", "getInflationReward", "getLargestAccounts",
  "getLatestBlockhash", "getLeaderSchedule", "getMaxRetransmitSlot", "getMaxShredInsertSlot",
  "getMinimumBalanceForRentExemption", "getMultipleAccounts", "getRecentPerformanceSamples",
  "getRecentPrioritizationFees", "getSignaturesForAddress", "getSignatureStatuses", "getSlot", "getSlotLeader",
  "getSlotLeaders", "getStakeMinimumDelegation", "getSupply", "getTokenAccountBalance",
  "getTokenAccountsByDelegate", "getTokenAccountsByOwner", "getTokenLargestAccounts", "getTokenSupply",
  "getTransaction", "getTransactionCount", "getVersion", "getVoteAccounts", "isBlockhashValid",
  "minimumLedgerSlot", "simulateTransaction",
] as const;

/** Helius DAS API methods; all cost 10 credits and share the DAS & Enhanced APIs per-second limit. */
const HELIUS_DAS_METHODS = [
  "getAsset", "getAssetProof", "getAssetProofBatch", "getNftEditions", "getAssetsByOwner",
  "getAssetsByAuthority", "getAssetsByCreator", "getAssetsByGroup", "searchAssets", "getAssetBatch",
  "getSignaturesForAsset", "getTokenAccounts",
] as const;

function heliusMethods(): Record<string, RpcMethodTerms> {
  const methods: Record<string, RpcMethodTerms> = Object.create(null);
  for (const name of STANDARD_SOLANA_METHODS) methods[name] = { weight: { kind: "fixed", credits: 1 }, rateLimits: ["rpc"] };
  for (const name of HELIUS_DAS_METHODS) methods[name] = { weight: { kind: "fixed", credits: 10 }, rateLimits: ["das"] };
  methods.getProgramAccounts = { weight: { kind: "fixed", credits: 10 }, rateLimits: ["rpc", "getProgramAccounts"] };
  methods.getProgramAccountsV2 = { weight: { kind: "fixed", credits: 1 }, rateLimits: ["rpc"] };
  // Staked-connection submission on the RPC endpoint. Sender is a separate endpoint and is not listed.
  methods.sendTransaction = { weight: { kind: "fixed", credits: 1 }, rateLimits: ["rpc", "sendTransaction"] };
  methods.simulateBundle = { weight: { kind: "fixed", credits: 1 }, rateLimits: ["rpc", "simulateBundle"] };
  methods.getPriorityFeeEstimate = { weight: { kind: "fixed", credits: 1 }, rateLimits: ["rpc"] };
  methods.getTransactionsForAddress = {
    weight: {
      kind: "minimum",
      credits: 10,
      note: "10 credits per 100 returned full transactions, rounded up, 10-credit minimum; signatures only 10 flat",
    },
    rateLimits: null,
  };
  methods.getTransfersByAddress = { weight: { kind: "fixed", credits: 10 }, rateLimits: null, availableOn: PAID_PLANS };
  return methods;
}

/**
 * Helius published credit weights and rate limits, read 2026-12-15. Prices and included credits
 * match the HELIUS_PLANS snapshot in costs.ts. Streaming (LaserStream), webhooks, Sender, Wallet API
 * and beta methods are not listed: estimating them needs data volume or event counts, not calls.
 */
export const HELIUS_RPC_TERMS: RpcProviderTerms = {
  provider: "Helius",
  checkedOn: "2026-12-15",
  sources: [
    "https://www.helius.dev/docs/billing/credits",
    "https://www.helius.dev/docs/billing/rate-limits",
  ],
  plans: {
    Free: {
      usdPerMonth: 0,
      monthlyCredits: 1_000_000,
      requestsPerSecond: { rpc: 10, das: 2, sendTransaction: 1, getProgramAccounts: 5, simulateBundle: 10 },
    },
    Developer: {
      usdPerMonth: 49,
      monthlyCredits: 10_000_000,
      requestsPerSecond: { rpc: 50, das: 10, sendTransaction: 5, getProgramAccounts: 25, simulateBundle: 50 },
    },
    Business: {
      usdPerMonth: 499,
      monthlyCredits: 100_000_000,
      requestsPerSecond: { rpc: 200, das: 50, sendTransaction: 50, getProgramAccounts: 50, simulateBundle: 200 },
    },
    Professional: {
      usdPerMonth: 999,
      monthlyCredits: 200_000_000,
      requestsPerSecond: { rpc: 500, das: 100, sendTransaction: 100, getProgramAccounts: 75, simulateBundle: 500 },
    },
  },
  methods: heliusMethods(),
};

/** An object literal, parsed JSON or an Object.create(null) record; never an array, class instance or boxed primitive. */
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

/** Any Unicode control character: ASCII C0 (U+0000 to U+001F), DEL (U+007F) and C1 (U+0080 to U+009F). */
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * A name that the report echoes and that the terms are looked up by. It is refused, never trimmed or cleaned:
 * " getSlot" would otherwise price as an unknown method, and a control character could forge a log line.
 */
function requireName(value: unknown, what: string): string {
  if (typeof value !== "string") throw new TypeError(what + " must be a string, got " + describeType(value));
  if (value.trim().length === 0) throw new RangeError(what + " is empty or only whitespace");
  if (value.trim() !== value) throw new RangeError(what + " has leading or trailing whitespace");
  if (CONTROL_CHARACTER.test(value)) throw new RangeError(what + " contains a control character");
  return value;
}

function requireLimit(value: unknown, what: string): number {
  if (typeof value !== "number") throw new TypeError(what + " must be a number, got " + describeType(value));
  if (!Number.isFinite(value) || value < 0) throw new RangeError(what + " must be finite and non-negative, got " + value);
  return value;
}

/** The selected plan's limits, read once and checked: headroom and share never see NaN or Infinity. */
interface CheckedPlan {
  monthlyCredits: number;
  requestsPerSecond: readonly (readonly [id: string, limit: number])[];
}

function checkTerms(terms: unknown): asserts terms is RpcProviderTerms {
  if (!isPlainObject(terms)) throw new TypeError("RPC provider terms must be a plain object, got " + describeType(terms));
  const provider = requireName(terms.provider, "RPC provider name");
  if (!isPlainObject(terms.plans)) throw new TypeError(provider + " plans must be a plain object, got " + describeType(terms.plans));
  if (!isPlainObject(terms.methods)) throw new TypeError(provider + " methods must be a plain object, got " + describeType(terms.methods));
}

function checkPlan(terms: RpcProviderTerms, plan: unknown): CheckedPlan {
  // A number or an object with toString would otherwise be coerced to a key by Object.hasOwn.
  const name = requireName(plan, terms.provider + " plan name");
  const planTerms: unknown = Object.hasOwn(terms.plans, name) ? terms.plans[name] : undefined;
  if (planTerms === undefined) throw new Error("unknown " + terms.provider + " plan: " + name);
  const what = terms.provider + " plan " + name;
  if (!isPlainObject(planTerms)) throw new TypeError(what + " terms must be a plain object, got " + describeType(planTerms));
  const monthlyCredits = requireLimit(planTerms.monthlyCredits, what + " monthly credits");
  const perSecond = planTerms.requestsPerSecond;
  if (!isPlainObject(perSecond)) throw new TypeError(what + " requests per second must be a plain object, got " + describeType(perSecond));
  const requestsPerSecond = Object.entries(perSecond).map(([id, limit]) => {
    requireName(id, what + " requests per second limit id");
    return [id, requireLimit(limit, what + " requests per second limit " + id)] as const;
  });
  return { monthlyCredits, requestsPerSecond };
}

/** A copy of a list of names; every element is checked, holes included. */
function requireNames(value: unknown, what: string, expected: string): string[] {
  if (!Array.isArray(value)) throw new TypeError(what + " must be " + expected + ", got " + describeType(value));
  const names: string[] = [];
  for (let at = 0; at < value.length; at += 1) {
    if (!Object.hasOwn(value, at)) throw new TypeError(what + "[" + at + "] is a hole in a sparse array");
    names.push(requireName(value[at], what + "[" + at + "]"));
  }
  return names;
}

function requireNote(value: unknown, what: string): string {
  if (typeof value !== "string") throw new TypeError(what + " must be a string, got " + describeType(value));
  return value;
}

function checkWeight(value: unknown, what: string): CreditWeight {
  if (!isPlainObject(value)) throw new TypeError(what + " must be a plain object, got " + describeType(value));
  const { kind, credits, note } = value;
  switch (kind) {
    case "fixed":
      return { kind, credits: requireLimit(credits, what + ".credits") };
    case "minimum":
      return { kind, credits: requireLimit(credits, what + ".credits"), note: requireNote(note, what + ".note") };
    case "unknown":
      return { kind, note: requireNote(note, what + ".note") };
    default:
      // Without this, a misspelt kind would be priced as a metered floor.
      throw new RangeError(what + ".kind must be fixed, minimum or unknown, got " + requireName(kind, what + ".kind"));
  }
}

/**
 * Checks every method of the terms, used by the workload or not, and returns copies. The estimate prices
 * only the copies. A plan or limit id that the terms do not define is allowed here: it may belong to a plan
 * that is not listed. The estimate reports it as unavailable or unpublished.
 */
function checkMethods(terms: RpcProviderTerms): Record<string, RpcMethodTerms> {
  const checked: Record<string, RpcMethodTerms> = Object.create(null);
  for (const [name, given] of Object.entries(terms.methods) as [string, unknown][]) {
    const what = terms.provider + " method " + requireName(name, terms.provider + " method name");
    if (!isPlainObject(given)) throw new TypeError(what + " terms must be a plain object, got " + describeType(given));
    const { weight, rateLimits, availableOn } = given;
    const method: RpcMethodTerms = {
      weight: checkWeight(weight, what + " weight"),
      rateLimits: rateLimits === null ? null : requireNames(rateLimits, what + " rateLimits", "an array or null"),
    };
    if (availableOn !== undefined) method.availableOn = requireNames(availableOn, what + " availableOn", "an array");
    checked[name] = method;
  }
  return checked;
}

/**
 * Checks the workload and returns its name and a copy of its lines. The estimate reads only the copy,
 * so a getter or a later edit cannot swap a checked number for NaN between the check and the sum.
 */
function checkWorkload(workload: unknown): { name: string; lines: RpcWorkloadLine[] } {
  if (!isPlainObject(workload)) throw new TypeError("workload must be a plain object, got " + describeType(workload));
  const name = requireName(workload.name, "workload name");
  const given: unknown = workload.lines;
  if (!Array.isArray(given)) throw new TypeError("workload lines must be an array, got " + describeType(given));
  if (given.length === 0) throw new Error("workload has no lines");
  const lines: RpcWorkloadLine[] = [];
  for (let at = 0; at < given.length; at += 1) {
    // forEach and map skip holes, so a sparse array would otherwise reach the sums as undefined.
    if (!Object.hasOwn(given, at)) throw new TypeError("workload lines[" + at + "] is a hole in a sparse array");
    const line: unknown = given[at];
    if (!isPlainObject(line)) throw new TypeError("workload lines[" + at + "] must be a plain object, got " + describeType(line));
    const method = requireName(line.method, "workload lines[" + at + "]: method name");
    if (lines.some((earlier) => earlier.method === method)) throw new Error("workload lists method " + method + " twice");
    const callsPerMonth = line.callsPerMonth;
    if (typeof callsPerMonth !== "number" || !Number.isSafeInteger(callsPerMonth) || callsPerMonth < 0) {
      throw new Error("calls per month for " + method + " must be a non-negative safe integer");
    }
    const peak = line.peakCallsPerSecond;
    if (peak === undefined) {
      lines.push({ method, callsPerMonth });
    } else if (typeof peak !== "number" || !Number.isFinite(peak) || peak < 0) {
      throw new Error("peak calls per second for " + method + " must be finite and non-negative");
    } else {
      lines.push({ method, callsPerMonth, peakCallsPerSecond: peak });
    }
  }
  return { name, lines };
}

/** One plan's limits and every method's terms. A checked copy, so later edits of the terms do not reach it. */
export interface RpcPlanLimits {
  readonly provider: string;
  readonly plan: string;
  readonly usdPerMonth: number;
  readonly monthlyCredits: number;
  /** The plan's per-second limits, in its own order. */
  readonly requestsPerSecond: readonly (readonly [id: string, limit: number])[];
  readonly methods: Readonly<Record<string, RpcMethodTerms>>;
}

/** Reads one plan of a provider's terms with the same checks as `estimateRpcBudget`. The price is checked too. */
export function readRpcPlan(terms: RpcProviderTerms, plan: string): RpcPlanLimits {
  checkTerms(terms);
  const { monthlyCredits, requestsPerSecond } = checkPlan(terms, plan);
  const usdPerMonth = requireLimit(terms.plans[plan]?.usdPerMonth, terms.provider + " plan " + plan + " price");
  return { provider: terms.provider, plan, usdPerMonth, monthlyCredits, requestsPerSecond, methods: checkMethods(terms) };
}

function priceLine(terms: RpcMethodTerms | undefined, plan: string, line: RpcWorkloadLine): RpcBudgetLine {
  const base = {
    method: line.method,
    callsPerMonth: line.callsPerMonth,
    peakCallsPerSecond: line.peakCallsPerSecond ?? null,
    rateLimits: terms === undefined || terms.rateLimits === null ? null : [...terms.rateLimits],
  };
  if (terms === undefined) {
    return { ...base, credits: null, basis: "unknown", detail: "no published weight in these terms" };
  }
  if (terms.availableOn !== undefined && !terms.availableOn.includes(plan)) {
    const offered = terms.availableOn.length === 0 ? "no plan" : terms.availableOn.join(", ");
    return { ...base, credits: null, basis: "unavailable", detail: "not offered on " + plan + "; available on " + offered };
  }
  const weight = terms.weight;
  if (weight.kind === "unknown") return { ...base, credits: null, basis: "unknown", detail: weight.note };
  const credits = line.callsPerMonth * weight.credits;
  if (!Number.isSafeInteger(credits)) throw new Error("credits for " + line.method + " exceed the safe integer range");
  return weight.kind === "fixed"
    ? { ...base, credits, basis: "published", detail: weight.credits + " credits per call" }
    : { ...base, credits, basis: "minimum", detail: "at least " + weight.credits + " credits per call; " + weight.note };
}

/** usage / limit, where any use of a zero limit is an infinite share and no use of it is zero. */
function shareOf(usage: number, limit: number): number {
  return limit === 0 ? (usage === 0 ? 0 : Number.POSITIVE_INFINITY) : usage / limit;
}

function limitUsage(id: string, unit: RpcLimitUsage["unit"], limit: number, usage: number, usageIsLowerBound: boolean): RpcLimitUsage {
  const share = shareOf(usage, limit);
  if (limit > 0 && !Number.isFinite(share)) {
    throw new RangeError("workload usage of limit " + id + " is too many times the limit for a finite share");
  }
  return {
    id,
    unit,
    limit,
    usage,
    usageIsLowerBound,
    headroom: limit - usage,
    share,
    exceeded: usage > limit,
  };
}

/** Whether a line's peak counts against a per-second limit of the plan. */
function countsAgainst(line: RpcBudgetLine, id: string): boolean {
  return line.basis !== "unavailable" && line.rateLimits !== null && line.rateLimits.includes(id);
}

/**
 * Estimate one workload against one plan of a provider's published terms.
 *
 * Malformed input is refused with an error naming the bad field.
 * No report is ever built from NaN or infinite limits, a coerced plan key or a sparse lines array.
 * Usage that is too large to add up exactly (credits) or finitely (peaks) is refused, never reported as Infinity.
 */
export function estimateRpcBudget(terms: RpcProviderTerms, plan: string, workload: RpcWorkload): RpcBudgetReport {
  checkTerms(terms);
  const planTerms = checkPlan(terms, plan);
  const methods = checkMethods(terms);
  const checked = checkWorkload(workload);

  const lines = checked.lines.map((line) =>
    priceLine(Object.hasOwn(methods, line.method) ? methods[line.method] : undefined, plan, line));

  let credits = 0;
  let creditsIsLowerBound = false;
  for (const line of lines) {
    if (line.credits === null) {
      if (line.callsPerMonth > 0) creditsIsLowerBound = true;
    } else {
      credits += line.credits;
      if (line.basis === "minimum" && line.callsPerMonth > 0) creditsIsLowerBound = true;
    }
  }
  if (!Number.isSafeInteger(credits)) throw new Error("monthly credits exceed the safe integer range");

  const limits: RpcLimitUsage[] = [limitUsage("monthly-credits", "credits/month", planTerms.monthlyCredits, credits, creditsIsLowerBound)];
  const rateLimitUnpublished: string[] = [];
  for (const [id, perSecond] of planTerms.requestsPerSecond) {
    let usage = 0;
    let lowerBound = false;
    for (const line of lines) {
      if (!countsAgainst(line, id)) continue;
      if (line.peakCallsPerSecond === null) {
        if (line.callsPerMonth > 0) lowerBound = true;
      } else {
        usage += line.peakCallsPerSecond;
      }
    }
    if (!Number.isFinite(usage)) throw new RangeError("peak calls per second for limit " + id + " add up past the finite number range");
    limits.push(limitUsage(id, "requests/second", perSecond, usage, lowerBound));
  }
  for (const line of lines) {
    if (line.peakCallsPerSecond === null || line.peakCallsPerSecond === 0 || line.basis === "unavailable") continue;
    const published = line.rateLimits !== null &&
      line.rateLimits.every((id) => planTerms.requestsPerSecond.some(([known]) => known === id));
    if (!published) rateLimitUnpublished.push(line.method);
  }

  // Ties keep the earlier limit (monthly credits first, then the plan's order).
  let first: RpcLimitUsage | null = null;
  for (const limit of limits) {
    if (limit.usage > 0 && (first === null || limit.share > first.share)) first = limit;
  }

  return {
    provider: terms.provider,
    plan,
    termsCheckedOn: terms.checkedOn,
    sources: terms.sources,
    workload: checked.name,
    lines,
    limits,
    firstLimitHit: first,
    firstLimitHitIsUncertain: limits.some((limit) => limit.usageIsLowerBound) || rateLimitUnpublished.length > 0,
    unknownMethods: lines.filter((line) => line.basis === "unknown").map((line) => line.method),
    unavailableMethods: lines.filter((line) => line.basis === "unavailable").map((line) => line.method),
    rateLimitUnpublished,
  };
}

/** One line's use of one limit: a number, "unknown", or null when the line does not use the limit. */
function lineUsage(line: RpcBudgetLine, limit: RpcLimitUsage): number | "unknown" | null {
  if (line.basis === "unavailable") return null;
  if (limit.unit === "credits/month") {
    if (line.credits === null) return line.callsPerMonth > 0 ? "unknown" : null;
    return line.credits > 0 ? line.credits : null;
  }
  if (line.rateLimits !== null && !line.rateLimits.includes(limit.id)) return null;
  const peak = line.peakCallsPerSecond;
  if (peak === 0 || (peak === null && line.callsPerMonth === 0)) return null;
  // With no published ids, the method may count against any per-second limit.
  return peak === null || line.rateLimits === null ? "unknown" : peak;
}

function explainLimit(lines: readonly RpcBudgetLine[], limit: RpcLimitUsage): RpcLimitBreakdown {
  const methods: RpcMethodUsage[] = [];
  const unknownUsage: string[] = [];
  for (const line of lines) {
    const usage = lineUsage(line, limit);
    if (usage === null) continue;
    if (usage === "unknown") {
      unknownUsage.push(line.method);
      continue;
    }
    methods.push(Object.freeze({
      method: line.method,
      callsPerMonth: line.callsPerMonth,
      usage,
      shareOfUsage: usage / limit.usage,
      shareOfLimit: shareOf(usage, limit.limit),
      usageIsLowerBound: limit.unit === "credits/month" && line.basis === "minimum",
    }));
  }
  methods.sort((a, b) => b.usage - a.usage);
  return Object.freeze({
    id: limit.id,
    unit: limit.unit,
    limit: limit.limit,
    usage: limit.usage,
    methods: Object.freeze(methods),
    unknownUsage: Object.freeze(unknownUsage),
    orderIsUncertain: unknownUsage.length > 0 || methods.some((entry) => entry.usageIsLowerBound),
  });
}

/**
 * Explain a report from estimateRpcBudget: for each limit of the plan, which methods use most of it, and which
 * methods the plan does not offer. The result is a frozen copy; the report is only read. It is modelled from the
 * same workload as the report, not measured usage.
 */
export function explainRpcBudget(report: RpcBudgetReport): RpcBudgetBreakdown {
  return Object.freeze({
    plan: report.plan,
    limits: Object.freeze(report.limits.map((limit) => explainLimit(report.lines, limit))),
    unavailableMethods: Object.freeze(report.lines
      .filter((line) => line.basis === "unavailable")
      .map(({ method, callsPerMonth, detail }) => Object.freeze({ method, callsPerMonth, detail }))),
  });
}
