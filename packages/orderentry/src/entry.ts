/**
 * Order entry.
 *
 * The bot advantage is not reaction speed, it is that the tap only signs because everything else
 * was prepared in advance (F34). That preparation has a failure mode the market mostly ignores: the
 * user signs a quote that has already expired, and the product reports "failed" for a trade that
 * was never attempted.
 *
 * Signing requires a fresh quote and its exact preview.
 *
 * Lifecycle after signing belongs to @bark/execution; this layer ends at submission.
 */

import { readMarketBuyQuote, type MarketBuyPreview, type MarketBuyQuote, type MarketBuyReview } from "./market-buy-ticket.js";
export type { MarketBuyPreview, MarketBuyQuote, MarketBuyReview, MarketBuyTicket } from "./market-buy-ticket.js";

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

const U64_MAX = (1n << 64n) - 1n;

function isAmount(value: unknown, minimum: 0n | 1n): value is bigint {
  return typeof value === "bigint" && value >= minimum && value <= U64_MAX;
}

/** The cost and output text a confirmation should show, derived rather than written. */
export function preview(quote: Quote, expectedOutAtQuote: bigint): Preview {
  const { expectedOut, minOut, totalLamports } = quote ?? {};
  if (typeof expectedOutAtQuote === "bigint" && expectedOutAtQuote <= 0n) {
    throw new OrderEntryError("expected output must be positive");
  }
  if (typeof minOut === "bigint" && minOut < 0n) throw new OrderEntryError("minimum output cannot be negative");
  if (!isAmount(expectedOutAtQuote, 1n) || !isAmount(expectedOut, 1n) ||
      !isAmount(minOut, 1n) || !isAmount(totalLamports, 0n)) {
    throw new OrderEntryError("a preview needs positive u64 outputs and a u64 lamport total");
  }
  if (minOut > expectedOut) throw new OrderEntryError("minimum output cannot exceed expected output");
  const gap = expectedOutAtQuote - minOut;
  const slippageBps = gap <= 0n ? 0 : Number((gap * 10_000n + expectedOutAtQuote - 1n) / expectedOutAtQuote);
  return {
    expectedOut,
    minOut,
    slippageBps,
    totalLamports,
    sentence:
      "receive about " + expectedOut.toString() + ", at least " + minOut.toString() +
      " (up to " + slippageBps + " bps of slippage); wallet needs " + totalLamports.toString() + " lamports",
  };
}

export class OrderEntry {
  #status: EntryStatus = "idle";
  #generation?: symbol;
  #quote: Quote | null = null;
  #currentPreview: Readonly<Preview> | null = null;

  /**
   * Display the returned preview, then pass that same object to prepareTicket.
   * Quote edits require a fresh review. Cancel the previous one first.
   * The review exposes no signing or submission methods.
   */
  static marketBuy(input: MarketBuyQuote): MarketBuyReview {
    const quote = readMarketBuyQuote(input);
    if (!isAmount(quote.amount, 1n)) throw new OrderEntryError("buy amount must be a positive u64");
    const entry = new OrderEntry();
    entry.receiveQuote(quote, entry.requestQuote());
    const costs = preview(quote, quote.expectedOut);
    const snapshot = Object.freeze({
      ...quote, ...costs,
      sentence: `spend ${quote.amount} base units of ${quote.quoteMint}, ${costs.sentence} for fees and rent`,
    });
    entry.#currentPreview = snapshot;
    return Object.freeze({
      preview: snapshot,
      prepareTicket(currentBlockHeight: bigint, nowSeconds: number, shown: MarketBuyPreview) {
        entry.#requireFreshPreview(currentBlockHeight, shown, { nowSeconds, expiresAt: snapshot.expiresAt });
        return Object.freeze({
          ...snapshot, status: "unsigned" as const, checkedAt: nowSeconds, checkedBlockHeight: currentBlockHeight,
        });
      },
      cancel: () => entry.cancel(),
    });
  }

  getStatus(): EntryStatus {
    return this.#status;
  }

  getQuote(): Quote | null {
    return this.#quote && { ...this.#quote };
  }

