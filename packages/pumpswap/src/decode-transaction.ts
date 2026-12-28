/**
 * From a raw RPC transaction to indexable PumpSwap trades.
 *
 * The event carries a pool and a user, but no mint: the pool account is the only link, and only the
 * caller knows which two mints a pool holds. So the decoder takes a pool resolver rather than
 * inventing one - guessing a mint would attach a trade to the wrong token, which is the kind of
 * error that reads as a price crash.
 *
 * The resolver must answer with BOTH mints, in the pool's own base/quote order. One mint is not
 * enough: pools exist with wrapped SOL on the base side and the token on the quote side, and for
 * those the event's base amount is the money and its "sell" is a token buy. A trade is always
 * reported from the token's point of view, with the asset it is priced in named on the trade, so
 * it can be joined with other venues that name theirs and never with a different denomination.
 *
 * Same two rules as the pump.fun decoder: a reverted transaction carries logs that never happened,
 * and a log line can be truncated, so decoding is per line and failures are counted.
 */

import type { UnknownTail } from "./layout.js";
import { detectTransactionVersion, NATIVE_SOL_MINT, programDataLines, type TransactionVersion } from "@bark/solana";
import { decodeCreatePoolEvent, decodeSwapEvent } from "./events.js";
import { DISCRIMINATORS, matchesDiscriminator, PUMPSWAP_PROGRAM_ID } from "./programs.js";

export interface RpcTransactionLike {
  meta?: { logMessages?: string[] | null; err?: unknown } | null;
  /** The serialized transaction, when the RPC returned base64 rather than jsonParsed. */
  transactionBase64?: string;
}

/** Quote assets that mean "the other side is the token". Keep in step with markers.ts. */
const DEFAULT_QUOTE_MINTS: readonly string[] = [
  NATIVE_SOL_MINT, // wrapped SOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
];

/** A pool's two mints, exactly as the pool account and the create-pool event name them. */
interface PoolMints {
  baseMint: string;
  quoteMint: string;
}

/** Which pool side is the token, and what it is priced in. */
interface PoolOrientation {
  /** The token. */
  mint: string;
  /** The asset the token is priced in. */
  quoteMint: string;
  /** The pool side that holds the token. */
  tokenSide: "base" | "quote";
}

