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

export type EntryStatus = "idle" | "quoting" | "quoted" | "signing" | "submitted" | "cancelled";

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
    if (quote.lastValidBlockHeight <= 0n) {
      throw new OrderEntryError("a quote needs a valid expiry block");
    }
    this.quote = { ...quote };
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
  }

  markSubmitted(): void {
    if (this.status !== "signing") throw new OrderEntryError("cannot submit before signing");
    this.status = "submitted";
  }

  cancel(): void {
    this.status = "cancelled";
    this.quote = null;
  }
}