  requestQuote(): symbol {
    if (this.#status !== "idle" && this.#status !== "cancelled") {
      throw new OrderEntryError("cannot request a quote while " + this.#status);
    }
    this.#status = "quoting";
    this.#generation = Symbol("quote request");
    return this.#generation;
  }

  receiveQuote(quote: Quote, generation: symbol): void {
    // Snapshot before checking the request. A getter could cancel or replace it.
    const { requestId, expectedOut, minOut, totalLamports, lastValidBlockHeight, quotedAt } = quote ?? {};
    if (this.#status !== "quoting") {
      throw new OrderEntryError("received a quote without requesting one");
    }
    if (generation !== this.#generation) throw new OrderEntryError("response belongs to a stale quote request");
    // Fail closed on a partial or untyped quote: a missing value compares as false,
    // which would otherwise read as "not expired" and "within bounds".
    if (!isAmount(lastValidBlockHeight, 1n)) {
      throw new OrderEntryError("a quote needs a valid expiry block");
    }
    if (typeof requestId !== "string" || requestId.length === 0 ||
        !isAmount(expectedOut, 1n) || !isAmount(minOut, 1n) || minOut > expectedOut || !isAmount(totalLamports, 0n) ||
        !Number.isSafeInteger(quotedAt) || quotedAt < 0) {
      throw new OrderEntryError("a quote needs a request id, 0 < minimum <= expected output, a lamport total and a time");
    }
    this.#quote = { requestId, expectedOut, minOut, totalLamports, lastValidBlockHeight, quotedAt };
    this.#currentPreview = null;
    this.#status = "quoted";
  }

  /** Repeated calls share one frozen preview until the quote changes. */
  previewQuote(): Readonly<Preview> {
    if (this.#status !== "quoted" || this.#quote === null) throw new OrderEntryError("nothing to preview");
    this.#currentPreview ??= Object.freeze(preview(this.#quote, this.#quote.expectedOut));
    return this.#currentPreview;
  }

  /**
   * Begins signing.
   *
   * The freshness check happens here, not after submission, because a stale signature wastes the
   * user's time and their fee. The caller supplies the current block height - this module never
   * reads a clock or an RPC.
   */
  beginSigning(currentBlockHeight: bigint, shown: Readonly<Preview>): void {
    this.#requireFreshPreview(currentBlockHeight, shown);
    this.#status = "signing";
  }

  #requireFreshPreview(currentBlockHeight: bigint, shown: Readonly<Preview>,
    venue?: { nowSeconds: number; expiresAt: number }): void {
    if (this.#status !== "quoted" || this.#quote === null) {
      throw new OrderEntryError(venue ? "buy review cancelled" : "nothing to sign");
    }
    // Missing evidence leaves the quote available for another check.
    if (typeof currentBlockHeight !== "bigint" || currentBlockHeight < 0n) {
      throw new OrderEntryError("current block height unavailable; cannot check the quote expiry");
    }
    if (currentBlockHeight > this.#quote.lastValidBlockHeight) {
      const expiredAt = this.#quote.lastValidBlockHeight;
      this.#drop();
      throw new OrderEntryError("quote expired at block " + expiredAt.toString() + "; request a new one");
    }
    if (venue) {
      if (!Number.isSafeInteger(venue.nowSeconds) || venue.nowSeconds < this.#quote.quotedAt) {
        throw new OrderEntryError("current time unavailable or before the quote");
      }
      if (venue.nowSeconds >= venue.expiresAt) {
        this.#drop();
        throw new OrderEntryError("buy quote expired, request a new one");
      }
    }
    if (this.#currentPreview === null || shown !== this.#currentPreview) {
      throw new OrderEntryError(venue ? "buy ticket requires the exact quote preview" : "preview the current quote before signing");
    }
  }

  markSigned(): void {
    if (this.#status !== "signing") throw new OrderEntryError("nothing is being signed");
    this.#status = "signed";
  }

  markSubmitted(): void {
    if (this.#status !== "signed") throw new OrderEntryError("cannot submit before signing");
    this.#status = "submitted";
  }

  /**
   * The wallet definitively reported that it did not sign (for example, the user rejected the request). A timeout
   * or an unknown wallet result is not a decline: the transaction may exist, so the entry stays in signing.
   */
  markSigningDeclined(): void {
    if (this.#status !== "signing") throw new OrderEntryError("nothing is being signed");
    this.#drop();
  }

  /**
   * Cancels before signing starts. Once signing has begun, a transaction may exist or be in flight; cancelling then
   * would allow a second quote and a second trade while the first outcome is unknown ("Outcome unknown. Don't
   * retry."). That outcome belongs to reconciliation in @bark/execution, not to this entry.
   */
  cancel(): void {
    if (this.#status === "signing" || this.#status === "signed" || this.#status === "submitted") {
      throw new OrderEntryError("cannot cancel while " + this.#status + "; the outcome must be reconciled");
    }
    this.#drop();
  }

  #drop(): void {
    this.#status = "cancelled";
    this.#quote = null;
    this.#currentPreview = null;
  }
}
