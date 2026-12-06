/**
 * From a raw RPC transaction to indexable PumpSwap trades.
 *
 * The event carries a pool and a user, but not a mint: the pool account is the only link, and only
 * the caller knows which mint a pool holds. So the decoder takes a pool resolver rather than
 * inventing one - guessing a mint would attach a trade to the wrong token, which is the kind of
 * error that reads as a price crash.
 *
 * Same two rules as the pump.fun decoder: a reverted transaction carries logs that never happened,
 * and a log line can be truncated, so decoding is per line and failures are counted.
 */

import type { UnknownTail } from "./layout.js";
import { detectTransactionVersion, programDataLines, type TransactionVersion } from "@bark/solana";
import { decodeSwapEvent } from "./events.js";
import { PUMPSWAP_PROGRAM_ID } from "./programs.js";

export interface RpcTransactionLike {
  meta?: { logMessages?: string[] | null; err?: unknown } | null;
  /** The serialized transaction, when the RPC returned base64 rather than jsonParsed. */
  transactionBase64?: string;
}

export interface PumpswapTrade {
  mint: string;
  /** Quote per base unit. */
  price: number;
  baseSize: bigint;
  quoteSize: bigint;
  trader: string;
  /** Present only when the event contains undecoded suffix bytes. */
  layout?: "extended-unknown";
  unknownTail?: UnknownTail;
  side: "buy" | "sell";
}

export interface DecodePumpswapOptions {
  /** Maps a pool address to the mint it holds. Unknown pools are counted, not guessed. */
  mintForPool: (pool: string) => string | undefined;
}

export interface PumpswapDecodeResult {
  trades: PumpswapTrade[];
  reverted: boolean;
  unreadable: number;
  /** Data lines outside an established PumpSwap invocation. */
  unattributed: number;
  unpriceable: number;
  /** Swaps whose pool has no known mint in the caller's registry. */
  unknownPools: number;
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
    unknownPools: 0,
    version: null,
    versionChecked: false,
  };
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
    } catch {
      result.unreadable += 1;
      continue;
    }
    if (event === null) continue;

    const pool = event.pool.toBase58();
    const mint = options.mintForPool(pool);
    if (mint === undefined) {
      result.unknownPools += 1;
      continue;
    }

    const baseSize = event.side === "sell" ? event.baseAmountIn : event.baseAmountOut;
    const quoteSize = event.side === "sell" ? event.quoteAmountOut : event.quoteAmountIn;
    if (baseSize <= 0n || quoteSize <= 0n) {
      result.unpriceable += 1;
      continue;
    }

    result.trades.push({
      mint,
      price: Number(quoteSize) / Number(baseSize),
      baseSize,
      quoteSize,
      trader: event.user.toBase58(),
      side: event.side,
      ...(event.layout === "extended-unknown" ? { layout: event.layout, unknownTail: event.unknownTail } : {}),
    });
  }

  return result;
}
