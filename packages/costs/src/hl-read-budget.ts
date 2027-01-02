/**
 * Hyperliquid read budget: the request weight that the market, position and funding reads of a testnet view would use.
 *
 *   hlReadBudget({
 *     network: "testnet",
 *     checkedOn: "2027-01-02",
 *     requestTypes: {
 *       l2Book: { weight: 2, itemsPerExtraWeight: "none" },
 *       fundingHistory: { weight: 20, itemsPerExtraWeight: 20 },
 *     },
 *   }, {
 *     market: [{ type: "l2Book", requests: 3 }],                                // estimated: 6
 *     position: [{ type: "clearinghouseState", requests: 1 }],                  // unknown: not in the terms
 *     funding: [{ type: "fundingHistory", requests: 1, itemsPerRequest: 500 }], // estimated: 20 + 25
 *   });
 *   // total: unknown, because one of the three is.
 *
 * Hyperliquid gives each `info` request a weight and limits the weight per minute and IP address. Some replies add
 * weight by their number of items. That weight is the cost here. It is not money.
 *
 * - Every term comes from the caller. Nothing here fills a gap. One missing term makes the estimate unknown, and the
 *   read names what is missing. The gap never counts as 0. That also holds for a read with 0 requests.
 * - All three kinds of read draw on the same limit. So there is a total. It is known only when all three are.
 * - Malformed input is refused by name, as elsewhere in this package. Any other field is ignored. So a misspelt term
 *   counts as missing.
 *
 * This is a preview from dated terms, not measured usage. Nothing here reaches a network, holds a key, signs, places
 * an order or spends. It serves the testnet only.
 */

export type HlReadKind = "market" | "position" | "funding";

/** What one request of a type weighs. Leave out a term that is unknown, or pass null. */
export interface HlRequestTerms {
  /** The weight before any extra for the reply. A whole number. */
  readonly weight?: number | null;
  /** How many items in a reply add 1 to the weight, or "none" when its size is known to have no such effect. */
  readonly itemsPerExtraWeight?: number | "none" | null;
}

export interface HlReadTerms {
  readonly network: "testnet";
  /** Date (YYYY-MM-DD) the venue's terms were read. */
  readonly checkedOn: string;
  /** By `info` request type, as the venue names it. */
  readonly requestTypes?: { readonly [type: string]: HlRequestTerms | null | undefined } | null;
}

export interface HlRead {
  /** The `info` request type. List a type twice when its replies differ in size. */
  readonly type: string;
  /** Requests to budget for. A whole number, 0 included. Each page and each retry counts as one. */
  readonly requests?: number | null;
  /** The most items to expect in one reply. Needed only when the terms add weight for items. */
  readonly itemsPerRequest?: number | null;
}

/** The reads of each kind. Leave a kind out, or pass null, when its reads are not yet known. */
export type HlReadPlans = { readonly [Kind in HlReadKind]?: readonly HlRead[] | null };

export type HlReadTerm = "weight" | "itemsPerExtraWeight" | "requests" | "itemsPerRequest";

export interface HlReadCost {
  readonly type: string;
  readonly requests: number | null;
  readonly itemsPerRequest: number | null;
  /** The weight of one request with the extra for its reply. */
  readonly weightPerRequest: number | null;
  /** requests * weightPerRequest, exactly. Null when a term is missing. */
  readonly weight: number | null;
  /** The terms this read still needs. Empty exactly when it has a weight. */
  readonly missing: readonly HlReadTerm[];
}

export type HlWeightEstimate =
  | { readonly state: "estimated"; readonly weight: number }
  | { readonly state: "unknown"; readonly weight: null };

export type HlReadEstimate = HlWeightEstimate & {
  /** Null when the reads themselves are not known. */
  readonly reads: readonly HlReadCost[] | null;
};

export interface HlReadBudget {
  readonly network: "testnet";
  /** Date (YYYY-MM-DD) the venue's terms were read. */
  readonly termsCheckedOn: string;
  readonly market: HlReadEstimate;
  readonly position: HlReadEstimate;
  readonly funding: HlReadEstimate;
  /** The three together. */
  readonly total: HlWeightEstimate;
}

interface Price {
  readonly weight: number | null;
  readonly itemsPerExtraWeight: number | "none" | null;
}

const DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const CONTROL_CHARACTER = /\p{Cc}/u;
const NO_PRICE: Price = { weight: null, itemsPerExtraWeight: null };

/**
 * Estimates the weight of the reads of each kind, and of all three together. The result is a frozen copy.
 *
 * Throws for terms of another network or without a date, for a malformed term or read, for an empty list of reads,
 * and for a weight too large to be exact. One such fault stops every estimate. So no half-checked budget gets out.
 */
export function hlReadBudget(terms: HlReadTerms, reads: HlReadPlans): HlReadBudget {
  const given = requirePlainObject(terms, "Hyperliquid read terms");
  if (ownValue(given, "network") !== "testnet") throw new RangeError("Hyperliquid read terms must name the testnet");
  const termsCheckedOn = ownValue(given, "checkedOn");
  if (typeof termsCheckedOn !== "string" || !DATE.test(termsCheckedOn)) {
    throw new TypeError("Hyperliquid read terms must say when they were checked, as YYYY-MM-DD");
  }
  const prices = readPrices(ownValue(given, "requestTypes"));
  const plans = requirePlainObject(reads, "Hyperliquid read plans");
  const market = estimate(prices, plans, "market");
  const position = estimate(prices, plans, "position");
  const funding = estimate(prices, plans, "funding");
  const total = Object.freeze(addUp([market, position, funding], "total"));
  return Object.freeze({ network: "testnet", termsCheckedOn, market, position, funding, total });
}

