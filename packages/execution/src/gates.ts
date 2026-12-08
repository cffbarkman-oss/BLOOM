/**
 * Pre-submission gates.
 *
 * The landed crate (F64) has the cleanest framing this research found for a refusal: a gate rejection
 * is "the fail-closed path working as designed, not an infrastructure fault". Its own documentation
 * warns that "a pipeline without gates submits everything it can sign", which is exactly the failure
 * mode a trading product has when it treats checks as advice.
 *
 * Bark's state machine already had rejected as a terminal state; what it lacked was a place to decide
 * that, as data, before signing. Two deliberate choices:
 *
 * 1. Every failing gate is returned, not the first. A user told about one problem, who fixes it and
 *    is then told about another, learns to distrust the check.
 * 2. Each rejection names the gate, so the message can be specific rather than "invalid order".
 */

export type GateName =
  | "quote-stale"
  | "blockhash-expired"
  | "slippage"
  | "fee-above-limit"
  | "size-above-limit"
  | "insufficient-balance"
  | "amount-not-positive";

export interface Rejection {
  gate: GateName;
  message: string;
}

export interface GateContext {
  /** Unix seconds. */
  now: number;
  quoteReceivedAt: number;
  maxQuoteAgeSeconds: number;
  currentBlockHeight: number;
  lastValidBlockHeight: number;
  /** Lamports out at quote time. */
  expectedOutLamports: bigint;
  /** The floor the user accepted. */
  minOutLamports: bigint;
  feeLamports: bigint;
  maxFeeLamports: bigint;
  sizeLamports: bigint;
  maxSizeLamports: bigint;
  balanceLamports: bigint;
  /** Size plus fee: what the wallet must actually hold. */
  requiredLamports: bigint;
}

/**
 * Evaluates every gate and returns all failures.
 *
 * The balance gate compares against size plus fee rather than size alone, because that is the
 * difference between a transaction that fails at simulation and one that fails at the cluster - and
 * the second costs a signature fee to learn.
 */
export function evaluateGates(context: GateContext): Rejection[] {
  const rejections: Rejection[] = [];
  // A missing, negative or non-bigint amount is unavailable evidence, never a pass:
  // any comparison with undefined is false, which used to read as approval.
  const amount = (value: unknown): value is bigint => typeof value === "bigint" && value >= 0n;
  const unavailable = (gate: GateName, ...values: unknown[]): boolean => {
    if (values.every(amount)) return false;
    rejections.push({ gate, message: "amount unavailable or negative" });
    return true;
  };

  if (!unavailable("amount-not-positive", context.sizeLamports) && context.sizeLamports <= 0n) {
    rejections.push({ gate: "amount-not-positive", message: "the order size is zero" });
  }
  const validObservation = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (![context.now, context.quoteReceivedAt, context.maxQuoteAgeSeconds].every(validObservation) ||
      context.now < context.quoteReceivedAt) {
    rejections.push({ gate: "quote-stale", message: "quote age unavailable or clock inconsistent" });
  } else if (context.now - context.quoteReceivedAt > context.maxQuoteAgeSeconds) {
    rejections.push({
      gate: "quote-stale",
      message:
        "the quote is " + (context.now - context.quoteReceivedAt) + "s old, over the " + context.maxQuoteAgeSeconds + "s limit",
    });
  }
  if (![context.currentBlockHeight, context.lastValidBlockHeight].every(validObservation)) {
    rejections.push({ gate: "blockhash-expired", message: "block height unavailable" });
  } else if (context.currentBlockHeight > context.lastValidBlockHeight) {
    rejections.push({
      gate: "blockhash-expired",
      message:
        "block height " + context.currentBlockHeight + " passed the last valid " + context.lastValidBlockHeight,
    });
  }
  if (!unavailable("slippage", context.expectedOutLamports, context.minOutLamports) &&
      context.expectedOutLamports < context.minOutLamports) {
    rejections.push({
      gate: "slippage",
      message: "quoted output is below the floor the user accepted",
    });
  }
  if (!unavailable("fee-above-limit", context.feeLamports, context.maxFeeLamports) &&
      context.feeLamports > context.maxFeeLamports) {
    rejections.push({
      gate: "fee-above-limit",
      message: "fee " + context.feeLamports + " exceeds the limit " + context.maxFeeLamports,
    });
  }
  if (!unavailable("size-above-limit", context.maxSizeLamports) && amount(context.sizeLamports) &&
      context.sizeLamports > context.maxSizeLamports) {
    rejections.push({
      gate: "size-above-limit",
      message: "size " + context.sizeLamports + " exceeds the limit " + context.maxSizeLamports,
    });
  }
  // The requirement is derived here as size plus fee. A caller's requiredLamports
  // may add rent or priority on top, but can never lower it below size plus fee.
  if (!unavailable("insufficient-balance", context.balanceLamports, context.requiredLamports,
      context.sizeLamports, context.feeLamports)) {
    const sizePlusFee = context.sizeLamports + context.feeLamports;
    const required = context.requiredLamports > sizePlusFee ? context.requiredLamports : sizePlusFee;
    if (context.balanceLamports < required) {
      rejections.push({
        gate: "insufficient-balance",
        message: context.balanceLamports < sizePlusFee
          ? "balance covers size but not size plus fee"
          : "balance covers size plus fee but not the stated requirement " + required,
      });
    }
  }

  return rejections;
}

export class GateRejectionError extends Error {
  public override readonly name = "GateRejectionError";
  public readonly rejections: Rejection[];

  constructor(rejections: Rejection[]) {
    super("order rejected: " + rejections.map((r) => r.gate).join(", "));
    this.rejections = rejections;
  }
}

/** Throws with every reason attached, or returns. */
export function assertGatesPass(context: GateContext): void {
  const rejections = evaluateGates(context);
  if (rejections.length > 0) throw new GateRejectionError(rejections);
}
