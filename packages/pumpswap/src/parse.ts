import type { RpcInstruction, RpcTransaction } from "@bark/solana";
import { decodeBase58, PublicKey } from "@bark/solana";
import { DISCRIMINATORS, PUMPSWAP_PROGRAM_ID } from "./programs.js";
import { decodeSwapEvent, type AmmSwapEvent } from "./events.js";

/**
 * Transaction parsing for PumpSwap.
 *
 * Same approach as the bonding curve: decode events, not instruction
 * arguments. Events arrive as base64 log lines and again through emit_cpi.
 * Equal-payload copies are matched by occurrence count; log order is retained,
 * followed by unmatched CPI occurrences in CPI order. This is not proof of
 * chronological ordering across incomplete traces.
 */

export interface AmmSwap {
  signature: string;
  slot: number;
  blockTime: number | null;
  side: "buy" | "sell";
  pool: PublicKey;
  user: PublicKey;
  baseAmount: bigint;
  quoteAmount: bigint;
  userQuoteAmount: bigint;
  lpFee: bigint;
  protocolFee: bigint;
  coinCreatorFee: bigint;
  coinCreator: PublicKey;
  /** Pool base reserve before the swap - events report pre-trade state. */
  poolBaseReserves: bigint;
  /** Pool quote reserve before the swap. */
  poolQuoteReserves: bigint;
  /** Virtual quote depth the curve prices against. */
  poolVirtualQuoteReserves: bigint;
  timestamp: number;
}

export interface ParsedAmmTransaction {
  signature: string;
  slot: number;
  blockTime: number | null;
  failed: boolean;
  swaps: AmmSwap[];
}

function toSwap(event: AmmSwapEvent, context: { signature: string; slot: number; blockTime: number | null }): AmmSwap {
  const base = {
    signature: context.signature,
    slot: context.slot,
    blockTime: context.blockTime,
    pool: event.pool,
    user: event.user,
    coinCreator: event.coinCreator,
    lpFee: event.lpFee,
    protocolFee: event.protocolFee,
    coinCreatorFee: event.coinCreatorFee,
    poolBaseReserves: event.poolBaseTokenReserves,
    poolQuoteReserves: event.poolQuoteTokenReserves,
    poolVirtualQuoteReserves: event.virtualQuoteReserves,
    timestamp: event.timestamp,
  };

  if (event.layout === "sell") {
    return {
      ...base,
      side: "sell",
      baseAmount: event.baseAmountIn,
      quoteAmount: event.quoteAmountOut,
      userQuoteAmount: event.userQuoteAmountOut,
    };
  }
  return {
    ...base,
    side: "buy",
    baseAmount: event.baseAmountOut,
    quoteAmount: event.quoteAmountIn,
    userQuoteAmount: event.userQuoteAmountIn,
  };
}

function decodeBase64(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64"));
}

export function parseAmmTransaction(transaction: RpcTransaction): ParsedAmmTransaction {
  const signature = transaction.transaction.signatures[0] ?? "";
  const context = {
    signature,
    slot: transaction.slot,
    blockTime: transaction.blockTime ?? null,
  };
  const swaps: AmmSwap[] = [];
  const logs = transaction.meta?.logMessages ?? [];
  // Invocation logs and inner instructions have distinct occurrence positions.
  // Bare log fragments instead retain exact-payload deduplication for repeated traces.
  const deduplicateLogs = !logs.some((line) => /^Program \S+ invoke \[\d+\]$/.test(line));
  const logOccurrences = new Map<string, number>();

  const ingest = (payload: Uint8Array, source: "log" | "cpi"): void => {
    let event: AmmSwapEvent | null;
    try {
      event = decodeSwapEvent(payload);
    } catch {
      return;
    }
    if (event === null) {
      return;
    }
    const key = Buffer.from(payload).toString("base64");
    const logged = logOccurrences.get(key) ?? 0;
    if (source === "log") {
      if (deduplicateLogs && logged > 0) return;
      logOccurrences.set(key, logged + 1);
    } else if (logged > 0) {
      // Consume one log copy, rather than suppressing all repeated CPI payloads.
      logOccurrences.set(key, logged - 1);
      return;
    }
    swaps.push(toSwap(event, context));
  };

  for (const line of logs) {
    if (line.startsWith("Program data: ")) {
      try {
        ingest(decodeBase64(line.slice(14)), "log");
      } catch {
        continue;
      }
    }
  }

  // Read CPI events even when the log trace was partially present.
  // Log order is retained; only unmatched occurrences are appended in CPI order.
  for (const group of transaction.meta?.innerInstructions ?? []) {
    for (const instruction of group.instructions ?? []) {
      const typed = instruction as RpcInstruction;
      if (typed.programId !== PUMPSWAP_PROGRAM_ID.toBase58() || typeof typed.data !== "string") {
        continue;
      }
      let payload: Uint8Array;
      try {
        payload = decodeBase58(typed.data);
      } catch {
        continue;
      }
      if (payload.length > 8 && DISCRIMINATORS.eventCpi === toHex(payload.subarray(0, 8))) {
        ingest(payload.subarray(8), "cpi");
      }
    }
  }

  return {
    signature,
    slot: transaction.slot,
    blockTime: transaction.blockTime ?? null,
    failed: transaction.meta?.err !== null && transaction.meta?.err !== undefined,
    swaps,
  };
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}
