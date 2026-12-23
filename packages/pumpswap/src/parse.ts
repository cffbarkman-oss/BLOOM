import type { RpcInstruction, RpcTransaction } from "@bark/solana";
import type { UnknownTail } from "./layout.js";
import { decodeBase58, programDataLines, PublicKey } from "@bark/solana";
import { DISCRIMINATORS, matchesDiscriminator, PUMPSWAP_PROGRAM_ID } from "./programs.js";
import { decodeSwapEvent, type AmmSwapEvent } from "./events.js";

/**
 * Transaction parsing for PumpSwap.
 *
 * Same approach as the bonding curve: decode events, not instruction
 * arguments. Events arrive as base64 log lines and again through emit_cpi.
 * Equal-payload copies are matched by occurrence count; log order is retained,
 * followed by unmatched CPI occurrences in CPI order. This is not proof of
 * chronological ordering across incomplete traces.
 *
 * A swap that cannot be decoded is counted in `unreadable`, never dropped in
 * silence, and the swaps around it are still returned.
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
  /** Present only when the event contains undecoded suffix bytes. */
  layout?: "extended-unknown";
  unknownTail?: UnknownTail;
}

export interface ParsedAmmTransaction {
  signature: string;
  slot: number;
  blockTime: number | null;
  failed: boolean;
  /** Data lines outside an established PumpSwap invocation. */
  unattributed: number;
  /**
   * PumpSwap frames that could not be read: a data line or emit_cpi event shorter than the 8 bytes
   * that name the event type, a swap event that does not decode, or inner-instruction data that is
   * not base58. PumpswapDecodeResult.unreadable is the same count over the log lines of a landed
   * transaction.
   *
   * Equal undecodable bytes in a log line and an emit_cpi instruction are two copies of one event
   * and count once. This counts frames, not lost swaps, so a cut log line counts even when its
   * intact CPI copy decodes. A complete event of another type is not a swap and is not counted.
   *
   * Above zero, `swaps` may be missing some. Zero means every frame present was read, not that the
   * trace is complete.
   */
  unreadable: number;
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
    ...(event.layout === "extended-unknown" ? { layout: event.layout, unknownTail: event.unknownTail } : {}),
  };

  if (event.side === "sell") {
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
  let unattributed = 0;
  let unreadable = 0;
  const programId = PUMPSWAP_PROGRAM_ID.toBase58();
  const logOccurrences = new Map<string, number>();

  const ingest = (payload: Uint8Array, source: "log" | "cpi"): void => {
    let event: AmmSwapEvent | null | undefined;
    try {
      // Under 8 bytes the event type itself is cut: the frame is unreadable, not another event.
      if (payload.length >= 8) event = decodeSwapEvent(payload);
    } catch {
      // Counted below, after its log and CPI copies are matched like those of any other swap.
    }
    if (event === null) {
      return;
    }
    const key = Buffer.from(payload).toString("base64");
    const logged = logOccurrences.get(key) ?? 0;
    if (source === "log") {
      logOccurrences.set(key, logged + 1);
    } else if (logged > 0) {
      // Consume one log copy, rather than suppressing all repeated CPI payloads.
      logOccurrences.set(key, logged - 1);
      return;
    }
    if (event === undefined) {
      unreadable += 1;
      return;
    }
    swaps.push(toSwap(event, context));
  };

  for (const line of programDataLines(logs)) {
    if (line.programId !== programId) {
      unattributed += 1;
      continue;
    }
    ingest(decodeBase64(line.encoded), "log");
  }

  // Read CPI events even when the log trace was partially present.
  // Log order is retained; only unmatched occurrences are appended in CPI order.
  for (const group of transaction.meta?.innerInstructions ?? []) {
    for (const instruction of group.instructions ?? []) {
      const typed = instruction as RpcInstruction;
      if (typed.programId !== programId || typeof typed.data !== "string") {
        continue;
      }
      let payload: Uint8Array;
      try {
        payload = decodeBase58(typed.data);
      } catch {
        // The bytes are lost, so this may have been a swap.
        unreadable += 1;
        continue;
      }
      // A prefix with no event after it is a cut frame, which ingest counts.
      if (matchesDiscriminator(payload, DISCRIMINATORS.eventCpi)) {
        ingest(payload.subarray(8), "cpi");
      }
    }
  }

  return {
    signature,
    slot: transaction.slot,
    blockTime: transaction.blockTime ?? null,
    failed: transaction.meta?.err !== null && transaction.meta?.err !== undefined,
    unattributed,
    unreadable,
    swaps,
  };
}
