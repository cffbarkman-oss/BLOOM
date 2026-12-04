import { FrontierPendingError } from "@bark/frontier";
import type { FeeSheetObservation, QuoteRequest } from "./interfaces.js";
import type {
  Consent, ConsentScope, CostAmounts, FeeWaterfall, PriorGateRejections, Quote, Unknown,
} from "./types.js";

export { FrontierPendingError as NotImplementedError };

/** Inputs only: the actual policy, fee math, rounding and reserve allocation are TODO(Q03). */
export function computeWaterfall(_request: QuoteRequest, _feeSheet: FeeSheetObservation): FeeWaterfall {
  throw new FrontierPendingError("F3", "@bark/quote.computeWaterfall", "Q03"); // TODO(frontier: F3) Q03
}

/** Supplied facts for a future consent gate. Missing evidence never means zero or approval. */
export interface ConsentContext {
  readonly quote: Quote;
  readonly consent: Consent | Unknown;
  readonly expectedScope: ConsentScope;
  /** Unix seconds from the caller, not a clock or network lookup. */
  readonly now: number;
  readonly attemptsUsed: number | Unknown;
  readonly debitSoFar: CostAmounts;
  readonly priorGateRejections: PriorGateRejections;
}

/** TODO(frontier: F3) Q03: atomic single-use consumption, authorization and aggregate retry enforcement. */
export function consumeConsent(_context: ConsentContext): Consent {
  throw new FrontierPendingError("F3", "@bark/quote.consumeConsent", "Q03"); // TODO(frontier: F3) Q03
}

/** TODO(frontier: F3) Q03: fail closed until consent policy is implemented and reviewed. */
export function isConsentValid(_context: ConsentContext): boolean {
  return false;
}
