import type { AssetAmount, AssetIdentity, Quote, QuoteAction, QuoteRoute } from "./types.js";

/** TODO(Q03): the fee sheet contents, rate/rounding rules and applicable version are undecided. */
export interface FeeSheet {
  readonly id: string;
  readonly version: string;
  readonly evidenceReference: string;
}

export type FeeSheetObservation =
  | { readonly status: "unknown" }
  | { readonly status: "unavailable"; readonly reason: string }
  | { readonly status: "observed"; readonly sheet: FeeSheet };

/** Q03: supply versioned fee-sheet evidence, not an authoritative computation. */
export interface FeeSheetProvider {
  getFeeSheet(route: QuoteRoute, asset: AssetIdentity): Promise<FeeSheetObservation>;
}

/** TODO(Q01), TODO(Q09): provider-specific request binding and routing remain unresolved. */
export interface QuoteRequest {
  readonly action: QuoteAction;
  readonly asset: AssetIdentity;
  readonly recipient: string;
  readonly route: QuoteRoute;
  readonly requestedAmount: AssetAmount;
  readonly idempotencyKey: string;
}

/** Synthetic quotes are labelled, and must not be treated as observed provider quotes. */
export interface SyntheticQuoteRecord {
  readonly synthetic: true;
  readonly quote: Quote;
}

export type QuoteObservation =
  | { readonly status: "unknown" }
  | { readonly status: "unavailable"; readonly reason: string }
  | { readonly status: "observed"; readonly quote: Quote }
  | ({ readonly status: "synthetic" } & SyntheticQuoteRecord);

/** Q01, Q09: an interface only; no provider selection, network calls, or transaction building. */
export interface QuoteSource {
  getQuote(request: QuoteRequest): Promise<QuoteObservation>;
}

/**
 * Local test double. Returns only explicitly synthetic, caller-supplied records keyed by
 * idempotency key; does not calculate, match economic terms, or certify any quote.
 */
export class FakeQuoteSource implements QuoteSource {
  private readonly records = new Map<string, SyntheticQuoteRecord>();

  constructor(records: readonly SyntheticQuoteRecord[]) {
    for (const record of records) {
      if (record.synthetic !== true) throw new TypeError("FakeQuoteSource requires synthetic records");
      const copy: SyntheticQuoteRecord = { synthetic: true, quote: structuredClone(record.quote) };
      if (this.records.has(copy.quote.idempotencyKey)) throw new TypeError("duplicate synthetic quote key");
      this.records.set(copy.quote.idempotencyKey, copy);
    }
  }

  async getQuote(request: QuoteRequest): Promise<QuoteObservation> {
    const record = this.records.get(request.idempotencyKey);
    return record === undefined
      ? { status: "unavailable", reason: "no scripted synthetic quote for request" }
      : { status: "synthetic", synthetic: true, quote: structuredClone(record.quote) };
  }
}
