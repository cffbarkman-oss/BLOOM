import { DisclosureValidationError, createDisclosure } from "./disclosure.js";
import type { DisclosureIssue } from "./disclosure.js";
import { checkQuoteFreshness } from "./freshness.js";
import type { QuoteAgeNow, QuoteAgeStamp, QuoteFreshnessLimits, QuoteFreshnessVerdict } from "./freshness.js";
import { quoteHash } from "./hash.js";
import type { Disclosure, DisclosureData, Quote, Unknown } from "./types.js";

/**
 * Quote-to-consent preflight: one fail-closed verdict before a quote is shown for consent.
 *
 * Stages run in this order, and the first one that fails is the verdict:
 *
 * 1. freshness: `checkQuoteFreshness` on slots and wall seconds. Only "fresh" goes on. A
 *    "stale" or "unknown" verdict refuses, including a stamp later than the current observation.
 * 2. disclosure: `createDisclosure` builds the frozen, detached snapshot. Its issues come back
 *    as data. A quote shown for consent is a full `Quote`, so `aggregateRetryBound` is required
 *    for every action. That issue is reported only after the rest of the disclosure is complete.
 * 3. binding: the stamp's `quotedAt` must equal the disclosed `expiry.freshness.quotedAt`, so the
 *    age that passed is the age of this quote. A disclosure whose quote time is "unknown" cannot
 *    be bound, so it refuses. The slot stamp has no disclosed counterpart; only its age is checked.
 * 4. expiry: the current second must be before `expiry.expiresAt` (equal is expired).
 * 5. hash: `quoteHash` of the snapshot, the value a `Consent` carries as `quoteHash`. Key order
 *    does not change it. Text that canonical JSON refuses (a lone UTF-16 surrogate) refuses here.
 *
 * Every input comes from the caller. This never reads a clock or an RPC and has no default
 * limits. Each observation is read once. Invalid limits are a caller error and throw a
 * RangeError, as in `checkQuoteFreshness`. An error thrown by caller code, such as a getter or
 * a proxy trap, propagates unchanged.
 *
 * Not checked here: `lastValidBlockHeight` (it needs a current block height), prices, fee
 * amounts, consent or authority. An ok verdict is not consent and does not mean the quote is fair.
 */

/** Everything the preflight reads. The disclosure is unvalidated data. */
export interface QuotePreflightInput {
  readonly disclosure: DisclosureData;
  readonly stamp: QuoteAgeStamp;
  readonly now: QuoteAgeNow;
  readonly limits: QuoteFreshnessLimits;
}

/** A reviewed disclosure that is also a complete `Quote`: the input `quoteHash` requires. */
export type PreflightDisclosure = Disclosure & Quote;

export type QuotePreflightRefusal =
  | {
    readonly ok: false; readonly stage: "freshness";
    readonly verdict: Exclude<QuoteFreshnessVerdict, { readonly state: "fresh" }>;
  }
  | { readonly ok: false; readonly stage: "disclosure"; readonly issues: readonly DisclosureIssue[] }
  | {
    readonly ok: false; readonly stage: "binding";
    readonly reason: "disclosed-quote-time-unknown" | "quote-time-mismatch";
    /** The stamp's quote time in Unix seconds. The age check proved it a whole, nonnegative number. */
    readonly quotedAt: number;
    readonly disclosedQuotedAt: number | Unknown;
  }
  | {
    readonly ok: false; readonly stage: "expiry"; readonly reason: "quote-expired";
    readonly expiresAt: number; readonly now: number;
  }
  | {
    readonly ok: false; readonly stage: "hash"; readonly reason: "not-canonically-hashable";
    readonly message: string;
  };

export type QuotePreflightVerdict =
  | {
    readonly ok: true;
    readonly freshness: Extract<QuoteFreshnessVerdict, { readonly state: "fresh" }>;
    readonly disclosure: PreflightDisclosure;
    /** `quoteHash(disclosure)`: lowercase hex SHA-256 of its canonical JSON. */
    readonly hash: string;
  }
  | QuotePreflightRefusal;