function isMint(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

/**
 * Decides which side of a pool is the token.
 *
 * The token is on the quote side only when the base mint is a known quote asset and the quote mint
 * is not (a SOL-base pool). In every other case the pool's own designation stands: base is the
 * token and quote is what it is priced in. That includes pools where neither or both sides are
 * known quote assets, because the denomination is carried on the result and not assumed.
 *
 * Returns null when the answer is not two distinct mints; such a pool cannot be oriented.
 */
function orientPool(mints: PoolMints, isQuoteAsset: (mint: string) => boolean): PoolOrientation | null {
  if (mints === null || typeof mints !== "object") return null;
  const { baseMint, quoteMint } = mints;
  if (!isMint(baseMint) || !isMint(quoteMint) || baseMint === quoteMint) return null;
  if (isQuoteAsset(baseMint) && !isQuoteAsset(quoteMint)) {
    return { mint: quoteMint, quoteMint: baseMint, tokenSide: "quote" };
  }
  return { mint: baseMint, quoteMint, tokenSide: "base" };
}

export interface PumpswapTrade {
  /** The token, whichever side of the pool it is on. */
  mint: string;
  /** The asset `price` and `quoteSize` are denominated in: the pool's other mint. */
  quoteMint: string;
  /**
   * The pool the swap happened in, base58: the pool account its event names, the same address the
   * resolver was asked about. A price is bound to the pool it came from (exec-02), so this is what
   * lets an order set against this pool be decided on this trade and on no other pool's.
   */
  pool: string;
  /** Raw `quoteMint` units per raw `mint` unit. */
  price: number;
  /** Token amount traded, in the token's base units. */
  baseSize: bigint;
  /** Amount of `quoteMint` traded against it. */
  quoteSize: bigint;
  /** Trader's debit or credit in raw quote units after venue fees. */
  walletQuoteSize?: string;
  trader: string;
  /** Present only when the event contains undecoded suffix bytes. */
  layout?: "extended-unknown";
  unknownTail?: UnknownTail;
  /** From the token's point of view: "buy" means the trader received the token. */
  side: "buy" | "sell";
}

export interface DecodePumpswapOptions {
  /**
   * Maps a pool address to both of its mints, in the pool's base/quote order (the create-pool event
   * and the pool account both carry them). Unknown pools are counted, not guessed.
   */
  mintsForPool: (pool: string) => { baseMint: string; quoteMint: string } | undefined;
  /** Assets treated as money when deciding which side is the token. Defaults to wrapped SOL and USDC. */
  quoteMints?: ReadonlySet<string>;
}

export interface PumpswapDecodeResult {
  trades: PumpswapTrade[];
  reverted: boolean;
  unreadable: number;
  /** Data lines outside an established PumpSwap invocation. */
  unattributed: number;
  unpriceable: number;
  /**
   * Swap and create-pool events with bytes past the layout this decoder knows ("extended-unknown"),
   * whether or not they became trades. The venue program has probably changed (owner pick A8): the
   * indexer counts this and pauses the venue on the mainnet path. In the shape the indexer's
   * `DecodeOutcome.extendedUnknown` takes; this decoder reads logs, never accounts.
   */
  extendedUnknown: { events: number };
  /** Swaps whose pool has no known mints in the caller's registry. */
  unknownPools: number;
  /**
   * Swaps whose pool the resolver answered for without two distinct mints, for example with the
   * token mint alone. Without both mints the side, the sizes and the price are all ambiguous.
   */
  unorientedPools: number;
  /**
   * The wire format when serialized bytes were supplied. Log parsing is version-agnostic; account
   * resolution is not, which is why a pool registry keyed on addresses survives v1 and an
   * instruction parser does not.
   */
  version: TransactionVersion | "unknown" | null;
  versionChecked: boolean;
}

const PROGRAM_ID = PUMPSWAP_PROGRAM_ID.toBase58();

export function decodePumpswapTransaction(
  transaction: RpcTransactionLike,
  options: DecodePumpswapOptions,
): PumpswapDecodeResult {
  const result: PumpswapDecodeResult = {
    trades: [],
    reverted: false,
    unreadable: 0,
    unattributed: 0,
    unpriceable: 0,
    extendedUnknown: { events: 0 },
    unknownPools: 0,
    unorientedPools: 0,
    version: null,
    versionChecked: false,
  };
  if (typeof options?.mintsForPool !== "function") {
    throw new TypeError("decodePumpswapTransaction needs a mintsForPool resolver that returns both pool mints");
  }
  const custom = options.quoteMints;
  const isQuoteAsset = custom === undefined
    ? (mint: string): boolean => DEFAULT_QUOTE_MINTS.includes(mint)
    : (mint: string): boolean => custom.has(mint);
  if (transaction.transactionBase64 !== undefined) {
    const bytes = Buffer.from(transaction.transactionBase64, "base64");
    result.version = detectTransactionVersion(Uint8Array.from(bytes)).version;
    result.versionChecked = true;
  }

  const meta = transaction.meta;
  if (meta === undefined || meta === null) return result;
  if (meta.err !== undefined && meta.err !== null) {
    result.reverted = true;
    return result;
  }
  const logs = meta.logMessages;
  if (logs === undefined || logs === null) return result;

  for (const line of programDataLines(logs)) {
    if (line.programId !== PROGRAM_ID) {
      result.unattributed += 1;
      continue;
    }
    const encoded = line.encoded.trim();
    if (encoded.length === 0) {
      result.unreadable += 1;
      continue;
    }

    let event;
    try {
      const bytes = Uint8Array.from(Buffer.from(encoded, "base64"));
      if (bytes.length < 8) {
        result.unreadable += 1;
        continue;
      }
      event = decodeSwapEvent(bytes);
      if (event === null && createPoolDrift(bytes)) result.extendedUnknown.events += 1;
    } catch {
      result.unreadable += 1;
      continue;
    }
    if (event === null) continue;
    if (event.layout === "extended-unknown") result.extendedUnknown.events += 1;

    const pool = event.pool.toBase58();
    const mints = options.mintsForPool(pool);
    if (mints === undefined || mints === null) {
      result.unknownPools += 1;
      continue;
    }
    const orientation = orientPool(mints, isQuoteAsset);
    if (orientation === null) {
      result.unorientedPools += 1;
      continue;
    }

    // The event speaks in pool sides: its "sell" direction is pool-base in, pool-quote out. The
    // direction comes from the event discriminator (`side`), never from the layout evidence, which
    // is "extended-unknown" for a sell or a buy with undecoded suffix bytes.
    const poolBaseAmount = event.side === "sell" ? event.baseAmountIn : event.baseAmountOut;
    const poolQuoteAmount = event.side === "sell" ? event.quoteAmountOut : event.quoteAmountIn;
    const tokenIsBase = orientation.tokenSide === "base";
    const baseSize = tokenIsBase ? poolBaseAmount : poolQuoteAmount;
    const quoteSize = tokenIsBase ? poolQuoteAmount : poolBaseAmount;
    if (baseSize <= 0n || quoteSize <= 0n) {
      result.unpriceable += 1;
      continue;
    }
    const price = Number(quoteSize) / Number(baseSize);
    if (!Number.isFinite(price) || price <= 0) {
      result.unpriceable += 1;
      continue;
    }

    // Pool-base going in is a token sell only when the token is the pool's base. On a SOL-base
    // pool the same event is SOL in and token out: a token buy.
    const baseGoesIn = event.side === "sell";
    // On exact-in buys, quoteAmountIn includes all three fees.
    const walletAmount = event.side === "sell" ? event.userQuoteAmountOut : event.quoteAmountIn;
    const walletKnown = tokenIsBase && mints.baseMint !== NATIVE_SOL_MINT && event.layout === event.side
      && event.cashback === 0n && event.quoteTransferFee === 0n
      && (event.side === "sell"
        || event.quoteAmountIn === event.userQuoteAmountIn + event.lpFee + event.protocolFee + event.coinCreatorFee)
      && walletAmount > 0n && walletAmount <= poolQuoteAmount;
    result.trades.push({
      mint: orientation.mint,
      quoteMint: orientation.quoteMint,
      pool,
      price,
      baseSize,
      quoteSize,
      ...(walletKnown ? { walletQuoteSize: walletAmount.toString() } : {}),
      trader: event.user.toBase58(),
      side: baseGoesIn === tokenIsBase ? "sell" : "buy",
      ...(event.layout === "extended-unknown" ? { layout: event.layout, unknownTail: event.unknownTail } : {}),
    });
  }

  return result;
}

/**
 * A create-pool event is not a trade, but its layout is still evidence of the program's shape. A
 * record that does not decode stays skipped, as before: only a complete prefix with extra bytes counts.
 */
function createPoolDrift(bytes: Uint8Array): boolean {
  if (!matchesDiscriminator(bytes, DISCRIMINATORS.createPoolEvent)) return false;
  try {
    return decodeCreatePoolEvent(bytes).layout === "extended-unknown";
  } catch {
    return false;
  }
}
