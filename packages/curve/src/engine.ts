import { FrontierPendingError } from "@bark/frontier";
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

export { FrontierPendingError as NotImplementedError };

/** Fail closed until Configuration A and its provider/fee conventions are implemented and checked. */
export class StubCurveEngine implements CurveEngine {
  solve(_params: CurveParams): CurveState {
    throw new FrontierPendingError("F1", "@bark/curve.StubCurveEngine.solve", "Q01"); // TODO(frontier: F1) Q01
  }

  priceAt(_params: CurveParams, _tokensSold: bigint): ExactRational {
    throw new FrontierPendingError("F1", "@bark/curve.StubCurveEngine.priceAt", "Q01"); // TODO(frontier: F1) Q01
  }

  quoteBuy(_params: CurveParams, _state: CurveState, _input: QuoteInput<"buy">): Quote<"buy"> {
    throw new FrontierPendingError("F1", "@bark/curve.StubCurveEngine.quoteBuy", "Q01"); // TODO(frontier: F1) Q01
  }

  quoteSell(_params: CurveParams, _state: CurveState, _input: QuoteInput<"sell">): Quote<"sell"> {
    throw new FrontierPendingError("F1", "@bark/curve.StubCurveEngine.quoteSell", "Q01"); // TODO(frontier: F1) Q01
  }

  graduationThreshold(_params: CurveParams, _state: CurveState): bigint {
    throw new FrontierPendingError("F1", "@bark/curve.StubCurveEngine.graduationThreshold", "Q01"); // TODO(frontier: F1) Q01
  }

  recalibrateForDeductions(_params: CurveParams, _deductions: ProviderDeductions): CurveParams {
    throw new FrontierPendingError("F1", "@bark/curve.StubCurveEngine.recalibrateForDeductions", "Q01"); // TODO(frontier: F1) Q01
  }
}
