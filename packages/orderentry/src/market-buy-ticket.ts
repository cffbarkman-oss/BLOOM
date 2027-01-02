import type { Preview, Quote } from "./entry.js";

/** The longest time from `quotedAt` to `expiresAt` of a buy quote. A Bark engineering default, which the owner may change. */
export const MAX_BUY_QUOTE_LIFETIME_SECONDS = 30;

/** Host-observed exact-input quote. The venue supplies both expiry limits. */
export interface MarketBuyQuote extends Readonly<Quote> {
  readonly network: "devnet";
  readonly side: "buy";
  readonly state: "observed";
  readonly quoteMint: string;
  readonly tokenMint: string;
  /** Base units of quoteMint. The outputs are in tokenMint base units. */
  readonly amount: bigint;
  /** Fees and rent only. Excludes the spend even for wrapped SOL. */
  readonly totalLamports: bigint;
  readonly barkFeeBps: bigint;
  /** First invalid Unix second, at most MAX_BUY_QUOTE_LIFETIME_SECONDS after `quotedAt`. */
  readonly expiresAt: number;
}

export type MarketBuyPreview = MarketBuyQuote & Readonly<Preview> & { readonly barkFeeBps: 0n };

/** The same terms for either side. `amount` counts base units of the spent mint. */
export type MarketQuote = Omit<MarketBuyQuote, "side"> & { readonly side: "buy" | "sell" };

/** Point-in-time intent only. Freshness must be checked again before any later action. */
export type MarketBuyTicket = MarketBuyPreview & {
  readonly status: "unsigned";
  readonly checkedAt: number;
  readonly checkedBlockHeight: bigint;
};

/** Keep the preview intact. A replacement quote needs a new review. */
export interface MarketBuyReview {
  readonly preview: MarketBuyPreview;
  /** Supply fresh devnet height and time on every call. Either expiry ends this review. */
  prepareTicket(currentBlockHeight: bigint, nowSeconds: number, shown: MarketBuyPreview): MarketBuyTicket;
  cancel(): void;
}

// Require plain data for every term, including an explicit fee. Never forward provider extras.
function field<T extends keyof MarketQuote>(input: MarketQuote, key: T): MarketQuote[T] {
  const descriptor = Object.getOwnPropertyDescriptor(input, key);
  if (!descriptor || !Object.hasOwn(descriptor, "value")) throw new TypeError("missing market buy field " + key);
  return descriptor.value;
}

export const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** A Solana mint must decode to exactly 32 bytes, including leading zero bytes. All zeroes is the system program. */
function isMint(text: string): boolean {
  if (typeof text !== "string" || text.length < 32 || text.length > 44) return false;
  let zeros = 0;
  while (text[zeros] === "1") zeros++;
  const bytes: number[] = [];
  for (let i = zeros; i < text.length; i++) {
    let carry = BASE58.indexOf(text[i]);
    if (carry < 0) return false;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 255;
      carry >>= 8;
    }
    if (carry) bytes.push(carry);
  }
  return bytes.length > 0 && zeros + bytes.length === 32;
}

export function readMarketBuyQuote(input: MarketBuyQuote): MarketBuyQuote & { readonly barkFeeBps: 0n } {
  return { ...readMarketQuote(input, "buy"), side: "buy" };
}

/**
 * Snapshot all caller data once. OrderEntry validates the shared quote fields.
 * The lifetime limit covers every new buy quote, and every buy ticket when its order reads it. For sells the
 * host sets the limit, in `previewMarketSell` (@bark/launch).
 */
export function readMarketQuote(input: MarketQuote, expected: "buy" | "sell"): MarketQuote & { readonly barkFeeBps: 0n } {
  if (!input || typeof input !== "object") throw new TypeError("missing market buy quote");
  const network = field(input, "network");
  const side = field(input, "side");
  const state = field(input, "state");
  const barkFeeBps = field(input, "barkFeeBps");
  if (network !== "devnet" || side !== expected || state !== "observed") {
    throw new TypeError("an observed devnet " + expected + " quote is required");
  }
  if (barkFeeBps !== 0n) throw new TypeError("Bark fee must be exactly zero bps");
  const quoteMint = field(input, "quoteMint");
  const tokenMint = field(input, "tokenMint");
  if (!isMint(quoteMint) || !isMint(tokenMint) || quoteMint === tokenMint) {
    throw new TypeError("a " + expected + " needs two distinct mint addresses");
  }
  const requestId = field(input, "requestId");
  if (typeof requestId !== "string" || !requestId.trim()) throw new TypeError("missing " + expected + " request id");
  const quotedAt = field(input, "quotedAt");
  const expiresAt = field(input, "expiresAt");
  if (!Number.isSafeInteger(quotedAt) || !Number.isSafeInteger(expiresAt) || expiresAt <= quotedAt) {
    throw new TypeError("invalid " + expected + " quote lifetime");
  }
  if (expected === "buy" && expiresAt - quotedAt > MAX_BUY_QUOTE_LIFETIME_SECONDS) {
    throw new TypeError("buy quote lifetime is longer than " + MAX_BUY_QUOTE_LIFETIME_SECONDS + " seconds");
  }
  return {
    network, side, state, barkFeeBps, quoteMint, tokenMint, requestId, quotedAt, expiresAt,
    amount: field(input, "amount"),
    expectedOut: field(input, "expectedOut"),
    minOut: field(input, "minOut"),
    totalLamports: field(input, "totalLamports"),
    lastValidBlockHeight: field(input, "lastValidBlockHeight"),
  };
}
