/**
 * Marketplace read budget: the RPC credits that the reads behind one buy preview and one sell preview would use.
 *
 *   marketplaceReadBudget(HELIUS_RPC_TERMS, "Free", {
 *     buy: [{ method: "getMultipleAccounts", calls: 2 }, { method: "simulateTransaction", calls: 1 }],
 *     sell: [{ method: "getMultipleAccounts", calls: 1 }, { method: "notInTheTerms", calls: 1 }],
 *   });
 *   // buy: estimated, 3 credits. sell: unknown, because one of its methods has no price.
 *
 * - The caller supplies the plan terms and both read plans. Nothing here fills a gap.
 * - A read without an exact price makes its side unknown. The gap never counts as 0, not even when it has 0 calls.
 *   Each read says why it has no price. So "unknown" and "not offered on this plan" stay apart.
 * - Buy and sell are two read plans with two estimates. A gap in one does not touch the other, and there is no total.
 * - Malformed input is refused by name, as elsewhere in this package.
 *
 * These are credits of the RPC provider, modelled from dated terms. They are not a measured bill, and not what a
 * trade costs its user. `estimateRpcBudget` holds a whole month against a plan's limits. This module prices one
 * preview. Nothing here reaches a network, holds a key, signs or pays.
 */

import { readRpcPlan, type RpcBudgetLine, type RpcPlanLimits, type RpcProviderTerms } from "./rpc-budget.js";

export type MarketplaceReadSide = "buy" | "sell";

export interface MarketplaceRead {
  /** JSON-RPC method name, as the terms name it. A read plan lists each method once. */
  readonly method: string;
  /** Calls for one preview. A whole number, 0 included. Count retries too: a provider may charge for each try. */
  readonly calls: number;
}

/** The reads of one preview, for each side. Leave out a side when its reads are not known, or pass null. */
export type MarketplaceReadPlans = { readonly [Side in MarketplaceReadSide]?: readonly MarketplaceRead[] | null };

export interface MarketplaceReadCost {
  readonly method: string;
  readonly calls: number;
  /**
   * As in RpcBudgetLine. Only "published" comes with a price. "minimum": the terms give a floor, and what a call
   * returns sets the rest. "unknown": the terms give no price. "unavailable": this plan does not offer the method.
   */
  readonly basis: RpcBudgetLine["basis"];
  readonly creditsPerCall: number | null;
  /** calls * creditsPerCall, exactly. Null without a price. */
  readonly credits: number | null;
}

export type MarketplaceReadEstimate =
  | {
    readonly state: "estimated";
    readonly reads: readonly MarketplaceReadCost[];
    /** The exact sum over the reads. */
    readonly credits: number;
  }
  | {
    readonly state: "unknown";
    /** At least one read has no price. Null when the read plan itself is missing. */
    readonly reads: readonly MarketplaceReadCost[] | null;
    readonly credits: null;
  };

