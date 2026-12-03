import type {
  CurveParams, CurveState, ExactRational, ProviderDeductions, Quote, QuoteInput,
} from "./types.js";

/** Pure, hypothetical curve operations. No chain calls, funding or settlement. */
export interface CurveEngine {
  /** Solve for an opening state (tokensSold = 0). */
  solve(params: CurveParams): CurveState;
  /** Marginal model price at a sold position in [0, saleInventory], in base-unit ratio. */
  priceAt(params: CurveParams, tokensSold: bigint): ExactRational;
  quoteBuy(params: CurveParams, state: CurveState, input: QuoteInput<"buy">): Quote<"buy">;
  quoteSell(params: CurveParams, state: CurveState, input: QuoteInput<"sell">): Quote<"sell">;
  /**
   * Remaining gross quote input budget up to graduation, inclusive.
   * Floor-mode buy requests in [1, budget] must be supported; dust may produce zero output.
   */
  graduationThreshold(params: CurveParams, state: CurveState): bigint;
  /** Return revised opening parameters for explicitly supplied pool-token deductions. */
  recalibrateForDeductions(params: CurveParams, deductions: ProviderDeductions): CurveParams;
}

export class NotImplementedError extends Error {
  override readonly name = "NotImplementedError";
}

/** Fail closed until Configuration A and its provider/fee conventions are implemented and checked. */
export class StubCurveEngine implements CurveEngine {
  solve(_params: CurveParams): CurveState {
    throw new NotImplementedError("TODO(frontier)");
  }

  priceAt(_params: CurveParams, _tokensSold: bigint): ExactRational {
    throw new NotImplementedError("TODO(frontier)");
  }

  quoteBuy(_params: CurveParams, _state: CurveState, _input: QuoteInput<"buy">): Quote<"buy"> {
    throw new NotImplementedError("TODO(frontier)");
  }

  quoteSell(_params: CurveParams, _state: CurveState, _input: QuoteInput<"sell">): Quote<"sell"> {
    throw new NotImplementedError("TODO(frontier)");
  }

  graduationThreshold(_params: CurveParams, _state: CurveState): bigint {
    throw new NotImplementedError("TODO(frontier)");
  }

  recalibrateForDeductions(_params: CurveParams, _deductions: ProviderDeductions): CurveParams {
    throw new NotImplementedError("TODO(frontier)");
  }
}
