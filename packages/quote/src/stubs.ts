import type { FeeSheetObservation, QuoteRequest } from "./interfaces.js";
import type {
  Consent, ConsentScope, CostAmounts, FeeWaterfall, PriorGateRejections, Quote, Unknown,
} from "./types.js";

export class NotImplementedError extends Error {
  override readonly name = "NotImplementedError";
}

/** Inputs only: the actual policy, fee math, rounding and reserve allocation are TODO(Q03). */
export function computeWaterfall(_request: QuoteRequest, _feeSheet: FeeSheetObservation): FeeWaterfall {
  throw new NotImplementedError("TODO(frontier)");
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

/** TODO(frontier): atomic single-use consumption, authorization and aggregate retry enforcement. */
export function consumeConsent(_context: ConsentContext): Consent {
  throw new NotImplementedError("TODO(frontier)");
}

/** Fail closed until the frontier consent policy is implemented and reviewed. */
export function isConsentValid(_context: ConsentContext): boolean {
  return false;
}