export interface MarketplaceReadBudget {
  readonly provider: string;
  readonly plan: string;
  /** Date (YYYY-MM-DD) the provider's terms were read. */
  readonly termsCheckedOn: string;
  readonly buy: MarketplaceReadEstimate;
  readonly sell: MarketplaceReadEstimate;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * Estimates the credits of one buy preview and of one sell preview, each from its own reads. The result is a
 * frozen copy.
 *
 * Throws for terms or a plan that `readRpcPlan` refuses, for a malformed or empty read plan, and for credits that
 * are not exact. One such fault stops both estimates, so no half-checked budget ever gets out.
 */
export function marketplaceReadBudget(
  terms: RpcProviderTerms,
  plan: string,
  reads: MarketplaceReadPlans,
): MarketplaceReadBudget {
  // Read once here. So the result names the checked provider and date.
  const { provider, checkedOn, plans, methods } = requirePlainObject(terms, "RPC provider terms");
  const offer = readRpcPlan({ provider, checkedOn, sources: [], plans, methods } as RpcProviderTerms, plan);
  if (typeof checkedOn !== "string" || !DATE.test(checkedOn)) {
    throw new TypeError(offer.provider + " terms must say when they were checked, as YYYY-MM-DD");
  }
  const given = requirePlainObject(reads, "marketplace read plans");
  return Object.freeze({
    provider: offer.provider,
    plan: offer.plan,
    termsCheckedOn: checkedOn,
    buy: estimate(offer, given, "buy"),
    sell: estimate(offer, given, "sell"),
  });
}

function estimate(offer: RpcPlanLimits, plans: Record<string, unknown>, side: MarketplaceReadSide): MarketplaceReadEstimate {
  const given = ownValue(plans, side);
  if (given === null) return Object.freeze({ state: "unknown", reads: null, credits: null });
  if (!Array.isArray(given)) throw new TypeError(side + " reads must be an array");
  const count = given.length;
  // Its sum would be 0, which reads as a free preview.
  if (count === 0) throw new RangeError(side + " reads are empty: leave them out when they are not known");

  const costs: MarketplaceReadCost[] = [];
  let credits: number | null = 0;
  for (let at = 0; at < count; at += 1) {
    const what = side + " reads[" + at + "]";
    const cost = priceRead(offer, requirePlainObject(ownValue(given, at), what), what);
    if (costs.some((earlier) => earlier.method === cost.method)) {
      throw new RangeError(side + " reads list method " + cost.method + " twice");
    }
    costs.push(cost);
    // One read without a price leaves the sum unknown, whatever follows.
    credits = credits === null || cost.credits === null ? null : exact(credits + cost.credits, side + " reads");
  }
  const priced = Object.freeze(costs);
  return credits === null
    ? Object.freeze({ state: "unknown", reads: priced, credits })
    : Object.freeze({ state: "estimated", reads: priced, credits });
}

function priceRead(offer: RpcPlanLimits, read: Record<string, unknown>, what: string): MarketplaceReadCost {
  const method = ownValue(read, "method");
  // Refused, never trimmed: " getSlot" would pass as a method without a price.
  if (typeof method !== "string" || method === "" || method.trim() !== method || CONTROL_CHARACTER.test(method)) {
    throw new TypeError(what + " method must be a name without outer whitespace or control characters");
  }
  const given = ownValue(read, "calls");
  if (typeof given !== "number" || !Number.isSafeInteger(given) || given < 0) {
    throw new RangeError(what + " calls must be a non-negative safe integer");
  }
  const calls = given + 0; // Turns -0 into 0.

  const terms = Object.hasOwn(offer.methods, method) ? offer.methods[method] : undefined;
  const noPrice = (basis: RpcBudgetLine["basis"]): MarketplaceReadCost =>
    Object.freeze({ method, calls, basis, creditsPerCall: null, credits: null });
  if (terms === undefined) return noPrice("unknown");
  if (terms.availableOn !== undefined && !terms.availableOn.includes(offer.plan)) return noPrice("unavailable");
  // A floor is not a price either: the credits could be higher.
  if (terms.weight.kind !== "fixed") return noPrice(terms.weight.kind);
  const creditsPerCall = exact(terms.weight.credits + 0, offer.provider + " price of " + method);
  return Object.freeze({
    method, calls, basis: "published", creditsPerCall, credits: exact(calls * creditsPerCall, what),
  });
}

/** Whole credits in the safe range. Products and sums are exact there. A rounded amount could look exact. */
function exact(credits: number, what: string): number {
  if (!Number.isSafeInteger(credits)) throw new RangeError(what + ": credits must be a whole number in the safe integer range");
  return credits;
}

/** Reads an own field once. A field that is absent, undefined or only inherited gives null. */
function ownValue(record: object, key: string | number): unknown {
  return Object.hasOwn(record, key) ? (record as Record<string | number, unknown>)[key] ?? null : null;
}

/** An object literal, parsed JSON or an Object.create(null) record. */
function requirePlainObject(value: unknown, what: string): Record<string, unknown> {
  if (typeof value === "object" && value !== null) {
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto === null || proto === Object.prototype) return value as Record<string, unknown>;
  }
  throw new TypeError(what + " must be a plain object");
}
