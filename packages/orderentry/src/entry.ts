/**
 * Order entry.
 *
 * The bot advantage is not reaction speed, it is that the tap only signs because everything else
 * was prepared in advance (F34). That preparation has a failure mode the market mostly ignores: the
 * user signs a quote that has already expired, and the product reports "failed" for a trade that
 * was never attempted.
 *
 * This module is the guard rail between a prepared order and a signature. It owns freshness, the
 * cost preview, and the one rule that prevents the most common bad trade: **an expired quote cannot
 * be signed**, however eager the user is.
 *
 * Lifecycle after signing belongs to @bark/execution; this layer ends at submission.
 */

export interface Quote {
  requestId: string;
  /** Expected output in base units. */
  expectedOut: bigint;
  /** Worst output the user will accept, from their slippage setting. */
  minOut: bigint;
  /** Total lamports the wallet must have: fee + priority + rent. */
  totalLamports: bigint;
  /** Block height after which the quote is invalid. */
  lastValidBlockHeight: bigint;
  /** Unix seconds when the quote was received. */
  quotedAt: number;
}

export type EntryStatus = "idle" | "quoting" | "quoted" | "signing" | "signed" | "submitted" | "cancelled";

export interface Preview {
  expectedOut: bigint;
  minOut: bigint;
  /** Expected loss to slippage versus the quote, in basis points. */
  slippageBps: number;
  /** Total lamports required, including rent the user may not have thought about. */
  totalLamports: bigint;
  sentence: string;
}

export class OrderEntryError extends Error {
  public override readonly name = "OrderEntryError";
}

/** The cost and output text a confirmation should show, derived rather than written. */
export function preview(quote: Quote, expectedOutAtQuote: bigint): Preview {
  if (expectedOutAtQuote <= 0n) throw new OrderEntryError("expected output must be positive");
  if (quote.minOut < 0n) throw new OrderEntryError("minimum output cannot be negative");
  const gap = expectedOutAtQuote - quote.minOut;
  const slippageBps = gap <= 0n ? 0 : Number((gap * 10_000n + expectedOutAtQuote - 1n) / expectedOutAtQuote);
  return {
    expectedOut: quote.expectedOut,
    minOut: quote.minOut,
    slippageBps,
    totalLamports: quote.totalLamports,
    sentence:
      "receive about " + quote.expectedOut.toString() + ", at least " + quote.minOut.toString() +
      " (up to " + slippageBps + " bps of slippage); wallet needs " + quote.totalLamports.toString() + " lamports",
  };
}

export class OrderEntry {
  private status: EntryStatus = "idle";
  private generation?: symbol;
  private quote: Quote | null = null;

  getStatus(): EntryStatus {
    return this.status;
  }

  getQuote(): Quote | null {
    return this.quote && { ...this.quote };
  }

  requestQuote(): symbol {
    if (this.status !== "idle" && this.status !== "cancelled") {
      throw new OrderEntryError("cannot request a quote while " + this.status);
    }
    this.status = "quoting";
    this.generation = Symbol("quote request");
    return this.generation;
  }

  receiveQuote(quote: Quote, generation: symbol): void {
    if (this.status !== "quoting") {
      throw new OrderEntryError("received a quote without requesting one");
    }
    if (generation !== this.generation) throw new OrderEntryError("response belongs to a stale quote request");
    // Fail closed on a partial or untyped quote: a missing value compares as false,
    // which would otherwise read as "not expired" and "within bounds".
    if (typeof quote.lastValidBlockHeight !== "bigint" || quote.lastValidBlockHeight <= 0n) {
      throw new OrderEntryError("a quote needs a valid expiry block");
    }
    const { requestId, expectedOut, minOut, totalLamports, lastValidBlockHeight, quotedAt } = quote;
    if (typeof requestId !== "string" || requestId.length === 0 ||
        typeof expectedOut !== "bigint" || typeof minOut !== "bigint" || typeof totalLamports !== "bigint" ||
        expectedOut <= 0n || minOut <= 0n || minOut > expectedOut || totalLamports < 0n ||
        !Number.isSafeInteger(quotedAt) || quotedAt < 0) {
      throw new OrderEntryError("a quote needs a request id, 0 < minimum <= expected output, a lamport total and a time");
    }
    this.quote = { requestId, expectedOut, minOut, totalLamports, lastValidBlockHeight, quotedAt };
    this.status = "quoted";
  }

  /**
   * Begins signing.
   *
   * The freshness check happens here, not after submission, because a stale signature wastes the
   * user's time and their fee. The caller supplies the current block height - this module never
   * reads a clock or an RPC.
   */
  beginSigning(currentBlockHeight: bigint): void {
    if (this.status !== "quoted" || this.quote === null) {
      throw new OrderEntryError("nothing to sign");
    }
    // Without a current height freshness is unknown, so signing is refused (the quote is kept).
    if (typeof currentBlockHeight !== "bigint" || currentBlockHeight < 0n) {
      throw new OrderEntryError("current block height unavailable; cannot check the quote expiry");
    }
    if (currentBlockHeight > this.quote.lastValidBlockHeight) {
      const expiredAt = this.quote.lastValidBlockHeight;
      // clearing the quote keeps the invariant that a cancelled entry holds nothing signable
      this.status = "cancelled";
      this.quote = null;
      throw new OrderEntryError("quote expired at block " + expiredAt.toString() + "; request a new one");
    }
    this.status = "signing";
  }

  markSigned(): void {
    if (this.status !== "signing") throw new OrderEntryError("nothing is being signed");
    this.status = "signed";
  }

  markSubmitted(): void {
    if (this.status !== "signed") throw new OrderEntryError("cannot submit before signing");
    this.status = "submitted";
  }

  /**
   * The wallet definitively reported that it did not sign (for example, the user rejected the request). A timeout
   * or an unknown wallet result is not a decline: the transaction may exist, so the entry stays in signing.
   */
  markSigningDeclined(): void {
    if (this.status !== "signing") throw new OrderEntryError("nothing is being signed");
    this.status = "cancelled";
    this.quote = null;
  }

  /**
   * Cancels before signing starts. Once signing has begun, a transaction may exist or be in flight; cancelling then
   * would allow a second quote and a second trade while the first outcome is unknown ("Outcome unknown. Don't
   * retry."). That outcome belongs to reconciliation in @bark/execution, not to this entry.
   */
  cancel(): void {
    if (this.status === "signing" || this.status === "signed" || this.status === "submitted") {
      throw new OrderEntryError("cannot cancel while " + this.status + "; the outcome must be reconciled");
    }
    this.status = "cancelled";
    this.quote = null;
  }
}
