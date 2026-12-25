/**
 * Settlement reconciliation.
 *
 * "Landed" is not "did what you were told". Once a transaction commits, the
 * only trustworthy statement about it is the balance delta it produced. This
 * module compares an intent against observed deltas and reports the difference
 * instead of assuming the quote was honoured.
 *
 * The three outcomes that matter:
 *
 *   filled     - output met the minimum and the input was consumed
 *   shortfall  - output below the minimum: a contract violation, never normal
 *   partial    - input consumed differs from what was asked for
 *
 * A delta of the wrong sign (the input mint grew, or the output mint shrank) is an anomaly: it is
 * reported as such, never folded into "empty" or a fill (CLAUDE-execution-012).
 *
 * Inputs it cannot vouch for are refused with a SettlementError, never read as zero: a minOut or
 * inAmount that is not a positive bigint, and a delta that is not a bigint (rev-fable-pm-52 M1).
 */

export interface SwapIntent {
  inputMint: string;
  outputMint: string;
  /** Base units the caller agreed to spend. */
  inAmount: bigint;
  /** Base units the caller will not accept less than. */
  minOut: bigint;
  /** Quoted output in base units. Only positive bigints support comparison. */
  quotedOut?: bigint;
}

export interface ObservedSwap {
  /** Signed change in the input mint, as observed on chain (negative = spent). */
  inputDelta: bigint;
  /** Signed change in the output mint (positive = received). */
  outputDelta: bigint;
}

export type SettlementStatus = "filled" | "shortfall" | "partial" | "empty" | "excess-input" | "anomaly";

export interface SettlementReport {
  status: SettlementStatus;
  /** Output actually received, in base units. */
  received: bigint;
  /** Output the caller was promised at minimum. */
  minimum: bigint;
  /** received - minimum; negative means the guarantee was broken. */
  surplusOverMinimum: bigint;
  /** Exact received and quoted base units, unreduced. Requires a positive bigint quote. */
  realisedRatioOfQuote: { numerator: bigint; denominator: bigint } | null;
  /** Display approximation only. Use realisedRatioOfQuote for exact comparisons. */
  realisedFractionOfQuote: number | null;
  /** Input actually consumed, as a positive number. */
  spent: bigint;
  excessInput: bigint;
  /** True when less input was consumed than the intent asked for. */
  underSpent: boolean;
  explanation: string;
}

export class SettlementError extends Error {
  public override readonly name = "SettlementError";
}

/**
 * Reconciles an intent against observed balance deltas.
 *
 * Deliberately strict: an output below the minimum is reported as a shortfall
 * even though a successful transaction should make that impossible. Treating
 * "impossible" cases as silently fine is how a settlement bug survives to
 * production.
 */
export function reconcileSwap(intent: SwapIntent, observed: ObservedSwap): SettlementReport {
  // A minimum of zero or less guarantees nothing, so every debit would count as a fill.
  if (typeof intent.minOut !== "bigint" || intent.minOut <= 0n) {
    throw new SettlementError("minOut must be a positive amount of base units");
  }
  // Without the agreed input there is nothing to hold the debit against: a missing or zero inAmount
  // would turn off the excess-input and partial checks and report any debit as a fill.
  if (typeof intent.inAmount !== "bigint" || intent.inAmount <= 0n) {
    throw new SettlementError("inAmount must be a positive amount of base units");
  }
  // A missing balance observation is unknown, not an observed zero (rev-fable-pm-52 M1).
  if (!observed || typeof observed.inputDelta !== "bigint" || typeof observed.outputDelta !== "bigint") {
    throw new SettlementError("observed deltas must be signed amounts of base units");
  }
  const received = observed.outputDelta > 0n ? observed.outputDelta : 0n;
  const spent = observed.inputDelta < 0n ? -observed.inputDelta : 0n;
  const { quotedOut } = intent;
  const realisedRatioOfQuote = typeof quotedOut === "bigint" && quotedOut > 0n
    ? { numerator: received, denominator: quotedOut }
    : null;
  const realisedFractionOfQuote = realisedRatioOfQuote === null
    ? null
    : Number(realisedRatioOfQuote.numerator) / Number(realisedRatioOfQuote.denominator);

  if (observed.inputDelta > 0n || observed.outputDelta < 0n) {
    const wrong = [
      ...(observed.inputDelta > 0n ? ["input mint grew by " + observed.inputDelta.toString()] : []),
      ...(observed.outputDelta < 0n ? ["output mint shrank by " + (-observed.outputDelta).toString()] : []),
    ];
    return {
      status: "anomaly",
      received,
      minimum: intent.minOut,
      surplusOverMinimum: received - intent.minOut,
      realisedRatioOfQuote,
      realisedFractionOfQuote,
      spent,
      excessInput: spent > intent.inAmount ? spent - intent.inAmount : 0n,
      underSpent: spent < intent.inAmount,
      explanation: "wrong-sign balance delta: " + wrong.join(" and ") + " - not a swap this intent describes",
    };
  }

  if (received === 0n && spent === 0n) {
    return {
      status: "empty",
      received: 0n,
      minimum: intent.minOut,
      surplusOverMinimum: -intent.minOut,
      realisedRatioOfQuote,
      realisedFractionOfQuote,
      spent: 0n,
      excessInput: 0n,
      underSpent: spent < intent.inAmount,
      explanation: "no balance change observed in either mint",
    };
  }

  const excessInput = spent > intent.inAmount ? spent - intent.inAmount : 0n;
  const shortfall = received < intent.minOut;
  if (shortfall) {
    return {
      status: "shortfall",
      received,
      minimum: intent.minOut,
      surplusOverMinimum: received - intent.minOut,
      realisedRatioOfQuote,
      realisedFractionOfQuote,
      spent,
      excessInput,
      underSpent: spent < intent.inAmount,
      explanation:
        "received " + received.toString() + " against a minimum of " +
        intent.minOut.toString() + " - the guarantee was not honoured",
    };
  }

  const underSpent = spent < intent.inAmount;

  return {
    status: excessInput > 0n ? "excess-input" : underSpent ? "partial" : "filled",
    received,
    minimum: intent.minOut,
    surplusOverMinimum: received - intent.minOut,
    realisedRatioOfQuote,
    realisedFractionOfQuote,
    spent,
    excessInput,
    underSpent,
    explanation: excessInput > 0n ? "input debit exceeded intent by " + excessInput : underSpent
      ? "consumed " + spent.toString() + " of " + intent.inAmount.toString() + " requested"
      : "filled at or above the minimum",
  };
}
