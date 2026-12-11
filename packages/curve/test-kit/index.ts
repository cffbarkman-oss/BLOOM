import assert from "node:assert/strict";
import { isFrontierPending } from "@bark/frontier";
import type { CurveEngine } from "../src/engine.js";
import type { CurveParams, CurveState, ExactRational, Quote, QuoteInput, QuoteSide } from "../src/types.js";
import { preferred, toy } from "./vectors.synthetic.js";

export interface ContractCaseResult {
  readonly id: string;
  readonly source: string;
  readonly status: "pass" | "fail" | "frontier-pending" | "vector-needed";
  readonly reason?: string;
}

type Check = () => void | string;
const reference = "curve-engine-and-final-fill.md §4 Reference vectors";
const matrix = "curve-engine-and-final-fill.md §5a Case matrix";
const worked = "curve-engine-and-final-fill.md §5a Worked vector";

/** Test-only; no implementation, derived oracle, provider data or effect authority. */
export function runContractKit(impl: CurveEngine): readonly ContractCaseResult[] {
  const results: ContractCaseResult[] = [];
  const check = (id: string, source: string, exercise: Check) => {
    try {
      const gap = exercise();
      results.push(gap === undefined
        ? { id, source, status: "pass" }
        : { id, source, status: "vector-needed", reason: gap });
    } catch (error) {
      results.push(isFrontierPending(error) && error.item === "F1"
        ? { id, source, status: "frontier-pending", reason: error.site }
        : { id, source, status: "fail", reason: error instanceof Error ? error.message : String(error) });
    }
  };
  // Fresh inputs for each case protect the literal oracle from a mutating impl.
  const params = () => structuredClone<CurveParams>(toy.params);
  const opening = () => structuredClone<CurveState>(toy.opening);
  const afterBuy = () => structuredClone<CurveState>(toy.afterBuy5);
  const quote = <S extends QuoteSide>(
    p: CurveParams, s: CurveState, side: S, amountIn: bigint,
    run: (p: CurveParams, s: CurveState, input: QuoteInput<S>) => Quote<S>,
  ): Quote<S> => {
    const input: QuoteInput<S> = { side, amountIn, rounding: "floor" };
    const before = structuredClone({ p, s, input });
    const actual = run(p, s, input);
    assert.deepEqual({ p, s, input }, before, "quote mutated input");
    assert.deepEqual(actual.input, before.input, "quote did not echo request");
    assert.equal(actual.amountIn, amountIn, "input not fully consumed");
    return actual;
  };
  const buy = (p: CurveParams, s: CurveState, amountIn: bigint) =>
    quote(p, s, "buy", amountIn, (p, s, input) => impl.quoteBuy(p, s, input));
  const sell = (p: CurveParams, s: CurveState, amountIn: bigint) =>
    quote(p, s, "sell", amountIn, (p, s, input) => impl.quoteSell(p, s, input));
  const serviceFee = (actual: Quote, fee: bigint) => {
    assert.deepEqual(actual.fees, { service: fee, creator: 0n, restrictedSupport: 0n, pool: 0n, total: fee });
  };
  const expectation = (actual: Quote, amountOut: bigint, witness: ExactRational, fee: bigint, state?: CurveState) => {
    assert.equal(actual.amountOut, amountOut);
    assert.deepEqual(actual.exactAmountOut, witness);
    serviceFee(actual, fee);
    if (state !== undefined) assert.deepEqual(actual.stateAfter, state);
  };
  const price = (p: CurveParams, sold: bigint, expected: ExactRational) => {
    assert.deepEqual(impl.priceAt(p, sold), expected);
  };

  check("calibration_toy", matrix + " (toy)", () => {
    assert.deepEqual(impl.solve(params()), toy.opening);
    price(params(), 0n, { numerator: 3n, denominator: 16n });
    price(params(), 12n, { numerator: 3n, denominator: 1n });
  });
  check("calibration_alternate", "curve-engine-and-final-fill.md §5a generator property groups", () => {
    const p: CurveParams = {
      maxSupply: 200n, saleInventory: 120n, teamTokens: 0n,
      netPoolTokens: 80n, grossPoolTokens: 80n, netQuoteTarget: 9n,
      tokenDecimals: 0, quoteAsset: { assetId: "synthetic-quote", decimals: 0 },
      openingPrice: { numerator: 1n, denominator: 20n },
      terminalPrice: { numerator: 9n, denominator: 80n },
      feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
    };
    assert.deepEqual(impl.solve(p), {
      tokensSold: 0n, virtualTokenReserve: 360n, virtualQuoteReserve: 18n, actualQuoteReserve: 0n,
    });
    price(p, 0n, { numerator: 1n, denominator: 20n });
    price(p, 120n, { numerator: 9n, denominator: 80n });
  });
  check("calibration_a", reference + " (preferred_integer_synthetic_6x6, ideal_a_endpoints)", () => {
    const p = structuredClone<CurveParams>(preferred.params);
    assert.deepEqual(impl.solve(p), preferred.opening);
    assert.deepEqual(p, preferred.params, "solve mutated parameters");
    price(p, 0n, { numerator: 1n, denominator: 128000n });
    price(p, 800000000000000n, { numerator: 1n, denominator: 8000n });
    assert.equal(impl.graduationThreshold(p, structuredClone(preferred.opening)), 25201612907n);
    const terminal = buy(p, structuredClone(preferred.opening), 25201612907n);
    assert.equal(terminal.amountOut, 800000000000000n);
    assert.equal(terminal.fees.total, 201612904n);
    assert.deepEqual(terminal.stateAfter, preferred.terminal);
  });
  check("rounding_buy_dust", worked + " A", () => {
    expectation(buy(params(), opening(), 1n), 0n, { numerator: 48n, denominator: 13n }, 1n);
  });
  check("rounding_buy_two", worked + " A", () => {
    expectation(buy(params(), opening(), 2n), 4n, { numerator: 6n, denominator: 1n }, 1n, toy.afterBuy2);
  });
  check("floor_output_optimal", worked + " A; §5 #1,4,5,6", () => {
    expectation(buy(params(), opening(), 5n), 9n, { numerator: 48n, denominator: 5n }, 1n, toy.afterBuy5);
  });
  check("rounding_sell_one", worked + " A", () => {
    expectation(sell(params(), afterBuy(), 1n), 0n, { numerator: 63n, denominator: 80n }, 0n);
  });
  check("rounding_sell_two", worked + " A", () => {
    expectation(sell(params(), afterBuy(), 2n), 0n, { numerator: 7n, denominator: 5n }, 1n);
  });
  check("roundtrip_residual", reference + " (integer_floor_and_roundtrip); §5 #2,4,5,6,8", () => {
    const first = buy(params(), opening(), 5n);
    expectation(first, 9n, { numerator: 48n, denominator: 5n }, 1n, toy.afterBuy5);
    expectation(sell(params(), first.stateAfter, 9n), 2n, { numerator: 567n, denominator: 160n }, 1n, toy.afterRoundTrip);
  });
  check("final_budget_boundary", reference + " (integer_one_shot_terminal, integer_split_terminal_drift)", () => {
    assert.equal(impl.graduationThreshold(params(), opening()), 10n);
    assert.equal(impl.graduationThreshold(params(), afterBuy()), 7n);
    assert.equal(impl.graduationThreshold(params(), structuredClone(toy.terminalOneShot)), 0n);
    assert.equal(buy(params(), afterBuy(), 6n).amountOut, 2n);
  });
  check("terminal_one_shot", reference + " (integer_one_shot_terminal)", () => {
    const result = buy(params(), opening(), 10n);
    assert.equal(result.amountOut, 12n);
    serviceFee(result, 1n);
    assert.deepEqual(result.stateAfter, toy.terminalOneShot);
  });
  check("terminal_split", reference + " (integer_split_terminal_drift)", () => {
    const first = buy(params(), opening(), 5n);
    assert.deepEqual(first.stateAfter, toy.afterBuy5);
    const result = buy(params(), first.stateAfter, 7n);
    assert.equal(result.amountOut, 3n);
    serviceFee(result, 1n);
    assert.deepEqual(result.stateAfter, toy.terminalSplit);
  });
  check("pure_quote_and_request_contract", matrix + " (mixed_history); §5 #14", () => {
    const a = structuredClone(buy(params(), opening(), 5n));
    assert.deepEqual(buy(params(), opening(), 5n), a);
  });
  check("recalibration_identity", matrix + " (recalibration_delta); §5 #7", () => {
    const p = params();
    assert.deepEqual(impl.recalibrateForDeductions(p, { poolTokens: 0n }), toy.params);
    assert.deepEqual(p, toy.params);
  });
  check("recalibration_delta", worked + " E; §5 #7,10", () => {
    const p = params();
    const revised = impl.recalibrateForDeductions(p, { poolTokens: 8n });
    assert.equal(revised.maxSupply, 15n);
    assert.equal(revised.saleInventory, 4n);
    assert.equal(revised.grossPoolTokens, 11n);
    assert.equal(revised.netPoolTokens, 3n);
    assert.equal(revised.teamTokens, 0n);
    assert.equal(revised.netQuoteTarget, 9n);
    assert.deepEqual(revised.openingPrice, { numerator: 27n, denominator: 16n });
    assert.deepEqual(revised.terminalPrice, { numerator: 3n, denominator: 1n });
    assert.deepEqual(p, toy.params);
    price(revised, 0n, { numerator: 27n, denominator: 16n });
    price(revised, 4n, { numerator: 3n, denominator: 1n });
  });

  // The v1 interface has no documented refusal classification. Returning a
  // quote for an explicitly invalid request is a failure; a generic exception
  // cannot by itself prove the specified typed refusal.
  const refusal = (run: () => unknown): string => {
    try {
      run();
    } catch (error) {
      if (isFrontierPending(error) || !(error instanceof Error)) throw error;
      return "typed refusal reason/status not exposed by CurveEngine";
    }
    assert.fail("invalid input accepted");
  };
  check("above_budget_refusal", worked + " A", () =>
    refusal(() => impl.quoteBuy(params(), afterBuy(), { side: "buy", amountIn: 8n, rounding: "floor" })));
  check("recalibration_infeasible_refusal", worked + " E", () =>
    refusal(() => impl.recalibrateForDeductions(params(), { poolTokens: 9n })));
  check("recalibration_below_domain_refusal", worked + " E", () =>
    refusal(() => impl.recalibrateForDeductions(params(), { poolTokens: 10n })));
  check("recalibration_negative_refusal", matrix + " (recalibration_delta)", () =>
    refusal(() => impl.recalibrateForDeductions(params(), { poolTokens: -1n })));
  check("zero_buy_refusal", matrix + " (rounding_and_dust)", () =>
    refusal(() => impl.quoteBuy(params(), opening(), { side: "buy", amountIn: 0n, rounding: "floor" })));
  check("ceil_sell_refusal", matrix + " (rounding_and_dust)", () =>
    refusal(() => impl.quoteSell(params(), afterBuy(), { side: "sell", amountIn: 9n, rounding: "ceil" })));
  check("oversell_refusal", matrix + " (rounding_and_dust)", () =>
    refusal(() => impl.quoteSell(params(), afterBuy(), { side: "sell", amountIn: 10n, rounding: "floor" })));
  check("terminal_buy_refusal", matrix + " (final_budget_boundary)", () =>
    refusal(() => impl.quoteBuy(params(), structuredClone(toy.terminalOneShot),
      { side: "buy", amountIn: 1n, rounding: "floor" })));
  check("tampered_state_refusal", matrix + " (tampered_state)", () =>
    refusal(() => impl.quoteBuy(params(), {
      tokensSold: 9n, virtualTokenReserve: 7n, virtualQuoteReserve: 6n, actualQuoteReserve: 3n,
    }, { side: "buy", amountIn: 1n, rounding: "floor" })));

  // A gap is reported only after touching the relevant real implementation seam.
  // No invented expected monetary value or provider execution is used.
  check("full_quote_witnesses", reference + " (integer_one_shot_terminal, preferred_integer_synthetic_6x6)", () => {
    buy(params(), opening(), 10n);
    return "terminal exact net witnesses, preferred fee components and complete dust state vectors not supplied";
  });
  check("fee_ceiling_boundary", reference + " (fee_ceiling_boundary); " + worked + " C", () => {
    // The same documented planning rate tuple and the preferred 6x6 opening
    // have a documented cap well above these requests. Only compare the
    // fee fields supplied by the fee vector, not a newly calculated quote.
    const p = () => structuredClone<CurveParams>(preferred.params);
    const s = () => structuredClone<CurveState>(preferred.opening);
    assert.deepEqual(buy(p(), s(), 9999n).fees,
      { service: 60n, creator: 3n, restrictedSupport: 5n, pool: 12n, total: 80n });
    assert.deepEqual(buy(p(), s(), 10000n).fees,
      { service: 60n, creator: 3n, restrictedSupport: 5n, pool: 12n, total: 80n });
    assert.deepEqual(buy(p(), s(), 10001n).fees,
      { service: 61n, creator: 3n, restrictedSupport: 5n, pool: 12n, total: 81n });
  });
  check("fee_tie_dust", worked + " C", () => {
    const p = { ...params(), feeRates: { serviceBps: 5, creatorBps: 5, restrictedSupportBps: 0, poolBps: 0 } };
    serviceFee(buy(p, opening(), 1n), 1n);
  });
  check("standalone_fee_vectors", worked + " C,D", () => {
    buy(params(), opening(), 1n);
    return "remaining standalone fee vectors lack admissible CurveEngine params/state and full quote expectations";
  });
  check("calibration_and_other_domains", matrix + " (calibration_units, minimum_nonzero_curve, coarse_quote_cap, native_width_boundary)", () => {
    impl.solve(params());
    return "complete unit-resolved params and full exact quote witnesses needed for additional vectors";
  });
  check("deduction_inverse_and_binding", worked + " E; §5 #7,10,16", () => {
    impl.recalibrateForDeductions(params(), { poolTokens: 8n });
    return "separate C/R, inverse, deduction identity and publication binding absent from six-method interface";
  });
  check("early_quote_target_and_history", reference + " (integer_quote_target_before_sale); §5 #9,14,15", () => {
    impl.graduationThreshold(params(), afterBuy());
    return "complete price parameters and exact quote witnesses needed for early-target history and generated histories";
  });
  check("execution_eligibility_and_snapshot_binding", "curve-engine-and-final-fill.md §5 #13,15,16", () => {
    buy(params(), opening(), 1n);
    return "pure hypothetical Quote has no eligibility, realized balance, or authoritative snapshot/effect witness";
  });
  return results;
}