/** One read of one field. A missing or primitive container gives undefined, which reads as unknown. */
function observedField(container: unknown, key: string): unknown {
  return typeof container === "object" && container !== null ? Reflect.get(container, key) : undefined;
}

/** `structuredClone` refuses a proxy that structural validation accepted. */
function isCloneRefusal(error: unknown): boolean {
  return error instanceof Error && error.name === "DataCloneError";
}

function carriesRetryBound(disclosure: Disclosure): disclosure is PreflightDisclosure {
  return Object.hasOwn(disclosure, "aggregateRetryBound");
}

export function evaluateQuotePreflight(input: QuotePreflightInput): QuotePreflightVerdict {
  const { disclosure: data, stamp, now: current, limits } = input;
  // Each field is copied once, so no getter can give the age check one value and a later check
  // another. The casts are safe: the age check reads any malformed value as unknown, and an
  // absent limit makes it throw.
  const observedStamp: QuoteAgeStamp = Object.freeze({
    quotedSlot: observedField(stamp, "quotedSlot") as QuoteAgeStamp["quotedSlot"],
    quotedAt: observedField(stamp, "quotedAt") as QuoteAgeStamp["quotedAt"],
  });
  const observedNow: QuoteAgeNow = Object.freeze({
    slot: observedField(current, "slot") as QuoteAgeNow["slot"],
    now: observedField(current, "now") as QuoteAgeNow["now"],
  });
  const observedLimits: QuoteFreshnessLimits = Object.freeze({
    maxAgeSlots: observedField(limits, "maxAgeSlots") as bigint,
    maxAgeSeconds: observedField(limits, "maxAgeSeconds") as number,
  });

  const freshness = checkQuoteFreshness(observedStamp, observedNow, observedLimits);
  if (freshness.state !== "fresh") return Object.freeze({ ok: false, stage: "freshness", verdict: freshness });

  let disclosure: Disclosure;
  try {
    disclosure = createDisclosure(data);
  } catch (error) {
    if (error instanceof DisclosureValidationError) {
      const issues = error.issues.map(({ path, message }) => Object.freeze({ path, message }));
      return Object.freeze({ ok: false, stage: "disclosure", issues: Object.freeze(issues) });
    }
    if (isCloneRefusal(error)) {
      const issue = Object.freeze({ path: "$", message: "expected plain data that can be copied" });
      return Object.freeze({ ok: false, stage: "disclosure", issues: Object.freeze([issue]) });
    }
    throw error;
  }
  if (!carriesRetryBound(disclosure)) {
    const issue = Object.freeze({ path: "aggregateRetryBound", message: "required field" });
    return Object.freeze({ ok: false, stage: "disclosure", issues: Object.freeze([issue]) });
  }

  // A fresh verdict proves both are whole, nonnegative Unix seconds.
  const quotedAt = observedStamp.quotedAt as number;
  const nowSeconds = observedNow.now as number;
  const disclosed = disclosure.expiry.freshness;
  if (disclosed === "unknown") {
    return Object.freeze({
      ok: false, stage: "binding", reason: "disclosed-quote-time-unknown", quotedAt, disclosedQuotedAt: "unknown",
    });
  }
  if (disclosed.quotedAt !== quotedAt) {
    return Object.freeze({
      ok: false, stage: "binding", reason: "quote-time-mismatch", quotedAt, disclosedQuotedAt: disclosed.quotedAt,
    });
  }
  const { expiresAt } = disclosure.expiry;
  if (nowSeconds >= expiresAt) {
    return Object.freeze({ ok: false, stage: "expiry", reason: "quote-expired", expiresAt, now: nowSeconds });
  }

  let hash: string;
  try {
    hash = quoteHash(disclosure);
  } catch (error) {
    // Validated disclosure data reaches this only through text canonical JSON refuses.
    if (error instanceof TypeError) {
      return Object.freeze({ ok: false, stage: "hash", reason: "not-canonically-hashable", message: error.message });
    }
    throw error;
  }
  return Object.freeze({ ok: true, freshness, disclosure, hash });
}
