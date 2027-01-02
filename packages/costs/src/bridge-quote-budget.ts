/**
 * Bridge quote budget: the credits that reading quotes from Mayan Swift and deBridge DLN would use.
 *
 *   bridgeQuoteBudget({
 *     "mayan-swift": { quoteReads: 1_200, creditsPerRead: 3 },   // estimated: 3,600 credits
 *     "debridge-dln": { quoteReads: 900 },                       // unknown: the cost of a read is missing
 *   });
 *
 * One quote read is one GET. `requestMayanSwiftQuote` (@bark/venues) and `quoteDeBridgeDln` (@bark/quote) send
 * at most one per call. Count the reads that fail too, because a provider may charge for them.
 *
 * - Every term comes from the caller. Nothing here fills a gap. One missing term makes that bridge's estimate
 *   unknown. The gap never counts as 0, not even when the other term is 0.
 * - Each bridge has its own credits. So the two estimates stay apart, and there is no total.
 * - A term that is present but malformed is refused by name, as elsewhere in this package. Any other
 *   field is ignored. So a misspelt term counts as missing.
 *
 * Planning only, not a bill. Numbers go in and numbers come out. Nothing here reaches a network, holds a key,
 * signs or pays.
 */

export type BridgeQuoteProvider = "mayan-swift" | "debridge-dln";

/** What is known about one bridge's quote reads. Leave out a term that is not known, or pass null. */
export interface BridgeQuoteReadTerms {
  /** Reads to budget for, in whatever period the caller plans. A whole number, 0 included. */
  readonly quoteReads?: number | null;
  /** What the provider charges for one read. A whole number. Pass 0 only when a read is known to be free. */
  readonly creditsPerRead?: number | null;
}

export type BridgeQuoteTerms = { readonly [Provider in BridgeQuoteProvider]?: BridgeQuoteReadTerms | null };

export type BridgeQuoteEstimate =
  | {
    readonly state: "estimated";
    readonly quoteReads: number;
    readonly creditsPerRead: number;
    /** quoteReads * creditsPerRead, exactly. */
    readonly credits: number;
  }
  | {
    readonly state: "unknown";
    /** Null marks a missing term. At least one of the two is null. */
    readonly quoteReads: number | null;
    readonly creditsPerRead: number | null;
    readonly credits: null;
  };

export type BridgeQuoteBudget = { readonly [Provider in BridgeQuoteProvider]: BridgeQuoteEstimate };

/**
 * Estimates, for each bridge apart, the credits of its quote reads. The result is a frozen copy.
 *
 * Throws for terms that are no plain object, for a term that is no whole number of 0 or more, and for an
 * estimate too large to be exact. One such fault stops both estimates, so no half-checked budget ever gets out.
 */
export function bridgeQuoteBudget(terms: BridgeQuoteTerms): BridgeQuoteBudget {
  const given = requirePlainObject(terms, "bridge quote terms");
  return Object.freeze({
    "mayan-swift": estimate(given, "mayan-swift"),
    "debridge-dln": estimate(given, "debridge-dln"),
  });
}

function estimate(given: Record<string, unknown>, provider: BridgeQuoteProvider): BridgeQuoteEstimate {
  const supplied = ownValue(given, provider);
  // A bridge without any terms is missing both of them.
  const terms = supplied === null ? {} : requirePlainObject(supplied, provider + " terms");
  const quoteReads = readTerm(terms, "quoteReads", provider);
  const creditsPerRead = readTerm(terms, "creditsPerRead", provider);
  if (quoteReads === null || creditsPerRead === null) {
    return Object.freeze({ state: "unknown", quoteReads, creditsPerRead, credits: null });
  }
  const credits = quoteReads * creditsPerRead;
  // A product of whole numbers is exact up to this limit. Above it, a rounded one could look exact.
  if (!Number.isSafeInteger(credits)) throw new RangeError(provider + " credits exceed the safe integer range");
  return Object.freeze({ state: "estimated", quoteReads, creditsPerRead, credits });
}

/** The term, or null when it is missing. */
function readTerm(terms: Record<string, unknown>, term: keyof BridgeQuoteReadTerms, provider: BridgeQuoteProvider): number | null {
  const value = ownValue(terms, term);
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(provider + " " + term + " must be a non-negative safe integer, or null when it is not known");
  }
  return value + 0; // Turns -0 into 0.
}

/** Reads an own field once. A field that is absent, undefined or only inherited gives null. */
function ownValue(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] ?? null : null;
}

/** An object literal, parsed JSON or an Object.create(null) record. */
function requirePlainObject(value: unknown, what: string): Record<string, unknown> {
  if (typeof value === "object" && value !== null) {
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto === null || proto === Object.prototype) return value as Record<string, unknown>;
  }
  throw new TypeError(what + " must be a plain object");
}