/** A checked copy of every request type's terms, used or not. */
function readPrices(given: unknown): Record<string, Price> {
  const prices: Record<string, Price> = Object.create(null);
  if (given === null) return prices;
  const types = requirePlainObject(given, "Hyperliquid request types");
  for (const type of Object.keys(types)) {
    const what = "terms of " + requireType(type, "Hyperliquid request types: each key");
    const supplied = ownValue(types, type);
    if (supplied === null) continue;
    const terms = requirePlainObject(supplied, what);
    const weight = readCount(terms, "weight", what);
    const extra = ownValue(terms, "itemsPerExtraWeight");
    const itemsPerExtraWeight = extra === "none" ? extra : requireCount(extra, what + " itemsPerExtraWeight");
    // Every item would add endless weight.
    if (itemsPerExtraWeight === 0) throw new RangeError(what + ' itemsPerExtraWeight must be above 0, or "none"');
    prices[type] = { weight, itemsPerExtraWeight };
  }
  return prices;
}

function estimate(prices: Record<string, Price>, plans: Record<string, unknown>, kind: HlReadKind): HlReadEstimate {
  const given = ownValue(plans, kind);
  if (given === null) return Object.freeze({ state: "unknown", weight: null, reads: null });
  if (!Array.isArray(given)) throw new TypeError(kind + " reads must be an array");
  const count = given.length;
  // Its sum would be 0, which reads as free.
  if (count === 0) throw new RangeError(kind + " reads are empty: leave them out when they are not known");
  const costs: HlReadCost[] = [];
  for (let at = 0; at < count; at += 1) {
    const what = kind + " reads[" + at + "]";
    costs.push(priceRead(prices, requirePlainObject(ownValue(given, at), what), what));
  }
  return Object.freeze({ ...addUp(costs, kind + " reads"), reads: Object.freeze(costs) });
}

function priceRead(prices: Record<string, Price>, read: Record<string, unknown>, what: string): HlReadCost {
  const type = requireType(ownValue(read, "type"), what + " type");
  const requests = readCount(read, "requests", what);
  const itemsPerRequest = readCount(read, "itemsPerRequest", what);
  const { weight: base, itemsPerExtraWeight } = prices[type] ?? NO_PRICE;

  const missing: HlReadTerm[] = [];
  if (base === null) missing.push("weight");
  if (itemsPerExtraWeight === null) missing.push("itemsPerExtraWeight");
  if (requests === null) missing.push("requests");
  const extra = extraWeight(itemsPerRequest, itemsPerExtraWeight);
  // Without the venue's term, nobody knows yet whether the number of items matters.
  if (extra === null && itemsPerExtraWeight !== null) missing.push("itemsPerRequest");

  const weightPerRequest = base === null || extra === null ? null : exact(base + extra, what);
  const weight = requests === null || weightPerRequest === null ? null : exact(requests * weightPerRequest, what);
  return Object.freeze({ type, requests, itemsPerRequest, weightPerRequest, weight, missing: Object.freeze(missing) });
}

/** The weight that the items of one reply add. Null when a term for it is missing. */
function extraWeight(items: number | null, itemsPerExtraWeight: Price["itemsPerExtraWeight"]): number | null {
  if (itemsPerExtraWeight === "none") return 0;
  if (items === null || itemsPerExtraWeight === null) return null;
  // The venue does not say how it rounds. Rounding up never understates. The division is exact: it divides a multiple.
  const rest = items % itemsPerExtraWeight;
  return (items - rest) / itemsPerExtraWeight + (rest === 0 ? 0 : 1);
}

/** The exact sum. One part without a weight makes it unknown, in any position. */
function addUp(parts: readonly { readonly weight: number | null }[], what: string): HlWeightEstimate {
  const known = parts.map((part) => part.weight).filter((weight) => weight !== null);
  if (known.length < parts.length) return { state: "unknown", weight: null };
  return { state: "estimated", weight: known.reduce((sum, weight) => exact(sum + weight, what), 0) };
}

/** Whole products and sums are exact up to this limit. Above it, a rounded number could pass for exact. */
function exact(weight: number, what: string): number {
  if (!Number.isSafeInteger(weight)) throw new RangeError(what + ": weight exceeds the safe integer range");
  return weight;
}

/** The term, or null when it is missing. */
function readCount(record: Record<string, unknown>, term: HlReadTerm, what: string): number | null {
  return requireCount(ownValue(record, term), what + " " + term);
}

function requireCount(value: unknown, what: string): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(what + " must be a non-negative safe integer, or null when it is not known");
  }
  return value + 0; // Turns -0 into 0.
}

/** Refused, never trimmed: " l2Book" would otherwise pass as a type without terms. */
function requireType(value: unknown, what: string): string {
  if (typeof value !== "string" || value === "" || value.trim() !== value || CONTROL_CHARACTER.test(value)) {
    throw new TypeError(what + " must be a name without outer whitespace or control characters");
  }
  return value;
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
